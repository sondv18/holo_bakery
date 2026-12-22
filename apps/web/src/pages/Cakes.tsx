// SPDX-License-Identifier: GPL-3.0-or-later
// Đơn đặt bánh: lọc theo ngày nhận, trạng thái (còn mở, trễ…), tìm theo mã / tên / số điện thoại; xuất Excel.
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { CAKE_STATUSES, CAKE_STATUS_LABELS, FULFIL_LABELS, type CakeRowDto } from '@bakery/shared';
import { Download, Plus } from 'lucide-react';
import { api, download, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtVnd } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { Button, Card, Empty, Field, Input, Loading, PageHeader, Select } from '../components/ui.tsx';
import { CakeBadge, LateBadge } from '../components/bakery.tsx';

export default function Cakes() {
  const nav = useNavigate();
  const can = useApp((s) => s.can);
  const [f, setF] = useState({ from: '', to: '', status: 'open', q: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
  const q = useQuery({ queryKey: ['cakes', qs], queryFn: () => api.get<CakeRowDto[]>(`/cakes?${qs}`) });
  const list = q.data ?? [];
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Đơn đặt bánh')}
        subtitle={q.data ? t('{n} đơn · {v}', { n: list.length, v: fmtVnd(list.reduce((n, o) => n + o.total, 0)) }) : ''}
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => download(`/cakes/export?${qs}`, 'don-dat-banh.xlsx').catch((e) => toast(errMsg(e), 'error'))}>
              <Download size={16} /> {t('Xuất Excel')}
            </Button>
            {can('cake.create') && (
              <Button size="sm" onClick={() => nav('/cakes/new')} data-tour="cake-new">
                <Plus size={16} /> {t('Nhận đơn đặt')}
              </Button>
            )}
          </>
        }
      />
      <Card>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" data-tour="cake-filters">
          <Field label={t('Nhận từ ngày')}>
            <Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          </Field>
          <Field label={t('Đến ngày')}>
            <Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
          </Field>
          <Field label={t('Trạng thái')}>
            <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
              <option value="">{t('Tất cả')}</option>
              <option value="open">{t('Còn mở (chưa giao)')}</option>
              <option value="late">{t('Trễ hẹn')}</option>
              {CAKE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(CAKE_STATUS_LABELS[s])}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('Tìm mã / tên / số điện thoại')}>
            <Input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          </Field>
        </div>
      </Card>
      {q.isLoading ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty title={t('Không có đơn đặt')} />
      ) : (
        <Card className="overflow-x-auto p-0" >
          <table className="w-full text-sm" data-tour="cake-list">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">{t('Giờ nhận')}</th>
                <th className="px-3 py-2 font-medium">{t('Mã')}</th>
                <th className="px-3 py-2 font-medium">{t('Khách')}</th>
                <th className="px-3 py-2 font-medium">{t('Bánh')}</th>
                <th className="px-3 py-2 font-medium">{t('Nhận bánh')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('Tổng')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('Còn lại')}</th>
                <th className="px-3 py-2 font-medium">{t('Trạng thái')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((o) => (
                <tr key={o.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => nav(`/cakes/${o.id}`)}>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                    {fmtDateTime(o.pickupAt)} {o.late && <LateBadge />}
                  </td>
                  <td className="px-3 py-2 font-medium">{o.code}</td>
                  <td className="px-3 py-2">
                    <div>{o.customerName}</div>
                    <div className="text-xs text-slate-400">{o.customerPhone}</div>
                  </td>
                  <td className="max-w-xs truncate px-3 py-2 text-slate-600" title={o.summary}>
                    {o.summary}
                  </td>
                  <td className="px-3 py-2 text-slate-600">{t(FULFIL_LABELS[o.fulfil])}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtVnd(o.total)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmtVnd(o.due)}</td>
                  <td className="px-3 py-2">
                    <CakeBadge s={o.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
