// SPDX-License-Identifier: GPL-3.0-or-later
// Báo cáo (mục 13): tổng quan hôm nay, doanh thu theo kỳ (ngày / giờ / hình thức / phương thức / món bán
// chạy), lịch sử sửa – hủy – giảm giá – hoàn tiền có lý do, và xuất Excel.
import ExcelJS from 'exceljs';
import type { z } from 'zod';
import { PAY_METHODS, PAY_METHOD_LABELS, ORDER_STATUS_LABELS, PAY_STATUS_LABELS, SERVICE_MODE_LABELS, translate, type AuditQuery, type AuditRowDto, type DashboardDto, type Lang, type OrderQuery, type PayMethod, type ReportDto, type ServiceMode } from '@bakery/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest } from '../core/errors.ts';
import { effectiveQty, pendingQty } from './common.ts';
import { requirePerm } from './perm.ts';
import { getShop, shopDay } from './shop.ts';
import { listOrders } from './orders.ts';

/** Mốc nửa đêm (ms) của ngày làm việc theo múi giờ của tiệm (trống = giờ máy). */
export function dayStartMs(day: string, timezone?: string): number {
  const [y, m, d] = day.split('-').map(Number);
  const guess = Date.UTC(y!, (m ?? 1) - 1, d ?? 1);
  if (!timezone) return new Date(y!, (m ?? 1) - 1, d ?? 1).getTime();
  // Độ lệch của múi giờ tại thời điểm đó
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(guess);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  return guess - (asUtc - guess);
}

function hourOf(ms: number, timezone?: string): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: timezone || undefined, hourCycle: 'h23', hour: '2-digit' }).format(ms));
}

function range(ctx: AppContext, from: string, to: string): { start: number; end: number; tz?: string } {
  if (from > to) throw badRequest('Từ ngày phải trước đến ngày');
  const tz = getShop(ctx).timezone || undefined;
  return { start: dayStartMs(from, tz), end: dayStartMs(to, tz) + 86_400_000, tz };
}

/** Món bán (đã thu tiền) gom theo tên + size. */
function topItems(ctx: AppContext, invoiceIds: string[]): { name: string; qty: number; amount: number }[] {
  const agg = new Map<string, { qty: number; amount: number }>();
  for (const id of invoiceIds) {
    for (const l of ctx.db.all<Row>('SELECT name, variant_name, qty, amount FROM invoice_items WHERE invoice_id = ?', id)) {
      const k = l.variant_name ? `${l.name} (${l.variant_name})` : l.name;
      const a = agg.get(k) ?? { qty: 0, amount: 0 };
      a.qty += l.qty;
      a.amount += l.amount;
      agg.set(k, a);
    }
  }
  return [...agg.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.qty - a.qty);
}

export function dashboard(ctx: AppContext, actor: Actor): DashboardDto {
  requirePerm(actor, 'report.view');
  const day = shopDay(ctx);
  const { start, end, tz } = range(ctx, day, day);
  const invoices = ctx.db.all<Row>("SELECT id, total, paid_at FROM invoices WHERE status = 'paid' AND paid_at >= ? AND paid_at < ?", start, end);
  const refunds = ctx.db.get<Row>('SELECT COALESCE(SUM(amount), 0) AS s FROM refunds WHERE created_at >= ? AND created_at < ?', start, end)!.s as number;
  const revenueToday = invoices.reduce((n, r) => n + r.total, 0) - refunds;
  const orders = ctx.db.all<Row>("SELECT id FROM orders WHERE day = ? AND status NOT IN ('cancelled','draft')", day);
  const cups = orders.length ? (ctx.db.get<Row>(`SELECT COALESCE(SUM(qty - void_qty), 0) AS n FROM order_items WHERE order_id IN (${orders.map(() => '?').join(',')})`, ...orders.map((o) => o.id))!.n as number) : 0;
  const tablesInUse = ctx.db.get<Row>("SELECT COUNT(*) AS n FROM session_tables st JOIN dining_sessions s ON s.id = st.session_id WHERE s.status IN ('open','paying')")!.n as number;
  const pending = ctx.db.all<Row>(
    "SELECT oi.qty, oi.void_qty, oi.made_qty FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN order_rounds r ON r.id = oi.round_id WHERE o.status IN ('placed','done') AND r.held = 0 AND oi.no_prep = 0",
  );
  const byHourMap = new Map<number, number>();
  for (const r of invoices) {
    const h = hourOf(r.paid_at, tz);
    byHourMap.set(h, (byHourMap.get(h) ?? 0) + r.total);
  }
  return {
    revenueToday,
    ordersToday: orders.length,
    cupsToday: cups,
    avgOrder: invoices.length ? Math.round(invoices.reduce((n, r) => n + r.total, 0) / invoices.length) : 0,
    tablesInUse,
    pendingPrep: pending.reduce((n, it) => n + pendingQty(it), 0),
    byHour: [...byHourMap.entries()].sort((a, b) => a[0] - b[0]).map(([hour, revenue]) => ({ hour, revenue })),
    topItems: topItems(ctx, invoices.map((r) => r.id)).slice(0, 8),
  };
}

/** Báo cáo doanh thu theo kỳ. Doanh thu = hóa đơn đã thu đủ trong kỳ − hoàn tiền trong kỳ. */
export function report(ctx: AppContext, actor: Actor, from: string, to: string): ReportDto {
  requirePerm(actor, 'report.view');
  const { start, end, tz } = range(ctx, from, to);
  const invoices = ctx.db.all<Row>("SELECT * FROM invoices WHERE status = 'paid' AND paid_at >= ? AND paid_at < ?", start, end);
  const refunds = ctx.db.get<Row>('SELECT COALESCE(SUM(amount), 0) AS s FROM refunds WHERE created_at >= ? AND created_at < ?', start, end)!.s as number;
  const byMethod = Object.fromEntries(PAY_METHODS.map((m) => [m, 0])) as Record<PayMethod, number>;
  for (const p of ctx.db.all<Row>("SELECT method, SUM(amount) AS s FROM invoice_payments WHERE status = 'confirmed' AND confirmed_at >= ? AND confirmed_at < ? GROUP BY method", start, end)) byMethod[p.method as PayMethod] = p.s;
  const orders = ctx.db.all<Row>('SELECT * FROM orders WHERE day >= ? AND day <= ?', from, to);
  const live = orders.filter((o) => o.status !== 'cancelled' && o.status !== 'draft');
  const itemsOf = (ids: string[]) => (ids.length ? ctx.db.all<Row>(`SELECT * FROM order_items WHERE order_id IN (${ids.map(() => '?').join(',')})`, ...ids) : []);
  const liveItems = itemsOf(live.map((o) => o.id));
  const cups = liveItems.reduce((n, r) => n + effectiveQty(r), 0);
  const allItems = itemsOf(orders.map((o) => o.id));
  const voids = allItems.reduce<{ qty: number; amount: number }>((a, r) => ({ qty: a.qty + r.void_qty, amount: a.amount + r.void_qty * (r.unit_price + r.options_price) }), { qty: 0, amount: 0 });
  // theo hình thức phục vụ (giá trị đơn)
  const modeAgg = new Map<string, { orders: number; amount: number }>();
  const totals = new Map<string, number>();
  for (const it of liveItems) totals.set(it.order_id, (totals.get(it.order_id) ?? 0) + (it.unit_price + it.options_price) * effectiveQty(it));
  for (const o of live) {
    const a = modeAgg.get(o.service_mode) ?? { orders: 0, amount: 0 };
    a.orders++;
    a.amount += totals.get(o.id) ?? 0;
    modeAgg.set(o.service_mode, a);
  }
  // theo ngày / giờ
  const dayAgg = new Map<string, { orders: number; revenue: number }>();
  for (const o of live) {
    const a = dayAgg.get(o.day) ?? { orders: 0, revenue: 0 };
    a.orders++;
    dayAgg.set(o.day, a);
  }
  const hourAgg = new Map<number, number>();
  for (const inv of invoices) {
    const d = shopDay(ctx, inv.paid_at);
    const a = dayAgg.get(d) ?? { orders: 0, revenue: 0 };
    a.revenue += inv.total;
    dayAgg.set(d, a);
    const h = hourOf(inv.paid_at, tz);
    hourAgg.set(h, (hourAgg.get(h) ?? 0) + inv.total);
  }
  const gross = invoices.reduce((n, r) => n + r.total, 0);
  return {
    from,
    to,
    revenue: gross - refunds,
    invoices: invoices.length,
    orders: live.length,
    cancelledOrders: orders.filter((o) => o.status === 'cancelled').length,
    cups,
    avgOrder: invoices.length ? Math.round(gross / invoices.length) : 0,
    discount: invoices.reduce((n, r) => n + r.discount, 0),
    refunds,
    byMethod,
    byMode: [...modeAgg.entries()].map(([mode, v]) => ({ mode: mode as ServiceMode, ...v })),
    byDay: [...dayAgg.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([day, v]) => ({ day, ...v })),
    byHour: [...hourAgg.entries()].sort((a, b) => a[0] - b[0]).map(([hour, revenue]) => ({ hour, revenue })),
    topItems: topItems(ctx, invoices.map((r) => r.id)).slice(0, 30),
    voids,
  };
}

// ---------- lịch sử thao tác cần kiểm soát (người / thời điểm / lý do)
const AUDIT_KINDS: Record<string, string[]> = {
  void: ['order.void', 'order.swap', 'prep.undo'],
  cancel: ['order.cancel', 'invoice.void', 'session.close', 'cake.cancel', 'batch.cancel'],
  discount: ['invoice.discount', 'cake.discount'],
  payment: ['invoice.create', 'invoice.payment', 'invoice.confirm', 'invoice.payment_cancel', 'cake.deliver'],
  refund: ['invoice.refund'],
  edit: ['order.edit', 'order.split', 'order.merge', 'order.attach_table', 'session.move', 'item.update', 'optiongroup.update', 'item.availability', 'option.availability', 'cake.edit', 'cake.design_change', 'recipe.save'],
  stock: ['stock.override', 'ingredient.in', 'ingredient.waste', 'ingredient.count', 'lot.create', 'lot.waste', 'batch.rework', 'cake.remake'],
};
export const AUDIT_LABELS: Record<string, string> = {
  'order.void': 'Hủy món',
  'order.swap': 'Đổi món',
  'prep.undo': 'Hoàn tác làm xong',
  'order.cancel': 'Hủy đơn',
  'invoice.void': 'Hủy hóa đơn',
  'session.close': 'Khách rời bàn',
  'invoice.discount': 'Giảm giá',
  'invoice.create': 'Lập hóa đơn',
  'invoice.payment': 'Thu thêm',
  'invoice.confirm': 'Xác nhận tiền về',
  'invoice.payment_cancel': 'Hủy khoản chờ',
  'invoice.refund': 'Hoàn tiền',
  'order.edit': 'Sửa món',
  'order.split': 'Tách đơn',
  'order.merge': 'Gộp đơn',
  'order.attach_table': 'Gắn đơn vào bàn',
  'session.move': 'Chuyển bàn',
  'item.update': 'Sửa món',
  'optiongroup.update': 'Sửa nhóm tùy chọn',
  'item.availability': 'Còn / hết món',
  'option.availability': 'Còn / hết tùy chọn',
  'cake.cancel': 'Hủy đơn đặt',
  'batch.cancel': 'Hủy mẻ',
  'cake.discount': 'Giảm giá đơn đặt',
  'cake.deliver': 'Giao bánh',
  'cake.edit': 'Sửa đơn đặt',
  'cake.design_change': 'Đổi mẫu',
  'recipe.save': 'Sửa định mức',
  'stock.override': 'Xuất khi thiếu nguyên liệu',
  'ingredient.in': 'Nhập nguyên liệu',
  'ingredient.waste': 'Hao hụt nguyên liệu',
  'ingredient.count': 'Kiểm kê nguyên liệu',
  'lot.create': 'Nhập lô bánh',
  'lot.waste': 'Hủy bánh',
  'batch.rework': 'Làm lại (kiểm tra không đạt)',
  'cake.remake': 'Làm lại bánh đặt',
};

export function auditList(ctx: AppContext, actor: Actor, q: z.infer<typeof AuditQuery>): AuditRowDto[] {
  requirePerm(actor, 'audit.view');
  const actions = q.kind === 'all' ? Object.values(AUDIT_KINDS).flat() : AUDIT_KINDS[q.kind]!;
  const where = [`a.action IN (${actions.map(() => '?').join(',')})`];
  const params: (string | number)[] = [...actions];
  const tz = getShop(ctx).timezone || undefined;
  if (q.from) {
    where.push('a.created_at >= ?');
    params.push(dayStartMs(q.from, tz));
  }
  if (q.to) {
    where.push('a.created_at < ?');
    params.push(dayStartMs(q.to, tz) + 86_400_000);
  }
  const rows = ctx.db.all<Row>(`SELECT a.*, u.full_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC LIMIT ?`, ...params, q.limit);
  return rows.map((r) => {
    let meta: Record<string, unknown> = {};
    try {
      meta = r.meta_json ? JSON.parse(r.meta_json) : {};
    } catch {
      /* bỏ qua */
    }
    const reason = String(meta.reason ?? '');
    const bits: string[] = [];
    for (const k of ['name', 'item', 'from', 'toName', 'qty', 'amount', 'total', 'discount', 'method', 'wasted', 'diff', 'orders', 'refund', 'kept', 'cost', 'delta', 'short']) {
      if (meta[k] !== undefined && meta[k] !== null && meta[k] !== '') bits.push(`${k}=${Array.isArray(meta[k]) ? (meta[k] as unknown[]).join(',') : String(meta[k])}`);
    }
    return { id: r.id, action: r.action, entityType: r.entity_type, entityId: r.entity_id, user: r.full_name ?? '', reason, detail: bits.join(' · '), createdAt: r.created_at };
  });
}

// ---------- Excel
const MONEY = '#,##0';

function sheet(wb: ExcelJS.Workbook, name: string, title: string, head: string[], rows: (string | number)[][], moneyCols: number[]) {
  const ws = wb.addWorksheet(name.slice(0, 31));
  ws.addRow([title]).font = { bold: true, size: 13 };
  ws.addRow([]);
  const h = ws.addRow(head);
  h.font = { bold: true };
  h.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
  });
  for (const r of rows) ws.addRow(r);
  ws.columns.forEach((c, i) => {
    c.width = i === 0 ? 26 : 16;
    if (moneyCols.includes(i)) c.numFmt = MONEY;
  });
  return ws;
}

const fmtTime = (ms: number, tz?: string) =>
  new Intl.DateTimeFormat('vi-VN', { timeZone: tz || undefined, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(ms);

export async function reportXlsx(ctx: AppContext, actor: Actor, from: string, to: string, lang: Lang): Promise<Buffer> {
  const r = report(ctx, actor, from, to);
  const tr = (s: string) => translate(lang, s);
  const title = `${getShop(ctx).name} · ${from} → ${to}`;
  const wb = new ExcelJS.Workbook();
  sheet(
    wb,
    tr('Tổng quan'),
    `${tr('Báo cáo doanh thu')} ${title}`,
    [tr('Chỉ tiêu'), tr('Giá trị')],
    [
      [tr('Doanh thu'), r.revenue],
      [tr('Số hóa đơn'), r.invoices],
      [tr('Số đơn'), r.orders],
      [tr('Đơn đã hủy'), r.cancelledOrders],
      [tr('Số món bán'), r.cups],
      [tr('Giá trị đơn trung bình'), r.avgOrder],
      [tr('Giảm giá'), r.discount],
      [tr('Hoàn tiền'), r.refunds],
      [tr('Món đã hủy'), r.voids.qty],
      [tr('Giá trị món đã hủy'), r.voids.amount],
      ...PAY_METHODS.map((m) => [tr(PAY_METHOD_LABELS[m]), r.byMethod[m]] as [string, number]),
    ],
    [1],
  );
  sheet(wb, tr('Theo ngày'), title, [tr('Ngày'), tr('Số đơn'), tr('Doanh thu')], r.byDay.map((d) => [d.day, d.orders, d.revenue]), [2]);
  sheet(wb, tr('Theo giờ'), title, [tr('Giờ'), tr('Doanh thu')], r.byHour.map((h) => [`${String(h.hour).padStart(2, '0')}h`, h.revenue]), [1]);
  sheet(wb, tr('Hình thức phục vụ'), title, [tr('Hình thức'), tr('Số đơn'), tr('Giá trị')], r.byMode.map((m) => [tr(SERVICE_MODE_LABELS[m.mode]), m.orders, m.amount]), [2]);
  sheet(wb, tr('Bán chạy'), title, [tr('Món'), tr('Số lượng'), tr('Doanh thu')], r.topItems.map((t) => [t.name, t.qty, t.amount]), [2]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function ordersXlsx(ctx: AppContext, actor: Actor, q: z.infer<typeof OrderQuery>, lang: Lang): Promise<Buffer> {
  const rows = listOrders(ctx, actor, { ...q, limit: 2000 });
  const tr = (s: string) => translate(lang, s);
  const tz = getShop(ctx).timezone || undefined;
  const wb = new ExcelJS.Workbook();
  sheet(
    wb,
    tr('Đơn hàng'),
    `${tr('Lịch sử đơn hàng')} · ${getShop(ctx).name} · ${q.from ?? ''} → ${q.to ?? ''}`,
    [tr('Mã đơn'), tr('Số nhận đồ'), tr('Thời gian'), tr('Hình thức'), tr('Bàn'), tr('Trạng thái'), tr('Thanh toán'), tr('Số món'), tr('Tổng tiền'), tr('Đã thu'), tr('Người tạo'), tr('Ghi chú')],
    rows.map((o) => [
      o.code,
      o.pickupNo,
      fmtTime(o.createdAt, tz),
      tr(SERVICE_MODE_LABELS[o.serviceMode]),
      o.tableNames.join(' + '),
      tr(ORDER_STATUS_LABELS[o.status]),
      tr(PAY_STATUS_LABELS[o.payStatus]),
      o.cups,
      o.total,
      o.paid,
      o.createdBy,
      o.note,
    ]),
    [8, 9],
  );
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function auditXlsx(ctx: AppContext, actor: Actor, q: z.infer<typeof AuditQuery>, lang: Lang): Promise<Buffer> {
  const rows = auditList(ctx, actor, { ...q, limit: 5000 });
  const tr = (s: string) => translate(lang, s);
  const tz = getShop(ctx).timezone || undefined;
  const wb = new ExcelJS.Workbook();
  sheet(
    wb,
    tr('Lịch sử thao tác'),
    `${tr('Lịch sử sửa, hủy, giảm giá, thanh toán')} · ${getShop(ctx).name}`,
    [tr('Thời gian'), tr('Thao tác'), tr('Người thực hiện'), tr('Lý do'), tr('Chi tiết')],
    rows.map((r) => [fmtTime(r.createdAt, tz), tr(AUDIT_LABELS[r.action] ?? r.action), r.user, r.reason, r.detail]),
    [],
  );
  return Buffer.from(await wb.xlsx.writeBuffer());
}
