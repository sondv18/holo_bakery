// SPDX-License-Identifier: GPL-3.0-or-later
// Xuất Excel danh sách đơn hằng ngày, cất cạnh bản sao lưu (tùy chọn trong Cài đặt > Sao lưu, mặc định bật).
// File Excel đọc được bằng Excel/Google Sheets mà không cần phần mềm: phòng khi máy hỏng hoặc cần đối chiếu nhanh.
//
// KHUÔN CHUNG cho các app HOLO: phần riêng của từng ngành chỉ là hàm dailyOrderSheets() bên dưới
// (đơn là gì, cột nào). Phần còn lại (lịch xuất, tên file, giữ 5 bản, tải về) giữ nguyên.
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { CAKE_STATUS_LABELS, SERVICE_MODE_LABELS, dayOf, type CakeStatus, type ServiceMode } from '@bakery/shared';
import type { Actor, AppContext } from '../core/context.ts';
import { backupOptions } from '../core/backup.ts';
import { badRequest, notFound } from '../core/errors.ts';
import type { Row } from '../db/database.ts';
import { requirePerm } from './perm.ts';
import { dayStartMs } from './reports.ts';
import { getShop } from './shop.ts';

/** Số file Excel giữ lại. */
export const ORDERS_EXCEL_KEEP = 5;
/** Khi máy tắt nhiều ngày, lúc bật lại xuất bù tối đa từng này ngày gần nhất. */
const CATCH_UP_DAYS = ORDERS_EXCEL_KEEP;
const SETTING = 'backupOrdersExcel';
const NAME_RE = /^DonHang_\d{4}-\d{2}-\d{2}\.xlsx$/;

type ColType = 'text' | 'money' | 'int' | 'datetime';
export interface Sheet {
  title: string;
  columns: { key: string; header: string; type?: ColType }[];
  rows: Record<string, unknown>[];
}

export function ordersExcelEnabled(ctx: AppContext): boolean {
  return ctx.getSetting<boolean>(SETTING, true);
}

export function setOrdersExcelEnabled(ctx: AppContext, actor: Actor, enabled: boolean): void {
  requirePerm(actor, 'settings.manage');
  ctx.db.tx(() => {
    ctx.setSetting(SETTING, enabled);
    ctx.audit(actor, 'settings.orders_excel', 'settings', SETTING, { enabled });
  });
}

export function ordersExcelDir(ctx: AppContext): string {
  const d = path.join(backupOptions(ctx.opts.dataDir).dir, 'excel');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

const tzOf = (ctx: AppContext) => getShop(ctx).timezone || undefined;

/** Ngày (yyyy-mm-dd) cách hôm nay `back` ngày, theo múi giờ của tiệm (an toàn với giờ mùa hè). */
function dayBefore(ctx: AppContext, back: number): string {
  const tz = tzOf(ctx);
  const today = dayStartMs(dayOf(ctx.now(), tz), tz);
  return dayOf(today - back * 86400_000 + 12 * 3600_000, tz);
}

/** Khoảng [00:00, 24:00) của một ngày theo giờ tiệm. */
function dayRange(ctx: AppContext, day: string): [number, number] {
  const tz = tzOf(ctx);
  const start = dayStartMs(day, tz);
  return [start, dayStartMs(dayOf(start + 36 * 3600_000, tz), tz)];
}

const METHOD: Record<string, string> = { cash: 'Tiền mặt', transfer: 'Chuyển khoản', qr: 'Quét QR', card: 'Thẻ', none: '' };
const methods = (s: unknown) =>
  String(s ?? '')
    .split(',')
    .filter(Boolean)
    .map((m) => METHOD[m] ?? m)
    .join(', ');
const optionNames = (j: string) => {
  try {
    return (JSON.parse(j) as { name?: string }[]).map((o) => o.name ?? '').filter(Boolean).join(', ');
  } catch {
    return '';
  }
};

/**
 * PHẦN RIÊNG TỪNG APP: các trang tính cho đơn của một ngày.
 * HOLO Bakery: Hóa đơn bán tại quầy/bàn (mỗi hóa đơn một dòng, cả hóa đơn đã hủy kèm lý do) + Món của các hóa đơn đó
 * + Đơn đặt bánh nhận trong ngày + Thu tiền đặt bánh trong ngày (cọc, thu phần còn lại, hoàn, giữ cọc).
 */
export function dailyOrderSheets(ctx: AppContext, day: string): Sheet[] {
  const [from, to] = dayRange(ctx, day);
  const AT = 'COALESCE(i.paid_at, i.void_at, i.created_at)';
  const invoices = ctx.db.all<Row>(
    `SELECT i.*, ${AT} AS at, u.full_name AS cashier,
            (SELECT GROUP_CONCAT(o.code, ', ') FROM invoice_orders io JOIN orders o ON o.id = io.order_id WHERE io.invoice_id = i.id) AS orders,
            (SELECT GROUP_CONCAT(DISTINCT o.customer_name) FROM invoice_orders io JOIN orders o ON o.id = io.order_id WHERE io.invoice_id = i.id AND o.customer_name <> '') AS customer,
            (SELECT GROUP_CONCAT(DISTINCT o.service_mode) FROM invoice_orders io JOIN orders o ON o.id = io.order_id WHERE io.invoice_id = i.id) AS modes,
            (SELECT GROUP_CONCAT(DISTINCT p.method) FROM invoice_payments p WHERE p.invoice_id = i.id AND p.status = 'confirmed') AS methods,
            (SELECT COALESCE(SUM(p.amount), 0) FROM invoice_payments p WHERE p.invoice_id = i.id AND p.status = 'confirmed') AS paid,
            (SELECT COALESCE(SUM(r.amount), 0) FROM refunds r WHERE r.invoice_id = i.id) AS refunded
     FROM invoices i LEFT JOIN users u ON u.id = COALESCE(i.paid_by, i.created_by)
     WHERE ${AT} >= ? AND ${AT} < ? ORDER BY ${AT}`,
    from,
    to,
  );
  const items = ctx.db.all<Row>(
    `SELECT i.code, i.status, ${AT} AS at, it.name, it.variant_name, it.options_json, it.qty, it.unit_price, it.amount
     FROM invoices i JOIN invoice_items it ON it.invoice_id = i.id
     WHERE ${AT} >= ? AND ${AT} < ? ORDER BY ${AT}, it.rowid`,
    from,
    to,
  );
  const cakes = ctx.db.all<Row>(
    `SELECT c.*, u.full_name AS staff,
            (SELECT GROUP_CONCAT(ci.name || CASE WHEN ci.variant_name <> '' THEN ' ' || ci.variant_name ELSE '' END || ' x' || ci.qty, '; ') FROM cake_order_items ci WHERE ci.cake_order_id = c.id) AS lines,
            (SELECT COALESCE(SUM(CASE p.kind WHEN 'refund' THEN -p.amount WHEN 'forfeit' THEN 0 ELSE p.amount END), 0) FROM cake_payments p WHERE p.cake_order_id = c.id) AS paid
     FROM cake_orders c LEFT JOIN users u ON u.id = c.created_by
     WHERE c.created_at >= ? AND c.created_at < ? ORDER BY c.created_at`,
    from,
    to,
  );
  const cakePays = ctx.db.all<Row>(
    `SELECT p.*, c.code, c.customer_name, u.full_name AS staff FROM cake_payments p JOIN cake_orders c ON c.id = p.cake_order_id LEFT JOIN users u ON u.id = p.created_by
     WHERE p.created_at >= ? AND p.created_at < ? ORDER BY p.created_at`,
    from,
    to,
  );
  const invStatus: Record<string, string> = { open: 'Chưa thu đủ', paid: 'Đã thanh toán', void: 'Đã hủy' };
  const modeLabel = (s: unknown) =>
    String(s ?? '')
      .split(',')
      .filter(Boolean)
      .map((m) => SERVICE_MODE_LABELS[m as ServiceMode] ?? m)
      .join(', ');
  const kind: Record<string, string> = { deposit: 'Đặt cọc', balance: 'Thu phần còn lại', refund: 'Hoàn tiền', forfeit: 'Giữ cọc (khách hủy)' };
  const channel: Record<string, string> = { counter: 'Tại tiệm', phone: 'Điện thoại', online: 'Trực tuyến' };
  return [
    {
      title: 'Hóa đơn',
      columns: [
        { key: 'code', header: 'Số hóa đơn' },
        { key: 'at', header: 'Giờ thanh toán', type: 'datetime' },
        { key: 'status', header: 'Trạng thái' },
        { key: 'orders', header: 'Đơn' },
        { key: 'mode', header: 'Hình thức phục vụ' },
        { key: 'customer', header: 'Khách hàng' },
        { key: 'cashier', header: 'Thu ngân' },
        { key: 'subtotal', header: 'Tiền hàng', type: 'money' },
        { key: 'discount', header: 'Giảm giá', type: 'money' },
        { key: 'total', header: 'Tổng tiền', type: 'money' },
        { key: 'paid', header: 'Đã thu', type: 'money' },
        { key: 'refunded', header: 'Đã hoàn', type: 'money' },
        { key: 'methods', header: 'Hình thức thanh toán' },
        { key: 'note', header: 'Ghi chú' },
      ],
      rows: invoices.map((r) => ({
        code: r.code,
        at: r.at,
        status: invStatus[r.status] ?? r.status,
        orders: r.orders ?? '',
        mode: modeLabel(r.modes),
        customer: r.customer ?? '',
        cashier: r.cashier ?? '',
        subtotal: r.subtotal,
        discount: r.discount,
        total: r.total,
        paid: r.paid,
        refunded: r.refunded,
        methods: methods(r.methods),
        note: [r.status === 'void' && r.void_reason ? `Lý do hủy: ${r.void_reason}` : '', r.discount_reason ? `Giảm giá: ${r.discount_reason}` : '', r.note].filter(Boolean).join(' · '),
      })),
    },
    {
      title: 'Món',
      columns: [
        { key: 'code', header: 'Số hóa đơn' },
        { key: 'name', header: 'Tên món' },
        { key: 'variant', header: 'Size' },
        { key: 'options', header: 'Tùy chọn' },
        { key: 'qty', header: 'Số lượng', type: 'int' },
        { key: 'price', header: 'Đơn giá', type: 'money' },
        { key: 'amount', header: 'Thành tiền', type: 'money' },
        { key: 'status', header: 'Trạng thái' },
      ],
      rows: items.map((r) => ({
        code: r.code,
        name: r.name,
        variant: r.variant_name,
        options: optionNames(r.options_json),
        qty: r.qty,
        price: r.unit_price,
        amount: r.amount,
        status: invStatus[r.status] ?? r.status,
      })),
    },
    {
      title: 'Đơn đặt bánh',
      columns: [
        { key: 'code', header: 'Số đơn' },
        { key: 'at', header: 'Giờ nhận đơn', type: 'datetime' },
        { key: 'status', header: 'Trạng thái' },
        { key: 'channel', header: 'Kênh' },
        { key: 'customer', header: 'Khách hàng' },
        { key: 'phone', header: 'Điện thoại' },
        { key: 'pickup', header: 'Giờ nhận bánh', type: 'datetime' },
        { key: 'fulfil', header: 'Nhận / giao' },
        { key: 'lines', header: 'Bánh' },
        { key: 'total', header: 'Tổng tiền', type: 'money' },
        { key: 'deposit', header: 'Cọc yêu cầu', type: 'money' },
        { key: 'paid', header: 'Đã thu', type: 'money' },
        { key: 'staff', header: 'Người nhận đơn' },
        { key: 'note', header: 'Ghi chú' },
      ],
      rows: cakes.map((r) => ({
        code: r.code,
        at: r.created_at,
        status: CAKE_STATUS_LABELS[r.status as CakeStatus] ?? r.status,
        channel: channel[r.channel] ?? r.channel,
        customer: r.customer_name,
        phone: r.customer_phone,
        pickup: r.pickup_at,
        fulfil: r.fulfil === 'delivery' ? `Giao hàng${r.address ? `: ${r.address}` : ''}` : 'Nhận tại tiệm',
        lines: r.lines ?? '',
        total: r.total,
        deposit: r.deposit_required,
        paid: r.paid,
        staff: r.staff ?? '',
        note: [r.status === 'cancelled' && r.cancel_reason ? `Lý do hủy: ${r.cancel_reason}` : '', r.allergy_note ? `Dị ứng: ${r.allergy_note}` : '', r.note].filter(Boolean).join(' · '),
      })),
    },
    {
      title: 'Thu tiền đặt bánh',
      columns: [
        { key: 'code', header: 'Số đơn' },
        { key: 'at', header: 'Giờ', type: 'datetime' },
        { key: 'customer', header: 'Khách hàng' },
        { key: 'kind', header: 'Loại' },
        { key: 'method', header: 'Hình thức' },
        { key: 'amount', header: 'Số tiền', type: 'money' },
        { key: 'staff', header: 'Người thu' },
        { key: 'note', header: 'Ghi chú' },
      ],
      rows: cakePays.map((r) => ({
        code: r.code,
        at: r.created_at,
        customer: r.customer_name,
        kind: kind[r.kind] ?? r.kind,
        method: METHOD[r.method] ?? r.method,
        amount: r.kind === 'refund' ? -r.amount : r.amount,
        staff: r.staff ?? '',
        note: [r.reason, r.ref].filter(Boolean).join(' · '),
      })),
    },
  ];
}

/** Ngày giờ theo múi giờ tiệm, dạng Date có các thành phần UTC = giờ đồng hồ của tiệm (Excel không có múi giờ). */
function wallDate(ms: number, tz?: string): Date {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(ms));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return new Date(Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')));
}

async function sheetsToXlsx(sheets: Sheet[], tz?: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'HOLO Bakery';
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.title.slice(0, 31));
    ws.addRow(s.columns.map((c) => c.header));
    ws.getRow(1).font = { bold: true };
    for (const r of s.rows)
      ws.addRow(
        s.columns.map((c) => {
          const v = r[c.key];
          if (v === null || v === undefined) return '';
          if (c.type === 'datetime') return typeof v === 'number' ? wallDate(v, tz) : '';
          return v;
        }),
      );
    s.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = c.type === 'money' ? 14 : c.type === 'datetime' ? 18 : Math.max(10, c.header.length + 2);
      if (c.type === 'money' || c.type === 'int') col.numFmt = '#,##0';
      if (c.type === 'datetime') col.numFmt = 'hh:mm dd/mm/yyyy';
    });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function prune(dir: string): void {
  const files = fs
    .readdirSync(dir)
    .filter((f) => NAME_RE.test(f))
    .sort()
    .reverse();
  for (const f of files.slice(ORDERS_EXCEL_KEEP)) fs.rmSync(path.join(dir, f), { force: true });
}

/** Ghi file Excel của một ngày yyyy-mm-dd (ghi đè nếu đã có). Ngày không có đơn thì không tạo file. Trả tên file hoặc null. */
export async function exportOrdersExcel(ctx: AppContext, day: string): Promise<string | null> {
  const sheets = dailyOrderSheets(ctx, day);
  if (sheets.every((s) => s.rows.length === 0)) return null;
  const name = `DonHang_${day}.xlsx`;
  const buf = await sheetsToXlsx(sheets, tzOf(ctx));
  const dir = ordersExcelDir(ctx);
  const tmp = path.join(dir, `${name}.tmp`);
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, path.join(dir, name));
  prune(dir);
  return name;
}

/**
 * Gọi định kỳ (cùng nhịp sao lưu hằng ngày). Xuất các ngày đã kết thúc chưa xuất, tối đa CATCH_UP_DAYS ngày gần nhất.
 * Ngày hôm nay chưa xuất vì tiệm còn đang bán.
 */
export async function runDailyOrdersExcel(ctx: AppContext): Promise<string[]> {
  if (!ordersExcelEnabled(ctx)) return [];
  const yesterday = dayBefore(ctx, 1);
  const last = ctx.getMeta('orders_excel_last_day') ?? '';
  if (last >= yesterday) return [];
  const done: string[] = [];
  for (let back = CATCH_UP_DAYS; back >= 1; back--) {
    const day = dayBefore(ctx, back);
    if (day <= last) continue;
    const name = await exportOrdersExcel(ctx, day);
    if (name) done.push(name);
  }
  ctx.setMeta('orders_excel_last_day', yesterday);
  return done;
}

/** Kiểm tra mỗi giờ (lần đầu sau 1 phút). */
export function scheduleDailyOrdersExcel(ctx: AppContext, log: (msg: string, err?: unknown) => void): NodeJS.Timeout {
  const tick = () => {
    runDailyOrdersExcel(ctx).then(
      (files) => files.length && log(`orders excel ok: ${files.join(', ')}`),
      (e) => log('daily orders excel failed', e),
    );
  };
  setTimeout(tick, 60_000).unref();
  const t = setInterval(tick, 3600_000);
  t.unref();
  return t;
}

export function listOrdersExcel(ctx: AppContext, actor: Actor) {
  requirePerm(actor, 'settings.manage');
  const dir = ordersExcelDir(ctx);
  const items = fs
    .readdirSync(dir)
    .filter((f) => NAME_RE.test(f))
    .sort()
    .reverse()
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { name: f, size: st.size, createdAt: st.mtimeMs };
    });
  return { enabled: ordersExcelEnabled(ctx), keep: ORDERS_EXCEL_KEEP, items };
}

export function readOrdersExcel(ctx: AppContext, actor: Actor, name: string): Buffer {
  requirePerm(actor, 'settings.manage');
  if (!NAME_RE.test(name)) throw badRequest('Tên file không hợp lệ');
  const f = path.join(ordersExcelDir(ctx), name);
  if (!fs.existsSync(f)) throw notFound('File');
  return fs.readFileSync(f);
}
