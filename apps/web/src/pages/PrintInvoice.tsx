// SPDX-License-Identifier: GPL-3.0-or-later
// Trang in hóa đơn khổ máy in nhiệt 80 / 58 mm; còn phải thu thì in kèm mã VietQR của tiệm.
import { useEffect } from 'react';
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { PAY_METHOD_LABELS, type InvoiceDto, type ShopDto } from '@bakery/shared';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, fmtVnd } from '../lib/format.ts';
import { autoPrint } from '../lib/print.ts';
import { useVietQr } from '../lib/vietqr.ts';
import { optText } from '../components/counter.tsx';

export default function PrintInvoice() {
  const { id = '' } = useParams();
  const shop = useQuery({ queryKey: ['shop'], queryFn: () => api.get<ShopDto>('/shop') });
  const q = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get<InvoiceDto>(`/invoices/${id}`) });
  const inv = q.data;
  const s = shop.data;
  const qr = useVietQr(s?.bankBin, s?.bankAccountNo, inv && inv.status === 'open' ? inv.due : 0, inv?.code ?? '');
  const waitQr = !!inv && inv.status === 'open' && inv.due > 0 && !!s?.bankAccountNo && !qr;
  useEffect(() => {
    if (inv && s && !waitQr) autoPrint();
  }, [inv, s, waitQr]);
  if (!inv || !s) return null;
  const w = s.paperWidth === '58' ? 58 : 80;
  const row = (a: string, b: string, bold?: boolean) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: bold ? 700 : 400 }}>
      <span>{a}</span>
      <span>{b}</span>
    </div>
  );
  return (
    <div style={{ width: `${w - 6}mm`, padding: '2mm 3mm', fontFamily: 'Arial, sans-serif', fontSize: w === 58 ? '8.5pt' : '9.5pt', color: '#000', background: '#fff' }}>
      <style>{`@page { size: ${w}mm auto; margin: 0 } body { margin: 0 }`}</style>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontWeight: 700, fontSize: '12pt' }}>{s.name}</div>
        {s.address && <div>{s.address}</div>}
        {s.phone && <div>{s.phone}</div>}
        <div style={{ fontWeight: 700, marginTop: '2mm' }}>{inv.status === 'paid' ? t('HÓA ĐƠN THANH TOÁN') : t('PHIẾU TẠM TÍNH')}</div>
        <div>
          {inv.code} · {fmtDateTime(inv.createdAt)}
        </div>
        <div>
          {inv.tableNames.length ? inv.tableNames.join(' + ') + ' · ' : ''}
          {t('Số')} {inv.pickupNos.join(', ')}
        </div>
      </div>
      <hr style={{ borderTop: '1px dashed #000', margin: '2mm 0' }} />
      {inv.lines.map((l, i) => (
        <div key={i} style={{ marginBottom: '1mm' }}>
          <div style={{ fontWeight: 700 }}>{l.name}</div>
          {optText(l.variantName, l.options) && <div style={{ fontSize: '8pt' }}>{optText(l.variantName, l.options)}</div>}
          {row(`${l.qty} × ${fmtVnd(l.unitPrice)}`, fmtVnd(l.amount))}
        </div>
      ))}
      <hr style={{ borderTop: '1px dashed #000', margin: '2mm 0' }} />
      {row(t('Tạm tính'), fmtVnd(inv.subtotal))}
      {inv.discount > 0 && row(t('Giảm giá'), `−${fmtVnd(inv.discount)}`)}
      {row(t('Tổng cộng'), fmtVnd(inv.total), true)}
      {inv.payments
        .filter((p) => p.status === 'confirmed')
        .map((p) => (
          <div key={p.id}>{row(t(PAY_METHOD_LABELS[p.method]), fmtVnd(p.tendered || p.amount))}</div>
        ))}
      {inv.change > 0 && row(t('Tiền thừa'), fmtVnd(inv.change))}
      {inv.refunded > 0 && row(t('Đã hoàn'), fmtVnd(inv.refunded))}
      {inv.status === 'open' && inv.due > 0 && row(t('Còn phải thu'), fmtVnd(inv.due), true)}
      {qr && (
        <div style={{ textAlign: 'center', marginTop: '2mm' }}>
          <img src={qr} alt="VietQR" style={{ width: '38mm', height: '38mm' }} />
          <div>
            {s.bankAccountName} · {s.bankAccountNo}
          </div>
        </div>
      )}
      {s.receiptFooter && <div style={{ textAlign: 'center', marginTop: '3mm' }}>{s.receiptFooter}</div>}
    </div>
  );
}
