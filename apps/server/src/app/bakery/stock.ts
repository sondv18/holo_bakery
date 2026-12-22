// SPDX-License-Identifier: GPL-3.0-or-later
// Nguyên liệu và định mức (docs/02-dac-ta.md B3): sổ kho có dấu, giá vốn bình quân gia quyền (BR-B12),
// hao hụt / kiểm kê bắt buộc lý do (BR-B13), định mức theo sản phẩm và size (BR-B10), xuất nguyên liệu theo
// định mức × số lượng khi lệnh bắt đầu nướng, thiếu tồn thì chặn trừ khi có quyền và lý do (BR-B11).
import type { z } from 'zod';
import type { IngredientAdjustInput, IngredientDto, IngredientInInput, IngredientInput, IngredientMoveDto, IngredientMoveKind, RecipeDto, RecipeInput } from '@bakery/shared';
import { roleCan } from '@bakery/shared';
import type { Actor, AppContext } from '../../core/context.ts';
import type { Param, Row } from '../../db/database.ts';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors.ts';
import { uuidv7 } from '../../core/ids.ts';
import { requirePerm } from '../perm.ts';
import { userName } from '../common.ts';

/** Giá trị của qtyMilli (phần nghìn đơn vị) theo đơn giá / 1 đơn vị, làm tròn đồng. */
export const valueOf = (qtyMilli: number, unitCost: number) => Math.round((qtyMilli * unitCost) / 1000);

function ingDto(r: Row): IngredientDto {
  return {
    id: r.id,
    code: r.code,
    name: r.name,
    unit: r.unit,
    stockMilli: r.stock_milli,
    avgCost: r.avg_cost,
    value: valueOf(Math.max(0, r.stock_milli), r.avg_cost),
    minMilli: r.min_milli,
    low: r.min_milli > 0 && r.stock_milli < r.min_milli,
    active: !!r.active,
  };
}

function requireIng(ctx: AppContext, id: string): Row {
  const r = ctx.db.get<Row>('SELECT * FROM ingredients WHERE id = ?', id);
  if (!r) throw notFound('Nguyên liệu');
  return r;
}

export function listIngredients(ctx: AppContext, actor: Actor): IngredientDto[] {
  requirePerm(actor, 'production.view');
  return ctx.db.all<Row>('SELECT * FROM ingredients ORDER BY active DESC, name COLLATE NOCASE').map(ingDto);
}

export function saveIngredient(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof IngredientInput>): IngredientDto {
  requirePerm(actor, 'stock.manage');
  const now = ctx.now();
  const iid = id ?? uuidv7();
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM ingredients WHERE name = ? COLLATE NOCASE AND id <> ?', i.name, iid)) throw conflict('DUPLICATE', 'Đã có nguyên liệu cùng tên');
    if (id) {
      requireIng(ctx, id);
      ctx.db.run('UPDATE ingredients SET code = ?, name = ?, unit = ?, min_milli = ?, active = ?, updated_at = ? WHERE id = ?', i.code, i.name, i.unit, i.minMilli, i.active, now, id);
    } else {
      ctx.db.run('INSERT INTO ingredients(id, code, name, unit, min_milli, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', iid, i.code, i.name, i.unit, i.minMilli, i.active, now, now);
    }
    ctx.audit(actor, id ? 'ingredient.update' : 'ingredient.create', 'ingredient', iid, { name: i.name });
  });
  ctx.notify('menu');
  return ingDto(requireIng(ctx, iid));
}

function insertMove(
  ctx: AppContext,
  actor: Actor | null,
  m: { ingredientId: string; kind: IngredientMoveKind; qtyMilli: number; unitCost: number; amount: number; batchId?: string | null; supplier?: string; reason?: string; clientKey?: string | null },
): void {
  ctx.db.run(
    'INSERT INTO ingredient_moves(id, ingredient_id, kind, qty_milli, unit_cost, amount, batch_id, supplier, reason, client_key, user_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    uuidv7(),
    m.ingredientId,
    m.kind,
    m.qtyMilli,
    m.unitCost,
    m.amount,
    m.batchId ?? null,
    m.supplier ?? '',
    m.reason ?? '',
    m.clientKey ?? null,
    actor?.userId ?? null,
    ctx.now(),
  );
}

/** Nhập kho: cộng tồn, tính lại giá vốn bình quân gia quyền (BR-B12). */
export function stockIn(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof IngredientInInput>): IngredientDto {
  requirePerm(actor, 'stock.manage');
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM ingredient_moves WHERE client_key = ?', i.clientKey)) return;
    const r = requireIng(ctx, id);
    const base = Math.max(0, r.stock_milli);
    const avg = base + i.qtyMilli > 0 ? Math.round((base * r.avg_cost + i.qtyMilli * i.unitCost) / (base + i.qtyMilli)) : i.unitCost;
    ctx.db.run('UPDATE ingredients SET stock_milli = stock_milli + ?, avg_cost = ?, updated_at = ? WHERE id = ?', i.qtyMilli, avg, ctx.now(), id);
    insertMove(ctx, actor, { ingredientId: id, kind: 'in', qtyMilli: i.qtyMilli, unitCost: i.unitCost, amount: valueOf(i.qtyMilli, i.unitCost), supplier: i.supplier, reason: i.note, clientKey: i.clientKey });
    ctx.audit(actor, 'ingredient.in', 'ingredient', id, { qty: i.qtyMilli, unitCost: i.unitCost, supplier: i.supplier });
  });
  ctx.notify('menu');
  return ingDto(requireIng(ctx, id));
}

/** Hao hụt (trừ đi) hoặc kiểm kê (đặt lại theo số đếm) — bắt buộc lý do (BR-B13). */
export function adjustStock(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof IngredientAdjustInput>): IngredientDto {
  requirePerm(actor, 'stock.manage');
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM ingredient_moves WHERE client_key = ?', i.clientKey)) return;
    const r = requireIng(ctx, id);
    const delta = i.kind === 'waste' ? -i.qtyMilli : i.qtyMilli - r.stock_milli;
    if (i.kind === 'waste' && i.qtyMilli <= 0) throw badRequest('Số lượng phải lớn hơn 0');
    if (delta === 0) return;
    ctx.db.run('UPDATE ingredients SET stock_milli = stock_milli + ?, updated_at = ? WHERE id = ?', delta, ctx.now(), id);
    insertMove(ctx, actor, { ingredientId: id, kind: i.kind, qtyMilli: delta, unitCost: r.avg_cost, amount: valueOf(delta, r.avg_cost), reason: i.reason, clientKey: i.clientKey });
    ctx.audit(actor, `ingredient.${i.kind}`, 'ingredient', id, { before: r.stock_milli, delta, reason: i.reason });
  });
  ctx.notify('menu');
  return ingDto(requireIng(ctx, id));
}

export function listMoves(ctx: AppContext, actor: Actor, q: { ingredientId?: string; from?: number; to?: number; limit?: number }): IngredientMoveDto[] {
  requirePerm(actor, 'production.view');
  const where: string[] = [];
  const args: Param[] = [];
  if (q.ingredientId) {
    where.push('m.ingredient_id = ?');
    args.push(q.ingredientId);
  }
  if (q.from !== undefined) {
    where.push('m.created_at >= ?');
    args.push(q.from);
  }
  if (q.to !== undefined) {
    where.push('m.created_at < ?');
    args.push(q.to);
  }
  const rows = ctx.db.all<Row>(
    `SELECT m.*, i.name AS ing_name, i.unit, b.code AS batch_code FROM ingredient_moves m JOIN ingredients i ON i.id = m.ingredient_id
     LEFT JOIN production_batches b ON b.id = m.batch_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.created_at DESC LIMIT ?`,
    ...args,
    q.limit ?? 300,
  );
  return rows.map((r) => ({
    id: r.id,
    ingredientId: r.ingredient_id,
    ingredientName: r.ing_name,
    unit: r.unit,
    kind: r.kind,
    qtyMilli: r.qty_milli,
    unitCost: r.unit_cost,
    amount: r.amount,
    refCode: r.batch_code ?? r.supplier ?? '',
    reason: r.reason,
    user: userName(ctx, r.user_id),
    createdAt: r.created_at,
  }));
}

// ---------- định mức

/** Dòng định mức áp dụng cho sản phẩm + size: định mức riêng của size, không có thì định mức chung (BR-B10). */
export function recipeLines(ctx: AppContext, itemId: string, variantId: string | null): Row[] {
  if (variantId) {
    const own = ctx.db.all<Row>('SELECT r.*, i.name, i.unit, i.avg_cost, i.stock_milli FROM recipe_lines r JOIN ingredients i ON i.id = r.ingredient_id WHERE r.item_id = ? AND r.variant_id = ? ORDER BY i.name', itemId, variantId);
    if (own.length) return own;
  }
  return ctx.db.all<Row>("SELECT r.*, i.name, i.unit, i.avg_cost, i.stock_milli FROM recipe_lines r JOIN ingredients i ON i.id = r.ingredient_id WHERE r.item_id = ? AND r.variant_id = '' ORDER BY i.name", itemId);
}

function recipeDto(ctx: AppContext, itemId: string, variantId: string | null, exact: boolean): RecipeDto {
  const m = ctx.db.get<Row>('SELECT name FROM menu_items WHERE id = ?', itemId);
  if (!m) throw notFound('Sản phẩm');
  const v = variantId ? ctx.db.get<Row>('SELECT name FROM product_variants WHERE id = ?', variantId) : null;
  const rows = exact
    ? ctx.db.all<Row>('SELECT r.*, i.name, i.unit, i.avg_cost FROM recipe_lines r JOIN ingredients i ON i.id = r.ingredient_id WHERE r.item_id = ? AND r.variant_id = ? ORDER BY i.name', itemId, variantId ?? '')
    : recipeLines(ctx, itemId, variantId);
  const lines = rows.map((r) => ({ ingredientId: r.ingredient_id, name: r.name, unit: r.unit, qtyMilli: r.qty_milli, cost: valueOf(r.qty_milli, r.avg_cost) }));
  return { itemId, variantId, itemName: m.name, variantName: v?.name ?? '', lines, unitCost: lines.reduce((n, l) => n + l.cost, 0) };
}

/** Mọi định mức đã khai: mỗi sản phẩm (định mức chung) và mỗi size có định mức riêng. */
export function listRecipes(ctx: AppContext, actor: Actor): RecipeDto[] {
  requirePerm(actor, 'production.view');
  const keys = ctx.db.all<Row>("SELECT DISTINCT item_id, variant_id FROM recipe_lines");
  return keys.map((k) => recipeDto(ctx, k.item_id, k.variant_id || null, true)).sort((a, b) => (a.itemName + a.variantName).localeCompare(b.itemName + b.variantName, 'vi'));
}

export function getRecipe(ctx: AppContext, actor: Actor, itemId: string, variantId: string | null): RecipeDto {
  requirePerm(actor, 'production.view');
  return recipeDto(ctx, itemId, variantId, true);
}

export function saveRecipe(ctx: AppContext, actor: Actor, i: z.infer<typeof RecipeInput>): RecipeDto {
  requirePerm(actor, 'menu.manage');
  ctx.db.tx(() => {
    if (!ctx.db.get('SELECT 1 FROM menu_items WHERE id = ?', i.itemId)) throw notFound('Sản phẩm');
    if (i.variantId && !ctx.db.get('SELECT 1 FROM product_variants WHERE id = ? AND item_id = ?', i.variantId, i.itemId)) throw badRequest('Size không hợp lệ');
    const ids = i.lines.map((l) => l.ingredientId);
    if (new Set(ids).size !== ids.length) throw badRequest('Một nguyên liệu chỉ ghi một lần trong định mức');
    for (const id of ids) requireIng(ctx, id);
    const before = ctx.db.all<Row>('SELECT ingredient_id, qty_milli FROM recipe_lines WHERE item_id = ? AND variant_id = ?', i.itemId, i.variantId ?? '');
    ctx.db.run('DELETE FROM recipe_lines WHERE item_id = ? AND variant_id = ?', i.itemId, i.variantId ?? '');
    for (const l of i.lines) ctx.db.run('INSERT INTO recipe_lines(item_id, variant_id, ingredient_id, qty_milli) VALUES (?,?,?,?)', i.itemId, i.variantId ?? '', l.ingredientId, l.qtyMilli);
    ctx.audit(actor, 'recipe.save', 'item', i.itemId, { variant: i.variantId, before, after: i.lines });
  });
  return recipeDto(ctx, i.itemId, i.variantId, true);
}

/**
 * Xuất nguyên liệu cho một lệnh theo định mức × số lượng (BR-B11). Thiếu tồn → chặn, trừ khi có quyền
 * stock.override và lý do (tồn âm, ghi nhật ký). Trả về tổng giá vốn đã xuất. Gọi trong transaction.
 */
export function issueForBatchTx(ctx: AppContext, actor: Actor, b: Row, qty: number, o: { override: boolean; reason: string; note: string }): number {
  const lines = recipeLines(ctx, b.item_id, b.variant_id ?? null);
  if (!lines.length) return 0;
  const short = lines.filter((l) => l.stock_milli < l.qty_milli * qty);
  if (short.length) {
    if (!o.override) throw conflict('SHORTAGE', `Thiếu nguyên liệu: ${short.map((l) => l.name).join(', ')}`, short.map((l) => ({ ingredientId: l.ingredient_id, name: l.name, needMilli: l.qty_milli * qty, stockMilli: l.stock_milli })));
    if (!roleCan(actor.role, 'stock.override')) throw forbidden('Cần quyền xuất khi thiếu nguyên liệu');
    if (!o.reason.trim()) throw badRequest('Nhập lý do xuất khi thiếu nguyên liệu');
  }
  let total = 0;
  for (const l of lines) {
    const need = l.qty_milli * qty;
    const amount = valueOf(need, l.avg_cost);
    total += amount;
    ctx.db.run('UPDATE ingredients SET stock_milli = stock_milli - ?, updated_at = ? WHERE id = ?', need, ctx.now(), l.ingredient_id);
    insertMove(ctx, actor, { ingredientId: l.ingredient_id, kind: 'issue', qtyMilli: -need, unitCost: l.avg_cost, amount: -amount, batchId: b.id, reason: short.length ? `${o.note} · ${o.reason}` : o.note });
  }
  if (short.length) ctx.audit(actor, 'stock.override', 'batch', b.id, { reason: o.reason, short: short.map((l) => l.name) });
  return total;
}
