// SPDX-License-Identifier: GPL-3.0-or-later
// Danh mục: nhóm món, món (giá, trạm chuẩn bị, size, nhóm tùy chọn, còn/hết) và nhóm tùy chọn dùng chung.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { STATIONS, STATION_LABELS, type CategoryDto, type MenuItemDto, type OptionGroupDto } from '@bakery/shared';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtVnd } from '../lib/format.ts';
import { toast } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, Switch, Tabs, Textarea } from '../components/ui.tsx';

export default function Menu() {
  const [tab, setTab] = useState<'items' | 'groups' | 'categories'>('items');
  return (
    <div>
      <PageHeader title={t('Danh mục')} />
      <div data-tour="menu-tabs">
        <Tabs value={tab} onChange={setTab} items={[{ id: 'items', label: t('Bánh & đồ uống') }, { id: 'groups', label: t('Nhóm tùy chọn') }, { id: 'categories', label: t('Nhóm món') }]} />
      </div>
      {tab === 'items' ? <Items /> : tab === 'groups' ? <OptionGroups /> : <Categories />}
    </div>
  );
}

type CatForm = { id: string | null; name: string; sort: number; active: boolean };

function Categories() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['menu-categories'], queryFn: () => api.get<CategoryDto[]>('/menu/categories') });
  const [f, setF] = useState<CatForm | null>(null);
  const save = useMutation({
    mutationFn: (x: CatForm) => (x.id ? api.put(`/menu/categories/${x.id}`, x) : api.post('/menu/categories', x)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['menu-categories'] });
      setF(null);
      toast(t('Đã lưu'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Card title={t('Nhóm món')} actions={<Button size="sm" onClick={() => setF({ id: null, name: '', sort: 0, active: true })}><Plus size={16} /> {t('Thêm nhóm')}</Button>}>
      {!q.data ? <Loading /> : q.data.length === 0 ? <Empty title={t('Chưa có nhóm món')} /> : (
        <div className="divide-y divide-slate-100">
          {q.data.map((c) => (
            <div key={c.id} className="flex items-center gap-2 py-2">
              <span className="font-medium">{c.name}</span>
              {!c.active && <Badge color="slate">{t('Ẩn')}</Badge>}
              <Button className="ml-auto" size="xs" variant="outline" onClick={() => setF({ id: c.id, name: c.name, sort: c.sort, active: c.active })}>{t('Sửa')}</Button>
            </div>
          ))}
        </div>
      )}
      {f && (
        <Modal open onClose={() => setF(null)} title={f.id ? t('Sửa nhóm') : t('Thêm nhóm')}
          footer={<><Button variant="ghost" onClick={() => setF(null)}>{t('Hủy')}</Button><Button onClick={() => save.mutate(f)} loading={save.isPending} disabled={!f.name}>{t('Lưu')}</Button></>}>
          <div className="space-y-3">
            <Field label={t('Tên nhóm')}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={t('Bánh kem, Bánh mì, Đồ uống…')} /></Field>
            <Field label={t('Thứ tự hiển thị')}><Input type="number" value={f.sort} onChange={(e) => setF({ ...f, sort: Number(e.target.value) })} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> {t('Đang dùng')}</label>
          </div>
        </Modal>
      )}
    </Card>
  );
}

type OptForm = { id?: string; name: string; priceDelta: number; sort: number; available?: boolean };
type GroupForm = { id: string | null; name: string; selectType: 'single' | 'multi'; required: boolean; minSelect: number; maxSelect: number; sort: number; active: boolean; options: OptForm[] };

function OptionGroups() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['menu-option-groups'], queryFn: () => api.get<OptionGroupDto[]>('/menu/option-groups') });
  const [f, setF] = useState<GroupForm | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['menu-option-groups'] });
  const save = useMutation({
    mutationFn: (x: GroupForm) => (x.id ? api.put(`/menu/option-groups/${x.id}`, x) : api.post('/menu/option-groups', x)),
    onSuccess: () => {
      refresh();
      setF(null);
      toast(t('Đã lưu'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.del(`/menu/option-groups/${id}`),
    onSuccess: () => {
      refresh();
      setF(null);
      toast(t('Đã xóa'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const optAvail = useMutation({
    mutationFn: ({ id, available }: { id: string; available: boolean }) => api.post(`/menu/options/${id}/availability`, { available }),
    onSuccess: () => {
      refresh();
      void qc.invalidateQueries({ queryKey: ['menu-items'] });
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const openNew = () => setF({ id: null, name: '', selectType: 'single', required: false, minSelect: 0, maxSelect: 0, sort: 0, active: true, options: [] });
  return (
    <Card title={t('Nhóm tùy chọn')} actions={<Button size="sm" onClick={openNew}><Plus size={16} /> {t('Thêm nhóm tùy chọn')}</Button>}>
      <p className="mb-2 text-sm text-slate-500">{t('Tạo một lần rồi gắn cho nhiều món: vị, cốt bánh, nhân, nến…')}</p>
      {!q.data ? <Loading /> : q.data.length === 0 ? <Empty title={t('Chưa có nhóm tùy chọn')} /> : (
        <div className="divide-y divide-slate-100">
          {q.data.map((g) => (
            <div key={g.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-medium">{g.name}</span>
              <Badge color={g.selectType === 'single' ? 'slate' : 'blue'}>{g.selectType === 'single' ? t('Chọn một') : t('Chọn nhiều')}</Badge>
              {g.required && <Badge color="amber">{t('Bắt buộc')}</Badge>}
              <span className="flex flex-wrap gap-1 text-sm">
                {g.options.length === 0 && <span className="text-slate-500">{t('Chưa có lựa chọn')}</span>}
                {g.options.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    title={o.available ? t('Bấm để báo hết') : t('Bấm để báo còn')}
                    onClick={() => optAvail.mutate({ id: o.id, available: !o.available })}
                    className={`rounded-full border px-2 py-0.5 text-xs ${o.available ? 'border-slate-200 text-slate-600 hover:border-red-300' : 'border-red-200 bg-red-50 text-red-600 line-through'}`}
                  >
                    {o.name}
                  </button>
                ))}
              </span>
              {!g.active && <Badge color="slate">{t('Ẩn')}</Badge>}
              <Button className="ml-auto" size="xs" variant="outline" onClick={() => setF({ id: g.id, name: g.name, selectType: g.selectType, required: g.required, minSelect: g.minSelect, maxSelect: g.maxSelect, sort: g.sort, active: g.active, options: g.options.map((o) => ({ id: o.id, name: o.name, priceDelta: o.priceDelta, sort: o.sort, available: o.available })) })}>{t('Sửa')}</Button>
            </div>
          ))}
        </div>
      )}
      {f && (
        <Modal open wide onClose={() => setF(null)} title={f.id ? t('Sửa nhóm tùy chọn') : t('Thêm nhóm tùy chọn')}
          footer={<>
            {f.id && <Button variant="ghost" className="mr-auto text-red-600" onClick={() => del.mutate(f.id!)} loading={del.isPending}><Trash2 size={16} /> {t('Xóa')}</Button>}
            <Button variant="ghost" onClick={() => setF(null)}>{t('Hủy')}</Button>
            <Button onClick={() => save.mutate(f)} loading={save.isPending} disabled={!f.name}>{t('Lưu')}</Button>
          </>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Tên nhóm tùy chọn')} className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder={t('Vị, Nhân, Cốt bánh, Đường, Đá…')} /></Field>
            <Field label={t('Kiểu chọn')}><Select value={f.selectType} onChange={(e) => setF({ ...f, selectType: e.target.value as 'single' | 'multi' })}><option value="single">{t('Chọn một')}</option><option value="multi">{t('Chọn nhiều')}</option></Select></Field>
            <Field label={t('Thứ tự')}><Input type="number" value={f.sort} onChange={(e) => setF({ ...f, sort: Number(e.target.value) })} /></Field>
            {f.selectType === 'multi' && <>
              <Field label={t('Chọn tối thiểu')}><Input type="number" value={f.minSelect} onChange={(e) => setF({ ...f, minSelect: Number(e.target.value) })} /></Field>
              <Field label={t('Chọn tối đa (0 = không giới hạn)')}><Input type="number" value={f.maxSelect} onChange={(e) => setF({ ...f, maxSelect: Number(e.target.value) })} /></Field>
            </>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.required} onChange={(e) => setF({ ...f, required: e.target.checked })} /> {t('Bắt buộc chọn')}</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> {t('Đang dùng')}</label>
            <div className="sm:col-span-2">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-sm font-medium text-slate-700">{t('Lựa chọn')}</span>
                <Button size="xs" variant="outline" onClick={() => setF({ ...f, options: [...f.options, { name: '', priceDelta: 0, sort: f.options.length }] })}><Plus size={14} /> {t('Thêm')}</Button>
              </div>
              <div className="space-y-2">
                {f.options.map((o, idx) => (
                  <div key={idx} className="flex gap-2">
                    <Input className="flex-1" placeholder={t('Tên lựa chọn')} value={o.name} onChange={(e) => setF({ ...f, options: f.options.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)) })} />
                    <Input className="w-32" type="number" placeholder={t('+ giá')} value={o.priceDelta} onChange={(e) => setF({ ...f, options: f.options.map((x, i) => (i === idx ? { ...x, priceDelta: Number(e.target.value) } : x)) })} />
                    <Button size="sm" variant="ghost" onClick={() => setF({ ...f, options: f.options.filter((_, i) => i !== idx) })}><Trash2 size={16} /></Button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Modal>
      )}
    </Card>
  );
}

type VarForm = { id?: string; name: string; price: number; sort: number };
type ItemForm = {
  id: string | null;
  categoryId: string;
  name: string;
  unit: string;
  price: number;
  station: string;
  noCook: boolean;
  available: boolean;
  prepMinutes: number;
  note: string;
  sort: number;
  active: boolean;
  variants: VarForm[];
  optionGroupIds: string[];
  lotTracked: boolean;
  shelfHours: number;
  orderable: boolean;
  leadHours: number;
  decor: boolean;
  allergens: string;
};
const BAKERY_DEFAULT = { lotTracked: false, shelfHours: 24, orderable: false, leadHours: 0, decor: false, allergens: '' };

function Items() {
  const qc = useQueryClient();
  const cats = useQuery({ queryKey: ['menu-categories'], queryFn: () => api.get<CategoryDto[]>('/menu/categories') });
  const groups = useQuery({ queryKey: ['menu-option-groups'], queryFn: () => api.get<OptionGroupDto[]>('/menu/option-groups') });
  const q = useQuery({ queryKey: ['menu-items'], queryFn: () => api.get<MenuItemDto[]>('/menu/items') });
  const [f, setF] = useState<ItemForm | null>(null);
  const catName = (id: string) => cats.data?.find((c) => c.id === id)?.name ?? '';
  const refresh = () => void qc.invalidateQueries({ queryKey: ['menu-items'] });
  const save = useMutation({
    mutationFn: (x: ItemForm) => (x.id ? api.put(`/menu/items/${x.id}`, x) : api.post('/menu/items', x)),
    onSuccess: () => {
      refresh();
      setF(null);
      toast(t('Đã lưu'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const avail = useMutation({
    mutationFn: ({ id, available }: { id: string; available: boolean }) => api.post(`/menu/items/${id}/availability`, { available }),
    onSuccess: refresh,
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const firstCat = cats.data?.[0]?.id ?? '';
  const openNew = () => setF({ id: null, categoryId: firstCat, name: '', unit: '', price: 0, station: 'quay_banh', noCook: true, available: true, prepMinutes: 0, note: '', sort: 0, active: true, variants: [], optionGroupIds: [], ...BAKERY_DEFAULT });
  const priceLabel = (it: MenuItemDto) => (it.variants.length ? `${fmtVnd(Math.min(...it.variants.map((v) => v.price)))}+` : fmtVnd(it.price));
  return (
    <Card title={t('Bánh & đồ uống')} actions={<Button size="sm" disabled={!firstCat} onClick={openNew} data-tour="menu-add"><Plus size={16} /> {t('Thêm món')}</Button>}>
      {!q.data || !cats.data ? <Loading /> : !firstCat ? <Empty title={t('Hãy tạo nhóm món trước')} /> : q.data.length === 0 ? <Empty title={t('Chưa có món')} /> : (
        <div className="overflow-hidden rounded-lg border border-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500"><tr><th className="px-3 py-2 font-medium">{t('Món')}</th><th className="px-3 py-2 font-medium">{t('Nhóm')}</th><th className="px-3 py-2 text-right font-medium">{t('Giá')}</th><th className="px-3 py-2 font-medium">{t('Còn hàng')}</th><th className="px-3 py-2" /></tr></thead>
            <tbody>
              {q.data.map((it) => (
                <tr key={it.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-medium">{it.name} {it.variants.length > 0 && <Badge color="violet">{it.variants.length} size</Badge>} {it.lotTracked && <Badge color="amber">{t('Bán sẵn theo lô')}{it.stockLeft !== null ? ` · ${it.stockLeft}` : ''}</Badge>} {it.orderable && <Badge color="teal">{t('Nhận đặt')}</Badge>} {!it.active && <Badge color="slate">{t('Ẩn')}</Badge>}</td>
                  <td className="px-3 py-2 text-slate-600">{catName(it.categoryId)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{priceLabel(it)}</td>
                  <td className="px-3 py-2"><Switch checked={it.available} onChange={(v) => avail.mutate({ id: it.id, available: v })} /></td>
                  <td className="px-3 py-2 text-right"><Button size="xs" variant="outline" onClick={() => setF({ id: it.id, categoryId: it.categoryId, name: it.name, unit: it.unit, price: it.price, station: it.station, noCook: it.noCook, available: it.available, prepMinutes: it.prepMinutes, note: it.note, sort: it.sort, active: it.active, variants: it.variants.map((v) => ({ id: v.id, name: v.name, price: v.price, sort: v.sort })), optionGroupIds: it.optionGroups.map((g) => g.id), lotTracked: it.lotTracked, shelfHours: it.shelfHours, orderable: it.orderable, leadHours: it.leadHours, decor: it.decor, allergens: it.allergens })}>{t('Sửa')}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {f && (
        <Modal open wide onClose={() => setF(null)} title={f.id ? t('Sửa món') : t('Thêm món')}
          footer={<><Button variant="ghost" onClick={() => setF(null)}>{t('Hủy')}</Button><Button onClick={() => save.mutate(f)} loading={save.isPending} disabled={!f.name || !f.categoryId}>{t('Lưu')}</Button></>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('Tên món')} className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label={t('Nhóm')}><Select value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
            <Field label={t('Đơn vị')}><Input value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} placeholder={t('cái, hộp, món…')} /></Field>
            <Field label={t('Giá (đồng)') + (f.variants.length ? ' — ' + t('dùng khi không có size') : '')}><Input type="number" value={f.price} onChange={(e) => setF({ ...f, price: Number(e.target.value) })} /></Field>
            <Field label={t('Quầy chuẩn bị')}><Select value={f.station} onChange={(e) => setF({ ...f, station: e.target.value })}>{STATIONS.map((s) => <option key={s} value={s}>{t(STATION_LABELS[s]!)}</option>)}</Select></Field>
            <Field label={t('Thời gian làm (phút)')}><Input type="number" value={f.prepMinutes} onChange={(e) => setF({ ...f, prepMinutes: Number(e.target.value) })} /></Field>
            <Field label={t('Thứ tự')}><Input type="number" value={f.sort} onChange={(e) => setF({ ...f, sort: Number(e.target.value) })} /></Field>
            <Field label={t('Ghi chú')} className="sm:col-span-2"><Textarea rows={2} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.noCook} onChange={(e) => setF({ ...f, noCook: e.target.checked })} /> {t('Không cần chuẩn bị tại quầy (bánh bày sẵn, nước đóng chai)')}</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> {t('Đang bán')}</label>

            <div className="grid gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 sm:col-span-2 sm:grid-cols-2" data-tour="menu-bakery">
              <div className="text-sm font-medium text-slate-700 sm:col-span-2">{t('Tiệm bánh')}</div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.lotTracked} onChange={(e) => setF({ ...f, lotTracked: e.target.checked, noCook: e.target.checked ? true : f.noCook })} /> {t('Bánh bán sẵn, quản lý theo lô và hạn dùng')}</label>
              <Field label={t('Hạn dùng sau khi ra lò (giờ)')}><Input type="number" min={0} value={f.shelfHours} disabled={!f.lotTracked} onChange={(e) => setF({ ...f, shelfHours: Number(e.target.value) })} /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.orderable} onChange={(e) => setF({ ...f, orderable: e.target.checked })} /> {t('Nhận đặt trước')}</label>
              <Field label={t('Đặt trước tối thiểu (giờ)')}><Input type="number" min={0} value={f.leadHours} disabled={!f.orderable} onChange={(e) => setF({ ...f, leadHours: Number(e.target.value) })} /></Field>
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.decor} onChange={(e) => setF({ ...f, decor: e.target.checked })} /> {t('Có công đoạn trang trí (kem, chữ, hoa)')}</label>
              <Field label={t('Thành phần có thể gây dị ứng')} className="sm:col-span-2"><Input value={f.allergens} placeholder={t('Sữa, trứng, gluten, các loại hạt…')} onChange={(e) => setF({ ...f, allergens: e.target.value })} /></Field>
            </div>

            <div className="sm:col-span-2">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-sm font-medium text-slate-700">{t('Size (biến thể)')}</span>
                <Button size="xs" variant="outline" onClick={() => setF({ ...f, variants: [...f.variants, { name: '', price: f.price, sort: f.variants.length }] })}><Plus size={14} /> {t('Thêm size')}</Button>
              </div>
              <p className="mb-2 text-xs text-slate-400">{t('Không có size thì dùng giá chung. Có nhiều size thì khách phải chọn khi gọi.')}</p>
              <div className="space-y-2">
                {f.variants.map((v, idx) => (
                  <div key={idx} className="flex gap-2">
                    <Input className="flex-1" placeholder={t('Tên size (S, M, L, Nóng, Đá…)')} value={v.name} onChange={(e) => setF({ ...f, variants: f.variants.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)) })} />
                    <Input className="w-32" type="number" placeholder={t('Giá')} value={v.price} onChange={(e) => setF({ ...f, variants: f.variants.map((x, i) => (i === idx ? { ...x, price: Number(e.target.value) } : x)) })} />
                    <Button size="sm" variant="ghost" onClick={() => setF({ ...f, variants: f.variants.filter((_, i) => i !== idx) })}><Trash2 size={16} /></Button>
                  </div>
                ))}
              </div>
            </div>

            <div className="sm:col-span-2">
              <span className="text-sm font-medium text-slate-700">{t('Nhóm tùy chọn áp dụng')}</span>
              {!groups.data || groups.data.length === 0 ? (
                <p className="mt-1 text-xs text-slate-400">{t('Chưa có nhóm tùy chọn. Tạo ở tab “Nhóm tùy chọn”.')}</p>
              ) : (
                <div className="mt-1 flex flex-wrap gap-2">
                  {groups.data.filter((g) => g.active || f.optionGroupIds.includes(g.id)).map((g) => {
                    const on = f.optionGroupIds.includes(g.id);
                    return (
                      <button key={g.id} type="button" onClick={() => setF({ ...f, optionGroupIds: on ? f.optionGroupIds.filter((x) => x !== g.id) : [...f.optionGroupIds, g.id] })}
                        className={'rounded-full border px-3 py-1 text-sm ' + (on ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200 text-slate-600')}>
                        {g.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </Modal>
      )}
    </Card>
  );
}
