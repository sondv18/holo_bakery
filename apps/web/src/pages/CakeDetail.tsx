// SPDX-License-Identifier: GPL-3.0-or-later
// Chi tiết đơn đặt bánh: duyệt mẫu, thu cọc, theo dõi lệnh sản xuất từng dòng, đổi mẫu, làm lại, đi giao,
// giao bánh thu nốt tiền, hủy đơn xử lý cọc; lịch sử thao tác có người, giờ, lý do.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CAKE_CHANNEL_LABELS, DESIGN_STATUS_LABELS, FULFIL_LABELS, PAY_METHODS, PAY_METHOD_LABELS, type CakeOrderDto, type PayMethod } from '@bakery/shared';
import { CheckCircle2, Pencil, Printer, RotateCcw, Truck, Wallet, XCircle } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtMinus, fmtVnd } from '../lib/format.ts';
import { newKey } from '../lib/live.ts';
import { printUrl } from '../lib/print.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Field, Input, Loading, Modal, PageHeader, Select } from '../components/ui.tsx';
import { CakeBadge, LateBadge, PayDialog, StageBadge, imageUrl } from '../components/bakery.tsx';
import { ReasonDialog } from '../components/counter.tsx';

const ACTION_LABELS: Record<string, string> = {
  create: 'Nhận đơn',
  edit: 'Sửa đơn',
  design_change: 'Đổi mẫu',
  design_approve: 'Khách duyệt mẫu',
  pay: 'Thu tiền',
  dispatch: 'Đi giao',
  deliver: 'Giao bánh',
  cancel: 'Hủy đơn',
  remake: 'Làm lại',
};
const PAY_KIND: Record<string, string> = { deposit: 'Cọc / thu trước', balance: 'Thu khi giao', refund: 'Hoàn tiền' };

export default function CakeDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const can = useApp((s) => s.can);
  const q = useQuery({ queryKey: ['cake', id], queryFn: () => api.get<CakeOrderDto>(`/cakes/${id}`) });
  const [dlg, setDlg] = useState<null | 'pay' | 'deliver' | 'cancel' | { remake: string }>(null);
  const done = (o: CakeOrderDto) => {
    qc.setQueryData(['cake', id], o);
    void qc.invalidateQueries({ queryKey: ['cakes'] });
    setDlg(null);
  };
  const act = useMutation({
    mutationFn: ({ url, body }: { url: string; body?: unknown }) => api.post<CakeOrderDto>(`/cakes/${id}${url}`, body ?? {}),
    onSuccess: (o) => {
      done(o);
      toast(t('Đã lưu'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  if (!q.data) return <Loading />;
  const o = q.data;
  const closed = o.status === 'delivered' || o.status === 'cancelled';
  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {o.code} <CakeBadge s={o.status} /> <Badge color={o.designStatus === 'approved' ? 'emerald' : 'amber'}>{t(DESIGN_STATUS_LABELS[o.designStatus])}</Badge> {o.late && <LateBadge />}
          </span>
        }
        subtitle={t('Nhận bánh {time} · {how}', { time: fmtDateTime(o.pickupAt), how: t(FULFIL_LABELS[o.fulfil]) })}
        back={<Button size="sm" variant="ghost" onClick={() => nav('/cakes')}>{t('Danh sách')}</Button>}
        actions={
          <div className="flex flex-wrap gap-2" data-tour="cake-actions">
            <Button size="sm" variant="outline" onClick={() => void printUrl(`/print/cake/${o.id}`)}>
              <Printer size={16} /> {t('In phiếu')}
            </Button>
            {!closed && o.status !== 'delivering' && can('cake.edit') && (
              <Button size="sm" variant="outline" onClick={() => nav(`/cakes/${o.id}/edit`)}>
                <Pencil size={16} /> {t('Sửa / đổi mẫu')}
              </Button>
            )}
            {!closed && o.designStatus === 'pending' && can('cake.create') && (
              <Button size="sm" variant="outline" loading={act.isPending} onClick={() => act.mutate({ url: '/approve', body: { note: '' } })}>
                <CheckCircle2 size={16} /> {t('Khách đã duyệt mẫu')}
              </Button>
            )}
            {!closed && o.due > 0 && can('payment.process') && (
              <Button size="sm" variant="outline" onClick={() => setDlg('pay')}>
                <Wallet size={16} /> {o.paid < o.depositRequired ? t('Thu cọc') : t('Thu thêm')}
              </Button>
            )}
            {o.status === 'ready' && o.fulfil === 'delivery' && can('cake.deliver') && (
              <Button size="sm" variant="outline" loading={act.isPending} onClick={() => act.mutate({ url: '/dispatch' })}>
                <Truck size={16} /> {t('Đi giao')}
              </Button>
            )}
            {(o.status === 'ready' || o.status === 'delivering') && can('cake.deliver') && (
              <Button size="sm" onClick={() => setDlg('deliver')}>
                <CheckCircle2 size={16} /> {t('Giao bánh')}
              </Button>
            )}
            {!closed && can('cake.cancel') && (
              <Button size="sm" variant="danger" onClick={() => setDlg('cancel')}>
                <XCircle size={16} /> {t('Hủy đơn')}
              </Button>
            )}
          </div>
        }
      />
      {o.status === 'new' && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          {o.designStatus !== 'approved' ? t('Chờ khách duyệt mẫu. ') : ''}
          {o.paid < o.depositRequired ? t('Cần thu cọc {v}. ', { v: fmtVnd(o.depositRequired - o.paid) }) : ''}
          {t('Đủ điều kiện thì phần mềm tự lập lệnh sản xuất.')}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={t('Khách')} className="lg:col-span-1">
          <dl className="space-y-1 text-sm">
            <Row k={t('Tên')} v={o.customerName} />
            <Row k={t('Điện thoại')} v={o.customerPhone} />
            <Row k={t('Kênh')} v={t(CAKE_CHANNEL_LABELS[o.channel])} />
            {o.fulfil === 'delivery' && <Row k={t('Địa chỉ')} v={o.address} />}
            {o.allergyNote && <Row k={t('Dị ứng khách khai báo')} v={<span className="font-semibold text-red-600">{o.allergyNote}</span>} />}
            {o.note && <Row k={t('Ghi chú')} v={o.note} />}
            <Row k={t('Người nhận đơn')} v={o.createdBy} />
            <Row k={t('Mẫu phiên bản')} v={String(o.version)} />
          </dl>
        </Card>
        <Card title={t('Bánh đặt')} className="lg:col-span-2">
          <div className="space-y-3">
            {o.items.map((it) => (
              <div key={it.id} className="flex gap-3 rounded-lg border border-slate-200 p-3">
                {it.imageId ? (
                  <a href={imageUrl(it.imageId)} target="_blank" rel="noreferrer">
                    <img src={imageUrl(it.imageId)} alt={t('Ảnh mẫu')} className="h-20 w-20 rounded-md object-cover" />
                  </a>
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center rounded-md bg-slate-100 text-xs text-slate-400">{t('Không ảnh')}</div>
                )}
                <div className="min-w-0 flex-1 text-sm">
                  <div className="font-semibold">
                    {it.name} {it.variantName} × {it.qty}
                  </div>
                  <div className="text-slate-500">{it.options.map((x) => x.name).join(', ')}</div>
                  {it.inscription && <div>{t('Chữ: {s}', { s: it.inscription })}</div>}
                  {it.designNote && <div className="text-slate-600">{it.designNote}</div>}
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    {it.batches.map((b) => (
                      <Link key={b.id} to={`/production?batch=${b.id}`} className="flex items-center gap-1 text-xs text-slate-500 hover:underline">
                        {b.code} <StageBadge s={b.stage} />
                      </Link>
                    ))}
                    {['confirmed', 'producing', 'ready', 'delivering'].includes(o.status) && can('cake.cancel') && (
                      <Button size="xs" variant="ghost" onClick={() => setDlg({ remake: it.id })}>
                        <RotateCcw size={14} /> {t('Làm lại')}
                      </Button>
                    )}
                  </div>
                </div>
                <div className="text-right text-sm font-semibold tabular-nums">{fmtVnd(it.amount)}</div>
              </div>
            ))}
          </div>
        </Card>
        <Card title={t('Tiền')}>
          <dl className="space-y-1 text-sm">
            <Row k={t('Tiền bánh')} v={fmtVnd(o.subtotal)} />
            {o.deliveryFee > 0 && <Row k={t('Phí giao')} v={fmtVnd(o.deliveryFee)} />}
            {o.discount > 0 && <Row k={t('Giảm giá ({r})', { r: o.discountReason })} v={fmtMinus(o.discount)} />}
            <Row k={t('Tổng')} v={<b>{fmtVnd(o.total)}</b>} />
            <Row k={t('Cọc cần thu')} v={fmtVnd(o.depositRequired)} />
            <Row k={t('Đã thu')} v={fmtVnd(o.paid)} />
            {o.forfeited > 0 && <Row k={t('Cọc giữ lại khi hủy')} v={fmtVnd(o.forfeited)} />}
            <Row k={t('Còn lại')} v={<b>{fmtVnd(o.due)}</b>} />
            {can('report.view') && <Row k={t('Giá vốn nguyên liệu')} v={fmtVnd(o.materialCost)} />}
          </dl>
          {o.payments.length > 0 && (
            <ul className="mt-3 space-y-1 border-t border-slate-100 pt-2 text-xs text-slate-500">
              {o.payments.map((p) => (
                <li key={p.id} className="flex justify-between gap-2">
                  <span>
                    {fmtDateTime(p.createdAt)} · {t(PAY_KIND[p.kind] ?? p.kind)} · {t(PAY_METHOD_LABELS[p.method as PayMethod] ?? p.method)} {p.user && `· ${p.user}`}
                  </span>
                  <span className="tabular-nums">{p.kind === 'refund' ? fmtMinus(p.amount) : fmtVnd(p.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('Lịch sử')} className="lg:col-span-2">
          <ul className="space-y-1 text-sm">
            {o.events.map((e, i) => (
              <li key={i} className="flex flex-wrap gap-x-2 text-slate-600">
                <span className="tabular-nums text-slate-400">{fmtDateTime(e.createdAt)}</span>
                <span className="font-medium text-slate-700">{t(ACTION_LABELS[e.action] ?? e.action)}</span>
                {e.user && <span>· {e.user}</span>}
                {e.reason && <span>· {e.reason}</span>}
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {dlg === 'pay' && (
        <PayDialog
          title={t('Thu tiền đơn {code}', { code: o.code })}
          suggest={Math.max(0, Math.min(o.due, o.depositRequired - o.paid > 0 ? o.depositRequired - o.paid : o.due))}
          max={o.due}
          busy={act.isPending}
          onClose={() => setDlg(null)}
          onOk={(p) => act.mutate({ url: '/payments', body: { clientKey: newKey(), ...p } })}
        />
      )}
      {dlg === 'deliver' && <DeliverDialog o={o} onClose={() => setDlg(null)} onDone={done} />}
      {dlg === 'cancel' && <CancelDialog o={o} onClose={() => setDlg(null)} onDone={done} />}
      {dlg && typeof dlg === 'object' && (
        <ReasonDialog
          title={t('Làm lại bánh')}
          okLabel={t('Làm lại')}
          busy={act.isPending}
          onClose={() => setDlg(null)}
          onOk={(reason) => act.mutate({ url: '/remake', body: { clientKey: newKey(), cakeItemId: dlg.remake, reason } })}
        >
          <p className="text-sm text-slate-500">{t('Lệnh cũ chuyển hủy, chi phí nguyên liệu vẫn tính vào đơn; phần mềm lập lệnh mới.')}</p>
        </ReasonDialog>
      )}
    </div>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-500">{k}</dt>
      <dd className="text-right">{v}</dd>
    </div>
  );
}

function DeliverDialog({ o, onClose, onDone }: { o: CakeOrderDto; onClose: () => void; onDone: (o: CakeOrderDto) => void }) {
  const [method, setMethod] = useState<PayMethod>('cash');
  const [receiver, setReceiver] = useState(o.customerName);
  const [clientKey] = useState(newKey);
  const m = useMutation({
    mutationFn: () => api.post<CakeOrderDto>(`/cakes/${o.id}/deliver`, { clientKey, receiver, payments: o.due > 0 ? [{ method, amount: o.due }] : [] }),
    onSuccess: (x) => {
      onDone(x);
      toast(t('Đã giao bánh'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Giao bánh {code}', { code: o.code })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Đóng')}
          </Button>
          <Button loading={m.isPending} onClick={() => m.mutate()}>
            {o.due > 0 ? t('Thu {v} và giao', { v: fmtVnd(o.due) }) : t('Xác nhận đã giao')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {o.due > 0 && (
          <Field label={t('Thu nốt {v} bằng', { v: fmtVnd(o.due) })}>
            <Select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
              {PAY_METHODS.map((x) => (
                <option key={x} value={x}>
                  {t(PAY_METHOD_LABELS[x])}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label={t('Người nhận')}>
          <Input value={receiver} onChange={(e) => setReceiver(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function CancelDialog({ o, onClose, onDone }: { o: CakeOrderDto; onClose: () => void; onDone: (o: CakeOrderDto) => void }) {
  const can = useApp((s) => s.can);
  const [reason, setReason] = useState('');
  const [deposit, setDeposit] = useState<'forfeit' | 'refund'>('forfeit');
  const [refundAmount, setRefund] = useState(o.paid);
  const [refundMethod, setMethod] = useState<PayMethod>('cash');
  const [clientKey] = useState(newKey);
  const m = useMutation({
    mutationFn: () => api.post<CakeOrderDto>(`/cakes/${o.id}/cancel`, { clientKey, reason, deposit, refundAmount, refundMethod }),
    onSuccess: (x) => {
      onDone(x);
      toast(t('Đã hủy đơn'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Hủy đơn {code}', { code: o.code })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Đóng')}
          </Button>
          <Button variant="danger" loading={m.isPending} disabled={!reason.trim()} onClick={() => m.mutate()}>
            {t('Hủy đơn')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('Lý do hủy')}>
          <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {o.paid > 0 && (
          <>
            <Field label={t('Tiền đã thu {v}', { v: fmtVnd(o.paid) })}>
              <Select value={deposit} onChange={(e) => setDeposit(e.target.value as 'forfeit' | 'refund')}>
                <option value="forfeit">{t('Giữ cọc theo chính sách')}</option>
                {can('payment.refund') && <option value="refund">{t('Hoàn tiền cho khách')}</option>}
              </Select>
            </Field>
            {deposit === 'refund' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('Số tiền hoàn')}>
                  <Input type="number" min={0} max={o.paid} value={refundAmount} onChange={(e) => setRefund(Number(e.target.value))} />
                </Field>
                <Field label={t('Hoàn bằng')}>
                  <Select value={refundMethod} onChange={(e) => setMethod(e.target.value as PayMethod)}>
                    {PAY_METHODS.map((x) => (
                      <option key={x} value={x}>
                        {t(PAY_METHOD_LABELS[x])}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            )}
          </>
        )}
        <p className="text-xs text-slate-500">{t('Lệnh sản xuất chưa xong bị hủy; nguyên liệu đã xuất tính vào hao hụt.')}</p>
      </div>
    </Modal>
  );
}
