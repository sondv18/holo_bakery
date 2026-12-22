// SPDX-License-Identifier: GPL-3.0-or-later
// Đơn đặt bánh (docs/02-dac-ta.md B1): nhận đơn tại quầy / điện thoại / online với giờ nhận bánh, size, vị,
// chữ trang trí, ảnh mẫu, dị ứng do khách khai báo; cọc; duyệt mẫu; tự lập lệnh sản xuất khi đủ điều kiện;
// đổi mẫu có lý do và duyệt lại; làm lại; hủy đơn xử lý cọc (giữ / hoàn); giao bánh thu nốt tiền.
import type { z } from 'zod';
import ExcelJS from 'exceljs';
import {
  CAKE_STATUS_LABELS,
  FULFIL_LABELS,
  roleCan,
  translate,
  type BakerySettingsDto,
  type BakerySettingsInput,
  type CakeCancelInput,
  type CakeDeliverInput,
  type CakeItemDto,
  type CakeOrderDto,
  type CakeOrderEditInput,
  type CakeOrderInput,
  type CakePaymentInput,
  type CakeQuery,
  type CakeRemakeInput,
  type CakeRowDto,
  type CakeStatus,
  type Lang,
} from '@bakery/shared';
import type { Actor, AppContext } from '../../core/context.ts';
import type { Param, Row } from '../../db/database.ts';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors.ts';
import { uuidv7 } from '../../core/ids.ts';
import { requirePerm } from '../perm.ts';
import { getShop, shopDay } from '../shop.ts';
import { dayStartMs } from '../reports.ts';
import { genCode, nextDailySeq, parseOptions, userName } from '../common.ts';
import { buildLine } from '../orders.ts';
import { cancelBatchTx, insertBatchTx } from './production.ts';

const HOUR = 3600_000;
const ACTIVE_STAGES = "('planned','baking','decorating','checking','packing','done')";

// ---------- cài đặt riêng
const SETTINGS_KEY = 'bakery';
const DEFAULT_SETTINGS: BakerySettingsDto = { depositPercent: 30, requireDesignApproval: true, requireDeposit: true };
export function getBakerySettings(ctx: AppContext): BakerySettingsDto {
  return { ...DEFAULT_SETTINGS, ...ctx.getSetting<Partial<BakerySettingsDto>>(SETTINGS_KEY, {}) };
}
export function saveBakerySettings(ctx: AppContext, actor: Actor, i: z.infer<typeof BakerySettingsInput>): BakerySettingsDto {
  requirePerm(actor, 'settings.manage');
  ctx.db.tx(() => {
    ctx.setSetting(SETTINGS_KEY, i);
    ctx.audit(actor, 'bakery.settings', 'settings', SETTINGS_KEY, i);
  });
  return getBakerySettings(ctx);
}

function requireCake(ctx: AppContext, id: string): Row {
  const r = ctx.db.get<Row>('SELECT * FROM cake_orders WHERE id = ?', id);
  if (!r) throw notFound('Đơn đặt bánh');
  return r;
}

/** Tiền của đơn đặt: đã thu (cọc + thu thêm − hoàn) và cọc giữ lại khi hủy. */
function cakeMoney(ctx: AppContext, id: string): { paid: number; forfeited: number } {
  const r = ctx.db.get<Row>(
    `SELECT COALESCE(SUM(CASE WHEN kind IN ('deposit','balance') THEN amount WHEN kind = 'refund' THEN -amount ELSE 0 END), 0) AS paid,
            COALESCE(SUM(CASE WHEN kind = 'forfeit' THEN amount ELSE 0 END), 0) AS forfeited
     FROM cake_payments WHERE cake_order_id = ?`,
    id,
  )!;
  return { paid: r.paid as number, forfeited: r.forfeited as number };
}

/** Đơn trễ (BR-B16): bánh chưa sẵn sàng (khách đến lấy) / chưa giao tới (giao tận nơi) khi đến giờ hẹn. */
function finishedAt(c: Row): number | null {
  return c.fulfil === 'delivery' ? (c.delivered_at ?? null) : (c.ready_at ?? c.delivered_at ?? null);
}
function isLate(c: Row, now: number): boolean {
  if (c.status === 'cancelled') return false;
  const f = finishedAt(c);
  return f ? f > c.pickup_at : now > c.pickup_at;
}

/** Lý do đơn chưa được sản xuất (chưa duyệt mẫu / chưa đủ cọc), rỗng nếu đã được (BR-B04). */
export function cakeReadyForProduction(ctx: AppContext, cakeId: string): string {
  const c = requireCake(ctx, cakeId);
  if (c.status === 'cancelled') return 'Đơn đặt đã hủy';
  const s = getBakerySettings(ctx);
  if (s.requireDesignApproval && c.design_status !== 'approved') return 'Đơn đặt chưa được khách duyệt mẫu';
  if (s.requireDeposit && cakeMoney(ctx, cakeId).paid < c.deposit_required) return 'Đơn đặt chưa đủ tiền cọc';
  return '';
}

function event(ctx: AppContext, actor: Actor, cakeId: string, action: string, reason = '', detail: unknown = {}): void {
  ctx.db.run('INSERT INTO cake_events(id, cake_order_id, action, reason, detail_json, user_id, created_at) VALUES (?,?,?,?,?,?,?)', uuidv7(), cakeId, action, reason, JSON.stringify(detail), actor.userId, ctx.now());
}

/**
 * Tính lại trạng thái đơn đặt từ lệnh sản xuất, duyệt mẫu và tiền (BR-B08). Đủ điều kiện mà dòng bánh chưa có
 * lệnh còn hiệu lực thì tự lập lệnh (kế hoạch ngày = ngày nhận bánh, hạn = giờ nhận). Gọi trong transaction.
 */
export function refreshCakeTx(ctx: AppContext, actor: Actor, cakeId: string): void {
  const c = requireCake(ctx, cakeId);
  if (c.status === 'cancelled' || c.status === 'delivered') return;
  const ready = !cakeReadyForProduction(ctx, cakeId);
  if (ready) {
    for (const it of ctx.db.all<Row>('SELECT * FROM cake_order_items WHERE cake_order_id = ? ORDER BY sort', cakeId)) {
      if (ctx.db.get(`SELECT 1 FROM production_batches WHERE cake_item_id = ? AND stage IN ${ACTIVE_STAGES}`, it.id)) continue;
      const m = ctx.db.get<Row>('SELECT decor FROM menu_items WHERE id = ?', it.item_id);
      insertBatchTx(ctx, actor, {
        source: 'order',
        itemId: it.item_id,
        variantId: it.variant_id ?? null,
        name: it.name,
        variantName: it.variant_name,
        optionsJson: it.options_json,
        qty: it.qty,
        planDay: shopDay(ctx, c.pickup_at),
        dueAt: c.pickup_at,
        decor: !!m?.decor || !!it.inscription,
        cakeOrderId: cakeId,
        cakeItemId: it.id,
      });
    }
  }
  const batches = ctx.db.all<Row>(`SELECT stage FROM production_batches WHERE cake_order_id = ? AND stage IN ${ACTIVE_STAGES}`, cakeId);
  let status: CakeStatus;
  if (c.dispatched_at) status = 'delivering';
  else if (batches.length && batches.every((b) => b.stage === 'done')) status = 'ready';
  else if (!ready) status = 'new';
  else if (batches.some((b) => b.stage !== 'planned')) status = 'producing';
  else status = 'confirmed';
  const now = ctx.now();
  ctx.db.run(
    `UPDATE cake_orders SET status = ?, updated_at = ?, ready_at = CASE WHEN ? IN ('ready','delivering') THEN COALESCE(ready_at, ?) ELSE NULL END WHERE id = ?`,
    status,
    now,
    status,
    now,
    cakeId,
  );
}

function itemDto(ctx: AppContext, r: Row): CakeItemDto {
  return {
    id: r.id,
    itemId: r.item_id,
    name: r.name,
    variantId: r.variant_id ?? null,
    variantName: r.variant_name,
    options: parseOptions(r.options_json),
    optionIds: JSON.parse(r.option_ids_json || '[]'),
    unitPrice: r.unit_price,
    qty: r.qty,
    amount: r.unit_price * r.qty,
    inscription: r.inscription,
    designNote: r.design_note,
    imageId: r.image_id ?? null,
    batches: ctx.db.all<Row>('SELECT id, code, stage, qty FROM production_batches WHERE cake_item_id = ? ORDER BY created_at', r.id).map((b) => ({ id: b.id, code: b.code, stage: b.stage, qty: b.qty })),
  };
}

export function cakeDto(ctx: AppContext, id: string): CakeOrderDto {
  const c = requireCake(ctx, id);
  const money = cakeMoney(ctx, id);
  const now = ctx.now();
  const cost = ctx.db.get<Row>('SELECT COALESCE(SUM(material_cost), 0) AS s FROM production_batches WHERE cake_order_id = ?', id)!.s as number;
  return {
    id: c.id,
    code: c.code,
    channel: c.channel,
    status: c.status,
    designStatus: c.design_status,
    designApprovedAt: c.design_approved_at ?? null,
    version: c.version,
    customerName: c.customer_name,
    customerPhone: c.customer_phone,
    pickupAt: c.pickup_at,
    fulfil: c.fulfil,
    address: c.address,
    allergyNote: c.allergy_note,
    note: c.note,
    items: ctx.db.all<Row>('SELECT * FROM cake_order_items WHERE cake_order_id = ? ORDER BY sort', id).map((r) => itemDto(ctx, r)),
    subtotal: c.subtotal,
    deliveryFee: c.delivery_fee,
    discount: c.discount,
    discountReason: c.discount_reason,
    total: c.total,
    depositRequired: c.deposit_required,
    paid: money.paid,
    forfeited: money.forfeited,
    due: c.status === 'cancelled' ? 0 : Math.max(0, c.total - money.paid),
    late: isLate(c, now),
    materialCost: cost,
    payments: ctx.db
      .all<Row>("SELECT * FROM cake_payments WHERE cake_order_id = ? AND kind <> 'forfeit' ORDER BY created_at", id)
      .map((p) => ({ id: p.id, kind: p.kind, method: p.method, amount: p.amount, ref: p.ref, reason: p.reason, user: userName(ctx, p.created_by), createdAt: p.created_at })),
    events: ctx.db
      .all<Row>('SELECT * FROM cake_events WHERE cake_order_id = ? ORDER BY created_at', id)
      .map((e) => ({ action: e.action, reason: e.reason, detail: e.detail_json, user: userName(ctx, e.user_id), createdAt: e.created_at })),
    createdBy: userName(ctx, c.created_by),
    createdAt: c.created_at,
    readyAt: c.ready_at ?? null,
    deliveredAt: c.delivered_at ?? null,
    cancelReason: c.cancel_reason,
  };
}

export function getCake(ctx: AppContext, actor: Actor, id: string): CakeOrderDto {
  requirePerm(actor, 'cake.view');
  return cakeDto(ctx, id);
}

export function listCakes(ctx: AppContext, actor: Actor, q: z.infer<typeof CakeQuery>): CakeRowDto[] {
  requirePerm(actor, 'cake.view');
  const tz = getShop(ctx).timezone || undefined;
  const where: string[] = [];
  const args: Param[] = [];
  if (q.from) {
    where.push('c.pickup_at >= ?');
    args.push(dayStartMs(q.from, tz));
  }
  if (q.to) {
    where.push('c.pickup_at < ?');
    args.push(dayStartMs(q.to, tz) + 86_400_000);
  }
  if (q.status === 'open') where.push("c.status NOT IN ('delivered','cancelled')");
  else if (q.status && q.status !== 'late') {
    where.push('c.status = ?');
    args.push(q.status);
  }
  if (q.q) {
    where.push('(c.code LIKE ? OR c.customer_name LIKE ? OR c.customer_phone LIKE ?)');
    const like = `%${q.q}%`;
    args.push(like, like, like);
  }
  const now = ctx.now();
  const rows = ctx.db.all<Row>(`SELECT c.* FROM cake_orders c ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.pickup_at LIMIT ?`, ...args, q.limit);
  return rows
    .filter((c) => q.status !== 'late' || isLate(c, now))
    .map((c) => {
      const m = cakeMoney(ctx, c.id);
      const items = ctx.db.all<Row>('SELECT name, variant_name, qty FROM cake_order_items WHERE cake_order_id = ? ORDER BY sort', c.id);
      return {
        id: c.id,
        code: c.code,
        status: c.status,
        designStatus: c.design_status,
        customerName: c.customer_name,
        customerPhone: c.customer_phone,
        pickupAt: c.pickup_at,
        fulfil: c.fulfil,
        summary: items.map((i) => `${i.name}${i.variant_name ? ` ${i.variant_name}` : ''} × ${i.qty}`).join(', '),
        total: c.total,
        paid: m.paid,
        due: c.status === 'cancelled' ? 0 : Math.max(0, c.total - m.paid),
        late: isLate(c, now),
      };
    });
}

type CakeBody = Omit<z.infer<typeof CakeOrderInput>, 'clientKey'>;

/** Kiểm & chốt các dòng bánh theo danh mục hiện tại; giá tính lại ở máy chủ (BR-B01). */
function buildCakeLines(ctx: AppContext, i: CakeBody) {
  return i.items.map((l) => {
    const b = buildLine(ctx, { itemId: l.itemId, variantId: l.variantId, optionIds: l.optionIds }, { preorder: true });
    if (l.imageId && !ctx.db.get('SELECT 1 FROM attachments WHERE id = ?', l.imageId)) throw badRequest('Ảnh mẫu không tồn tại');
    const lead = ctx.db.get<Row>('SELECT lead_hours FROM menu_items WHERE id = ?', l.itemId)!.lead_hours as number;
    return { l, b, lead, unitPrice: b.unitPrice + b.optionsPrice };
  });
}

function money(ctx: AppContext, actor: Actor, i: CakeBody, subtotal: number) {
  if (i.discount > 0) {
    if (!roleCan(actor.role, 'order.price')) throw forbidden('Cần quyền giảm giá');
    if (!i.discountReason.trim()) throw badRequest('Nhập lý do giảm giá');
  }
  const total = subtotal + i.deliveryFee - i.discount;
  if (total < 0) throw badRequest('Giảm giá lớn hơn tiền bánh');
  if (i.fulfil === 'delivery' && !i.address.trim()) throw badRequest('Nhập địa chỉ giao bánh');
  const pct = getBakerySettings(ctx).depositPercent;
  const deposit = i.depositRequired ?? Math.min(total, Math.ceil((total * pct) / 100 / 1000) * 1000);
  if (deposit > total) throw badRequest('Tiền cọc lớn hơn giá trị đơn');
  return { total, deposit };
}

function insertItems(ctx: AppContext, cakeId: string, lines: ReturnType<typeof buildCakeLines>): void {
  lines.forEach(({ l, b, unitPrice }, idx) => {
    ctx.db.run(
      `INSERT INTO cake_order_items(id, cake_order_id, item_id, name, variant_id, variant_name, options_json, option_ids_json, unit_price, qty, inscription, design_note, image_id, sort)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      l.id && !ctx.db.get('SELECT 1 FROM cake_order_items WHERE id = ?', l.id) ? l.id : uuidv7(),
      cakeId,
      b.itemId,
      b.name,
      b.variantId,
      b.variantName,
      JSON.stringify(b.options),
      JSON.stringify(l.optionIds),
      unitPrice,
      l.qty,
      l.inscription,
      l.designNote,
      l.imageId,
      idx,
    );
  });
}

/** Nhận đơn đặt bánh (BR-B01). Giờ nhận phải sau thời gian đặt trước tối thiểu của bánh (BR-B14). */
export function createCake(ctx: AppContext, actor: Actor, i: z.infer<typeof CakeOrderInput>): CakeOrderDto {
  requirePerm(actor, 'cake.create');
  let id = '';
  ctx.db.tx(() => {
    const dup = ctx.db.get<Row>('SELECT id FROM cake_orders WHERE client_key = ?', i.clientKey);
    if (dup) {
      id = dup.id;
      return;
    }
    const now = ctx.now();
    const lines = buildCakeLines(ctx, i);
    const lead = Math.max(0, ...lines.map((x) => x.lead));
    if (i.pickupAt < now + lead * HOUR) throw conflict('LEAD_TIME', lead ? `Bánh cần đặt trước ít nhất ${lead} giờ` : 'Giờ nhận bánh đã qua');
    const subtotal = lines.reduce((n, x) => n + x.unitPrice * x.l.qty, 0);
    const m = money(ctx, actor, i, subtotal);
    const day = shopDay(ctx);
    id = uuidv7();
    ctx.db.run(
      `INSERT INTO cake_orders(id, code, client_key, channel, customer_name, customer_phone, pickup_at, fulfil, address, delivery_fee, subtotal, discount, discount_reason, total, deposit_required, allergy_note, note, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      genCode('DB', day, nextDailySeq(ctx, 'cake', day)),
      i.clientKey,
      i.channel,
      i.customerName,
      i.customerPhone,
      i.pickupAt,
      i.fulfil,
      i.address,
      i.deliveryFee,
      subtotal,
      i.discount,
      i.discountReason,
      m.total,
      m.deposit,
      i.allergyNote,
      i.note,
      actor.userId,
      now,
      now,
    );
    insertItems(ctx, id, lines);
    event(ctx, actor, id, 'create', '', { total: m.total, deposit: m.deposit });
    if (i.discount > 0) ctx.audit(actor, 'cake.discount', 'cake', id, { discount: i.discount, reason: i.discountReason });
    refreshCakeTx(ctx, actor, id);
    ctx.audit(actor, 'cake.create', 'cake', id, { pickupAt: i.pickupAt, total: m.total });
  });
  ctx.notify('orders', 'prep');
  return cakeDto(ctx, id);
}

const designKey = (x: { itemId: string; variantId: string | null; optionIds: string[]; inscription: string; designNote: string; imageId: string | null }) =>
  JSON.stringify([x.itemId, x.variantId ?? '', [...x.optionIds].sort(), x.inscription.trim(), x.designNote.trim(), x.imageId ?? '']);

/**
 * Sửa đơn / đổi mẫu (BR-B15): bắt buộc lý do. Đổi sản phẩm / size / vị / số lượng chỉ khi lệnh của dòng chưa
 * bắt đầu (hủy lệnh cũ, lập lại); đổi chữ / mô tả / ảnh mẫu khi chưa tới công đoạn trang trí. Mẫu đổi thì quay về
 * chờ duyệt, tăng số phiên bản mẫu. Giờ nhận đổi thì hạn của lệnh đổi theo.
 */
export function editCake(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof CakeOrderEditInput>): CakeOrderDto {
  requirePerm(actor, 'cake.edit');
  ctx.db.tx(() => {
    const c = requireCake(ctx, id);
    if (['delivering', 'delivered', 'cancelled'].includes(c.status)) throw conflict('CAKE_CLOSED', 'Đơn đã giao / đang giao / đã hủy, không sửa được');
    const lines = buildCakeLines(ctx, i);
    const old = ctx.db.all<Row>('SELECT * FROM cake_order_items WHERE cake_order_id = ?', id);
    const keep = new Set(lines.map((x) => x.l.id).filter(Boolean));
    let designChanged = false;
    const stageOf = (itemId: string) => ctx.db.all<Row>(`SELECT * FROM production_batches WHERE cake_item_id = ? AND stage IN ${ACTIVE_STAGES}`, itemId);
    for (const o of old) {
      const nl = lines.find((x) => x.l.id === o.id);
      const batches = stageOf(o.id);
      const started = batches.some((b) => b.stage !== 'planned');
      const decorStarted = batches.some((b) => !['planned', 'baking'].includes(b.stage));
      if (!nl) {
        if (started) throw conflict('LINE_IN_PRODUCTION', `${o.name}: bánh đang làm, không bỏ khỏi đơn được`);
        for (const b of batches) cancelBatchTx(ctx, actor, b, `Sửa đơn: ${i.reason}`);
        designChanged = true;
        continue;
      }
      const oldKey = designKey({ itemId: o.item_id, variantId: o.variant_id, optionIds: JSON.parse(o.option_ids_json || '[]'), inscription: o.inscription, designNote: o.design_note, imageId: o.image_id });
      const newKey = designKey({ itemId: nl.b.itemId, variantId: nl.b.variantId, optionIds: nl.l.optionIds, inscription: nl.l.inscription, designNote: nl.l.designNote, imageId: nl.l.imageId });
      const baseChanged = o.item_id !== nl.b.itemId || (o.variant_id ?? '') !== (nl.b.variantId ?? '') || o.qty !== nl.l.qty || JSON.stringify([...JSON.parse(o.option_ids_json || '[]')].sort()) !== JSON.stringify([...nl.l.optionIds].sort());
      if (baseChanged) {
        if (started) throw conflict('LINE_IN_PRODUCTION', `${o.name}: bánh đã bắt đầu làm, chỉ đổi được chữ / mẫu trước công đoạn trang trí; dùng Làm lại`);
        for (const b of batches) cancelBatchTx(ctx, actor, b, `Sửa đơn: ${i.reason}`);
      } else if (oldKey !== newKey && decorStarted) {
        throw conflict('LINE_IN_PRODUCTION', `${o.name}: đã tới công đoạn trang trí, không đổi mẫu được; dùng Làm lại`);
      }
      if (oldKey !== newKey) designChanged = true;
    }
    if (lines.some((x) => !x.l.id || !old.some((o) => o.id === x.l.id))) designChanged = true;
    // Dòng cũ còn giữ: cập nhật tại chỗ để giữ liên kết lệnh; dòng mới: thêm
    const subtotal = lines.reduce((n, x) => n + x.unitPrice * x.l.qty, 0);
    const m = money(ctx, actor, i, subtotal);
    for (const o of old) if (!keep.has(o.id)) ctx.db.run('DELETE FROM cake_order_items WHERE id = ?', o.id);
    lines.forEach((x, idx) => {
      if (x.l.id && old.some((o) => o.id === x.l.id)) {
        ctx.db.run(
          'UPDATE cake_order_items SET item_id = ?, name = ?, variant_id = ?, variant_name = ?, options_json = ?, option_ids_json = ?, unit_price = ?, qty = ?, inscription = ?, design_note = ?, image_id = ?, sort = ? WHERE id = ?',
          x.b.itemId,
          x.b.name,
          x.b.variantId,
          x.b.variantName,
          JSON.stringify(x.b.options),
          JSON.stringify(x.l.optionIds),
          x.unitPrice,
          x.l.qty,
          x.l.inscription,
          x.l.designNote,
          x.l.imageId,
          idx,
          x.l.id,
        );
      } else insertItems(ctx, id, [x]);
    });
    const now = ctx.now();
    ctx.db.run(
      `UPDATE cake_orders SET channel = ?, customer_name = ?, customer_phone = ?, pickup_at = ?, fulfil = ?, address = ?, delivery_fee = ?, subtotal = ?, discount = ?, discount_reason = ?, total = ?, deposit_required = ?, allergy_note = ?, note = ?, updated_at = ?,
         design_status = CASE WHEN ? THEN 'pending' ELSE design_status END, design_approved_at = CASE WHEN ? THEN NULL ELSE design_approved_at END, version = version + ? WHERE id = ?`,
      i.channel,
      i.customerName,
      i.customerPhone,
      i.pickupAt,
      i.fulfil,
      i.address,
      i.deliveryFee,
      subtotal,
      i.discount,
      i.discountReason,
      m.total,
      m.deposit,
      i.allergyNote,
      i.note,
      now,
      designChanged ? 1 : 0,
      designChanged ? 1 : 0,
      designChanged ? 1 : 0,
      id,
    );
    if (c.pickup_at !== i.pickupAt) {
      ctx.db.run(`UPDATE production_batches SET due_at = ?, plan_day = CASE WHEN stage = 'planned' THEN ? ELSE plan_day END WHERE cake_order_id = ? AND stage NOT IN ('done','cancelled')`, i.pickupAt, shopDay(ctx, i.pickupAt), id);
    }
    event(ctx, actor, id, designChanged ? 'design_change' : 'edit', i.reason, { totalBefore: c.total, total: m.total, pickupBefore: c.pickup_at, pickupAt: i.pickupAt });
    ctx.audit(actor, designChanged ? 'cake.design_change' : 'cake.edit', 'cake', id, { reason: i.reason, totalBefore: c.total, total: m.total });
    refreshCakeTx(ctx, actor, id);
  });
  ctx.notify('orders', 'prep');
  return cakeDto(ctx, id);
}

/** Ghi nhận khách đã duyệt mẫu (BR-B04): người ghi, thời điểm, phiên bản mẫu. */
export function approveDesign(ctx: AppContext, actor: Actor, id: string, note: string): CakeOrderDto {
  requirePerm(actor, 'cake.create');
  ctx.db.tx(() => {
    const c = requireCake(ctx, id);
    if (['delivered', 'cancelled'].includes(c.status)) throw conflict('CAKE_CLOSED', 'Đơn đã giao / đã hủy');
    if (c.design_status === 'approved') return;
    ctx.db.run("UPDATE cake_orders SET design_status = 'approved', design_approved_by = ?, design_approved_at = ?, updated_at = ? WHERE id = ?", actor.userId, ctx.now(), ctx.now(), id);
    event(ctx, actor, id, 'design_approve', note, { version: c.version });
    refreshCakeTx(ctx, actor, id);
  });
  ctx.notify('orders', 'prep');
  return cakeDto(ctx, id);
}

/** Thu cọc / thu trước (BR-B17). Không thu quá giá trị đơn. */
export function payCake(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof CakePaymentInput>): CakeOrderDto {
  requirePerm(actor, 'payment.process');
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM cake_payments WHERE client_key = ?', i.clientKey)) return;
    const c = requireCake(ctx, id);
    if (['delivered', 'cancelled'].includes(c.status)) throw conflict('CAKE_CLOSED', 'Đơn đã giao / đã hủy');
    const due = c.total - cakeMoney(ctx, id).paid;
    if (i.amount > due) throw badRequest(`Chỉ còn phải thu ${due}`);
    ctx.db.run('INSERT INTO cake_payments(id, cake_order_id, kind, method, amount, ref, client_key, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uuidv7(), id, 'deposit', i.method, i.amount, i.ref, i.clientKey, actor.userId, ctx.now());
    event(ctx, actor, id, 'pay', '', { amount: i.amount, method: i.method });
    refreshCakeTx(ctx, actor, id);
  });
  ctx.notify('orders', 'prep', 'shift');
  return cakeDto(ctx, id);
}

/** Đơn giao tận nơi: bánh xong thì chuyển đi giao. */
export function dispatchCake(ctx: AppContext, actor: Actor, id: string): CakeOrderDto {
  requirePerm(actor, 'cake.deliver');
  ctx.db.tx(() => {
    const c = requireCake(ctx, id);
    if (c.status === 'delivering') return;
    if (c.status !== 'ready') throw conflict('CAKE_NOT_READY', 'Bánh chưa xong, chưa giao được');
    if (c.fulfil !== 'delivery') throw conflict('NOT_DELIVERY', 'Đơn khách đến lấy, bấm Giao bánh khi khách tới');
    ctx.db.run("UPDATE cake_orders SET status = 'delivering', dispatched_at = ?, updated_at = ? WHERE id = ?", ctx.now(), ctx.now(), id);
    event(ctx, actor, id, 'dispatch');
  });
  ctx.notify('orders');
  return cakeDto(ctx, id);
}

/** Giao bánh: thu nốt tiền (người giao thu hộ được), phải đủ tiền mới đóng đơn (BR-B18). */
export function deliverCake(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof CakeDeliverInput>): CakeOrderDto {
  requirePerm(actor, 'cake.deliver');
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM cake_events WHERE action = ? AND detail_json = ?', 'deliver', JSON.stringify({ clientKey: i.clientKey }))) return;
    const c = requireCake(ctx, id);
    if (c.status === 'delivered') return;
    if (!['ready', 'delivering'].includes(c.status)) throw conflict('CAKE_NOT_READY', 'Bánh chưa xong, chưa giao được');
    const now = ctx.now();
    const due = c.total - cakeMoney(ctx, id).paid;
    const sum = i.payments.reduce((n, p) => n + p.amount, 0);
    if (sum > due) throw badRequest(`Chỉ còn phải thu ${due}`);
    if (sum < due) throw conflict('UNPAID', `Còn phải thu ${due - sum}`);
    i.payments.forEach((p, idx) =>
      ctx.db.run('INSERT INTO cake_payments(id, cake_order_id, kind, method, amount, ref, client_key, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uuidv7(), id, 'balance', p.method, p.amount, p.ref, `${i.clientKey}:${idx}`, actor.userId, now),
    );
    ctx.db.run("UPDATE cake_orders SET status = 'delivered', delivered_at = ?, delivered_by = ?, receiver = ?, ready_at = COALESCE(ready_at, ?), updated_at = ? WHERE id = ?", now, actor.userId, i.receiver, now, now, id);
    event(ctx, actor, id, 'deliver', i.note, { clientKey: i.clientKey });
    ctx.audit(actor, 'cake.deliver', 'cake', id, { collected: sum, receiver: i.receiver });
  });
  ctx.notify('orders', 'shift');
  return cakeDto(ctx, id);
}

/**
 * Hủy đơn đặt (BR-B19): cần quyền và lý do; lệnh chưa xong bị hủy (nguyên liệu đã xuất thành hao hụt); tiền
 * đã thu giữ lại theo chính sách (cọc bị mất) hoặc hoàn một phần / toàn bộ (cần quyền hoàn tiền).
 */
export function cancelCake(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof CakeCancelInput>): CakeOrderDto {
  requirePerm(actor, 'cake.cancel');
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM cake_payments WHERE client_key = ?', i.clientKey)) return;
    const c = requireCake(ctx, id);
    if (c.status === 'cancelled') return;
    if (c.status === 'delivered') throw conflict('CAKE_CLOSED', 'Đơn đã giao, không hủy được');
    const now = ctx.now();
    const paid = cakeMoney(ctx, id).paid;
    const refund = i.deposit === 'refund' ? i.refundAmount || paid : 0;
    if (refund > paid) throw badRequest(`Chỉ hoàn được tối đa ${paid}`);
    if (refund > 0) {
      if (!roleCan(actor.role, 'payment.refund')) throw forbidden('Cần quyền hoàn tiền');
      ctx.db.run('INSERT INTO cake_payments(id, cake_order_id, kind, method, amount, reason, client_key, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uuidv7(), id, 'refund', i.refundMethod, refund, i.reason, i.clientKey, actor.userId, now);
    }
    const kept = paid - refund;
    if (kept > 0) ctx.db.run('INSERT INTO cake_payments(id, cake_order_id, kind, method, amount, reason, client_key, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uuidv7(), id, 'forfeit', 'none', kept, i.reason, refund > 0 ? null : i.clientKey, actor.userId, now);
    for (const b of ctx.db.all<Row>("SELECT * FROM production_batches WHERE cake_order_id = ? AND stage NOT IN ('cancelled')", id)) cancelBatchTx(ctx, actor, b, `Hủy đơn: ${i.reason}`);
    ctx.db.run("UPDATE cake_orders SET status = 'cancelled', cancelled_at = ?, cancelled_by = ?, cancel_reason = ?, updated_at = ? WHERE id = ?", now, actor.userId, i.reason, now, id);
    event(ctx, actor, id, 'cancel', i.reason, { paid, refund, kept });
    ctx.audit(actor, 'cake.cancel', 'cake', id, { reason: i.reason, paid, refund, kept });
  });
  ctx.notify('orders', 'prep', 'shift');
  return cakeDto(ctx, id);
}

/** Làm lại một dòng bánh (hỏng sau khi xong, khách phản ánh trước khi giao) — lệnh cũ chuyển hủy, giữ chi phí (BR-B15). */
export function remakeCake(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof CakeRemakeInput>): CakeOrderDto {
  requirePerm(actor, 'cake.cancel');
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM cake_events WHERE action = ? AND detail_json LIKE ?', 'remake', `%"clientKey":"${i.clientKey}"%`)) return;
    const c = requireCake(ctx, id);
    if (!['confirmed', 'producing', 'ready', 'delivering'].includes(c.status)) throw conflict('CAKE_CLOSED', 'Chỉ làm lại khi đơn đang sản xuất hoặc chờ giao');
    const it = ctx.db.get<Row>('SELECT * FROM cake_order_items WHERE id = ? AND cake_order_id = ?', i.cakeItemId, id);
    if (!it) throw notFound('Dòng bánh');
    for (const b of ctx.db.all<Row>(`SELECT * FROM production_batches WHERE cake_item_id = ? AND stage IN ${ACTIVE_STAGES}`, it.id)) cancelBatchTx(ctx, actor, b, `Làm lại: ${i.reason}`);
    if (c.status === 'delivering') ctx.db.run('UPDATE cake_orders SET dispatched_at = NULL WHERE id = ?', id);
    event(ctx, actor, id, 'remake', i.reason, { clientKey: i.clientKey, item: it.name });
    ctx.audit(actor, 'cake.remake', 'cake', id, { item: it.name, reason: i.reason });
    refreshCakeTx(ctx, actor, id);
  });
  ctx.notify('orders', 'prep');
  return cakeDto(ctx, id);
}

// ---------- ảnh mẫu (lưu trong CSDL, đi cùng bản sao lưu)
const MAX_IMAGE = 3 * 1024 * 1024;
export function uploadImage(ctx: AppContext, actor: Actor, dataUrl: string): { id: string } {
  requirePerm(actor, 'cake.create');
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw badRequest('Ảnh phải là PNG, JPEG hoặc WebP');
  const buf = Buffer.from(m[2]!, 'base64');
  if (buf.length > MAX_IMAGE) throw badRequest('Ảnh lớn quá 3 MB');
  const id = uuidv7();
  ctx.db.run('INSERT INTO attachments(id, mime, size, data, created_by, created_at) VALUES (?,?,?,?,?,?)', id, m[1]!, buf.length, buf, actor.userId, ctx.now());
  return { id };
}
export function getImage(ctx: AppContext, actor: Actor, id: string): { mime: string; data: Buffer } {
  requirePerm(actor, 'cake.view');
  const r = ctx.db.get<Row>('SELECT mime, data FROM attachments WHERE id = ?', id);
  if (!r) throw notFound('Ảnh');
  return { mime: r.mime, data: Buffer.from(r.data as Uint8Array) };
}

/** Xuất Excel danh sách đơn đặt theo bộ lọc. */
export async function cakesXlsx(ctx: AppContext, actor: Actor, q: z.infer<typeof CakeQuery>, lang: Lang): Promise<Buffer> {
  const rows = listCakes(ctx, actor, q);
  const T = (s: string) => translate(lang, s);
  const tz = getShop(ctx).timezone || undefined;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(T('Đơn đặt bánh'));
  ws.columns = [
    { header: T('Mã'), key: 'code', width: 16 },
    { header: T('Giờ nhận'), key: 'pickup', width: 18 },
    { header: T('Khách'), key: 'customer', width: 22 },
    { header: T('Điện thoại'), key: 'phone', width: 14 },
    { header: T('Nhận bánh'), key: 'fulfil', width: 14 },
    { header: T('Bánh'), key: 'summary', width: 40 },
    { header: T('Tổng'), key: 'total', width: 14, style: { numFmt: '#,##0' } },
    { header: T('Đã thu'), key: 'paid', width: 14, style: { numFmt: '#,##0' } },
    { header: T('Còn lại'), key: 'due', width: 14, style: { numFmt: '#,##0' } },
    { header: T('Trạng thái'), key: 'status', width: 16 },
    { header: T('Trễ'), key: 'late', width: 8 },
  ];
  ws.getRow(1).font = { bold: true };
  const fmt = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'vi-VN', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' });
  for (const r of rows)
    ws.addRow({
      code: r.code,
      pickup: fmt.format(r.pickupAt),
      customer: r.customerName,
      phone: r.customerPhone,
      fulfil: T(FULFIL_LABELS[r.fulfil]),
      summary: r.summary,
      total: r.total,
      paid: r.paid,
      due: r.due,
      status: T(CAKE_STATUS_LABELS[r.status]),
      late: r.late ? T('Trễ') : '',
    });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
