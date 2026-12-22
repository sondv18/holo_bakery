// SPDX-License-Identifier: GPL-3.0-or-later
// Dữ liệu dựng sẵn cho test bán tại quầy: 3 bàn, nhóm Đường / Đá / Topping, món có size.
import type { FastifyInstance } from 'fastify';
import type { MenuItemDto, OptionGroupDto, OrderDto } from '../packages/shared/src/index.ts';
import { Client, makeApp, setupOwner } from './helpers.ts';

export interface Shop {
  app: FastifyInstance;
  c: Client;
  t1: string;
  t2: string;
  t3: string;
  sugar: OptionGroupDto;
  ice: OptionGroupDto;
  topping: OptionGroupDto;
  milkTea: MenuItemDto; // size M/L, Đường + Đá bắt buộc, Topping tùy chọn (tối đa 2)
  coffee: MenuItemDto; // một size, Đường
  water: MenuItemDto; // không cần chuẩn bị
  opt: (g: OptionGroupDto, name: string) => string;
  size: (m: MenuItemDto, name: string) => string;
}

let seq = 0;
export const key = () => `k${++seq}-${Math.random().toString(36).slice(2)}`;

export async function makeShop(): Promise<Shop> {
  const { app } = await makeApp();
  const c = await setupOwner(app);
  const area = await c.ok<{ id: string }>('POST', '/areas', { name: 'Tầng 1' });
  const t1 = (await c.ok<{ id: string }>('POST', '/tables', { areaId: area.id, name: 'Bàn 01' })).id;
  const t2 = (await c.ok<{ id: string }>('POST', '/tables', { areaId: area.id, name: 'Bàn 02' })).id;
  const t3 = (await c.ok<{ id: string }>('POST', '/tables', { areaId: area.id, name: 'Bàn 03' })).id;
  const sugar = await c.ok<OptionGroupDto>('POST', '/menu/option-groups', { name: 'Đường', selectType: 'single', required: true, options: [{ name: '50%' }, { name: '100%' }] });
  const ice = await c.ok<OptionGroupDto>('POST', '/menu/option-groups', { name: 'Đá', selectType: 'single', required: true, options: [{ name: 'Ít đá' }, { name: 'Bình thường' }] });
  const topping = await c.ok<OptionGroupDto>('POST', '/menu/option-groups', {
    name: 'Topping',
    selectType: 'multi',
    maxSelect: 2,
    options: [
      { name: 'Trân châu', priceDelta: 5000 },
      { name: 'Kem cheese', priceDelta: 10000 },
      { name: 'Thạch', priceDelta: 5000 },
    ],
  });
  const cat = await c.ok<{ id: string }>('POST', '/menu/categories', { name: 'Đồ uống' });
  const milkTea = await c.ok<MenuItemDto>('POST', '/menu/items', {
    categoryId: cat.id,
    name: 'Trà sữa',
    price: 35000,
    station: 'quay_tra',
    variants: [
      { name: 'M', price: 35000 },
      { name: 'L', price: 42000 },
    ],
    optionGroupIds: [sugar.id, ice.id, topping.id],
  });
  const coffee = await c.ok<MenuItemDto>('POST', '/menu/items', { categoryId: cat.id, name: 'Cafe sữa', price: 25000, station: 'quay_nuoc', optionGroupIds: [sugar.id] });
  const water = await c.ok<MenuItemDto>('POST', '/menu/items', { categoryId: cat.id, name: 'Nước suối', price: 10000, noCook: true });
  const opt = (g: OptionGroupDto, name: string) => g.options.find((o) => o.name === name)!.id;
  const size = (m: MenuItemDto, name: string) => m.variants.find((v) => v.name === name)!.id;
  return { app, c, t1, t2, t3, sugar, ice, topping, milkTea, coffee, water, opt, size };
}

/** Món trà sữa: size, vị, cốt, nhân. */
export function tea(f: Shop, o: { size?: string; sugar?: string; ice?: string; toppings?: string[]; qty?: number; note?: string } = {}) {
  return {
    itemId: f.milkTea.id,
    variantId: f.size(f.milkTea, o.size ?? 'M'),
    optionIds: [f.opt(f.sugar, o.sugar ?? '50%'), f.opt(f.ice, o.ice ?? 'Ít đá'), ...(o.toppings ?? []).map((t) => f.opt(f.topping, t))],
    qty: o.qty ?? 1,
    note: o.note ?? '',
  };
}
export const coffee = (f: Shop, qty = 1, sugar = '50%') => ({ itemId: f.coffee.id, optionIds: [f.opt(f.sugar, sugar)], qty });

/** Đơn tại bàn (mở phiên trên bàn nếu chưa có), gửi chuẩn bị ngay. */
export function tableOrder(f: Shop, tableId: string, items: unknown[], extra: Record<string, unknown> = {}) {
  return f.c.ok<OrderDto>('POST', '/orders', { clientKey: key(), serviceMode: 'tai_ban', tableId, items, ...extra });
}
/** Đơn tại quầy / mang về, giữ lại chờ thu trước. */
export function counterOrder(f: Shop, mode: string, items: unknown[], extra: Record<string, unknown> = {}) {
  return f.c.ok<OrderDto>('POST', '/orders', { clientKey: key(), serviceMode: mode, hold: true, items, ...extra });
}
export function payAll(f: Shop, orderIds: string[], payments: unknown[] = [], extra: Record<string, unknown> = {}) {
  return f.c.req('POST', '/invoices', { clientKey: key(), orderIds, payments, ...extra });
}

export async function loginAs(f: Shop, username: string, role: string): Promise<Client> {
  // Mật khẩu chỉ dùng trong test (cơ sở dữ liệu tạm trong bộ nhớ)
  const password = `${username}-${Math.random().toString(36).slice(2)}`;
  await f.c.ok('POST', '/users', { username, fullName: username, role, password });
  const cl = new Client(f.app);
  await cl.login(username, password);
  return cl;
}
