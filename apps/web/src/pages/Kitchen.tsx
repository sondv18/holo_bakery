// SPDX-License-Identifier: GPL-3.0-or-later
// Quầy chuẩn bị (BDS): ba chế độ xem trên cùng dữ liệu: theo đơn (mặc định, cũ nhất trước), theo bàn,
// theo món (gộp món giống hệt size + tùy chọn). Lọc theo trạm. Đánh dấu làm xong từng phần hoặc cả lô;
// hoàn tác làm xong cần lý do. Chỉ hiện món đã gửi (đơn trả trước chỉ hiện khi đã thu tiền).
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { STATION_LABELS, STATIONS, type BdsDto, type BdsItemDto, type BdsView } from '@bakery/shared';
import { Undo2 } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Loading, PageHeader, Select, Tabs, cx } from '../components/ui.tsx';
import { PayBadge, ReasonDialog, modeLabel, optText } from '../components/counter.tsx';

const wait = (ms: number) => Math.floor(ms / 60000);
const waitTone = (ms: number) => (ms > 10 * 60000 ? 'text-red-600' : ms > 5 * 60000 ? 'text-amber-600' : 'text-slate-400');

export default function Kitchen() {
  const qc = useQueryClient();
  const can = useApp((s) => s.can);
  const [view, setView] = useState<BdsView>(() => (localStorage.getItem('bk.bds.view') as BdsView) || 'order');
  const [station, setStation] = useState(() => localStorage.getItem('bk.bds.station') ?? '');
  const [undo, setUndo] = useState<BdsItemDto | null>(null);
  const q = useQuery({ queryKey: ['prep', station], queryFn: () => api.get<BdsDto>(`/prep${station ? `?station=${station}` : ''}`), refetchInterval: 8_000 });
  const made = useMutation({
    mutationFn: (items: { orderItemId: string; qty: number }[]) => api.post('/prep/made', { items: items.filter((x) => x.qty > 0) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['prep'] });
      void qc.invalidateQueries({ queryKey: ['serving'] });
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const undoMut = useMutation({
    mutationFn: (b: { orderItemId: string; qty: number; reason: string }) => api.post('/prep/undo', b),
    onSuccess: () => {
      setUndo(null);
      void qc.invalidateQueries({ queryKey: ['prep'] });
      toast(t('Đã hoàn tác'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const d = q.data;
  const canDo = can('prep.update');
  const all = (items: BdsItemDto[]) => items.map((i) => ({ orderItemId: i.orderItemId, qty: i.pending }));
  const pickView = (v: BdsView) => {
    setView(v);
    localStorage.setItem('bk.bds.view', v);
  };
  const pickStation = (s: string) => {
    setStation(s);
    localStorage.setItem('bk.bds.station', s);
  };

  const itemRow = (it: BdsItemDto, showWhere = false) => (
    <div key={it.orderItemId} className="flex items-start gap-2 py-2">
      <span className="mt-0.5 w-8 shrink-0 text-center text-xl font-bold text-amber-600 tabular-nums">{it.pending}</span>
      <div className="min-w-0 flex-1">
        <div className="font-semibold">
          {it.name}
          {it.variantName && <span className="ml-1 rounded bg-slate-800 px-1.5 text-xs text-slate-50">{it.variantName}</span>}
        </div>
        {it.options.length > 0 && <div className="text-sm text-slate-600">{it.options.map((o) => o.name).join(', ')}</div>}
        {it.note && <div className="text-sm font-medium text-red-600">{it.note}</div>}
        <div className="text-xs text-slate-400">
          {showWhere && `#${it.pickupNo} · ${it.tableName || modeLabel(it.serviceMode)} · `}
          {it.madeQty > 0 && `${t('đã xong {n}/{m}', { n: it.madeQty, m: it.qty })} · `}
          {!station && t(STATION_LABELS[it.station] ?? it.station)}
        </div>
      </div>
      {canDo && (
        <div className="flex shrink-0 gap-1">
          {it.madeQty > 0 && (
            <Button size="xs" variant="ghost" onClick={() => setUndo(it)} title={t('Hoàn tác làm xong')}>
              <Undo2 size={14} />
            </Button>
          )}
          {it.pending > 1 && (
            <Button size="xs" variant="outline" disabled={made.isPending} onClick={() => made.mutate([{ orderItemId: it.orderItemId, qty: 1 }])}>
              {t('Xong 1')}
            </Button>
          )}
          <Button size="xs" disabled={made.isPending} onClick={() => made.mutate([{ orderItemId: it.orderItemId, qty: it.pending }])}>
            {t('Xong')}
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <div>
      <PageHeader
        title={t('Quầy chuẩn bị')}
        subtitle={d ? t('Còn {n} món phải làm', { n: d.totalPending }) : ''}
        actions={
          <div data-tour="kitchen-station">
          <Select value={station} onChange={(e) => pickStation(e.target.value)} className="w-44">
            <option value="">{t('Mọi trạm')}</option>
            {STATIONS.map((s) => (
              <option key={s} value={s}>
                {t(STATION_LABELS[s] ?? s)}
              </option>
            ))}
          </Select>
          </div>
        }
      />
      <div data-tour="kitchen-views">
      <Tabs
        value={view}
        onChange={pickView}
        items={[
          { id: 'order', label: t('Theo đơn') },
          { id: 'table', label: t('Theo bàn') },
          { id: 'dish', label: t('Theo món') },
        ]}
      />
      </div>
      {!d ? (
        <Loading />
      ) : d.totalPending === 0 ? (
        <Empty title={t('Không còn món nào chờ làm')} />
      ) : view === 'order' ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {d.orders.map((o) => {
            const ms = Math.max(0, ...o.items.map((i) => i.waitingMs));
            return (
              <Card key={o.orderId} className={cx(ms > 10 * 60000 && 'ring-2 ring-red-300')}>
                <div className="flex items-start gap-2 border-b border-slate-100 pb-2">
                  <span className="text-3xl font-bold text-brand-700">{o.pickupNo}</span>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{o.tableName || modeLabel(o.serviceMode)}</div>
                    <div className="flex items-center gap-1 text-xs text-slate-500">
                      {o.code} <PayBadge s={o.payStatus} />
                    </div>
                  </div>
                  <span className={cx('text-sm font-semibold', waitTone(ms))}>{t('{n} phút', { n: wait(ms) })}</span>
                </div>
                <div className="divide-y divide-slate-100">{o.items.map((it) => itemRow(it))}</div>
                {canDo && o.items.length > 1 && (
                  <Button className="mt-2 w-full" variant="outline" size="sm" disabled={made.isPending} onClick={() => made.mutate(all(o.items))}>
                    {t('Xong cả đơn')}
                  </Button>
                )}
              </Card>
            );
          })}
        </div>
      ) : view === 'table' ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {d.tables.map((g) => (
            <Card key={g.key} title={g.tableName}>
              <div className="divide-y divide-slate-100">{g.items.map((it) => itemRow(it, true))}</div>
              {canDo && (
                <Button className="mt-2 w-full" variant="outline" size="sm" disabled={made.isPending} onClick={() => made.mutate(all(g.items))}>
                  {t('Xong cả bàn')}
                </Button>
              )}
            </Card>
          ))}
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {d.dishes.map((dish) => (
            <Card key={dish.key}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-lg font-semibold">{dish.name}</div>
                  {optText(dish.variantName, dish.options) && <div className="text-sm text-slate-600">{optText(dish.variantName, dish.options)}</div>}
                  {!station && (
                    <Badge className="mt-1" color="violet">
                      {t(STATION_LABELS[dish.station] ?? dish.station)}
                    </Badge>
                  )}
                </div>
                <div className="text-right">
                  <div className="text-3xl font-bold text-amber-600 tabular-nums">{dish.totalPending}</div>
                  <div className="text-xs text-slate-400">{t('món')}</div>
                </div>
              </div>
              <div className="mt-2 space-y-1 text-sm">
                {dish.refs.map((r) => (
                  <div key={r.orderItemId} className="flex items-center gap-2">
                    <span className="font-semibold text-brand-700">#{r.pickupNo}</span>
                    <span className="min-w-0 flex-1 truncate text-slate-600">
                      {r.tableName || modeLabel(r.serviceMode)}
                      {r.note && <span className="text-red-600"> · {r.note}</span>}
                    </span>
                    <span className={cx('text-xs', waitTone(r.waitingMs))}>{t('{n} phút', { n: wait(r.waitingMs) })}</span>
                    <span className="w-6 text-right font-semibold tabular-nums">{r.pending}</span>
                    {canDo && (
                      <Button size="xs" variant="outline" disabled={made.isPending} onClick={() => made.mutate([{ orderItemId: r.orderItemId, qty: r.pending }])}>
                        {t('Xong')}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              {canDo && dish.refs.length > 1 && (
                <Button className="mt-2 w-full" size="sm" disabled={made.isPending} onClick={() => made.mutate(all(dish.refs))}>
                  {t('Xong cả {n} món', { n: dish.totalPending })}
                </Button>
              )}
            </Card>
          ))}
        </div>
      )}
      {undo && (
        <ReasonDialog title={t('Hoàn tác làm xong: {name}', { name: undo.name })} okLabel={t('Hoàn tác 1 món')} busy={undoMut.isPending} onClose={() => setUndo(null)} onOk={(reason) => undoMut.mutate({ orderItemId: undo.orderItemId, qty: 1, reason })} />
      )}
    </div>
  );
}
