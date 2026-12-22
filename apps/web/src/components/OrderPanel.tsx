// SPDX-License-Identifier: GPL-3.0-or-later
// Một đơn: các món theo đợt với số lượng theo trạng thái (đặt / làm xong / đã giao / hủy) và thao tác
// có kiểm soát: sửa size–tùy chọn khi chưa làm (BR-02), hủy món có lý do, đổi món (BR-05), giao từng
// phần (BR-10), in tem (BR-12), gửi chuẩn bị, thanh toán, tách đơn (BR-19), hủy đơn (BR-20), gắn bàn (BR-15).
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, CreditCard, MoreHorizontal, Printer, Send, Split, Trash2 } from 'lucide-react';
import type { MenuItemDto, OrderDto, OrderItemDto } from '@bakery/shared';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtVnd } from '../lib/format.ts';
import { newKey } from '../lib/live.ts';
import { printUrl } from '../lib/print.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Field, Input, Modal } from './ui.tsx';
import { ItemBadge, MenuGrid, OptionDialog, OrderBadge, PayBadge, ReasonDialog, TablePicker, modeLabel, optText, useMenu, type CartLine } from './counter.tsx';

type Dlg =
  | { k: 'void'; it: OrderItemDto }
  | { k: 'edit'; it: OrderItemDto; menu: MenuItemDto }
  | { k: 'swapPick'; it: OrderItemDto }
  | { k: 'swapOpt'; it: OrderItemDto; menu: MenuItemDto }
  | { k: 'swapReason'; it: OrderItemDto; line: CartLine }
  | { k: 'cancel' }
  | { k: 'split' }
  | { k: 'attach' }
  | null;

export function OrderPanel({ order: o, onChanged, compact }: { order: OrderDto; onChanged?: (o: OrderDto) => void; compact?: boolean }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const can = useApp((s) => s.can);
  const { items: menu } = useMenu();
  const [dlg, setDlg] = useState<Dlg>(null);
  const refresh = (n?: OrderDto) => {
    void qc.invalidateQueries({ queryKey: ['order'] });
    void qc.invalidateQueries({ queryKey: ['session'] });
    void qc.invalidateQueries({ queryKey: ['map'] });
    if (n) onChanged?.(n);
  };
  const run = useMutation({
    mutationFn: (f: () => Promise<OrderDto | unknown>) => f(),
    onSuccess: (n) => {
      setDlg(null);
      refresh(n && typeof n === 'object' && 'items' in n ? (n as OrderDto) : undefined);
      toast(t('Đã cập nhật'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const cancelled = o.status === 'cancelled';
  const billed = o.payStatus !== 'unpaid' || !!o.openInvoiceId;
  const held = o.items.some((i) => i.held && i.status !== 'void');
  const menuOf = (it: OrderItemDto) => menu?.find((m) => m.id === it.itemId);
  const labelCount = o.items.filter((i) => !i.noPrep).reduce((n, i) => n + i.qty - i.voidQty, 0);

  const printLabels = async (itemId?: string) => {
    await printUrl(`/print/labels/${o.id}${itemId ? `?item=${itemId}` : ''}`);
    await api.post(`/orders/${o.id}/labels/printed`, itemId ? { orderItemId: itemId } : {}).catch(() => undefined);
    refresh();
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-lg font-bold">{o.code}</span>
        <Badge color="brand">#{o.pickupNo}</Badge>
        <Badge color="teal">{modeLabel(o.serviceMode)}</Badge>
        <OrderBadge s={o.status} />
        <PayBadge s={o.payStatus} />
        {o.customerName && <span className="text-sm text-slate-600">· {o.customerName}</span>}
        {o.parentOrderId && <span className="text-xs text-slate-400">({t('đơn bổ sung')})</span>}
        <span className="ml-auto text-xs text-slate-400">
          {fmtDateTime(o.createdAt)} · {o.createdBy}
        </span>
      </div>
      {o.note && <div className="rounded-md bg-amber-50 px-3 py-1.5 text-sm text-amber-800">{o.note}</div>}
      {o.cancelReason && <div className="rounded-md bg-red-50 px-3 py-1.5 text-sm text-red-700">{t('Lý do hủy')}: {o.cancelReason}</div>}

      <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
        {o.items.length === 0 && <div className="p-4 text-center text-sm text-slate-400">{t('Chưa có món nào')}</div>}
        {o.items.map((it) => {
          const eff = it.qty - it.voidQty;
          const ready = it.madeQty - it.servedQty;
          const canEdit = !cancelled && !billed && (it.status === 'held' || it.status === 'queued') && it.voidQty === 0 && !!menuOf(it);
          const canVoid = !cancelled && !o.openInvoiceId && eff - it.servedQty > 0 && (can('order.edit') || can('order.void'));
          return (
            <div key={it.id} className="flex items-start gap-2 px-3 py-2 text-sm">
              <span className="mt-0.5 w-6 shrink-0 text-center text-xs text-slate-400">#{it.roundNo}</span>
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {it.name} × {it.qty}
                  {it.voidQty > 0 && <span className="text-red-600"> (−{it.voidQty})</span>}
                </div>
                {optText(it.variantName, it.options) && <div className="text-xs text-slate-500">{optText(it.variantName, it.options)}</div>}
                {it.note && <div className="text-xs text-amber-600">{it.note}</div>}
                {!compact && (
                  <div className="mt-0.5 text-xs text-slate-400">
                    {t('Làm xong')} {it.madeQty}/{eff} · {t('Đã giao')} {it.servedQty}
                    {it.labelPrints > 0 && ` · ${t('Tem')} ×${it.labelPrints}`}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <div className="flex items-center gap-2">
                  <span className="tabular-nums">{fmtVnd(it.lineTotal)}</span>
                  <ItemBadge s={it.status} />
                </div>
                {!cancelled && (
                  <div className="flex flex-wrap justify-end gap-1">
                    {can('serve.confirm') && ready > 0 && (
                      <Button size="xs" variant="outline" loading={run.isPending} onClick={() => run.mutate(() => api.post('/serving/serve', { items: [{ orderItemId: it.id, qty: ready }] }))}>
                        {t('Giao {n}', { n: ready })}
                      </Button>
                    )}
                    {canEdit && can('order.edit') && (
                      <Button size="xs" variant="ghost" onClick={() => setDlg({ k: 'edit', it, menu: menuOf(it)! })}>
                        {t('Sửa')}
                      </Button>
                    )}
                    {canVoid && can('order.create') && it.status !== 'served' && (
                      <Button size="xs" variant="ghost" onClick={() => setDlg({ k: 'swapPick', it })} title={t('Đổi món')}>
                        <ArrowRightLeft size={14} />
                      </Button>
                    )}
                    {!it.noPrep && can('label.print') && eff > 0 && (
                      <Button size="xs" variant="ghost" onClick={() => void printLabels(it.id)} title={t('In lại tem món này')}>
                        <Printer size={14} />
                      </Button>
                    )}
                    {canVoid && (
                      <Button size="xs" variant="ghost" className="text-red-600" onClick={() => setDlg({ k: 'void', it })} title={t('Hủy món')}>
                        <Trash2 size={14} />
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto text-sm">
          <span className="text-slate-500">{t('Tổng')}: </span>
          <span className="text-lg font-bold tabular-nums">{fmtVnd(o.total)}</span>
          {o.paid > 0 && <span className="ml-2 text-slate-500">· {t('Đã thu')} {fmtVnd(o.paid)}</span>}
          {o.refundDue > 0 && <span className="ml-2 font-semibold text-red-600">· {t('Cần hoàn')} {fmtVnd(o.refundDue)}</span>}
        </div>
        {held && !cancelled && can('order.create') && (
          <Button size="sm" variant="outline" loading={run.isPending} onClick={() => run.mutate(() => api.post<OrderDto>(`/orders/${o.id}/send`))}>
            <Send size={16} /> {t('Gửi chuẩn bị')}
          </Button>
        )}
        {labelCount > 0 && can('label.print') && (
          <Button size="sm" variant="outline" onClick={() => void printLabels()}>
            <Printer size={16} /> {t('In tem ({n})', { n: labelCount })}
          </Button>
        )}
        {can('payment.process') && !cancelled && (o.payStatus === 'unpaid' || o.payStatus === 'partial') && o.total > 0 && (
          <Button size="sm" onClick={() => nav(o.openInvoiceId ? `/invoice/${o.openInvoiceId}` : `/pay?orders=${o.id}`)}>
            <CreditCard size={16} /> {o.openInvoiceId ? t('Thu tiếp') : t('Thanh toán')}
          </Button>
        )}
        {o.invoiceIds.length > 0 && (o.payStatus === 'paid' || o.payStatus === 'refunded') && (
          <Button size="sm" variant={o.refundDue > 0 ? 'danger' : 'outline'} onClick={() => nav(`/invoice/${o.invoiceIds[o.invoiceIds.length - 1]}`)}>
            {o.refundDue > 0 ? t('Hoàn tiền') : t('Xem hóa đơn')}
          </Button>
        )}
        {!cancelled && <OrderMenu o={o} billed={billed} onPick={setDlg} />}
      </div>

      {dlg?.k === 'void' && (
        <VoidDialog it={dlg.it} busy={run.isPending} onClose={() => setDlg(null)} onOk={(qty, reason) => run.mutate(() => api.post<OrderDto>(`/order-items/${dlg.it.id}/void`, { qty, reason }))} />
      )}
      {dlg?.k === 'edit' && (
        <OptionDialog
          item={dlg.menu}
          title={t('Sửa món: {name}', { name: dlg.it.name })}
          okLabel={t('Lưu thay đổi')}
          initial={{
            variantId: dlg.it.variantId ?? undefined,
            optionIds: dlg.menu.optionGroups.flatMap((g) => g.options.filter((op) => dlg.it.options.some((x) => x.groupName === g.name && x.name === op.name)).map((op) => op.id)),
            qty: dlg.it.qty,
            note: dlg.it.note,
          }}
          onClose={() => setDlg(null)}
          onOk={(l) => run.mutate(() => api.put<OrderDto>(`/order-items/${dlg.it.id}`, { variantId: l.variantId, optionIds: l.optionIds, qty: l.qty, note: l.note, reason: 'Sửa trước khi pha' }))}
        />
      )}
      {dlg?.k === 'swapPick' && (
        <Modal open wide onClose={() => setDlg(null)} title={t('Đổi "{name}" sang món khác', { name: dlg.it.name })}>
          <MenuGrid onPick={(m) => setDlg({ k: 'swapOpt', it: dlg.it, menu: m })} />
        </Modal>
      )}
      {dlg?.k === 'swapOpt' && (
        <OptionDialog item={dlg.menu} hideQty okLabel={t('Tiếp tục')} onClose={() => setDlg(null)} onOk={(line) => setDlg({ k: 'swapReason', it: dlg.it, line })} />
      )}
      {dlg?.k === 'swapReason' && (
        <SwapDialog
          it={dlg.it}
          line={dlg.line}
          busy={run.isPending}
          onClose={() => setDlg(null)}
          onOk={(qty, reason) =>
            run.mutate(() =>
              api.post<OrderDto>(`/order-items/${dlg.it.id}/swap`, {
                clientKey: newKey(),
                qty,
                reason,
                line: { itemId: dlg.line.item.id, variantId: dlg.line.variantId, optionIds: dlg.line.optionIds, note: dlg.line.note },
              }),
            )
          }
        />
      )}
      {dlg?.k === 'cancel' && (
        <ReasonDialog
          danger
          title={t('Hủy đơn {code}', { code: o.code })}
          okLabel={t('Hủy đơn')}
          busy={run.isPending}
          onClose={() => setDlg(null)}
          onOk={(reason) => run.mutate(() => api.post<OrderDto>(`/orders/${o.id}/cancel`, { reason }))}
        >
          <p className="text-sm text-slate-600">{t('Các món chưa giao sẽ bị hủy; món đã làm được ghi hao hụt. Đơn đã thu tiền sẽ hiện số tiền cần hoàn.')}</p>
        </ReasonDialog>
      )}
      {dlg?.k === 'split' && <SplitDialog o={o} busy={run.isPending} onClose={() => setDlg(null)} onOk={(items) => run.mutate(() => api.post<OrderDto>(`/orders/${o.id}/split`, { items }))} />}
      {dlg?.k === 'attach' && (
        <TablePicker title={t('Khách ngồi lại: gắn đơn vào bàn')} allowBusy busy={run.isPending} onClose={() => setDlg(null)} onPick={(tableId) => run.mutate(() => api.post<OrderDto>(`/orders/${o.id}/attach`, { tableId }))} />
      )}
    </div>
  );
}

function OrderMenu({ o, billed, onPick }: { o: OrderDto; billed: boolean; onPick: (d: Dlg) => void }) {
  const can = useApp((s) => s.can);
  const [open, setOpen] = useState(false);
  const items: { label: string; on: () => void; show: boolean; danger?: boolean; icon?: React.ReactNode }[] = [
    { label: t('Tách món sang đơn mới (trả riêng)'), on: () => onPick({ k: 'split' }), show: can('order.edit') && !billed && !!o.sessionId, icon: <Split size={14} /> },
    { label: t('Khách ngồi lại: gắn vào bàn'), on: () => onPick({ k: 'attach' }), show: can('table.manage') && !o.sessionId },
    { label: t('Hủy đơn'), on: () => onPick({ k: 'cancel' }), show: can('order.edit') && !o.openInvoiceId, danger: true, icon: <Trash2 size={14} /> },
  ].filter((x) => x.show);
  if (!items.length) return null;
  return (
    <div className="relative">
      <Button size="sm" variant="outline" onClick={() => setOpen((v) => !v)} aria-label={t('Thêm thao tác')}>
        <MoreHorizontal size={16} />
      </Button>
      {open && (
        <div className="absolute right-0 bottom-full z-20 mb-1 w-64 rounded-lg border border-slate-200 bg-white p-1 shadow-lg" onMouseLeave={() => setOpen(false)}>
          {items.map((x) => (
            <button
              key={x.label}
              className={`flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-slate-100 ${x.danger ? 'text-red-600' : ''}`}
              onClick={() => {
                setOpen(false);
                x.on();
              }}
            >
              {x.icon}
              {x.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function VoidDialog({ it, busy, onClose, onOk }: { it: OrderItemDto; busy: boolean; onClose: () => void; onOk: (qty: number, reason: string) => void }) {
  const max = it.qty - it.voidQty - it.servedQty;
  const [qty, setQty] = useState(max);
  const made = Math.max(0, it.madeQty - it.servedQty);
  return (
    <ReasonDialog danger title={t('Hủy món: {name}', { name: it.name })} okLabel={t('Hủy món')} busy={busy} onClose={onClose} onOk={(r) => onOk(qty, r)}>
      <Field label={t('Số món hủy (tối đa {n})', { n: max })}>
        <Input type="number" min={1} max={max} value={qty} onChange={(e) => setQty(Math.min(max, Math.max(1, Number(e.target.value))))} />
      </Field>
      {made > 0 && !it.noPrep && <p className="text-sm text-amber-700">{t('Đã làm {n} món: hủy phần đã làm sẽ ghi hao hụt và cần quyền hủy món đã làm.', { n: made })}</p>}
    </ReasonDialog>
  );
}

function SwapDialog({ it, line, busy, onClose, onOk }: { it: OrderItemDto; line: CartLine; busy: boolean; onClose: () => void; onOk: (qty: number, reason: string) => void }) {
  const max = it.qty - it.voidQty - it.servedQty;
  const [qty, setQty] = useState(Math.min(1, max));
  return (
    <ReasonDialog title={t('Đổi món')} okLabel={t('Đổi')} busy={busy} onClose={onClose} onOk={(r) => onOk(qty, r)}>
      <p className="text-sm">
        <b>{it.name}</b> {optText(it.variantName, it.options)} → <b>{line.item.name}</b>
      </p>
      <Field label={t('Số món đổi (tối đa {n})', { n: max })}>
        <Input type="number" min={1} max={max} value={qty} onChange={(e) => setQty(Math.min(max, Math.max(1, Number(e.target.value))))} />
      </Field>
    </ReasonDialog>
  );
}

function SplitDialog({ o, busy, onClose, onOk }: { o: OrderDto; busy: boolean; onClose: () => void; onOk: (items: { orderItemId: string; qty: number }[]) => void }) {
  const lines = o.items.filter((i) => i.qty - i.voidQty > 0);
  const [q, setQ] = useState<Record<string, number>>({});
  const picked = Object.entries(q)
    .filter(([, n]) => n > 0)
    .map(([orderItemId, qty]) => ({ orderItemId, qty }));
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Tách món sang đơn mới')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button loading={busy} disabled={!picked.length} onClick={() => onOk(picked)}>
            {t('Tách đơn')}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-slate-500">{t('Chọn số món chuyển sang đơn mới cùng bàn để khách trả riêng.')}</p>
      <div className="space-y-2">
        {lines.map((it) => {
          const max = it.qty - it.voidQty;
          return (
            <div key={it.id} className="flex items-center gap-2 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {it.name} × {max}
                </div>
                <div className="text-xs text-slate-500">{optText(it.variantName, it.options)}</div>
              </div>
              <Input className="w-20" type="number" min={0} max={max} value={q[it.id] ?? 0} onChange={(e) => setQ({ ...q, [it.id]: Math.min(max, Math.max(0, Number(e.target.value))) })} />
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
