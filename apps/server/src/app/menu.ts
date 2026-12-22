// SPDX-License-Identifier: GPL-3.0-or-later
// Danh mục: nhóm, sản phẩm (bánh / đồ uống), size (biến thể), nhóm tùy chọn dùng chung (vị, nhân, cốt, đường, đá…)
// và thông tin riêng của tiệm bánh (bán sẵn theo lô, nhận đặt trước, trang trí, dị ứng).
import type { z } from 'zod';
import type { AvailabilityInput, CategoryDto, CategoryInput, MenuItemDto, MenuItemInput, OptionAvailabilityInput, OptionDto, OptionGroupDto, OptionGroupInput, ProductVariantDto } from '@bakery/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';

const categoryDto = (r: Row): CategoryDto => ({ id: r.id, name: r.name, sort: r.sort, active: !!r.active });
const variantDto = (r: Row): ProductVariantDto => ({ id: r.id, name: r.name, price: r.price, sort: r.sort });
const optDto = (r: Row): OptionDto => ({ id: r.id, name: r.name, priceDelta: r.price_delta, sort: r.sort, available: !!r.available });

/** Số bánh bán sẵn còn bán được: tổng lô chưa hết hạn (tham số: thời điểm hiện tại). */
const STOCK_LEFT = '(SELECT COALESCE(SUM(l.qty_left), 0) FROM stock_lots l WHERE l.item_id = m.id AND l.expires_at > ?)';

function itemDto(r: Row, variants: ProductVariantDto[], optionGroups: OptionGroupDto[]): MenuItemDto {
  return {
    id: r.id,
    categoryId: r.category_id,
    name: r.name,
    unit: r.unit,
    price: r.price,
    station: r.station,
    noCook: !!r.no_cook,
    available: !!r.available,
    prepMinutes: r.prep_minutes,
    imageUrl: r.image_url,
    note: r.note,
    sort: r.sort,
    active: !!r.active,
    variants,
    optionGroups,
    lotTracked: !!r.lot_tracked,
    shelfHours: r.shelf_hours,
    orderable: !!r.orderable,
    leadHours: r.lead_hours,
    decor: !!r.decor,
    allergens: r.allergens,
    stockLeft: r.lot_tracked ? (r.stock_left ?? 0) : null,
  };
}

// ---------- nhóm tùy chọn dùng chung ----------
function optionsByGroup(ctx: AppContext): Map<string, OptionDto[]> {
  const m = new Map<string, OptionDto[]>();
  for (const o of ctx.db.all<Row>('SELECT * FROM options ORDER BY group_id, sort')) {
    const a = m.get(o.group_id) ?? [];
    a.push(optDto(o));
    m.set(o.group_id, a);
  }
  return m;
}

function groupDto(g: Row, opts: OptionDto[]): OptionGroupDto {
  return {
    id: g.id,
    name: g.name,
    selectType: g.select_type,
    required: !!g.required,
    minSelect: g.min_select,
    maxSelect: g.max_select,
    sort: g.sort,
    active: !!g.active,
    options: opts,
  };
}

export function listOptionGroups(ctx: AppContext): OptionGroupDto[] {
  const byGroup = optionsByGroup(ctx);
  return ctx.db.all<Row>('SELECT * FROM option_groups ORDER BY active DESC, sort, name COLLATE NOCASE').map((g) => groupDto(g, byGroup.get(g.id) ?? []));
}

export function saveOptionGroup(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof OptionGroupInput>): OptionGroupDto {
  requirePerm(actor, 'menu.manage');
  const now = ctx.now();
  const gid = id ?? uuidv7();
  ctx.db.tx(() => {
    if (id) {
      const r = ctx.db.run('UPDATE option_groups SET name=?, select_type=?, required=?, min_select=?, max_select=?, sort=?, active=?, updated_at=? WHERE id=?', i.name, i.selectType, i.required, i.minSelect, i.maxSelect, i.sort, i.active, now, id);
      if (!r.changes) throw notFound('Nhóm tùy chọn');
    } else {
      ctx.db.run('INSERT INTO option_groups(id, name, select_type, required, min_select, max_select, sort, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', gid, i.name, i.selectType, i.required, i.minSelect, i.maxSelect, i.sort, i.active, now, now);
    }
    // Giữ id lựa chọn cũ (sửa tại chỗ), thêm lựa chọn mới, xóa lựa chọn bị bỏ. Đơn đã gọi giữ bản chốt.
    const keep = new Set<string>();
    i.options.forEach((o, idx) => {
      const exists = o.id && ctx.db.get('SELECT 1 FROM options WHERE id = ? AND group_id = ?', o.id, gid);
      if (exists) {
        ctx.db.run('UPDATE options SET name = ?, price_delta = ?, sort = ?, available = ? WHERE id = ?', o.name, o.priceDelta, o.sort || idx, o.available, o.id!);
        keep.add(o.id!);
      } else {
        const oid = uuidv7();
        ctx.db.run('INSERT INTO options(id, group_id, name, price_delta, sort, available) VALUES (?,?,?,?,?,?)', oid, gid, o.name, o.priceDelta, o.sort || idx, o.available);
        keep.add(oid);
      }
    });
    for (const r of ctx.db.all<Row>('SELECT id FROM options WHERE group_id = ?', gid)) if (!keep.has(r.id)) ctx.db.run('DELETE FROM options WHERE id = ?', r.id);
    ctx.audit(actor, id ? 'optiongroup.update' : 'optiongroup.create', 'option_group', gid, { name: i.name });
  });
  ctx.notify('menu');
  const g = ctx.db.get<Row>('SELECT * FROM option_groups WHERE id = ?', gid)!;
  return groupDto(g, ctx.db.all<Row>('SELECT * FROM options WHERE group_id = ? ORDER BY sort', gid).map(optDto));
}

export function deleteOptionGroup(ctx: AppContext, actor: Actor, id: string): { ok: true } {
  requirePerm(actor, 'menu.manage');
  ctx.db.tx(() => {
    if (!ctx.db.get('SELECT 1 FROM option_groups WHERE id = ?', id)) throw notFound('Nhóm tùy chọn');
    ctx.db.run('DELETE FROM options WHERE group_id = ?', id);
    ctx.db.run('DELETE FROM product_option_groups WHERE group_id = ?', id);
    ctx.db.run('DELETE FROM option_groups WHERE id = ?', id);
    ctx.audit(actor, 'optiongroup.delete', 'option_group', id, {});
  });
  ctx.notify('menu');
  return { ok: true };
}

// ---------- nhóm món & món ----------
export function listCategories(ctx: AppContext): CategoryDto[] {
  return ctx.db.all<Row>('SELECT * FROM menu_categories ORDER BY active DESC, sort, name COLLATE NOCASE').map(categoryDto);
}

export function listItems(ctx: AppContext): MenuItemDto[] {
  const items = ctx.db.all<Row>(`SELECT m.*, ${STOCK_LEFT} AS stock_left FROM menu_items m ORDER BY active DESC, sort, name COLLATE NOCASE`, ctx.now());
  const variants = new Map<string, ProductVariantDto[]>();
  for (const v of ctx.db.all<Row>('SELECT * FROM product_variants ORDER BY item_id, sort')) {
    const a = variants.get(v.item_id) ?? [];
    a.push(variantDto(v));
    variants.set(v.item_id, a);
  }
  const byGroup = optionsByGroup(ctx);
  const groupById = new Map<string, OptionGroupDto>();
  for (const g of ctx.db.all<Row>('SELECT * FROM option_groups')) groupById.set(g.id, groupDto(g, byGroup.get(g.id) ?? []));
  const groupsByItem = new Map<string, OptionGroupDto[]>();
  for (const pog of ctx.db.all<Row>('SELECT * FROM product_option_groups ORDER BY item_id, sort')) {
    const g = groupById.get(pog.group_id);
    if (!g) continue;
    const a = groupsByItem.get(pog.item_id) ?? [];
    a.push(g);
    groupsByItem.set(pog.item_id, a);
  }
  return items.map((r) => itemDto(r, variants.get(r.id) ?? [], groupsByItem.get(r.id) ?? []));
}

function itemById(ctx: AppContext, id: string): MenuItemDto {
  const r = ctx.db.get<Row>(`SELECT m.*, ${STOCK_LEFT} AS stock_left FROM menu_items m WHERE id = ?`, ctx.now(), id)!;
  const variants = ctx.db.all<Row>('SELECT * FROM product_variants WHERE item_id = ? ORDER BY sort', id).map(variantDto);
  const byGroup = optionsByGroup(ctx);
  const groups = ctx.db
    .all<Row>('SELECT g.* FROM product_option_groups pog JOIN option_groups g ON g.id = pog.group_id WHERE pog.item_id = ? ORDER BY pog.sort', id)
    .map((g) => groupDto(g, byGroup.get(g.id) ?? []));
  return itemDto(r, variants, groups);
}

export function saveCategory(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof CategoryInput>): CategoryDto {
  requirePerm(actor, 'menu.manage');
  const now = ctx.now();
  const cid = id ?? uuidv7();
  ctx.db.tx(() => {
    if (id) {
      const r = ctx.db.run('UPDATE menu_categories SET name=?, sort=?, active=?, updated_at=? WHERE id=?', i.name, i.sort, i.active, now, id);
      if (!r.changes) throw notFound('Nhóm món');
    } else {
      ctx.db.run('INSERT INTO menu_categories(id, name, sort, active, created_at, updated_at) VALUES (?,?,?,?,?,?)', cid, i.name, i.sort, i.active, now, now);
    }
    ctx.audit(actor, id ? 'category.update' : 'category.create', 'category', cid, i);
  });
  ctx.notify('menu');
  return categoryDto(ctx.db.get<Row>('SELECT * FROM menu_categories WHERE id = ?', cid)!);
}

export function saveItem(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof MenuItemInput>): MenuItemDto {
  requirePerm(actor, 'menu.manage');
  if (!ctx.db.get('SELECT 1 FROM menu_categories WHERE id = ?', i.categoryId)) throw badRequest('Nhóm món không tồn tại');
  for (const gid of i.optionGroupIds) if (!ctx.db.get('SELECT 1 FROM option_groups WHERE id = ?', gid)) throw badRequest('Nhóm tùy chọn không tồn tại');
  const now = ctx.now();
  const iid = id ?? uuidv7();
  ctx.db.tx(() => {
    if (id) {
      const r = ctx.db.run(
        'UPDATE menu_items SET category_id=?, name=?, unit=?, price=?, station=?, no_cook=?, available=?, prep_minutes=?, image_url=?, note=?, sort=?, active=?, lot_tracked=?, shelf_hours=?, orderable=?, lead_hours=?, decor=?, allergens=?, updated_at=? WHERE id=?',
        i.categoryId,
        i.name,
        i.unit,
        i.price,
        i.station,
        i.noCook,
        i.available,
        i.prepMinutes,
        i.imageUrl,
        i.note,
        i.sort,
        i.active,
        i.lotTracked,
        i.shelfHours,
        i.orderable,
        i.leadHours,
        i.decor,
        i.allergens,
        now,
        id,
      );
      if (!r.changes) throw notFound('Món');
    } else {
      ctx.db.run(
        'INSERT INTO menu_items(id, category_id, name, unit, price, station, no_cook, available, prep_minutes, image_url, note, sort, active, lot_tracked, shelf_hours, orderable, lead_hours, decor, allergens, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        iid,
        i.categoryId,
        i.name,
        i.unit,
        i.price,
        i.station,
        i.noCook,
        i.available,
        i.prepMinutes,
        i.imageUrl,
        i.note,
        i.sort,
        i.active,
        i.lotTracked,
        i.shelfHours,
        i.orderable,
        i.leadHours,
        i.decor,
        i.allergens,
        now,
        now,
      );
    }
    // Size: giữ id cũ khi sửa (đổi giá không ảnh hưởng món đã gọi — BR-18), thêm mới, xóa size bị bỏ.
    const keep = new Set<string>();
    i.variants.forEach((v, idx) => {
      const exists = v.id && ctx.db.get('SELECT 1 FROM product_variants WHERE id = ? AND item_id = ?', v.id, iid);
      if (exists) {
        ctx.db.run('UPDATE product_variants SET name = ?, price = ?, sort = ? WHERE id = ?', v.name, v.price, v.sort || idx, v.id!);
        keep.add(v.id!);
      } else {
        const vid = uuidv7();
        ctx.db.run('INSERT INTO product_variants(id, item_id, name, price, sort) VALUES (?,?,?,?,?)', vid, iid, v.name, v.price, v.sort || idx);
        keep.add(vid);
      }
    });
    for (const r of ctx.db.all<Row>('SELECT id FROM product_variants WHERE item_id = ?', iid)) if (!keep.has(r.id)) ctx.db.run('DELETE FROM product_variants WHERE id = ?', r.id);
    ctx.db.run('DELETE FROM product_option_groups WHERE item_id = ?', iid);
    i.optionGroupIds.forEach((gid, idx) => ctx.db.run('INSERT INTO product_option_groups(item_id, group_id, sort) VALUES (?,?,?)', iid, gid, idx));
    ctx.audit(actor, id ? 'item.update' : 'item.create', 'item', iid, { name: i.name });
  });
  ctx.notify('menu');
  return itemById(ctx, iid);
}

/** Đánh dấu còn / hết món nhanh (quyền menu.manage). */
export function setAvailability(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof AvailabilityInput>): MenuItemDto {
  requirePerm(actor, 'menu.manage');
  if (!ctx.db.get<Row>('SELECT * FROM menu_items WHERE id = ?', id)) throw notFound('Món');
  ctx.db.tx(() => {
    ctx.db.run('UPDATE menu_items SET available = ?, updated_at = ? WHERE id = ?', i.available, ctx.now(), id);
    ctx.audit(actor, 'item.availability', 'item', id, i);
  });
  ctx.notify('menu');
  return itemById(ctx, id);
}

/** Hết / còn một lựa chọn (lựa chọn thêm): chỉ khóa lựa chọn đó, món khác vẫn bán (BR-07). */
export function setOptionAvailability(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof OptionAvailabilityInput>): OptionGroupDto[] {
  requirePerm(actor, 'menu.manage');
  if (!ctx.db.get('SELECT 1 FROM options WHERE id = ?', id)) throw notFound('Tùy chọn');
  ctx.db.tx(() => {
    ctx.db.run('UPDATE options SET available = ? WHERE id = ?', i.available, id);
    ctx.audit(actor, 'option.availability', 'option', id, i);
  });
  ctx.notify('menu');
  return listOptionGroups(ctx);
}
