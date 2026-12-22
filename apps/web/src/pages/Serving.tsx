// SPDX-License-Identifier: GPL-3.0-or-later
// Ra đồ: các đơn có món đã làm xong chờ giao. Giao từng phần (BR-10) hoặc cả đơn; số nhận đồ hiện trên
// màn gọi số (mở /tv trên TV hoặc màn hình phụ).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ServingOrderDto } from '@bakery/shared';
import { Monitor, Printer } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { printUrl } from '../lib/print.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Loading, PageHeader, cx } from '../components/ui.tsx';
import { PayBadge, modeLabel, optText } from '../components/counter.tsx';

export default function Serving() {
  const qc = useQueryClient();
  const can = useApp((s) => s.can);
  const q = useQuery({ queryKey: ['serving'], queryFn: () => api.get<ServingOrderDto[]>('/serving'), refetchInterval: 10_000 });
  const serve = useMutation({
    mutationFn: (items: { orderItemId: string; qty: number }[]) => api.post('/serving/serve', { items }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['serving'] });
      toast(t('Đã giao'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const list = q.data ?? [];
  return (
    <div>
      <PageHeader
        title={t('Ra đồ & gọi số')}
        subtitle={t('Món đã làm xong chờ giao cho khách')}
        actions={
          <a href="/tv" target="_blank" rel="noopener" data-tour="serving-tv">
            <Button size="sm" variant="outline">
              <Monitor size={16} /> {t('Mở màn gọi số (TV)')}
            </Button>
          </a>
        }
      />
      {!q.data ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty title={t('Chưa có món nào chờ giao')} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((o) => {
            const ready = o.items.filter((i) => i.readyQty > 0).map((i) => ({ orderItemId: i.orderItemId, qty: i.readyQty }));
            return (
              <Card key={o.orderId} className={cx(o.readyAll && 'ring-2 ring-emerald-300')}>
                <div className="flex items-start gap-3 border-b border-slate-100 pb-2">
                  <span className="text-4xl font-bold text-brand-700">{o.pickupNo}</span>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{o.tableName || modeLabel(o.serviceMode)}</div>
                    <div className="flex flex-wrap items-center gap-1 text-xs text-slate-500">
                      {o.code}
                      {o.customerName && ` · ${o.customerName}`} <PayBadge s={o.payStatus} />
                      {o.readyAll ? <Badge color="emerald">{t('Đủ đồ')}</Badge> : <Badge color="amber">{t('Còn món đang làm')}</Badge>}
                    </div>
                  </div>
                  {can('label.print') && (
                    <Button size="xs" variant="ghost" title={t('In tem')} onClick={() => void printUrl(`/print/labels/${o.orderId}`)}>
                      <Printer size={14} />
                    </Button>
                  )}
                </div>
                <div className="divide-y divide-slate-100">
                  {o.items.map((it) => (
                    <div key={it.orderItemId} className="flex items-center gap-2 py-2 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">{it.name}</div>
                        {optText(it.variantName, it.options) && <div className="text-xs text-slate-500">{optText(it.variantName, it.options)}</div>}
                        {it.note && <div className="text-xs text-amber-600">{it.note}</div>}
                      </div>
                      <span className="text-xs text-slate-500">
                        {t('sẵn {n}/{m}', { n: it.readyQty, m: it.remainingQty })}
                      </span>
                      {it.readyQty > 0 && (
                        <Button size="xs" variant="outline" disabled={serve.isPending} onClick={() => serve.mutate([{ orderItemId: it.orderItemId, qty: it.readyQty }])}>
                          {t('Giao')}
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
                {ready.length > 0 && (
                  <Button className="mt-2 w-full" disabled={serve.isPending} onClick={() => serve.mutate(ready)}>
                    {o.readyAll ? t('Giao cả đơn') : t('Giao phần đã xong')}
                  </Button>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
