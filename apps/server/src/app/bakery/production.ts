// SPDX-License-Identifier: GPL-3.0-or-later
// Sản xuất theo đơn (docs/02-dac-ta.md B2). LÕI DÙNG LẠI cho HOLO Workshop / HOLO Catering:
// - Một LỆNH (production_batches) = một sản phẩm × số lượng, nguồn 'order' (dòng đơn đặt) hoặc 'stock' (mẻ bán sẵn).
// - Đi qua TUYẾN CÔNG ĐOẠN (route) theo thứ tự, không nhảy cóc, không quay lui trừ khi kiểm tra không đạt (BR-B05).
// - Bắt đầu (kế hoạch → nướng) thì xuất nguyên liệu theo định mức (BR-B11); lệnh theo đơn chỉ bắt đầu khi đơn đã
//   duyệt mẫu và đủ cọc (BR-B04).
// - Kiểm tra: đạt → đóng gói; không đạt → làm lại từ công đoạn chọn, quay về nướng thì xuất nguyên liệu lần nữa,
//   chi phí cộng dồn (BR-B06).
// - Xong: mẻ bán sẵn sinh lô có hạn dùng (BR-B07); lệnh theo đơn cập nhật trạng thái đơn đặt (BR-B08).
// - Mỗi thao tác có client_key chống bấm / gửi trùng (BR-B09) và ghi production_events (người, giờ, lý do).
import type { z } from 'zod';
import { routeOf, nextStage, type AdvanceBatchInput, type BatchDto, type BatchEventDto, type BatchQuery, type CheckBatchInput, type CreateBatchInput, type PlanDto, type Stage } from '@bakery/shared';
import type { Actor, AppContext } from '../../core/context.ts';
import type { Param, Row } from '../../db/database.ts';
import { badRequest, conflict, notFound } from '../../core/errors.ts';
import { uuidv7 } from '../../core/ids.ts';
import { requirePerm } from '../perm.ts';
import { shopDay } from '../shop.ts';
import { genCode, nextDailySeq, parseOptions, userName } from '../common.ts';
import { issueForBatchTx, recipeLines } from './stock.ts';
import { insertLotTx } from './lots.ts';
import { cakeReadyForProduction, refreshCakeTx } from './cakes.ts';

const HOUR = 3600_000;

function requireBatch(ctx: AppContext, id: string): Row {
  const b = ctx.db.get<Row>('SELECT * FROM production_batches WHERE id = ?', id);
  if (!b) throw notFound('Lệnh sản xuất');
  return b;
}

/** Lệnh trễ: quá hạn mà chưa xong, hoặc xong sau hạn. */
const isLate = (b: Row, now: number) => !!b.due_at && b.stage !== 'cancelled' && (b.done_at ? b.done_at > b.due_at : now > b.due_at);

export function batchDto(ctx: AppContext, b: Row): BatchDto {
  const ci = b.cake_item_id ? ctx.db.get<Row>('SELECT * FROM cake_order_items WHERE id = ?', b.cake_item_id) : null;
  const co = b.cake_order_id ? ctx.db.get<Row>('SELECT code, customer_name, allergy_note FROM cake_orders WHERE id = ?', b.cake_order_id) : null;
  return {
    id: b.id,
    code: b.code,
    source: b.source,
    itemId: b.item_id,
    name: b.name,
    variantName: b.variant_name,
    options: parseOptions(b.options_json).map((o) => ({ groupName: o.groupName, name: o.name })),
    qty: b.qty,
    goodQty: b.good_qty,
    route: String(b.route).split(',') as Stage[],
    stage: b.stage,
    planDay: b.plan_day,
    dueAt: b.due_at ?? null,
    late: isLate(b, ctx.now()),
    cakeOrderId: b.cake_order_id ?? null,
    cakeOrderCode: co?.code ?? '',
    customerName: co?.customer_name ?? '',
    inscription: ci?.inscription ?? '',
    designNote: ci?.design_note ?? '',
    allergyNote: co?.allergy_note ?? '',
    hasImage: !!ci?.image_id,
    imageId: ci?.image_id ?? null,
    materialCost: b.material_cost,
    reworks: b.reworks,
    lotId: b.lot_id ?? null,
    note: b.note,
    startedAt: b.started_at ?? null,
    doneAt: b.done_at ?? null,
    cancelReason: b.cancel_reason,
    createdAt: b.created_at,
  };
}

function event(ctx: AppContext, actor: Actor, batchId: string, e: { kind: string; from?: string; to?: string; qty?: number; amount?: number; reason?: string; clientKey?: string | null }): void {
  ctx.db.run(
    'INSERT INTO production_events(id, batch_id, kind, from_stage, to_stage, qty, amount, reason, client_key, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    uuidv7(),
    batchId,
    e.kind,
    e.from ?? '',
    e.to ?? '',
    e.qty ?? 0,
    e.amount ?? 0,
    e.reason ?? '',
    e.clientKey ?? null,
    actor.userId,
    ctx.now(),
  );
}

/** Tạo một lệnh trong transaction. Dùng cho mẻ bán sẵn và cho từng dòng đơn đặt. */
export function insertBatchTx(
  ctx: AppContext,
  actor: Actor,
  b: { source: 'order' | 'stock'; itemId: string; variantId: string | null; name: string; variantName: string; optionsJson?: string; qty: number; planDay: string; dueAt: number | null; decor: boolean; cakeOrderId?: string | null; cakeItemId?: string | null; note?: string; clientKey?: string | null },
): string {
  const id = uuidv7();
  const day = shopDay(ctx);
  const now = ctx.now();
  ctx.db.run(
    `INSERT INTO production_batches(id, code, client_key, source, cake_order_id, cake_item_id, item_id, variant_id, name, variant_name, options_json, qty, route, stage, plan_day, due_at, note, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'planned',?,?,?,?,?,?)`,
    id,
    genCode('ME', day, nextDailySeq(ctx, 'batch', day)),
    b.clientKey ?? null,
    b.source,
    b.cakeOrderId ?? null,
    b.cakeItemId ?? null,
    b.itemId,
    b.variantId,
    b.name,
    b.variantName,
    b.optionsJson ?? '[]',
    b.qty,
    routeOf(b.decor).join(','),
    b.planDay,
    b.dueAt,
    b.note ?? '',
    actor.userId,
    now,
    now,
  );
  event(ctx, actor, id, { kind: 'create', to: 'planned', qty: b.qty });
  return id;
}

/** Lập mẻ bánh bán sẵn (BR-B03): chỉ sản phẩm quản lý theo lô. */
export function createStockBatch(ctx: AppContext, actor: Actor, i: z.infer<typeof CreateBatchInput>): BatchDto {
  requirePerm(actor, 'production.plan');
  let id = '';
  ctx.db.tx(() => {
    const dup = ctx.db.get<Row>('SELECT id FROM production_batches WHERE client_key = ?', i.clientKey);
    if (dup) {
      id = dup.id;
      return;
    }
    const m = ctx.db.get<Row>('SELECT * FROM menu_items WHERE id = ? AND active = 1', i.itemId);
    if (!m) throw notFound('Sản phẩm');
    if (!m.lot_tracked) throw conflict('NOT_LOT_TRACKED', 'Mẻ bán sẵn chỉ dành cho sản phẩm quản lý theo lô');
    const variants = ctx.db.all<Row>('SELECT * FROM product_variants WHERE item_id = ? ORDER BY sort', m.id);
    let v: Row | null = null;
    if (i.variantId) {
      v = variants.find((x) => x.id === i.variantId) ?? null;
      if (!v) throw badRequest('Size không hợp lệ');
    } else if (variants.length === 1) v = variants[0]!;
    else if (variants.length > 1) throw badRequest(`Chọn size cho "${m.name}"`);
    id = insertBatchTx(ctx, actor, { source: 'stock', itemId: m.id, variantId: v?.id ?? null, name: m.name, variantName: v?.name ?? '', qty: i.qty, planDay: i.planDay, dueAt: i.dueAt ?? null, decor: !!m.decor, note: i.note, clientKey: i.clientKey });
    ctx.audit(actor, 'batch.create', 'batch', id, { item: m.name, qty: i.qty, day: i.planDay });
  });
  ctx.notify('prep');
  return getBatch(ctx, actor, id).batch;
}

export function listBatches(ctx: AppContext, actor: Actor, q: z.infer<typeof BatchQuery>): BatchDto[] {
  requirePerm(actor, 'production.view');
  const where: string[] = [];
  const args: Param[] = [];
  if (q.day) {
    // Ngày kế hoạch; lệnh còn dở của ngày trước vẫn hiện để không bị quên
    if (q.stage === 'active') {
      where.push('(plan_day = ? OR (plan_day < ? AND stage NOT IN (\'done\',\'cancelled\')))');
      args.push(q.day, q.day);
    } else {
      where.push('plan_day = ?');
      args.push(q.day);
    }
  }
  if (q.stage === 'active') where.push("stage NOT IN ('done','cancelled')");
  else if (q.stage !== 'all') {
    where.push('stage = ?');
    args.push(q.stage);
  }
  if (q.source) {
    where.push('source = ?');
    args.push(q.source);
  }
  const rows = ctx.db.all<Row>(`SELECT * FROM production_batches ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY COALESCE(due_at, 9e15), created_at LIMIT 500`, ...args);
  return rows.map((b) => batchDto(ctx, b));
}

export function getBatch(ctx: AppContext, actor: Actor, id: string): { batch: BatchDto; events: BatchEventDto[]; materials: { name: string; unit: string; qtyMilli: number; amount: number }[] } {
  requirePerm(actor, 'production.view');
  const b = requireBatch(ctx, id);
  const events = ctx.db
    .all<Row>('SELECT * FROM production_events WHERE batch_id = ? ORDER BY created_at', id)
    .map((e) => ({ kind: e.kind, fromStage: e.from_stage, toStage: e.to_stage, qty: e.qty, amount: e.amount, reason: e.reason, user: userName(ctx, e.user_id), createdAt: e.created_at }));
  const materials = ctx.db
    .all<Row>('SELECT i.name, i.unit, -SUM(m.qty_milli) AS q, -SUM(m.amount) AS a FROM ingredient_moves m JOIN ingredients i ON i.id = m.ingredient_id WHERE m.batch_id = ? GROUP BY m.ingredient_id ORDER BY i.name', id)
    .map((r) => ({ name: r.name, unit: r.unit, qtyMilli: r.q, amount: r.a }));
  return { batch: batchDto(ctx, b), events, materials };
}

/** Lệnh theo đơn chỉ được bắt đầu / trang trí khi đơn đã duyệt mẫu và đủ cọc (BR-B04). */
function assertOrderReady(ctx: AppContext, b: Row): void {
  if (b.source !== 'order' || !b.cake_order_id) return;
  const why = cakeReadyForProduction(ctx, b.cake_order_id);
  if (why) throw conflict('ORDER_NOT_READY', why);
}

/** Chuyển sang công đoạn kế tiếp trên tuyến (BR-B05). Bắt đầu nướng thì xuất nguyên liệu (BR-B11). */
export function advanceBatch(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof AdvanceBatchInput>): BatchDto {
  requirePerm(actor, 'production.update');
  let notifyCake = false;
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM production_events WHERE client_key = ?', i.clientKey)) return;
    const b = requireBatch(ctx, id);
    const route = String(b.route).split(',') as Stage[];
    if (b.stage === 'cancelled') throw conflict('BATCH_CANCELLED', 'Lệnh đã hủy');
    if (b.stage === 'checking') throw conflict('NEED_CHECK', 'Lệnh đang ở công đoạn kiểm tra: chọn Đạt hoặc Không đạt');
    const to = nextStage(route, b.stage);
    if (!to) throw conflict('BATCH_DONE', 'Lệnh đã xong');
    const now = ctx.now();
    if (b.stage === 'planned' || to === 'decorating') assertOrderReady(ctx, b);
    if (b.stage === 'planned') {
      const cost = issueForBatchTx(ctx, actor, b, b.qty, { override: i.override, reason: i.reason, note: b.code });
      ctx.db.run('UPDATE production_batches SET material_cost = material_cost + ?, started_at = COALESCE(started_at, ?) WHERE id = ?', cost, now, id);
      event(ctx, actor, id, { kind: 'issue', qty: b.qty, amount: cost, reason: i.reason });
    }
    if (to === 'done') finishTx(ctx, actor, b, now);
    else ctx.db.run('UPDATE production_batches SET stage = ?, updated_at = ? WHERE id = ?', to, now, id);
    event(ctx, actor, id, { kind: 'stage', from: b.stage, to, reason: i.reason, clientKey: i.clientKey });
    if (b.cake_order_id) {
      refreshCakeTx(ctx, actor, b.cake_order_id);
      notifyCake = true;
    }
  });
  ctx.notify('prep', 'menu');
  if (notifyCake) ctx.notify('orders');
  return batchDto(ctx, requireBatch(ctx, id));
}

/** Đóng gói xong: mẻ bán sẵn sinh lô với hạn dùng = ra lò + số giờ bảo quản (BR-B07). */
function finishTx(ctx: AppContext, actor: Actor, b: Row, now: number): void {
  const good = b.good_qty || b.qty;
  let lotId: string | null = null;
  if (b.source === 'stock' && good > 0) {
    const m = ctx.db.get<Row>('SELECT shelf_hours FROM menu_items WHERE id = ?', b.item_id);
    const hours = m?.shelf_hours || 24;
    lotId = insertLotTx(ctx, actor, {
      itemId: b.item_id,
      variantId: b.variant_id ?? null,
      name: b.name,
      variantName: b.variant_name,
      qty: good,
      unitCost: Math.round(b.material_cost / good),
      madeAt: now,
      expiresAt: now + hours * HOUR,
      batchId: b.id,
    });
  }
  ctx.db.run('UPDATE production_batches SET stage = ?, good_qty = ?, lot_id = ?, done_at = ?, updated_at = ? WHERE id = ?', 'done', good, lotId, now, now, b.id);
}

/** Kiểm tra chất lượng (BR-B06). */
export function checkBatch(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof CheckBatchInput>): BatchDto {
  requirePerm(actor, 'production.update');
  let cakeId: string | null = null;
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM production_events WHERE client_key = ?', i.clientKey)) return;
    const b = requireBatch(ctx, id);
    if (b.stage !== 'checking') throw conflict('NOT_CHECKING', 'Lệnh chưa tới công đoạn kiểm tra');
    const route = String(b.route).split(',') as Stage[];
    const now = ctx.now();
    if (i.pass) {
      const good = i.goodQty ?? b.qty;
      if (good < 1 || good > b.qty) throw badRequest(`Số đạt phải từ 1 đến ${b.qty}`);
      if (b.source === 'order' && good < b.qty) throw conflict('ORDER_PARTIAL', 'Bánh theo đơn phải đạt đủ số lượng, chọn Không đạt để làm lại');
      if (good < b.qty && !i.reason.trim()) throw badRequest('Nhập lý do số bánh không đạt');
      ctx.db.run('UPDATE production_batches SET stage = ?, good_qty = ?, updated_at = ? WHERE id = ?', 'packing', good, now, id);
      event(ctx, actor, id, { kind: 'check_pass', from: 'checking', to: 'packing', qty: good, reason: i.reason, clientKey: i.clientKey });
    } else {
      if (!i.reason.trim()) throw badRequest('Nhập lý do không đạt');
      if (!route.includes(i.reworkFrom)) throw badRequest('Công đoạn làm lại không có trong tuyến của lệnh');
      if (i.reworkFrom === 'baking') {
        // Làm lại từ đầu: xuất nguyên liệu lần nữa, phần cũ thành hao hụt trong giá vốn
        const cost = issueForBatchTx(ctx, actor, b, b.qty, { override: i.override, reason: i.reason, note: `${b.code} làm lại` });
        ctx.db.run('UPDATE production_batches SET material_cost = material_cost + ? WHERE id = ?', cost, id);
        event(ctx, actor, id, { kind: 'issue', qty: b.qty, amount: cost, reason: i.reason });
      }
      ctx.db.run('UPDATE production_batches SET stage = ?, reworks = reworks + 1, updated_at = ? WHERE id = ?', i.reworkFrom, now, id);
      event(ctx, actor, id, { kind: 'check_fail', from: 'checking', to: i.reworkFrom, qty: b.qty, reason: i.reason, clientKey: i.clientKey });
      ctx.audit(actor, 'batch.rework', 'batch', id, { from: i.reworkFrom, reason: i.reason });
    }
    cakeId = b.cake_order_id ?? null;
    if (cakeId) refreshCakeTx(ctx, actor, cakeId);
  });
  ctx.notify('prep');
  if (cakeId) ctx.notify('orders');
  return batchDto(ctx, requireBatch(ctx, id));
}

/** Hủy lệnh trong transaction (nguyên liệu đã xuất giữ nguyên trong giá vốn — hao hụt). */
export function cancelBatchTx(ctx: AppContext, actor: Actor, b: Row, reason: string): void {
  if (b.stage === 'cancelled') return;
  const now = ctx.now();
  ctx.db.run("UPDATE production_batches SET stage = 'cancelled', cancelled_at = ?, cancelled_by = ?, cancel_reason = ?, updated_at = ? WHERE id = ?", now, actor.userId, reason, now, b.id);
  event(ctx, actor, b.id, { kind: 'cancel', from: b.stage, to: 'cancelled', reason });
}

/** Hủy mẻ bán sẵn (BR-B09). Lệnh theo đơn hủy / làm lại từ đơn đặt. */
export function cancelBatch(ctx: AppContext, actor: Actor, id: string, reason: string): BatchDto {
  requirePerm(actor, 'production.plan');
  ctx.db.tx(() => {
    const b = requireBatch(ctx, id);
    if (b.source === 'order') throw conflict('ORDER_BATCH', 'Lệnh theo đơn đặt: hủy hoặc sửa từ đơn đặt bánh');
    if (b.stage === 'done') throw conflict('BATCH_DONE', 'Lệnh đã xong, hủy bánh ở màn Bánh bán sẵn');
    cancelBatchTx(ctx, actor, b, reason);
    ctx.audit(actor, 'batch.cancel', 'batch', id, { reason, stage: b.stage, cost: b.material_cost });
  });
  ctx.notify('prep');
  return batchDto(ctx, requireBatch(ctx, id));
}

/**
 * Kế hoạch ngày (BR-B02): gom số cần làm theo sản phẩm (lệnh chưa bắt đầu của ngày + đơn đặt nhận trong ngày
 * chưa lập lệnh), cộng nguyên liệu theo định mức và so với tồn để báo thiếu trước khi làm.
 */
export function plan(ctx: AppContext, actor: Actor, day: string): PlanDto {
  requirePerm(actor, 'production.view');
  const batches = ctx.db.all<Row>("SELECT * FROM production_batches WHERE plan_day <= ? AND stage = 'planned'", day);
  const prod = new Map<string, PlanDto['products'][number]>();
  const need = new Map<string, { name: string; unit: string; need: number; stock: number }>();
  const missing = new Set<string>();
  for (const b of batches) {
    const k = `${b.name}|${b.variant_name}`;
    const p = prod.get(k) ?? { name: b.name, variantName: b.variant_name, qty: 0, orderQty: 0, stockQty: 0 };
    p.qty += b.qty;
    if (b.source === 'order') p.orderQty += b.qty;
    else p.stockQty += b.qty;
    prod.set(k, p);
    const lines = recipeLines(ctx, b.item_id, b.variant_id ?? null);
    if (!lines.length) missing.add(b.variant_name ? `${b.name} (${b.variant_name})` : b.name);
    for (const l of lines) {
      const n = need.get(l.ingredient_id) ?? { name: l.name, unit: l.unit, need: 0, stock: l.stock_milli };
      n.need += l.qty_milli * b.qty;
      need.set(l.ingredient_id, n);
    }
  }
  return {
    day,
    products: [...prod.values()].sort((a, b) => b.qty - a.qty),
    materials: [...need.entries()]
      .map(([ingredientId, n]) => ({ ingredientId, name: n.name, unit: n.unit, needMilli: n.need, stockMilli: n.stock, shortMilli: Math.max(0, n.need - n.stock) }))
      .sort((a, b) => b.shortMilli - a.shortMilli || a.name.localeCompare(b.name, 'vi')),
    missingRecipes: [...missing],
  };
}
