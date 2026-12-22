// SPDX-License-Identifier: GPL-3.0-or-later
// Thanh toán một hoặc nhiều đơn (gộp hóa đơn). Độc lập với chuẩn bị: trả trước hay trả sau đều được.
// Giảm giá cần quyền và lý do; nhiều phương thức trong một lần; QR / chuyển khoản chỉ tính khi xác nhận
// tiền về (BR-16). Mỗi lần gửi mang mã chống trùng (BR-13).
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { PAY_METHODS, PAY_METHOD_LABELS, type BillDto, type InvoiceDto, type PayMethod, type ShopDto } from '@bakery/shared';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtVnd } from '../lib/format.ts';
import { newKey } from '../lib/live.ts';
import { printUrl } from '../lib/print.ts';
import { useVietQr } from '../lib/vietqr.ts';
import { toast, useApp } from '../lib/store.ts';
import { Button, Card, Empty, Field, Input, Loading, PageHeader, Select } from '../components/ui.tsx';
import { optText } from '../components/counter.tsx';

interface PayLine {
  method: PayMethod;
  amount: number;
  confirmed: boolean;
  ref: string;
}

export default function Payment() {
  const [sp] = useSearchParams();
  const ids = (sp.get('orders') ?? '').split(',').filter(Boolean);
  const nav = useNavigate();
  const can = useApp((s) => s.can);
  const shop = useQuery({ queryKey: ['shop'], queryFn: () => api.get<ShopDto>('/shop') });
  const q = useQuery({ queryKey: ['bill', ids.join(',')], queryFn: () => api.get<BillDto>(`/bill?orders=${ids.join(',')}`), enabled: ids.length > 0 });
  const [discount, setDiscount] = useState(0);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [pays, setPays] = useState<PayLine[]>([]);
  const [key] = useState(newKey);

  const b = q.data;
  const total = Math.max(0, (b?.subtotal ?? 0) - discount);
  const lines: PayLine[] = pays.length ? pays : [{ method: 'cash', amount: total, confirmed: false, ref: '' }];
  const sum = lines.reduce((n, p) => n + (p.amount || 0), 0);
  const cash = lines.filter((p) => p.method === 'cash').reduce((n, p) => n + p.amount, 0);
  const nonCash = sum - cash;
  const change = Math.max(0, sum - total);
  const qrAmount = lines.filter((p) => p.method === 'qr' || p.method === 'transfer').reduce((n, p) => n + p.amount, 0);
  const qr = useVietQr(shop.data?.bankBin, shop.data?.bankAccountNo, qrAmount, (b?.codes ?? []).join(' '));
  const setLine = (i: number, p: Partial<PayLine>) => setPays(lines.map((x, j) => (j === i ? { ...x, ...p } : x)));

  const submit = useMutation({
    mutationFn: (withPay: boolean) =>
      api.post<InvoiceDto>('/invoices', {
        clientKey: key,
        orderIds: ids,
        discount,
        discountReason: reason.trim(),
        note: note.trim(),
        payments: withPay ? lines.filter((p) => p.amount > 0).map((p) => ({ method: p.method, amount: p.amount, confirmed: p.confirmed, ref: p.ref.trim() })) : [],
      }),
    onSuccess: async (inv) => {
      if (inv.status === 'paid') {
        toast(inv.change > 0 ? t('Đã thanh toán · tiền thừa {v}', { v: fmtVnd(inv.change) }) : t('Đã thanh toán'));
        if (shop.data?.autoPrint) await printUrl(`/print/invoice/${inv.id}`);
        if (shop.data?.labelAutoPrint && can('label.print'))
          for (const oid of inv.orderIds) {
            await printUrl(`/print/labels/${oid}`);
            await api.post(`/orders/${oid}/labels/printed`, {}).catch(() => undefined);
          }
      } else if (inv.pending > 0) toast(t('Chờ xác nhận tiền về: {v}', { v: fmtVnd(inv.pending) }), 'info');
      nav(`/invoice/${inv.id}`, { replace: true });
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });

  if (!ids.length) return <Empty title={t('Chưa chọn đơn để thanh toán')} />;
  if (q.isLoading) return <Loading />;
  if (!b) return <Empty title={t('Không tải được hóa đơn')}>{q.error ? errMsg(q.error) : null}</Empty>;
  const discountBad = discount > 0 && !reason.trim();
  const nonCashOver = nonCash > total;

  return (
    <div className="space-y-4">
      <PageHeader
        back={
          <button onClick={() => nav(-1)} className="text-slate-500 hover:text-slate-800" aria-label={t('Quay lại')}>
            <ArrowLeft size={20} />
          </button>
        }
        title={t('Thanh toán')}
        subtitle={[b.codes.join(', '), b.tableNames.join(' + ')].filter(Boolean).join(' · ')}
      />
      {b.unservedCount > 0 && <div className="rounded-lg bg-blue-50 px-4 py-2 text-sm text-blue-800">{t('Còn {n} món chưa giao: vẫn thanh toán được, quầy tiếp tục làm.', { n: b.unservedCount })}</div>}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title={t('Chi tiết')}>
          <table className="w-full text-sm">
            <tbody>
              {b.lines.map((l, i) => (
                <tr key={i} className="border-b border-slate-100">
                  <td className="py-1.5">
                    <div className="font-medium">{l.name}</div>
                    <div className="text-xs text-slate-500">{optText(l.variantName, l.options)}</div>
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {l.qty} × {fmtVnd(l.unitPrice)}
                  </td>
                  <td className="py-1.5 text-right font-medium tabular-nums">{fmtVnd(l.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 space-y-1 text-sm">
            <Row label={t('Tạm tính')} v={fmtVnd(b.subtotal)} />
            {discount > 0 && <Row label={t('Giảm giá')} v={`−${fmtVnd(discount)}`} />}
            <Row label={t('Phải thu')} v={fmtVnd(total)} big />
          </div>
        </Card>
        <Card title={t('Thu tiền')}>
          <div className="space-y-3">
            {can('order.price') && (
              <div className="grid grid-cols-2 gap-2">
                <Field label={t('Giảm giá (đồng)')}>
                  <Input type="number" min={0} max={b.subtotal} value={discount || ''} onChange={(e) => setDiscount(Math.min(b.subtotal, Math.max(0, Math.round(Number(e.target.value)))))} />
                </Field>
                <Field label={t('Lý do giảm giá')}>
                  <Input value={reason} onChange={(e) => setReason(e.target.value)} disabled={!discount} />
                </Field>
              </div>
            )}
            {lines.map((p, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 p-2">
                <Field label={t('Phương thức')} className="w-36">
                  <Select value={p.method} onChange={(e) => setLine(i, { method: e.target.value as PayMethod, confirmed: false })}>
                    {PAY_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {t(PAY_METHOD_LABELS[m])}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={p.method === 'cash' ? t('Khách đưa') : t('Số tiền')} className="min-w-32 flex-1">
                  <Input type="number" min={0} value={p.amount || ''} onChange={(e) => setLine(i, { amount: Math.max(0, Math.round(Number(e.target.value))) })} />
                </Field>
                {(p.method === 'qr' || p.method === 'transfer') && (
                  <label className="flex items-center gap-1 pb-2 text-sm">
                    <input type="checkbox" checked={p.confirmed} onChange={(e) => setLine(i, { confirmed: e.target.checked })} /> {t('Đã thấy tiền về')}
                  </label>
                )}
                {lines.length > 1 && (
                  <Button size="sm" variant="ghost" onClick={() => setPays(lines.filter((_, j) => j !== i))} aria-label={t('Bỏ')}>
                    <Trash2 size={14} />
                  </Button>
                )}
                {p.method === 'cash' && (
                  <div className="flex w-full flex-wrap gap-1">
                    {[total, ...[50000, 100000, 200000, 500000].filter((v) => v > total)].slice(0, 4).map((v) => (
                      <Button key={v} size="xs" variant="outline" onClick={() => setLine(i, { amount: v })}>
                        {fmtVnd(v)}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <Button size="sm" variant="ghost" onClick={() => setPays([...lines, { method: 'transfer', amount: Math.max(0, total - sum), confirmed: false, ref: '' }])}>
              <Plus size={14} /> {t('Thêm phương thức')}
            </Button>
            <div className="space-y-1 border-t border-slate-100 pt-2 text-sm">
              <Row label={t('Khách trả')} v={fmtVnd(sum)} />
              {change > 0 && <Row label={t('Tiền thừa trả khách')} v={fmtVnd(change)} big />}
              {sum < total && <Row label={t('Còn thiếu')} v={fmtVnd(total - sum)} />}
            </div>
            {qrAmount > 0 &&
              (qr ? (
                <div className="flex items-center gap-3 rounded-lg bg-slate-50 p-2">
                  <img src={qr} alt="VietQR" className="h-40 w-40" />
                  <div className="text-sm">
                    <div className="font-semibold">{shop.data?.bankAccountName}</div>
                    <div className="text-slate-500">{shop.data?.bankAccountNo}</div>
                    <div className="mt-1 text-lg font-bold">{fmtVnd(qrAmount)}</div>
                    <div className="text-xs text-slate-400">{t('Khách quét bằng ứng dụng ngân hàng')}</div>
                  </div>
                </div>
              ) : (
                !shop.data?.bankAccountNo && <p className="text-xs text-slate-400">{t('Khai báo tài khoản ngân hàng ở Cài đặt để hiện mã VietQR.')}</p>
              ))}
            {lines.some((p) => (p.method === 'qr' || p.method === 'transfer') && !p.confirmed) && (
              <p className="text-xs text-amber-700">{t('QR / chuyển khoản chưa xác nhận sẽ ở trạng thái chờ; đơn chỉ tính đã trả khi xác nhận tiền về.')}</p>
            )}
            {discountBad && <p className="text-xs text-red-600">{t('Nhập lý do giảm giá')}</p>}
            {nonCashOver && <p className="text-xs text-red-600">{t('Thanh toán không dùng tiền mặt không được vượt số phải thu')}</p>}
            <Field label={t('Ghi chú hóa đơn')}>
              <Input value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <div className="flex gap-2">
              <Button className="flex-1" size="md" loading={submit.isPending && submit.variables} disabled={discountBad || nonCashOver || sum <= 0} onClick={() => submit.mutate(true)}>
                {t('Xác nhận thu {v}', { v: fmtVnd(Math.min(sum, total)) })}
              </Button>
              <Button variant="outline" loading={submit.isPending && !submit.variables} disabled={discountBad} onClick={() => submit.mutate(false)} title={t('Tạo hóa đơn, thu sau')}>
                {t('Tạo hóa đơn')}
              </Button>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

export function Row({ label, v, big }: { label: string; v: string; big?: boolean }) {
  return (
    <div className="flex justify-between">
      <span className="text-slate-500">{label}</span>
      <span className={big ? 'text-lg font-bold tabular-nums' : 'tabular-nums'}>{v}</span>
    </div>
  );
}
