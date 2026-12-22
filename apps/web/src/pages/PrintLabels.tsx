// SPDX-License-Identifier: GPL-3.0-or-later
// Trang in tem: mỗi món một tem (khổ theo Cài đặt: 40×30 / 50×30 / 58×40 mm). Tem ghi số nhận đồ,
// tên món, size, vị / cốt / nhân, ghi chú, thứ tự món trong đơn, giờ. ?item= in lại riêng một dòng.
import { useEffect } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { CupLabelDto, ShopDto } from '@bakery/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { autoPrint } from '../lib/print.ts';
import { loc } from '../lib/format.ts';

export default function PrintLabels() {
  const { orderId = '' } = useParams();
  const [sp] = useSearchParams();
  const item = sp.get('item') ?? '';
  const shop = useQuery({ queryKey: ['shop'], queryFn: () => api.get<ShopDto>('/shop') });
  const q = useQuery({ queryKey: ['labels', orderId, item], queryFn: () => api.get<CupLabelDto[]>(`/orders/${orderId}/labels${item ? `?item=${item}` : ''}`) });
  const [w, h] = (shop.data?.labelSize ?? '50x30').split('x').map(Number) as [number, number];
  useEffect(() => {
    if (q.data && shop.data) autoPrint();
  }, [q.data, shop.data]);
  if (!q.data || !shop.data) return null;
  const small = w <= 40;
  return (
    <div className="bg-white text-black">
      <style>{`@page { size: ${w}mm ${h}mm; margin: 0 } body { margin: 0 } .lbl { width: ${w}mm; height: ${h}mm; page-break-after: always; break-after: page; overflow: hidden; box-sizing: border-box; padding: 1.5mm 2mm; font-family: Arial, sans-serif; } @media screen { .lbl { border: 1px dashed #999; margin: 4px } }`}</style>
      {q.data.length === 0 && <p className="p-4">{t('Đơn không có món cần in tem')}</p>}
      {q.data.map((l, i) => (
        <div key={i} className="lbl" style={{ fontSize: small ? '8pt' : '9pt', lineHeight: 1.2 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <b style={{ fontSize: small ? '13pt' : '15pt' }}>#{l.pickupNo}</b>
            <span>
              {l.index}/{l.total}
            </span>
          </div>
          <div style={{ fontWeight: 700, fontSize: small ? '9pt' : '10.5pt' }}>
            {l.name}
            {l.variantName && ` (${l.variantName})`}
          </div>
          {l.options.length > 0 && <div>{l.options.map((o) => o.name).join(', ')}</div>}
          {l.note && <div style={{ fontStyle: 'italic' }}>{l.note}</div>}
          <div style={{ fontSize: '7pt', marginTop: '0.5mm' }}>
            {l.where} · {new Date(l.createdAt).toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' })} · {l.orderCode}
          </div>
        </div>
      ))}
    </div>
  );
}
