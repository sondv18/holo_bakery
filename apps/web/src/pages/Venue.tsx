// SPDX-License-Identifier: GPL-3.0-or-later
// Khu vực & bàn: khai báo các khu (tầng 1, sân vườn…) và bàn trong từng khu.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import type { AreaDto, TableDto } from '@bakery/shared';
import { api, errMsg } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { toast } from '../lib/store.ts';
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, Tabs } from '../components/ui.tsx';

export default function Venue() {
  const [tab, setTab] = useState<'areas' | 'tables'>('areas');
  return (
    <div>
      <PageHeader title={t('Khu vực & bàn')} />
      <div data-tour="venue-tabs">
        <Tabs value={tab} onChange={setTab} items={[{ id: 'areas', label: t('Khu vực') }, { id: 'tables', label: t('Bàn') }]} />
      </div>
      {tab === 'areas' ? <Areas /> : <Tables />}
    </div>
  );
}

type AreaForm = { id: string | null; name: string; sort: number; active: boolean };

function Areas() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['areas'], queryFn: () => api.get<AreaDto[]>('/areas') });
  const [f, setF] = useState<AreaForm | null>(null);
  const save = useMutation({
    mutationFn: (x: AreaForm) => (x.id ? api.put(`/areas/${x.id}`, x) : api.post('/areas', x)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['areas'] });
      void qc.invalidateQueries({ queryKey: ['map'] });
      setF(null);
      toast(t('Đã lưu'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  return (
    <Card title={t('Danh sách khu vực')} actions={<Button size="sm" onClick={() => setF({ id: null, name: '', sort: 0, active: true })} data-tour="venue-add-area"><Plus size={16} /> {t('Thêm khu vực')}</Button>}>
      {!q.data ? <Loading /> : q.data.length === 0 ? <Empty title={t('Chưa có khu vực')} /> : (
        <div className="divide-y divide-slate-100">
          {q.data.map((a) => (
            <div key={a.id} className="flex items-center gap-2 py-2">
              <span className="font-medium">{a.name}</span>
              {!a.active && <Badge color="slate">{t('Ẩn')}</Badge>}
              <Button className="ml-auto" size="xs" variant="outline" onClick={() => setF({ id: a.id, name: a.name, sort: a.sort, active: a.active })}>{t('Sửa')}</Button>
            </div>
          ))}
        </div>
      )}
      {f && (
        <Modal open onClose={() => setF(null)} title={f.id ? t('Sửa khu vực') : t('Thêm khu vực')}
          footer={<><Button variant="ghost" onClick={() => setF(null)}>{t('Hủy')}</Button><Button onClick={() => save.mutate(f)} loading={save.isPending} disabled={!f.name}>{t('Lưu')}</Button></>}>
          <div className="space-y-3">
            <Field label={t('Tên khu vực')}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Tầng 1, Sân vườn…" /></Field>
            <Field label={t('Thứ tự hiển thị')}><Input type="number" value={f.sort} onChange={(e) => setF({ ...f, sort: Number(e.target.value) })} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> {t('Đang dùng')}</label>
          </div>
        </Modal>
      )}
    </Card>
  );
}

type TableForm = { id: string | null; areaId: string; name: string; capacity: number; sort: number; active: boolean };

function Tables() {
  const qc = useQueryClient();
  const areas = useQuery({ queryKey: ['areas'], queryFn: () => api.get<AreaDto[]>('/areas') });
  const q = useQuery({ queryKey: ['tables'], queryFn: () => api.get<TableDto[]>('/tables') });
  const [f, setF] = useState<TableForm | null>(null);
  const areaName = (id: string) => areas.data?.find((a) => a.id === id)?.name ?? '';
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['tables'] });
    void qc.invalidateQueries({ queryKey: ['map'] });
  };
  const save = useMutation({
    mutationFn: (x: TableForm) => (x.id ? api.put(`/tables/${x.id}`, x) : api.post('/tables', x)),
    onSuccess: () => {
      refresh();
      setF(null);
      toast(t('Đã lưu'));
    },
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const lock = useMutation({
    mutationFn: ({ id, locked }: { id: string; locked: boolean }) => api.post(`/tables/${id}/lock`, { locked }),
    onSuccess: refresh,
    onError: (e) => toast(errMsg(e), 'error'),
  });
  const firstArea = areas.data?.[0]?.id ?? '';
  return (
    <Card title={t('Danh sách bàn')} actions={<Button size="sm" disabled={!firstArea} onClick={() => setF({ id: null, areaId: firstArea, name: '', capacity: 4, sort: 0, active: true })}><Plus size={16} /> {t('Thêm bàn')}</Button>}>
      {!q.data || !areas.data ? <Loading /> : !firstArea ? <Empty title={t('Hãy tạo khu vực trước')} /> : q.data.length === 0 ? <Empty title={t('Chưa có bàn')} /> : (
        <div className="overflow-hidden rounded-lg border border-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-slate-500"><tr><th className="px-3 py-2 font-medium">{t('Bàn')}</th><th className="px-3 py-2 font-medium">{t('Khu vực')}</th><th className="px-3 py-2 font-medium">{t('Sức chứa')}</th><th className="px-3 py-2" /></tr></thead>
            <tbody>
              {q.data.map((tb) => (
                <tr key={tb.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-medium">{tb.name} {tb.locked && <Badge color="amber">{t('Tạm khóa')}</Badge>} {!tb.active && <Badge color="slate">{t('Ẩn')}</Badge>}</td>
                  <td className="px-3 py-2 text-slate-600">{areaName(tb.areaId)}</td>
                  <td className="px-3 py-2">{tb.capacity}</td>
                  <td className="px-3 py-2 text-right">
                    <Button size="xs" variant="ghost" onClick={() => lock.mutate({ id: tb.id, locked: !tb.locked })}>{tb.locked ? t('Mở khóa') : t('Khóa')}</Button>
                    <Button size="xs" variant="outline" onClick={() => setF({ id: tb.id, areaId: tb.areaId, name: tb.name, capacity: tb.capacity, sort: tb.sort, active: tb.active })}>{t('Sửa')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {f && (
        <Modal open onClose={() => setF(null)} title={f.id ? t('Sửa bàn') : t('Thêm bàn')}
          footer={<><Button variant="ghost" onClick={() => setF(null)}>{t('Hủy')}</Button><Button onClick={() => save.mutate(f)} loading={save.isPending} disabled={!f.name || !f.areaId}>{t('Lưu')}</Button></>}>
          <div className="space-y-3">
            <Field label={t('Khu vực')}><Select value={f.areaId} onChange={(e) => setF({ ...f, areaId: e.target.value })}>{areas.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
            <Field label={t('Tên bàn')}><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Bàn 01" /></Field>
            <Field label={t('Sức chứa')}><Input type="number" value={f.capacity} onChange={(e) => setF({ ...f, capacity: Number(e.target.value) })} /></Field>
            <Field label={t('Thứ tự hiển thị')}><Input type="number" value={f.sort} onChange={(e) => setF({ ...f, sort: Number(e.target.value) })} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> {t('Đang dùng')}</label>
          </div>
        </Modal>
      )}
    </Card>
  );
}
