// SPDX-License-Identifier: GPL-3.0-or-later
// Phiên ngồi bàn: một phiên có thể có nhiều đơn (khách trả riêng — BR-19). Gọi thêm vào đơn đang chọn
// (đơn đã thanh toán thì tự tạo đơn bổ sung — BR-03), chuyển / ghép bàn, gộp đơn, thanh toán, đóng bàn.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MenuItemDto, OrderDto, SessionDto } from '@bakery/shared';
import { ArrowLeft, CreditCard, Plus, Send } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtVnd } from '../lib/format.ts';
import { newKey } from '../lib/live.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Loading, Modal, PageHeader, Select, cx } from '../components/ui.tsx';
import { Cart, MenuGrid, OptionDialog, PayBadge, ReasonDialog, TablePicker, linePrice, needsDialog, toInput, type CartLine } from '../components/counter.tsx';
import { OrderPanel } from '../components/OrderPanel.tsx';

type Dlg = 'move' | 'merge' | 'close' | 'mergeOrder' | null;

export default function TableSession() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const nav = useNavigate();
  const can = useApp((s) => s.can);
  const q = useQuery({ queryKey: ['session', id], queryFn: () => api.get<SessionDto>(`/sessions/${id}`) });
  const [active, setActive] = useState<string>('');
  const [lines, setLines] = useState<CartLine[]>([]);
  const [pick, setPick] = useState<{ item: MenuItemDto; line?: CartLine } | null>(null);
  const [key, setKey] = useState(newKey);
  const [dlg, setDlg] = useState<Dlg>(null);
  const [newOrder, setNewOrder] = useState(false);

  const s = q.data;
  const orders = s?.orders ?? [];
  const live = orders.filter((o) => o.status !== 'cancelled');
  const cur = newOrder ? undefined : (orders.find((o) => o.id === active) ?? live[live.length - 1] ?? orders[orders.length - 1]);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['session', id] });
    void qc.invalidateQueries({ queryKey: ['map'] });
  };

  const send = useMutation({
    mutationFn: () =>
      cur && cur.status !== 'cancelled'
        ? api.post<OrderDto>(`/orders/${cur.id}/items`, { clientKey: key, items: lines.map(toInput) })
        : api.post<OrderDto>('/orders', { clientKey: key, serviceMode: 'tai_ban', sessionId: id, items: lines.map(toInput) }),
    onSuccess: (o) => {
      setLines([]);
      setKey(newKey());
      setNewOrder(false);
      setActive(o.id);
      refresh();
      toast(cur && o.id !== cur.id ? t('Đơn đã thanh toán: đã tạo đơn bổ sung {code}', { code: o.code }) : t('Đã gửi chuẩn bị'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const act = useMutation({
    mutationFn: (f: () => Promise<unknown>) => f(),
    onSuccess: () => {
      setDlg(null);
      refresh();
      toast(t('Đã cập nhật'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const close = useMutation({
    mutationFn: (b: { force: boolean; reason: string }) => api.post(`/sessions/${id}/close`, b),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['map'] });
      toast(t('Đã đóng bàn'));
      nav('/map');
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });

  if (q.isLoading) return <Loading />;
  if (!s) return <Empty title={t('Không tìm thấy phiên bàn')} />;
  const closed = s.status === 'closed';
  const unpaidOrders = live.filter((o) => o.total > 0 && (o.payStatus === 'unpaid' || o.payStatus === 'partial') && !o.openInvoiceId);
  const total = lines.reduce((n, l) => n + linePrice(l) * l.qty, 0);
  const add = (it: MenuItemDto) => {
    if (needsDialog(it)) return setPick({ item: it });
    setLines((x) => {
      const same = x.find((l) => l.item.id === it.id && !l.note && l.optionIds.length === 0);
      if (same) return x.map((l) => (l === same ? { ...l, qty: l.qty + 1 } : l));
      return [...x, { key: newKey(), item: it, variantId: it.variants[0]?.id, optionIds: [], qty: 1, note: '' }];
    });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        back={
          <Link to="/map" className="text-slate-500 hover:text-slate-800">
            <ArrowLeft size={20} />
          </Link>
        }
        title={
          <span className="flex items-center gap-2">
            {s.tables.map((x) => x.name).join(' + ')}
            <Badge color={closed ? 'slate' : s.status === 'paying' ? 'amber' : 'brand'}>{closed ? t('Đã đóng') : s.status === 'paying' ? t('Chờ thanh toán') : t('Đang phục vụ')}</Badge>
          </span>
        }
        subtitle={`${s.code} · ${s.guests ? t('{n} khách', { n: s.guests }) + ' · ' : ''}${t('Mở lúc')} ${fmtDateTime(s.openedAt)} · ${t('Tổng')} ${fmtVnd(s.total)}${s.unpaid ? ` · ${t('Chưa trả')} ${fmtVnd(s.unpaid)}` : ''}`}
        actions={
          !closed && (
            <div className="flex flex-wrap gap-2">
              {can('table.manage') && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setDlg('move')}>
                    {t('Chuyển bàn')}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setDlg('merge')}>
                    {t('Ghép bàn')}
                  </Button>
                </>
              )}
              {s.status === 'open' && (
                <Button size="sm" variant="outline" onClick={() => act.mutate(() => api.post(`/sessions/${id}/bill`, { requested: true }))}>
                  {t('Khách gọi thanh toán')}
                </Button>
              )}
              {can('payment.process') && unpaidOrders.length > 0 && (
                <Button size="sm" onClick={() => nav(`/pay?orders=${unpaidOrders.map((o) => o.id).join(',')}`)}>
                  <CreditCard size={16} /> {t('Thanh toán cả bàn')}
                </Button>
              )}
              {can('table.manage') && (
                <Button size="sm" variant="ghost" onClick={() => (s.unpaid > 0 ? setDlg('close') : close.mutate({ force: false, reason: '' }))} loading={close.isPending}>
                  {t('Đóng bàn')}
                </Button>
              )}
            </div>
          )
        }
      />

      <div className="grid gap-4 xl:grid-cols-[1fr_520px]">
        {!closed && can('order.create') ? (
          <div className="space-y-3">
            <MenuGrid onPick={add} />
          </div>
        ) : (
          <div />
        )}
        <div className="space-y-4">
          {!closed && can('order.create') && (
            <Card title={cur ? t('Gọi thêm vào {code}', { code: cur.code }) : t('Đơn mới cho bàn')}>
              <Cart lines={lines} setLines={setLines} onEdit={(l) => setPick({ item: l.item, line: l })} />
              <div className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3">
                <span className="mr-auto text-xl font-bold tabular-nums text-brand-700">{fmtVnd(total)}</span>
                <Button disabled={!lines.length} loading={send.isPending} onClick={() => send.mutate()}>
                  <Send size={16} /> {t('Gửi chuẩn bị')}
                </Button>
              </div>
            </Card>
          )}

          <div className="flex flex-wrap items-center gap-1">
            {orders.map((o) => (
              <button
                key={o.id}
                onClick={() => {
                  setNewOrder(false);
                  setActive(o.id);
                }}
                className={cx('flex items-center gap-1 rounded-lg border px-3 py-1.5 text-sm', cur?.id === o.id ? 'border-brand-600 bg-brand-50 font-semibold' : 'border-slate-200 bg-white', o.status === 'cancelled' && 'opacity-50')}
              >
                {o.code} <PayBadge s={o.payStatus} />
              </button>
            ))}
            {!closed && can('order.create') && (
              <button onClick={() => setNewOrder(true)} className={cx('flex items-center gap-1 rounded-lg border border-dashed px-3 py-1.5 text-sm', newOrder ? 'border-brand-600 text-brand-700' : 'border-slate-300 text-slate-500')}>
                <Plus size={14} /> {t('Đơn riêng')}
              </button>
            )}
            {cur && !closed && can('order.edit') && live.filter((o) => o.id !== cur.id && o.payStatus === 'unpaid' && !o.openInvoiceId).length > 0 && cur.payStatus === 'unpaid' && !cur.openInvoiceId && (
              <Button size="xs" variant="ghost" className="ml-auto" onClick={() => setDlg('mergeOrder')}>
                {t('Gộp đơn khác vào đơn này')}
              </Button>
            )}
          </div>
          {newOrder ? (
            <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-500">{t('Món chọn ở trên sẽ vào một đơn mới cùng bàn, thanh toán riêng.')}</p>
          ) : cur ? (
            <Card>
              <OrderPanel order={cur} onChanged={(o) => setActive(o.id)} />
            </Card>
          ) : (
            <Empty title={t('Bàn chưa gọi đồ')} />
          )}
        </div>
      </div>

      {pick && (
        <OptionDialog
          item={pick.item}
          initial={pick.line}
          okLabel={pick.line ? t('Lưu') : undefined}
          onClose={() => setPick(null)}
          onOk={(l) => {
            setLines((x) => (pick.line ? x.map((y) => (y.key === pick.line!.key ? l : y)) : [...x, l]));
            setPick(null);
          }}
        />
      )}
      {dlg === 'move' && <TablePicker title={t('Chuyển sang bàn')} busy={act.isPending} onClose={() => setDlg(null)} onPick={(tableId) => act.mutate(() => api.post(`/sessions/${id}/move`, { tableId }))} />}
      {dlg === 'merge' && <TablePicker title={t('Ghép thêm bàn trống vào phiên')} busy={act.isPending} onClose={() => setDlg(null)} onPick={(tableId) => act.mutate(() => api.post(`/sessions/${id}/merge`, { tableId }))} />}
      {dlg === 'mergeOrder' && cur && (
        <MergeOrderDialog
          into={cur}
          from={live.filter((o) => o.id !== cur.id && o.payStatus === 'unpaid' && !o.openInvoiceId)}
          busy={act.isPending}
          onClose={() => setDlg(null)}
          onOk={(fromOrderId) => act.mutate(() => api.post(`/orders/${cur.id}/merge`, { fromOrderId }))}
        />
      )}
      {dlg === 'close' && (
        <ReasonDialog
          danger
          title={t('Đóng bàn khi còn {v} chưa thanh toán', { v: fmtVnd(s.unpaid) })}
          okLabel={t('Vẫn đóng bàn')}
          busy={close.isPending}
          onClose={() => setDlg(null)}
          onOk={(reason) => close.mutate({ force: true, reason })}
        >
          <p className="text-sm text-slate-600">{t('Khoản chưa thu sẽ được ghi vào nhật ký kèm lý do. Cần quyền hủy món đã làm.')}</p>
        </ReasonDialog>
      )}
    </div>
  );
}

function MergeOrderDialog({ into, from, busy, onClose, onOk }: { into: OrderDto; from: OrderDto[]; busy: boolean; onClose: () => void; onOk: (id: string) => void }) {
  const [pick, setPick] = useState(from[0]?.id ?? '');
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Gộp vào đơn {code}', { code: into.code })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button loading={busy} disabled={!pick} onClick={() => onOk(pick)}>
            {t('Gộp đơn')}
          </Button>
        </>
      }
    >
      <Select value={pick} onChange={(e) => setPick(e.target.value)}>
        {from.map((o) => (
          <option key={o.id} value={o.id}>
            {o.code} · {fmtVnd(o.total)}
          </option>
        ))}
      </Select>
    </Modal>
  );
}
