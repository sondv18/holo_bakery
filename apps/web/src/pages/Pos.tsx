// SPDX-License-Identifier: GPL-3.0-or-later
// Bán hàng tại quầy: chọn hình thức (tại quầy / tự nhận / mang về), chọn món với size + vị / cốt / nhân,
// rồi thu tiền trước (đơn chỉ gửi chuẩn bị khi đã thu đủ) hoặc gửi chuẩn bị ngay và thu sau.
// Đơn ngồi bàn đi qua Sơ đồ bàn. Mỗi lần gửi mang mã chống trùng (BR-13).
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { prepaidByDefault, type OrderDto, type OrderRowDto, type ServiceMode, type ShopDto } from '@bakery/shared';
import { CreditCard, Save, Send } from 'lucide-react';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtVnd, todayIso } from '../lib/format.ts';
import { newKey } from '../lib/live.ts';
import { toast, useApp } from '../lib/store.ts';
import { Button, Card, Field, Input, PageHeader, Tabs } from '../components/ui.tsx';
import { Cart, MenuGrid, OptionDialog, OrderBadge, PayBadge, linePrice, modeLabel, needsDialog, toInput, type CartLine } from '../components/counter.tsx';
import type { MenuItemDto } from '@bakery/shared';

type CounterMode = Exclude<ServiceMode, 'tai_ban' | 'giao_hang'>;

export default function Pos() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const can = useApp((s) => s.can);
  const shop = useQuery({ queryKey: ['shop'], queryFn: () => api.get<ShopDto>('/shop') });
  const modes = (shop.data?.serviceModes ?? ['tai_quay', 'tu_nhan', 'mang_ve']).filter((m): m is CounterMode => m !== 'tai_ban');
  const [mode, setMode] = useState<CounterMode | ''>('');
  const cur: CounterMode = mode && modes.includes(mode) ? mode : (modes[0] ?? 'tai_quay');
  const [lines, setLines] = useState<CartLine[]>([]);
  const [customer, setCustomer] = useState('');
  const [note, setNote] = useState('');
  const [pick, setPick] = useState<{ item: MenuItemDto; line?: CartLine } | null>(null);
  const [key, setKey] = useState(newKey);
  const total = lines.reduce((n, l) => n + linePrice(l) * l.qty, 0);

  const add = (it: MenuItemDto) => {
    if (needsDialog(it)) return setPick({ item: it });
    setLines((x) => {
      const same = x.find((l) => l.item.id === it.id && !l.note && l.optionIds.length === 0);
      if (same) return x.map((l) => (l === same ? { ...l, qty: l.qty + 1 } : l));
      return [...x, { key: newKey(), item: it, variantId: it.variants[0]?.id, optionIds: [], qty: 1, note: '' }];
    });
  };

  const submit = useMutation({
    mutationFn: (how: 'pay' | 'send' | 'draft') =>
      api.post<OrderDto>('/orders', { clientKey: key, serviceMode: cur, customerName: customer.trim(), note: note.trim(), hold: how !== 'send', items: lines.map(toInput) }).then((o) => ({ o, how })),
    onSuccess: ({ o, how }) => {
      setLines([]);
      setCustomer('');
      setNote('');
      setKey(newKey());
      void qc.invalidateQueries({ queryKey: ['orders'] });
      if (how === 'pay') nav(`/pay?orders=${o.id}`);
      else toast(how === 'send' ? t('Đã gửi chuẩn bị · số {n}', { n: o.pickupNo }) : t('Đã lưu nháp {code}', { code: o.code }));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });

  const prepaid = prepaidByDefault(cur);
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_420px]">
      <div>
        <PageHeader
          title={t('Bán hàng')}
          actions={
            can('table.view') && (
              <Link to="/map" data-tour="pos-to-map">
                <Button variant="outline" size="sm">
                  {t('Khách ngồi bàn → Sơ đồ bàn')}
                </Button>
              </Link>
            )
          }
        />
        <div data-tour="pos-menu">
          <MenuGrid onPick={add} />
        </div>
      </div>
      <div className="space-y-4">
        <Card>
          <div data-tour="pos-modes">
            <Tabs value={cur} onChange={(m) => setMode(m)} items={modes.map((m) => ({ id: m, label: modeLabel(m) }))} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('Tên khách / số thẻ rung')}>
              <Input value={customer} onChange={(e) => setCustomer(e.target.value)} />
            </Field>
            <Field label={t('Ghi chú đơn')}>
              <Input value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          <div className="mt-3" data-tour="pos-cart">
            <Cart lines={lines} setLines={setLines} onEdit={(l) => setPick({ item: l.item, line: l })} />
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
            <span className="text-slate-500">{t('Tổng {n} món', { n: lines.reduce((n, l) => n + l.qty, 0) })}</span>
            <span className="text-2xl font-bold tabular-nums text-brand-700">{fmtVnd(total)}</span>
          </div>
          <div className="mt-3 grid gap-2" data-tour="pos-submit">
            {can('payment.process') && (
              <Button size="md" variant={prepaid ? 'primary' : 'outline'} disabled={!lines.length} loading={submit.isPending && submit.variables === 'pay'} onClick={() => submit.mutate('pay')}>
                <CreditCard size={18} /> {t('Thu tiền rồi gửi chuẩn bị')}
              </Button>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button variant={prepaid ? 'outline' : 'primary'} disabled={!lines.length} loading={submit.isPending && submit.variables === 'send'} onClick={() => submit.mutate('send')}>
                <Send size={16} /> {t('Gửi chuẩn bị, thu sau')}
              </Button>
              <Button variant="ghost" disabled={!lines.length} loading={submit.isPending && submit.variables === 'draft'} onClick={() => submit.mutate('draft')}>
                <Save size={16} /> {t('Lưu nháp')}
              </Button>
            </div>
          </div>
        </Card>
        <div data-tour="pos-open-orders">
          <OpenOrders />
        </div>
      </div>
      {pick && (
        <OptionDialog
          item={pick.item}
          initial={pick.line}
          okLabel={pick.line ? t('Lưu') : undefined}
          onClose={() => setPick(null)}
          onOk={(l) => {
            setLines((x) => (pick.line ? x.map((y) => (y.key === pick.line!.key ? l : y)) : [...x, l]));
            setPick(null);
          }}
        />
      )}
    </div>
  );
}

/** Đơn tại quầy hôm nay còn dở: nháp, chưa trả, chưa giao. */
function OpenOrders() {
  const today = todayIso();
  const q = useQuery({ queryKey: ['orders', 'open', today], queryFn: () => api.get<OrderRowDto[]>(`/orders?from=${today}&to=${today}&limit=200`), refetchInterval: 30_000 });
  const list = (q.data ?? []).filter((o) => o.serviceMode !== 'tai_ban' && o.status !== 'cancelled' && (o.status !== 'handed' || o.payStatus === 'unpaid' || o.payStatus === 'partial'));
  if (!list.length) return null;
  return (
    <Card title={t('Đơn tại quầy đang dở ({n})', { n: list.length })}>
      <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
        {list.map((o) => (
          <Link key={o.id} to={`/orders/${o.id}`} className="flex items-center gap-2 py-2 text-sm hover:bg-slate-50">
            <span className="w-10 text-center text-lg font-bold text-brand-700">{o.pickupNo}</span>
            <span className="min-w-0 flex-1">
              <span className="font-medium">{o.code}</span> <span className="text-xs text-slate-500">· {modeLabel(o.serviceMode)} · {t('{n} món', { n: o.cups })}</span>
              {o.note && <span className="block truncate text-xs text-slate-400">{o.note}</span>}
            </span>
            <span className="flex flex-col items-end gap-1">
              <OrderBadge s={o.status} />
              <PayBadge s={o.payStatus} />
            </span>
          </Link>
        ))}
      </div>
    </Card>
  );
}
