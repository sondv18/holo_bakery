// SPDX-License-Identifier: GPL-3.0-or-later
// Hóa đơn: các lần thu (xác nhận / hủy khoản QR – chuyển khoản đang chờ), thu tiếp phần còn lại,
// hoàn tiền có lý do, hủy hóa đơn có lý do, in hóa đơn.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PAY_METHODS, PAY_METHOD_LABELS, type InvoiceDto, type PayMethod } from '@bakery/shared';
import { ArrowLeft, Printer } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtVnd } from '../lib/format.ts';
import { newKey } from '../lib/live.ts';
import { printUrl } from '../lib/print.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Field, Input, Loading, PageHeader, Select } from '../components/ui.tsx';
import { ReasonDialog, optText } from '../components/counter.tsx';
import { Row } from './Payment.tsx';

const ST: Record<InvoiceDto['status'], { label: string; color: string }> = {
  open: { label: 'Chưa thu đủ', color: 'amber' },
  paid: { label: 'Đã thanh toán', color: 'emerald' },
  void: { label: 'Đã hủy', color: 'red' },
};
const PST = { confirmed: { label: 'Đã nhận', color: 'emerald' }, pending: { label: 'Chờ xác nhận', color: 'amber' }, cancelled: { label: 'Đã hủy', color: 'slate' } } as const;

export default function Invoice() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const nav = useNavigate();
  const can = useApp((s) => s.can);
  const q = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get<InvoiceDto>(`/invoices/${id}`) });
  const [dlg, setDlg] = useState<'refund' | 'void' | null>(null);
  const [method, setMethod] = useState<PayMethod>('cash');
  const [amount, setAmount] = useState(0);
  const [refundAmt, setRefundAmt] = useState(0);
  const [key, setKey] = useState(newKey);
  const act = useMutation({
    mutationFn: (f: () => Promise<unknown>) => f(),
    onSuccess: () => {
      setDlg(null);
      setKey(newKey());
      setAmount(0);
      void qc.invalidateQueries({ queryKey: ['invoice', id] });
      void qc.invalidateQueries({ queryKey: ['order'] });
      toast(t('Đã cập nhật'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  if (q.isLoading) return <Loading />;
  const inv = q.data;
  if (!inv) return <Empty title={t('Không tìm thấy hóa đơn')} />;
  const confirmedPaid = inv.payments.filter((p) => p.status === 'confirmed').length > 0;
  const refundable = inv.paid - inv.refunded;

  return (
    <div className="space-y-4">
      <PageHeader
        back={
          <button onClick={() => nav(-1)} className="text-slate-500 hover:text-slate-800" aria-label={t('Quay lại')}>
            <ArrowLeft size={20} />
          </button>
        }
        title={
          <span className="flex items-center gap-2">
            {t('Hóa đơn {code}', { code: inv.code })} <Badge color={ST[inv.status].color}>{t(ST[inv.status].label)}</Badge>
          </span>
        }
        subtitle={`${fmtDateTime(inv.createdAt)} · ${inv.createdBy}${inv.tableNames.length ? ' · ' + inv.tableNames.join(' + ') : ''}`}
        actions={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => void printUrl(`/print/invoice/${inv.id}`)}>
              <Printer size={16} /> {t('In hóa đơn')}
            </Button>
            {inv.status !== 'void' && can('payment.refund') && refundable > 0 && (
              <Button size="sm" variant="outline" onClick={() => setDlg('refund')}>
                {t('Hoàn tiền')}
              </Button>
            )}
            {inv.status === 'open' && can('payment.process') && (
              <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setDlg('void')}>
                {t('Hủy hóa đơn')}
              </Button>
            )}
          </div>
        }
      />
      <div className="flex flex-wrap gap-2 text-sm">
        {inv.orderIds.map((oid, i) => (
          <Link key={oid} to={`/orders/${oid}`} className="rounded-lg border border-slate-200 bg-white px-3 py-1 hover:border-brand-400">
            {inv.orderCodes[i]} · #{inv.pickupNos[i]}
          </Link>
        ))}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title={t('Chi tiết')}>
          <table className="w-full text-sm">
            <tbody>
              {inv.lines.map((l, i) => (
                <tr key={i} className="border-b border-slate-100">
                  <td className="py-1.5">
                    <div className="font-medium">{l.name}</div>
                    <div className="text-xs text-slate-500">{optText(l.variantName, l.options)}</div>
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {l.qty} × {fmtVnd(l.unitPrice)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{fmtVnd(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 space-y-1 text-sm">
            <Row label={t('Tạm tính')} v={fmtVnd(inv.subtotal)} />
            {inv.discount > 0 && <Row label={`${t('Giảm giá')} (${inv.discountReason})`} v={`−${fmtVnd(inv.discount)}`} />}
            <Row label={t('Tổng')} v={fmtVnd(inv.total)} big />
            <Row label={t('Đã thu')} v={fmtVnd(inv.paid)} />
            {inv.pending > 0 && <Row label={t('Chờ xác nhận')} v={fmtVnd(inv.pending)} />}
            {inv.change > 0 && <Row label={t('Tiền thừa trả khách')} v={fmtVnd(inv.change)} />}
            {inv.refunded > 0 && <Row label={t('Đã hoàn')} v={fmtVnd(inv.refunded)} />}
            {inv.due > 0 && <Row label={t('Còn phải thu')} v={fmtVnd(inv.due)} big />}
          </div>
          {inv.note && <p className="mt-2 text-sm text-slate-500">{inv.note}</p>}
        </Card>
        <div className="space-y-4">
          <Card title={t('Các lần thu')}>
            {inv.payments.length === 0 ? (
              <p className="text-sm text-slate-400">{t('Chưa thu')}</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {inv.payments.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                    <span className="w-28 font-medium">{t(PAY_METHOD_LABELS[p.method])}</span>
                    <span className="tabular-nums">{fmtVnd(p.amount)}</span>
                    {p.tendered > p.amount && <span className="text-xs text-slate-400">({t('khách đưa')} {fmtVnd(p.tendered)})</span>}
                    <Badge color={PST[p.status].color}>{t(PST[p.status].label)}</Badge>
                    <span className="text-xs text-slate-400">{fmtDateTime(p.createdAt)}</span>
                    {p.status === 'pending' && can('payment.process') && (
                      <span className="ml-auto flex gap-1">
                        <Button size="xs" loading={act.isPending} onClick={() => act.mutate(() => api.post(`/payments/${p.id}/confirm`))}>
                          {t('Tiền đã về')}
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => act.mutate(() => api.post(`/payments/${p.id}/cancel`))}>
                          {t('Hủy')}
                        </Button>
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
            {inv.refunds.length > 0 && (
              <div className="mt-3 border-t border-slate-100 pt-2 text-sm">
                {inv.refunds.map((r, i) => (
                  <div key={i} className="text-red-700">
                    {t('Hoàn')} {fmtVnd(r.amount)} · {t(PAY_METHOD_LABELS[r.method])} · {r.reason} · {fmtDateTime(r.createdAt)}
                  </div>
                ))}
              </div>
            )}
          </Card>
          {inv.status === 'open' && inv.due > 0 && can('payment.process') && (
            <Card title={t('Thu tiếp')}>
              <div className="flex flex-wrap items-end gap-2">
                <Field label={t('Phương thức')} className="w-36">
                  <Select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
                    {PAY_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {t(PAY_METHOD_LABELS[m])}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('Số tiền')} className="flex-1">
                  <Input type="number" min={0} value={amount || inv.due} onChange={(e) => setAmount(Math.max(0, Math.round(Number(e.target.value))))} />
                </Field>
                <Button
                  loading={act.isPending}
                  onClick={() => act.mutate(() => api.post(`/invoices/${inv.id}/payments`, { clientKey: key, method, amount: amount || inv.due, confirmed: method === 'cash' || method === 'card', ref: '' }))}
                >
                  {t('Thu')}
                </Button>
              </div>
            </Card>
          )}
        </div>
      </div>
      {dlg === 'refund' && (
        <ReasonDialog title={t('Hoàn tiền')} okLabel={t('Hoàn tiền')} busy={act.isPending} onClose={() => setDlg(null)} onOk={(reason) => act.mutate(() => api.post(`/invoices/${inv.id}/refund`, { clientKey: key, amount: refundAmt || refundable, method, reason }))}>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('Số tiền (tối đa {v})', { v: fmtVnd(refundable) })}>
              <Input type="number" min={1} max={refundable} value={refundAmt || refundable} onChange={(e) => setRefundAmt(Math.min(refundable, Math.max(0, Math.round(Number(e.target.value)))))} />
            </Field>
            <Field label={t('Hoàn bằng')}>
              <Select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
                {PAY_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {t(PAY_METHOD_LABELS[m])}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </ReasonDialog>
      )}
      {dlg === 'void' && (
        <ReasonDialog danger title={t('Hủy hóa đơn {code}', { code: inv.code })} okLabel={t('Hủy hóa đơn')} busy={act.isPending} onClose={() => setDlg(null)} onOk={(reason) => act.mutate(() => api.post(`/invoices/${inv.id}/void`, { reason }))}>
          {confirmedPaid && <p className="text-sm text-amber-700">{t('Hóa đơn đã có khoản thu: cần hoàn tiền trước khi hủy.')}</p>}
        </ReasonDialog>
      )}
    </div>
  );
}
