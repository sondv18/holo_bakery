// SPDX-License-Identifier: GPL-3.0-or-later
// Mốc 1 MVP: danh mục cafe — size (product_variants) + nhóm tùy chọn dùng chung.
import { describe, expect, it } from 'vitest';
import type { CategoryDto, MenuItemDto, OptionGroupDto } from '@bakery/shared';
import { makeApp, setupOwner } from './helpers.ts';

describe('Danh mục cafe (mốc 1)', () => {
  it('size + nhóm tùy chọn dùng chung gắn vào món', async () => {
    const { app } = await makeApp();
    const c = await setupOwner(app);

    const cat = await c.ok<CategoryDto>('POST', '/menu/categories', { name: 'Cafe', sort: 0, active: true });
    const group = await c.ok<OptionGroupDto>('POST', '/menu/option-groups', {
      name: 'Đường',
      selectType: 'single',
      required: true,
      options: [{ name: '0%' }, { name: '50%' }, { name: '100%' }],
    });
    expect(group.options).toHaveLength(3);
    expect(group.required).toBe(true);

    const item = await c.ok<MenuItemDto>('POST', '/menu/items', {
      categoryId: cat.id,
      name: 'Cafe sữa',
      price: 30000,
      station: 'quay_nuoc',
      variants: [{ name: 'M', price: 30000 }, { name: 'L', price: 35000 }],
      optionGroupIds: [group.id],
    });
    expect(item.variants).toHaveLength(2);
    expect(item.variants.map((v) => v.name)).toEqual(['M', 'L']);
    expect(item.optionGroups).toHaveLength(1);
    expect(item.optionGroups[0]!.options.map((o) => o.name)).toEqual(['0%', '50%', '100%']);

    // Danh sách món trả đủ size + nhóm tùy chọn
    const items = await c.ok<MenuItemDto[]>('GET', '/menu/items');
    const found = items.find((x) => x.id === item.id)!;
    expect(found.variants).toHaveLength(2);
    expect(found.optionGroups).toHaveLength(1);

    // Xóa nhóm tùy chọn thì tự gỡ khỏi món
    await c.ok('DELETE', `/menu/option-groups/${group.id}`);
    const after = (await c.ok<MenuItemDto[]>('GET', '/menu/items')).find((x) => x.id === item.id)!;
    expect(after.optionGroups).toHaveLength(0);
    expect(after.variants).toHaveLength(2);
  });
});
