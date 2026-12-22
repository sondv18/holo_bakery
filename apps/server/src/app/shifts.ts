// SPDX-License-Identifier: GPL-3.0-or-later
// Ca làm & đối soát cuối ca (kiểm soát chung): mở ca với tiền đầu ca, đóng ca với tiền đếm được.
// Tiền mặt dự kiến = đầu ca + thu tiền mặt − hoàn tiền mặt trong ca. Cảnh báo đơn chưa giao / chưa trả
// khi đóng ca (BR-17, bàn giao sang ca sau). Một tiệm một ca mở tại một thời điểm.
import type { z } from 'zod';
import type { CloseShiftInput, OpenShiftInput, ShiftDto, ShiftSummaryDto } from '@bakery/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { conflict, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { genCode, nextDailySeq, userName } from './common.ts';
import { requirePerm } from './perm.ts';
import { shopDay } from './shop.ts';

function summary(ctx: AppContext, from: number, to: number, openingCash: number): ShiftSummaryDto {
  const by = (m: string) =>
    ctx.db.get<Row>("SELECT COALESCE(SUM(amount), 0) AS s FROM invoice_payments WHERE status = 'confirmed' AND method = ? AND confirmed_at >= ? AND confirmed_at < ?", m, from, to)!.s as number;
  const cashRefund = ctx.db.get<Row>("SELECT COALESCE(SUM(amount), 0) AS s FROM refunds WHERE method = 'cash' AND created_at >= ? AND created_at < ?", from, to)!.s as number;
  const inv = ctx.db.get<Row>("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS t, COALESCE(SUM(discount), 0) AS d FROM invoices WHERE status = 'paid' AND paid_at >= ? AND paid_at < ?", from, to)!;
  const refunds = ctx.db.get<Row>('SELECT COALESCE(SUM(amount), 0) AS s FROM refunds WHERE created_at >= ? AND created_at < ?', from, to)!.s as number;
  const pendingCount = ctx.db.get<Row>("SELECT COUNT(*) AS n FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id WHERE p.status = 'pending' AND i.status <> 'void'")!.n as number;
  const unhandedOrders = ctx.db.get<Row>("SELECT COUNT(*) AS n FROM orders WHERE status IN ('placed','done')")!.n as number;
  const unpaidOrders = ctx.db.get<Row>("SELECT COUNT(*) AS n FROM orders WHERE status IN ('placed','done','handed') AND pay_status IN ('unpaid','partial')")!.n as number;
  // Tiệm bánh: tiền đơn đặt (cọc, thu khi giao, hoàn khi hủy) cũng vào ca theo phương thức (BR-B17)
  const cake = (m: string, kinds: string) =>
    ctx.db.get<Row>(`SELECT COALESCE(SUM(amount), 0) AS s FROM cake_payments WHERE method = ? AND kind IN (${kinds}) AND created_at >= ? AND created_at < ?`, m, from, to)!.s as number;
  const cakeIn = ['cash', 'transfer', 'qr', 'card'].reduce((n, m) => n + cake(m, "'deposit','balance'"), 0);
  const cakeRefund = ['cash', 'transfer', 'qr', 'card'].reduce((n, m) => n + cake(m, "'refund'"), 0);
  const cashIn = by('cash') + cake('cash', "'deposit','balance'");
  return {
    cashIn,
    cashRefund: cashRefund + cake('cash', "'refund'"),
    transfer: by('transfer') + cake('transfer', "'deposit','balance'") - cake('transfer', "'refund'"),
    qr: by('qr') + cake('qr', "'deposit','balance'") - cake('qr', "'refund'"),
    card: by('card') + cake('card', "'deposit','balance'") - cake('card', "'refund'"),
    cakeIn,
    cakeRefund,
    pendingCount,
    invoices: inv.n,
    revenue: inv.t - refunds,
    discount: inv.d,
    unhandedOrders,
    unpaidOrders,
    expectedCash: openingCash + cashIn - cashRefund - cake('cash', "'refund'"),
  };
}

function shiftDto(ctx: AppContext, r: Row): ShiftDto {
  const s: ShiftSummaryDto = r.status === 'closed' && r.summary_json ? JSON.parse(r.summary_json) : summary(ctx, r.opened_at, ctx.now() + 1, r.opening_cash);
  return {
    id: r.id,
    code: r.code,
    status: r.status,
    openingCash: r.opening_cash,
    countedCash: r.counted_cash ?? null,
    expectedCash: r.status === 'closed' ? r.expected_cash : s.expectedCash,
    diff: r.counted_cash === null || r.counted_cash === undefined ? null : r.counted_cash - r.expected_cash,
    note: r.note,
    openedBy: userName(ctx, r.opened_by),
    openedAt: r.opened_at,
    closedBy: r.closed_by ? userName(ctx, r.closed_by) : null,
    closedAt: r.closed_at ?? null,
    summary: s,
  };
}

export function currentShift(ctx: AppContext, actor: Actor): ShiftDto | null {
  requirePerm(actor, 'shift.manage');
  const r = ctx.db.get<Row>("SELECT * FROM cash_shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1");
  return r ? shiftDto(ctx, r) : null;
}

export function listShifts(ctx: AppContext, actor: Actor): ShiftDto[] {
  requirePerm(actor, 'shift.manage');
  return ctx.db.all<Row>('SELECT * FROM cash_shifts ORDER BY opened_at DESC LIMIT 60').map((r) => shiftDto(ctx, r));
}

export function openShift(ctx: AppContext, actor: Actor, i: z.infer<typeof OpenShiftInput>): ShiftDto {
  requirePerm(actor, 'shift.manage');
  let id = '';
  ctx.db.tx(() => {
    if (ctx.db.get("SELECT 1 FROM cash_shifts WHERE status = 'open'")) throw conflict('SHIFT_OPEN', 'Đang có ca chưa đóng');
    const day = shopDay(ctx);
    id = uuidv7();
    ctx.db.run('INSERT INTO cash_shifts(id, code, status, opening_cash, note, opened_by, opened_at) VALUES (?,?,?,?,?,?,?)', id, genCode('CA', day, nextDailySeq(ctx, 'shift', day)), 'open', i.openingCash, i.note, actor.userId, ctx.now());
    ctx.audit(actor, 'shift.open', 'shift', id, i);
  });
  ctx.notify('shift');
  return shiftDto(ctx, ctx.db.get<Row>('SELECT * FROM cash_shifts WHERE id = ?', id)!);
}

/** Đóng ca: lưu tiền đếm được, số dự kiến, chênh lệch và bảng tổng hợp lúc đóng. */
export function closeShift(ctx: AppContext, actor: Actor, i: z.infer<typeof CloseShiftInput>): ShiftDto {
  requirePerm(actor, 'shift.manage');
  let id = '';
  ctx.db.tx(() => {
    const r = ctx.db.get<Row>("SELECT * FROM cash_shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1");
    if (!r) throw notFound('Ca đang mở');
    id = r.id;
    const now = ctx.now();
    const s = summary(ctx, r.opened_at, now + 1, r.opening_cash);
    // BR-17: còn đơn chưa giao / chưa trả → cảnh báo; xác nhận (force) thì bàn giao sang ca sau
    if ((s.unhandedOrders > 0 || s.unpaidOrders > 0 || s.pendingCount > 0) && !i.force) {
      throw conflict('SHIFT_PENDING', `Còn ${s.unhandedOrders} đơn chưa giao, ${s.unpaidOrders} đơn chưa trả, ${s.pendingCount} khoản chờ xác nhận`, s);
    }
    ctx.db.run(
      "UPDATE cash_shifts SET status = 'closed', counted_cash = ?, expected_cash = ?, summary_json = ?, note = ?, closed_by = ?, closed_at = ? WHERE id = ?",
      i.countedCash,
      s.expectedCash,
      JSON.stringify(s),
      i.note,
      actor.userId,
      now,
      id,
    );
    ctx.audit(actor, 'shift.close', 'shift', id, { counted: i.countedCash, expected: s.expectedCash, diff: i.countedCash - s.expectedCash, handover: { unhanded: s.unhandedOrders, unpaid: s.unpaidOrders }, reason: i.note });
  });
  ctx.notify('shift');
  return shiftDto(ctx, ctx.db.get<Row>('SELECT * FROM cash_shifts WHERE id = ?', id)!);
}
