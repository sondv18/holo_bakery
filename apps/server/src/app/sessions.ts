// SPDX-License-Identifier: GPL-3.0-or-later
// Phiên ngồi bàn (mục 7): một lượt khách chiếm 1..n bàn, gom nhiều đơn. Mỗi bàn tối đa một phiên mở (BR-13).
// Phiên KHÔNG tự đóng khi mọi đơn đã trả: nhân viên bấm "Khách rời bàn" → bàn chờ dọn (BR-04).
import type { SessionDto } from '@bakery/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { conflict, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { genCode, nextDailySeq, openSessionIdForTable, orderDto } from './common.ts';
import { shopDay } from './shop.ts';

export function assertTableFree(ctx: AppContext, tableId: string): Row {
  const t = ctx.db.get<Row>('SELECT * FROM dining_tables WHERE id = ?', tableId);
  if (!t || !t.active) throw notFound('Bàn');
  if (t.locked) throw conflict('TABLE_LOCKED', 'Bàn đang tạm khóa');
  if (t.needs_cleaning) throw conflict('TABLE_DIRTY', 'Bàn chưa dọn, cần xác nhận dọn trước');
  if (openSessionIdForTable(ctx, tableId)) throw conflict('TABLE_BUSY', 'Bàn đang có khách');
  return t;
}

/** Mở phiên trên một bàn trống. Gọi trong transaction. */
export function openSessionTx(ctx: AppContext, actor: Actor, tableId: string, guests: number): string {
  assertTableFree(ctx, tableId);
  const day = shopDay(ctx);
  const now = ctx.now();
  const sid = uuidv7();
  const code = genCode('PB', day, nextDailySeq(ctx, 'session', day));
  ctx.db.run('INSERT INTO dining_sessions(id, code, status, guests, opened_by, opened_at, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', sid, code, 'open', guests, actor.userId, now, now, now);
  ctx.db.run('INSERT INTO session_tables(session_id, table_id) VALUES (?,?)', sid, tableId);
  ctx.audit(actor, 'session.open', 'session', sid, { tableId, guests });
  return sid;
}

/** Phiên đang mở trên bàn, hoặc mở phiên mới nếu bàn trống. Gọi trong transaction. */
export function sessionForTableTx(ctx: AppContext, actor: Actor, tableId: string): string {
  return openSessionIdForTable(ctx, tableId) ?? openSessionTx(ctx, actor, tableId, 0);
}

export function requireOpenSession(ctx: AppContext, id: string): Row {
  const s = ctx.db.get<Row>('SELECT * FROM dining_sessions WHERE id = ?', id);
  if (!s) throw notFound('Phiên ngồi bàn');
  if (s.status === 'closed') throw conflict('SESSION_CLOSED', 'Khách đã rời bàn, phiên đã đóng');
  return s;
}

export function sessionDto(ctx: AppContext, id: string): SessionDto {
  const s = ctx.db.get<Row>('SELECT * FROM dining_sessions WHERE id = ?', id);
  if (!s) throw notFound('Phiên ngồi bàn');
  const tables = ctx.db.all<Row>('SELECT t.id, t.name FROM session_tables st JOIN dining_tables t ON t.id = st.table_id WHERE st.session_id = ? ORDER BY t.sort, t.name', id);
  const orders = ctx.db.all<Row>('SELECT id FROM orders WHERE session_id = ? ORDER BY created_at', id).map((o) => orderDto(ctx, o.id));
  const live = orders.filter((o) => o.status !== 'cancelled');
  return {
    id: s.id,
    code: s.code,
    status: s.status,
    guests: s.guests,
    note: s.note,
    tables: tables.map((t) => ({ id: t.id, name: t.name })),
    openedAt: s.opened_at,
    closedAt: s.closed_at ?? null,
    orders,
    total: live.reduce((n, o) => n + o.total, 0),
    unpaid: live.reduce((n, o) => n + Math.max(0, o.total - o.paid), 0),
  };
}
