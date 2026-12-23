// SPDX-License-Identifier: GPL-3.0-or-later
// Thanh toán (mục 8): hóa đơn gắn 1..n đơn, thu nhiều hình thức / từng phần, QR & chuyển khoản chỉ tính
// khi xác nhận tiền về (BR-16), chặn thu trùng một đơn (BR-13), hoàn tiền cần quyền (BR-11).
// Thanh toán độc lập chuẩn bị: thu đủ thì các đợt đang giữ (trả trước) mới được gửi quầy chuẩn bị.
import type { z } from 'zod';
import type { AddPaymentInput, BillDto, BillLineDto, CreateInvoiceInput, InvoiceDto, PayMethod, RefundInput } from '@bakery/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { effectiveQty, genCode, invoiceNet, nextDailySeq, orderMoney, parseOptions, refreshOrder, requireOrder, tableNamesOf, userName } from './common.ts';
import { requirePerm } from './perm.ts';
import { shopDay } from './shop.ts';
import { sendHeldTx } from './orders.ts';

/** Gộp các món giống nhau (tên + size + tùy chọn + đơn giá) của các đơn thành dòng hóa đơn. */
function billLines(ctx: AppContext, orderIds: string[]): { lines: (BillLineDto & { ids: string[] })[]; subtotal: number; unserved: number } {
  const map = new Map<string, BillLineDto & { ids: string[] }>();
  let subtotal = 0;
  let unserved = 0;
  for (const oid of orderIds) {
    for (const it of ctx.db.all<Row>('SELECT * FROM order_items WHERE order_id = ? ORDER BY created_at', oid)) {
      const eff = effectiveQty(it);
      unserved += Math.max(0, eff - it.served_qty);
      if (eff <= 0) continue;
      const unitPrice = it.unit_price + it.options_price;
      const key = `${it.name}|${it.variant_name}|${it.options_json}|${unitPrice}`;
      let line = map.get(key);
      if (!line) {
        line = { name: it.name, variantName: it.variant_name, options: parseOptions(it.options_json), qty: 0, unitPrice, amount: 0, ids: [] };
        map.set(key, line);
      }
      line.qty += eff;
      line.amount += unitPrice * eff;
      line.ids.push(it.id);
      subtotal += unitPrice * eff;
    }
  }
  return { lines: [...map.values()], subtotal, unserved };
}

function checkOrders(ctx: AppContext, orderIds: string[]): Row[] {
  const ids = [...new Set(orderIds)];
  const orders = ids.map((id) => requireOrder(ctx, id));
  if (orders.length > 1) {
    const s = orders[0]!.session_id;
    if (!s || orders.some((o) => o.session_id !== s)) throw badRequest('Chỉ gộp hóa đơn cho các đơn cùng bàn');
  }
  return orders;
}

/** Xem trước hóa đơn (chưa thu). */
export function billPreview(ctx: AppContext, actor: Actor, orderIds: string[]): BillDto {
  requirePerm(actor, 'payment.process');
  const orders = checkOrders(ctx, orderIds);
  const { lines, subtotal, unserved } = billLines(ctx, orders.map((o) => o.id));
  return {
    orderIds: orders.map((o) => o.id),
    codes: orders.map((o) => o.code),
    tableNames: tableNamesOf(ctx, orders[0]!.session_id),
    lines: lines.map(({ ids: _ids, ...l }) => l),
    subtotal,
    unservedCount: unserved,
  };
}

export function invoiceDto(ctx: AppContext, id: string): InvoiceDto {
  const inv = ctx.db.get<Row>('SELECT * FROM invoices WHERE id = ?', id);
  if (!inv) throw notFound('Hóa đơn');
  const orders = ctx.db.all<Row>('SELECT o.* FROM invoice_orders io JOIN orders o ON o.id = io.order_id WHERE io.invoice_id = ? ORDER BY o.created_at', id);
  const lines = ctx.db.all<Row>('SELECT * FROM invoice_items WHERE invoice_id = ?', id).map((l) => ({ name: l.name, variantName: l.variant_name, options: parseOptions(l.options_json), qty: l.qty, unitPrice: l.unit_price, amount: l.amount }));
  const payments = ctx.db.all<Row>('SELECT * FROM invoice_payments WHERE invoice_id = ? ORDER BY created_at', id).map((p) => ({
    id: p.id,
    method: p.method as PayMethod,
    amount: p.amount,
    tendered: p.tendered,
    status: p.status,
    ref: p.ref,
    createdAt: p.created_at,
    confirmedAt: p.confirmed_at ?? null,
  }));
  const refunds = ctx.db.all<Row>('SELECT * FROM refunds WHERE invoice_id = ? ORDER BY created_at', id).map((r) => ({ amount: r.amount, method: r.method as PayMethod, reason: r.reason, createdAt: r.created_at }));
  const n = invoiceNet(ctx, id);
  return {
    id: inv.id,
    code: inv.code,
    orderIds: orders.map((o) => o.id),
    orderCodes: orders.map((o) => o.code),
    pickupNos: orders.map((o) => o.pickup_no),
    status: inv.status,
    tableNames: tableNamesOf(ctx, inv.session_id ?? orders[0]?.session_id ?? null),
    lines,
    subtotal: inv.subtotal,
    discount: inv.discount,
    discountReason: inv.discount_reason,
    total: inv.total,
    paid: n.paid,
    pending: n.pending,
    refunded: n.refunded,
    change: ctx.db.get<Row>("SELECT COALESCE(SUM(tendered - amount), 0) AS s FROM invoice_payments WHERE invoice_id = ? AND status = 'confirmed'", id)!.s as number,
    due: inv.status === 'void' ? 0 : Math.max(0, inv.total - n.paid),
    payments,
    refunds,
    note: inv.note,
    createdAt: inv.created_at,
    paidAt: inv.paid_at ?? null,
    createdBy: userName(ctx, inv.created_by),
  };
}

export function getInvoice(ctx: AppContext, actor: Actor, id: string): InvoiceDto {
  requirePerm(actor, 'payment.process');
  return invoiceDto(ctx, id);
}

/** Đủ tiền đã xác nhận → hóa đơn paid, đơn paid, gửi các đợt đang giữ xuống quầy. Gọi trong transaction. */
function settle(ctx: AppContext, actor: Actor, invoiceId: string): void {
  const inv = ctx.db.get<Row>('SELECT * FROM invoices WHERE id = ?', invoiceId)!;
  const n = invoiceNet(ctx, invoiceId);
  const orderIds = ctx.db.all<Row>('SELECT order_id FROM invoice_orders WHERE invoice_id = ?', invoiceId).map((r) => r.order_id as string);
  if (inv.status === 'open' && n.paid >= inv.total) {
    ctx.db.run("UPDATE invoices SET status = 'paid', paid_by = ?, paid_at = ? WHERE id = ?", actor.userId, ctx.now(), invoiceId);
    for (const oid of orderIds) sendHeldTx(ctx, oid); // trả trước xong → gửi chuẩn bị
  }
  for (const oid of orderIds) refreshOrder(ctx, oid);
}

function insertPayment(ctx: AppContext, actor: Actor, invoiceId: string, p: { method: PayMethod; amount: number; confirmed: boolean; ref: string }, clientKey: string | null): void {
  // Tiền mặt, thẻ: thu tại chỗ coi như đã nhận. QR / chuyển khoản: chờ nhân viên xác nhận tiền về (BR-16).
  const confirmed = p.method === 'cash' || p.method === 'card' || p.confirmed;
  const inv = ctx.db.get<Row>('SELECT total FROM invoices WHERE id = ?', invoiceId)!;
  const n = invoiceNet(ctx, invoiceId);
  const due = inv.total - n.paid - n.pending;
  if (due <= 0) throw conflict('NOTHING_DUE', 'Hóa đơn đã thu đủ (hoặc đang chờ xác nhận chuyển khoản)');
  // Tiền mặt đưa dư → phần dư là tiền thừa trả khách; hình thức khác không được thu vượt.
  if (p.method !== 'cash' && p.amount > due) throw badRequest(`Số tiền vượt quá số còn phải thu (${due.toLocaleString('vi-VN')}đ)`);
  const applied = Math.min(p.amount, due);
  const now = ctx.now();
  ctx.db.run(
    'INSERT INTO invoice_payments(id, invoice_id, method, amount, tendered, status, ref, client_key, created_by, created_at, confirmed_by, confirmed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    uuidv7(),
    invoiceId,
    p.method,
    applied,
    p.amount,
    confirmed ? 'confirmed' : 'pending',
    p.ref,
    clientKey,
    actor.userId,
    now,
    confirmed ? actor.userId : null,
    confirmed ? now : null,
  );
}

/**
 * Lập hóa đơn cho 1..n đơn và thu tiền (có thể chưa thu, thu một phần, nhiều hình thức).
 * Một đơn chỉ có một hóa đơn còn hiệu lực: lập lần hai → 409 (BR-13). Gửi lại cùng clientKey trả lại hóa đơn cũ.
 */
export function createInvoice(ctx: AppContext, actor: Actor, i: z.infer<typeof CreateInvoiceInput>): InvoiceDto {
  requirePerm(actor, 'payment.process');
  if (i.discount > 0) {
    requirePerm(actor, 'order.price');
    if (!i.discountReason) throw badRequest('Nhập lý do giảm giá');
  }
  let id = '';
  ctx.db.tx(() => {
    const dup = ctx.db.get<Row>('SELECT id FROM invoices WHERE client_key = ?', i.clientKey);
    if (dup) {
      id = dup.id;
      return;
    }
    const orders = checkOrders(ctx, i.orderIds);
    for (const o of orders) {
      if (o.status === 'cancelled') throw conflict('ORDER_CANCELLED', `Đơn ${o.code} đã hủy`);
      if (o.pay_status === 'paid' || o.pay_status === 'refunded') throw conflict('ALREADY_PAID', `Đơn ${o.code} đã thanh toán`);
      if (orderMoney(ctx, o.id).openInvoiceId) throw conflict('INVOICE_EXISTS', `Đơn ${o.code} đang có hóa đơn chờ thu`);
    }
    const { lines, subtotal } = billLines(ctx, orders.map((o) => o.id));
    if (subtotal <= 0) throw badRequest('Đơn chưa có món nào để thanh toán');
    if (i.discount > subtotal) throw badRequest('Giảm giá vượt quá tiền hàng');
    const total = subtotal - i.discount;
    const day = shopDay(ctx);
    const now = ctx.now();
    id = uuidv7();
    ctx.db.run(
      'INSERT INTO invoices(id, code, session_id, status, subtotal, discount, discount_reason, total, note, client_key, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      id,
      genCode('HD', day, nextDailySeq(ctx, 'invoice', day)),
      orders[0]!.session_id ?? null,
      'open',
      subtotal,
      i.discount,
      i.discountReason,
      total,
      i.note,
      i.clientKey,
      actor.userId,
      now,
    );
    for (const o of orders) ctx.db.run('INSERT INTO invoice_orders(invoice_id, order_id) VALUES (?,?)', id, o.id);
    for (const l of lines) {
      ctx.db.run(
        'INSERT INTO invoice_items(id, invoice_id, order_item_id, name, variant_name, options_json, qty, unit_price, amount) VALUES (?,?,?,?,?,?,?,?,?)',
        uuidv7(),
        id,
        l.ids[0] ?? null,
        l.name,
        l.variantName,
        JSON.stringify(l.options),
        l.qty,
        l.unitPrice,
        l.amount,
      );
    }
    i.payments.forEach((p, k) => insertPayment(ctx, actor, id, p, `${i.clientKey}:p${k}`));
    settle(ctx, actor, id);
    ctx.audit(actor, 'invoice.create', 'invoice', id, {
      orders: orders.map((o) => o.code),
      subtotal,
      discount: i.discount,
      reason: i.discountReason,
      total,
      payments: i.payments.map((p) => ({ method: p.method, amount: p.amount, confirmed: p.confirmed })),
    });
    if (i.discount > 0) ctx.audit(actor, 'invoice.discount', 'invoice', id, { amount: i.discount, reason: i.discountReason });
  });
  ctx.notify('orders', 'tables', 'prep', 'pickup', 'shift');
  return invoiceDto(ctx, id);
}

function requireInvoice(ctx: AppContext, id: string): Row {
  const inv = ctx.db.get<Row>('SELECT * FROM invoices WHERE id = ?', id);
  if (!inv) throw notFound('Hóa đơn');
  return inv;
}

/** Thu thêm (thanh toán từng phần / kết hợp hình thức). */
export function addPayment(ctx: AppContext, actor: Actor, invoiceId: string, i: z.infer<typeof AddPaymentInput>): InvoiceDto {
  requirePerm(actor, 'payment.process');
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM invoice_payments WHERE client_key = ?', i.clientKey)) return;
    const inv = requireInvoice(ctx, invoiceId);
    if (inv.status !== 'open') throw conflict('INVOICE_CLOSED', inv.status === 'paid' ? 'Hóa đơn đã thu đủ' : 'Hóa đơn đã hủy');
    insertPayment(ctx, actor, invoiceId, i, i.clientKey);
    settle(ctx, actor, invoiceId);
    ctx.audit(actor, 'invoice.payment', 'invoice', invoiceId, { method: i.method, amount: i.amount, confirmed: i.confirmed });
  });
  ctx.notify('orders', 'tables', 'prep', 'pickup', 'shift');
  return invoiceDto(ctx, invoiceId);
}

/** Xác nhận tiền QR / chuyển khoản đã về (BR-16). */
export function confirmPayment(ctx: AppContext, actor: Actor, paymentId: string): InvoiceDto {
  requirePerm(actor, 'payment.process');
  let invoiceId = '';
  ctx.db.tx(() => {
    const p = ctx.db.get<Row>('SELECT * FROM invoice_payments WHERE id = ?', paymentId);
    if (!p) throw notFound('Khoản thu');
    invoiceId = p.invoice_id;
    if (p.status === 'confirmed') return;
    if (p.status !== 'pending') throw conflict('PAYMENT_CANCELLED', 'Khoản thu đã hủy');
    ctx.db.run("UPDATE invoice_payments SET status = 'confirmed', confirmed_by = ?, confirmed_at = ? WHERE id = ?", actor.userId, ctx.now(), paymentId);
    settle(ctx, actor, invoiceId);
    ctx.audit(actor, 'invoice.confirm', 'invoice', invoiceId, { payment: paymentId, method: p.method, amount: p.amount });
  });
  ctx.notify('orders', 'tables', 'prep', 'pickup', 'shift');
  return invoiceDto(ctx, invoiceId);
}

/** Hủy khoản QR / chuyển khoản không thấy tiền về. */
export function cancelPayment(ctx: AppContext, actor: Actor, paymentId: string): InvoiceDto {
  requirePerm(actor, 'payment.process');
  let invoiceId = '';
  ctx.db.tx(() => {
    const p = ctx.db.get<Row>('SELECT * FROM invoice_payments WHERE id = ?', paymentId);
    if (!p) throw notFound('Khoản thu');
    invoiceId = p.invoice_id;
    if (p.status !== 'pending') throw conflict('PAYMENT_NOT_PENDING', 'Chỉ hủy được khoản đang chờ xác nhận');
    ctx.db.run("UPDATE invoice_payments SET status = 'cancelled' WHERE id = ?", paymentId);
    settle(ctx, actor, invoiceId);
    ctx.audit(actor, 'invoice.payment_cancel', 'invoice', invoiceId, { payment: paymentId, method: p.method, amount: p.amount });
  });
  ctx.notify('orders', 'shift');
  return invoiceDto(ctx, invoiceId);
}

/** Hủy hóa đơn chưa thu đồng nào (để sửa đơn rồi lập lại). Hóa đơn đã thu thì dùng hoàn tiền. */
export function voidInvoice(ctx: AppContext, actor: Actor, invoiceId: string, reason: string): InvoiceDto {
  requirePerm(actor, 'payment.process');
  ctx.db.tx(() => {
    const inv = requireInvoice(ctx, invoiceId);
    if (inv.status === 'void') return;
    if (inv.status !== 'open') throw conflict('INVOICE_PAID', 'Hóa đơn đã thu đủ, dùng hoàn tiền');
    const n = invoiceNet(ctx, invoiceId);
    if (n.paid > 0) throw conflict('INVOICE_HAS_PAYMENT', 'Hóa đơn đã thu một phần, hoàn tiền trước khi hủy');
    ctx.db.run("UPDATE invoice_payments SET status = 'cancelled' WHERE invoice_id = ? AND status = 'pending'", invoiceId);
    ctx.db.run("UPDATE invoices SET status = 'void', void_by = ?, void_at = ?, void_reason = ? WHERE id = ?", actor.userId, ctx.now(), reason, invoiceId);
    for (const r of ctx.db.all<Row>('SELECT order_id FROM invoice_orders WHERE invoice_id = ?', invoiceId)) refreshOrder(ctx, r.order_id);
    ctx.audit(actor, 'invoice.void', 'invoice', invoiceId, { reason });
  });
  ctx.notify('orders', 'tables', 'shift');
  return invoiceDto(ctx, invoiceId);
}

/**
 * Hoàn tiền (BR-11 / BR-20): cần quyền payment.refund, bắt buộc lý do, không vượt số đã thu − đã hoàn.
 * Hóa đơn đang mở mà đã thu một phần cũng hoàn được (rồi hủy hóa đơn).
 */
export function refund(ctx: AppContext, actor: Actor, invoiceId: string, i: z.infer<typeof RefundInput>): InvoiceDto {
  requirePerm(actor, 'payment.refund');
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM refunds WHERE client_key = ?', i.clientKey)) return;
    const inv = requireInvoice(ctx, invoiceId);
    if (inv.status === 'void') throw conflict('INVOICE_VOID', 'Hóa đơn đã hủy');
    const n = invoiceNet(ctx, invoiceId);
    const max = n.paid - n.refunded;
    if (max <= 0) throw conflict('NOTHING_TO_REFUND', 'Hóa đơn không còn tiền để hoàn');
    if (i.amount > max) throw badRequest(`Chỉ hoàn được tối đa ${max.toLocaleString('vi-VN')}đ`);
    ctx.db.run('INSERT INTO refunds(id, invoice_id, amount, method, reason, client_key, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)', uuidv7(), invoiceId, i.amount, i.method, i.reason, i.clientKey, actor.userId, ctx.now());
    for (const r of ctx.db.all<Row>('SELECT order_id FROM invoice_orders WHERE invoice_id = ?', invoiceId)) refreshOrder(ctx, r.order_id);
    ctx.audit(actor, 'invoice.refund', 'invoice', invoiceId, { amount: i.amount, method: i.method, reason: i.reason });
  });
  ctx.notify('orders', 'tables', 'shift');
  return invoiceDto(ctx, invoiceId);
}

/** Khoản QR / chuyển khoản đang chờ xác nhận (để thu ngân đối chiếu tài khoản). */
export function pendingPayments(ctx: AppContext, actor: Actor): { id: string; invoiceId: string; invoiceCode: string; method: PayMethod; amount: number; ref: string; createdAt: number }[] {
  requirePerm(actor, 'payment.process');
  return ctx.db
    .all<Row>("SELECT p.*, i.code FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id WHERE p.status = 'pending' AND i.status <> 'void' ORDER BY p.created_at")
    .map((p) => ({ id: p.id, invoiceId: p.invoice_id, invoiceCode: p.code, method: p.method, amount: p.amount, ref: p.ref, createdAt: p.created_at }));
}
