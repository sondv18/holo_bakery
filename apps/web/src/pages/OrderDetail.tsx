// SPDX-License-Identifier: GPL-3.0-or-later
// Chi tiết một đơn (đơn tại quầy / mang về hoặc mở từ lịch sử đơn).
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { OrderDto } from '@bakery/shared';
import { ArrowLeft } from 'lucide-react';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { Button, Card, Empty, Loading, PageHeader } from '../components/ui.tsx';
import { OrderPanel } from '../components/OrderPanel.tsx';

export default function OrderDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['order', id], queryFn: () => api.get<OrderDto>(`/orders/${id}`) });
  if (q.isLoading) return <Loading />;
  if (!q.data) return <Empty title={t('Không tìm thấy đơn')} />;
  const o = q.data;
  return (
    <div className="space-y-4">
      <PageHeader
        back={
          <button onClick={() => nav(-1)} className="text-slate-500 hover:text-slate-800" aria-label={t('Quay lại')}>
            <ArrowLeft size={20} />
          </button>
        }
        title={t('Đơn {code}', { code: o.code })}
        subtitle={o.tableNames.length ? o.tableNames.join(' + ') : undefined}
        actions={
          o.sessionId && (
            <Link to={`/session/${o.sessionId}`}>
              <Button size="sm" variant="outline">
                {t('Mở phiên bàn')}
              </Button>
            </Link>
          )
        }
      />
      <Card>
        <OrderPanel order={o} onChanged={(n) => n.id !== o.id && nav(`/orders/${n.id}`)} />
      </Card>
    </div>
  );
}
