// SPDX-License-Identifier: GPL-3.0-or-later
// Phiếu đặt bánh khổ máy in nhiệt: giao khách giữ làm phiếu hẹn, kèm mã đơn, giờ nhận, bánh, chữ, tiền cọc.
import { useEffect } from 'react';
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { FULFIL_LABELS, type CakeOrderDto, type ShopDto } from '@bakery/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtVnd } from '../lib/format.ts';
import { autoPrint } from '../lib/print.ts';

export default function PrintCake() {
  const { id = '' } = useParams();
  const shop = useQuery({ queryKey: ['shop'], queryFn: () => api.get<ShopDto>('/shop') });
  const q = useQuery({ queryKey: ['cake', id], queryFn: () => api.get<CakeOrderDto>(`/cakes/${id}`) });
  const o = q.data;
  const s = shop.data;
  useEffect(() => {
    if (o && s) autoPrint();
  }, [o, s]);
  if (!o || !s) return null;
  const w = s.paperWidth === '58' ? 58 : 80;
  const row = (a: string, b: string, bold?: boolean) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '2mm', fontWeight: bold ? 700 : 400 }}>
      <span>{a}</span>
      <span style={{ textAlign: 'right' }}>{b}</span>
    </div>
  );
  return (
    <div style={{ width: `${w - 6}mm`, padding: '2mm 3mm', fontFamily: 'Arial, sans-serif', fontSize: w === 58 ? '8.5pt' : '9.5pt', color: '#000', background: '#fff' }}>
      <style>{`@page { size: ${w}mm auto; margin: 0 } body { margin: 0 }`}</style>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontWeight: 700, fontSize: '12pt' }}>{s.name}</div>
        {s.address && <div>{s.address}</div>}
        {s.phone && <div>{s.phone}</div>}
        <div style={{ fontWeight: 700, marginTop: '2mm' }}>{t('PHIẾU ĐẶT BÁNH')}</div>
        <div style={{ fontWeight: 700, fontSize: '13pt' }}>{o.code}</div>
      </div>
      <div style={{ borderTop: '1px dashed #000', margin: '2mm 0' }} />
      {row(t('Khách'), o.customerName)}
      {o.customerPhone && row(t('Điện thoại'), o.customerPhone)}
      {row(t('Giờ nhận'), fmtDateTime(o.pickupAt), true)}
      {row(t('Cách nhận'), t(FULFIL_LABELS[o.fulfil]))}
      {o.fulfil === 'delivery' && <div>{o.address}</div>}
      <div style={{ borderTop: '1px dashed #000', margin: '2mm 0' }} />
      {o.items.map((it) => (
        <div key={it.id} style={{ marginBottom: '1.5mm' }}>
          {row(`${it.name} ${it.variantName} × ${it.qty}`, fmtVnd(it.amount), true)}
          {it.options.length > 0 && <div>{it.options.map((x) => x.name).join(', ')}</div>}
          {it.inscription && <div>{t('Chữ: {s}', { s: it.inscription })}</div>}
          {it.designNote && <div>{it.designNote}</div>}
        </div>
      ))}
      {o.allergyNote && <div style={{ fontWeight: 700 }}>{t('Dị ứng khách khai báo')}: {o.allergyNote}</div>}
      <div style={{ borderTop: '1px dashed #000', margin: '2mm 0' }} />
      {o.deliveryFee > 0 && row(t('Phí giao'), fmtVnd(o.deliveryFee))}
      {o.discount > 0 && row(t('Giảm giá'), `-${fmtVnd(o.discount)}`)}
      {row(t('Tổng'), fmtVnd(o.total), true)}
      {row(t('Đã thu'), fmtVnd(o.paid))}
      {row(t('Còn lại'), fmtVnd(o.due), true)}
      <div style={{ textAlign: 'center', marginTop: '3mm' }}>{t('Vui lòng mang phiếu khi nhận bánh')}</div>
    </div>
  );
}
