// SPDX-License-Identifier: GPL-3.0-or-later
// Sơ đồ bàn: trạng thái từng bàn (trống / đang phục vụ / chờ thanh toán / đã thanh toán / chờ dọn), mở bàn, vào phiên bàn, xác nhận dọn bàn.
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MapTableDto, SessionDto, TableMapDto, TableStatus } from '@bakery/shared';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtVnd } from '../lib/format.ts';
import { toast, useApp } from '../lib/store.ts';
import { Button, Empty, Field, Input, Loading, Modal, PageHeader, Tabs } from '../components/ui.tsx';

const STATUS: Record<TableStatus, { label: string; box: string; dot: string }> = {
  free: { label: 'Trống', box: 'border-emerald-300 bg-emerald-50 hover:border-emerald-400', dot: 'bg-emerald-500' },
  serving: { label: 'Đang phục vụ', box: 'border-brand-400 bg-brand-50 hover:border-brand-500', dot: 'bg-brand-500' },
  bill: { label: 'Chờ thanh toán', box: 'border-amber-400 bg-amber-50 hover:border-amber-500', dot: 'bg-amber-500' },
  paid: { label: 'Đã thanh toán', box: 'border-teal-400 bg-teal-50 hover:border-teal-500', dot: 'bg-teal-500' },
  cleaning: { label: 'Chờ dọn', box: 'border-slate-300 bg-slate-100', dot: 'bg-slate-400' },
  locked: { label: 'Tạm khóa', box: 'border-slate-200 bg-slate-50 opacity-70', dot: 'bg-slate-300' },
};

export default function TableMap() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const can = useApp((s) => s.can);
  const q = useQuery({ queryKey: ['map'], queryFn: () => api.get<TableMapDto>('/map'), refetchInterval: 20_000 });
  const [opening, setOpening] = useState<MapTableDto | null>(null);
  const [guests, setGuests] = useState(2);
  const [area, setArea] = useState('all');

  const open = useMutation({
    mutationFn: (tableId: string) => api.post<SessionDto>('/sessions', { tableId, guests }),
    onSuccess: (o) => {
      setOpening(null);
      nav(`/session/${o.id}`);
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const clean = useMutation({
    mutationFn: (tableId: string) => api.post(`/tables/${tableId}/clean`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['map'] });
      toast(t('Đã dọn bàn'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });

  const click = (tb: MapTableDto) => {
    if (tb.sessionId) return nav(`/session/${tb.sessionId}`);
    if (tb.status === 'free' && can('table.manage')) {
      setGuests(2);
      setOpening(tb);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader title={t('Sơ đồ bàn')} subtitle={
          // Neo hướng dẫn chỉ gắn khi đã tải xong bàn: tour đếm bước "Bấm vào bàn" đúng ngay từ bước đầu
          q.data ? (
            <span data-tour="map-legend">
              <Legend />
            </span>
          ) : (
            <Legend />
          )
        }
      />
      {!q.data ? (
        <Loading />
      ) : q.data.areas.length === 0 ? (
        <Empty title={t('Chưa có khu vực/bàn')}>{t('Vào Khu vực & bàn để khai báo.')}</Empty>
      ) : (
        <>
        {q.data.areas.length > 1 && (
          <Tabs
            value={q.data.areas.some((a) => a.id === area) ? area : 'all'}
            onChange={setArea}
            items={[{ id: 'all', label: t('Tất cả') }, ...q.data.areas.map((a) => ({ id: a.id, label: a.name }))]}
          />
        )}
        {q.data.areas.filter((a) => area === 'all' || a.id === area).map((a) => (
          <div key={a.id} data-tour="map-tables">
            <h3 className="mb-2 font-semibold text-slate-700">{a.name}</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
              {a.tables.map((tb) => {
                const s = STATUS[tb.status];
                return (
                  <button key={tb.id} onClick={() => click(tb)} className={`flex min-h-24 flex-col rounded-xl border-2 p-3 text-left transition-colors ${s.box}`}>
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-800">{tb.name}</span>
                      <span className={`h-2.5 w-2.5 rounded-full ${s.dot}`} />
                    </div>
                    <span className="text-xs text-slate-500">{t(s.label)}</span>
                    {tb.sessionId ? (
                      <div className="mt-auto pt-2 text-sm">
                        <div className="font-semibold tabular-nums">{fmtVnd(tb.total)}</div>
                        {tb.unpaid > 0 && tb.unpaid < tb.total && <div className="text-xs text-amber-700">{t('Còn nợ {v}', { v: fmtVnd(tb.unpaid) })}</div>}
                        <div className="text-xs text-slate-500">
                          {tb.guests > 0 && t('{n} khách', { n: tb.guests })}
                          {tb.orders > 1 && ` · ${t('{n} đơn', { n: tb.orders })}`}
                          {tb.pending > 0 && ` · ${t('{n} món chờ', { n: tb.pending })}`}
                        </div>
                      </div>
                    ) : tb.status === 'cleaning' && can('clean.confirm') ? (
                      <Button className="mt-auto" size="xs" variant="outline" onClick={(e) => { e.stopPropagation(); clean.mutate(tb.id); }}>{t('Đã dọn xong')}</Button>
                    ) : (
                      <span className="mt-auto pt-2 text-xs text-slate-400">{tb.capacity} {t('chỗ')}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        </>
      )}
      {opening && (
        <Modal open onClose={() => setOpening(null)} title={t('Mở bàn {name}', { name: opening.name })}
          footer={<><Button variant="ghost" onClick={() => setOpening(null)}>{t('Hủy')}</Button><Button onClick={() => open.mutate(opening.id)} loading={open.isPending}>{t('Mở bàn & gọi đồ')}</Button></>}>
          <Field label={t('Số khách')}><Input type="number" min={0} value={guests} onChange={(e) => setGuests(Number(e.target.value))} autoFocus /></Field>
        </Modal>
      )}
    </div>
  );
}

function Legend() {
  return (
    <span className="flex flex-wrap gap-3 text-xs">
      {(Object.keys(STATUS) as TableStatus[]).map((k) => (
        <span key={k} className="flex items-center gap-1">
          <span className={`h-2.5 w-2.5 rounded-full ${STATUS[k].dot}`} /> {t(STATUS[k].label)}
        </span>
      ))}
    </span>
  );
}
