// SPDX-License-Identifier: GPL-3.0-or-later
// Lõi 1 — quản lý bàn: khu vực, bàn, sơ đồ bàn và vòng đời phiên phục vụ
// (mở bàn, chuyển bàn, ghép bàn, khóa bàn, khách rời bàn, dọn bàn). Trạng thái bàn suy ra (BR-04).
import type { z } from 'zod';
import type { AreaDto, AreaInput, MapAreaDto, SessionDto, TableDto, TableInput, TableLockInput, TableMapDto, TableStatus } from '@bakery/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';
import { openSessionIdForTable, orderMoney, pendingQty } from './common.ts';
import { assertTableFree, openSessionTx, requireOpenSession, sessionDto } from './sessions.ts';

const areaDto = (r: Row): AreaDto => ({ id: r.id, name: r.name, sort: r.sort, active: !!r.active });
const tableDto = (r: Row): TableDto => ({
  id: r.id,
  areaId: r.area_id,
  name: r.name,
  capacity: r.capacity,
  sort: r.sort,
  active: !!r.active,
  locked: !!r.locked,
  needsCleaning: !!r.needs_cleaning,
});

// ---------- khu vực
export function listAreas(ctx: AppContext): AreaDto[] {
  return ctx.db.all<Row>('SELECT * FROM areas ORDER BY active DESC, sort, name COLLATE NOCASE').map(areaDto);
}

export function saveArea(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof AreaInput>): AreaDto {
  requirePerm(actor, 'venue.manage');
  const now = ctx.now();
  const aid = id ?? uuidv7();
  ctx.db.tx(() => {
    if (id) {
      const r = ctx.db.run('UPDATE areas SET name=?, sort=?, active=?, updated_at=? WHERE id=?', i.name, i.sort, i.active, now, id);
      if (!r.changes) throw notFound('Khu vực');
    } else {
      ctx.db.run('INSERT INTO areas(id, name, sort, active, created_at, updated_at) VALUES (?,?,?,?,?,?)', aid, i.name, i.sort, i.active, now, now);
    }
    ctx.audit(actor, id ? 'area.update' : 'area.create', 'area', aid, i);
  });
  ctx.notify('tables');
  return areaDto(ctx.db.get<Row>('SELECT * FROM areas WHERE id = ?', aid)!);
}

// ---------- bàn
export function listTables(ctx: AppContext): TableDto[] {
  return ctx.db.all<Row>('SELECT * FROM dining_tables ORDER BY active DESC, sort, name COLLATE NOCASE').map(tableDto);
}

export function saveTable(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof TableInput>): TableDto {
  requirePerm(actor, 'venue.manage');
  if (!ctx.db.get('SELECT 1 FROM areas WHERE id = ?', i.areaId)) throw badRequest('Khu vực không tồn tại');
  const now = ctx.now();
  const tid = id ?? uuidv7();
  ctx.db.tx(() => {
    if (id) {
      const r = ctx.db.run('UPDATE dining_tables SET area_id=?, name=?, capacity=?, sort=?, active=?, updated_at=? WHERE id=?', i.areaId, i.name, i.capacity, i.sort, i.active, now, id);
      if (!r.changes) throw notFound('Bàn');
    } else {
      ctx.db.run(
        'INSERT INTO dining_tables(id, area_id, name, capacity, sort, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
        tid,
        i.areaId,
        i.name,
        i.capacity,
        i.sort,
        i.active,
        now,
        now,
      );
    }
    ctx.audit(actor, id ? 'table.update' : 'table.create', 'table', tid, i);
  });
  ctx.notify('tables');
  return tableDto(ctx.db.get<Row>('SELECT * FROM dining_tables WHERE id = ?', tid)!);
}

/** Tạm khóa / mở khóa bàn (sửa chữa, ngừng phục vụ). Không khóa bàn đang có khách. */
export function setLock(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof TableLockInput>): TableDto {
  requirePerm(actor, 'venue.manage');
  const t = ctx.db.get<Row>('SELECT * FROM dining_tables WHERE id = ?', id);
  if (!t) throw notFound('Bàn');
  if (i.locked && openSessionIdForTable(ctx, id)) throw conflict('TABLE_BUSY', 'Bàn đang có khách, không khóa được');
  ctx.db.tx(() => {
    ctx.db.run('UPDATE dining_tables SET locked=?, updated_at=? WHERE id=?', i.locked, ctx.now(), id);
    ctx.audit(actor, 'table.lock', 'table', id, i);
  });
  ctx.notify('tables');
  return tableDto(ctx.db.get<Row>('SELECT * FROM dining_tables WHERE id = ?', id)!);
}

interface SessAgg {
  status: string;
  guests: number;
  openedAt: number;
  total: number;
  unpaid: number;
  orders: number;
  pending: number;
}

/** Tổng hợp một phiên: tổng tiền, phần chưa trả, số đơn, số món chưa làm. */
function aggSession(ctx: AppContext, s: Row): SessAgg {
  const orders = ctx.db.all<Row>("SELECT id FROM orders WHERE session_id = ? AND status <> 'cancelled'", s.id);
  let total = 0;
  let unpaid = 0;
  let pending = 0;
  for (const o of orders) {
    const m = orderMoney(ctx, o.id);
    total += m.total;
    unpaid += Math.max(0, m.total - m.paid);
    for (const it of ctx.db.all<Row>('SELECT qty, void_qty, made_qty FROM order_items WHERE order_id = ? AND no_prep = 0', o.id)) pending += pendingQty(it);
  }
  return { status: s.status, guests: s.guests, openedAt: s.opened_at, total, unpaid, orders: orders.length, pending };
}

/**
 * Trạng thái bàn (mục 2): phiên mở + đã yêu cầu tính tiền → Chờ thanh toán; phiên mở, có đơn và mọi đơn đã
 * trả → Có khách (đã thanh toán); phiên mở khác → Đang phục vụ; không phiên + chờ dọn → Chờ dọn; khóa → Tạm khóa.
 */
function statusOf(t: Row, a: SessAgg | undefined): TableStatus {
  if (a) {
    if (a.status === 'paying') return 'bill';
    if (a.orders > 0 && a.unpaid === 0) return 'paid';
    return 'serving';
  }
  if (t.needs_cleaning) return 'cleaning';
  if (t.locked) return 'locked';
  return 'free';
}

export function tableMap(ctx: AppContext): TableMapDto {
  const areas = ctx.db.all<Row>('SELECT * FROM areas WHERE active = 1 ORDER BY sort, name COLLATE NOCASE');
  const tables = ctx.db.all<Row>('SELECT * FROM dining_tables WHERE active = 1 ORDER BY sort, name COLLATE NOCASE');
  const links = ctx.db.all<Row>("SELECT st.table_id, s.* FROM session_tables st JOIN dining_sessions s ON s.id = st.session_id WHERE s.status IN ('open','paying')");
  const agg = new Map<string, SessAgg>();
  const sessionByTable = new Map<string, string>();
  for (const l of links) {
    sessionByTable.set(l.table_id, l.id);
    if (!agg.has(l.id)) agg.set(l.id, aggSession(ctx, l));
  }
  const result: MapAreaDto[] = areas.map((a) => ({
    id: a.id,
    name: a.name,
    tables: tables
      .filter((t) => t.area_id === a.id)
      .map((t) => {
        const sid = sessionByTable.get(t.id) ?? null;
        const g = sid ? agg.get(sid) : undefined;
        return {
          id: t.id,
          name: t.name,
          capacity: t.capacity,
          status: statusOf(t, g),
          sessionId: sid,
          guests: g?.guests ?? 0,
          openedAt: g?.openedAt ?? null,
          total: g?.total ?? 0,
          unpaid: g?.unpaid ?? 0,
          orders: g?.orders ?? 0,
          pending: g?.pending ?? 0,
        };
      }),
  }));
  return { areas: result };
}

/** Mở bàn: tạo phiên ngồi bàn trên bàn trống (một bàn một phiên — BR-13). */
export function openSession(ctx: AppContext, actor: Actor, tableId: string, guests: number): SessionDto {
  requirePerm(actor, 'table.manage');
  let sid = '';
  ctx.db.tx(() => {
    sid = openSessionTx(ctx, actor, tableId, guests);
  });
  ctx.notify('tables', 'orders');
  return sessionDto(ctx, sid);
}

export function getSession(ctx: AppContext, actor: Actor, id: string): SessionDto {
  requirePerm(actor, 'table.view');
  return sessionDto(ctx, id);
}

/** Chuyển phiên sang bàn trống khác, giữ nguyên đơn & lịch sử. */
export function moveSession(ctx: AppContext, actor: Actor, sessionId: string, tableId: string): SessionDto {
  requirePerm(actor, 'table.manage');
  ctx.db.tx(() => {
    requireOpenSession(ctx, sessionId);
    assertTableFree(ctx, tableId);
    const old = ctx.db.all<Row>('SELECT table_id FROM session_tables WHERE session_id = ?', sessionId).map((r) => r.table_id as string);
    ctx.db.run('DELETE FROM session_tables WHERE session_id = ?', sessionId);
    ctx.db.run('INSERT INTO session_tables(session_id, table_id) VALUES (?,?)', sessionId, tableId);
    ctx.db.run('UPDATE dining_sessions SET updated_at = ? WHERE id = ?', ctx.now(), sessionId);
    ctx.audit(actor, 'session.move', 'session', sessionId, { from: old, tableId });
  });
  ctx.notify('tables', 'orders', 'prep');
  return sessionDto(ctx, sessionId);
}

/** Ghép thêm một bàn trống vào phiên (nhóm khách ngồi nhiều bàn). */
export function mergeTable(ctx: AppContext, actor: Actor, sessionId: string, tableId: string): SessionDto {
  requirePerm(actor, 'table.manage');
  ctx.db.tx(() => {
    requireOpenSession(ctx, sessionId);
    assertTableFree(ctx, tableId);
    ctx.db.run('INSERT OR IGNORE INTO session_tables(session_id, table_id) VALUES (?,?)', sessionId, tableId);
    ctx.db.run('UPDATE dining_sessions SET updated_at = ? WHERE id = ?', ctx.now(), sessionId);
    ctx.audit(actor, 'session.merge', 'session', sessionId, { tableId });
  });
  ctx.notify('tables', 'orders', 'prep');
  return sessionDto(ctx, sessionId);
}

/** Khách yêu cầu tính tiền (bàn chuyển Chờ thanh toán) / bỏ yêu cầu. */
export function requestBill(ctx: AppContext, actor: Actor, sessionId: string, requested: boolean): SessionDto {
  requirePerm(actor, 'table.manage');
  ctx.db.tx(() => {
    requireOpenSession(ctx, sessionId);
    ctx.db.run('UPDATE dining_sessions SET status = ?, updated_at = ? WHERE id = ?', requested ? 'paying' : 'open', ctx.now(), sessionId);
    ctx.audit(actor, 'session.bill', 'session', sessionId, { requested });
  });
  ctx.notify('tables');
  return sessionDto(ctx, sessionId);
}

/**
 * Khách rời bàn: đóng phiên, các bàn chuyển Chờ dọn. Phiên không tự đóng khi trả tiền (BR-04).
 * Còn đơn chưa trả → chặn, trừ khi quản lý xác nhận (force + lý do, cần quyền order.void).
 */
export function closeSession(ctx: AppContext, actor: Actor, sessionId: string, force: boolean, reason: string): SessionDto {
  requirePerm(actor, 'clean.confirm');
  ctx.db.tx(() => {
    requireOpenSession(ctx, sessionId);
    const unpaid = ctx.db.all<Row>("SELECT id, code FROM orders WHERE session_id = ? AND status NOT IN ('cancelled','draft') AND pay_status IN ('unpaid','partial')", sessionId);
    if (unpaid.length && !force) throw conflict('SESSION_UNPAID', `Còn ${unpaid.length} đơn chưa thanh toán`, { orders: unpaid.map((o) => o.code) });
    if (unpaid.length) {
      requirePerm(actor, 'order.void');
      if (!reason) throw badRequest('Nhập lý do cho khách rời bàn khi chưa thanh toán');
    }
    const now = ctx.now();
    // Đơn nháp chưa gửi: hủy luôn
    ctx.db.run("UPDATE orders SET status = 'cancelled', cancelled_by = ?, cancelled_at = ?, cancel_reason = 'Khách rời bàn' WHERE session_id = ? AND status = 'draft'", actor.userId, now, sessionId);
    ctx.db.run("UPDATE dining_sessions SET status = 'closed', closed_by = ?, closed_at = ?, updated_at = ? WHERE id = ?", actor.userId, now, now, sessionId);
    ctx.db.run('UPDATE dining_tables SET needs_cleaning = 1, updated_at = ? WHERE id IN (SELECT table_id FROM session_tables WHERE session_id = ?)', now, sessionId);
    ctx.audit(actor, 'session.close', 'session', sessionId, { force, reason, unpaid: unpaid.map((o) => o.code) });
  });
  ctx.notify('tables', 'orders', 'prep');
  return sessionDto(ctx, sessionId);
}

/** Xác nhận dọn bàn xong: bàn trở về Trống. */
export function cleanTable(ctx: AppContext, actor: Actor, tableId: string): TableDto {
  requirePerm(actor, 'clean.confirm');
  const t = ctx.db.get<Row>('SELECT * FROM dining_tables WHERE id = ?', tableId);
  if (!t) throw notFound('Bàn');
  if (openSessionIdForTable(ctx, tableId)) throw conflict('TABLE_BUSY', 'Bàn đang có khách, chưa dọn được');
  ctx.db.tx(() => {
    ctx.db.run('UPDATE dining_tables SET needs_cleaning = 0, updated_at = ? WHERE id = ?', ctx.now(), tableId);
    ctx.audit(actor, 'table.clean', 'table', tableId, null);
  });
  ctx.notify('tables');
  return tableDto(ctx.db.get<Row>('SELECT * FROM dining_tables WHERE id = ?', tableId)!);
}
