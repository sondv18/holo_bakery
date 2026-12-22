// SPDX-License-Identifier: GPL-3.0-or-later
// Thành phần dùng chung của bán tại quầy: lưới chọn món, hộp chọn size / vị / cốt / nhân,
// nhãn trạng thái đơn – thanh toán – món, hộp nhập lý do, chọn bàn.
import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ORDER_STATUS_LABELS,
  PAY_STATUS_LABELS,
  SERVICE_MODE_LABELS,
  type CategoryDto,
  type MenuItemDto,
  type OrderItemStatus,
  type OrderStatus,
  type PayStatus,
  type SelectedOptionDto,
  type ServiceMode,
  type TableMapDto,
} from '@bakery/shared';
import { Minus, Plus } from 'lucide-react';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtVnd } from '../lib/format.ts';
import { newKey } from '../lib/live.ts';
import { Badge, Button, Empty, Field, Input, Loading, Modal, Select, cx } from './ui.tsx';

// ---------- nhãn trạng thái
const ORDER_COLOR: Record<OrderStatus, string> = { draft: 'slate', placed: 'amber', done: 'blue', handed: 'emerald', cancelled: 'red' };
const PAY_COLOR: Record<PayStatus, string> = { unpaid: 'amber', partial: 'violet', paid: 'emerald', refunded: 'red' };
export const ITEM_STATUS: Record<OrderItemStatus, { label: string; color: string }> = {
  held: { label: 'Chưa gửi', color: 'slate' },
  queued: { label: 'Chờ pha', color: 'slate' },
  making: { label: 'Đang chuẩn bị', color: 'amber' },
  ready: { label: 'Chờ giao', color: 'blue' },
  served: { label: 'Đã giao', color: 'emerald' },
  void: { label: 'Đã hủy', color: 'red' },
};
export const OrderBadge = ({ s }: { s: OrderStatus }) => <Badge color={ORDER_COLOR[s]}>{t(ORDER_STATUS_LABELS[s])}</Badge>;
export const PayBadge = ({ s }: { s: PayStatus }) => <Badge color={PAY_COLOR[s]}>{t(PAY_STATUS_LABELS[s])}</Badge>;
export const ItemBadge = ({ s }: { s: OrderItemStatus }) => <Badge color={ITEM_STATUS[s].color}>{t(ITEM_STATUS[s].label)}</Badge>;
export const modeLabel = (m: ServiceMode) => t(SERVICE_MODE_LABELS[m]);

/** "L · 50%, Ít đá, Trân châu" */
export function optText(variantName: string, options: SelectedOptionDto[]): string {
  return [variantName, options.map((o) => o.name).join(', ')].filter(Boolean).join(' · ');
}

// ---------- dữ liệu danh mục
export function useMenu() {
  const cats = useQuery({ queryKey: ['menu-categories'], queryFn: () => api.get<CategoryDto[]>('/menu/categories') });
  const items = useQuery({ queryKey: ['menu-items'], queryFn: () => api.get<MenuItemDto[]>('/menu/items') });
  return { cats: cats.data, items: items.data };
}

/** Một món trong giỏ (chưa gửi). */
export interface CartLine {
  key: string;
  item: MenuItemDto;
  variantId?: string;
  optionIds: string[];
  qty: number;
  note: string;
}
export function linePrice(l: CartLine): number {
  const v = l.item.variants.find((x) => x.id === l.variantId);
  const base = v ? v.price : l.item.price;
  const opts = l.item.optionGroups.flatMap((g) => g.options).filter((o) => l.optionIds.includes(o.id));
  return base + opts.reduce((n, o) => n + o.priceDelta, 0);
}
export function lineDesc(l: CartLine): string {
  const v = l.item.variants.find((x) => x.id === l.variantId)?.name ?? '';
  const opts = l.item.optionGroups.flatMap((g) => g.options.filter((o) => l.optionIds.includes(o.id)).map((o) => o.name));
  return [v, opts.join(', ')].filter(Boolean).join(' · ');
}
export const toInput = (l: CartLine) => ({ itemId: l.item.id, variantId: l.variantId, optionIds: l.optionIds, qty: l.qty, note: l.note });
/** Món cần mở hộp chọn (có nhiều size hoặc có nhóm tùy chọn). */
export const needsDialog = (it: MenuItemDto) => it.variants.length > 1 || it.optionGroups.some((g) => g.active && g.options.length > 0);

/** Lưới chọn món theo nhóm, tìm kiếm không dấu. */
export function MenuGrid({ onPick, disabled }: { onPick: (it: MenuItemDto) => void; disabled?: boolean }) {
  const { cats, items } = useMenu();
  const [cat, setCat] = useState('');
  const [search, setSearch] = useState('');
  const list = useMemo(() => {
    const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();
    return (items ?? []).filter((i) => i.active && (!cat || i.categoryId === cat) && (!search || norm(i.name).includes(norm(search))));
  }, [items, cat, search]);
  if (!cats || !items) return <Loading />;
  const price = (it: MenuItemDto) => (it.variants.length ? fmtVnd(Math.min(...it.variants.map((v) => v.price))) : fmtVnd(it.price));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button onClick={() => setCat('')} className={cx('rounded-full px-3 py-1 text-sm', !cat ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-700')}>
          {t('Tất cả')}
        </button>
        {cats
          .filter((c) => c.active)
          .map((c) => (
            <button key={c.id} onClick={() => setCat(c.id)} className={cx('rounded-full px-3 py-1 text-sm', cat === c.id ? 'bg-brand-600 text-white' : 'bg-slate-200 text-slate-700')}>
              {c.name}
            </button>
          ))}
      </div>
      <Input placeholder={t('Tìm món…')} value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
        {list.map((it) => (
          <button
            key={it.id}
            disabled={disabled || !it.available || it.stockLeft === 0}
            onClick={() => onPick(it)}
            className="flex min-h-20 flex-col rounded-lg border border-slate-200 bg-white p-2 text-left hover:border-brand-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="line-clamp-2 text-sm font-medium">{it.name}</span>
            <span className="mt-auto text-sm font-semibold text-brand-700">
              {price(it)}
              {it.variants.length > 1 && <span className="ml-1 text-[11px] font-normal text-slate-400">{it.variants.map((v) => v.name).join('/')}</span>}
            </span>
            {!it.available && <span className="text-[11px] text-red-600">{t('Hết món')}</span>}
            {it.available && it.stockLeft != null && (
              <span className={`text-[11px] ${it.stockLeft === 0 ? 'text-red-600' : it.stockLeft <= 3 ? 'text-amber-600' : 'text-slate-500'}`}>
                {it.stockLeft === 0 ? t('Hết bánh bán sẵn') : t('Còn {n}', { n: it.stockLeft })}
              </span>
            )}
          </button>
        ))}
        {list.length === 0 && (
          <div className="col-span-full">
            <Empty title={t('Không có món')} />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Hộp chọn size + nhóm tùy chọn (vị / cốt / nhân…) theo luật single / multi / bắt buộc / tối đa.
 * Dùng khi thêm món mới hoặc sửa món chưa làm (BR-02).
 */
export function OptionDialog({
  item,
  initial,
  title,
  okLabel,
  hideQty,
  onClose,
  onOk,
}: {
  item: MenuItemDto;
  initial?: Partial<CartLine>;
  title?: string;
  okLabel?: string;
  hideQty?: boolean;
  onClose: () => void;
  onOk: (l: CartLine) => void;
}) {
  const groups = item.optionGroups.filter((g) => g.active);
  const [variantId, setVariantId] = useState<string | undefined>(initial?.variantId ?? (item.variants.length === 1 ? item.variants[0]!.id : undefined));
  const [sel, setSel] = useState<string[]>(
    initial?.optionIds ??
      // mặc định chọn lựa chọn đầu của nhóm bắt buộc chọn một
      groups.filter((g) => g.required && g.selectType === 'single').map((g) => g.options.find((o) => o.available)?.id ?? '').filter(Boolean),
  );
  const [qty, setQty] = useState(initial?.qty ?? 1);
  const [note, setNote] = useState(initial?.note ?? '');
  const line: CartLine = { key: initial?.key ?? newKey(), item, variantId, optionIds: sel, qty, note };
  const problems: string[] = [];
  if (item.variants.length > 1 && !variantId) problems.push(t('Chọn size'));
  for (const g of groups) {
    const n = g.options.filter((o) => sel.includes(o.id)).length;
    const min = g.required ? Math.max(1, g.minSelect) : g.minSelect;
    const max = g.selectType === 'single' ? 1 : g.maxSelect || 99;
    if (n < min) problems.push(t('Chọn {name}', { name: g.name }));
    if (n > max) problems.push(t('{name}: tối đa {n}', { name: g.name, n: max }));
  }
  const toggle = (gid: string, oid: string, single: boolean) => {
    const g = groups.find((x) => x.id === gid)!;
    const inGroup = g.options.map((o) => o.id);
    setSel((s) => (single ? [...s.filter((x) => !inGroup.includes(x)), ...(s.includes(oid) && !g.required ? [] : [oid])] : s.includes(oid) ? s.filter((x) => x !== oid) : [...s, oid]));
  };
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={title ?? item.name}
      footer={
        <>
          <span className="mr-auto self-center text-lg font-bold text-brand-700">{fmtVnd(linePrice(line) * (hideQty ? 1 : qty))}</span>
          <Button variant="ghost" onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button onClick={() => onOk(line)} disabled={problems.length > 0} title={problems.join(', ')}>
            {okLabel ?? t('Thêm vào đơn')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {item.variants.length > 1 && (
          <div>
            <div className="mb-1 text-sm font-semibold text-slate-700">
              {t('Size')} <span className="text-red-600">*</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {item.variants.map((v) => (
                <Choice key={v.id} on={variantId === v.id} onClick={() => setVariantId(v.id)}>
                  {v.name} · {fmtVnd(v.price)}
                </Choice>
              ))}
            </div>
          </div>
        )}
        {groups.map((g) => (
          <div key={g.id}>
            <div className="mb-1 text-sm font-semibold text-slate-700">
              {g.name} {g.required && <span className="text-red-600">*</span>}
              <span className="ml-2 text-xs font-normal text-slate-400">{g.selectType === 'single' ? t('Chọn một') : g.maxSelect ? t('Tối đa {n}', { n: g.maxSelect }) : t('Chọn nhiều')}</span>
            </div>
            <div className="flex flex-wrap gap-2">
              {g.options.map((o) => (
                <Choice key={o.id} on={sel.includes(o.id)} disabled={!o.available} onClick={() => toggle(g.id, o.id, g.selectType === 'single')}>
                  {o.name}
                  {o.priceDelta > 0 && <span className="ml-1 text-xs opacity-80">+{fmtVnd(o.priceDelta)}</span>}
                  {!o.available && <span className="ml-1 text-xs">({t('hết')})</span>}
                </Choice>
              ))}
            </div>
          </div>
        ))}
        <div className="flex flex-wrap items-end gap-3">
          {!hideQty && (
            <Field label={t('Số lượng')}>
              <QtyStepper value={qty} onChange={setQty} />
            </Field>
          )}
          <Field label={t('Ghi chú')} className="min-w-48 flex-1">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('ít ngọt, thêm đá riêng…')} />
          </Field>
        </div>
        {problems.length > 0 && <div className="text-sm text-amber-700">{problems.join(' · ')}</div>}
      </div>
    </Modal>
  );
}

function Choice({ on, disabled, onClick, children }: { on: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'rounded-lg border px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40',
        on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-brand-400',
      )}
    >
      {children}
    </button>
  );
}

export function QtyStepper({ value, onChange, min = 1 }: { value: number; onChange: (n: number) => void; min?: number }) {
  return (
    <div className="flex items-center gap-1">
      <Button size="sm" variant="outline" onClick={() => onChange(Math.max(min, value - 1))} aria-label="-">
        <Minus size={14} />
      </Button>
      <span className="w-8 text-center tabular-nums">{value}</span>
      <Button size="sm" variant="outline" onClick={() => onChange(value + 1)} aria-label="+">
        <Plus size={14} />
      </Button>
    </div>
  );
}

/** Giỏ món chưa gửi: sửa số lượng, bỏ món, sửa tùy chọn. */
export function Cart({ lines, setLines, onEdit }: { lines: CartLine[]; setLines: (f: (l: CartLine[]) => CartLine[]) => void; onEdit: (l: CartLine) => void }) {
  if (!lines.length) return <div className="py-6 text-center text-sm text-slate-400">{t('Chưa chọn món')}</div>;
  return (
    <div className="divide-y divide-slate-100">
      {lines.map((l) => (
        <div key={l.key} className="flex items-center gap-2 py-2 text-sm">
          <button className="min-w-0 flex-1 text-left" onClick={() => onEdit(l)} title={t('Sửa')}>
            <div className="truncate font-medium">{l.item.name}</div>
            {lineDesc(l) && <div className="truncate text-xs text-slate-500">{lineDesc(l)}</div>}
            {l.note && <div className="truncate text-xs text-amber-600">{l.note}</div>}
          </button>
          <QtyStepper value={l.qty} onChange={(n) => setLines((x) => x.map((y) => (y.key === l.key ? { ...y, qty: n } : y)))} />
          <span className="w-20 text-right tabular-nums">{fmtVnd(linePrice(l) * l.qty)}</span>
          <Button size="xs" variant="ghost" onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))} aria-label={t('Bỏ')}>
            ×
          </Button>
        </div>
      ))}
    </div>
  );
}

/** Hộp nhập lý do bắt buộc (hủy món, hủy đơn, giảm giá, hoàn tiền…). */
export function ReasonDialog({ title, label, okLabel, children, busy, onClose, onOk, danger }: { title: string; label?: string; okLabel?: string; children?: ReactNode; busy?: boolean; onClose: () => void; onOk: (reason: string) => void; danger?: boolean }) {
  const [reason, setReason] = useState('');
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Đóng')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} disabled={!reason.trim()} onClick={() => onOk(reason.trim())}>
            {okLabel ?? t('Xác nhận')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {children}
        <Field label={label ?? t('Lý do')}>
          <Input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && reason.trim() && onOk(reason.trim())} />
        </Field>
      </div>
    </Modal>
  );
}

/** Chọn bàn: chỉ bàn trống (chuyển / ghép) hoặc cả bàn đang có khách (gắn đơn mang về vào bàn). */
export function TablePicker({ title, allowBusy, busy, onClose, onPick }: { title: string; allowBusy?: boolean; busy?: boolean; onClose: () => void; onPick: (tableId: string) => void }) {
  const q = useQuery({ queryKey: ['map'], queryFn: () => api.get<TableMapDto>('/map') });
  const list = (q.data?.areas ?? []).flatMap((a) => a.tables.filter((x) => x.status === 'free' || (allowBusy && x.sessionId)).map((x) => ({ ...x, area: a.name })));
  const [pick, setPick] = useState('');
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('Hủy')}
          </Button>
          <Button onClick={() => pick && onPick(pick)} loading={busy} disabled={!pick}>
            {t('Xác nhận')}
          </Button>
        </>
      }
    >
      {!q.data ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty title={t('Không còn bàn trống')} />
      ) : (
        <Select value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">{t('— Chọn bàn —')}</option>
          {list.map((tb) => (
            <option key={tb.id} value={tb.id}>
              {tb.area} · {tb.name}
              {tb.sessionId ? ` (${t('đang có khách')})` : ''}
            </option>
          ))}
        </Select>
      )}
    </Modal>
  );
}
