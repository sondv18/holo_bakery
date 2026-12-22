// SPDX-License-Identifier: GPL-3.0-or-later
// Dữ kiện cho checklist người mới, đọc từ API có sẵn của HOLO Bakery (chỉ GET, không sửa server).
// Mỗi dữ kiện đọc riêng: lỗi/thiếu quyền => undefined (coi như chưa biết, việc đó chưa đánh dấu).
import { apiGet } from './adapter.ts';
import type { Facts, Viewer } from './types.ts';

async function safe<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

export async function loadFacts(v: Viewer): Promise<Facts> {
  const has = (p: string) => v.permissions.includes(p);
  const [shop, items, recipes, shifts, paid] = await Promise.all([
    safe(() => apiGet<{ phone?: string | null; address?: string | null }>('/shop')),
    has('menu.manage') ? safe(() => apiGet<unknown[]>('/menu/items')) : undefined,
    has('production.view') ? safe(() => apiGet<unknown[]>('/recipes')) : undefined,
    has('shift.manage') ? safe(() => apiGet<unknown[]>('/shifts')) : undefined,
    has('order.create') ? safe(() => apiGet<unknown[]>('/orders?from=2000-01-01&to=2099-12-31&pay=paid&limit=1')) : undefined,
  ]);
  return {
    shopInfo: shop ? !!(shop.phone?.trim() || shop.address?.trim()) : undefined,
    hasMenuItem: Array.isArray(items) ? items.length > 0 : undefined,
    hasRecipe: Array.isArray(recipes) ? recipes.length > 0 : undefined,
    hasShift: Array.isArray(shifts) ? shifts.length > 0 : undefined,
    hasPaidOrder: Array.isArray(paid) ? paid.length > 0 : undefined,
  };
}
