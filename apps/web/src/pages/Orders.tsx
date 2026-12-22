// SPDX-License-Identifier: GPL-3.0-or-later
// Lịch sử đơn: lọc theo ngày, hình thức, trạng thái đơn, trạng thái thanh toán, tìm theo mã; xuất Excel.
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ORDER_STATUS_LABELS, PAY_STATUS_LABELS, SERVICE_MODE_LABELS, type OrderRowDto } from '@bakery/shared';
import { Download } from 'lucide-react';
import { api, download, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtVnd, todayIso } from '../lib/format.ts';
import { toast } from '../lib/store.ts';
import { Button, Card, Empty, Field, Input, Loading, PageHeader, Select } from '../components/ui.tsx';
import { OrderBadge, PayBadge, modeLabel } from '../components/counter.tsx';

export default function Orders() {
  const nav = useNavigate();
  const [f, setF] = useState({ from: todayIso(), to: todayIso(), mode: '', status: '', pay: '', q: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
  const q = useQuery({ queryKey: ['orders', qs], queryFn: () => api.get<OrderRowDto[]>(`/orders?${qs}`) });
  const list = q.data ?? [];
  const sum = list.filter((o) => o.status !== 'cancelled').reduce((n, o) => n + o.total, 0);
  const sel = (k: keyof typeof f, labels: Record<string, string>, all: string) => (
    <Select value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>
      <option value="">{all}</option>
      {Object.entries(labels).map(([v, l]) => (
        <option key={v} value={v}>
          {t(l)}
        </option>
      ))}
    </Select>
  );
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Lịch sử đơn')}
        subtitle={q.data ? t('{n} đơn · {v}', { n: list.length, v: fmtVnd(sum) }) : ''}
        actions={
          <Button size="sm" variant="outline" data-tour="orders-export" onClick={() => download(`/orders/export?${qs}`, 'don-hang.xlsx').catch((e) => toast(errMsg(e), 'error'))}>
            <Download size={16} /> {t('Xuất Excel')}
          </Button>
        }
      />
      <Card>
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6" data-tour="orders-filters">
          <Field label={t('Từ ngày')}>
            <Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          </Field>
          <Field label={t('Đến ngày')}>
            <Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
          </Field>
          <Field label={t('Hình thức')}>{sel('mode', SERVICE_MODE_LABELS, t('Tất cả'))}</Field>
          <Field label={t('Trạng thái')}>{sel('status', ORDER_STATUS_LABELS, t('Tất cả'))}</Field>
          <Field label={t('Thanh toán')}>{sel('pay', PAY_STATUS_LABELS, t('Tất cả'))}</Field>
          <Field label={t('Tìm mã / ghi chú')}>
            <Input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          </Field>
        </div>
      </Card>
      {q.isLoading ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty title={t('Không có đơn')} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm" data-tour="orders-list">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">{t('Mã')}</th>
                <th className="px-3 py-2 font-medium">{t('Số')}</th>
                <th className="px-3 py-2 font-medium">{t('Giờ')}</th>
                <th className="px-3 py-2 font-medium">{t('Hình thức')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('Số món')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('Tổng')}</th>
                <th className="px-3 py-2 font-medium">{t('Trạng thái')}</th>
                <th className="px-3 py-2 font-medium">{t('Thanh toán')}</th>
                <th className="px-3 py-2 font-medium">{t('Người tạo')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((o) => (
                <tr key={o.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => nav(`/orders/${o.id}`)}>
                  <td className="px-3 py-2 font-medium">{o.code}</td>
                  <td className="px-3 py-2 font-semibold text-brand-700">{o.pickupNo}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-slate-500">{fmtDateTime(o.createdAt)}</td>
                  <td className="px-3 py-2">
                    {modeLabel(o.serviceMode)}
                    {o.tableNames.length > 0 && <span className="text-slate-500"> · {o.tableNames.join(' + ')}</span>}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{o.cups}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtVnd(o.total)}</td>
                  <td className="px-3 py-2">
                    <OrderBadge s={o.status} />
                  </td>
                  <td className="px-3 py-2">
                    <PayBadge s={o.payStatus} />
                  </td>
                  <td className="px-3 py-2 text-slate-500">{o.createdBy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
