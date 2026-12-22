// SPDX-License-Identifier: GPL-3.0-or-later
// Ca làm & đối soát: mở ca với tiền đầu ca; trong ca xem tiền mặt dự kiến, chuyển khoản / QR / thẻ,
// khoản QR – chuyển khoản chờ xác nhận; đóng ca với tiền đếm thực tế và chênh lệch (BR-17: cảnh báo
// còn khoản chờ xác nhận hoặc đơn chưa giao).
import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PAY_METHOD_LABELS, type PayMethod, type ShiftDto } from '@bakery/shared';
import { api, ApiError, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtMinus, fmtVnd } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader } from '../components/ui.tsx';

interface Pending {
  id: string;
  invoiceId: string;
  invoiceCode: string;
  method: PayMethod;
  amount: number;
  ref: string;
  createdAt: number;
}

export default function Shift() {
  const qc = useQueryClient();
  const can = useApp((s) => s.can);
  const cur = useQuery({ queryKey: ['shift', 'current'], queryFn: () => api.get<{ shift: ShiftDto | null }>('/shifts/current'), refetchInterval: 30_000 });
  const hist = useQuery({ queryKey: ['shift', 'list'], queryFn: () => api.get<ShiftDto[]>('/shifts') });
  const pend = useQuery({ queryKey: ['pending-payments'], queryFn: () => api.get<Pending[]>('/payments/pending'), enabled: can('payment.process') });
  const [opening, setOpening] = useState(0);
  const [counted, setCounted] = useState<number | ''>('');
  const [note, setNote] = useState('');
  const [warn, setWarn] = useState('');
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['shift'] });
    void qc.invalidateQueries({ queryKey: ['pending-payments'] });
  };
  const open = useMutation({
    mutationFn: () => api.post('/shifts/open', { openingCash: opening }),
    onSuccess: () => {
      refresh();
      toast(t('Đã mở ca'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const close = useMutation({
    mutationFn: (force: boolean) => api.post<ShiftDto>('/shifts/close', { countedCash: Number(counted) || 0, note, force }),
    onSuccess: (s) => {
      setWarn('');
      setCounted('');
      setNote('');
      refresh();
      toast(t('Đã đóng ca · chênh lệch {v}', { v: fmtVnd(s.diff ?? 0) }));
    },
    onError: (e) => (e instanceof ApiError && e.code === 'SHIFT_PENDING' ? setWarn(errMsg(e)) : toast(errMsg(e), 'error')),
  });
  const pay = useMutation({
    mutationFn: ({ id, ok }: { id: string; ok: boolean }) => api.post(`/payments/${id}/${ok ? 'confirm' : 'cancel'}`),
    onSuccess: () => {
      refresh();
      toast(t('Đã cập nhật'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });

  if (cur.isLoading) return <Loading />;
  const s = cur.data?.shift;
  const sum = s?.summary;
  return (
    <div className="space-y-4">
      <PageHeader title={t('Ca & đối soát')} subtitle={s ? `${s.code} · ${t('mở lúc')} ${fmtDateTime(s.openedAt)} · ${s.openedBy}` : t('Chưa mở ca')} />
      {!s ? (
        <div data-tour="shift-open">
        <Card title={t('Mở ca')}>
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('Tiền mặt đầu ca')}>
              <Input type="number" min={0} value={opening || ''} onChange={(e) => setOpening(Math.max(0, Math.round(Number(e.target.value))))} />
            </Field>
            <Button loading={open.isPending} onClick={() => open.mutate()}>
              {t('Mở ca')}
            </Button>
          </div>
        </Card>
        </div>
      ) : (
        sum && (
          <div className="grid items-start gap-4 lg:grid-cols-2" data-tour="shift-current">
            <Card title={t('Trong ca')}>
              <L a={t('Tiền mặt đầu ca')} b={fmtVnd(s.openingCash)} />
              <L a={t('Thu tiền mặt')} b={fmtVnd(sum.cashIn)} />
              <L a={t('Hoàn tiền mặt')} b={fmtMinus(sum.cashRefund)} />
              <L a={t('Tiền mặt dự kiến trong két')} b={fmtVnd(sum.expectedCash)} big />
              <L a={t('Chuyển khoản')} b={fmtVnd(sum.transfer)} />
              <L a={t('Quét QR')} b={fmtVnd(sum.qr)} />
              <L a={t('Thẻ')} b={fmtVnd(sum.card)} />
              <L a={t('Doanh thu ca')} b={fmtVnd(sum.revenue)} big />
              {(sum.cakeIn > 0 || sum.cakeRefund > 0) && <L a={t('Đơn đặt bánh: thu · hoàn')} b={`${fmtVnd(sum.cakeIn)} · ${fmtMinus(sum.cakeRefund)}`} />}
              <L a={t('Số hóa đơn · giảm giá')} b={`${sum.invoices} · ${fmtVnd(sum.discount)}`} />
              <div className="mt-2 flex flex-wrap gap-2">
                {sum.pendingCount > 0 && <Badge color="amber">{t('{n} khoản chờ xác nhận', { n: sum.pendingCount })}</Badge>}
                {sum.unhandedOrders > 0 && <Badge color="amber">{t('{n} đơn chưa giao', { n: sum.unhandedOrders })}</Badge>}
                {sum.unpaidOrders > 0 && <Badge color="red">{t('{n} đơn chưa thanh toán', { n: sum.unpaidOrders })}</Badge>}
              </div>
            </Card>
            <Card title={t('Đóng ca')}>
              <div className="space-y-2">
                <Field label={t('Tiền mặt đếm thực tế')}>
                  <Input type="number" min={0} value={counted} onChange={(e) => setCounted(e.target.value === '' ? '' : Math.max(0, Math.round(Number(e.target.value))))} />
                </Field>
                {counted !== '' && (
                  <L a={t('Chênh lệch')} b={fmtVnd(Number(counted) - sum.expectedCash)} big />
                )}
                <Field label={t('Ghi chú')}>
                  <Input value={note} onChange={(e) => setNote(e.target.value)} />
                </Field>
                <Button disabled={counted === ''} loading={close.isPending} onClick={() => close.mutate(false)}>
                  {t('Đóng ca')}
                </Button>
              </div>
            </Card>
          </div>
        )
      )}
      {can('payment.process') && (pend.data?.length ?? 0) > 0 && (
        <Card title={t('QR / chuyển khoản chờ xác nhận tiền về')}>
          <div className="divide-y divide-slate-100">
            {pend.data!.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <Link to={`/invoice/${p.invoiceId}`} className="font-medium text-brand-700 hover:underline">
                  {p.invoiceCode}
                </Link>
                <span>{t(PAY_METHOD_LABELS[p.method])}</span>
                <span className="font-semibold tabular-nums">{fmtVnd(p.amount)}</span>
                <span className="text-xs text-slate-400">{fmtDateTime(p.createdAt)}</span>
                <span className="ml-auto flex gap-1">
                  <Button size="xs" disabled={pay.isPending} onClick={() => pay.mutate({ id: p.id, ok: true })}>
                    {t('Tiền đã về')}
                  </Button>
                  <Button size="xs" variant="ghost" disabled={pay.isPending} onClick={() => pay.mutate({ id: p.id, ok: false })}>
                    {t('Hủy')}
                  </Button>
                </span>
              </div>
            ))}
          </div>
        </Card>
      )}
      <div data-tour="shift-history">
      <Card title={t('Các ca trước')}>
        {!hist.data ? (
          <Loading />
        ) : hist.data.filter((x) => x.status === 'closed').length === 0 ? (
          <Empty title={t('Chưa có ca nào đóng')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="py-1 font-medium">{t('Ca')}</th>
                  <th className="py-1 font-medium">{t('Mở')}</th>
                  <th className="py-1 font-medium">{t('Đóng')}</th>
                  <th className="py-1 text-right font-medium">{t('Doanh thu')}</th>
                  <th className="py-1 text-right font-medium">{t('Dự kiến')}</th>
                  <th className="py-1 text-right font-medium">{t('Thực đếm')}</th>
                  <th className="py-1 text-right font-medium">{t('Chênh lệch')}</th>
                </tr>
              </thead>
              <tbody>
                {hist.data
                  .filter((x) => x.status === 'closed')
                  .map((x) => (
                    <tr key={x.id} className="border-t border-slate-100">
                      <td className="py-1.5">{x.code}</td>
                      <td className="py-1.5 text-slate-500">
                        {fmtDateTime(x.openedAt)} · {x.openedBy}
                      </td>
                      <td className="py-1.5 text-slate-500">
                        {fmtDateTime(x.closedAt)} · {x.closedBy}
                      </td>
                      <td className="py-1.5 text-right tabular-nums">{fmtVnd(x.summary.revenue)}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmtVnd(x.expectedCash ?? 0)}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmtVnd(x.countedCash ?? 0)}</td>
                      <td className={`py-1.5 text-right font-semibold tabular-nums ${(x.diff ?? 0) < 0 ? 'text-red-600' : ''}`}>{fmtVnd(x.diff ?? 0)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      </div>
      {warn && (
        <Modal
          open
          onClose={() => setWarn('')}
          title={t('Chưa nên đóng ca')}
          footer={
            <>
              <Button variant="ghost" onClick={() => setWarn('')}>
                {t('Quay lại xử lý')}
              </Button>
              <Button variant="danger" loading={close.isPending} onClick={() => close.mutate(true)}>
                {t('Vẫn đóng ca')}
              </Button>
            </>
          }
        >
          <p className="text-sm">{warn}</p>
        </Modal>
      )}
    </div>
  );
}

const L = ({ a, b, big }: { a: string; b: string; big?: boolean }) => (
  <div className="flex justify-between border-b border-slate-100 py-1.5 text-sm last:border-0">
    <span className="text-slate-600">{a}</span>
    <span className={big ? 'font-bold tabular-nums' : 'tabular-nums'}>{b}</span>
  </div>
);
