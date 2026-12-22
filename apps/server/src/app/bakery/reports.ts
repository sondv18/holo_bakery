// SPDX-License-Identifier: GPL-3.0-or-later
// Báo cáo tiệm bánh (docs/02-dac-ta.md B5): sản lượng theo sản phẩm, đơn trễ, giá vốn và lãi (đơn đặt đã giao,
// bán tại quầy theo giá vốn lô), hao hụt (lô bánh hủy, nguyên liệu hao hụt / kiểm kê), tiền đặt bánh trong kỳ.
import ExcelJS from 'exceljs';
import { translate, type BakeryReportDto, type BakeryTodayDto, type Lang } from '@bakery/shared';
import type { Actor, AppContext } from '../../core/context.ts';
import type { Row } from '../../db/database.ts';
import { badRequest } from '../../core/errors.ts';
import { requirePerm } from '../perm.ts';
import { getShop, shopDay } from '../shop.ts';
import { dayStartMs } from '../reports.ts';

function range(ctx: AppContext, from: string, to: string) {
  if (from > to) throw badRequest('Từ ngày phải trước đến ngày');
  const tz = getShop(ctx).timezone || undefined;
  return { start: dayStartMs(from, tz), end: dayStartMs(to, tz) + 86_400_000 };
}

export function bakeryReport(ctx: AppContext, actor: Actor, from: string, to: string): BakeryReportDto {
  requirePerm(actor, 'report.view');
  const { start, end } = range(ctx, from, to);
  // Sản lượng: lệnh xong trong kỳ (kể cả lệnh sau đó bị thay bằng làm lại — bánh đã làm ra)
  const prod = ctx.db.all<Row>(
    `SELECT name, variant_name, COUNT(*) AS n, SUM(good_qty) AS q, SUM(reworks) AS rw, SUM(material_cost) AS cost
     FROM production_batches WHERE done_at >= ? AND done_at < ? GROUP BY name, variant_name ORDER BY q DESC`,
    start,
    end,
  );
  const production = prod.map((r) => ({ name: r.name, variantName: r.variant_name, batches: r.n, qty: r.q ?? 0, reworks: r.rw ?? 0, materialCost: r.cost ?? 0 }));
  const totals = production.reduce((a, r) => ({ batches: a.batches + r.batches, qty: a.qty + r.qty, reworks: a.reworks + r.reworks, materialCost: a.materialCost + r.materialCost }), { batches: 0, qty: 0, reworks: 0, materialCost: 0 });

  // Đơn đặt đã giao trong kỳ: doanh thu = giá trị đơn, giá vốn = mọi nguyên liệu đã xuất cho đơn (kể cả làm lại)
  const delivered = ctx.db.all<Row>(
    `SELECT c.id, c.total, (SELECT COALESCE(SUM(material_cost), 0) FROM production_batches b WHERE b.cake_order_id = c.id) AS cost
     FROM cake_orders c WHERE c.status = 'delivered' AND c.delivered_at >= ? AND c.delivered_at < ?`,
    start,
    end,
  );
  const cancelled = ctx.db.get<Row>("SELECT COUNT(*) AS n FROM cake_orders WHERE status = 'cancelled' AND cancelled_at >= ? AND cancelled_at < ?", start, end)!.n as number;
  const forfeited = ctx.db.get<Row>("SELECT COALESCE(SUM(amount), 0) AS s FROM cake_payments WHERE kind = 'forfeit' AND created_at >= ? AND created_at < ?", start, end)!.s as number;
  const revenue = delivered.reduce((n, r) => n + r.total, 0);
  const cost = delivered.reduce((n, r) => n + r.cost, 0);

  // Đơn trễ: theo giờ hẹn trong kỳ
  const due = ctx.db.all<Row>("SELECT * FROM cake_orders WHERE status <> 'cancelled' AND pickup_at >= ? AND pickup_at < ? ORDER BY pickup_at", start, end);
  const now = ctx.now();
  const lateOrders = due
    .map((c) => {
      const f = c.fulfil === 'delivery' ? (c.delivered_at ?? null) : (c.ready_at ?? c.delivered_at ?? null);
      const late = f ? f > c.pickup_at : now > c.pickup_at;
      return late ? { code: c.code, customerName: c.customer_name, pickupAt: c.pickup_at, finishedAt: f, lateMinutes: Math.round(((f ?? now) - c.pickup_at) / 60_000) } : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x);

  // Bán tại quầy: doanh thu hóa đơn, giá vốn bánh bán sẵn theo lô đã trừ
  const counterRevenue = ctx.db.get<Row>("SELECT COALESCE(SUM(total), 0) AS s FROM invoices WHERE status = 'paid' AND paid_at >= ? AND paid_at < ?", start, end)!.s as number;
  const counterRefund = ctx.db.get<Row>('SELECT COALESCE(SUM(amount), 0) AS s FROM refunds WHERE created_at >= ? AND created_at < ?', start, end)!.s as number;
  const lotCost = ctx.db.get<Row>("SELECT COALESCE(SUM(-m.qty * l.unit_cost), 0) AS s FROM lot_moves m JOIN stock_lots l ON l.id = m.lot_id WHERE m.kind IN ('sale','return') AND m.created_at >= ? AND m.created_at < ?", start, end)!.s as number;

  const lotWaste = ctx.db.get<Row>("SELECT COALESCE(SUM(-m.qty), 0) AS q, COALESCE(SUM(-m.qty * l.unit_cost), 0) AS c FROM lot_moves m JOIN stock_lots l ON l.id = m.lot_id WHERE m.kind = 'waste' AND m.created_at >= ? AND m.created_at < ?", start, end)!;
  const ingWaste = ctx.db.get<Row>("SELECT COALESCE(SUM(-amount), 0) AS s FROM ingredient_moves WHERE kind IN ('waste','count') AND created_at >= ? AND created_at < ?", start, end)!.s as number;

  const cash = ctx.db.get<Row>(
    `SELECT COALESCE(SUM(CASE WHEN kind = 'deposit' THEN amount ELSE 0 END), 0) AS d, COALESCE(SUM(CASE WHEN kind = 'balance' THEN amount ELSE 0 END), 0) AS b,
            COALESCE(SUM(CASE WHEN kind = 'refund' THEN amount ELSE 0 END), 0) AS r FROM cake_payments WHERE created_at >= ? AND created_at < ?`,
    start,
    end,
  )!;
  const counterNet = counterRevenue - counterRefund;
  return {
    from,
    to,
    production,
    totals,
    cakeOrders: { delivered: delivered.length, revenue, materialCost: cost, profit: revenue - cost, cancelled, forfeited, late: lateOrders.length },
    lateOrders,
    counter: { revenue: counterNet, lotCost, profit: counterNet - lotCost },
    waste: { lotQty: lotWaste.q as number, lotCost: lotWaste.c as number, ingredientCost: ingWaste },
    cakeCash: { deposit: cash.d as number, balance: cash.b as number, refund: cash.r as number },
  };
}

export function bakeryToday(ctx: AppContext, actor: Actor): BakeryTodayDto {
  requirePerm(actor, 'cake.view');
  const day = shopDay(ctx);
  const { start, end } = range(ctx, day, day);
  const now = ctx.now();
  const today = ctx.db.all<Row>("SELECT * FROM cake_orders WHERE status <> 'cancelled' AND pickup_at >= ? AND pickup_at < ?", start, end);
  const open = ctx.db.all<Row>("SELECT * FROM cake_orders WHERE status NOT IN ('delivered','cancelled') ORDER BY pickup_at LIMIT 8");
  const lateOpen = ctx.db.all<Row>("SELECT * FROM cake_orders WHERE status NOT IN ('delivered','cancelled') AND pickup_at < ?", now).filter((c) =>
    c.fulfil === 'delivery' ? !c.delivered_at : !c.ready_at,
  );
  return {
    pickupsToday: today.length,
    pickupsLate: lateOpen.length,
    waitingDesign: ctx.db.get<Row>("SELECT COUNT(*) AS n FROM cake_orders WHERE status = 'new'")!.n as number,
    batchesActive: ctx.db.get<Row>("SELECT COUNT(*) AS n FROM production_batches WHERE stage NOT IN ('done','cancelled')")!.n as number,
    lotsExpiring: ctx.db.get<Row>('SELECT COUNT(*) AS n FROM stock_lots WHERE qty_left > 0 AND expires_at <= ?', now + 6 * 3600_000)!.n as number,
    lowIngredients: ctx.db.get<Row>('SELECT COUNT(*) AS n FROM ingredients WHERE active = 1 AND min_milli > 0 AND stock_milli < min_milli')!.n as number,
    nextPickups: open.map((c) => ({ id: c.id, code: c.code, customerName: c.customer_name, pickupAt: c.pickup_at, status: c.status })),
  };
}

export async function bakeryReportXlsx(ctx: AppContext, actor: Actor, from: string, to: string, lang: Lang): Promise<Buffer> {
  const r = bakeryReport(ctx, actor, from, to);
  const T = (s: string) => translate(lang, s);
  const wb = new ExcelJS.Workbook();
  const money = { numFmt: '#,##0' };
  const s1 = wb.addWorksheet(T('Sản lượng'));
  s1.columns = [
    { header: T('Sản phẩm'), key: 'name', width: 30 },
    { header: T('Size'), key: 'v', width: 10 },
    { header: T('Số lệnh'), key: 'n', width: 10 },
    { header: T('Số lượng đạt'), key: 'q', width: 14 },
    { header: T('Làm lại'), key: 'rw', width: 10 },
    { header: T('Giá vốn nguyên liệu'), key: 'c', width: 18, style: money },
  ];
  s1.getRow(1).font = { bold: true };
  for (const p of r.production) s1.addRow({ name: p.name, v: p.variantName, n: p.batches, q: p.qty, rw: p.reworks, c: p.materialCost });
  const s2 = wb.addWorksheet(T('Lãi'));
  s2.columns = [
    { header: T('Khoản'), key: 'k', width: 34 },
    { header: T('Giá trị'), key: 'v', width: 18, style: money },
  ];
  s2.getRow(1).font = { bold: true };
  const rows: [string, number][] = [
    ['Đơn đặt đã giao', r.cakeOrders.delivered],
    ['Doanh thu đơn đặt', r.cakeOrders.revenue],
    ['Giá vốn đơn đặt', r.cakeOrders.materialCost],
    ['Lãi gộp đơn đặt', r.cakeOrders.profit],
    ['Cọc giữ lại khi hủy', r.cakeOrders.forfeited],
    ['Doanh thu bán tại quầy', r.counter.revenue],
    ['Giá vốn bánh bán sẵn', r.counter.lotCost],
    ['Lãi gộp bán tại quầy', r.counter.profit],
    ['Bánh hủy (cái)', r.waste.lotQty],
    ['Giá trị bánh hủy', r.waste.lotCost],
    ['Hao hụt nguyên liệu', r.waste.ingredientCost],
  ];
  for (const [k, v] of rows) s2.addRow({ k: T(k), v });
  const s3 = wb.addWorksheet(T('Đơn trễ'));
  s3.columns = [
    { header: T('Mã'), key: 'code', width: 16 },
    { header: T('Khách'), key: 'c', width: 24 },
    { header: T('Giờ hẹn'), key: 'p', width: 20 },
    { header: T('Trễ (phút)'), key: 'm', width: 12 },
  ];
  s3.getRow(1).font = { bold: true };
  const tz = getShop(ctx).timezone || undefined;
  const fmt = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'vi-VN', { timeZone: tz, dateStyle: 'short', timeStyle: 'short' });
  for (const l of r.lateOrders) s3.addRow({ code: l.code, c: l.customerName, p: fmt.format(l.pickupAt), m: l.lateMinutes });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
