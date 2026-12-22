// SPDX-License-Identifier: GPL-3.0-or-later
// Quầy chuẩn bị — BDS (mục 5): một nguồn dữ liệu, ba chế độ xem (theo đơn / theo bàn / theo món gộp mẻ);
// đánh dấu làm xong từng phần, hoàn tác có lý do. Ra đồ (mục 6): xác nhận giao từng phần (BR-10);
// màn gọi số nhận đồ; tem 1 tem / món, in lại không tạo yêu cầu làm (BR-12).
import type { z } from 'zod';
import {
  SERVICE_MODE_LABELS,
  type BdsDishDto,
  type BdsDto,
  type BdsItemDto,
  type BdsOrderGroupDto,
  type BdsTableGroupDto,
  type CupLabelDto,
  type PickupBoardDto,
  type PrepBatchInput,
  type ServeBatchInput,
  type ServingOrderDto,
  type ServiceMode,
  type UndoMadeInput,
} from '@bakery/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, forbidden, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { roleCan } from '@bakery/shared';
import { dishKey, effectiveQty, parseOptions, pendingQty, readyQty, refreshOrder, requireOrder, tableNamesOf, userName, whereOf } from './common.ts';
import { requirePerm } from './perm.ts';
import { shopDay } from './shop.ts';

/** Tên bàn của các phiên đang mở (ghép bàn: "Bàn 01 + Bàn 05"). */
function sessionNames(ctx: AppContext): Map<string, string> {
  const m = new Map<string, string>();
  for (const r of ctx.db.all<Row>(
    `SELECT st.session_id, t.name FROM session_tables st JOIN dining_tables t ON t.id = st.table_id
     JOIN dining_sessions s ON s.id = st.session_id WHERE s.status <> 'closed' ORDER BY t.sort, t.name`,
  )) {
    const cur = m.get(r.session_id);
    m.set(r.session_id, cur ? `${cur} + ${r.name}` : r.name);
  }
  return m;
}

const modeLabel = (m: string) => SERVICE_MODE_LABELS[m as ServiceMode] ?? m;

/** BDS: các món đã gửi quầy, còn phải làm, của đơn chưa hủy. Lọc theo trạm nếu có. */
export function bds(ctx: AppContext, actor: Actor, station?: string): BdsDto {
  requirePerm(actor, 'prep.view');
  const names = sessionNames(ctx);
  const rows = ctx.db.all<Row>(
    `SELECT oi.*, o.code, o.pickup_no, o.service_mode, o.session_id, o.pay_status, r.sent_at
     FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN order_rounds r ON r.id = oi.round_id
     WHERE o.status IN ('placed','done') AND r.held = 0 AND oi.no_prep = 0 AND oi.qty - oi.void_qty - oi.made_qty > 0
     ${station ? 'AND oi.station = ?' : ''} ORDER BY r.sent_at, oi.created_at`,
    ...(station ? [station] : []),
  );
  const now = ctx.now();
  const orders = new Map<string, BdsOrderGroupDto>();
  const tables = new Map<string, BdsTableGroupDto>();
  const dishes = new Map<string, BdsDishDto>();
  let totalPending = 0;
  for (const r of rows) {
    const pending = pendingQty(r);
    totalPending += pending;
    const tableName = r.session_id ? (names.get(r.session_id) ?? '?') : `${modeLabel(r.service_mode)} #${r.pickup_no}`;
    const it: BdsItemDto = {
      orderItemId: r.id,
      orderId: r.order_id,
      orderCode: r.code,
      pickupNo: r.pickup_no,
      serviceMode: r.service_mode,
      tableName,
      name: r.name,
      variantName: r.variant_name,
      station: r.station,
      options: parseOptions(r.options_json),
      note: r.note,
      qty: effectiveQty(r),
      madeQty: r.made_qty,
      pending,
      waitingMs: now - (r.sent_at ?? r.created_at),
    };
    // theo đơn
    let og = orders.get(r.order_id);
    if (!og) {
      og = { orderId: r.order_id, code: r.code, pickupNo: r.pickup_no, serviceMode: r.service_mode, tableName, payStatus: r.pay_status, sentAt: r.sent_at ?? r.created_at, items: [] };
      orders.set(r.order_id, og);
    }
    og.items.push(it);
    // theo bàn (đơn không gắn bàn: gom theo hình thức)
    const tk = r.session_id ?? `mode:${r.service_mode}`;
    let tg = tables.get(tk);
    if (!tg) {
      tg = { key: tk, tableName: r.session_id ? tableName : modeLabel(r.service_mode), since: r.sent_at ?? r.created_at, items: [] };
      tables.set(tk, tg);
    }
    tg.items.push(it);
    // theo món: gộp tên + size + tùy chọn để pha theo mẻ, giữ breakdown từng đơn
    const key = dishKey(r.name, r.variant_name, r.station, it.options);
    let d = dishes.get(key);
    if (!d) {
      d = { key, name: r.name, variantName: r.variant_name, station: r.station, options: it.options, totalPending: 0, refs: [] };
      dishes.set(key, d);
    }
    d.totalPending += pending;
    d.refs.push(it);
  }
  return {
    totalPending,
    orders: [...orders.values()],
    tables: [...tables.values()].sort((a, b) => a.since - b.since),
    dishes: [...dishes.values()].sort((a, b) => b.totalPending - a.totalPending),
  };
}

function itemRow(ctx: AppContext, id: string): Row {
  const it = ctx.db.get<Row>('SELECT oi.*, r.held FROM order_items oi JOIN order_rounds r ON r.id = oi.round_id WHERE oi.id = ?', id);
  if (!it) throw notFound('Món');
  return it;
}

/** Làm xong một hoặc nhiều món trong một giao dịch (xong một món / cả mẻ / cả đơn). */
export function markMade(ctx: AppContext, actor: Actor, i: z.infer<typeof PrepBatchInput>): { ok: true } {
  requirePerm(actor, 'prep.update');
  ctx.db.tx(() => {
    const touched = new Set<string>();
    for (const x of i.items) {
      const it = itemRow(ctx, x.orderItemId);
      if (it.held) throw conflict('ITEM_HELD', `"${it.name}" chưa gửi quầy chuẩn bị`);
      const o = requireOrder(ctx, it.order_id);
      if (o.status === 'cancelled') throw conflict('ORDER_CANCELLED', 'Đơn đã hủy');
      const pending = pendingQty(it);
      if (pending <= 0) throw conflict('NOTHING_PENDING', `"${it.name}" đã làm xong hết`);
      if (x.qty > pending) throw badRequest(`"${it.name}" chỉ còn ${pending} món phải làm`);
      ctx.db.run('UPDATE order_items SET made_qty = made_qty + ?, updated_at = ? WHERE id = ?', x.qty, ctx.now(), it.id);
      ctx.db.run('INSERT INTO prep_item_events(id, order_item_id, kind, qty, station, user_id, created_at) VALUES (?,?,?,?,?,?,?)', uuidv7(), it.id, 'made', x.qty, it.station, actor.userId, ctx.now());
      touched.add(it.order_id);
    }
    for (const id of touched) refreshOrder(ctx, id);
    ctx.audit(actor, 'prep.made', 'order_item', i.items.length === 1 ? i.items[0]!.orderItemId : null, { items: i.items });
  });
  ctx.notify('prep', 'orders', 'tables', 'pickup');
  return { ok: true };
}

/** Hoàn tác "làm xong" (bấm nhầm / món hỏng phải làm lại — ghi lý do, hao hụt ở GĐ2). */
export function undoMade(ctx: AppContext, actor: Actor, i: z.infer<typeof UndoMadeInput>): { ok: true } {
  requirePerm(actor, 'prep.update');
  ctx.db.tx(() => {
    const it = itemRow(ctx, i.orderItemId);
    if (it.no_prep) throw badRequest('Món không cần chuẩn bị');
    const can = it.made_qty - it.served_qty;
    if (can <= 0) throw conflict('NOTHING_READY', 'Không còn món làm xong chưa giao để hoàn tác');
    if (i.qty > can) throw badRequest(`Chỉ hoàn tác được tối đa ${can}`);
    ctx.db.run('UPDATE order_items SET made_qty = made_qty - ?, updated_at = ? WHERE id = ?', i.qty, ctx.now(), it.id);
    ctx.db.run('INSERT INTO prep_item_events(id, order_item_id, kind, qty, station, reason, user_id, created_at) VALUES (?,?,?,?,?,?,?,?)', uuidv7(), it.id, 'undo_made', i.qty, it.station, i.reason, actor.userId, ctx.now());
    refreshOrder(ctx, it.order_id);
    ctx.audit(actor, 'prep.undo', 'order_item', it.id, { qty: i.qty, reason: i.reason });
  });
  ctx.notify('prep', 'orders', 'tables', 'pickup');
  return { ok: true };
}

/** Màn giao đồ: đơn có món đã làm xong chờ giao, theo hình thức phục vụ. */
export function servingList(ctx: AppContext, actor: Actor): ServingOrderDto[] {
  requirePerm(actor, 'serve.confirm');
  const names = sessionNames(ctx);
  const orders = ctx.db.all<Row>(
    `SELECT DISTINCT o.* FROM orders o JOIN order_items oi ON oi.order_id = o.id
     WHERE o.status IN ('placed','done') AND oi.made_qty > oi.served_qty ORDER BY o.done_at IS NULL, o.done_at, o.created_at`,
  );
  return orders.map((o) => {
    const items = ctx.db.all<Row>('SELECT oi.*, r.held FROM order_items oi JOIN order_rounds r ON r.id = oi.round_id WHERE oi.order_id = ? ORDER BY oi.created_at', o.id);
    const open = items.filter((r) => effectiveQty(r) > r.served_qty);
    return {
      orderId: o.id,
      code: o.code,
      pickupNo: o.pickup_no,
      serviceMode: o.service_mode,
      tableName: o.session_id ? (names.get(o.session_id) ?? tableNamesOf(ctx, o.session_id).join(' + ')) : modeLabel(o.service_mode),
      payStatus: o.pay_status,
      customerName: o.customer_name,
      items: open.map((r) => ({
        orderItemId: r.id,
        name: r.name,
        variantName: r.variant_name,
        options: parseOptions(r.options_json),
        note: r.note,
        readyQty: readyQty(r),
        remainingQty: effectiveQty(r) - r.served_qty,
      })),
      readyAll: open.every((r) => r.made_qty >= effectiveQty(r)),
    };
  });
}

/** Xác nhận đã giao từng phần (BR-10): served_qty tăng dần, không vượt số đã làm. */
export function serve(ctx: AppContext, actor: Actor, i: z.infer<typeof ServeBatchInput>): { ok: true } {
  requirePerm(actor, 'serve.confirm');
  ctx.db.tx(() => {
    const touched = new Set<string>();
    for (const x of i.items) {
      const it = itemRow(ctx, x.orderItemId);
      const ready = readyQty(it);
      if (ready <= 0) throw conflict('NOTHING_READY', `"${it.name}" chưa có món nào làm xong`);
      if (x.qty > ready) throw badRequest(`"${it.name}" chỉ có ${ready} món sẵn sàng`);
      ctx.db.run('UPDATE order_items SET served_qty = served_qty + ?, updated_at = ? WHERE id = ?', x.qty, ctx.now(), it.id);
      ctx.db.run('INSERT INTO prep_item_events(id, order_item_id, kind, qty, station, user_id, created_at) VALUES (?,?,?,?,?,?,?)', uuidv7(), it.id, 'serve', x.qty, it.station, actor.userId, ctx.now());
      touched.add(it.order_id);
    }
    for (const id of touched) refreshOrder(ctx, id);
    ctx.audit(actor, 'order.serve', 'order_item', i.items.length === 1 ? i.items[0]!.orderItemId : null, { items: i.items });
  });
  ctx.notify('prep', 'orders', 'tables', 'pickup');
  return { ok: true };
}

/**
 * Màn gọi số (TV): đơn trong ngày không gắn bàn hoặc tại quầy. "Đang làm" = còn món chưa làm;
 * "Mời nhận đồ" = mọi món đã làm, chưa giao hết.
 */
export function pickupBoard(ctx: AppContext, actor: Actor): PickupBoardDto {
  if (!roleCan(actor.role, 'prep.view') && !roleCan(actor.role, 'serve.confirm') && !roleCan(actor.role, 'order.create')) throw forbidden();
  const day = shopDay(ctx);
  const rows = ctx.db.all<Row>(
    `SELECT * FROM orders WHERE day = ? AND service_mode IN ('tai_quay','tu_nhan','mang_ve','giao_hang') AND status IN ('placed','done') ORDER BY pickup_no`,
    day,
  );
  return {
    making: rows.filter((o) => o.status === 'placed').map((o) => ({ pickupNo: o.pickup_no, code: o.code })),
    ready: rows
      .filter((o) => o.status === 'done')
      .sort((a, b) => (a.done_at ?? 0) - (b.done_at ?? 0))
      .map((o) => ({ pickupNo: o.pickup_no, code: o.code, customerName: o.customer_name, readyAt: o.done_at ?? o.updated_at })),
  };
}

/** Tem: 1 tem / món (món cần chuẩn bị), đánh số i/n trong đơn. */
export function labels(ctx: AppContext, actor: Actor, orderId: string, orderItemId?: string): CupLabelDto[] {
  requirePerm(actor, 'label.print');
  const o = requireOrder(ctx, orderId);
  const where = whereOf(tableNamesOf(ctx, o.session_id), o.service_mode, SERVICE_MODE_LABELS);
  const items = ctx.db.all<Row>('SELECT * FROM order_items WHERE order_id = ? AND no_prep = 0 AND qty - void_qty > 0 ORDER BY created_at', orderId);
  const total = items.reduce((n, r) => n + effectiveQty(r), 0);
  const out: CupLabelDto[] = [];
  let idx = 0;
  for (const r of items) {
    for (let k = 0; k < effectiveQty(r); k++) {
      idx++;
      if (orderItemId && r.id !== orderItemId) continue;
      out.push({
        orderItemId: r.id,
        orderCode: o.code,
        pickupNo: o.pickup_no,
        where,
        name: r.name,
        variantName: r.variant_name,
        options: parseOptions(r.options_json),
        note: r.note,
        index: idx,
        total,
        createdAt: r.created_at,
        staff: userName(ctx, r.created_by),
      });
    }
  }
  return out;
}

/** Ghi nhận đã in / in lại tem: chỉ tăng bộ đếm + nhật ký, KHÔNG tạo yêu cầu làm mới (BR-12). */
export function labelsPrinted(ctx: AppContext, actor: Actor, orderId: string, orderItemId?: string): { ok: true } {
  requirePerm(actor, 'label.print');
  ctx.db.tx(() => {
    requireOrder(ctx, orderId);
    if (orderItemId) ctx.db.run('UPDATE order_items SET label_prints = label_prints + 1 WHERE id = ? AND order_id = ?', orderItemId, orderId);
    else ctx.db.run('UPDATE order_items SET label_prints = label_prints + 1 WHERE order_id = ? AND no_prep = 0', orderId);
    ctx.audit(actor, 'label.print', 'order', orderId, { orderItemId: orderItemId ?? null });
  });
  return { ok: true };
}
