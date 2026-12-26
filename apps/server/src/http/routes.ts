// SPDX-License-Identifier: GPL-3.0-or-later
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { z } from 'zod';
import {
  AddItemsInput,
  AddPaymentInput,
  AreaInput,
  AttachTableInput,
  AuditQuery,
  AvailabilityInput,
  BillRequestInput,
  CancelOrderInput,
  CategoryInput,
  ChangePasswordInput,
  CloseSessionInput,
  CloseShiftInput,
  CreateInvoiceInput,
  CreateOrderInput,
  EditItemInput,
  LabelPrintedInput,
  LoginInput,
  MenuItemInput,
  MergeOrderInput,
  MergeTableInput,
  MoveSessionInput,
  OpenSessionInput,
  OpenShiftInput,
  OptionAvailabilityInput,
  OptionGroupInput,
  OrderNoteInput,
  OrderQuery,
  PrepBatchInput,
  RangeQuery,
  RefundInput,
  ServeBatchInput,
  SetupInput,
  ShopInput,
  SplitOrderInput,
  SwapItemInput,
  TableInput,
  TableLockInput,
  UndoMadeInput,
  UserInput,
  VoidInvoiceInput,
  VoidItemInput,
  permissionsOf,
  type MeDto,
} from '@bakery/shared';
import type { Actor, AppContext } from '../core/context.ts';
import { forbidden, unauthorized } from '../core/errors.ts';
import * as auth from '../app/auth.ts';
import { resetTopPassword, topAccounts } from '../app/recovery.ts';
import * as users from '../app/users.ts';
import * as shop from '../app/shop.ts';
import * as venue from '../app/venue.ts';
import * as menu from '../app/menu.ts';
import * as orders from '../app/orders.ts';
import * as prep from '../app/prep.ts';
import * as shifts from '../app/shifts.ts';
import * as demo from '../app/demo.ts';
import * as billing from '../app/billing.ts';
import * as reports from '../app/reports.ts';
import * as ordersExcel from '../app/ordersExcel.ts';
import { checkForUpdate } from '../app/updateCheck.ts';
import { EXIT_INSTALL_UPDATE, prepareInstall, startUpdate, updateState } from '../app/selfUpdate.ts';
import { SESSION_COOKIE, reqLang } from './app.ts';
import { backupOptions, createBackup, listBackups } from '../core/backup.ts';
import { requirePerm } from '../app/perm.ts';

const actorOf = (req: FastifyRequest): Actor => {
  if (!req.actor) throw unauthorized();
  return req.actor;
};
const Id = z.object({ id: z.string().min(1).max(64) });
const xlsx = (reply: FastifyReply, name: string, buf: Buffer) =>
  reply
    .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
    .send(buf);

export async function registerRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  /** Đóng máy chủ sau khi trả lời xong; launcher đọc mã thoát để biết việc tiếp theo. */
  const exitSoon = (code: number) => {
    if (ctx.opts.exit) return ctx.opts.exit(code);
    setTimeout(() => {
      app.close().finally(() => {
        ctx.db.close();
        process.exit(code);
      });
    }, 100);
  };
  /** Máy khác trong mạng LAN không được đóng phần mềm và mở bộ cài trên máy này. */
  const onThisPc = (req: FastifyRequest) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip);
  const ownerHere = (req: FastifyRequest) => {
    if (actorOf(req).role !== 'owner') throw forbidden();
    if (!onThisPc(req)) throw forbidden('Chỉ cập nhật được trên chính máy cài phần mềm');
  };
  const P = '/api/v1';

  // ---------- hệ thống / xác thực
  app.get(`${P}/health`, async () => ({ ok: true, version: ctx.opts.version }));

  // ---------- launcher bản Windows (xác thực bằng token trong file cục bộ, xem app.ts)
  app.post(`${P}/launcher/backup`, async () => {
    if (!auth.isSetupDone(ctx)) return { ok: false };
    return { ok: true, file: path.basename(createBackup(ctx.db, backupOptions(ctx.opts.dataDir), 'thu-cong')) };
  });
  // Đặt lại mật khẩu khi chủ quên (biểu tượng cạnh đồng hồ). Danh sách dạng văn bản: mỗi dòng tên đăng nhập<TAB>họ tên.
  app.get(`${P}/launcher/accounts`, async (_req, reply) => {
    const list = auth.isSetupDone(ctx) ? topAccounts(ctx) : [];
    return reply.type('text/plain; charset=utf-8').send(list.map((a) => `${a.username}\t${a.fullName.replace(/\s+/g, ' ')}\n`).join(''));
  });
  app.post(`${P}/launcher/reset-password`, async (req) => {
    const b = (req.body ?? {}) as { username?: unknown; password?: unknown };
    resetTopPassword(ctx, String(b.username ?? ''), String(b.password ?? ''), 'launcher');
    return { ok: true };
  });
  app.post(`${P}/launcher/shutdown`, async (_req, reply) => {
    if (auth.isSetupDone(ctx)) {
      try {
        createBackup(ctx.db, backupOptions(ctx.opts.dataDir), 'thoat');
      } catch (e) {
        app.log.error(e);
      }
    }
    reply.send({ ok: true });
    exitSoon(0);
    return reply;
  });
  // Có bản phát hành mới hơn không (chỉ báo, không tự tải).
  // Cập nhật ngay (bản cài Windows): tải, sao lưu, rồi thoát để launcher mở bộ cài
  app.post(`${P}/system/update/start`, async (req) => {
    ownerHere(req);
    return startUpdate(ctx);
  });
  app.get(`${P}/system/update/status`, async (req) => {
    ownerHere(req);
    return updateState(ctx);
  });
  app.post(`${P}/system/update/install`, async (req, reply) => {
    ownerHere(req);
    const r = await prepareInstall(ctx, actorOf(req));
    reply.send({ ok: true, ...r });
    exitSoon(EXIT_INSTALL_UPDATE);
    return reply;
  });
  app.get(`${P}/system/update-check`, async (req) => {
    actorOf(req);
    const u = await checkForUpdate(ctx);
    return onThisPc(req) ? u : { ...u, canInstall: false };
  });
  // Mở trang hiện tại trong trình duyệt mặc định (chỉ bản chạy trên máy, chỉ từ chính máy đó).
  app.post(`${P}/system/open-browser`, async (req) => {
    if (ctx.isServer) throw forbidden('Chức năng này chỉ dùng khi chạy trên một máy');
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip)) throw forbidden('Chỉ mở được trình duyệt trên chính máy chạy HOLO Bakery');
    const b = z.object({ path: z.string().max(500).regex(/^\/[\w\-/?=&.%]*$/) }).parse(req.body);
    const url = `http://${req.headers.host ?? '127.0.0.1'}${b.path}`;
    if (process.env.BK_NO_OPEN !== '1') {
      if (process.platform === 'win32') spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
      else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
    return { ok: true, url };
  });

  app.get(`${P}/setup/status`, async () => ({
    setup: auth.isSetupDone(ctx),
    mode: ctx.isServer ? 'server' : 'desktop',
    needsToken: !!ctx.opts.server?.setupToken,
    version: ctx.opts.version,
  }));
  app.post(`${P}/setup`, async (req) => {
    auth.setup(ctx, SetupInput.parse(req.body));
    return { ok: true };
  });
  app.post(`${P}/auth/login`, async (req, reply) => {
    const r = auth.login(ctx, LoginInput.parse(req.body), req.ip, String(req.headers['user-agent'] ?? ''));
    reply.setCookie(SESSION_COOKIE, r.token, { path: '/', httpOnly: true, sameSite: 'lax', secure: !!ctx.opts.server?.secureCookie, maxAge: 30 * 24 * 3600 });
    return r.me;
  });
  app.post(`${P}/auth/logout`, async (req, reply) => {
    auth.logout(ctx, actorOf(req));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });
  app.get(`${P}/auth/me`, async (req) => {
    const a = actorOf(req);
    const me: MeDto = { id: a.userId, username: a.username, fullName: a.fullName, role: a.role, permissions: permissionsOf(a.role), csrfToken: req.csrf ?? '' };
    return me;
  });
  app.post(`${P}/auth/password`, async (req) => {
    auth.changePassword(ctx, actorOf(req), ChangePasswordInput.parse(req.body));
    return { ok: true };
  });

  // ---------- thông tin tiệm
  app.get(`${P}/shop`, async (req) => {
    actorOf(req);
    return shop.getShop(ctx);
  });
  app.put(`${P}/shop`, async (req) => shop.saveShop(ctx, actorOf(req), ShopInput.parse(req.body)));

  // ---------- tài khoản
  app.get(`${P}/users`, async (req) => users.listUsers(ctx, actorOf(req)));
  app.post(`${P}/users`, async (req) => users.saveUser(ctx, actorOf(req), null, UserInput.parse(req.body)));
  app.put(`${P}/users/:id`, async (req) => users.saveUser(ctx, actorOf(req), Id.parse(req.params).id, UserInput.parse(req.body)));

  // ---------- khu vực & bàn
  app.get(`${P}/areas`, async (req) => {
    actorOf(req);
    return venue.listAreas(ctx);
  });
  app.post(`${P}/areas`, async (req) => venue.saveArea(ctx, actorOf(req), null, AreaInput.parse(req.body)));
  app.put(`${P}/areas/:id`, async (req) => venue.saveArea(ctx, actorOf(req), Id.parse(req.params).id, AreaInput.parse(req.body)));
  app.get(`${P}/tables`, async (req) => {
    actorOf(req);
    return venue.listTables(ctx);
  });
  app.post(`${P}/tables`, async (req) => venue.saveTable(ctx, actorOf(req), null, TableInput.parse(req.body)));
  app.put(`${P}/tables/:id`, async (req) => venue.saveTable(ctx, actorOf(req), Id.parse(req.params).id, TableInput.parse(req.body)));
  app.post(`${P}/tables/:id/lock`, async (req) => venue.setLock(ctx, actorOf(req), Id.parse(req.params).id, TableLockInput.parse(req.body)));
  app.post(`${P}/tables/:id/clean`, async (req) => venue.cleanTable(ctx, actorOf(req), Id.parse(req.params).id));

  // ---------- sơ đồ bàn
  app.get(`${P}/map`, async (req) => {
    actorOf(req);
    return venue.tableMap(ctx);
  });

  // ---------- danh mục
  app.get(`${P}/menu/categories`, async (req) => {
    actorOf(req);
    return menu.listCategories(ctx);
  });
  app.post(`${P}/menu/categories`, async (req) => menu.saveCategory(ctx, actorOf(req), null, CategoryInput.parse(req.body)));
  app.put(`${P}/menu/categories/:id`, async (req) => menu.saveCategory(ctx, actorOf(req), Id.parse(req.params).id, CategoryInput.parse(req.body)));
  app.get(`${P}/menu/items`, async (req) => {
    actorOf(req);
    return menu.listItems(ctx);
  });
  app.post(`${P}/menu/items`, async (req) => menu.saveItem(ctx, actorOf(req), null, MenuItemInput.parse(req.body)));
  app.put(`${P}/menu/items/:id`, async (req) => menu.saveItem(ctx, actorOf(req), Id.parse(req.params).id, MenuItemInput.parse(req.body)));
  app.post(`${P}/menu/items/:id/availability`, async (req) => menu.setAvailability(ctx, actorOf(req), Id.parse(req.params).id, AvailabilityInput.parse(req.body)));
  app.get(`${P}/menu/option-groups`, async (req) => {
    actorOf(req);
    return menu.listOptionGroups(ctx);
  });
  app.post(`${P}/menu/option-groups`, async (req) => menu.saveOptionGroup(ctx, actorOf(req), null, OptionGroupInput.parse(req.body)));
  app.put(`${P}/menu/option-groups/:id`, async (req) => menu.saveOptionGroup(ctx, actorOf(req), Id.parse(req.params).id, OptionGroupInput.parse(req.body)));
  app.delete(`${P}/menu/option-groups/:id`, async (req) => menu.deleteOptionGroup(ctx, actorOf(req), Id.parse(req.params).id));

  app.post(`${P}/menu/options/:id/availability`, async (req) => menu.setOptionAvailability(ctx, actorOf(req), Id.parse(req.params).id, OptionAvailabilityInput.parse(req.body)));

  // ---------- phiên ngồi bàn
  app.post(`${P}/sessions`, async (req) => {
    const i = OpenSessionInput.parse(req.body);
    return venue.openSession(ctx, actorOf(req), i.tableId, i.guests);
  });
  app.get(`${P}/sessions/:id`, async (req) => venue.getSession(ctx, actorOf(req), Id.parse(req.params).id));
  app.post(`${P}/sessions/:id/move`, async (req) => venue.moveSession(ctx, actorOf(req), Id.parse(req.params).id, MoveSessionInput.parse(req.body).tableId));
  app.post(`${P}/sessions/:id/merge`, async (req) => venue.mergeTable(ctx, actorOf(req), Id.parse(req.params).id, MergeTableInput.parse(req.body).tableId));
  app.post(`${P}/sessions/:id/bill`, async (req) => venue.requestBill(ctx, actorOf(req), Id.parse(req.params).id, BillRequestInput.parse(req.body).requested));
  app.post(`${P}/sessions/:id/close`, async (req) => {
    const i = CloseSessionInput.parse(req.body);
    return venue.closeSession(ctx, actorOf(req), Id.parse(req.params).id, i.force, i.reason);
  });

  // ---------- đơn & món
  app.get(`${P}/orders`, async (req) => orders.listOrders(ctx, actorOf(req), OrderQuery.parse(req.query)));
  app.get(`${P}/orders/export`, async (req, reply) => {
    const q = OrderQuery.parse(req.query);
    return xlsx(reply, `don-hang_${q.from ?? ''}_${q.to ?? ''}.xlsx`, await reports.ordersXlsx(ctx, actorOf(req), q, reqLang(req)));
  });
  app.post(`${P}/orders`, async (req) => orders.createOrder(ctx, actorOf(req), CreateOrderInput.parse(req.body)));
  app.get(`${P}/orders/:id`, async (req) => orders.getOrder(ctx, actorOf(req), Id.parse(req.params).id));
  app.post(`${P}/orders/:id/items`, async (req) => orders.addItems(ctx, actorOf(req), Id.parse(req.params).id, AddItemsInput.parse(req.body)));
  app.post(`${P}/orders/:id/send`, async (req) => orders.sendHeld(ctx, actorOf(req), Id.parse(req.params).id));
  app.post(`${P}/orders/:id/cancel`, async (req) => orders.cancelOrder(ctx, actorOf(req), Id.parse(req.params).id, CancelOrderInput.parse(req.body).reason));
  app.post(`${P}/orders/:id/attach`, async (req) => orders.attachTable(ctx, actorOf(req), Id.parse(req.params).id, AttachTableInput.parse(req.body).tableId));
  app.post(`${P}/orders/:id/split`, async (req) => orders.splitOrder(ctx, actorOf(req), Id.parse(req.params).id, SplitOrderInput.parse(req.body)));
  app.post(`${P}/orders/:id/merge`, async (req) => orders.mergeOrders(ctx, actorOf(req), Id.parse(req.params).id, MergeOrderInput.parse(req.body).fromOrderId));
  app.put(`${P}/orders/:id/note`, async (req) => {
    const i = OrderNoteInput.parse(req.body);
    return orders.setOrderNote(ctx, actorOf(req), Id.parse(req.params).id, i.note, i.customerName);
  });
  app.put(`${P}/order-items/:id`, async (req) => orders.editItem(ctx, actorOf(req), Id.parse(req.params).id, EditItemInput.parse(req.body)));
  app.post(`${P}/order-items/:id/void`, async (req) => orders.voidItem(ctx, actorOf(req), Id.parse(req.params).id, VoidItemInput.parse(req.body)));
  app.post(`${P}/order-items/:id/swap`, async (req) => orders.swapItem(ctx, actorOf(req), Id.parse(req.params).id, SwapItemInput.parse(req.body)));

  // ---------- tem
  app.get(`${P}/orders/:id/labels`, async (req) => {
    const q = z.object({ item: z.string().max(64).optional() }).parse(req.query);
    return prep.labels(ctx, actorOf(req), Id.parse(req.params).id, q.item);
  });
  app.post(`${P}/orders/:id/labels/printed`, async (req) => prep.labelsPrinted(ctx, actorOf(req), Id.parse(req.params).id, LabelPrintedInput.parse(req.body).orderItemId));

  // ---------- quầy chuẩn bị (BDS), ra đồ, gọi số
  app.get(`${P}/prep`, async (req) => {
    const q = z.object({ station: z.string().max(20).optional() }).parse(req.query);
    return prep.bds(ctx, actorOf(req), q.station || undefined);
  });
  app.post(`${P}/prep/made`, async (req) => prep.markMade(ctx, actorOf(req), PrepBatchInput.parse(req.body)));
  app.post(`${P}/prep/undo`, async (req) => prep.undoMade(ctx, actorOf(req), UndoMadeInput.parse(req.body)));
  app.get(`${P}/serving`, async (req) => prep.servingList(ctx, actorOf(req)));
  app.post(`${P}/serving/serve`, async (req) => prep.serve(ctx, actorOf(req), ServeBatchInput.parse(req.body)));
  app.get(`${P}/pickup`, async (req) => prep.pickupBoard(ctx, actorOf(req)));

  // ---------- thanh toán
  app.get(`${P}/bill`, async (req) => {
    const q = z.object({ orders: z.string().min(1).max(2000) }).parse(req.query);
    return billing.billPreview(ctx, actorOf(req), q.orders.split(',').filter(Boolean));
  });
  app.post(`${P}/invoices`, async (req) => billing.createInvoice(ctx, actorOf(req), CreateInvoiceInput.parse(req.body)));
  app.get(`${P}/invoices/:id`, async (req) => billing.getInvoice(ctx, actorOf(req), Id.parse(req.params).id));
  app.post(`${P}/invoices/:id/payments`, async (req) => billing.addPayment(ctx, actorOf(req), Id.parse(req.params).id, AddPaymentInput.parse(req.body)));
  app.post(`${P}/invoices/:id/void`, async (req) => billing.voidInvoice(ctx, actorOf(req), Id.parse(req.params).id, VoidInvoiceInput.parse(req.body).reason));
  app.post(`${P}/invoices/:id/refund`, async (req) => billing.refund(ctx, actorOf(req), Id.parse(req.params).id, RefundInput.parse(req.body)));
  app.get(`${P}/payments/pending`, async (req) => billing.pendingPayments(ctx, actorOf(req)));
  app.post(`${P}/payments/:id/confirm`, async (req) => billing.confirmPayment(ctx, actorOf(req), Id.parse(req.params).id));
  app.post(`${P}/payments/:id/cancel`, async (req) => billing.cancelPayment(ctx, actorOf(req), Id.parse(req.params).id));

  // ---------- ca làm & đối soát
  app.get(`${P}/shifts/current`, async (req) => ({ shift: shifts.currentShift(ctx, actorOf(req)) }));
  app.get(`${P}/shifts`, async (req) => shifts.listShifts(ctx, actorOf(req)));
  app.post(`${P}/shifts/open`, async (req) => shifts.openShift(ctx, actorOf(req), OpenShiftInput.parse(req.body)));
  app.post(`${P}/shifts/close`, async (req) => shifts.closeShift(ctx, actorOf(req), CloseShiftInput.parse(req.body)));

  // ---------- báo cáo, lịch sử thao tác, xuất Excel
  app.get(`${P}/dashboard`, async (req) => reports.dashboard(ctx, actorOf(req)));
  app.get(`${P}/reports`, async (req) => {
    const r = RangeQuery.parse(req.query);
    return reports.report(ctx, actorOf(req), r.from, r.to);
  });
  app.get(`${P}/reports/export`, async (req, reply) => {
    const r = RangeQuery.parse(req.query);
    return xlsx(reply, `bao-cao_${r.from}_${r.to}.xlsx`, await reports.reportXlsx(ctx, actorOf(req), r.from, r.to, reqLang(req)));
  });
  app.get(`${P}/audit`, async (req) => reports.auditList(ctx, actorOf(req), AuditQuery.parse(req.query)));
  app.get(`${P}/audit/export`, async (req, reply) => xlsx(reply, 'lich-su-thao-tac.xlsx', await reports.auditXlsx(ctx, actorOf(req), AuditQuery.parse(req.query), reqLang(req))));

  app.post(`${P}/demo/seed`, async (req) => demo.seedDemo(ctx, actorOf(req)));

  // ---------- sao lưu (chủ tiệm)
  app.get(`${P}/backups`, async (req) => {
    requirePerm(actorOf(req), 'settings.manage');
    return listBackups(backupOptions(ctx.opts.dataDir));
  });
  app.post(`${P}/backups`, async (req) => {
    const a = actorOf(req);
    requirePerm(a, 'settings.manage');
    const file = path.basename(createBackup(ctx.db, backupOptions(ctx.opts.dataDir), 'thu-cong'));
    ctx.audit(a, 'backup.create', 'backup', file, null);
    return { ok: true, file };
  });

  // ---------- sao lưu: Excel đơn hàng hằng ngày (cùng quyền cài đặt)
  app.get(`${P}/admin/orders-excel`, async (req) => ordersExcel.listOrdersExcel(ctx, actorOf(req)));
  app.put(`${P}/admin/orders-excel`, async (req) => {
    const a = actorOf(req);
    ordersExcel.setOrdersExcelEnabled(ctx, a, z.object({ enabled: z.boolean() }).parse(req.body).enabled);
    return ordersExcel.listOrdersExcel(ctx, a);
  });
  app.get(`${P}/admin/orders-excel/:name/download`, async (req, reply) => {
    const name = z.object({ name: z.string().max(100) }).parse(req.params).name;
    const buf = ordersExcel.readOrdersExcel(ctx, actorOf(req), name);
    reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`)
      .header('Cache-Control', 'no-store');
    return buf;
  });

  // ---------- cập nhật tức thời cho các màn hình đang mở (sơ đồ bàn, màn bếp, màn gọi món)
  const streams = new Set<() => void>();
  app.addHook('onClose', async () => {
    for (const end of [...streams]) end();
  });
  app.get(`${P}/events`, async (req, reply) => {
    actorOf(req);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('event: hello\ndata: {}\n\n');
    const onChange = (kind: string) => res.write(`event: change\ndata: ${JSON.stringify({ kind })}\n\n`);
    ctx.events.on('change', onChange);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    const stop = () => {
      clearInterval(ping);
      ctx.events.off('change', onChange);
      streams.delete(end);
    };
    const end = () => {
      stop();
      res.end();
    };
    streams.add(end);
    req.raw.on('close', stop);
  });
}
