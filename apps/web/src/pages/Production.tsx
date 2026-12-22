// SPDX-License-Identifier: GPL-3.0-or-later
// Sản xuất theo lệnh: bảng theo công đoạn (kế hoạch → nướng → trang trí → kiểm tra → đóng gói → xong),
// kế hoạch nguyên liệu trong ngày, lập mẻ bánh bán sẵn. Khuôn này dùng lại cho các phần mềm làm theo đơn.
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BATCH_SOURCE_LABELS, STAGES, STAGE_LABELS, nextStage, type BatchDto, type BatchEventDto, type MenuItemDto, type PlanDto, type Stage } from '@bakery/shared';
import { AlertTriangle, ArrowRight, CheckCircle2, ClipboardList, Plus, XCircle } from 'lucide-react';
import { ApiError, api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtMilli, fmtNum, fmtTime, fmtVnd, todayIso } from '../lib/format.ts';
import { newKey } from '../lib/live.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, Tabs } from '../components/ui.tsx';
import { LateBadge, StageBadge, imageUrl } from '../components/bakery.tsx';
import { ReasonDialog } from '../components/counter.tsx';

const BOARD: Stage[] = ['planned', 'baking', 'decorating', 'checking', 'packing'];

export default function Production() {
  const [tab, setTab] = useState<'board' | 'plan' | 'done'>('board');
  const [day, setDay] = useState(todayIso());
  const [params, setParams] = useSearchParams();
  const can = useApp((s) => s.can);
  const [creating, setCreating] = useState(false);
  const open = params.get('batch');
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Sản xuất')}
        subtitle={t('Mỗi lệnh là một mẻ bánh đi qua các công đoạn; bắt đầu nướng thì tự xuất nguyên liệu theo định mức.')}
        actions={
          can('production.plan') && (
            <Button onClick={() => setCreating(true)} data-tour="prod-new">
              <Plus size={16} /> {t('Lập mẻ bán sẵn')}
            </Button>
          )
        }
      />
      <div className="flex flex-wrap items-center gap-3" data-tour="prod-tabs">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { id: 'board', label: t('Đang làm') },
            { id: 'plan', label: t('Kế hoạch nguyên liệu') },
            { id: 'done', label: t('Đã xong / hủy') },
          ]}
        />
        {tab !== 'board' && <Input type="date" className="w-44" value={day} onChange={(e) => setDay(e.target.value)} />}
      </div>
      {tab === 'board' && <Board onOpen={(id) => setParams({ batch: id })} />}
      {tab === 'plan' && <Plan day={day} />}
      {tab === 'done' && <DoneList day={day} onOpen={(id) => setParams({ batch: id })} />}
      {creating && <NewBatch onClose={() => setCreating(false)} />}
      {open && <BatchDialog id={open} onClose={() => setParams({})} />}
    </div>
  );
}

function useBatches(q: Record<string, string>) {
  const qs = new URLSearchParams(q).toString();
  return useQuery({ queryKey: ['batches', qs], queryFn: () => api.get<BatchDto[]>(`/production/batches?${qs}`), refetchInterval: 30_000 });
}

function Board({ onOpen }: { onOpen: (id: string) => void }) {
  const q = useBatches({ stage: 'active' });
  if (!q.data) return <Loading />;
  if (!q.data.length) return <Empty icon={<ClipboardList size={36} />} title={t('Chưa có lệnh sản xuất đang làm')}>{t('Đơn đặt đủ điều kiện sẽ tự lên đây; bánh bán sẵn thì bấm Lập mẻ bán sẵn.')}</Empty>;
  return (
    <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5" data-tour="prod-board">
      {BOARD.map((s) => {
        const list = q.data.filter((b) => b.stage === s);
        return (
          <div key={s} className="rounded-xl bg-slate-100 p-2">
            <div className="mb-2 flex items-center justify-between px-1 text-sm font-semibold text-slate-700">
              {t(STAGE_LABELS[s])} <span className="text-slate-500">{list.length}</span>
            </div>
            <div className="space-y-2">
              {list.map((b) => (
                <BatchCard key={b.id} b={b} onOpen={() => onOpen(b.id)} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function BatchCard({ b, onOpen }: { b: BatchDto; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="block w-full rounded-lg border border-slate-200 bg-white p-2 text-left text-sm shadow-sm hover:border-brand-400">
      <div className="flex items-start justify-between gap-2">
        <span className="font-semibold">
          {b.name} {b.variantName} × {b.qty}
        </span>
        {b.imageId && <img src={imageUrl(b.imageId)} alt="" className="h-9 w-9 rounded object-cover" />}
      </div>
      {b.options.length > 0 && <div className="text-xs text-slate-500">{b.options.map((o) => o.name).join(', ')}</div>}
      {b.inscription && <div className="text-xs">{t('Chữ: {s}', { s: b.inscription })}</div>}
      {b.allergyNote && <div className="text-xs font-semibold text-red-600">{t('Dị ứng: {s}', { s: b.allergyNote })}</div>}
      <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-slate-500">
        <span>{b.code}</span>
        <Badge color={b.source === 'order' ? 'violet' : 'slate'}>{b.source === 'order' ? b.cakeOrderCode : t(BATCH_SOURCE_LABELS.stock)}</Badge>
        {b.dueAt && <span>{t('hạn {time}', { time: fmtTime(b.dueAt) })}</span>}
        {b.late && <LateBadge />}
        {b.reworks > 0 && <Badge color="amber">{t('làm lại {n}', { n: b.reworks })}</Badge>}
      </div>
    </button>
  );
}

function DoneList({ day, onOpen }: { day: string; onOpen: (id: string) => void }) {
  const q = useBatches({ stage: 'all', day });
  const rows = (q.data ?? []).filter((b) => b.stage === 'done' || b.stage === 'cancelled');
  if (!q.data) return <Loading />;
  return (
    <Card>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm [&_td]:px-2 [&_th]:px-2 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1">{t('Lệnh')}</th>
                <th>{t('Bánh')}</th>
                <th>{t('Nguồn')}</th>
                <th className="text-right">{t('Đạt')}</th>
                <th className="text-right">{t('Giá vốn NL')}</th>
                <th>{t('Trạng thái')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id} className="cursor-pointer border-t border-slate-100 hover:bg-slate-50" onClick={() => onOpen(b.id)}>
                  <td className="py-1.5">{b.code}</td>
                  <td>
                    {b.name} {b.variantName}
                  </td>
                  <td>{b.source === 'order' ? b.cakeOrderCode : t(BATCH_SOURCE_LABELS.stock)}</td>
                  <td className="text-right tabular-nums">
                    {b.goodQty}/{b.qty}
                  </td>
                  <td className="text-right tabular-nums">{fmtVnd(b.materialCost)}</td>
                  <td>
                    <StageBadge s={b.stage} /> {b.late && <LateBadge />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-slate-500">{t('Không có lệnh nào trong ngày.')}</p>
      )}
    </Card>
  );
}

function Plan({ day }: { day: string }) {
  const q = useQuery({ queryKey: ['plan', day], queryFn: () => api.get<PlanDto>(`/production/plan?day=${day}`) });
  if (!q.data) return <Loading />;
  const p = q.data;
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-tour="prod-plan">
      <Card title={t('Sản phẩm cần làm')}>
        {p.products.length ? (
          <table className="w-full text-sm [&_td]:px-2 [&_th]:px-2 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1">{t('Bánh')}</th>
                <th className="text-right">{t('Theo đơn')}</th>
                <th className="text-right">{t('Bán sẵn')}</th>
                <th className="text-right">{t('Tổng')}</th>
              </tr>
            </thead>
            <tbody>
              {p.products.map((r, i) => (
                <tr key={i} className="border-t border-slate-100">
                  <td className="py-1.5">
                    {r.name} {r.variantName}
                  </td>
                  <td className="text-right tabular-nums">{r.orderQty}</td>
                  <td className="text-right tabular-nums">{r.stockQty}</td>
                  <td className="text-right font-semibold tabular-nums">{r.qty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-slate-500">{t('Chưa có lệnh nào chưa nướng trong ngày này.')}</p>
        )}
        {p.missingRecipes.length > 0 && (
          <p className="mt-3 flex items-start gap-1 text-sm text-amber-700">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {t('Chưa có định mức: {list}', { list: p.missingRecipes.join(', ') })}
          </p>
        )}
      </Card>
      <Card title={t('Nguyên liệu cần')}>
        {p.materials.length ? (
          <table className="w-full text-sm [&_td]:px-2 [&_th]:px-2 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1">{t('Nguyên liệu')}</th>
                <th className="text-right">{t('Cần')}</th>
                <th className="text-right">{t('Tồn')}</th>
                <th className="text-right">{t('Thiếu')}</th>
              </tr>
            </thead>
            <tbody>
              {p.materials.map((m) => (
                <tr key={m.ingredientId} className="border-t border-slate-100">
                  <td className="py-1.5">
                    {m.name} <span className="text-slate-400">({m.unit})</span>
                  </td>
                  <td className="text-right tabular-nums">{fmtMilli(m.needMilli)}</td>
                  <td className="text-right tabular-nums">{fmtMilli(m.stockMilli)}</td>
                  <td className={`text-right tabular-nums ${m.shortMilli > 0 ? 'font-semibold text-red-600' : 'text-slate-400'}`}>{m.shortMilli > 0 ? fmtMilli(m.shortMilli) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-slate-500">{t('Không cần nguyên liệu.')}</p>
        )}
      </Card>
    </div>
  );
}

function NewBatch({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const items = useQuery({ queryKey: ['menu-items'], queryFn: () => api.get<MenuItemDto[]>('/menu/items') });
  const lotItems = useMemo(() => (items.data ?? []).filter((i) => i.active && i.lotTracked), [items.data]);
  const [itemId, setItemId] = useState('');
  const [variantId, setVariantId] = useState('');
  const [qty, setQty] = useState(10);
  const [day, setDay] = useState(todayIso());
  const [note, setNote] = useState('');
  const [clientKey] = useState(newKey);
  const it = lotItems.find((x) => x.id === itemId) ?? lotItems[0];
  const m = useMutation({
    mutationFn: () => api.post<BatchDto>('/production/batches', { clientKey, itemId: it!.id, variantId: variantId || it!.variants[0]?.id, qty, planDay: day, note }),
    onSuccess: (b) => {
      void qc.invalidateQueries({ queryKey: ['batches'] });
      void qc.invalidateQueries({ queryKey: ['plan'] });
      toast(t('Đã lập lệnh {code}', { code: b.code }));
      onClose();
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Lập mẻ bánh bán sẵn')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Đóng')}
          </Button>
          <Button loading={m.isPending} disabled={!it} onClick={() => m.mutate()}>
            {t('Lập lệnh')}
          </Button>
        </>
      }
    >
      {!items.data ? (
        <Loading />
      ) : !lotItems.length ? (
        <p className="text-sm text-slate-600">{t('Chưa có bánh bán sẵn theo lô. Vào Danh mục, sửa bánh và bật Bán sẵn theo lô.')}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('Bánh')}>
            <Select
              value={it?.id}
              onChange={(e) => {
                setItemId(e.target.value);
                setVariantId('');
              }}
            >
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
          <Field label={t('Ngày làm')}>
            <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </Field>
          <Field label={t('Ghi chú')} className="sm:col-span-2">
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
      )}
    </Modal>
  );
}

interface BatchDetail {
  batch: BatchDto;
  events: BatchEventDto[];
  materials: { name: string; unit: string; qtyMilli: number; amount: number }[];
}
const EVENT_LABELS: Record<string, string> = {
  create: 'Lập lệnh',
  stage: 'Chuyển công đoạn',
  issue: 'Xuất nguyên liệu',
  check_pass: 'Kiểm tra đạt',
  check_fail: 'Kiểm tra không đạt, làm lại',
  cancel: 'Hủy lệnh',
};

function BatchDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const can = useApp((s) => s.can);
  const q = useQuery({ queryKey: ['batch', id], queryFn: () => api.get<BatchDetail>(`/production/batches/${id}`) });
  const [failReason, setFailReason] = useState('');
  const [shortage, setShortage] = useState<{ message: string; details: { name: string; needMilli: number; stockMilli: number }[] } | null>(null);
  const [dlg, setDlg] = useState<null | 'fail' | 'cancel' | 'override'>(null);
  const [goodQty, setGoodQty] = useState<number | null>(null);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['batch', id] });
    void qc.invalidateQueries({ queryKey: ['batches'] });
    void qc.invalidateQueries({ queryKey: ['plan'] });
    void qc.invalidateQueries({ queryKey: ['cakes'] });
    void qc.invalidateQueries({ queryKey: ['cake'] });
    void qc.invalidateQueries({ queryKey: ['ingredients'] });
    void qc.invalidateQueries({ queryKey: ['lots'] });
  };
  const onErr = (e: unknown) => {
    if (e instanceof ApiError && e.code === 'SHORTAGE') setShortage({ message: e.message, details: (e.details as never) ?? [] });
    else toast(errMsg(e), 'error');
  };
  const advance = useMutation({
    mutationFn: (o: { override?: boolean; reason?: string }) => api.post(`/production/batches/${id}/advance`, { clientKey: newKey(), override: !!o.override, reason: o.reason ?? '' }),
    onSuccess: () => {
      setShortage(null);
      setDlg(null);
      refresh();
    },
    onError: onErr,
  });
  const check = useMutation({
    mutationFn: (o: { pass: boolean; reason?: string; reworkFrom?: string; override?: boolean }) => {
      if (!o.pass) setFailReason(o.reason ?? '');
      return api.post(`/production/batches/${id}/check`, { clientKey: newKey(), pass: o.pass, goodQty: o.pass && goodQty !== null ? goodQty : undefined, reason: o.reason ?? '', reworkFrom: o.reworkFrom ?? 'baking', override: !!o.override });
    },
    onSuccess: () => {
      setShortage(null);
      setDlg(null);
      refresh();
    },
    onError: onErr,
  });
  const cancel = useMutation({
    mutationFn: (reason: string) => api.post(`/production/batches/${id}/cancel`, { reason }),
    onSuccess: () => {
      setDlg(null);
      refresh();
    },
    onError: onErr,
  });
  const [rework, setRework] = useState<'baking' | 'decorating'>('baking');
  if (!q.data)
    return (
      <Modal open onClose={onClose} title={t('Lệnh sản xuất')}>
        <Loading />
      </Modal>
    );
  const { batch: b, events, materials } = q.data;
  const next = nextStage(b.route, b.stage);
  const active = b.stage !== 'done' && b.stage !== 'cancelled';
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={
        <span className="flex flex-wrap items-center gap-2">
          {b.code} <StageBadge s={b.stage} /> {b.late && <LateBadge />}
        </span>
      }
      footer={
        active &&
        can('production.update') && (
          <>
            {can('production.plan') && b.source === 'stock' && (
              <Button variant="danger" onClick={() => setDlg('cancel')}>
                <XCircle size={16} /> {t('Hủy lệnh')}
              </Button>
            )}
            {b.stage === 'checking' ? (
              <>
                <Button variant="outline" onClick={() => setDlg('fail')}>
                  {t('Không đạt')}
                </Button>
                <Button loading={check.isPending} onClick={() => check.mutate({ pass: true })}>
                  <CheckCircle2 size={16} /> {t('Đạt')}
                </Button>
              </>
            ) : (
              next && (
                <Button loading={advance.isPending} onClick={() => advance.mutate({})} data-tour="prod-advance">
                  <ArrowRight size={16} /> {b.stage === 'planned' ? t('Bắt đầu nướng (xuất nguyên liệu)') : t('Chuyển sang {s}', { s: t(STAGE_LABELS[next]) })}
                </Button>
              )
            )}
          </>
        )
      }
    >
      <div className="space-y-4 text-sm">
        <div className="flex gap-3">
          {b.imageId && (
            <a href={imageUrl(b.imageId)} target="_blank" rel="noreferrer">
              <img src={imageUrl(b.imageId)} alt={t('Ảnh mẫu')} className="h-28 w-28 rounded-lg object-cover" />
            </a>
          )}
          <div className="space-y-0.5">
            <div className="text-base font-semibold">
              {b.name} {b.variantName} × {b.qty}
            </div>
            {b.options.length > 0 && <div className="text-slate-500">{b.options.map((o) => o.name).join(', ')}</div>}
            {b.inscription && <div>{t('Chữ: {s}', { s: b.inscription })}</div>}
            {b.designNote && <div className="text-slate-600">{b.designNote}</div>}
            {b.allergyNote && <div className="font-semibold text-red-600">{t('Dị ứng khách khai báo: {s}', { s: b.allergyNote })}</div>}
            <div className="text-slate-500">
              {b.source === 'order' ? t('Đơn {code} · {name}', { code: b.cakeOrderCode, name: b.customerName }) : t(BATCH_SOURCE_LABELS.stock)}
              {b.dueAt ? ` · ${t('hạn {time}', { time: fmtDateTime(b.dueAt) })}` : ''}
            </div>
            {b.note && <div className="text-slate-500">{b.note}</div>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {b.route.map((s, i) => (
            <span key={s} className="flex items-center gap-1">
              {i > 0 && <ArrowRight size={12} className="text-slate-400" />}
              <span className={s === b.stage ? 'font-semibold text-brand-700' : STAGES.indexOf(s as (typeof STAGES)[number]) < STAGES.indexOf(b.stage as (typeof STAGES)[number]) ? 'text-slate-400 line-through' : 'text-slate-600'}>{t(STAGE_LABELS[s])}</span>
            </span>
          ))}
        </div>
        {b.stage === 'checking' && b.source === 'stock' && (
          <Field label={t('Số bánh đạt')} hint={t('Bánh bán sẵn có thể đạt một phần; phần còn lại tính hao hụt.')}>
            <Input type="number" min={0} max={b.qty} className="w-32" value={goodQty ?? b.qty} onChange={(e) => setGoodQty(Number(e.target.value))} />
          </Field>
        )}
        {shortage && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">
            <div className="font-semibold">{shortage.message}</div>
            <ul className="mt-1 list-disc pl-5">
              {shortage.details.map((d, i) => (
                <li key={i}>{t('{name}: cần {need}, còn {stock}', { name: d.name, need: fmtMilli(d.needMilli), stock: fmtMilli(d.stockMilli) })}</li>
              ))}
            </ul>
            {can('stock.override') ? (
              <Button size="sm" variant="danger" className="mt-2" onClick={() => setDlg('override')}>
                {t('Vẫn làm (ghi lý do)')}
              </Button>
            ) : (
              <p className="mt-1 text-xs">{t('Nhập thêm nguyên liệu hoặc nhờ quản lý cho phép.')}</p>
            )}
          </div>
        )}
        {materials.length > 0 && (
          <div>
            <div className="mb-1 font-semibold">{t('Nguyên liệu đã xuất')}</div>
            <ul className="space-y-0.5">
              {materials.map((m, i) => (
                <li key={i} className="flex justify-between">
                  <span>
                    {m.name}: {fmtMilli(m.qtyMilli)} {m.unit}
                  </span>
                  <span className="tabular-nums">{fmtVnd(m.amount)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-1 text-right font-semibold">{t('Giá vốn NL {v}', { v: fmtVnd(b.materialCost) })}</div>
          </div>
        )}
        <div>
          <div className="mb-1 font-semibold">{t('Lịch sử')}</div>
          <ul className="space-y-0.5 text-slate-600">
            {events.map((e, i) => (
              <li key={i}>
                <span className="text-slate-400 tabular-nums">{fmtDateTime(e.createdAt)}</span> · {t(EVENT_LABELS[e.kind] ?? e.kind)}
                {e.toStage && ` → ${t(STAGE_LABELS[e.toStage as Stage] ?? e.toStage)}`}
                {e.qty ? ` · ${fmtNum(e.qty)}` : ''}
                {e.user && ` · ${e.user}`}
                {e.reason && ` · ${e.reason}`}
              </li>
            ))}
          </ul>
        </div>
      </div>
      {dlg === 'override' && (
        <ReasonDialog title={t('Vẫn làm khi thiếu nguyên liệu')} danger okLabel={t('Vẫn làm')} busy={advance.isPending || check.isPending} onClose={() => setDlg(null)} onOk={(reason) => (b.stage === 'checking' ? check.mutate({ pass: false, reason: `${failReason} · ${reason}`, reworkFrom: rework, override: true }) : advance.mutate({ override: true, reason }))}>
          <p className="text-sm text-slate-500">{t('Tồn kho nguyên liệu có thể bị âm; nhật ký ghi lại người cho phép và lý do.')}</p>
        </ReasonDialog>
      )}
      {dlg === 'fail' && (
        <ReasonDialog title={t('Kiểm tra không đạt')} okLabel={t('Làm lại')} busy={check.isPending} onClose={() => setDlg(null)} onOk={(reason) => check.mutate({ pass: false, reason, reworkFrom: rework })}>
          <Field label={t('Làm lại từ')}>
            <Select value={rework} onChange={(e) => setRework(e.target.value as 'baking' | 'decorating')}>
              <option value="baking">{t('Nướng (xuất nguyên liệu lần nữa)')}</option>
              {b.route.includes('decorating') && <option value="decorating">{t('Trang trí')}</option>}
            </Select>
          </Field>
        </ReasonDialog>
      )}
      {dlg === 'cancel' && <ReasonDialog title={t('Hủy lệnh {code}', { code: b.code })} danger okLabel={t('Hủy lệnh')} busy={cancel.isPending} onClose={() => setDlg(null)} onOk={(reason) => cancel.mutate(reason)} />}
    </Modal>
  );
}
