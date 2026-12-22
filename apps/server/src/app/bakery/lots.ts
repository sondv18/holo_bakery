// SPDX-License-Identifier: GPL-3.0-or-later
// Bánh bán sẵn theo lô / hạn (docs/02-dac-ta.md B4): lô sinh ra khi mẻ bán sẵn xong (hoặc nhập tay), bán tại
// quầy trừ lô hạn gần nhất trước (FEFO), không bán lô hết hạn (BR-B20), hủy món trả lại đúng lô đã trừ (BR-B21),
// hủy / hao hụt có lý do (BR-B22), tồn cuối ngày theo sản phẩm (BR-B23).
import type { z } from 'zod';
import type { EndOfDayDto, LotDto, LotInput, LotWasteInput } from '@bakery/shared';
import type { Actor, AppContext } from '../../core/context.ts';
import type { Row } from '../../db/database.ts';
import { badRequest, conflict, notFound } from '../../core/errors.ts';
import { uuidv7 } from '../../core/ids.ts';
import { requirePerm } from '../perm.ts';
import { getShop, shopDay } from '../shop.ts';
import { dayStartMs } from '../reports.ts';
import { genCode, nextDailySeq } from '../common.ts';

const SOON_MS = 6 * 3600_000;

function lotDto(ctx: AppContext, r: Row): LotDto {
  const now = ctx.now();
  return {
    id: r.id,
    code: r.code,
    itemId: r.item_id,
    name: r.name,
    variantName: r.variant_name,
    qtyIn: r.qty_in,
    qtyLeft: r.qty_left,
    unitCost: r.unit_cost,
    madeAt: r.made_at,
    expiresAt: r.expires_at,
    expired: r.expires_at <= now,
    expiringSoon: r.expires_at > now && r.expires_at - now <= SOON_MS,
    batchCode: r.batch_code ?? '',
    note: r.note,
  };
}

/** Tạo lô trong transaction (mẻ bán sẵn xong hoặc nhập tay). */
export function insertLotTx(
  ctx: AppContext,
  actor: Actor,
  l: { itemId: string; variantId: string | null; name: string; variantName: string; qty: number; unitCost: number; madeAt: number; expiresAt: number; batchId?: string | null; note?: string; clientKey?: string | null },
): string {
  if (l.expiresAt <= l.madeAt) throw badRequest('Hạn dùng phải sau thời điểm làm ra');
  const day = shopDay(ctx);
  const id = uuidv7();
  const now = ctx.now();
  ctx.db.run(
    `INSERT INTO stock_lots(id, code, client_key, item_id, variant_id, name, variant_name, qty_in, qty_left, unit_cost, made_at, expires_at, batch_id, note, created_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id,
    genCode('LO', day, nextDailySeq(ctx, 'lot', day)),
    l.clientKey ?? null,
    l.itemId,
    l.variantId ?? '',
    l.name,
    l.variantName,
    l.qty,
    l.qty,
    l.unitCost,
    l.madeAt,
    l.expiresAt,
    l.batchId ?? null,
    l.note ?? '',
    actor.userId,
    now,
  );
  ctx.db.run('INSERT INTO lot_moves(id, lot_id, kind, qty, user_id, created_at) VALUES (?,?,?,?,?,?)', uuidv7(), id, 'in', l.qty, actor.userId, now);
  return id;
}

/** Nhập lô bánh bằng tay (bánh làm trước khi dùng phần mềm, nhận từ cơ sở khác…). */
export function createLot(ctx: AppContext, actor: Actor, i: z.infer<typeof LotInput>): LotDto {
  requirePerm(actor, 'stock.manage');
  let id = '';
  ctx.db.tx(() => {
    const dup = ctx.db.get<Row>('SELECT id FROM stock_lots WHERE client_key = ?', i.clientKey);
    if (dup) {
      id = dup.id;
      return;
    }
    const m = ctx.db.get<Row>('SELECT * FROM menu_items WHERE id = ?', i.itemId);
    if (!m) throw notFound('Sản phẩm');
    if (!m.lot_tracked) throw conflict('NOT_LOT_TRACKED', 'Sản phẩm này không quản lý theo lô');
    let variant: Row | undefined;
    if (i.variantId) {
      variant = ctx.db.get<Row>('SELECT * FROM product_variants WHERE id = ? AND item_id = ?', i.variantId, m.id);
      if (!variant) throw badRequest('Size không hợp lệ');
    }
    id = insertLotTx(ctx, actor, {
      itemId: m.id,
      variantId: variant?.id ?? null,
      name: m.name,
      variantName: variant?.name ?? '',
      qty: i.qty,
      unitCost: i.unitCost,
      madeAt: i.madeAt ?? ctx.now(),
      expiresAt: i.expiresAt,
      note: i.note,
      clientKey: i.clientKey,
    });
    ctx.audit(actor, 'lot.create', 'lot', id, { item: m.name, qty: i.qty });
  });
  ctx.notify('menu');
  return getLot(ctx, id);
}

function getLot(ctx: AppContext, id: string): LotDto {
  const r = ctx.db.get<Row>('SELECT l.*, b.code AS batch_code FROM stock_lots l LEFT JOIN production_batches b ON b.id = l.batch_id WHERE l.id = ?', id);
  if (!r) throw notFound('Lô');
  return lotDto(ctx, r);
}

/** Lô còn hàng (mặc định) hoặc mọi lô làm ra trong một ngày. */
export function listLots(ctx: AppContext, actor: Actor, q: { all?: boolean }): LotDto[] {
  requirePerm(actor, 'production.view');
  const where = q.all ? '1=1' : 'l.qty_left > 0';
  return ctx.db
    .all<Row>(`SELECT l.*, b.code AS batch_code FROM stock_lots l LEFT JOIN production_batches b ON b.id = l.batch_id WHERE ${where} ORDER BY l.expires_at, l.made_at LIMIT 500`)
    .map((r) => lotDto(ctx, r));
}

/** Hủy / hao hụt một phần lô (hết hạn, hỏng, rơi vỡ) — bắt buộc lý do (BR-B22). */
export function wasteLot(ctx: AppContext, actor: Actor, lotId: string, i: z.infer<typeof LotWasteInput>): LotDto {
  requirePerm(actor, 'lot.waste');
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM lot_moves WHERE client_key = ?', i.clientKey)) return;
    const l = ctx.db.get<Row>('SELECT * FROM stock_lots WHERE id = ?', lotId);
    if (!l) throw notFound('Lô');
    if (i.qty > l.qty_left) throw badRequest(`Lô chỉ còn ${l.qty_left}`);
    ctx.db.run('UPDATE stock_lots SET qty_left = qty_left - ? WHERE id = ?', i.qty, lotId);
    ctx.db.run('INSERT INTO lot_moves(id, lot_id, kind, qty, reason, client_key, user_id, created_at) VALUES (?,?,?,?,?,?,?,?)', uuidv7(), lotId, 'waste', -i.qty, i.reason, i.clientKey, actor.userId, ctx.now());
    ctx.audit(actor, 'lot.waste', 'lot', lotId, { qty: i.qty, reason: i.reason, cost: i.qty * l.unit_cost });
  });
  ctx.notify('menu');
  return getLot(ctx, lotId);
}

/**
 * Đồng bộ tồn lô cho các món bán sẵn trong một đơn bán tại quầy. Gọi từ refreshOrder (trong transaction)
 * sau mọi thay đổi: số cần trừ = số món đã gửi (không giữ lại) − đã hủy; lấy lô chưa hết hạn, hạn gần trước
 * (BR-B20); hủy món trả lại đúng lô đã trừ, lô trừ sau trả trước (BR-B21).
 */
export function syncOrderStock(ctx: AppContext, orderId: string, actorId: string | null = null): void {
  const rows = ctx.db.all<Row>(
    `SELECT oi.id, oi.item_id, COALESCE(oi.variant_id, '') AS variant_id, oi.name, oi.variant_name, oi.qty, oi.void_qty, r.held
     FROM order_items oi JOIN order_rounds r ON r.id = oi.round_id JOIN menu_items m ON m.id = oi.item_id
     WHERE oi.order_id = ? AND m.lot_tracked = 1`,
    orderId,
  );
  const now = ctx.now();
  for (const it of rows) {
    const target = it.held ? 0 : Math.max(0, it.qty - it.void_qty);
    const taken = -(ctx.db.get<Row>('SELECT COALESCE(SUM(qty), 0) AS s FROM lot_moves WHERE order_item_id = ?', it.id)!.s as number);
    let diff = target - taken;
    if (diff > 0) {
      const lots = ctx.db.all<Row>(
        'SELECT * FROM stock_lots WHERE item_id = ? AND variant_id = ? AND qty_left > 0 AND expires_at > ? ORDER BY expires_at, made_at',
        it.item_id,
        it.variant_id,
        now,
      );
      const avail = lots.reduce((n, l) => n + l.qty_left, 0);
      if (avail < diff) {
        const label = it.variant_name ? `${it.name} (${it.variant_name})` : it.name;
        throw conflict('OUT_OF_STOCK', `Bánh ${label} chỉ còn ${avail} chưa hết hạn`);
      }
      for (const l of lots) {
        if (diff <= 0) break;
        const take = Math.min(diff, l.qty_left);
        ctx.db.run('UPDATE stock_lots SET qty_left = qty_left - ? WHERE id = ?', take, l.id);
        ctx.db.run('INSERT INTO lot_moves(id, lot_id, kind, qty, order_item_id, user_id, created_at) VALUES (?,?,?,?,?,?,?)', uuidv7(), l.id, 'sale', -take, it.id, actorId, now);
        diff -= take;
      }
    } else if (diff < 0) {
      // Trả lại: lô nào trừ sau thì trả trước
      let back = -diff;
      const byLot = ctx.db.all<Row>('SELECT lot_id, -SUM(qty) AS n, MAX(created_at) AS t FROM lot_moves WHERE order_item_id = ? GROUP BY lot_id HAVING -SUM(qty) > 0 ORDER BY t DESC', it.id);
      for (const b of byLot) {
        if (back <= 0) break;
        const give = Math.min(back, b.n as number);
        ctx.db.run('UPDATE stock_lots SET qty_left = qty_left + ? WHERE id = ?', give, b.lot_id);
        ctx.db.run('INSERT INTO lot_moves(id, lot_id, kind, qty, order_item_id, user_id, created_at) VALUES (?,?,?,?,?,?,?)', uuidv7(), b.lot_id, 'return', give, it.id, actorId, now);
        back -= give;
      }
    }
  }
}

/** Kiểm còn đủ bánh bán sẵn trước khi thêm vào đơn (để báo lỗi sớm, trừ thật ở syncOrderStock). */
export function stockLeft(ctx: AppContext, itemId: string, variantId: string | null): number {
  return ctx.db.get<Row>('SELECT COALESCE(SUM(qty_left), 0) AS n FROM stock_lots WHERE item_id = ? AND variant_id = ? AND expires_at > ?', itemId, variantId ?? '', ctx.now())!.n as number;
}

/** Tồn cuối ngày theo sản phẩm: đầu ngày + làm ra − bán + trả − hủy = cuối ngày (BR-B23). */
export function endOfDay(ctx: AppContext, actor: Actor, day: string): EndOfDayDto {
  requirePerm(actor, 'production.view');
  const tz = getShop(ctx).timezone || undefined;
  const start = dayStartMs(day, tz);
  const end = dayStartMs(day, tz) + 86_400_000;
  const lots = ctx.db.all<Row>('SELECT * FROM stock_lots WHERE made_at < ?', end);
  const agg = new Map<string, EndOfDayDto['rows'][number]>();
  for (const l of lots) {
    const k = `${l.item_id}|${l.variant_id}`;
    const a = agg.get(k) ?? { name: l.name, variantName: l.variant_name, opening: 0, produced: 0, sold: 0, wasted: 0, closing: 0, expiredLeft: 0, wasteCost: 0 };
    const sumBefore = ctx.db.get<Row>('SELECT COALESCE(SUM(qty), 0) AS s FROM lot_moves WHERE lot_id = ? AND created_at < ?', l.id, start)!.s as number;
    const moves = ctx.db.all<Row>('SELECT kind, qty FROM lot_moves WHERE lot_id = ? AND created_at >= ? AND created_at < ?', l.id, start, end);
    a.opening += sumBefore;
    let closing = sumBefore;
    for (const m of moves) {
      closing += m.qty;
      if (m.kind === 'in') a.produced += m.qty;
      else if (m.kind === 'sale' || m.kind === 'return') a.sold -= m.qty;
      else if (m.kind === 'waste') {
        a.wasted -= m.qty;
        a.wasteCost += -m.qty * l.unit_cost;
      }
    }
    a.closing += closing;
    if (l.expires_at <= end && closing > 0) a.expiredLeft += closing;
    agg.set(k, a);
  }
  const rows = [...agg.values()].filter((r) => r.opening || r.produced || r.sold || r.wasted || r.closing).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  return { day, rows };
}
