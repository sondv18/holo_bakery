// SPDX-License-Identifier: GPL-3.0-or-later
// Nhật ký thao tác: sửa / hủy món, hủy đơn, giảm giá, thu – hoàn tiền… kèm người làm, giờ, lý do. Xuất Excel.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AuditRowDto } from '@bakery/shared';
import { Download } from 'lucide-react';
import { api, download, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { fmtDateTime, todayIso } from '../lib/format.ts';
import { toast } from '../lib/store.ts';
import { Button, Card, Empty, Field, Input, Loading, PageHeader, Select } from '../components/ui.tsx';

const KINDS: Record<string, string> = {
  all: 'Tất cả',
  void: 'Hủy món',
  cancel: 'Hủy đơn / hóa đơn',
  edit: 'Sửa món / đổi món',
  discount: 'Giảm giá',
  payment: 'Thu tiền',
  refund: 'Hoàn tiền',
  stock: 'Kho & sản xuất',
};
const ACTIONS: Record<string, string> = {
  'order.void': 'Hủy món',
  'order.swap': 'Đổi món',
  'prep.undo': 'Hoàn tác làm xong',
  'order.cancel': 'Hủy đơn',
  'invoice.void': 'Hủy hóa đơn',
  'session.close': 'Khách rời bàn',
  'invoice.discount': 'Giảm giá',
  'invoice.create': 'Lập hóa đơn',
  'invoice.payment': 'Thu thêm',
  'invoice.confirm': 'Xác nhận tiền về',
  'invoice.payment_cancel': 'Hủy khoản chờ',
  'invoice.refund': 'Hoàn tiền',
  'order.edit': 'Sửa món',
  'order.split': 'Tách đơn',
  'order.merge': 'Gộp đơn',
  'order.attach_table': 'Gắn đơn vào bàn',
  'session.move': 'Chuyển bàn',
  'item.update': 'Sửa món',
  'optiongroup.update': 'Sửa nhóm tùy chọn',
  'item.availability': 'Còn / hết món',
  'option.availability': 'Còn / hết tùy chọn',
  'cake.cancel': 'Hủy đơn đặt',
  'batch.cancel': 'Hủy mẻ',
  'cake.discount': 'Giảm giá đơn đặt',
  'cake.deliver': 'Giao bánh',
  'cake.edit': 'Sửa đơn đặt',
  'cake.design_change': 'Đổi mẫu',
  'recipe.save': 'Sửa định mức',
  'stock.override': 'Xuất khi thiếu nguyên liệu',
  'ingredient.in': 'Nhập nguyên liệu',
  'ingredient.waste': 'Hao hụt nguyên liệu',
  'ingredient.count': 'Kiểm kê nguyên liệu',
  'lot.create': 'Nhập lô bánh',
  'lot.waste': 'Hủy bánh',
  'batch.rework': 'Làm lại (kiểm tra không đạt)',
  'cake.remake': 'Làm lại bánh đặt',
};

export default function Audit() {
  const [f, setF] = useState({ from: todayIso(), to: todayIso(), kind: 'all' });
  const qs = new URLSearchParams(f).toString();
  const q = useQuery({ queryKey: ['audit', qs], queryFn: () => api.get<AuditRowDto[]>(`/audit?${qs}`) });
  const list = q.data ?? [];
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('Nhật ký thao tác')}
        subtitle={t('Mọi lần sửa, hủy, giảm giá, thu và hoàn tiền đều ghi người làm và lý do')}
        actions={
          <Button size="sm" variant="outline" onClick={() => download(`/audit/export?${qs}`, 'lich-su-thao-tac.xlsx').catch((e) => toast(errMsg(e), 'error'))}>
            <Download size={16} /> {t('Xuất Excel')}
          </Button>
        }
      />
      <Card>
        <div className="grid gap-2 sm:grid-cols-3">
          <Field label={t('Từ ngày')}>
            <Input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          </Field>
          <Field label={t('Đến ngày')}>
            <Input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
          </Field>
          <Field label={t('Loại')}>
            <Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              {Object.entries(KINDS).map(([k, l]) => (
                <option key={k} value={k}>
                  {t(l)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Card>
      {q.isLoading ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty title={t('Không có thao tác nào')} />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">{t('Giờ')}</th>
                <th className="px-3 py-2 font-medium">{t('Thao tác')}</th>
                <th className="px-3 py-2 font-medium">{t('Người làm')}</th>
                <th className="px-3 py-2 font-medium">{t('Lý do')}</th>
                <th className="px-3 py-2 font-medium">{t('Chi tiết')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 whitespace-nowrap text-slate-500">{fmtDateTime(r.createdAt)}</td>
                  <td className="px-3 py-2 font-medium">{ACTIONS[r.action] ? t(ACTIONS[r.action]!) : r.action}</td>
                  <td className="px-3 py-2">{r.user}</td>
                  <td className="px-3 py-2">{r.reason}</td>
                  <td className="max-w-md truncate px-3 py-2 text-xs text-slate-500" title={r.detail}>
                    {r.detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
