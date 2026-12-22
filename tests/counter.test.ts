// SPDX-License-Identifier: GPL-3.0-or-later
// Quy tắc nghiệp vụ HOLO Bakery — test đặt tên theo mã BR trong docs/02-dac-ta.md mục 14.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BdsDto, InvoiceDto, OrderDto, PickupBoardDto, ServingOrderDto, SessionDto, TableMapDto } from '../packages/shared/src/index.ts';
import { coffee, counterOrder, key, loginAs, makeShop, payAll, tableOrder, tea, type Shop } from './fixtures.ts';

let f: Shop;
beforeEach(async () => {
  f = await makeShop();
});
afterEach(() => f.app.close());

const bds = () => f.c.ok<BdsDto>('GET', '/prep');
const tableOf = async (tableId: string) => (await f.c.ok<TableMapDto>('GET', '/map')).areas.flatMap((a) => a.tables).find((t) => t.id === tableId)!;
const made = (items: { orderItemId: string; qty: number }[]) => f.c.ok('POST', '/prep/made', { items });
const serve = (items: { orderItemId: string; qty: number }[]) => f.c.ok('POST', '/serving/serve', { items });
const getOrder = (id: string) => f.c.ok<OrderDto>('GET', `/orders/${id}`);
async function invoice(orderIds: string[], payments: unknown[], extra: Record<string, unknown> = {}): Promise<InvoiceDto> {
  const r = await payAll(f, orderIds, payments, extra);
  if (r.statusCode !== 200) throw new Error(r.body);
  return r.json();
}
const newOrder = (body: Record<string, unknown>) => f.c.req('POST', '/orders', { clientKey: key(), serviceMode: 'mang_ve', ...body });

describe('Bán tại quầy: chọn size & tùy chọn khi gọi', () => {
  it('món nhiều size bắt buộc chọn size; nhóm bắt buộc phải chọn; vượt tối đa bị chặn; giá = size + lựa chọn thêm', async () => {
    expect((await newOrder({ items: [{ itemId: f.milkTea.id, optionIds: [f.opt(f.sugar, '50%'), f.opt(f.ice, 'Ít đá')], qty: 1 }] })).statusCode).toBe(422);
    expect((await newOrder({ items: [{ itemId: f.milkTea.id, variantId: f.size(f.milkTea, 'M'), optionIds: [f.opt(f.ice, 'Ít đá')], qty: 1 }] })).statusCode).toBe(422);
    expect((await newOrder({ items: [tea(f, { toppings: ['Trân châu', 'Kem cheese', 'Thạch'] })] })).statusCode).toBe(422);
    expect((await newOrder({ items: [{ ...coffee(f), optionIds: [f.opt(f.sugar, '50%'), f.opt(f.ice, 'Ít đá')] }] })).statusCode).toBe(422);
    const o = await counterOrder(f, 'mang_ve', [tea(f, { size: 'L', toppings: ['Trân châu', 'Kem cheese'], qty: 2 })]);
    expect(o.items[0]!.unitPrice).toBe(42000);
    expect(o.items[0]!.optionsPrice).toBe(15000);
    expect(o.total).toBe((42000 + 15000) * 2);
    const c1 = await counterOrder(f, 'mang_ve', [coffee(f)]);
    expect(c1.items[0]!.unitPrice).toBe(25000); // món một size: chọn ngầm
  });
});

describe('Bán tại quầy: BR — quy tắc nghiệp vụ', () => {
  it('BR-01 hai món giống nhau khác mức đường tách thành hai dòng chuẩn bị', async () => {
    const o = await tableOrder(f, f.t1, [tea(f, { sugar: '50%' }), tea(f, { sugar: '100%' }), tea(f, { sugar: '50%' })]);
    expect(o.items).toHaveLength(3);
    const d = await bds();
    // theo món: gộp theo tên + size + tùy chọn → 2 mẻ (50% ×2, 100% ×1)
    expect(d.dishes).toHaveLength(2);
    expect(d.dishes.find((x) => x.options.some((op) => op.name === '50%'))!.totalPending).toBe(2);
    expect(d.dishes.find((x) => x.options.some((op) => op.name === '100%'))!.totalPending).toBe(1);
  });

  it('BR-02 đổi size sau khi order: tính lại giá, quầy thấy size mới; món đã làm thì chặn', async () => {
    const o = await tableOrder(f, f.t1, [tea(f, { size: 'M' }), tea(f, { size: 'M' })]);
    const [a, b] = o.items;
    const after = await f.c.ok<OrderDto>('PUT', `/order-items/${a!.id}`, { variantId: f.size(f.milkTea, 'L'), reason: 'Khách đổi size' });
    const changed = after.items.find((x) => x.id === a!.id)!;
    expect(changed.variantName).toBe('L');
    expect(changed.options.map((x) => x.name)).toEqual(['50%', 'Ít đá']); // giữ tùy chọn cũ
    expect(after.total).toBe(42000 + 35000);
    expect((await bds()).dishes.some((d) => d.variantName === 'L')).toBe(true);
    await made([{ orderItemId: b!.id, qty: 1 }]);
    expect((await f.c.req('PUT', `/order-items/${b!.id}`, { variantId: f.size(f.milkTea, 'L') })).statusCode).toBe(409);
  });

  it('BR-03 gọi thêm sau khi đã thanh toán tạo đơn bổ sung cùng phiên bàn', async () => {
    const o = await tableOrder(f, f.t1, [coffee(f)]);
    await invoice([o.id], [{ method: 'cash', amount: 25000 }]);
    const more = await f.c.ok<OrderDto>('POST', `/orders/${o.id}/items`, { clientKey: key(), items: [coffee(f, 2)] });
    expect(more.id).not.toBe(o.id);
    expect(more.parentOrderId).toBe(o.id);
    expect(more.sessionId).toBe(o.sessionId);
    expect(more.payStatus).toBe('unpaid');
    expect((await getOrder(o.id)).items).toHaveLength(1);
  });

  it('BR-04 thanh toán nhưng vẫn ngồi: bàn Có khách; giải phóng khi nhân viên xác nhận khách rời bàn rồi dọn', async () => {
    const o = await tableOrder(f, f.t1, [coffee(f)]);
    expect((await tableOf(f.t1)).status).toBe('serving');
    await invoice([o.id], [{ method: 'cash', amount: 30000 }]);
    expect((await tableOf(f.t1)).status).toBe('paid'); // phiên KHÔNG tự đóng
    await f.c.ok('POST', `/sessions/${o.sessionId}/close`, {});
    expect((await tableOf(f.t1)).status).toBe('cleaning');
    await f.c.ok('POST', `/tables/${f.t1}/clean`);
    expect((await tableOf(f.t1)).status).toBe('free');
  });

  it('BR-04 khách rời bàn khi còn đơn chưa trả: chặn, chỉ cho khi xác nhận kèm lý do', async () => {
    const o = await tableOrder(f, f.t1, [coffee(f)]);
    expect((await f.c.req('POST', `/sessions/${o.sessionId}/close`, {})).statusCode).toBe(409);
    expect((await f.c.req('POST', `/sessions/${o.sessionId}/close`, { force: true })).statusCode).toBe(422);
    await f.c.ok('POST', `/sessions/${o.sessionId}/close`, { force: true, reason: 'Khách quen, trả sau' });
  });

  it('BR-05 đổi món: hủy món cũ (ghi hao hụt nếu đã làm), thêm món mới, chênh lệch tính vào đơn', async () => {
    const o = await tableOrder(f, f.t1, [coffee(f)]);
    await made([{ orderItemId: o.items[0]!.id, qty: 1 }]);
    const after = await f.c.ok<OrderDto>('POST', `/order-items/${o.items[0]!.id}/swap`, { clientKey: key(), qty: 1, reason: 'Khách đổi món', line: tea(f, { size: 'L' }) });
    expect(after.id).toBe(o.id);
    expect(after.items.find((x) => x.name === 'Cafe sữa')!.status).toBe('void');
    expect(after.total).toBe(42000);
    const audit = await f.c.ok<{ action: string; detail: string; reason: string }[]>('GET', '/audit?kind=void');
    const row = audit.find((a) => a.action === 'order.swap')!;
    expect(row.detail).toContain('wasted=1');
    expect(row.reason).toBe('Khách đổi món');
  });

  it('BR-07 hết lựa chọn thêm: khóa riêng lựa chọn thêm đó, món và lựa chọn thêm khác vẫn bán', async () => {
    await f.c.ok('POST', `/menu/options/${f.opt(f.topping, 'Trân châu')}/availability`, { available: false });
    expect((await newOrder({ items: [tea(f, { toppings: ['Trân châu'] })] })).statusCode).toBe(409);
    await counterOrder(f, 'mang_ve', [tea(f, { toppings: ['Kem cheese'] })]);
    await counterOrder(f, 'mang_ve', [tea(f)]);
  });

  it('BR-08 hết nguyên liệu chính: đánh dấu hết món thì không gọi được món đó', async () => {
    await f.c.ok('POST', `/menu/items/${f.coffee.id}/availability`, { available: false });
    expect((await newOrder({ items: [coffee(f)] })).statusCode).toBe(409);
    await counterOrder(f, 'mang_ve', [tea(f)]);
  });

  it('BR-10 mua nhiều món nhận từng phần: served_qty tăng dần, không vượt số đã làm', async () => {
    const o = await counterOrder(f, 'tu_nhan', [tea(f, { qty: 3 })]);
    await invoice([o.id], [{ method: 'cash', amount: 105000 }]);
    const id = o.items[0]!.id;
    await made([{ orderItemId: id, qty: 2 }]);
    expect((await f.c.req('POST', '/serving/serve', { items: [{ orderItemId: id, qty: 3 }] })).statusCode).toBe(422);
    await serve([{ orderItemId: id, qty: 1 }]);
    let cur = await getOrder(o.id);
    expect(cur.items[0]!.servedQty).toBe(1);
    expect(cur.status).toBe('placed');
    const sv = await f.c.ok<ServingOrderDto[]>('GET', '/serving');
    expect(sv[0]!.items[0]!.readyQty).toBe(1);
    expect(sv[0]!.items[0]!.remainingQty).toBe(2);
    await made([{ orderItemId: id, qty: 1 }]);
    await serve([{ orderItemId: id, qty: 2 }]);
    cur = await getOrder(o.id);
    expect(cur.status).toBe('handed');
  });

  it('BR-11 hủy đơn đã thanh toán: hoàn tiền cần quyền payment.refund và lý do', async () => {
    const o = await counterOrder(f, 'mang_ve', [coffee(f, 2)]);
    const inv = await invoice([o.id], [{ method: 'cash', amount: 50000 }]);
    const cancelled = await f.c.ok<OrderDto>('POST', `/orders/${o.id}/cancel`, { reason: 'Khách đổi ý' });
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.refundDue).toBe(50000);
    const cashier = await loginAs(f, 'thungan', 'cashier');
    expect((await cashier.req('POST', `/invoices/${inv.id}/refund`, { clientKey: key(), amount: 50000, reason: 'Hủy đơn' })).statusCode).toBe(403);
    expect((await f.c.req('POST', `/invoices/${inv.id}/refund`, { clientKey: key(), amount: 50000 })).statusCode).toBe(422);
    expect((await f.c.req('POST', `/invoices/${inv.id}/refund`, { clientKey: key(), amount: 60000, reason: 'x' })).statusCode).toBe(422);
    const r = await f.c.ok<InvoiceDto>('POST', `/invoices/${inv.id}/refund`, { clientKey: key(), amount: 50000, reason: 'Hủy đơn' });
    expect(r.refunded).toBe(50000);
    expect((await getOrder(o.id)).payStatus).toBe('refunded');
  });

  it('BR-12 in lại tem không phát sinh yêu cầu làm mới', async () => {
    const o = await tableOrder(f, f.t1, [tea(f, { qty: 2 }), coffee(f), { itemId: f.water.id, qty: 1 }]);
    const labels = await f.c.ok<{ index: number; total: number; name: string }[]>('GET', `/orders/${o.id}/labels`);
    expect(labels).toHaveLength(3); // 1 tem / món, không in tem cho nước suối
    expect(labels.map((l) => `${l.index}/${l.total}`)).toEqual(['1/3', '2/3', '3/3']);
    const before = (await bds()).totalPending;
    await f.c.ok('POST', `/orders/${o.id}/labels/printed`, {});
    await f.c.ok('POST', `/orders/${o.id}/labels/printed`, { orderItemId: o.items[0]!.id });
    expect((await bds()).totalPending).toBe(before);
    expect((await getOrder(o.id)).items[0]!.labelPrints).toBe(2);
    expect((await getOrder(o.id)).items).toHaveLength(3);
  });

  it('BR-13 hai nhân viên cùng mở một bàn / cùng thu một đơn: lần hai bị chặn 409', async () => {
    await f.c.ok<SessionDto>('POST', '/sessions', { tableId: f.t1, guests: 2 });
    expect((await f.c.req('POST', '/sessions', { tableId: f.t1, guests: 2 })).statusCode).toBe(409);
    const o = await counterOrder(f, 'mang_ve', [coffee(f)]);
    await invoice([o.id], []); // hóa đơn mở, chưa thu
    expect((await payAll(f, [o.id], [{ method: 'cash', amount: 25000 }])).statusCode).toBe(409);
    const o2 = await counterOrder(f, 'mang_ve', [coffee(f)]);
    await invoice([o2.id], [{ method: 'cash', amount: 25000 }]);
    expect((await payAll(f, [o2.id], [{ method: 'cash', amount: 25000 }])).statusCode).toBe(409);
  });

  it('BR-14 mất mạng gửi lại cùng client_key: không tạo đơn / đợt / hóa đơn trùng', async () => {
    const body = { clientKey: 'same-order', serviceMode: 'mang_ve', items: [coffee(f)] };
    const a = await f.c.ok<OrderDto>('POST', '/orders', body);
    const b = await f.c.ok<OrderDto>('POST', '/orders', body);
    expect(b.id).toBe(a.id);
    const add = { clientKey: 'same-round', items: [coffee(f)] };
    await f.c.ok('POST', `/orders/${a.id}/items`, add);
    const again = await f.c.ok<OrderDto>('POST', `/orders/${a.id}/items`, add);
    expect(again.items).toHaveLength(2);
    const inv = { clientKey: 'same-invoice', orderIds: [a.id], payments: [{ method: 'cash', amount: 50000 }] };
    const i1 = await f.c.ok<InvoiceDto>('POST', '/invoices', inv);
    const i2 = await f.c.ok<InvoiceDto>('POST', '/invoices', inv);
    expect(i2.id).toBe(i1.id);
    expect(i2.payments).toHaveLength(1);
  });

  it('BR-15 khách mang về chuyển sang ngồi bàn: gắn đơn vào phiên của bàn', async () => {
    const o = await counterOrder(f, 'mang_ve', [coffee(f)]);
    await invoice([o.id], [{ method: 'cash', amount: 25000 }]);
    const moved = await f.c.ok<OrderDto>('POST', `/orders/${o.id}/attach`, { tableId: f.t2 });
    expect(moved.sessionId).toBeTruthy();
    expect(moved.tableNames).toEqual(['Bàn 02']);
    expect(moved.payStatus).toBe('paid');
    expect((await tableOf(f.t2)).status).toBe('paid');
  });

  it('BR-16 quét QR nhưng tiền chưa về: chưa paid, chưa gửi chuẩn bị tới khi xác nhận', async () => {
    const o = await counterOrder(f, 'tu_nhan', [coffee(f)]);
    expect((await bds()).totalPending).toBe(0); // trả trước: giữ lại chưa gửi quầy
    const inv = await invoice([o.id], [{ method: 'qr', amount: 25000 }]);
    expect(inv.status).toBe('open');
    expect(inv.pending).toBe(25000);
    expect((await getOrder(o.id)).payStatus).toBe('unpaid');
    expect((await bds()).totalPending).toBe(0);
    const pend = await f.c.ok<{ id: string }[]>('GET', '/payments/pending');
    const paid = await f.c.ok<InvoiceDto>('POST', `/payments/${pend[0]!.id}/confirm`);
    expect(paid.status).toBe('paid');
    expect((await getOrder(o.id)).payStatus).toBe('paid');
    expect((await bds()).totalPending).toBe(1);
  });

  it('BR-17 đóng ca còn đơn chưa giao: cảnh báo, xác nhận thì bàn giao; đối soát tiền mặt', async () => {
    await f.c.ok('POST', '/shifts/open', { openingCash: 500000 });
    const o = await counterOrder(f, 'mang_ve', [coffee(f, 2)]);
    await invoice([o.id], [{ method: 'cash', amount: 100000 }]); // 50.000 + 50.000 tiền thừa
    const o2 = await counterOrder(f, 'mang_ve', [coffee(f)]);
    await invoice([o2.id], [{ method: 'transfer', amount: 25000, confirmed: true }]);
    expect((await f.c.req('POST', '/shifts/close', { countedCash: 540000 })).statusCode).toBe(409);
    const closed = await f.c.ok<{ expectedCash: number; diff: number; summary: { cashIn: number; transfer: number; unhandedOrders: number } }>('POST', '/shifts/close', {
      countedCash: 540000,
      force: true,
      note: 'Thiếu 10.000',
    });
    expect(closed.summary.cashIn).toBe(50000); // không tính tiền thừa trả khách
    expect(closed.summary.transfer).toBe(25000);
    expect(closed.expectedCash).toBe(550000);
    expect(closed.diff).toBe(-10000);
    expect(closed.summary.unhandedOrders).toBe(2);
  });

  it('BR-18 thay đổi giá bán không ảnh hưởng món đã chốt giá', async () => {
    const o = await tableOrder(f, f.t1, [tea(f, { size: 'M', toppings: ['Trân châu'] })]);
    const m = f.milkTea;
    await f.c.ok('PUT', `/menu/items/${m.id}`, {
      categoryId: m.categoryId,
      name: m.name,
      price: 50000,
      station: m.station,
      variants: m.variants.map((v) => ({ id: v.id, name: v.name, price: v.price + 10000 })),
      optionGroupIds: m.optionGroups.map((g) => g.id),
    });
    await f.c.ok('PUT', `/menu/option-groups/${f.topping.id}`, { name: 'Topping', selectType: 'multi', maxSelect: 2, options: f.topping.options.map((x) => ({ id: x.id, name: x.name, priceDelta: x.priceDelta + 3000 })) });
    const cur = await getOrder(o.id);
    expect(cur.items[0]!.unitPrice).toBe(35000);
    expect(cur.items[0]!.optionsPrice).toBe(5000);
    expect(cur.total).toBe(40000);
    // giữ id size & tùy chọn khi sửa
    const after = await f.c.ok<{ id: string; variants: { id: string }[] }[]>('GET', '/menu/items');
    expect(after.find((x) => x.id === m.id)!.variants.map((v) => v.id)).toEqual(m.variants.map((v) => v.id));
  });

  it('BR-19 hai khách trả riêng cùng một bàn: nhiều đơn trong một phiên, hóa đơn riêng', async () => {
    const a = await tableOrder(f, f.t1, [coffee(f)]);
    const b = await f.c.ok<OrderDto>('POST', '/orders', { clientKey: key(), serviceMode: 'tai_ban', sessionId: a.sessionId, items: [tea(f)] });
    expect(b.sessionId).toBe(a.sessionId);
    const ia = await invoice([a.id], [{ method: 'cash', amount: 25000 }]);
    expect(ia.total).toBe(25000);
    expect((await tableOf(f.t1)).status).toBe('serving'); // còn đơn b chưa trả
    const ib = await invoice([b.id], [{ method: 'card', amount: 35000 }]);
    expect(ib.id).not.toBe(ia.id);
    expect((await tableOf(f.t1)).status).toBe('paid');
    const s = await f.c.ok<SessionDto>('GET', `/sessions/${a.sessionId}`);
    expect(s.orders).toHaveLength(2);
    expect(s.unpaid).toBe(0);
  });

  it('BR-19 tách một phần món sang đơn mới để trả riêng, giữ tiến độ pha; gộp lại được', async () => {
    const o = await tableOrder(f, f.t1, [coffee(f, 3)]);
    await made([{ orderItemId: o.items[0]!.id, qty: 2 }]);
    const n = await f.c.ok<OrderDto>('POST', `/orders/${o.id}/split`, { items: [{ orderItemId: o.items[0]!.id, qty: 1 }] });
    expect(n.sessionId).toBe(o.sessionId);
    expect(n.items[0]!.qty).toBe(1);
    expect(n.items[0]!.madeQty).toBe(1);
    const old = await getOrder(o.id);
    expect(old.items[0]!.qty).toBe(2);
    expect(old.items[0]!.madeQty).toBe(1);
    expect((await bds()).totalPending).toBe(1);
    const merged = await f.c.ok<OrderDto>('POST', `/orders/${o.id}/merge`, { fromOrderId: n.id });
    expect(merged.total).toBe(75000);
    expect((await getOrder(n.id)).status).toBe('cancelled');
  });

  it('BR-20 trả trước nhưng bỏ về: hủy theo trạng thái thực (món đã giao giữ lại, món đã làm ghi hao hụt), hoàn phần còn lại', async () => {
    const o = await counterOrder(f, 'tu_nhan', [coffee(f, 3)]);
    const inv = await invoice([o.id], [{ method: 'cash', amount: 75000 }]);
    const id = o.items[0]!.id;
    await made([{ orderItemId: id, qty: 2 }]);
    await serve([{ orderItemId: id, qty: 1 }]);
    const c = await f.c.ok<OrderDto>('POST', `/orders/${o.id}/cancel`, { reason: 'Khách bỏ về' });
    expect(c.items[0]!.voidQty).toBe(2);
    expect(c.items[0]!.servedQty).toBe(1);
    expect(c.refundDue).toBe(50000);
    await f.c.ok('POST', `/invoices/${inv.id}/refund`, { clientKey: key(), amount: 50000, reason: 'Khách bỏ về' });
    expect((await getOrder(o.id)).refundDue).toBe(0);
    const audit = await f.c.ok<{ action: string; detail: string }[]>('GET', '/audit?kind=cancel');
    expect(audit.find((a) => a.action === 'order.cancel')!.detail).toContain('wasted=1');
  });
});

describe('Bán tại quầy: luồng một ca', () => {
  it('bán tại quầy trả trước + gọi số; làm xong lên màn gọi số; giao xong biến mất', async () => {
    const o = await counterOrder(f, 'tu_nhan', [tea(f), coffee(f)], { customerName: 'Lan' });
    expect(o.pickupNo).toBeGreaterThan(0);
    expect(o.status).toBe('draft');
    await invoice([o.id], [{ method: 'cash', amount: 60000 }]);
    let board = await f.c.ok<PickupBoardDto>('GET', '/pickup');
    expect(board.making.map((x) => x.pickupNo)).toContain(o.pickupNo);
    const d = await bds();
    expect(d.orders).toHaveLength(1);
    await made(d.orders[0]!.items.map((i) => ({ orderItemId: i.orderItemId, qty: i.pending })));
    board = await f.c.ok<PickupBoardDto>('GET', '/pickup');
    expect(board.ready.map((x) => x.pickupNo)).toContain(o.pickupNo);
    const sv = await f.c.ok<ServingOrderDto[]>('GET', '/serving');
    await serve(sv[0]!.items.map((i) => ({ orderItemId: i.orderItemId, qty: i.readyQty })));
    board = await f.c.ok<PickupBoardDto>('GET', '/pickup');
    expect(board.ready).toHaveLength(0);
    expect((await getOrder(o.id)).status).toBe('handed');
  });

  it('BDS ba chế độ cùng dữ liệu; lọc theo trạm; hoàn tác làm xong cần lý do', async () => {
    await tableOrder(f, f.t1, [tea(f, { qty: 2 }), coffee(f)]);
    const o2 = await tableOrder(f, f.t2, [tea(f)]);
    const d = await bds();
    expect(d.totalPending).toBe(4);
    expect(d.orders).toHaveLength(2);
    expect(d.tables.map((t) => t.tableName).sort()).toEqual(['Bàn 01', 'Bàn 02']);
    expect(d.dishes.find((x) => x.name === 'Trà sữa')!.totalPending).toBe(3);
    expect(d.dishes.find((x) => x.name === 'Trà sữa')!.refs).toHaveLength(2);
    expect((await f.c.ok<BdsDto>('GET', '/prep?station=quay_nuoc')).totalPending).toBe(1);
    await made([{ orderItemId: o2.items[0]!.id, qty: 1 }]);
    expect((await f.c.req('POST', '/prep/undo', { orderItemId: o2.items[0]!.id, qty: 1 })).statusCode).toBe(422);
    await f.c.ok('POST', '/prep/undo', { orderItemId: o2.items[0]!.id, qty: 1, reason: 'Món đổ' });
    expect((await bds()).totalPending).toBe(4);
  });

  it('lưu nháp rồi gửi chuẩn bị; đơn tại bàn trả sau', async () => {
    const o = await tableOrder(f, f.t1, [coffee(f)], { hold: true });
    expect(o.status).toBe('draft');
    expect((await bds()).totalPending).toBe(0);
    const sent = await f.c.ok<OrderDto>('POST', `/orders/${o.id}/send`);
    expect(sent.status).toBe('placed');
    expect((await bds()).totalPending).toBe(1);
  });

  it('thanh toán nhiều hình thức, từng phần, giảm giá cần lý do', async () => {
    const o = await tableOrder(f, f.t1, [tea(f, { qty: 2 })]);
    expect((await payAll(f, [o.id], [], { discount: 10000 })).statusCode).toBe(422);
    const inv = await invoice([o.id], [{ method: 'cash', amount: 20000 }], { discount: 10000, discountReason: 'Khách quen' });
    expect(inv.total).toBe(60000);
    expect(inv.due).toBe(40000);
    expect((await getOrder(o.id)).payStatus).toBe('partial');
    expect((await f.c.req('POST', `/invoices/${inv.id}/payments`, { clientKey: key(), method: 'card', amount: 50000 })).statusCode).toBe(422); // thẻ không thu vượt
    const done = await f.c.ok<InvoiceDto>('POST', `/invoices/${inv.id}/payments`, { clientKey: key(), method: 'transfer', amount: 40000, confirmed: true });
    expect(done.status).toBe('paid');
    const audit = await f.c.ok<{ action: string; reason: string }[]>('GET', '/audit?kind=discount');
    expect(audit[0]!.reason).toBe('Khách quen');
  });

  it('phân quyền: hủy món đã làm cần order.void; phục vụ chỉ hủy món chưa làm, không xem báo cáo; thợ bánh không thu tiền', async () => {
    const w = await loginAs(f, 'phucvu', 'waiter');
    const o = await tableOrder(f, f.t1, [coffee(f, 2), tea(f)]);
    await made([{ orderItemId: o.items[0]!.id, qty: 1 }]);
    expect((await w.req('POST', `/order-items/${o.items[0]!.id}/void`, { qty: 1, reason: 'x' })).statusCode).toBe(403);
    expect((await w.req('POST', `/order-items/${o.items[1]!.id}/void`, { qty: 1, reason: 'Khách không lấy' })).statusCode).toBe(200);
    expect((await w.req('GET', '/reports?from=2026-01-01&to=2026-12-31')).statusCode).toBe(403);
    const b = await loginAs(f, 'thobanh', 'baker');
    expect((await b.req('GET', '/prep')).statusCode).toBe(200);
    expect((await b.req('POST', '/invoices', { clientKey: key(), orderIds: [o.id], payments: [] })).statusCode).toBe(403);
  });

  it('báo cáo & xuất Excel lịch sử đơn, báo cáo, nhật ký', async () => {
    const o = await counterOrder(f, 'mang_ve', [coffee(f, 2)]);
    await invoice([o.id], [{ method: 'cash', amount: 50000 }]);
    const list = await f.c.ok<{ code: string }[]>('GET', `/orders?q=${o.code}`);
    expect(list).toHaveLength(1);
    const day = o.code.slice(2, 8).replace(/^(\d\d)(\d\d)(\d\d)$/, '20$1-$2-$3');
    const rep = await f.c.ok<{ revenue: number; cups: number }>('GET', `/reports?from=${day}&to=${day}`);
    expect(rep.revenue).toBe(50000);
    expect(rep.cups).toBe(2);
    for (const url of [`/reports/export?from=${day}&to=${day}`, '/orders/export', '/audit/export']) {
      const r = await f.c.req('GET', url);
      expect(r.statusCode).toBe(200);
      expect(String(r.headers['content-type'])).toContain('spreadsheetml');
    }
  });

  it('dữ liệu mẫu chỉ tạo khi danh mục trống', async () => {
    expect((await f.c.req('POST', '/demo/seed')).statusCode).toBe(409);
  });
});
