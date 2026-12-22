// SPDX-License-Identifier: GPL-3.0-or-later
// Cập nhật tức thời: máy chủ báo "dữ liệu nào vừa đổi" qua SSE, màn hình tự tải lại phần đó.
// Mất kết nối thì EventSource tự nối lại; các truy vấn quan trọng vẫn tự tải lại mỗi 30 giây.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

const KEYS: Record<string, string[][]> = {
  tables: [['map'], ['tables'], ['order'], ['session'], ['dashboard']],
  orders: [['order'], ['orders'], ['session'], ['map'], ['serving'], ['bill'], ['invoice'], ['prep'], ['pickup'], ['dashboard'], ['shift'], ['pending-payments']],
  prep: [['prep'], ['serving'], ['order'], ['session'], ['map'], ['pickup'], ['dashboard']],
  pickup: [['pickup'], ['serving']],
  shift: [['shift'], ['pending-payments']],
  menu: [['menu-items'], ['menu-categories']],
};

export function useLive(): boolean {
  const qc = useQueryClient();
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const es = new EventSource('/api/v1/events');
    es.addEventListener('hello', () => {
      setOnline(true);
      // vừa nối lại: tải lại hết phòng khi lỡ sự kiện lúc mất mạng
      for (const ks of Object.values(KEYS)) for (const k of ks) void qc.invalidateQueries({ queryKey: k });
    });
    es.addEventListener('change', (e) => {
      try {
        const { kind } = JSON.parse((e as MessageEvent).data) as { kind: string };
        for (const k of KEYS[kind] ?? []) void qc.invalidateQueries({ queryKey: k });
      } catch {
        /* bỏ qua */
      }
    });
    es.onerror = () => setOnline(false);
    return () => es.close();
  }, [qc]);
  return online;
}

/** Mã ngẫu nhiên chống lưu trùng phiếu (PH-07). */
export const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
