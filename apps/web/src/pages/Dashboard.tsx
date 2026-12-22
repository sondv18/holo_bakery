// SPDX-License-Identifier: GPL-3.0-or-later
// Tổng quan trong ngày: doanh thu quầy, đơn đặt bánh cần giao hôm nay, lệnh đang làm, lô sắp hết hạn,
// nguyên liệu sắp hết; doanh thu theo giờ; món bán chạy.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ROLE_LABELS, type BakeryTodayDto, type DashboardDto, type ShopDto } from '@bakery/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtNum, fmtTime, fmtVnd } from '../lib/format.ts';
import { CakeBadge } from '../components/bakery.tsx';
import { useApp } from '../lib/store.ts';
import { Card, Empty, Loading, PageHeader } from '../components/ui.tsx';
import { OnboardingChecklist } from '../onboarding/index.ts';

export default function Dashboard() {
  const me = useApp((s) => s.me)!;
  const shop = useQuery({ queryKey: ['shop'], queryFn: () => api.get<ShopDto>('/shop') });
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get<DashboardDto>('/dashboard'), refetchInterval: 30_000 });
  const bk = useQuery({ queryKey: ['bakery-today'], queryFn: () => api.get<BakeryTodayDto>('/bakery/today'), refetchInterval: 30_000 });
  const d = q.data;
  const b = bk.data;
  const maxHour = Math.max(1, ...(d?.byHour.map((h) => h.revenue) ?? [1]));
  return (
    <div className="space-y-4">
      <PageHeader title={shop.data?.name ?? 'HOLO Bakery'} subtitle={`${me.fullName} · ${t(ROLE_LABELS[me.role])}`} />
      <OnboardingChecklist />
      {!d ? (
        <Loading />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-tour="dash-stats">
            <Stat label={t('Doanh thu hôm nay')} value={fmtVnd(d.revenueToday)} tone="text-emerald-600" />
            <Stat label={t('Đơn quầy · trung bình')} value={`${fmtNum(d.ordersToday)} · ${fmtVnd(d.avgOrder)}`} />
            <Stat label={t('Bánh đặt giao hôm nay · trễ')} value={b ? `${fmtNum(b.pickupsToday)} · ${fmtNum(b.pickupsLate)}` : '…'} tone={b?.pickupsLate ? 'text-red-600' : undefined} />
            <Stat label={t('Lệnh đang làm · chờ duyệt mẫu')} value={b ? `${fmtNum(b.batchesActive)} · ${fmtNum(b.waitingDesign)}` : '…'} tone="text-amber-600" />
          </div>
          {b && (
            <div className="grid items-start gap-4 lg:grid-cols-2" data-tour="dash-bakery">
              <Card title={t('Sắp tới giờ nhận bánh')} actions={<Link to="/cakes" className="text-sm text-brand-700 hover:underline">{t('Xem tất cả')}</Link>}>
                {b.nextPickups.length === 0 ? (
                  <Empty title={t('Không có đơn đặt sắp giao')} />
                ) : (
                  <ul className="space-y-1 text-sm">
                    {b.nextPickups.map((p) => (
                      <li key={p.id}>
                        <Link to={`/cakes/${p.id}`} className="flex items-center justify-between gap-2 rounded px-1 py-1 hover:bg-slate-50">
                          <span>
                            <span className="tabular-nums text-slate-500">{fmtTime(p.pickupAt)}</span> · {p.code} · {p.customerName}
                          </span>
                          <CakeBadge s={p.status} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <Card title={t('Cần để ý')}>
                <ul className="space-y-1 text-sm">
                  <li className="flex justify-between">
                    <Link to="/lots" className="hover:underline">{t('Lô bánh sắp hết hạn / quá hạn')}</Link>
                    <span className={`tabular-nums ${b.lotsExpiring ? 'font-semibold text-amber-600' : ''}`}>{fmtNum(b.lotsExpiring)}</span>
                  </li>
                  <li className="flex justify-between">
                    <Link to="/ingredients" className="hover:underline">{t('Nguyên liệu dưới mức tối thiểu')}</Link>
                    <span className={`tabular-nums ${b.lowIngredients ? 'font-semibold text-red-600' : ''}`}>{fmtNum(b.lowIngredients)}</span>
                  </li>
                  <li className="flex justify-between">
                    <span>{t('Bàn có khách · món chờ chuẩn bị')}</span>
                    <span className="tabular-nums">{`${fmtNum(d.tablesInUse)} · ${fmtNum(d.pendingPrep)}`}</span>
                  </li>
                </ul>
              </Card>
            </div>
          )}
          <div className="grid items-start gap-4 lg:grid-cols-2" data-tour="dash-charts">
            <Card title={t('Doanh thu theo giờ')}>
              {d.byHour.length === 0 ? (
                <Empty title={t('Chưa có doanh thu hôm nay')} />
              ) : (
                <div className="space-y-2">
                  {d.byHour.map((h) => (
                    <div key={h.hour} className="flex items-center gap-2 text-sm">
                      <span className="w-14 shrink-0 text-slate-500">{String(h.hour).padStart(2, '0')}h</span>
                      <div className="h-4 flex-1 rounded bg-slate-100">
                        <div className="h-4 rounded bg-brand-500" style={{ width: `${Math.round((h.revenue / maxHour) * 100)}%` }} />
                      </div>
                      <span className="w-24 shrink-0 text-right tabular-nums">{fmtVnd(h.revenue)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
            <Card title={t('Bán chạy hôm nay')}>
              {d.topItems.length === 0 ? (
                <Empty title={t('Chưa có món nào bán ra')} />
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-slate-500">
                      <th className="pb-2 font-medium">{t('Món')}</th>
                      <th className="pb-2 text-right font-medium">{t('SL')}</th>
                      <th className="pb-2 text-right font-medium">{t('Doanh thu')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.topItems.map((it) => (
                      <tr key={it.name} className="border-t border-slate-100">
                        <td className="py-1.5">{it.name}</td>
                        <td className="py-1.5 text-right tabular-nums">{fmtNum(it.qty)}</td>
                        <td className="py-1.5 text-right tabular-nums">{fmtVnd(it.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <Card>
      <div className="text-sm text-slate-500">{label}</div>
      <div className={`mt-1 text-lg font-bold sm:text-2xl ${tone ?? 'text-slate-900'}`}>{value}</div>
    </Card>
  );
}
