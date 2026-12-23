// SPDX-License-Identifier: GPL-3.0-or-later
// Kho nguyên liệu và định mức: danh sách nguyên liệu (tồn, giá vốn bình quân, cảnh báo dưới mức tối thiểu),
// nhập kho, hao hụt / kiểm kê có lý do, sổ xuất nhập, định mức theo bánh và size.
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { INGREDIENT_MOVE_LABELS, type IngredientDto, type IngredientMoveDto, type MenuItemDto, type RecipeDto } from '@bakery/shared';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtMilli, fmtVnd, toMilli } from '../lib/format.ts';
import { newKey } from '../lib/live.ts';
import { toast, useApp } from '../lib/store.ts';
import { Badge, Button, Card, Field, Input, Loading, Modal, PageHeader, Select, Switch, Tabs } from '../components/ui.tsx';

export default function Ingredients() {
  const [tab, setTab] = useState<'stock' | 'moves' | 'recipes'>('stock');
  return (
    <div className="space-y-4">
      <PageHeader title={t('Nguyên liệu & định mức')} subtitle={t('Bắt đầu nướng một mẻ thì phần mềm tự xuất nguyên liệu theo định mức và tính giá vốn.')} />
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: 'stock', label: t('Tồn kho') },
          { id: 'moves', label: t('Sổ xuất nhập') },
          { id: 'recipes', label: t('Định mức') },
        ]}
      />
      {tab === 'stock' && <StockTab />}
      {tab === 'moves' && <MovesTab />}
      {tab === 'recipes' && <RecipesTab />}
    </div>
  );
}

const useIngredients = () => useQuery({ queryKey: ['ingredients'], queryFn: () => api.get<IngredientDto[]>('/ingredients') });

function StockTab() {
  const q = useIngredients();
  const can = useApp((s) => s.can);
  const [edit, setEdit] = useState<IngredientDto | 'new' | null>(null);
  const [inOf, setIn] = useState<IngredientDto | null>(null);
  const [adj, setAdj] = useState<IngredientDto | null>(null);
  const [kw, setKw] = useState('');
  if (!q.data) return <Loading />;
  const rows = q.data.filter((i) => !kw || i.name.toLowerCase().includes(kw.toLowerCase()) || i.code.toLowerCase().includes(kw.toLowerCase()));
  const total = q.data.reduce((n, i) => n + i.value, 0);
  return (
    <Card
      title={t('Giá trị tồn {v}', { v: fmtVnd(total) })}
      actions={
        <>
          <Input className="w-48" placeholder={t('Tìm nguyên liệu')} value={kw} onChange={(e) => setKw(e.target.value)} />
          {can('stock.manage') && (
            <Button size="sm" onClick={() => setEdit('new')} data-tour="ing-new">
              <Plus size={16} /> {t('Thêm nguyên liệu')}
            </Button>
          )}
        </>
      }
    >
      <div className="overflow-x-auto" data-tour="ing-list">
        <table className="w-full text-sm [&_td]:px-2 [&_th]:px-2 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="py-1">{t('Nguyên liệu')}</th>
              <th className="text-right">{t('Tồn')}</th>
              <th className="text-right">{t('Giá vốn / đơn vị')}</th>
              <th className="text-right">{t('Giá trị')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.id} className="border-t border-slate-100">
                <td className="py-1.5">
                  <span className={i.active ? '' : 'text-slate-400 line-through'}>{i.name}</span> {i.code && <span className="text-xs text-slate-400">{i.code}</span>} {i.low && <Badge color="red">{t('Sắp hết')}</Badge>}
                </td>
                <td className={`text-right tabular-nums ${i.stockMilli < 0 ? 'text-red-600' : ''}`}>
                  {fmtMilli(i.stockMilli)} {i.unit}
                </td>
                <td className="text-right tabular-nums">{fmtVnd(i.avgCost)}</td>
                <td className="text-right tabular-nums">{fmtVnd(i.value)}</td>
                <td className="whitespace-nowrap text-right">
                  {can('stock.manage') && (
                    <>
                      <Button size="xs" variant="outline" onClick={() => setIn(i)}>
                        {t('Nhập')}
                      </Button>{' '}
                      <Button size="xs" variant="ghost" onClick={() => setAdj(i)}>
                        {t('Hao hụt / kiểm kê')}
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => setEdit(i)} aria-label={t('Sửa')}>
                        <Pencil size={14} />
                      </Button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className="py-4 text-center text-sm text-slate-500">{t('Chưa có nguyên liệu.')}</p>}
      </div>
      {edit && <IngredientForm ing={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
      {inOf && <StockInDialog ing={inOf} onClose={() => setIn(null)} />}
      {adj && <AdjustDialog ing={adj} onClose={() => setAdj(null)} />}
    </Card>
  );
}

function IngredientForm({ ing, onClose }: { ing: IngredientDto | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ code: ing?.code ?? '', name: ing?.name ?? '', unit: ing?.unit ?? 'kg', min: ing ? String(ing.minMilli / 1000) : '0', active: ing?.active ?? true });
  const m = useMutation({
    mutationFn: () => {
      const body = { code: f.code, name: f.name, unit: f.unit, minMilli: toMilli(f.min), active: f.active };
      return ing ? api.put(`/ingredients/${ing.id}`, body) : api.post('/ingredients', body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['ingredients'] });
      toast(t('Đã lưu'));
      onClose();
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={ing ? t('Sửa nguyên liệu') : t('Thêm nguyên liệu')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Đóng')}
          </Button>
          <Button loading={m.isPending} disabled={!f.name.trim() || !f.unit.trim()} onClick={() => m.mutate()}>
            {t('Lưu')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Tên nguyên liệu')}>
          <Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <Field label={t('Mã')}>
          <Input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />
        </Field>
        <Field label={t('Đơn vị')} hint={t('Ví dụ: kg, lít, quả, hộp')}>
          <Input value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} />
        </Field>
        <Field label={t('Tồn tối thiểu')}>
          <Input inputMode="decimal" value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} />
        </Field>
        <div className="sm:col-span-2">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={f.active} onChange={(v) => setF({ ...f, active: v })} label={t('Đang dùng')} />
            <span>{t('Đang dùng')}</span>
          </label>
        </div>
      </div>
    </Modal>
  );
}

function StockInDialog({ ing, onClose }: { ing: IngredientDto; onClose: () => void }) {
  const qc = useQueryClient();
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState(ing.avgCost);
  const [supplier, setSupplier] = useState('');
  const [note, setNote] = useState('');
  const [clientKey] = useState(newKey);
  const m = useMutation({
    mutationFn: () => api.post(`/ingredients/${ing.id}/in`, { clientKey, qtyMilli: toMilli(qty), unitCost: cost, supplier, note }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['ingredients'] });
      void qc.invalidateQueries({ queryKey: ['ingredient-moves'] });
      void qc.invalidateQueries({ queryKey: ['plan'] });
      toast(t('Đã nhập kho'));
      onClose();
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Nhập kho {name}', { name: ing.name })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Đóng')}
          </Button>
          <Button loading={m.isPending} disabled={toMilli(qty) <= 0} onClick={() => m.mutate()}>
            {t('Nhập kho')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Số lượng ({unit})', { unit: ing.unit })}>
          <Input autoFocus inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
        <Field label={t('Giá nhập / {unit}', { unit: ing.unit })}>
          <Input type="number" min={0} value={cost} onChange={(e) => setCost(Number(e.target.value))} />
        </Field>
        <Field label={t('Nhà cung cấp')}>
          <Input value={supplier} onChange={(e) => setSupplier(e.target.value)} />
        </Field>
        <Field label={t('Ghi chú')}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <p className="text-sm text-slate-500 sm:col-span-2">{t('Thành tiền {v}', { v: fmtVnd(Math.round((toMilli(qty) * cost) / 1000)) })}</p>
      </div>
    </Modal>
  );
}

function AdjustDialog({ ing, onClose }: { ing: IngredientDto; onClose: () => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<'waste' | 'count'>('waste');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [clientKey] = useState(newKey);
  const m = useMutation({
    mutationFn: () => api.post(`/ingredients/${ing.id}/adjust`, { clientKey, kind, qtyMilli: toMilli(qty), reason }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['ingredients'] });
      void qc.invalidateQueries({ queryKey: ['ingredient-moves'] });
      toast(t('Đã lưu'));
      onClose();
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={t('Hao hụt / kiểm kê {name}', { name: ing.name })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Đóng')}
          </Button>
          <Button loading={m.isPending} disabled={!reason.trim() || qty === ''} onClick={() => m.mutate()}>
            {t('Lưu')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('Loại')}>
          <Select value={kind} onChange={(e) => setKind(e.target.value as 'waste' | 'count')}>
            <option value="waste">{t('Hao hụt (hỏng, đổ vỡ, hết hạn)')}</option>
            <option value="count">{t('Kiểm kê (số đếm thực tế)')}</option>
          </Select>
        </Field>
        <Field label={kind === 'waste' ? t('Số hao hụt ({unit})', { unit: ing.unit }) : t('Số đếm được ({unit})', { unit: ing.unit })} hint={t('Đang tồn {v}', { v: fmtMilli(ing.stockMilli) })}>
          <Input autoFocus inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
        <Field label={t('Lý do')} className="sm:col-span-2">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function MovesTab() {
  const ing = useIngredients();
  const [iid, setIid] = useState('');
  const q = useQuery({ queryKey: ['ingredient-moves', iid], queryFn: () => api.get<IngredientMoveDto[]>(`/ingredient-moves?limit=500${iid ? `&ingredientId=${iid}` : ''}`) });
  return (
    <Card
      actions={
        <Select className="w-56" value={iid} onChange={(e) => setIid(e.target.value)}>
          <option value="">{t('Tất cả nguyên liệu')}</option>
          {(ing.data ?? []).map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </Select>
      }
    >
      {!q.data ? (
        <Loading />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm [&_td]:px-2 [&_th]:px-2 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
            <thead className="text-left text-slate-500">
              <tr>
                <th className="py-1">{t('Thời gian')}</th>
                <th>{t('Nguyên liệu')}</th>
                <th>{t('Loại')}</th>
                <th className="text-right">{t('Số lượng')}</th>
                <th className="text-right">{t('Thành tiền')}</th>
                <th>{t('Chứng từ / lý do')}</th>
                <th>{t('Người làm')}</th>
              </tr>
            </thead>
            <tbody>
              {q.data.map((m) => (
                <tr key={m.id} className="border-t border-slate-100">
                  <td className="py-1.5 whitespace-nowrap tabular-nums">{fmtDateTime(m.createdAt)}</td>
                  <td>{m.ingredientName}</td>
                  <td>{t(INGREDIENT_MOVE_LABELS[m.kind])}</td>
                  <td className={`text-right tabular-nums ${m.qtyMilli < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                    {m.qtyMilli > 0 ? '+' : ''}
                    {fmtMilli(m.qtyMilli)} {m.unit}
                  </td>
                  <td className="text-right tabular-nums">{fmtVnd(m.amount)}</td>
                  <td>{[m.refCode, m.reason].filter(Boolean).join(' · ')}</td>
                  <td>{m.user}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!q.data.length && <p className="py-4 text-center text-sm text-slate-500">{t('Chưa có xuất nhập.')}</p>}
        </div>
      )}
    </Card>
  );
}

function RecipesTab() {
  const items = useQuery({ queryKey: ['menu-items'], queryFn: () => api.get<MenuItemDto[]>('/menu/items') });
  const recipes = useQuery({ queryKey: ['recipes'], queryFn: () => api.get<RecipeDto[]>('/recipes') });
  const can = useApp((s) => s.can);
  const [open, setOpen] = useState<{ itemId: string; variantId: string | null } | null>(null);
  const bakeItems = useMemo(() => (items.data ?? []).filter((i) => i.active && (i.lotTracked || i.orderable)), [items.data]);
  if (!items.data || !recipes.data) return <Loading />;
  const find = (itemId: string, variantId: string | null) => recipes.data.find((r) => r.itemId === itemId && r.variantId === variantId);
  return (
    <Card>
      <p className="mb-3 text-sm text-slate-500">{t('Định mức cho 1 cái bánh. Size nào chưa có định mức riêng thì dùng định mức chung của bánh.')}</p>
      <div className="overflow-x-auto" data-tour="recipe-list">
        <table className="w-full text-sm [&_td]:px-2 [&_th]:px-2 [&_td:first-child]:pl-0 [&_th:first-child]:pl-0 [&_td:last-child]:pr-0 [&_th:last-child]:pr-0">
          <thead className="text-left text-slate-500">
            <tr>
              <th className="py-1">{t('Bánh')}</th>
              <th>{t('Size')}</th>
              <th>{t('Nguyên liệu')}</th>
              <th className="text-right">{t('Giá vốn NL / cái')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {bakeItems.flatMap((it) =>
              [null, ...it.variants.map((v) => v.id)].map((vid) => {
                const r = find(it.id, vid);
                const vname = vid ? it.variants.find((v) => v.id === vid)?.name : t('Chung');
                return (
                  <tr key={`${it.id}-${vid ?? ''}`} className="border-t border-slate-100">
                    <td className="py-1.5">{it.name}</td>
                    <td>{vname}</td>
                    <td className="text-slate-600">{r ? r.lines.map((l) => `${l.name} ${fmtMilli(l.qtyMilli)} ${l.unit}`).join(', ') : <span className="text-slate-400">{vid ? t('dùng định mức chung') : t('chưa có')}</span>}</td>
                    <td className="text-right tabular-nums">{r ? fmtVnd(r.unitCost) : ''}</td>
                    <td className="text-right">
                      {can('menu.manage') && (
                        <Button size="xs" variant="outline" onClick={() => setOpen({ itemId: it.id, variantId: vid })}>
                          {r ? t('Sửa') : t('Lập')}
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
        {!bakeItems.length && <p className="py-4 text-center text-sm text-slate-500">{t('Chưa có bánh bán sẵn hoặc nhận đặt trong danh mục.')}</p>}
      </div>
      {open && <RecipeDialog itemId={open.itemId} variantId={open.variantId} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function RecipeDialog({ itemId, variantId, onClose }: { itemId: string; variantId: string | null; onClose: () => void }) {
  const qc = useQueryClient();
  const ing = useIngredients();
  const q = useQuery({ queryKey: ['recipe', itemId, variantId], queryFn: () => api.get<RecipeDto>(`/recipes/one?itemId=${itemId}${variantId ? `&variantId=${variantId}` : ''}`) });
  const [lines, setLines] = useState<{ key: string; ingredientId: string; qty: string }[] | null>(null);
  const cur = lines ?? (q.data ? q.data.lines.map((l) => ({ key: newKey(), ingredientId: l.ingredientId, qty: String(l.qtyMilli / 1000) })) : null);
  const m = useMutation({
    mutationFn: () => api.put('/recipes', { itemId, variantId, lines: (cur ?? []).filter((l) => l.ingredientId && toMilli(l.qty) > 0).map((l) => ({ ingredientId: l.ingredientId, qtyMilli: toMilli(l.qty) })) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['recipes'] });
      void qc.invalidateQueries({ queryKey: ['recipe'] });
      void qc.invalidateQueries({ queryKey: ['plan'] });
      toast(t('Đã lưu định mức'));
      onClose();
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const ings = (ing.data ?? []).filter((i) => i.active);
  const cost = (cur ?? []).reduce((n, l) => n + Math.round(((ings.find((i) => i.id === l.ingredientId)?.avgCost ?? 0) * toMilli(l.qty)) / 1000), 0);
  return (
    <Modal
      open
      onClose={onClose}
      title={q.data ? t('Định mức {name} {size}', { name: q.data.itemName, size: q.data.variantName || t('(chung)') }) : t('Định mức')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Đóng')}
          </Button>
          <Button loading={m.isPending} disabled={!cur} onClick={() => m.mutate()}>
            {t('Lưu định mức')}
          </Button>
        </>
      }
    >
      {!cur || !ing.data ? (
        <Loading />
      ) : (
        <div className="space-y-2">
          {cur.map((l) => (
            <div key={l.key} className="flex items-center gap-2">
              <Select className="flex-1" value={l.ingredientId} onChange={(e) => setLines(cur.map((x) => (x.key === l.key ? { ...x, ingredientId: e.target.value } : x)))}>
                <option value="">{t('Chọn nguyên liệu')}</option>
                {ings.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.unit})
                  </option>
                ))}
              </Select>
              <Input className="w-28" inputMode="decimal" value={l.qty} onChange={(e) => setLines(cur.map((x) => (x.key === l.key ? { ...x, qty: e.target.value } : x)))} />
              <Button size="sm" variant="ghost" onClick={() => setLines(cur.filter((x) => x.key !== l.key))} aria-label={t('Bỏ dòng')}>
                <Trash2 size={16} />
              </Button>
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => setLines([...cur, { key: newKey(), ingredientId: '', qty: '' }])}>
            <Plus size={16} /> {t('Thêm nguyên liệu')}
          </Button>
          <p className="text-right text-sm text-slate-600">{t('Giá vốn nguyên liệu dự tính {v} / cái', { v: fmtVnd(cost) })}</p>
          <p className="text-xs text-slate-500">{t('Để trống hết rồi lưu là xóa định mức này.')}</p>
        </div>
      )}
    </Modal>
  );
}
