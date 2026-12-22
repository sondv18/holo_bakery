// SPDX-License-Identifier: GPL-3.0-or-later
// Nghiệp vụ tiệm bánh: đơn đặt bánh, sản xuất theo đơn (lệnh, định mức, công đoạn), nguyên liệu, lô bánh bán sẵn,
// báo cáo. Tên test theo mã quy tắc BR-Bxx (docs/02-dac-ta.md phần B). Đồng hồ giả: test không phụ thuộc múi giờ
// máy (mọi thời điểm là mili-giây UTC, ngày làm việc theo múi giờ cài trong tiệm).
import { beforeEach, describe, expect, it } from 'vitest';
import type { BakeryReportDto, BatchDto, CakeOrderDto, EndOfDayDto, IngredientDto, LotDto, MenuItemDto, OptionGroupDto, OrderDto, PlanDto, ShiftDto } from '../packages/shared/src/index.ts';
import { Client, makeApp, setupOwner } from './helpers.ts';

const H = 3600_000;
// 2026-12-20 08:00 giờ Việt Nam = 01:00 UTC
const T0 = Date.UTC(2026, 11, 20, 1, 0);

let seq = 0;
const key = () => `b${++seq}-${Math.random().toString(36).slice(2)}`;

interface F {
  c: Client;
  clock: { now: number };
  login: (username: string, role: string) => Promise<Client>;
  cake: MenuItemDto; // bánh kem: size 16 / 20 cm, vị, đặt trước 24 giờ, có trang trí
  bread: MenuItemDto; // bánh mì bán sẵn theo lô, hạn 12 giờ
  flavor: OptionGroupDto;
  flour: IngredientDto;
  sugar: IngredientDto;
  cream: IngredientDto;
}

async function make(): Promise<F> {
  const { app, ctx } = await makeApp();
  const clock = { now: T0 };
  (ctx.opts as { now?: () => number }).now = () => clock.now;
  const c = await setupOwner(app);
  await c.ok('PUT', '/shop', { name: 'Tiệm thử', timezone: 'Asia/Ho_Chi_Minh', serviceModes: ['tai_quay', 'mang_ve'] });
  const flavor = await c.ok<OptionGroupDto>('POST', '/menu/option-groups', { name: 'Vị', selectType: 'single', required: true, options: [{ name: 'Vani' }, { name: 'Socola', priceDelta: 20000 }] });
  const cat = await c.ok<{ id: string }>('POST', '/menu/categories', { name: 'Bánh' });
  const cake = await c.ok<MenuItemDto>('POST', '/menu/items', {
    categoryId: cat.id,
    name: 'Bánh kem',
    price: 300000,
    station: 'bep',
    variants: [
      { name: '16cm', price: 300000 },
      { name: '20cm', price: 400000 },
    ],
    optionGroupIds: [flavor.id],
    orderable: true,
    leadHours: 24,
    decor: true,
  });
  const bread = await c.ok<MenuItemDto>('POST', '/menu/items', { categoryId: cat.id, name: 'Bánh mì bơ', price: 15000, noCook: true, lotTracked: true, shelfHours: 12 });
  const flour = await c.ok<IngredientDto>('POST', '/ingredients', { name: 'Bột mì', unit: 'kg', minMilli: 2000 });
  const sugar = await c.ok<IngredientDto>('POST', '/ingredients', { name: 'Đường', unit: 'kg' });
  const cream = await c.ok<IngredientDto>('POST', '/ingredients', { name: 'Kem tươi', unit: 'lít' });
  // Định mức: bánh kem 16cm 0,3 kg bột + 0,1 kg đường + 0,5 lít kem; 20cm riêng 0,5 / 0,15 / 0,8; bánh mì 0,08 kg bột
  await c.ok('PUT', '/recipes', { itemId: cake.id, variantId: null, lines: [{ ingredientId: flour.id, qtyMilli: 300 }, { ingredientId: sugar.id, qtyMilli: 100 }, { ingredientId: cream.id, qtyMilli: 500 }] });
  await c.ok('PUT', '/recipes', { itemId: cake.id, variantId: cake.variants[1]!.id, lines: [{ ingredientId: flour.id, qtyMilli: 500 }, { ingredientId: sugar.id, qtyMilli: 150 }, { ingredientId: cream.id, qtyMilli: 800 }] });
  await c.ok('PUT', '/recipes', { itemId: bread.id, variantId: null, lines: [{ ingredientId: flour.id, qtyMilli: 80 }] });
  await c.ok('POST', `/ingredients/${flour.id}/in`, { clientKey: key(), qtyMilli: 10_000, unitCost: 20000 });
  await c.ok('POST', `/ingredients/${sugar.id}/in`, { clientKey: key(), qtyMilli: 5_000, unitCost: 25000 });
  await c.ok('POST', `/ingredients/${cream.id}/in`, { clientKey: key(), qtyMilli: 5_000, unitCost: 100000 });
  const login = async (username: string, role: string) => {
    const password = `${username}-${Math.random().toString(36).slice(2)}`;
    await c.ok('POST', '/users', { username, fullName: username, role, password });
    const cl = new Client(app);
    await cl.login(username, password);
    return cl;
  };
  return { c, clock, login, cake, bread, flavor, flour, sugar, cream };
}

let f: F;
beforeEach(async () => {
  f = await make();
});

const vani = () => f.flavor.options.find((o) => o.name === 'Vani')!.id;
const choco = () => f.flavor.options.find((o) => o.name === 'Socola')!.id;
const line = (o: Record<string, unknown> = {}) => ({ itemId: f.cake.id, variantId: f.cake.variants[0]!.id, optionIds: [vani()], qty: 1, inscription: 'Mừng sinh nhật An', designNote: 'Hoa hồng kem', ...o });
const newCake = (o: Record<string, unknown> = {}) => f.c.ok<CakeOrderDto>('POST', '/cakes', { clientKey: key(), customerName: 'Chị Lan', customerPhone: '0900000001', pickupAt: T0 + 30 * H, items: [line()], ...o });
const pay = (id: string, amount: number, method = 'cash') => f.c.ok<CakeOrderDto>('POST', `/cakes/${id}/payments`, { clientKey: key(), method, amount });
const approve = (id: string) => f.c.ok<CakeOrderDto>('POST', `/cakes/${id}/approve`, { note: 'Khách duyệt qua tin nhắn' });
const batchesOf = async (cakeId: string) => (await f.c.ok<BatchDto[]>('GET', '/production/batches?stage=all')).filter((b) => b.cakeOrderId === cakeId);
const advance = (id: string, extra: Record<string, unknown> = {}) => f.c.req('POST', `/production/batches/${id}/advance`, { clientKey: key(), ...extra });
const check = (id: string, pass: boolean, extra: Record<string, unknown> = {}) => f.c.req('POST', `/production/batches/${id}/check`, { clientKey: key(), pass, ...extra });
const ing = async (id: string) => (await f.c.ok<IngredientDto[]>('GET', '/ingredients')).find((x) => x.id === id)!;
/** Chạy một lệnh tới xong (đạt kiểm tra). */
async function runToDone(id: string) {
  for (let n = 0; n < 6; n++) {
    const b = (await f.c.ok<{ batch: BatchDto }>('GET', `/production/batches/${id}`)).batch;
    if (b.stage === 'done') return b;
    const r = b.stage === 'checking' ? await check(id, true) : await advance(id);
    expect(r.statusCode, r.body).toBe(200);
  }
  throw new Error('không tới được công đoạn xong');
}

describe('Đơn đặt bánh', () => {
  it('BR-B01: giá chốt ở máy chủ theo size + vị; cọc mặc định 30% làm tròn nghìn', async () => {
    const o = await newCake({ items: [line({ variantId: f.cake.variants[1]!.id, optionIds: [choco()], qty: 2 })], deliveryFee: 30000, fulfil: 'delivery', address: '12 Lê Lợi' });
    expect(o.items[0]!.unitPrice).toBe(420000);
    expect(o.subtotal).toBe(840000);
    expect(o.total).toBe(870000);
    expect(o.depositRequired).toBe(261000);
    expect(o.status).toBe('new');
    expect(o.code).toMatch(/^DB261220\d{4}$/);
  });

  it('BR-B01: sản phẩm không nhận đặt trước bị chặn; thiếu vị bắt buộc bị chặn', async () => {
    const r1 = await f.c.req('POST', '/cakes', { clientKey: key(), customerName: 'A', pickupAt: T0 + 30 * H, items: [{ itemId: f.bread.id, qty: 1 }] });
    expect(r1.statusCode).toBe(409);
    const r2 = await f.c.req('POST', '/cakes', { clientKey: key(), customerName: 'A', pickupAt: T0 + 30 * H, items: [line({ optionIds: [] })] });
    expect(r2.statusCode).toBe(422);
  });

  it('BR-B14: giờ nhận phải sau thời gian đặt trước tối thiểu', async () => {
    const r = await f.c.req('POST', '/cakes', { clientKey: key(), customerName: 'A', pickupAt: T0 + 5 * H, items: [line()] });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('LEAD_TIME');
  });

  it('BR-B09: gửi lại cùng clientKey không tạo đơn trùng, không thu cọc trùng', async () => {
    const body = { clientKey: key(), customerName: 'A', pickupAt: T0 + 30 * H, items: [line()] };
    const a = await f.c.ok<CakeOrderDto>('POST', '/cakes', body);
    const b = await f.c.ok<CakeOrderDto>('POST', '/cakes', body);
    expect(b.id).toBe(a.id);
    const pk = key();
    await f.c.ok('POST', `/cakes/${a.id}/payments`, { clientKey: pk, method: 'cash', amount: 100000 });
    const again = await f.c.ok<CakeOrderDto>('POST', `/cakes/${a.id}/payments`, { clientKey: pk, method: 'cash', amount: 100000 });
    expect(again.paid).toBe(100000);
  });

  it('BR-B04: chỉ lập lệnh khi đã duyệt mẫu và đủ cọc; lệnh hạn = giờ nhận, kế hoạch = ngày nhận', async () => {
    const o = await newCake();
    expect(await batchesOf(o.id)).toHaveLength(0);
    await approve(o.id);
    expect(await batchesOf(o.id)).toHaveLength(0);
    const after = await pay(o.id, 90000);
    expect(after.status).toBe('confirmed');
    const [b] = await batchesOf(o.id);
    expect(b!.dueAt).toBe(T0 + 30 * H);
    expect(b!.planDay).toBe('2026-12-21');
    expect(b!.route).toEqual(['planned', 'baking', 'decorating', 'checking', 'packing', 'done']);
    expect(b!.inscription).toBe('Mừng sinh nhật An');
  });

  it('BR-B04: thu thiếu cọc → đơn vẫn chờ, lệnh không được bắt đầu', async () => {
    const o = await newCake();
    await approve(o.id);
    const p = await pay(o.id, 50000);
    expect(p.status).toBe('new');
    expect(await batchesOf(o.id)).toHaveLength(0);
  });

  it('BR-B17: không thu quá giá trị đơn', async () => {
    const o = await newCake();
    const r = await f.c.req('POST', `/cakes/${o.id}/payments`, { clientKey: key(), method: 'cash', amount: 400000 });
    expect(r.statusCode).toBe(422);
  });

  it('BR-B15: đổi chữ trước khi trang trí → phải duyệt lại, tăng phiên bản mẫu, lệnh giữ nguyên', async () => {
    const o = await newCake();
    await approve(o.id);
    await pay(o.id, 90000);
    const [b] = await batchesOf(o.id);
    expect((await advance(b!.id)).statusCode).toBe(200); // nướng
    const body = { customerName: 'Chị Lan', customerPhone: '0900000001', pickupAt: T0 + 30 * H, items: [line({ id: o.items[0]!.id, inscription: 'Chúc mừng thăng chức' })], reason: 'Khách đổi chữ' };
    const e = await f.c.ok<CakeOrderDto>('PUT', `/cakes/${o.id}`, body);
    expect(e.designStatus).toBe('pending');
    expect(e.version).toBe(2);
    expect(e.status).toBe('new');
    expect((await batchesOf(o.id)).filter((x) => x.stage !== 'cancelled')).toHaveLength(1);
    // Chưa duyệt lại thì không sang trang trí
    const r = await advance(b!.id);
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('ORDER_NOT_READY');
    await approve(o.id);
    expect((await advance(b!.id)).statusCode).toBe(200);
  });

  it('BR-B15: đổi size khi bánh đã nướng bị chặn; khi lệnh chưa bắt đầu thì hủy lệnh cũ, lập lại', async () => {
    const o = await newCake();
    await approve(o.id);
    await pay(o.id, 90000);
    const base = { customerName: 'Chị Lan', pickupAt: T0 + 30 * H, reason: 'Khách đổi size' };
    const e = await f.c.ok<CakeOrderDto>('PUT', `/cakes/${o.id}`, { ...base, items: [line({ id: o.items[0]!.id, variantId: f.cake.variants[1]!.id })] });
    expect(e.total).toBe(400000);
    const bs = await batchesOf(o.id);
    expect(bs.filter((x) => x.stage === 'cancelled')).toHaveLength(1);
    // đơn quay về chờ duyệt mẫu + bù cọc (cọc mới 120.000)
    expect(e.status).toBe('new');
    await approve(o.id);
    await pay(o.id, 30000);
    const live = (await batchesOf(o.id)).find((x) => x.stage === 'planned')!;
    expect(live.variantName).toBe('20cm');
    await advance(live.id);
    const r = await f.c.req('PUT', `/cakes/${o.id}`, { ...base, items: [line({ id: o.items[0]!.id, variantId: f.cake.variants[0]!.id })] });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('LINE_IN_PRODUCTION');
  });

  it('BR-B15: sửa đơn bắt buộc lý do, ghi lịch sử', async () => {
    const o = await newCake();
    const r = await f.c.req('PUT', `/cakes/${o.id}`, { customerName: 'Chị Lan', pickupAt: T0 + 30 * H, items: [line({ id: o.items[0]!.id })], reason: '' });
    expect(r.statusCode).toBe(422);
    const e = await f.c.ok<CakeOrderDto>('PUT', `/cakes/${o.id}`, { customerName: 'Chị Lan', pickupAt: T0 + 32 * H, items: [line({ id: o.items[0]!.id })], reason: 'Khách lấy muộn hơn' });
    expect(e.events.at(-1)!.reason).toBe('Khách lấy muộn hơn');
    expect(e.designStatus).toBe('pending');
  });

  it('BR-B18: giao bánh phải thu đủ; người giao thu hộ được, không có quyền thu cọc', async () => {
    const o = await newCake();
    await approve(o.id);
    await pay(o.id, 90000);
    const [b] = await batchesOf(o.id);
    await runToDone(b!.id);
    const ready = await f.c.ok<CakeOrderDto>('GET', `/cakes/${o.id}`);
    expect(ready.status).toBe('ready');
    expect(ready.due).toBe(210000);
    const ship = await f.login('giaohang', 'shipper');
    expect((await ship.req('POST', `/cakes/${o.id}/payments`, { clientKey: key(), method: 'cash', amount: 1000 })).statusCode).toBe(403);
    const short = await ship.req('POST', `/cakes/${o.id}/deliver`, { clientKey: key(), payments: [{ method: 'cash', amount: 100000 }] });
    expect(short.statusCode).toBe(409);
    expect(short.json().code).toBe('UNPAID');
    const done = await ship.ok<CakeOrderDto>('POST', `/cakes/${o.id}/deliver`, { clientKey: key(), payments: [{ method: 'cash', amount: 210000 }], receiver: 'Chị Lan' });
    expect(done.status).toBe('delivered');
    expect(done.due).toBe(0);
  });

  it('BR-B16: đơn trễ khi bánh chưa sẵn sàng lúc đến giờ hẹn', async () => {
    const o = await newCake();
    await approve(o.id);
    await pay(o.id, 90000);
    f.clock.now = T0 + 31 * H;
    const late = await f.c.ok<{ code: string; late: boolean }[]>('GET', '/cakes?status=late');
    expect(late.map((x) => x.code)).toContain(o.code);
    const [b] = await batchesOf(o.id);
    expect(b!.late).toBe(true);
  });

  it('BR-B19: hủy đơn giữ cọc theo chính sách; lệnh dở bị hủy, nguyên liệu đã xuất thành hao hụt', async () => {
    const o = await newCake();
    await approve(o.id);
    await pay(o.id, 90000);
    const [b] = await batchesOf(o.id);
    await advance(b!.id);
    const cashier = await f.login('thungan', 'cashier');
    expect((await cashier.req('POST', `/cakes/${o.id}/cancel`, { clientKey: key(), reason: 'x' })).statusCode).toBe(403);
    const c = await f.c.ok<CakeOrderDto>('POST', `/cakes/${o.id}/cancel`, { clientKey: key(), reason: 'Khách hủy tiệc', deposit: 'forfeit' });
    expect(c.status).toBe('cancelled');
    expect(c.forfeited).toBe(90000);
    expect(c.paid).toBe(90000);
    const [cb] = await batchesOf(o.id);
    expect(cb!.stage).toBe('cancelled');
    expect(cb!.materialCost).toBe(6000 + 2500 + 50000);
  });

  it('BR-B19: hủy đơn hoàn cọc cần quyền hoàn tiền; tiền hoàn trừ vào ca', async () => {
    await f.c.ok('POST', '/shifts/open', { openingCash: 0 });
    const o = await newCake();
    await pay(o.id, 90000);
    const c = await f.c.ok<CakeOrderDto>('POST', `/cakes/${o.id}/cancel`, { clientKey: key(), reason: 'Tiệm không nhận kịp', deposit: 'refund', refundAmount: 90000 });
    expect(c.paid).toBe(0);
    expect(c.forfeited).toBe(0);
    const s = (await f.c.ok<{ shift: ShiftDto }>('GET', '/shifts/current')).shift;
    expect(s.summary.cakeIn).toBe(90000);
    expect(s.summary.cakeRefund).toBe(90000);
    expect(s.summary.expectedCash).toBe(0);
  });

  it('BR-B15: làm lại một dòng bánh đã xong: lệnh mới, chi phí cũ vẫn tính vào đơn', async () => {
    const o = await newCake();
    await approve(o.id);
    await pay(o.id, 90000);
    const [b] = await batchesOf(o.id);
    await runToDone(b!.id);
    const r = await f.c.ok<CakeOrderDto>('POST', `/cakes/${o.id}/remake`, { clientKey: key(), cakeItemId: o.items[0]!.id, reason: 'Rơi vỡ khi đóng hộp' });
    expect(r.status).toBe('confirmed');
    const bs = await batchesOf(o.id);
    expect(bs).toHaveLength(2);
    expect(bs.filter((x) => x.stage === 'planned')).toHaveLength(1);
    expect(r.materialCost).toBe(58500);
  });

  it('ảnh mẫu: tải lên PNG, chặn định dạng lạ, xem được theo quyền', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const { id } = await f.c.ok<{ id: string }>('POST', '/images', { dataUrl: png });
    expect((await f.c.req('POST', '/images', { dataUrl: 'data:text/html;base64,PGI+' })).statusCode).toBe(422);
    const o = await newCake({ items: [line({ imageId: id })] });
    expect(o.items[0]!.imageId).toBe(id);
    const r = await f.c.req('GET', `/images/${id}`);
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
  });
});

describe('Sản xuất theo đơn', () => {
  async function confirmedBatch() {
    const o = await newCake();
    await approve(o.id);
    await pay(o.id, 90000);
    return { o, b: (await batchesOf(o.id))[0]! };
  }

  it('BR-B05: đi đúng tuyến công đoạn, đơn chuyển Đang làm → Chờ giao', async () => {
    const { o, b } = await confirmedBatch();
    const seen: string[] = [];
    for (let n = 0; n < 3; n++) {
      const r = await advance(b.id);
      seen.push(r.json().stage);
    }
    expect(seen).toEqual(['baking', 'decorating', 'checking']);
    expect((await f.c.ok<CakeOrderDto>('GET', `/cakes/${o.id}`)).status).toBe('producing');
    expect((await advance(b.id)).json().code).toBe('NEED_CHECK');
    expect((await check(b.id, true)).json().stage).toBe('packing');
    expect((await advance(b.id)).json().stage).toBe('done');
    expect((await f.c.ok<CakeOrderDto>('GET', `/cakes/${o.id}`)).status).toBe('ready');
  });

  it('BR-B11: bắt đầu nướng xuất nguyên liệu theo định mức × số lượng, giá vốn bình quân', async () => {
    const { b } = await confirmedBatch();
    await advance(b.id);
    expect((await ing(f.flour.id)).stockMilli).toBe(10_000 - 300);
    expect((await ing(f.cream.id)).stockMilli).toBe(5_000 - 500);
    const d = await f.c.ok<{ batch: BatchDto; materials: { name: string; qtyMilli: number }[] }>('GET', `/production/batches/${b.id}`);
    expect(d.batch.materialCost).toBe(6000 + 2500 + 50000);
    expect(d.materials).toHaveLength(3);
  });

  it('BR-B10: size có định mức riêng thì dùng định mức riêng', async () => {
    const o = await newCake({ items: [line({ variantId: f.cake.variants[1]!.id })] });
    await approve(o.id);
    await pay(o.id, 120000);
    const [b] = await batchesOf(o.id);
    await advance(b!.id);
    expect((await ing(f.flour.id)).stockMilli).toBe(10_000 - 500);
  });

  it('BR-B11: thiếu nguyên liệu thì chặn; xuất âm cần quyền + lý do, ghi nhật ký', async () => {
    const { b } = await confirmedBatch();
    await f.c.ok('POST', `/ingredients/${f.cream.id}/adjust`, { clientKey: key(), kind: 'count', qtyMilli: 100, reason: 'Kiểm kê cuối tuần' });
    const r = await advance(b.id);
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('SHORTAGE');
    const baker = await f.login('thobanh', 'baker');
    expect((await baker.req('POST', `/production/batches/${b.id}/advance`, { clientKey: key(), override: true, reason: 'Mượn kem tiệm bên' })).statusCode).toBe(403);
    expect((await advance(b.id, { override: true })).statusCode).toBe(422);
    expect((await advance(b.id, { override: true, reason: 'Kem về chiều nay' })).statusCode).toBe(200);
    expect((await ing(f.cream.id)).stockMilli).toBe(-400);
    const audit = await f.c.ok<{ action: string }[]>('GET', '/audit?kind=all');
    expect(audit.some((a) => a.action === 'stock.override')).toBe(true);
  });

  it('BR-B06: kiểm tra không đạt → làm lại từ nướng, xuất nguyên liệu lần nữa, cộng dồn chi phí', async () => {
    const { b } = await confirmedBatch();
    for (let n = 0; n < 3; n++) await advance(b.id);
    expect((await check(b.id, false)).statusCode).toBe(422); // thiếu lý do
    const r = await check(b.id, false, { reworkFrom: 'baking', reason: 'Cốt bánh bị sụp' });
    expect(r.json().stage).toBe('baking');
    expect(r.json().reworks).toBe(1);
    expect(r.json().materialCost).toBe(2 * 58500);
    expect((await ing(f.flour.id)).stockMilli).toBe(10_000 - 600);
  });

  it('BR-B06: làm lại từ trang trí không xuất thêm nguyên liệu; bánh theo đơn phải đạt đủ số lượng', async () => {
    const { b } = await confirmedBatch();
    for (let n = 0; n < 3; n++) await advance(b.id);
    const partial = await check(b.id, true, { goodQty: 0 });
    expect(partial.statusCode).toBe(422);
    const r = await check(b.id, false, { reworkFrom: 'decorating', reason: 'Chữ bị lem' });
    expect(r.json().stage).toBe('decorating');
    expect(r.json().materialCost).toBe(58500);
  });

  it('BR-B09: bấm chuyển công đoạn hai lần cùng clientKey chỉ chuyển một bước', async () => {
    const { b } = await confirmedBatch();
    const k = key();
    await f.c.ok('POST', `/production/batches/${b.id}/advance`, { clientKey: k });
    const again = await f.c.ok<BatchDto>('POST', `/production/batches/${b.id}/advance`, { clientKey: k });
    expect(again.stage).toBe('baking');
  });

  it('BR-B02: kế hoạch ngày gom sản phẩm và nguyên liệu cần, báo thiếu', async () => {
    await confirmedBatch();
    await f.c.ok('POST', '/production/batches', { clientKey: key(), itemId: f.bread.id, qty: 100, planDay: '2026-12-21' });
    const p = await f.c.ok<PlanDto>('GET', '/production/plan?day=2026-12-21');
    expect(p.products.map((x) => [x.name, x.qty])).toEqual([
      ['Bánh mì bơ', 100],
      ['Bánh kem', 1],
    ]);
    const flour = p.materials.find((m) => m.name === 'Bột mì')!;
    expect(flour.needMilli).toBe(8000 + 300);
    expect(flour.shortMilli).toBe(0);
    await f.c.ok('POST', '/production/batches', { clientKey: key(), itemId: f.bread.id, qty: 50, planDay: '2026-12-21' });
    const p2 = await f.c.ok<PlanDto>('GET', '/production/plan?day=2026-12-21');
    expect(p2.materials.find((m) => m.name === 'Bột mì')!.shortMilli).toBe(12_300 - 10_000);
  });

  it('BR-B03 + BR-B09: mẻ bán sẵn chỉ cho sản phẩm theo lô; hủy mẻ cần lý do; lệnh theo đơn không hủy ở đây', async () => {
    expect((await f.c.req('POST', '/production/batches', { clientKey: key(), itemId: f.cake.id, variantId: f.cake.variants[0]!.id, qty: 1, planDay: '2026-12-20' })).statusCode).toBe(409);
    const m = await f.c.ok<BatchDto>('POST', '/production/batches', { clientKey: key(), itemId: f.bread.id, qty: 10, planDay: '2026-12-20' });
    expect(m.route).toEqual(['planned', 'baking', 'checking', 'packing', 'done']);
    expect((await f.c.req('POST', `/production/batches/${m.id}/cancel`, { reason: '' })).statusCode).toBe(422);
    expect((await f.c.ok<BatchDto>('POST', `/production/batches/${m.id}/cancel`, { reason: 'Hết điện' })).stage).toBe('cancelled');
    const { b } = await confirmedBatch();
    expect((await f.c.req('POST', `/production/batches/${b.id}/cancel`, { reason: 'x' })).statusCode).toBe(409);
  });

  it('BR-B08: phân quyền: người bán hàng xem được lệnh, không chuyển công đoạn', async () => {
    const { b } = await confirmedBatch();
    const w = await f.login('banhang', 'waiter');
    expect((await w.req('GET', '/production/batches')).statusCode).toBe(200);
    expect((await w.req('POST', `/production/batches/${b.id}/advance`, { clientKey: key() })).statusCode).toBe(403);
  });
});

describe('Nguyên liệu, lô bánh bán sẵn, bán tại quầy', () => {
  async function bakeBread(qty: number) {
    const m = await f.c.ok<BatchDto>('POST', '/production/batches', { clientKey: key(), itemId: f.bread.id, qty, planDay: '2026-12-20' });
    return runToDone(m.id);
  }
  const sell = (qty: number, hold = false) => f.c.req('POST', '/orders', { clientKey: key(), serviceMode: 'tai_quay', hold, items: [{ itemId: f.bread.id, qty }] });
  const lots = () => f.c.ok<LotDto[]>('GET', '/lots');

  it('BR-B12: nhập kho tính giá vốn bình quân gia quyền', async () => {
    await f.c.ok('POST', `/ingredients/${f.flour.id}/in`, { clientKey: key(), qtyMilli: 10_000, unitCost: 30000, supplier: 'NCC A' });
    const x = await ing(f.flour.id);
    expect(x.stockMilli).toBe(20_000);
    expect(x.avgCost).toBe(25000);
    expect(x.value).toBe(500000);
  });

  it('BR-B13: hao hụt / kiểm kê bắt buộc lý do; kiểm kê đặt lại theo số đếm', async () => {
    expect((await f.c.req('POST', `/ingredients/${f.sugar.id}/adjust`, { clientKey: key(), kind: 'waste', qtyMilli: 100, reason: '' })).statusCode).toBe(422);
    await f.c.ok('POST', `/ingredients/${f.sugar.id}/adjust`, { clientKey: key(), kind: 'waste', qtyMilli: 200, reason: 'Ẩm mốc' });
    await f.c.ok('POST', `/ingredients/${f.sugar.id}/adjust`, { clientKey: key(), kind: 'count', qtyMilli: 4_500, reason: 'Kiểm kê' });
    expect((await ing(f.sugar.id)).stockMilli).toBe(4_500);
    const moves = await f.c.ok<{ kind: string; qtyMilli: number }[]>('GET', `/ingredient-moves?ingredientId=${f.sugar.id}`);
    expect(moves.map((m) => [m.kind, m.qtyMilli])).toEqual([
      ['count', -300],
      ['waste', -200],
      ['in', 5000],
    ]);
  });

  it('BR-B07: mẻ bán sẵn xong sinh lô, hạn = ra lò + giờ bảo quản, giá vốn lô = chi phí / số đạt', async () => {
    const b = await bakeBread(20);
    const [l] = await lots();
    expect(l!.qtyIn).toBe(20);
    expect(l!.expiresAt - l!.madeAt).toBe(12 * H);
    expect(l!.unitCost).toBe(1600); // 0,08 kg × 20.000 đ
    expect(b.lotId).toBe(l!.id);
  });

  it('BR-B07: kiểm tra đạt một phần (bán sẵn) → lô chỉ nhận số đạt', async () => {
    const m = await f.c.ok<BatchDto>('POST', '/production/batches', { clientKey: key(), itemId: f.bread.id, qty: 20, planDay: '2026-12-20' });
    await advance(m.id);
    await advance(m.id);
    expect((await check(m.id, true, { goodQty: 18 })).statusCode).toBe(422); // thiếu lý do
    await check(m.id, true, { goodQty: 18, reason: '2 cái cháy' });
    await advance(m.id);
    const [l] = await lots();
    expect(l!.qtyIn).toBe(18);
    expect(l!.unitCost).toBe(Math.round(32000 / 18));
  });

  it('BR-B20: bán tại quầy trừ lô hạn gần trước; không bán quá số còn; không bán lô hết hạn', async () => {
    await bakeBread(5);
    f.clock.now = T0 + 2 * H;
    await bakeBread(10);
    expect((await sell(3)).statusCode).toBe(200);
    let ls = await lots();
    expect(ls.map((l) => l.qtyLeft)).toEqual([2, 10]);
    const r = await sell(13);
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('OUT_OF_STOCK');
    f.clock.now = T0 + 12 * H + 1; // lô đầu hết hạn
    expect((await sell(11)).statusCode).toBe(409);
    expect((await sell(10)).statusCode).toBe(200);
    ls = await lots();
    expect(ls.find((l) => l.expired)!.qtyLeft).toBe(2);
  });

  it('BR-B21: hủy món / hủy đơn trả lại đúng lô; đơn giữ lại chưa gửi thì chưa trừ', async () => {
    await bakeBread(5);
    const held = (await sell(2, true)).json() as OrderDto;
    expect((await lots())[0]!.qtyLeft).toBe(5);
    await f.c.ok('POST', `/orders/${held.id}/send`);
    expect((await lots())[0]!.qtyLeft).toBe(3);
    await f.c.ok('POST', `/order-items/${held.items[0]!.id}/void`, { qty: 1, reason: 'Khách đổi ý' });
    expect((await lots())[0]!.qtyLeft).toBe(4);
    await f.c.ok('POST', `/orders/${held.id}/cancel`, { reason: 'Khách đi' });
    expect((await lots())[0]!.qtyLeft).toBe(5);
  });

  it('BR-B22 + BR-B23: hủy bánh cần quyền và lý do; tồn cuối ngày = đầu + làm − bán − hủy', async () => {
    await bakeBread(10);
    await sell(4);
    const [l] = await lots();
    const w = await f.login('banhang', 'waiter');
    expect((await w.req('POST', `/lots/${l!.id}/waste`, { clientKey: key(), qty: 1, reason: 'Rơi' })).statusCode).toBe(403);
    expect((await f.c.req('POST', `/lots/${l!.id}/waste`, { clientKey: key(), qty: 1, reason: '' })).statusCode).toBe(422);
    await f.c.ok('POST', `/lots/${l!.id}/waste`, { clientKey: key(), qty: 2, reason: 'Cuối ngày không bán hết' });
    const eod = await f.c.ok<EndOfDayDto>('GET', '/lots/end-of-day?day=2026-12-20');
    expect(eod.rows).toEqual([{ name: 'Bánh mì bơ', variantName: '', opening: 0, produced: 10, sold: 4, wasted: 2, closing: 4, expiredLeft: 4, wasteCost: 3200 }]);
    const next = await f.c.ok<EndOfDayDto>('GET', '/lots/end-of-day?day=2026-12-21');
    expect(next.rows[0]!.opening).toBe(4);
    expect(next.rows[0]!.closing).toBe(4);
  });

  it('nhập lô bằng tay: hạn phải sau lúc làm; danh mục hiện số còn bán được', async () => {
    expect((await f.c.req('POST', '/lots', { clientKey: key(), itemId: f.bread.id, qty: 5, madeAt: T0, expiresAt: T0 - 1 })).statusCode).toBe(422);
    await f.c.ok('POST', '/lots', { clientKey: key(), itemId: f.bread.id, qty: 5, unitCost: 2000, madeAt: T0, expiresAt: T0 + 6 * H });
    const items = await f.c.ok<MenuItemDto[]>('GET', '/menu/items');
    expect(items.find((i) => i.id === f.bread.id)!.stockLeft).toBe(5);
    expect(items.find((i) => i.id === f.cake.id)!.stockLeft).toBeNull();
  });
});

describe('Báo cáo tiệm bánh', () => {
  it('BR-B24: sản lượng, giá vốn, lãi đơn đặt và bán tại quầy, hao hụt, tiền đặt bánh; xuất Excel', async () => {
    // Đơn đặt giao xong
    const o = await newCake();
    await approve(o.id);
    await pay(o.id, 90000);
    f.clock.now = T0 + 26 * H;
    const [b] = await batchesOf(o.id);
    await runToDone(b!.id);
    await f.c.ok('POST', `/cakes/${o.id}/deliver`, { clientKey: key(), payments: [{ method: 'transfer', amount: 210000 }] });
    // Bánh bán sẵn
    const m = await f.c.ok<BatchDto>('POST', '/production/batches', { clientKey: key(), itemId: f.bread.id, qty: 10, planDay: '2026-12-21' });
    await runToDone(m.id);
    const order = (await f.c.req('POST', '/orders', { clientKey: key(), serviceMode: 'tai_quay', items: [{ itemId: f.bread.id, qty: 4 }] })).json() as OrderDto;
    await f.c.ok('POST', '/invoices', { clientKey: key(), orderIds: [order.id], payments: [{ method: 'cash', amount: 60000 }] });
    const r = await f.c.ok<BakeryReportDto>('GET', '/bakery/report?from=2026-12-20&to=2026-12-21');
    expect(r.totals.qty).toBe(11);
    expect(r.cakeOrders.revenue).toBe(300000);
    expect(r.cakeOrders.materialCost).toBe(58500);
    expect(r.cakeOrders.profit).toBe(241500);
    expect(r.counter.revenue).toBe(60000);
    expect(r.counter.lotCost).toBe(4 * 1600);
    expect(r.cakeCash).toEqual({ deposit: 90000, balance: 210000, refund: 0 });
    expect(r.lateOrders).toHaveLength(0);
    const x = await f.c.req('GET', '/bakery/report/export?from=2026-12-20&to=2026-12-21');
    expect(x.statusCode).toBe(200);
    const e = await f.c.req('GET', '/cakes/export?from=2026-12-20&to=2026-12-22');
    expect(String(e.headers['content-type'])).toContain('spreadsheetml');
  });

  it('BR-B16: đơn hoàn thành sau giờ hẹn vào danh sách đơn trễ', async () => {
    const o = await newCake();
    await approve(o.id);
    await pay(o.id, 90000);
    f.clock.now = T0 + 31 * H;
    const [b] = await batchesOf(o.id);
    await runToDone(b!.id);
    const r = await f.c.ok<BakeryReportDto>('GET', '/bakery/report?from=2026-12-21&to=2026-12-21');
    expect(r.lateOrders).toHaveLength(1);
    expect(r.lateOrders[0]!.lateMinutes).toBe(60);
  });

  it('báo cáo cần quyền xem báo cáo', async () => {
    const b = await f.login('thobanh', 'baker');
    expect((await b.req('GET', '/bakery/report?from=2026-12-20&to=2026-12-21')).statusCode).toBe(403);
  });
});
