// SPDX-License-Identifier: GPL-3.0-or-later
// Excel đơn hàng hằng ngày: tùy chọn trong Cài đặt (cạnh Sao lưu ngay), mặc định bật, giữ 5 bản gần nhất.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../apps/server/src/core/context.ts';
import { exportOrdersExcel, ordersExcelDir, runDailyOrdersExcel } from '../apps/server/src/app/ordersExcel.ts';
import { Client, makeApp, setupOwner } from './helpers.ts';

// exceljs là phụ thuộc của apps/server, nạp từ đó để đọc lại file đã xuất.
const ExcelJS = createRequire(new URL('../apps/server/package.json', import.meta.url))('exceljs') as typeof import('exceljs');
const DAY = 86400_000;
const clock = { now: 0 };
let dir: string;
let app: FastifyInstance;
let ctx: AppContext;
let c: Client;
let seq = 0;
const key = () => `x${++seq}`;

beforeEach(async () => {
  clock.now = Date.UTC(2026, 11, 14, 3, 30); // 10:30 ngày 14/12/2026 giờ Việt Nam
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-xl-'));
  ({ app, ctx } = await makeApp());
  ctx.opts.now = () => clock.now;
  ctx.opts.dataDir = dir;
  c = await setupOwner(app);
  await c.ok('PUT', '/shop', { name: 'Tiệm thử', timezone: 'Asia/Ho_Chi_Minh', serviceModes: ['tai_quay', 'mang_ve'] });
});
afterEach(async () => {
  await app.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Bán tại quầy 2 cafe (50.000, tiền mặt) + nhận 1 đơn đặt bánh 300.000 cọc 90.000 chuyển khoản. */
async function sellOne() {
  const cat = await c.ok<{ id: string }>('POST', '/menu/categories', { name: `Nhóm ${key()}` });
  const cafe = await c.ok<{ id: string }>('POST', '/menu/items', { categoryId: cat.id, name: 'Cafe sữa', price: 25000, noCook: true });
  const cake = await c.ok<{ id: string }>('POST', '/menu/items', { categoryId: cat.id, name: 'Bánh kem', price: 300000, station: 'bep', orderable: true, leadHours: 24 });
  const o = await c.ok<{ id: string }>('POST', '/orders', { clientKey: key(), serviceMode: 'mang_ve', hold: true, items: [{ itemId: cafe.id, optionIds: [], qty: 2 }], customerName: 'Anh Nam' });
  const inv = await c.req('POST', '/invoices', { clientKey: key(), orderIds: [o.id], payments: [{ method: 'cash', amount: 50000 }] });
  expect(inv.statusCode, inv.body).toBe(200);
  const co = await c.ok<{ id: string }>('POST', '/cakes', { clientKey: key(), customerName: 'Chị Lan', customerPhone: '0900000001', pickupAt: clock.now + 30 * 3600_000, items: [{ itemId: cake.id, qty: 1, inscription: 'Mừng sinh nhật' }] });
  await c.ok('POST', `/cakes/${co.id}/payments`, { clientKey: key(), method: 'transfer', amount: 90000 });
}

describe('Excel đơn hàng hằng ngày', () => {
  it('mặc định bật; hôm nay chưa xuất, qua ngày thì xuất đúng 1 file: hóa đơn, món, đơn đặt bánh, tiền đặt bánh; chạy lại không trùng', async () => {
    expect((await c.ok('GET', '/admin/orders-excel')).enabled).toBe(true);
    await sellOne();
    expect(await runDailyOrdersExcel(ctx)).toEqual([]); // ngày đang bán chưa xuất
    clock.now += DAY;
    expect(await runDailyOrdersExcel(ctx)).toEqual(['DonHang_2026-12-14.xlsx']);
    expect(await runDailyOrdersExcel(ctx)).toEqual([]);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path.join(ordersExcelDir(ctx), 'DonHang_2026-12-14.xlsx'));
    const inv = wb.getWorksheet('Hóa đơn')!;
    expect(inv.rowCount).toBe(2);
    expect(inv.getRow(1).getCell(10).value).toBe('Tổng tiền');
    expect(inv.getRow(2).getCell(10).value).toBe(50000);
    expect(inv.getRow(2).getCell(13).value).toBe('Tiền mặt');
    expect(inv.getRow(2).getCell(6).value).toBe('Anh Nam');
    const at = inv.getRow(2).getCell(2).value as Date; // giờ tiệm (10:30), không theo giờ máy chủ
    expect([at.getUTCHours(), at.getUTCMinutes(), at.getUTCDate()]).toEqual([10, 30, 14]);
    expect(inv.getColumn(10).numFmt).toBe('#,##0');
    const items = wb.getWorksheet('Món')!;
    expect(items.getRow(2).getCell(2).value).toBe('Cafe sữa');
    expect(items.getRow(2).getCell(5).value).toBe(2);
    const cakes = wb.getWorksheet('Đơn đặt bánh')!;
    expect(cakes.rowCount).toBe(2);
    expect(cakes.getRow(2).getCell(5).value).toBe('Chị Lan');
    expect(cakes.getRow(2).getCell(10).value).toBe(300000);
    expect(cakes.getRow(2).getCell(12).value).toBe(90000);
    const pays = wb.getWorksheet('Thu tiền đặt bánh')!;
    expect(pays.getRow(2).getCell(4).value).toBe('Đặt cọc');
    expect(pays.getRow(2).getCell(5).value).toBe('Chuyển khoản');
    expect(pays.getRow(2).getCell(6).value).toBe(90000);
  });

  it('máy tắt nhiều ngày: xuất bù các ngày có đơn, ghi nhớ ngày đã xuất', async () => {
    await sellOne();
    clock.now += 2 * DAY;
    await sellOne();
    clock.now += 3 * DAY;
    expect(await runDailyOrdersExcel(ctx)).toEqual(['DonHang_2026-12-14.xlsx', 'DonHang_2026-12-16.xlsx']);
    expect(ctx.getMeta('orders_excel_last_day')).toBe('2026-12-18');
  });

  it('API liệt kê và tải về; người không có quyền cài đặt bị chặn; tên file lạ bị chặn', async () => {
    await sellOne();
    clock.now += DAY;
    await runDailyOrdersExcel(ctx);
    const list = await c.ok('GET', '/admin/orders-excel');
    expect(list.keep).toBe(5);
    expect(list.items.map((f: { name: string }) => f.name)).toEqual(['DonHang_2026-12-14.xlsx']);
    const dl = await c.req('GET', '/admin/orders-excel/DonHang_2026-12-14.xlsx/download');
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toContain('spreadsheetml');
    expect(dl.rawPayload.subarray(0, 2).toString()).toBe('PK');
    expect((await c.req('GET', '/admin/orders-excel/..%2Fbakery.db/download')).statusCode).toBe(422);
    expect((await c.req('GET', '/admin/orders-excel/DonHang_2020-01-01.xlsx/download')).statusCode).toBe(404);
    for (const role of ['manager', 'cashier']) {
      await c.ok('POST', '/users', { username: `u_${role}`, fullName: role, role, password: 'matkhau123' });
      const u = new Client(app);
      await u.login(`u_${role}`, 'matkhau123');
      expect((await u.req('GET', '/admin/orders-excel')).statusCode).toBe(403);
      expect((await u.req('GET', '/admin/orders-excel/DonHang_2026-12-14.xlsx/download')).statusCode).toBe(403);
      expect((await u.req('PUT', '/admin/orders-excel', { enabled: false })).statusCode).toBe(403);
    }
  });

  it('giữ 5 bản gần nhất, không xóa file khác', async () => {
    await sellOne();
    const xl = ordersExcelDir(ctx);
    for (let d = 1; d <= 6; d++) fs.writeFileSync(path.join(xl, `DonHang_2026-12-0${d}.xlsx`), 'x');
    fs.writeFileSync(path.join(xl, 'ghi-chu.txt'), 'không phải file Excel đơn, không được xóa');
    expect(await exportOrdersExcel(ctx, '2026-12-14')).toBe('DonHang_2026-12-14.xlsx');
    const kept = fs.readdirSync(xl).filter((f) => f.startsWith('DonHang_')).sort();
    expect(kept).toEqual(['DonHang_2026-12-03.xlsx', 'DonHang_2026-12-04.xlsx', 'DonHang_2026-12-05.xlsx', 'DonHang_2026-12-06.xlsx', 'DonHang_2026-12-14.xlsx']);
    expect(fs.existsSync(path.join(xl, 'ghi-chu.txt'))).toBe(true);
  });

  it('ngày không có đơn không tạo file; tắt tùy chọn thì không xuất', async () => {
    expect(await exportOrdersExcel(ctx, '2026-12-14')).toBeNull();
    expect((await c.ok('PUT', '/admin/orders-excel', { enabled: false })).enabled).toBe(false);
    expect((await c.ok('GET', '/admin/orders-excel')).enabled).toBe(false);
    await sellOne();
    clock.now += DAY;
    expect(await runDailyOrdersExcel(ctx)).toEqual([]);
    expect(fs.readdirSync(ordersExcelDir(ctx))).toEqual([]);
  });
});
