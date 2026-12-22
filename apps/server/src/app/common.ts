// SPDX-License-Identifier: GPL-3.0-or-later
// Hàm dùng chung cho phần bán tại quầy: sinh mã, số lượng theo trạng thái của món, tính lại trạng thái
// đơn (chuẩn bị) và trạng thái thanh toán (độc lập với chuẩn bị — mục 8 đặc tả).
import type { OrderDto, OrderItemDto, OrderItemStatus, OrderStatus, PayStatus, SelectedOptionDto, ServiceMode } from '@bakery/shared';
import type { AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { notFound } from '../core/errors.ts';
import { syncOrderStock } from './bakery/lots.ts';

/** Số thứ tự tăng dần theo ngày cho một loại mã (phiên, đơn, hóa đơn, số nhận đồ). Gọi trong transaction. */
export function nextDailySeq(ctx: AppContext, scope: string, day: string): number {
  const key = `seq:${scope}:${day}`;
  const cur = Number(ctx.getMeta(key) ?? '0') + 1;
  ctx.setMeta(key, String(cur));
  return cur;
}

/** Mã hiển thị: tiền tố + yyMMdd + 4 số, vd DH2612160007. */
export function genCode(prefix: string, day: string, seq: number): string {
  return `${prefix}${day.slice(2).replace(/-/g, '')}${String(seq).padStart(4, '0')}`;
}

// Các hàm dưới nhận một dòng order_items (Row) với qty/void_qty/made_qty/served_qty.
export const effectiveQty = (r: Row) => Math.max(0, r.qty - r.void_qty);
/** Còn phải làm (chờ làm + đang làm). */
export const pendingQty = (r: Row) => Math.max(0, r.qty - r.void_qty - r.made_qty);
/** Đã làm xong, chờ giao. */
export const readyQty = (r: Row) => Math.max(0, r.made_qty - r.served_qty);
export const lineTotal = (r: Row) => (r.unit_price + r.options_price) * effectiveQty(r);

export function itemStatus(r: Row & { held?: number }): OrderItemStatus {
  const eff = effectiveQty(r);
  if (eff <= 0) return 'void';
  if (r.served_qty >= eff) return 'served';
  if (r.made_qty > r.served_qty) return 'ready';
  if (r.held) return 'held';
  if (r.made_qty > 0) return 'making';
  return 'queued';
}

export function parseOptions(json: string): SelectedOptionDto[] {
  try {
    const a = JSON.parse(json);
    return Array.isArray(a) ? a.map((o) => ({ groupName: o.groupName ?? '', name: String(o.name ?? ''), priceDelta: Number(o.priceDelta ?? 0) })) : [];
  } catch {
    return [];
  }
}

/** Khóa gộp món giống nhau ở màn chuẩn bị "theo món": tên + size + trạm + tùy chọn (BR-01). */
export function dishKey(name: string, variant: string, station: string, opts: SelectedOptionDto[]): string {
  return [name, variant, station, ...opts.map((o) => `${o.groupName}:${o.name}`).sort()].join('|');
}

export function orderItemDto(r: Row): OrderItemDto {
  return {
    id: r.id,
    roundNo: r.round_no,
    held: !!r.held,
    itemId: r.item_id,
    name: r.name,
    variantId: r.variant_id ?? null,
    variantName: r.variant_name,
    unitPrice: r.unit_price,
    options: parseOptions(r.options_json),
    optionsPrice: r.options_price,
    qty: r.qty,
    note: r.note,
    station: r.station,
    noPrep: !!r.no_prep,
    madeQty: r.made_qty,
    servedQty: r.served_qty,
    voidQty: r.void_qty,
    labelPrints: r.label_prints,
    status: itemStatus(r),
    lineTotal: lineTotal(r),
    createdAt: r.created_at,
  };
}

/** Phiên đang mở (open/paying) chiếm một bàn, nếu có. */
export function openSessionIdForTable(ctx: AppContext, tableId: string): string | null {
  const r = ctx.db.get<Row>(
    `SELECT s.id FROM dining_sessions s JOIN session_tables st ON st.session_id = s.id
     WHERE st.table_id = ? AND s.status IN ('open','paying') LIMIT 1`,
    tableId,
  );
  return r?.id ?? null;
}

export function tableNamesOf(ctx: AppContext, sessionId: string | null): string[] {
  if (!sessionId) return [];
  return ctx.db.all<Row>('SELECT t.name FROM session_tables st JOIN dining_tables t ON t.id = st.table_id WHERE st.session_id = ? ORDER BY t.sort, t.name', sessionId).map((r) => r.name as string);
}

export function orderItems(ctx: AppContext, orderId: string): Row[] {
  return ctx.db.all<Row>(
    `SELECT oi.*, r.round_no, r.held FROM order_items oi JOIN order_rounds r ON r.id = oi.round_id
     WHERE oi.order_id = ? ORDER BY r.round_no, oi.created_at`,
    orderId,
  );
}

export function orderTotal(ctx: AppContext, orderId: string): number {
  return ctx.db.get<Row>('SELECT COALESCE(SUM((unit_price + options_price) * (qty - void_qty)), 0) AS s FROM order_items WHERE order_id = ?', orderId)!.s as number;
}

export function requireOrder(ctx: AppContext, id: string): Row {
  const o = ctx.db.get<Row>('SELECT * FROM orders WHERE id = ?', id);
  if (!o) throw notFound('Đơn');
  return o;
}

/** Tiền đã thu (đã xác nhận) − hoàn của các hóa đơn còn hiệu lực gắn đơn. */
export function invoiceNet(ctx: AppContext, invoiceId: string): { paid: number; pending: number; refunded: number } {
  const paid = ctx.db.get<Row>("SELECT COALESCE(SUM(amount), 0) AS s FROM invoice_payments WHERE invoice_id = ? AND status = 'confirmed'", invoiceId)!.s as number;
  const pending = ctx.db.get<Row>("SELECT COALESCE(SUM(amount), 0) AS s FROM invoice_payments WHERE invoice_id = ? AND status = 'pending'", invoiceId)!.s as number;
  const refunded = ctx.db.get<Row>('SELECT COALESCE(SUM(amount), 0) AS s FROM refunds WHERE invoice_id = ?', invoiceId)!.s as number;
  return { paid, pending, refunded };
}

export interface OrderMoney {
  total: number;
  paid: number; // đã thu − hoàn (phần gắn đơn này)
  refundDue: number;
  openInvoiceId: string | null;
  invoiceIds: string[];
}

/** Tiền của một đơn. Hóa đơn gộp nhiều đơn: chia phần đã thu theo tỷ lệ giá trị đơn trong hóa đơn. */
export function orderMoney(ctx: AppContext, orderId: string): OrderMoney {
  const total = orderTotal(ctx, orderId);
  const invs = ctx.db.all<Row>(
    "SELECT i.* FROM invoices i JOIN invoice_orders io ON io.invoice_id = i.id WHERE io.order_id = ? AND i.status <> 'void' ORDER BY i.created_at",
    orderId,
  );
  let paid = 0;
  let refundDue = 0;
  let openInvoiceId: string | null = null;
  for (const inv of invs) {
    if (inv.status === 'open') openInvoiceId = inv.id;
    const n = invoiceNet(ctx, inv.id);
    const orderIds = ctx.db.all<Row>('SELECT order_id FROM invoice_orders WHERE invoice_id = ?', inv.id).map((r) => r.order_id as string);
    const totals = orderIds.map((id) => (id === orderId ? total : orderTotal(ctx, id)));
    const all = totals.reduce((a, b) => a + b, 0);
    const share = orderIds.length === 1 || all === 0 ? 1 : total / all;
    const net = n.paid - n.refunded;
    paid += Math.round(net * share);
    if (inv.status === 'paid') {
      // Giá trị hiện tại (sau khi hủy món) thấp hơn số đã thu → cần hoàn
      const current = Math.max(0, all - inv.discount);
      refundDue += Math.max(0, Math.round((net - current) * share));
    }
  }
  return { total, paid, refundDue, openInvoiceId, invoiceIds: invs.map((i) => i.id as string) };
}

/**
 * Tính lại trạng thái đơn theo số lượng của các món (chuẩn bị) và theo hóa đơn (thanh toán).
 * Gọi trong transaction sau mọi thay đổi món / hóa đơn.
 */
export function refreshOrder(ctx: AppContext, orderId: string): void {
  const o = requireOrder(ctx, orderId);
  // Tiệm bánh: trừ / trả lô bánh bán sẵn theo số món đã gửi (BR-B20, BR-B21)
  syncOrderStock(ctx, orderId);
  const items = orderItems(ctx, orderId);
  const now = ctx.now();
  let status: OrderStatus = o.status;
  if (o.status !== 'cancelled') {
    const live = items.filter((r) => effectiveQty(r) > 0);
    if (items.length === 0 || items.every((r) => r.held)) status = 'draft';
    else if (live.length === 0) status = 'cancelled';
    else if (live.every((r) => r.served_qty >= effectiveQty(r))) status = 'handed';
    else if (live.filter((r) => !r.held).every((r) => r.made_qty >= effectiveQty(r)) && live.every((r) => !r.held)) status = 'done';
    else status = 'placed';
  }
  // Thanh toán
  const invs = ctx.db.all<Row>("SELECT i.* FROM invoices i JOIN invoice_orders io ON io.invoice_id = i.id WHERE io.order_id = ? AND i.status <> 'void'", orderId);
  let pay: PayStatus = 'unpaid';
  if (invs.length) {
    let paid = 0;
    let refunded = 0;
    let anyPaidInvoice = false;
    for (const inv of invs) {
      const n = invoiceNet(ctx, inv.id);
      paid += n.paid;
      refunded += n.refunded;
      if (inv.status === 'paid') anyPaidInvoice = true;
    }
    if (anyPaidInvoice) pay = refunded > 0 && refunded >= paid ? 'refunded' : 'paid';
    else if (paid > 0) pay = 'partial';
  }
  ctx.db.run(
    `UPDATE orders SET status = ?, pay_status = ?, updated_at = ?,
       done_at = CASE WHEN ? IN ('done','handed') THEN COALESCE(done_at, ?) ELSE NULL END,
       handed_at = CASE WHEN ? = 'handed' THEN COALESCE(handed_at, ?) ELSE NULL END,
       cancelled_at = CASE WHEN ? = 'cancelled' THEN COALESCE(cancelled_at, ?) ELSE cancelled_at END
     WHERE id = ?`,
    status,
    pay,
    now,
    status,
    now,
    status,
    now,
    status,
    now,
    orderId,
  );
}

export function userName(ctx: AppContext, id: string | null | undefined): string {
  if (!id) return '';
  return (ctx.db.get<Row>('SELECT full_name FROM users WHERE id = ?', id)?.full_name as string) ?? '';
}

export function orderDto(ctx: AppContext, id: string): OrderDto {
  const o = requireOrder(ctx, id);
  const items = orderItems(ctx, id);
  const m = orderMoney(ctx, id);
  return {
    id: o.id,
    code: o.code,
    pickupNo: o.pickup_no,
    serviceMode: o.service_mode as ServiceMode,
    sessionId: o.session_id ?? null,
    tableNames: tableNamesOf(ctx, o.session_id),
    parentOrderId: o.parent_order_id ?? null,
    status: o.status,
    payStatus: o.pay_status,
    customerName: o.customer_name,
    note: o.note,
    items: items.map(orderItemDto),
    total: m.total,
    paid: m.paid,
    refundDue: m.refundDue,
    openInvoiceId: m.openInvoiceId,
    invoiceIds: m.invoiceIds,
    createdBy: userName(ctx, o.created_by),
    createdAt: o.created_at,
    cancelReason: o.cancel_reason,
  };
}

/** Nơi nhận đồ hiển thị trên BDS / tem: tên bàn hoặc hình thức + số nhận đồ. */
export function whereOf(tableNames: string[], mode: string, modeLabels: Record<string, string>): string {
  return tableNames.length ? tableNames.join(' + ') : (modeLabels[mode] ?? mode);
}
