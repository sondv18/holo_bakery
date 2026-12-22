// SPDX-License-Identifier: GPL-3.0-or-later
// Thành phần dùng chung cho các màn tiệm bánh: nhãn trạng thái đơn đặt / công đoạn, ảnh mẫu, hộp thu tiền.
import { useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { CAKE_STATUS_LABELS, PAY_METHODS, PAY_METHOD_LABELS, STAGE_LABELS, type CakeStatus, type PayMethod, type Stage } from '@bakery/shared';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtVnd } from '../lib/format.ts';
import { toast } from '../lib/store.ts';
import { Badge, Button, Field, Input, Modal, Select } from './ui.tsx';

const CAKE_COLOR: Record<CakeStatus, string> = { new: 'amber', confirmed: 'sky', producing: 'violet', ready: 'emerald', delivering: 'teal', delivered: 'slate', cancelled: 'red' };
export const CakeBadge = ({ s }: { s: CakeStatus }) => <Badge color={CAKE_COLOR[s]}>{t(CAKE_STATUS_LABELS[s])}</Badge>;

const STAGE_COLOR: Record<Stage, string> = { planned: 'slate', baking: 'amber', decorating: 'violet', checking: 'sky', packing: 'teal', done: 'emerald', cancelled: 'red' };
export const StageBadge = ({ s }: { s: Stage }) => <Badge color={STAGE_COLOR[s]}>{t(STAGE_LABELS[s])}</Badge>;
export const LateBadge = () => <Badge color="red">{t('Trễ')}</Badge>;

/** Ảnh mẫu đã lưu (đường dẫn API, cần đăng nhập). */
export const imageUrl = (id: string) => `/api/v1/images/${id}`;

/** Chọn ảnh mẫu: thu nhỏ trên máy (cạnh dài 1280px, JPEG) rồi tải lên. */
export function ImagePicker({ value, onChange, disabled }: { value: string | null; onChange: (id: string | null) => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (file: File) => {
    setBusy(true);
    try {
      const dataUrl = await shrink(file);
      const r = await api.post<{ id: string }>('/images', { dataUrl });
      onChange(r.id);
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-center gap-2">
      {value ? (
        <div className="relative">
          <a href={imageUrl(value)} target="_blank" rel="noreferrer">
            <img src={imageUrl(value)} alt={t('Ảnh mẫu')} className="h-16 w-16 rounded-md border border-slate-200 object-cover" />
          </a>
          {!disabled && (
            <button type="button" className="absolute -right-2 -top-2 rounded-full bg-white p-0.5 shadow" onClick={() => onChange(null)} aria-label={t('Bỏ ảnh')}>
              <X size={14} />
            </button>
          )}
        </div>
      ) : null}
      {!disabled && (
        <Button size="sm" variant="outline" type="button" loading={busy} onClick={() => ref.current?.click()}>
          <ImagePlus size={16} /> {value ? t('Đổi ảnh') : t('Thêm ảnh mẫu')}
        </Button>
      )}
      <input
        ref={ref}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void pick(f);
        }}
      />
    </div>
  );
}

function shrink(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1280;
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error(t('Không đọc được ảnh')));
    img.src = url;
  });
}

/** Hộp thu tiền: một phương thức, số tiền (mặc định = số đề xuất). */
export function PayDialog({ title, suggest, max, busy, onClose, onOk, okLabel, extra }: { title: string; suggest: number; max: number; busy?: boolean; onClose: () => void; onOk: (p: { method: PayMethod; amount: number; ref: string }) => void; okLabel?: string; extra?: React.ReactNode }) {
  const [method, setMethod] = useState<PayMethod>('cash');
  const [amount, setAmount] = useState(suggest);
  const [ref, setRef] = useState('');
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
          <Button loading={busy} disabled={amount < 0 || amount > max} onClick={() => onOk({ method, amount, ref })}>
            {okLabel ?? t('Thu tiền')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="text-sm text-slate-500">{t('Còn phải thu: {v}', { v: fmtVnd(max) })}</div>
        <Field label={t('Phương thức')}>
          <Select value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
            {PAY_METHODS.map((m) => (
              <option key={m} value={m}>
                {t(PAY_METHOD_LABELS[m])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('Số tiền')}>
          <Input type="number" min={0} max={max} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
        </Field>
        {method !== 'cash' && (
          <Field label={t('Mã giao dịch / ghi chú')}>
            <Input value={ref} onChange={(e) => setRef(e.target.value)} />
          </Field>
        )}
        {extra}
      </div>
    </Modal>
  );
}
