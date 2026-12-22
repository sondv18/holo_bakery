// SPDX-License-Identifier: GPL-3.0-or-later
// Nhận / sửa đơn đặt bánh: khách, giờ nhận (lưu mili-giây UTC, nhập theo giờ máy), cách nhận, các dòng bánh
// (size, vị theo nhóm tùy chọn, chữ trang trí, mô tả mẫu, ảnh mẫu), dị ứng do khách khai báo, giảm giá, cọc.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CAKE_CHANNELS, CAKE_CHANNEL_LABELS, FULFILS, FULFIL_LABELS, type BakerySettingsDto, type CakeOrderDto, type MenuItemDto } from '@bakery/shared';
import { Plus, Trash2 } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtVnd, fromLocalInput, toLocalInput } from '../lib/format.ts';
import { newKey } from '../lib/live.ts';
import { toast, useApp } from '../lib/store.ts';
import { Button, Card, Field, Input, Loading, PageHeader, Select, Textarea } from '../components/ui.tsx';
import { ImagePicker } from '../components/bakery.tsx';

interface LineForm {
  key: string;
  id?: string;
  itemId: string;
  variantId?: string;
  optionIds: string[];
  qty: number;
  inscription: string;
  designNote: string;
  imageId: string | null;
}
interface Form {
  channel: (typeof CAKE_CHANNELS)[number];
  customerName: string;
  customerPhone: string;
  pickupAt: string; // datetime-local
  fulfil: (typeof FULFILS)[number];
  address: string;
  deliveryFee: number;
  discount: number;
  discountReason: string;
  allergyNote: string;
  note: string;
  deposit: string; // rỗng = theo % cài đặt
  items: LineForm[];
  reason: string;
}

function defaultsFor(it: MenuItemDto): Pick<LineForm, 'variantId' | 'optionIds'> {
  return {
    variantId: it.variants.length === 1 ? it.variants[0]!.id : it.variants[0]?.id,
    optionIds: it.optionGroups.filter((g) => g.active && g.required && g.selectType === 'single').map((g) => g.options.find((o) => o.available)?.id ?? '').filter(Boolean),
  };
}

export default function CakeForm() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const can = useApp((s) => s.can);
  const items = useQuery({ queryKey: ['menu-items'], queryFn: () => api.get<MenuItemDto[]>('/menu/items') });
  const settings = useQuery({ queryKey: ['bakery-settings'], queryFn: () => api.get<BakerySettingsDto>('/bakery/settings') });
  const existing = useQuery({ queryKey: ['cake', id], queryFn: () => api.get<CakeOrderDto>(`/cakes/${id}`), enabled: !!id });
  const orderable = useMemo(() => (items.data ?? []).filter((i) => i.active && i.orderable), [items.data]);
  const [clientKey] = useState(newKey);
  const [f, setF] = useState<Form | null>(null);

  useEffect(() => {
    if (f) return;
    if (id && existing.data) {
      const o = existing.data;
      setF({
        channel: o.channel,
        customerName: o.customerName,
        customerPhone: o.customerPhone,
        pickupAt: toLocalInput(o.pickupAt),
        fulfil: o.fulfil,
        address: o.address,
        deliveryFee: o.deliveryFee,
        discount: o.discount,
        discountReason: o.discountReason,
        allergyNote: o.allergyNote,
        note: o.note,
        deposit: String(o.depositRequired),
        items: o.items.map((x) => ({ key: x.id, id: x.id, itemId: x.itemId, variantId: x.variantId ?? undefined, optionIds: x.optionIds, qty: x.qty, inscription: x.inscription, designNote: x.designNote, imageId: x.imageId })),
        reason: '',
      });
    } else if (!id && orderable.length) {
      const first = orderable[0]!;
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(17, 0, 0, 0);
      setF({
        channel: 'counter',
        customerName: '',
        customerPhone: '',
        pickupAt: toLocalInput(tomorrow.getTime()),
        fulfil: 'pickup',
        address: '',
        deliveryFee: 0,
        discount: 0,
        discountReason: '',
        allergyNote: '',
        note: '',
        deposit: '',
        items: [{ key: newKey(), itemId: first.id, ...defaultsFor(first), qty: 1, inscription: '', designNote: '', imageId: null }],
        reason: '',
      });
    }
  }, [id, existing.data, orderable, f]);

  const itemOf = (iid: string) => (items.data ?? []).find((x) => x.id === iid);
  const linePrice = (l: LineForm) => {
    const it = itemOf(l.itemId);
    if (!it) return 0;
    const v = it.variants.find((x) => x.id === l.variantId);
    const opts = it.optionGroups.flatMap((g) => g.options).filter((o) => l.optionIds.includes(o.id));
    return (v ? v.price : it.price) + opts.reduce((n, o) => n + o.priceDelta, 0);
  };
  const subtotal = f ? f.items.reduce((n, l) => n + linePrice(l) * l.qty, 0) : 0;
  const total = f ? subtotal + f.deliveryFee - f.discount : 0;
  const pct = settings.data?.depositPercent ?? 30;
  const autoDeposit = Math.min(total, Math.ceil((total * pct) / 100 / 1000) * 1000);

  const save = useMutation({
    mutationFn: (x: Form) => {
      const body = {
        channel: x.channel,
        customerName: x.customerName,
        customerPhone: x.customerPhone,
        pickupAt: fromLocalInput(x.pickupAt),
        fulfil: x.fulfil,
        address: x.address,
        deliveryFee: x.deliveryFee,
        discount: x.discount,
        discountReason: x.discountReason,
        allergyNote: x.allergyNote,
        note: x.note,
        depositRequired: x.deposit === '' ? undefined : Number(x.deposit),
        items: x.items.map((l) => ({ id: l.id, itemId: l.itemId, variantId: l.variantId, optionIds: l.optionIds, qty: l.qty, inscription: l.inscription, designNote: l.designNote, imageId: l.imageId })),
      };
      return id ? api.put<CakeOrderDto>(`/cakes/${id}`, { ...body, reason: x.reason }) : api.post<CakeOrderDto>('/cakes', { ...body, clientKey });
    },
    onSuccess: (o) => {
      void qc.invalidateQueries({ queryKey: ['cakes'] });
      void qc.invalidateQueries({ queryKey: ['cake', o.id] });
      toast(id ? t('Đã lưu') : t('Đã nhận đơn {code}', { code: o.code }));
      nav(`/cakes/${o.id}`, { replace: true });
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });

  if (!items.data || (id && !existing.data)) return <Loading />;
  if (!orderable.length)
    return (
      <Card>
        <p className="text-sm text-slate-600">{t('Chưa có bánh nhận đặt trước. Vào Danh mục, sửa bánh và bật Nhận đặt trước.')}</p>
      </Card>
    );
  if (!f) return <Loading />;
  const setLine = (k: string, patch: Partial<LineForm>) => setF({ ...f, items: f.items.map((l) => (l.key === k ? { ...l, ...patch } : l)) });

  return (
    <div className="space-y-4">
      <PageHeader title={id ? t('Sửa đơn đặt {code}', { code: existing.data!.code }) : t('Nhận đơn đặt bánh')} back={<Button size="sm" variant="ghost" onClick={() => nav(-1)}>{t('Quay lại')}</Button>} />
      <Card title={t('Khách và giờ nhận')}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-tour="cake-customer">
          <Field label={t('Tên khách')}>
            <Input value={f.customerName} onChange={(e) => setF({ ...f, customerName: e.target.value })} />
          </Field>
          <Field label={t('Số điện thoại')}>
            <Input value={f.customerPhone} inputMode="tel" onChange={(e) => setF({ ...f, customerPhone: e.target.value })} />
          </Field>
          <Field label={t('Giờ nhận bánh')}>
            <Input type="datetime-local" value={f.pickupAt} onChange={(e) => setF({ ...f, pickupAt: e.target.value })} />
          </Field>
          <Field label={t('Kênh nhận đơn')}>
            <Select value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value as Form['channel'] })}>
              {CAKE_CHANNELS.map((c) => (
                <option key={c} value={c}>
                  {t(CAKE_CHANNEL_LABELS[c])}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('Cách nhận')}>
            <Select value={f.fulfil} onChange={(e) => setF({ ...f, fulfil: e.target.value as Form['fulfil'] })}>
              {FULFILS.map((c) => (
                <option key={c} value={c}>
                  {t(FULFIL_LABELS[c])}
                </option>
              ))}
            </Select>
          </Field>
          {f.fulfil === 'delivery' && (
            <>
              <Field label={t('Địa chỉ giao')} className="lg:col-span-2">
                <Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
              </Field>
              <Field label={t('Phí giao')}>
                <Input type="number" min={0} value={f.deliveryFee} onChange={(e) => setF({ ...f, deliveryFee: Number(e.target.value) })} />
              </Field>
            </>
          )}
          <Field label={t('Dị ứng khách khai báo')} className="sm:col-span-2" hint={t('Ghi đúng lời khách; tiệm không tự suy đoán thành phần an toàn.')}>
            <Input value={f.allergyNote} onChange={(e) => setF({ ...f, allergyNote: e.target.value })} placeholder={t('Ví dụ: dị ứng đậu phộng')} />
          </Field>
          <Field label={t('Ghi chú')} className="sm:col-span-2">
            <Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          </Field>
        </div>
      </Card>

      <Card
        title={t('Bánh đặt')}
        actions={
          <Button size="sm" variant="outline" onClick={() => setF({ ...f, items: [...f.items, { key: newKey(), itemId: orderable[0]!.id, ...defaultsFor(orderable[0]!), qty: 1, inscription: '', designNote: '', imageId: null }] })}>
            <Plus size={16} /> {t('Thêm bánh')}
          </Button>
        }
      >
        <div className="space-y-4" data-tour="cake-lines">
          {f.items.map((l) => {
            const it = itemOf(l.itemId);
            return (
              <div key={l.key} className="rounded-lg border border-slate-200 p-3">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label={t('Bánh')}>
                    <Select
                      value={l.itemId}
                      onChange={(e) => {
                        const n = itemOf(e.target.value)!;
                        setLine(l.key, { itemId: n.id, ...defaultsFor(n) });
                      }}
                    >
                      {orderable.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  {it && it.variants.length > 0 && (
                    <Field label={t('Size')}>
                      <Select value={l.variantId ?? ''} onChange={(e) => setLine(l.key, { variantId: e.target.value })}>
                        {it.variants.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name} · {fmtVnd(v.price)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )}
                  {it?.optionGroups
                    .filter((g) => g.active)
                    .map((g) =>
                      g.selectType === 'single' ? (
                        <Field key={g.id} label={g.name}>
                          <Select
                            value={g.options.find((o) => l.optionIds.includes(o.id))?.id ?? ''}
                            onChange={(e) => setLine(l.key, { optionIds: [...l.optionIds.filter((x) => !g.options.some((o) => o.id === x)), e.target.value].filter(Boolean) })}
                          >
                            {!g.required && <option value="">{t('Không chọn')}</option>}
                            {g.options.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.name}
                                {o.priceDelta ? ` (+${fmtVnd(o.priceDelta)})` : ''}
                              </option>
                            ))}
                          </Select>
                        </Field>
                      ) : (
                        <Field key={g.id} label={g.name}>
                          <div className="flex flex-wrap gap-2 pt-1">
                            {g.options.map((o) => (
                              <label key={o.id} className="flex items-center gap-1 text-sm">
                                <input
                                  type="checkbox"
                                  checked={l.optionIds.includes(o.id)}
                                  onChange={(e) => setLine(l.key, { optionIds: e.target.checked ? [...l.optionIds, o.id] : l.optionIds.filter((x) => x !== o.id) })}
                                />
                                {o.name}
                              </label>
                            ))}
                          </div>
                        </Field>
                      ),
                    )}
                  <Field label={t('Số lượng')}>
                    <Input type="number" min={1} value={l.qty} onChange={(e) => setLine(l.key, { qty: Math.max(1, Number(e.target.value)) })} />
                  </Field>
                  <Field label={t('Chữ trang trí')} className="sm:col-span-2">
                    <Input value={l.inscription} onChange={(e) => setLine(l.key, { inscription: e.target.value })} placeholder={t('Ví dụ: Mừng sinh nhật bé Na')} />
                  </Field>
                  <Field label={t('Mô tả mẫu')} className="sm:col-span-2">
                    <Textarea rows={2} value={l.designNote} onChange={(e) => setLine(l.key, { designNote: e.target.value })} />
                  </Field>
                  <Field label={t('Ảnh mẫu')} className="sm:col-span-2">
                    <ImagePicker value={l.imageId} onChange={(v) => setLine(l.key, { imageId: v })} />
                  </Field>
                  <div className="flex items-end justify-between gap-2 sm:col-span-2">
                    <div className="text-sm text-slate-500">
                      {it?.allergens ? t('Thành phần: {a}', { a: it.allergens }) : ''}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-semibold tabular-nums">{fmtVnd(linePrice(l) * l.qty)}</span>
                      {f.items.length > 1 && (
                        <Button size="sm" variant="ghost" onClick={() => setF({ ...f, items: f.items.filter((x) => x.key !== l.key) })} aria-label={t('Bỏ dòng')}>
                          <Trash2 size={16} />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card title={t('Tiền')}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-tour="cake-money">
          {can('order.price') && (
            <>
              <Field label={t('Giảm giá')}>
                <Input type="number" min={0} value={f.discount} onChange={(e) => setF({ ...f, discount: Number(e.target.value) })} />
              </Field>
              <Field label={t('Lý do giảm giá')}>
                <Input value={f.discountReason} onChange={(e) => setF({ ...f, discountReason: e.target.value })} />
              </Field>
            </>
          )}
          <Field label={t('Tiền cọc cần thu')} hint={t('Để trống: {p}% giá trị đơn ({v})', { p: pct, v: fmtVnd(autoDeposit) })}>
            <Input type="number" min={0} value={f.deposit} placeholder={String(autoDeposit)} onChange={(e) => setF({ ...f, deposit: e.target.value })} />
          </Field>
          <div className="flex flex-col justify-end text-right">
            <div className="text-sm text-slate-500">{t('Tiền bánh {a} · phí giao {b}', { a: fmtVnd(subtotal), b: fmtVnd(f.deliveryFee) })}</div>
            <div className="text-xl font-semibold tabular-nums">{fmtVnd(total)}</div>
          </div>
        </div>
      </Card>

      {id && (
        <Card>
          <Field label={t('Lý do sửa (bắt buộc)')} hint={t('Đổi chữ, mẫu, size hoặc vị thì khách phải duyệt mẫu lại.')}>
            <Input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
          </Field>
        </Card>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => nav(-1)}>
          {t('Hủy')}
        </Button>
        <Button loading={save.isPending} disabled={!f.customerName.trim() || !f.pickupAt || (!!id && !f.reason.trim())} onClick={() => save.mutate(f)} data-tour="cake-save">
          {id ? t('Lưu thay đổi') : t('Nhận đơn')}
        </Button>
      </div>
    </div>
  );
}
