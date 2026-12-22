// SPDX-License-Identifier: GPL-3.0-or-later
// Lõi đơn bán tại quầy (02 mục B3): tạo đơn theo hình thức phục vụ, gọi theo đợt (client_key chống trùng — BR-14),
// giữ lại chờ thu trước rồi mới gửi chuẩn bị, sửa size / tùy chọn (BR-02), đổi món (BR-05), hủy món / hủy đơn
// (BR-11/BR-20), gọi thêm sau khi trả tạo đơn bổ sung (BR-03), mang về → tại bàn (BR-15), tách / gộp đơn (BR-19).
import type { z } from 'zod';
import {
  roleCan,
  type AddItemsInput,
  type CreateOrderInput,
  type EditItemInput,
  type OrderDto,
  type OrderLineInput,
  type OrderQuery,
  type OrderRowDto,
  type SelectedOptionDto,
  type SplitOrderInput,
  type SwapItemInput,
  type VoidItemInput,
} from '@bakery/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, forbidden, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';
import { shopDay } from './shop.ts';
import { effectiveQty, genCode, openSessionIdForTable, nextDailySeq, orderDto, orderMoney, refreshOrder, requireOrder, tableNamesOf, userName } from './common.ts';
import { requireOpenSession, sessionForTableTx } from './sessions.ts';

type Line = z.infer<typeof OrderLineInput>;

interface BuiltLine {
  itemId: string;
  name: string;
  variantId: string | null;
  variantName: string;
  unitPrice: number;
  options: SelectedOptionDto[];
  optionsPrice: number;
  station: string;
  noPrep: boolean;
}

/**
 * Kiểm & chốt một món theo danh mục hiện tại: size bắt buộc khi món có nhiều size, nhóm tùy chọn
 * single/multi/required/min–max, món hết (BR-08) và lựa chọn thêm hết (BR-07). Giá tính lại ở máy chủ.
 */
export function buildLine(ctx: AppContext, line: Omit<Line, 'qty' | 'note'>, o: { preorder?: boolean } = {}): BuiltLine {
  const m = ctx.db.get<Row>('SELECT * FROM menu_items WHERE id = ?', line.itemId);
  if (!m || !m.active) throw badRequest('Món không tồn tại');
  // Đặt trước (đơn đặt bánh) không phụ thuộc còn / hết của quầy; chỉ nhận sản phẩm cho đặt trước
  if (o.preorder) {
    if (!m.orderable) throw conflict('NOT_ORDERABLE', `"${m.name}" không nhận đặt trước`);
  } else if (!m.available) throw conflict('ITEM_UNAVAILABLE', `Món "${m.name}" đã hết`);
  const variants = ctx.db.all<Row>('SELECT * FROM product_variants WHERE item_id = ? ORDER BY sort', m.id);
  let variant: Row | null = null;
  if (line.variantId) {
    variant = variants.find((v) => v.id === line.variantId) ?? null;
    if (!variant) throw badRequest(`Size không hợp lệ cho "${m.name}"`);
  } else if (variants.length === 1) variant = variants[0]!;
  else if (variants.length > 1) throw badRequest(`Chọn size cho "${m.name}"`);

  const groups = ctx.db.all<Row>(
    'SELECT g.* FROM product_option_groups pog JOIN option_groups g ON g.id = pog.group_id WHERE pog.item_id = ? AND g.active = 1 ORDER BY pog.sort',
    m.id,
  );
  const picked = [...new Set(line.optionIds)];
  const options: SelectedOptionDto[] = [];
  const used = new Set<string>();
  for (const g of groups) {
    const opts = ctx.db.all<Row>('SELECT * FROM options WHERE group_id = ? ORDER BY sort', g.id);
    const chosen = opts.filter((o) => picked.includes(o.id));
    const min = g.required ? Math.max(1, g.min_select) : g.min_select;
    const max = g.select_type === 'single' ? 1 : g.max_select || Infinity;
    if (chosen.length < min) throw badRequest(`Chọn ${g.name} cho "${m.name}"`);
    if (chosen.length > max) throw badRequest(`${g.name}: chọn tối đa ${max}`);
    for (const o of chosen) {
      if (!o.available) throw conflict('OPTION_UNAVAILABLE', `"${o.name}" đã hết`);
      used.add(o.id);
      options.push({ groupName: g.name, name: o.name, priceDelta: o.price_delta });
    }
  }
  if (picked.some((id) => !used.has(id))) throw badRequest(`Tùy chọn không áp dụng cho "${m.name}"`);
  return {
    itemId: m.id,
    name: m.name,
    variantId: variant?.id ?? null,
    variantName: variant?.name ?? '',
    unitPrice: variant ? variant.price : m.price,
    options,
    optionsPrice: options.reduce((n, o) => n + o.priceDelta, 0),
    station: m.station,
    noPrep: !!m.no_cook,
  };
}

function insertLine(ctx: AppContext, actor: Actor, orderId: string, roundId: string, b: BuiltLine, qty: number, note: string): string {
  const now = ctx.now();
  const id = uuidv7();
  ctx.db.run(
    `INSERT INTO order_items(id, order_id, round_id, item_id, name, variant_id, variant_name, unit_price, options_json, options_price, qty, note, station, no_prep, made_qty, served_qty, void_qty, label_prints, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,0,?,?,?)`,
    id,
    orderId,
    roundId,
    b.itemId,
    b.name,
    b.variantId,
    b.variantName,
    b.unitPrice,
    JSON.stringify(b.options),
    b.optionsPrice,
    qty,
    note,
    b.station,
    b.noPrep ? 1 : 0,
    b.noPrep ? qty : 0, // món không cần chuẩn bị: coi như đã xong, chờ giao
    actor.userId,
    now,
    now,
  );
  return id;
}

function insertRound(ctx: AppContext, actor: Actor, orderId: string, clientKey: string, hold: boolean): string {
  const now = ctx.now();
  const n = (ctx.db.get<Row>('SELECT COALESCE(MAX(round_no), 0) AS n FROM order_rounds WHERE order_id = ?', orderId)!.n as number) + 1;
  const id = uuidv7();
  ctx.db.run('INSERT INTO order_rounds(id, order_id, round_no, client_key, held, sent_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', id, orderId, n, clientKey, hold ? 1 : 0, hold ? null : now, actor.userId, now);
  return id;
}

/** Tạo bản ghi đơn (chưa có món). Gọi trong transaction. */
function insertOrder(ctx: AppContext, actor: Actor, o: { mode: string; sessionId: string | null; parentId?: string | null; customerName?: string; note?: string; clientKey?: string | null }): string {
  const day = shopDay(ctx);
  const now = ctx.now();
  const id = uuidv7();
  const code = genCode('DH', day, nextDailySeq(ctx, 'order', day));
  const pickup = nextDailySeq(ctx, 'pickup', day);
  ctx.db.run(
    `INSERT INTO orders(id, code, day, pickup_no, service_mode, session_id, parent_order_id, status, pay_status, customer_name, note, client_key, created_by, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,'draft','unpaid',?,?,?,?,?,?)`,
    id,
    code,
    day,
    pickup,
    o.mode,
    o.sessionId,
    o.parentId ?? null,
    o.customerName ?? '',
    o.note ?? '',
    o.clientKey ?? null,
    actor.userId,
    now,
    now,
  );
  if (o.sessionId) ctx.db.run('UPDATE dining_sessions SET updated_at = ? WHERE id = ?', now, o.sessionId);
  return id;
}

function enabledModes(ctx: AppContext): string[] {
  return ctx.getSetting<{ serviceModes?: string[] }>('shop', {}).serviceModes ?? ['tai_ban', 'tai_quay', 'tu_nhan', 'mang_ve'];
}

/** Tạo đơn mới (POS tại quầy hoặc đơn mới trong phiên bàn). clientKey chống tạo trùng (BR-14). */
export function createOrder(ctx: AppContext, actor: Actor, i: z.infer<typeof CreateOrderInput>): OrderDto {
  requirePerm(actor, 'order.create');
  if (!enabledModes(ctx).includes(i.serviceMode)) throw conflict('MODE_DISABLED', 'Hình thức phục vụ này đang tắt trong Cài đặt');
  let id = '';
  ctx.db.tx(() => {
    const dup = ctx.db.get<Row>('SELECT id FROM orders WHERE client_key = ?', i.clientKey);
    if (dup) {
      id = dup.id;
      return;
    }
    let sessionId: string | null = null;
    if (i.sessionId) sessionId = requireOpenSession(ctx, i.sessionId).id;
    else if (i.tableId) {
      if (!openSessionIdForTable(ctx, i.tableId)) requirePerm(actor, 'table.manage');
      sessionId = sessionForTableTx(ctx, actor, i.tableId);
    }
    if (i.serviceMode === 'tai_ban' && !sessionId) throw badRequest('Đơn tại bàn cần chọn bàn');
    if ((i.serviceMode === 'tu_nhan' || i.serviceMode === 'mang_ve') && sessionId) throw badRequest('Đơn tự nhận / mang về không gắn bàn');
    const built = i.items.map((l) => ({ b: buildLine(ctx, l), l }));
    id = insertOrder(ctx, actor, { mode: i.serviceMode, sessionId, customerName: i.customerName, note: i.note, clientKey: i.clientKey });
    if (built.length) {
      const roundId = insertRound(ctx, actor, id, `${i.clientKey}:r1`, i.hold);
      for (const { b, l } of built) insertLine(ctx, actor, id, roundId, b, l.qty, l.note);
    }
    refreshOrder(ctx, id);
    ctx.audit(actor, 'order.create', 'order', id, { mode: i.serviceMode, sessionId, items: i.items.length, hold: i.hold });
  });
  ctx.notify('orders', 'prep', 'tables', 'pickup');
  return orderDto(ctx, id);
}

/** Đơn đã thanh toán / đang có hóa đơn: không thêm món vào nữa. */
function isBilled(ctx: AppContext, o: Row): boolean {
  return o.pay_status !== 'unpaid' || !!orderMoney(ctx, o.id).openInvoiceId;
}

/**
 * Gọi thêm một đợt vào đơn. Đơn đã thu tiền / đang có hóa đơn → tự tạo **đơn bổ sung** cùng phiên,
 * cùng hình thức (BR-03); trả về đơn nhận món. Gửi lại cùng clientKey không tạo trùng (BR-14).
 */
export function addItems(ctx: AppContext, actor: Actor, orderId: string, i: z.infer<typeof AddItemsInput>): OrderDto {
  requirePerm(actor, 'order.create');
  let target = orderId;
  let changed = false;
  ctx.db.tx(() => {
    const dup = ctx.db.get<Row>('SELECT order_id FROM order_rounds WHERE client_key = ?', i.clientKey);
    if (dup) {
      target = dup.order_id;
      return;
    }
    const o = requireOrder(ctx, orderId);
    if (o.status === 'cancelled') throw conflict('ORDER_CANCELLED', 'Đơn đã hủy');
    if (o.session_id) requireOpenSession(ctx, o.session_id);
    const built = i.items.map((l) => ({ b: buildLine(ctx, l), l }));
    if (isBilled(ctx, o)) {
      target = insertOrder(ctx, actor, { mode: o.service_mode, sessionId: o.session_id, parentId: o.id, customerName: o.customer_name });
      ctx.audit(actor, 'order.supplement', 'order', target, { parent: o.id });
    }
    const roundId = insertRound(ctx, actor, target, i.clientKey, i.hold);
    for (const { b, l } of built) insertLine(ctx, actor, target, roundId, b, l.qty, l.note);
    refreshOrder(ctx, target);
    ctx.audit(actor, 'order.add', 'order', target, { count: i.items.length, hold: i.hold });
    changed = true;
  });
  if (changed) ctx.notify('orders', 'prep', 'tables', 'pickup');
  return orderDto(ctx, target);
}

/** Gửi các đợt đang giữ (nháp / chờ thu trước) xuống quầy chuẩn bị. Gọi trong transaction. */
export function sendHeldTx(ctx: AppContext, orderId: string): number {
  const r = ctx.db.run('UPDATE order_rounds SET held = 0, sent_at = ? WHERE order_id = ? AND held = 1', ctx.now(), orderId);
  if (r.changes) refreshOrder(ctx, orderId);
  return r.changes;
}

export function sendHeld(ctx: AppContext, actor: Actor, orderId: string): OrderDto {
  requirePerm(actor, 'order.create');
  ctx.db.tx(() => {
    const o = requireOrder(ctx, orderId);
    if (o.status === 'cancelled') throw conflict('ORDER_CANCELLED', 'Đơn đã hủy');
    if (sendHeldTx(ctx, orderId)) ctx.audit(actor, 'order.send', 'order', orderId, null);
  });
  ctx.notify('orders', 'prep', 'pickup', 'tables');
  return orderDto(ctx, orderId);
}

function itemRow(ctx: AppContext, id: string): Row {
  const it = ctx.db.get<Row>('SELECT * FROM order_items WHERE id = ?', id);
  if (!it) throw notFound('Món');
  return it;
}

function assertEditable(ctx: AppContext, o: Row): void {
  if (o.status === 'cancelled') throw conflict('ORDER_CANCELLED', 'Đơn đã hủy');
  if (o.session_id) requireOpenSession(ctx, o.session_id);
}

/** Sửa món CHƯA làm: số lượng, ghi chú, đổi size / tùy chọn — tính lại giá (BR-02). */
export function editItem(ctx: AppContext, actor: Actor, orderItemId: string, i: z.infer<typeof EditItemInput>): OrderDto {
  requirePerm(actor, 'order.edit');
  let orderId = '';
  ctx.db.tx(() => {
    const it = itemRow(ctx, orderItemId);
    orderId = it.order_id;
    const o = requireOrder(ctx, orderId);
    assertEditable(ctx, o);
    const changesPrice = i.qty !== undefined || i.variantId !== undefined || i.optionIds !== undefined;
    if (changesPrice) {
      if (it.made_qty > (it.no_prep ? it.qty : 0) || it.served_qty > 0 || it.void_qty > 0) throw conflict('ITEM_STARTED', 'Món đã làm / đã giao, dùng Đổi món hoặc Hủy món');
      if (isBilled(ctx, o)) throw conflict('ORDER_BILLED', 'Đơn đã có hóa đơn, hủy hóa đơn trước hoặc dùng Đổi món');
    }
    const before = { qty: it.qty, variant: it.variant_name, options: it.options_json, note: it.note };
    const now = ctx.now();
    if (i.variantId !== undefined || i.optionIds !== undefined) {
      const cur = JSON.parse(it.options_json) as SelectedOptionDto[];
      // Giữ tùy chọn cũ nếu không gửi optionIds: tra lại id theo tên trong nhóm đang gắn món
      const optionIds =
        i.optionIds ??
        cur
          .map((c) => ctx.db.get<Row>('SELECT o.id FROM options o JOIN option_groups g ON g.id = o.group_id JOIN product_option_groups pog ON pog.group_id = g.id WHERE pog.item_id = ? AND g.name = ? AND o.name = ?', it.item_id, c.groupName, c.name)?.id as string | undefined)
          .filter((x): x is string => !!x);
      const b = buildLine(ctx, { itemId: it.item_id, variantId: i.variantId ?? it.variant_id ?? undefined, optionIds });
      ctx.db.run(
        'UPDATE order_items SET variant_id = ?, variant_name = ?, unit_price = ?, options_json = ?, options_price = ?, updated_at = ? WHERE id = ?',
        b.variantId,
        b.variantName,
        b.unitPrice,
        JSON.stringify(b.options),
        b.optionsPrice,
        now,
        orderItemId,
      );
    }
    if (i.qty !== undefined) ctx.db.run('UPDATE order_items SET qty = ?, made_qty = CASE WHEN no_prep = 1 THEN ? ELSE made_qty END, updated_at = ? WHERE id = ?', i.qty, i.qty, now, orderItemId);
    if (i.note !== undefined) ctx.db.run('UPDATE order_items SET note = ?, updated_at = ? WHERE id = ?', i.note, now, orderItemId);
    refreshOrder(ctx, orderId);
    const after = ctx.db.get<Row>('SELECT qty, variant_name, options_json, note FROM order_items WHERE id = ?', orderItemId)!;
    ctx.audit(actor, 'order.edit', 'order_item', orderItemId, { order: orderId, reason: i.reason, before, after: { qty: after.qty, variant: after.variant_name, options: after.options_json, note: after.note } });
  });
  ctx.notify('orders', 'prep', 'tables');
  return orderDto(ctx, orderId);
}

/** Hủy một phần món trong giao dịch. Trả số món đã làm bị bỏ (hao hụt). */
function voidTx(ctx: AppContext, actor: Actor, it: Row, qty: number, reason: string): number {
  const needVoid = it.made_qty > 0 && !it.no_prep;
  if (needVoid ? !roleCan(actor.role, 'order.void') : !roleCan(actor.role, 'order.edit')) throw forbidden(needVoid ? 'Món đã làm, cần quyền hủy món đã làm' : undefined);
  const maxVoidable = it.qty - it.void_qty - it.served_qty; // không hủy phần đã giao khách
  if (maxVoidable <= 0) throw conflict('NOTHING_TO_VOID', 'Không còn món nào để hủy');
  if (qty > maxVoidable) throw badRequest(`Chỉ hủy được tối đa ${maxVoidable}`);
  const newVoid = it.void_qty + qty;
  const newEff = it.qty - newVoid;
  const newMade = Math.min(it.made_qty, newEff);
  const wasted = it.no_prep ? 0 : it.made_qty - newMade; // món đã làm rồi bỏ → hao hụt (kho ở GĐ2)
  ctx.db.run('UPDATE order_items SET void_qty = ?, made_qty = ?, updated_at = ? WHERE id = ?', newVoid, newMade, ctx.now(), it.id);
  ctx.db.run('INSERT INTO prep_item_events(id, order_item_id, kind, qty, station, reason, wasted, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)', uuidv7(), it.id, 'void', qty, it.station, reason, wasted, actor.userId, ctx.now());
  return wasted;
}

function assertNoOpenInvoice(ctx: AppContext, orderId: string): void {
  if (orderMoney(ctx, orderId).openInvoiceId) throw conflict('INVOICE_OPEN', 'Đơn đang có hóa đơn chờ thu, hủy hóa đơn trước');
}

/** Hủy một phần / toàn bộ món. Món đã làm cần quyền order.void; ghi lý do, hao hụt. Đơn đã trả → phát sinh tiền cần hoàn (BR-11). */
export function voidItem(ctx: AppContext, actor: Actor, orderItemId: string, i: z.infer<typeof VoidItemInput>): OrderDto {
  let orderId = '';
  ctx.db.tx(() => {
    const it = itemRow(ctx, orderItemId);
    orderId = it.order_id;
    const o = requireOrder(ctx, orderId);
    assertEditable(ctx, o);
    assertNoOpenInvoice(ctx, orderId);
    const wasted = voidTx(ctx, actor, it, i.qty, i.reason);
    refreshOrder(ctx, orderId);
    ctx.audit(actor, 'order.void', 'order_item', orderItemId, { order: orderId, name: it.name, qty: i.qty, reason: i.reason, wasted, amount: (it.unit_price + it.options_price) * i.qty });
  });
  ctx.notify('orders', 'prep', 'tables', 'pickup');
  return orderDto(ctx, orderId);
}

/**
 * Đổi món (BR-05): hủy qty món cũ (ghi hao hụt nếu đã làm) và thêm món mới. Đơn chưa thu → món mới vào
 * cùng đơn (chênh lệch tự tính vào tổng); đơn đã thu → món mới vào đơn bổ sung, món cũ thành tiền cần hoàn.
 */
export function swapItem(ctx: AppContext, actor: Actor, orderItemId: string, i: z.infer<typeof SwapItemInput>): OrderDto {
  requirePerm(actor, 'order.create');
  let target = '';
  ctx.db.tx(() => {
    const dup = ctx.db.get<Row>('SELECT order_id FROM order_rounds WHERE client_key = ?', i.clientKey);
    if (dup) {
      target = dup.order_id;
      return;
    }
    const it = itemRow(ctx, orderItemId);
    const o = requireOrder(ctx, it.order_id);
    assertEditable(ctx, o);
    assertNoOpenInvoice(ctx, o.id);
    const b = buildLine(ctx, i.line);
    const wasted = voidTx(ctx, actor, it, i.qty, i.reason);
    target = o.id;
    if (isBilled(ctx, o)) target = insertOrder(ctx, actor, { mode: o.service_mode, sessionId: o.session_id, parentId: o.id, customerName: o.customer_name });
    const roundId = insertRound(ctx, actor, target, i.clientKey, false);
    const newId = insertLine(ctx, actor, target, roundId, b, i.qty, i.line.note);
    refreshOrder(ctx, o.id);
    if (target !== o.id) refreshOrder(ctx, target);
    const diff = (b.unitPrice + b.optionsPrice - it.unit_price - it.options_price) * i.qty;
    ctx.audit(actor, 'order.swap', 'order_item', orderItemId, { order: o.id, to: newId, toOrder: target, from: it.name, toName: b.name, qty: i.qty, reason: i.reason, wasted, diff });
  });
  ctx.notify('orders', 'prep', 'tables', 'pickup');
  return orderDto(ctx, target);
}

/** Hủy đơn (khách bỏ về — BR-20): hủy mọi món chưa giao, ghi hao hụt; đơn đã trả → còn tiền cần hoàn. */
export function cancelOrder(ctx: AppContext, actor: Actor, orderId: string, reason: string): OrderDto {
  requirePerm(actor, 'order.edit');
  ctx.db.tx(() => {
    const o = requireOrder(ctx, orderId);
    if (o.status === 'cancelled') return;
    assertNoOpenInvoice(ctx, orderId);
    let wasted = 0;
    let served = 0;
    for (const it of ctx.db.all<Row>('SELECT * FROM order_items WHERE order_id = ?', orderId)) {
      served += it.served_qty;
      const rest = it.qty - it.void_qty - it.served_qty;
      if (rest > 0) wasted += voidTx(ctx, actor, it, rest, reason);
    }
    if (served === 0) ctx.db.run("UPDATE orders SET status = 'cancelled' WHERE id = ?", orderId);
    ctx.db.run('UPDATE orders SET cancelled_by = ?, cancelled_at = ?, cancel_reason = ? WHERE id = ?', actor.userId, ctx.now(), reason, orderId);
    refreshOrder(ctx, orderId);
    ctx.audit(actor, 'order.cancel', 'order', orderId, { reason, wasted, servedKept: served });
  });
  ctx.notify('orders', 'prep', 'tables', 'pickup');
  return orderDto(ctx, orderId);
}

/** Khách mang về / tự nhận chuyển sang ngồi bàn (BR-15): gắn đơn vào phiên của bàn (mở phiên nếu bàn trống). */
export function attachTable(ctx: AppContext, actor: Actor, orderId: string, tableId: string): OrderDto {
  requirePerm(actor, 'table.manage');
  ctx.db.tx(() => {
    const o = requireOrder(ctx, orderId);
    if (o.status === 'cancelled') throw conflict('ORDER_CANCELLED', 'Đơn đã hủy');
    if (o.session_id) throw conflict('ORDER_HAS_TABLE', 'Đơn đã gắn bàn, dùng Chuyển bàn');
    const sid = sessionForTableTx(ctx, actor, tableId);
    ctx.db.run("UPDATE orders SET session_id = ?, service_mode = 'tai_ban', updated_at = ? WHERE id = ?", sid, ctx.now(), orderId);
    ctx.audit(actor, 'order.attach_table', 'order', orderId, { tableId, from: o.service_mode });
  });
  ctx.notify('orders', 'tables', 'pickup', 'prep');
  return orderDto(ctx, orderId);
}

/** Tách một phần món sang đơn mới cùng phiên để trả riêng (BR-19). Chỉ tách đơn chưa thu tiền. */
export function splitOrder(ctx: AppContext, actor: Actor, orderId: string, i: z.infer<typeof SplitOrderInput>): OrderDto {
  requirePerm(actor, 'order.edit');
  let newId = '';
  ctx.db.tx(() => {
    const o = requireOrder(ctx, orderId);
    assertEditable(ctx, o);
    if (isBilled(ctx, o)) throw conflict('ORDER_BILLED', 'Đơn đã có hóa đơn, không tách được');
    newId = insertOrder(ctx, actor, { mode: o.service_mode, sessionId: o.session_id, parentId: o.id, customerName: o.customer_name });
    const now = ctx.now();
    for (const s of i.items) {
      const it = itemRow(ctx, s.orderItemId);
      if (it.order_id !== orderId) throw badRequest('Món không thuộc đơn này');
      const eff = effectiveQty(it);
      if (s.qty > eff) throw badRequest(`"${it.name}" chỉ còn ${eff} món`);
      const round = ctx.db.get<Row>('SELECT * FROM order_rounds WHERE id = ?', it.round_id)!;
      // Giữ đợt (để BDS vẫn thấy giờ gửi): tạo đợt tương ứng trong đơn mới
      let roundId = ctx.db.get<Row>('SELECT id FROM order_rounds WHERE order_id = ? AND client_key = ?', newId, `${newId}:${round.id}`)?.id as string | undefined;
      if (!roundId) {
        roundId = uuidv7();
        const n = (ctx.db.get<Row>('SELECT COALESCE(MAX(round_no), 0) AS n FROM order_rounds WHERE order_id = ?', newId)!.n as number) + 1;
        ctx.db.run('INSERT INTO order_rounds(id, order_id, round_no, client_key, held, sent_at, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', roundId, newId, n, `${newId}:${round.id}`, round.held, round.sent_at, actor.userId, round.created_at);
      }
      if (s.qty === eff) {
        ctx.db.run('UPDATE order_items SET order_id = ?, round_id = ?, updated_at = ? WHERE id = ?', newId, roundId, now, it.id);
        continue;
      }
      if (it.void_qty > 0) throw conflict('ITEM_HAS_VOID', `"${it.name}" có món đã hủy, chỉ tách được cả dòng còn lại sau khi tạo lại`);
      // Tách số lượng: chia phần đã làm / đã giao hợp lệ (đã giao ≤ đã làm ≤ số lượng)
      const nServed = Math.min(s.qty, it.served_qty);
      const nMade = Math.min(s.qty, it.made_qty);
      const nid = uuidv7();
      ctx.db.run(
        `INSERT INTO order_items(id, order_id, round_id, item_id, name, variant_id, variant_name, unit_price, options_json, options_price, qty, note, station, no_prep, made_qty, served_qty, void_qty, label_prints, created_by, created_at, updated_at)
         SELECT ?, ?, ?, item_id, name, variant_id, variant_name, unit_price, options_json, options_price, ?, note, station, no_prep, ?, ?, 0, 0, created_by, created_at, ? FROM order_items WHERE id = ?`,
        nid,
        newId,
        roundId,
        s.qty,
        nMade,
        nServed,
        now,
        it.id,
      );
      ctx.db.run('UPDATE order_items SET qty = qty - ?, made_qty = made_qty - ?, served_qty = served_qty - ?, updated_at = ? WHERE id = ?', s.qty, nMade, nServed, now, it.id);
    }
    refreshOrder(ctx, orderId);
    refreshOrder(ctx, newId);
    ctx.audit(actor, 'order.split', 'order', orderId, { to: newId, items: i.items });
  });
  ctx.notify('orders', 'prep', 'tables');
  return orderDto(ctx, newId);
}

/** Gộp đơn `fromOrderId` vào đơn này (cùng phiên, cả hai chưa thu tiền). */
export function mergeOrders(ctx: AppContext, actor: Actor, orderId: string, fromOrderId: string): OrderDto {
  requirePerm(actor, 'order.edit');
  ctx.db.tx(() => {
    if (orderId === fromOrderId) throw badRequest('Chọn đơn khác để gộp');
    const a = requireOrder(ctx, orderId);
    const b = requireOrder(ctx, fromOrderId);
    assertEditable(ctx, a);
    assertEditable(ctx, b);
    if (!a.session_id || a.session_id !== b.session_id) throw conflict('NOT_SAME_SESSION', 'Chỉ gộp được đơn cùng bàn');
    if (isBilled(ctx, a) || isBilled(ctx, b)) throw conflict('ORDER_BILLED', 'Đơn đã có hóa đơn, không gộp được');
    const maxA = ctx.db.get<Row>('SELECT COALESCE(MAX(round_no), 0) AS n FROM order_rounds WHERE order_id = ?', orderId)!.n as number;
    ctx.db.run('UPDATE order_rounds SET order_id = ?, round_no = round_no + ? WHERE order_id = ?', orderId, maxA, fromOrderId);
    ctx.db.run('UPDATE order_items SET order_id = ? WHERE order_id = ?', orderId, fromOrderId);
    ctx.db.run("UPDATE orders SET status = 'cancelled', cancelled_by = ?, cancelled_at = ?, cancel_reason = ? WHERE id = ?", actor.userId, ctx.now(), `Gộp vào đơn ${a.code}`, fromOrderId);
    refreshOrder(ctx, orderId);
    ctx.audit(actor, 'order.merge', 'order', orderId, { from: fromOrderId });
  });
  ctx.notify('orders', 'prep', 'tables', 'pickup');
  return orderDto(ctx, orderId);
}

export function setOrderNote(ctx: AppContext, actor: Actor, orderId: string, note: string, customerName: string): OrderDto {
  requirePerm(actor, 'order.create');
  ctx.db.tx(() => {
    requireOrder(ctx, orderId);
    ctx.db.run('UPDATE orders SET note = ?, customer_name = ?, updated_at = ? WHERE id = ?', note, customerName, ctx.now(), orderId);
    ctx.audit(actor, 'order.note', 'order', orderId, { note, customerName });
  });
  ctx.notify('orders', 'pickup');
  return orderDto(ctx, orderId);
}

export function getOrder(ctx: AppContext, actor: Actor, id: string): OrderDto {
  if (!roleCan(actor.role, 'order.create') && !roleCan(actor.role, 'payment.process') && !roleCan(actor.role, 'serve.confirm') && !roleCan(actor.role, 'report.view')) throw forbidden();
  return orderDto(ctx, id);
}

/** Lịch sử đơn hàng: lọc theo ngày, hình thức, trạng thái chuẩn bị / thanh toán, tìm mã / số / tên khách. */
export function listOrders(ctx: AppContext, actor: Actor, q: z.infer<typeof OrderQuery>): OrderRowDto[] {
  if (!roleCan(actor.role, 'payment.process') && !roleCan(actor.role, 'report.view') && !roleCan(actor.role, 'order.create')) throw forbidden();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (q.from) {
    where.push('o.day >= ?');
    params.push(q.from);
  }
  if (q.to) {
    where.push('o.day <= ?');
    params.push(q.to);
  }
  if (q.mode) {
    where.push('o.service_mode = ?');
    params.push(q.mode);
  }
  if (q.status) {
    where.push('o.status = ?');
    params.push(q.status);
  }
  if (q.pay) {
    where.push('o.pay_status = ?');
    params.push(q.pay);
  }
  if (q.q) {
    where.push("(o.code LIKE ? OR o.customer_name LIKE ? OR o.note LIKE ? OR CAST(o.pickup_no AS TEXT) = ? OR o.session_id IN (SELECT st.session_id FROM session_tables st JOIN dining_tables t ON t.id = st.table_id WHERE t.name LIKE ?))");
    const like = `%${q.q}%`;
    params.push(like, like, like, q.q, like);
  }
  const rows = ctx.db.all<Row>(
    `SELECT o.*, (SELECT COALESCE(SUM(qty - void_qty), 0) FROM order_items WHERE order_id = o.id) AS cups
     FROM orders o ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY o.created_at DESC LIMIT ?`,
    ...params,
    q.limit,
  );
  return rows.map((o) => {
    const m = orderMoney(ctx, o.id);
    return {
      id: o.id,
      code: o.code,
      pickupNo: o.pickup_no,
      serviceMode: o.service_mode,
      tableNames: tableNamesOf(ctx, o.session_id),
      status: o.status,
      payStatus: o.pay_status,
      cups: o.cups,
      total: m.total,
      paid: m.paid,
      createdBy: userName(ctx, o.created_by),
      createdAt: o.created_at,
      note: o.note,
    };
  });
}
