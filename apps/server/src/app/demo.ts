// SPDX-License-Identifier: GPL-3.0-or-later
// Dữ liệu mẫu để dùng thử tiệm bánh: khu ngồi và bàn, nhóm bánh, bánh nhận đặt (size, vị, cốt, phụ kiện),
// bánh bán sẵn theo lô (có hạn dùng), đồ uống, nguyên liệu có tồn đầu, định mức và vài lô bánh đầu ngày.
// Tên chung chung, không dùng thương hiệu thật. Chỉ tạo khi danh mục còn trống. Không tạo tài khoản đăng nhập.
import { randomUUID } from 'node:crypto';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { conflict } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';
import { saveIngredient, saveRecipe, stockIn } from './bakery/stock.ts';
import { insertLotTx } from './bakery/lots.ts';

interface ItemOpts {
  noPrep?: boolean;
  unit?: string;
  lot?: number; // bán sẵn theo lô: hạn dùng (giờ)
  order?: { lead: number; decor: boolean }; // nhận đặt trước
  allergens?: string;
}

export function seedDemo(ctx: AppContext, actor: Actor): { ok: true; items: number } {
  requirePerm(actor, 'settings.manage');
  let count = 0;
  ctx.db.tx(() => {
    if ((ctx.db.get<Row>('SELECT COUNT(*) AS n FROM menu_items')!.n as number) > 0) throw conflict('MENU_NOT_EMPTY', 'Danh mục đã có dữ liệu, không tạo dữ liệu mẫu');
    const now = ctx.now();
    // Khu ngồi & bàn (bỏ qua nếu đã có)
    if (!ctx.db.get('SELECT 1 FROM areas')) {
      const areas: [string, string[]][] = [['Khu ngồi', ['Bàn 01', 'Bàn 02', 'Bàn 03', 'Bàn 04']]];
      areas.forEach(([name, tables], ai) => {
        const aid = uuidv7();
        ctx.db.run('INSERT INTO areas(id, name, sort, active, created_at, updated_at) VALUES (?,?,?,1,?,?)', aid, name, ai, now, now);
        tables.forEach((t, ti) => ctx.db.run('INSERT INTO dining_tables(id, area_id, name, capacity, sort, active, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?)', uuidv7(), aid, t, 4, ai * 100 + ti, now, now));
      });
    }
    // Nhóm tùy chọn dùng chung
    const group = (name: string, type: 'single' | 'multi', required: boolean, max: number, opts: [string, number][], sort: number) => {
      const gid = uuidv7();
      ctx.db.run('INSERT INTO option_groups(id, name, select_type, required, min_select, max_select, sort, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,?,?)', gid, name, type, required ? 1 : 0, required ? 1 : 0, max, sort, now, now);
      opts.forEach(([n, d], i) => ctx.db.run('INSERT INTO options(id, group_id, name, price_delta, sort, available) VALUES (?,?,?,?,?,1)', uuidv7(), gid, n, d, i));
      return gid;
    };
    const flavor = group('Vị kem', 'single', true, 1, [['Vani', 0], ['Sô cô la', 20000], ['Dâu tây', 30000], ['Trà xanh', 25000]], 0);
    const sponge = group('Cốt bánh', 'single', true, 1, [['Bông lan vani', 0], ['Bông lan sô cô la', 15000], ['Red velvet', 30000]], 1);
    const extras = group('Phụ kiện', 'multi', false, 3, [['Nến số', 5000], ['Thiệp chúc mừng', 10000], ['Dao nĩa giấy', 0]], 2);
    const sugar = group('Độ ngọt', 'single', false, 1, [['Bình thường', 0], ['Ít ngọt', 0], ['Không đường', 0]], 3);
    // Nhóm bánh & sản phẩm
    const cats: Record<string, string> = {};
    ['Bánh kem đặt', 'Bánh ngọt bán sẵn', 'Bánh mì', 'Đồ uống'].forEach((c, i) => {
      cats[c] = uuidv7();
      ctx.db.run('INSERT INTO menu_categories(id, name, sort, active, created_at, updated_at) VALUES (?,?,?,1,?,?)', cats[c], c, i, now, now);
    });
    const ids: Record<string, { id: string; variants: Record<string, string> }> = {};
    const item = (cat: string, name: string, station: string, price: number, sizes: [string, number][], groups: string[], o: ItemOpts = {}) => {
      const id = uuidv7();
      const noPrep = o.noPrep ?? !!o.lot;
      ctx.db.run(
        `INSERT INTO menu_items(id, category_id, name, unit, price, station, no_cook, available, prep_minutes, sort, active, created_at, updated_at,
           lot_tracked, shelf_hours, orderable, lead_hours, decor, allergens) VALUES (?,?,?,?,?,?,?,1,?,?,1,?,?,?,?,?,?,?,?)`,
        id,
        cats[cat]!,
        name,
        o.unit ?? 'cái',
        price,
        station,
        noPrep ? 1 : 0,
        noPrep ? 0 : 3,
        count,
        now,
        now,
        o.lot ? 1 : 0,
        o.lot ?? 0,
        o.order ? 1 : 0,
        o.order?.lead ?? 0,
        o.order?.decor ? 1 : 0,
        o.allergens ?? '',
      );
      const variants: Record<string, string> = {};
      sizes.forEach(([n, p], i) => {
        variants[n] = uuidv7();
        ctx.db.run('INSERT INTO product_variants(id, item_id, name, price, sort) VALUES (?,?,?,?,?)', variants[n], id, n, p, i);
      });
      groups.forEach((g, i) => ctx.db.run('INSERT INTO product_option_groups(item_id, group_id, sort) VALUES (?,?,?)', id, g, i));
      ids[name] = { id, variants };
      count++;
    };
    const cake = { lead: 24, decor: true };
    item('Bánh kem đặt', 'Bánh kem sinh nhật', 'bep', 250000, [['16 cm', 250000], ['20 cm', 350000], ['24 cm', 480000]], [flavor, sponge, extras], { order: cake, allergens: 'Sữa, trứng, bột mì' });
    item('Bánh kem đặt', 'Bánh kem bắp', 'bep', 220000, [['16 cm', 220000], ['20 cm', 320000]], [extras], { order: cake, allergens: 'Sữa, trứng, bột mì' });
    item('Bánh kem đặt', 'Bánh mousse chanh dây', 'bep', 300000, [], [extras], { order: { lead: 12, decor: true }, allergens: 'Sữa, gelatin' });
    item('Bánh kem đặt', 'Bánh bông lan trứng muối', 'bep', 180000, [['Hộp nhỏ', 180000], ['Hộp lớn', 260000]], [], { order: { lead: 12, decor: false }, allergens: 'Trứng, bột mì' });
    item('Bánh ngọt bán sẵn', 'Bánh su kem', 'quay_banh', 12000, [], [], { lot: 24, allergens: 'Sữa, trứng, bột mì' });
    item('Bánh ngọt bán sẵn', 'Bánh tart trứng', 'quay_banh', 18000, [], [], { lot: 24, allergens: 'Sữa, trứng, bột mì' });
    item('Bánh ngọt bán sẵn', 'Bánh bông lan cuộn', 'quay_banh', 45000, [], [], { lot: 48, allergens: 'Sữa, trứng, bột mì' });
    item('Bánh mì', 'Bánh sừng bò bơ', 'quay_banh', 25000, [], [], { lot: 24, allergens: 'Bơ, bột mì' });
    item('Bánh mì', 'Bánh mì hoa cúc', 'quay_banh', 55000, [], [], { lot: 72, allergens: 'Sữa, trứng, bột mì' });
    item('Bánh mì', 'Bánh mì nguyên cám', 'quay_banh', 35000, [], [], { lot: 48, allergens: 'Bột mì' });
    item('Đồ uống', 'Trà đào', 'quay_nuoc', 35000, [['M', 35000], ['L', 42000]], [sugar], { unit: 'ly' });
    item('Đồ uống', 'Sữa tươi', 'quay_nuoc', 20000, [], [sugar], { unit: 'ly', allergens: 'Sữa' });
    item('Đồ uống', 'Nước suối', 'quay_giao', 10000, [], [], { noPrep: true, unit: 'chai' });

    // Nguyên liệu, tồn đầu (nhập kho), định mức cho 1 sản phẩm (đơn vị: phần nghìn)
    const ing: Record<string, string> = {};
    const addIng = (name: string, unit: string, min: number, qty: number, cost: number) => {
      ing[name] = saveIngredient(ctx, actor, null, { code: '', name, unit, minMilli: Math.round(min * 1000), active: true }).id;
      stockIn(ctx, actor, ing[name], { clientKey: randomUUID(), qtyMilli: Math.round(qty * 1000), unitCost: cost, supplier: 'Nhà cung cấp mẫu', note: 'Tồn đầu dùng thử' });
    };
    addIng('Bột mì', 'kg', 5, 25, 22000);
    addIng('Đường', 'kg', 3, 15, 26000);
    addIng('Bơ lạt', 'kg', 1, 5, 230000);
    addIng('Trứng gà', 'quả', 60, 300, 3500);
    addIng('Kem tươi', 'lít', 2, 10, 115000);
    addIng('Sữa tươi', 'lít', 3, 12, 33000);
    addIng('Sô cô la', 'kg', 0.5, 2, 260000);
    addIng('Bắp ngọt', 'kg', 1, 4, 30000);
    addIng('Chanh dây', 'kg', 1, 3, 45000);
    const recipe = (name: string, variant: string | null, lines: [string, number][]) =>
      saveRecipe(ctx, actor, {
        itemId: ids[name]!.id,
        variantId: variant ? ids[name]!.variants[variant]! : null,
        lines: lines.map(([n, q]) => ({ ingredientId: ing[n]!, qtyMilli: Math.round(q * 1000) })),
      });
    recipe('Bánh kem sinh nhật', null, [['Bột mì', 0.25], ['Đường', 0.15], ['Trứng gà', 4], ['Kem tươi', 0.4], ['Bơ lạt', 0.05]]);
    recipe('Bánh kem sinh nhật', '20 cm', [['Bột mì', 0.4], ['Đường', 0.22], ['Trứng gà', 6], ['Kem tươi', 0.6], ['Bơ lạt', 0.08]]);
    recipe('Bánh kem sinh nhật', '24 cm', [['Bột mì', 0.55], ['Đường', 0.3], ['Trứng gà', 8], ['Kem tươi', 0.85], ['Bơ lạt', 0.1]]);
    recipe('Bánh kem bắp', null, [['Bột mì', 0.25], ['Đường', 0.12], ['Trứng gà', 4], ['Kem tươi', 0.35], ['Bắp ngọt', 0.3]]);
    recipe('Bánh mousse chanh dây', null, [['Kem tươi', 0.5], ['Đường', 0.12], ['Chanh dây', 0.3], ['Bột mì', 0.08]]);
    recipe('Bánh bông lan trứng muối', null, [['Bột mì', 0.15], ['Đường', 0.1], ['Trứng gà', 6], ['Bơ lạt', 0.05]]);
    recipe('Bánh su kem', null, [['Bột mì', 0.015], ['Trứng gà', 0.5], ['Kem tươi', 0.02], ['Bơ lạt', 0.008]]);
    recipe('Bánh tart trứng', null, [['Bột mì', 0.02], ['Bơ lạt', 0.01], ['Trứng gà', 0.5], ['Sữa tươi', 0.03], ['Đường', 0.01]]);
    recipe('Bánh bông lan cuộn', null, [['Bột mì', 0.08], ['Đường', 0.07], ['Trứng gà', 3], ['Kem tươi', 0.1]]);
    recipe('Bánh sừng bò bơ', null, [['Bột mì', 0.06], ['Bơ lạt', 0.03], ['Đường', 0.005], ['Trứng gà', 0.2]]);
    recipe('Bánh mì hoa cúc', null, [['Bột mì', 0.2], ['Bơ lạt', 0.04], ['Đường', 0.04], ['Trứng gà', 2], ['Sữa tươi', 0.05]]);
    recipe('Bánh mì nguyên cám', null, [['Bột mì', 0.3], ['Đường', 0.01]]);

    // Vài lô bánh bán sẵn ra lò sáng nay để bán thử ngay
    const lot = (name: string, qty: number, unitCost: number, hoursAgo: number, shelf: number) =>
      insertLotTx(ctx, actor, { itemId: ids[name]!.id, variantId: null, name, variantName: '', qty, unitCost, madeAt: now - hoursAgo * 3600_000, expiresAt: now + (shelf - hoursAgo) * 3600_000, note: 'Lô mẫu dùng thử' });
    lot('Bánh su kem', 30, 4500, 2, 24);
    lot('Bánh sừng bò bơ', 20, 9500, 2, 24);
    lot('Bánh mì hoa cúc', 8, 20000, 20, 72);
    lot('Bánh tart trứng', 12, 5500, 21, 24); // sắp hết hạn
    ctx.audit(actor, 'demo.seed', null, null, { items: count });
  });
  ctx.notify('menu', 'tables');
  return { ok: true, items: count };
}
