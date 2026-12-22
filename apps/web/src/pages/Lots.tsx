// SPDX-License-Identifier: GPL-3.0-or-later
// Bánh bán sẵn theo lô: tồn từng lô và hạn dùng (bán tại quầy trừ lô gần hết hạn trước), hủy bánh hỏng / quá hạn
// có lý do, thêm lô thủ công, tồn cuối ngày (đầu ngày + làm ra − bán − hủy).
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EndOfDayDto, LotDto, MenuItemDto } from '@bakery/shared';
import { Plus } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtVnd, fromLocalInput, toLocalInput, todayIso } from '../lib/format.ts';
import { newKey } from '../lib/live.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Field, Input, Loading, Modal, PageHeader, Select, Tabs } from '../components/ui.tsx';

export default function Lots() {
  const [tab, setTab] = useState<'lots' | 'eod'>('lots');
  return (
    <div className="space-y-4">
      <PageHeader title={t('Bánh bán sẵn')} subtitle={t('Mẻ bán sẵn xong thì thành lô, hạn dùng tính từ lúc ra lò. Bán tại quầy tự trừ lô gần hết hạn trước; lô quá hạn không bán được.')} />
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'lots', label: t('Lô đang còn') },
          { id: 'eod', label: t('Tồn cuối ngày') },
        ]}
      />
      {tab === 'lots' ? <LotList /> : <EndOfDay />}
    </div>
  );
}

function LotList() {
  const q = useQuery({ queryKey: ['lots'], queryFn: () => api.get<LotDto[]>('/lots'), refetchInterval: 60_000 });
  const can = useApp((s) => s.can);
  const [waste, setWaste] = useState<LotDto | null>(null);
  const [adding, setAdding] = useState(false);
  if (!q.data) return <Loading />;
  return (
    <Card
      actions={
        can('stock.manage') && (
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus size={16} /> {t('Thêm lô thủ công')}
          </Button>
        )
      }
    >
      <div className="overflow-x-auto" data-tour="lot-list">
        <table className="w-full min-w-[640px] whitespace-nowrap text-sm [&_td]:px-2 [&_th]:px-2 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="py-1">{t('Lô')}</th>
              <th>{t('Bánh')}</th>
              <th className="text-right">{t('Còn / làm ra')}</th>
              <th>{t('Ra lò')}</th>
              <th>{t('Hạn dùng')}</th>
              <th className="text-right">{t('Giá vốn / cái')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {q.data.map((l) => (
              <tr key={l.id} className={`border-t border-slate-100 ${l.expired ? 'bg-red-50' : ''}`}>
                <td className="py-1.5">
                  {l.code} {l.batchCode && <span className="text-xs text-slate-400">{l.batchCode}</span>}
                </td>
                <td>
                  {l.name} {l.variantName}
                </td>
                <td className="text-right font-semibold tabular-nums">
                  {l.qtyLeft}/{l.qtyIn}
                </td>
                <td className="whitespace-nowrap tabular-nums">{fmtDateTime(l.madeAt)}</td>
                <td className="whitespace-nowrap tabular-nums">
                  {fmtDateTime(l.expiresAt)} {l.expired ? <Badge color="red">{t('Quá hạn')}</Badge> : l.expiringSoon ? <Badge color="amber">{t('Sắp hết hạn')}</Badge> : null}
                </td>
                <td className="text-right tabular-nums">{fmtVnd(l.unitCost)}</td>
                <td className="text-right">
                  {can('lot.waste') && (
                    <Button size="xs" variant="outline" onClick={() => setWaste(l)}>
                      {t('Hủy bánh')}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!q.data.length && <p className="py-4 text-center text-sm text-slate-500">{t('Không còn lô nào.')}</p>}
      </div>
      {waste && <WasteDialog lot={waste} onClose={() => setWaste(null)} />}
      {adding && <NewLot onClose={() => setAdding(false)} />}
    </Card>
  );
}

function WasteDialog({ lot, onClose }: { lot: LotDto; onClose: () => void }) {
  const qc = useQueryClient();
  const [qty, setQty] = useState(lot.qtyLeft);
  const [reason, setReason] = useState(lot.expired ? t('Quá hạn') : '');
  const [clientKey] = useState(newKey);
  const m = useMutation({
    mutationFn: () => api.post(`/lots/${lot.id}/waste`, { clientKey, qty, reason }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['lots'] });
      void qc.invalidateQueries({ queryKey: ['eod'] });
      void qc.invalidateQueries({ queryKey: ['menu-items'] });
      toast(t('Đã ghi hủy'));
      onClose();
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Hủy bánh lô {code}', { code: lot.code })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Đóng')}
          </Button>
          <Button variant="danger" loading={m.isPending} disabled={!reason.trim() || qty < 1} onClick={() => m.mutate()}>
            {t('Ghi hủy')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Số cái hủy')} hint={t('Lô còn {n}', { n: lot.qtyLeft })}>
          <Input type="number" min={1} max={lot.qtyLeft} value={qty} onChange={(e) => setQty(Number(e.target.value))} />
        </Field>
        <Field label={t('Lý do')}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('Hỏng, rơi, quá hạn…')} />
        </Field>
        <p className="text-sm text-slate-500 sm:col-span-2">{t('Giá trị hao hụt {v}', { v: fmtVnd(qty * lot.unitCost) })}</p>
      </div>
    </Modal>
  );
}

function NewLot({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const items = useQuery({ queryKey: ['menu-items'], queryFn: () => api.get<MenuItemDto[]>('/menu/items') });
  const lotItems = useMemo(() => (items.data ?? []).filter((i) => i.active && i.lotTracked), [items.data]);
  const [itemId, setItemId] = useState('');
  const [variantId, setVariantId] = useState('');
  const [qty, setQty] = useState(10);
  const [unitCost, setCost] = useState(0);
  const it = lotItems.find((x) => x.id === itemId) ?? lotItems[0];
  const [expires, setExpires] = useState(() => toLocalInput(Date.now() + 24 * 3600_000));
  const [note, setNote] = useState('');
  const [clientKey] = useState(newKey);
  const m = useMutation({
    mutationFn: () => api.post('/lots', { clientKey, itemId: it!.id, variantId: variantId || it!.variants[0]?.id, qty, unitCost, expiresAt: fromLocalInput(expires), note }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['lots'] });
      void qc.invalidateQueries({ queryKey: ['menu-items'] });
      toast(t('Đã thêm lô'));
      onClose();
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Thêm lô thủ công')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Đóng')}
          </Button>
          <Button loading={m.isPending} disabled={!it || !note.trim()} onClick={() => m.mutate()}>
            {t('Thêm lô')}
          </Button>
        </>
      }
    >
      {!lotItems.length ? (
        <p className="text-sm text-slate-600">{t('Chưa có bánh bán sẵn theo lô. Vào Danh mục, sửa bánh và bật Bán sẵn theo lô.')}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Bánh')}>
            <Select value={it?.id} onChange={(e) => setItemId(e.target.value)}>
              {lotItems.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </Field>
          {it && it.variants.length > 0 && (
            <Field label={t('Size')}>
              <Select value={variantId || it.variants[0]!.id} onChange={(e) => setVariantId(e.target.value)}>
                {it.variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={t('Số lượng')}>
            <Input type="number" min={1} value={qty} onChange={(e) => setQty(Math.max(1, Number(e.target.value)))} />
          </Field>
          <Field label={t('Giá vốn / cái')}>
            <Input type="number" min={0} value={unitCost} onChange={(e) => setCost(Number(e.target.value))} />
          </Field>
          <Field label={t('Hạn dùng')}>
            <Input type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </Field>
          <Field label={t('Ghi chú (bắt buộc)')} hint={t('Ví dụ: nhập từ cơ sở khác, tồn trước khi dùng phần mềm')}>
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
      )}
    </Modal>
  );
}

function EndOfDay() {
  const [day, setDay] = useState(todayIso());
  const q = useQuery({ queryKey: ['eod', day], queryFn: () => api.get<EndOfDayDto>(`/lots/end-of-day?day=${day}`) });
  return (
    <Card actions={<Input type="date" className="w-44" value={day} onChange={(e) => setDay(e.target.value)} />}>
      {!q.data ? (
        <Loading />
      ) : (
        <div className="overflow-x-auto" data-tour="lot-eod">
          <table className="w-full min-w-[640px] whitespace-nowrap text-sm [&_td]:px-2 [&_th]:px-2 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1">{t('Bánh')}</th>
                <th className="text-right">{t('Đầu ngày')}</th>
                <th className="text-right">{t('Làm ra')}</th>
                <th className="text-right">{t('Bán')}</th>
                <th className="text-right">{t('Hủy')}</th>
                <th className="text-right">{t('Cuối ngày')}</th>
                <th className="text-right">{t('Còn, hết hạn trong ngày')}</th>
                <th className="text-right">{t('Giá trị hủy')}</th>
              </tr>
            </thead>
            <tbody>
              {q.data.rows.map((r, i) => (
                <tr key={i} className="border-t border-slate-100">
                  <td className="py-1.5">
                    {r.name} {r.variantName}
                  </td>
                  <td className="text-right tabular-nums">{r.opening}</td>
                  <td className="text-right tabular-nums">{r.produced}</td>
                  <td className="text-right tabular-nums">{r.sold}</td>
                  <td className="text-right tabular-nums">{r.wasted}</td>
                  <td className="text-right font-semibold tabular-nums">{r.closing}</td>
                  <td className={`text-right tabular-nums ${r.expiredLeft ? 'font-semibold text-red-600' : ''}`}>{r.expiredLeft}</td>
                  <td className="text-right tabular-nums">{fmtVnd(r.wasteCost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!q.data.rows.length && <p className="py-4 text-center text-sm text-slate-500">{t('Ngày này không có bánh bán sẵn.')}</p>}
        </div>
      )}
    </Card>
  );
}
