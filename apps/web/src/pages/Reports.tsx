// SPDX-License-Identifier: GPL-3.0-or-later
// Báo cáo theo khoảng ngày. Tab Bán tại quầy: doanh thu thực thu, theo phương thức, hình thức, ngày, giờ, bán chạy,
// giảm giá, hoàn tiền, món hủy. Tab Tiệm bánh: sản lượng, đơn trễ, giá vốn và lãi, hao hụt. Mỗi tab xuất Excel.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PAY_METHODS, PAY_METHOD_LABELS, type BakeryReportDto, type ReportDto } from '@bakery/shared';
import { Download } from 'lucide-react';
import { api, download, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDate, fmtDateTime, fmtNum, fmtVnd, todayIso } from '../lib/format.ts';
import { toast } from '../lib/store.ts';
import { Button, Card, Empty, Field, Input, Loading, PageHeader, Tabs } from '../components/ui.tsx';
import { modeLabel } from '../components/counter.tsx';

const monthStart = () => todayIso().slice(0, 8) + '01';

export default function Reports() {
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(todayIso);
  const [tab, setTab] = useState<'counter' | 'bakery'>('bakery');
  const q = useQuery({ queryKey: ['report', from, to], queryFn: () => api.get<ReportDto>(`/reports?from=${from}&to=${to}`), enabled: tab === 'counter' && !!from && !!to && from <= to });
  const r = q.data;
  const maxDay = Math.max(1, ...(r?.byDay.map((d) => d.revenue) ?? [1]));
  const maxHour = Math.max(1, ...(r?.byHour.map((d) => d.revenue) ?? [1]));
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Báo cáo')}
        actions={
          <div className="flex flex-wrap items-end gap-2" data-tour="reports-range">
            <Field label={t('Từ ngày')}>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label={t('Đến ngày')}>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </Field>
            <Button data-tour="reports-export" variant="outline" onClick={() => (tab === 'bakery' ? download(`/bakery/report/export?from=${from}&to=${to}`, 'bao-cao-tiem-banh.xlsx') : download(`/reports/export?from=${from}&to=${to}`, 'bao-cao.xlsx')).catch((e) => toast(errMsg(e), 'error'))}>
              <Download size={16} /> {t('Xuất Excel')}
            </Button>
          </div>
        }
      />
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'bakery', label: t('Tiệm bánh') },
          { id: 'counter', label: t('Bán tại quầy') },
        ]}
      />
      {tab === 'bakery' ? (
        <BakeryReport from={from} to={to} />
      ) : !r ? (
        <Loading />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-tour="reports-stats">
            <Stat label={t('Doanh thu thực thu')} value={fmtVnd(r.revenue)} tone="text-emerald-600" />
            <Stat label={t('Số đơn / món')} value={`${fmtNum(r.orders)} / ${fmtNum(r.cups)}`} />
            <Stat label={t('Trung bình mỗi đơn')} value={fmtVnd(r.avgOrder)} />
            <Stat label={t('Giảm giá · Hoàn tiền')} value={`${fmtVnd(r.discount)} · ${fmtVnd(r.refunds)}`} tone="text-amber-600" />
          </div>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Card title={t('Theo phương thức thanh toán')}>
              {PAY_METHODS.map((m) => (
                <Line key={m} a={t(PAY_METHOD_LABELS[m])} b={fmtVnd(r.byMethod[m] ?? 0)} />
              ))}
            </Card>
            <Card title={t('Theo hình thức phục vụ')}>
              {r.byMode.length === 0 ? <Empty title={t('Chưa có đơn')} /> : r.byMode.map((m) => <Line key={m.mode} a={`${modeLabel(m.mode)} · ${t('{n} đơn', { n: m.orders })}`} b={fmtVnd(m.amount)} />)}
            </Card>
            <Card title={t('Theo ngày')}>
              {r.byDay.map((d) => (
                <Bar key={d.day} label={fmtDate(d.day)} v={d.revenue} max={maxDay} extra={t('{n} đơn', { n: d.orders })} />
              ))}
            </Card>
            <Card title={t('Theo giờ')}>
              {r.byHour.map((d) => (
                <Bar key={d.hour} label={`${String(d.hour).padStart(2, '0')}h`} v={d.revenue} max={maxHour} />
              ))}
            </Card>
            <Card title={t('Món bán chạy')}>
              {r.topItems.map((it) => (
                <Line key={it.name} a={`${it.name} × ${fmtNum(it.qty)}`} b={fmtVnd(it.amount)} />
              ))}
            </Card>
            <Card title={t('Hủy & điều chỉnh')}>
              <Line a={t('Đơn đã hủy')} b={fmtNum(r.cancelledOrders)} />
              <Line a={t('Món hủy')} b={`${fmtNum(r.voids.qty)} · ${fmtVnd(r.voids.amount)}`} />
              <Line a={t('Số hóa đơn')} b={fmtNum(r.invoices)} />
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function BakeryReport({ from, to }: { from: string; to: string }) {
  const q = useQuery({ queryKey: ['bakery-report', from, to], queryFn: () => api.get<BakeryReportDto>(`/bakery/report?from=${from}&to=${to}`), enabled: !!from && !!to && from <= to });
  const r = q.data;
  if (!r) return <Loading />;
  const c = r.cakeOrders;
  return (
    <div className="space-y-4" data-tour="reports-bakery">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={t('Doanh thu đơn đặt đã giao')} value={fmtVnd(c.revenue)} tone="text-emerald-600" />
        <Stat label={t('Lãi gộp đơn đặt')} value={fmtVnd(c.profit)} />
        <Stat label={t('Lãi gộp bánh bán sẵn')} value={fmtVnd(r.counter.profit)} />
        <Stat label={t('Hao hụt (bánh + nguyên liệu)')} value={fmtVnd(r.waste.lotCost + r.waste.ingredientCost)} tone="text-amber-600" />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title={t('Đơn đặt bánh')}>
          <Line a={t('Đã giao')} b={fmtNum(c.delivered)} />
          <Line a={t('Doanh thu')} b={fmtVnd(c.revenue)} />
          <Line a={t('Giá vốn nguyên liệu')} b={fmtVnd(c.materialCost)} />
          <Line a={t('Lãi gộp')} b={fmtVnd(c.profit)} />
          <Line a={t('Giao trễ')} b={fmtNum(c.late)} />
          <Line a={t('Đã hủy · cọc giữ lại')} b={`${fmtNum(c.cancelled)} · ${fmtVnd(c.forfeited)}`} />
          <Line a={t('Tiền thu: cọc · khi giao · hoàn')} b={`${fmtVnd(r.cakeCash.deposit)} · ${fmtVnd(r.cakeCash.balance)} · ${fmtVnd(r.cakeCash.refund)}`} />
        </Card>
        <Card title={t('Bánh bán sẵn tại quầy')}>
          <Line a={t('Doanh thu')} b={fmtVnd(r.counter.revenue)} />
          <Line a={t('Giá vốn theo lô')} b={fmtVnd(r.counter.lotCost)} />
          <Line a={t('Lãi gộp')} b={fmtVnd(r.counter.profit)} />
          <Line a={t('Bánh hủy theo lô')} b={`${fmtNum(r.waste.lotQty)} · ${fmtVnd(r.waste.lotCost)}`} />
          <Line a={t('Nguyên liệu hao hụt')} b={fmtVnd(r.waste.ingredientCost)} />
        </Card>
        <Card title={t('Sản lượng')}>
          {r.production.length === 0 ? (
            <Empty title={t('Chưa có mẻ nào xong')} />
          ) : (
            <table className="w-full text-sm [&_td]:px-2 [&_th]:px-2 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
              <thead className="text-left text-slate-500">
                <tr>
                  <th className="pb-1 font-medium">{t('Bánh')}</th>
                  <th className="text-right font-medium">{t('Mẻ')}</th>
                  <th className="text-right font-medium">{t('Số cái')}</th>
                  <th className="text-right font-medium">{t('Làm lại')}</th>
                  <th className="whitespace-nowrap text-right font-medium">{t('Giá vốn NL')}</th>
                </tr>
              </thead>
              <tbody>
                {r.production.map((p, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="min-w-36 py-1.5">
                      {p.name} {p.variantName}
                    </td>
                    <td className="text-right tabular-nums">{fmtNum(p.batches)}</td>
                    <td className="text-right tabular-nums">{fmtNum(p.qty)}</td>
                    <td className="text-right tabular-nums">{fmtNum(p.reworks)}</td>
                    <td className="text-right tabular-nums">{fmtVnd(p.materialCost)}</td>
                  </tr>
                ))}
                <tr className="border-t border-slate-200 font-semibold">
                  <td className="py-1.5">{t('Tổng')}</td>
                  <td className="text-right tabular-nums">{fmtNum(r.totals.batches)}</td>
                  <td className="text-right tabular-nums">{fmtNum(r.totals.qty)}</td>
                  <td className="text-right tabular-nums">{fmtNum(r.totals.reworks)}</td>
                  <td className="text-right tabular-nums">{fmtVnd(r.totals.materialCost)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </Card>
        <Card title={t('Đơn trễ')}>
          {r.lateOrders.length === 0 ? (
            <Empty title={t('Không có đơn trễ')} />
          ) : (
            r.lateOrders.map((o) => <Line key={o.code} a={`${o.code} · ${o.customerName} · ${fmtDateTime(o.pickupAt)}`} b={t('trễ {n} phút', { n: o.lateMinutes })} />)
          )}
        </Card>
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <Card>
      <div className="text-sm text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${tone ?? 'text-slate-900'}`}>{value}</div>
    </Card>
  );
}
const Line = ({ a, b }: { a: string; b: string }) => (
  <div className="flex justify-between gap-3 border-b border-slate-100 py-1.5 text-sm last:border-0">
    <span className="min-w-0">{a}</span>
    <span className="shrink-0 whitespace-nowrap text-right tabular-nums">{b}</span>
  </div>
);
const Bar = ({ label, v, max, extra }: { label: string; v: number; max: number; extra?: string }) => (
  <div className="flex items-center gap-2 py-0.5 text-sm">
    <span className="w-20 shrink-0 text-slate-500">{label}</span>
    <div className="h-3 flex-1 rounded bg-slate-100">
      <div className="h-3 rounded bg-brand-500" style={{ width: `${Math.round((v / max) * 100)}%` }} />
    </div>
    <span className="w-28 shrink-0 text-right tabular-nums">{fmtVnd(v)}</span>
    {extra && <span className="w-16 shrink-0 text-right text-xs text-slate-400">{extra}</span>}
  </div>
);
