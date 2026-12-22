// SPDX-License-Identifier: GPL-3.0-or-later
// Màn gọi số nhận đồ (mở trên TV / màn hình phụ, toàn màn hình): cột Đang chuẩn bị và cột Mời nhận.
// Số mới vào cột Mời nhận thì nhấp nháy và kêu "ding" (trình duyệt cần một lần bấm để bật âm thanh).
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PickupBoardDto, ShopDto } from '@bakery/shared';
import { Volume2 } from 'lucide-react';
import { api } from '../lib/api.ts';
import { t } from '../lib/i18n.ts';
import { loc } from '../lib/format.ts';

let audio: AudioContext | null = null;
function ding() {
  if (!audio) return;
  const now = audio.currentTime;
  for (const [i, f] of [880, 1320].entries()) {
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, now + i * 0.25);
    g.gain.exponentialRampToValueAtTime(0.4, now + i * 0.25 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.25 + 0.6);
    o.connect(g).connect(audio.destination);
    o.start(now + i * 0.25);
    o.stop(now + i * 0.25 + 0.65);
  }
}

export default function PickupTv() {
  const shop = useQuery({ queryKey: ['shop'], queryFn: () => api.get<ShopDto>('/shop') });
  const q = useQuery({ queryKey: ['pickup'], queryFn: () => api.get<PickupBoardDto>('/pickup'), refetchInterval: 5_000 });
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [sound, setSound] = useState(false);
  const [clock, setClock] = useState(() => new Date());

  useEffect(() => {
    const h = setInterval(() => setClock(new Date()), 15_000);
    return () => clearInterval(h);
  }, []);
  useEffect(() => {
    if (!q.data) return; // chưa có dữ liệu: không coi các số đang có là số mới
    const ready = q.data.ready;
    const codes = new Set(ready.map((r) => r.code));
    if (seen.current) {
      const added = [...codes].filter((c) => !seen.current!.has(c));
      if (added.length) {
        ding();
        setFresh(new Set(added));
        const h = setTimeout(() => setFresh(new Set()), 8000);
        seen.current = codes;
        return () => clearTimeout(h);
      }
    }
    seen.current = codes;
  }, [q.data]);

  const d = q.data;
  return (
    <div className="flex h-full flex-col bg-slate-950 text-white">
      <header className="flex items-center gap-4 px-8 py-4">
        <div className="text-3xl font-bold">{shop.data?.name ?? 'HOLO Bakery'}</div>
        <div className="ml-auto text-2xl tabular-nums text-white/70">{clock.toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' })}</div>
        {!sound && (
          <button
            className="flex items-center gap-2 rounded-lg bg-white/10 px-4 py-2 text-lg hover:bg-white/20"
            onClick={() => {
              audio = new AudioContext();
              setSound(true);
              ding();
            }}
          >
            <Volume2 /> {t('Bật âm thanh')}
          </button>
        )}
      </header>
      <div className="grid min-h-0 flex-1 grid-cols-[2fr_3fr] gap-6 px-8 pb-8">
        <section className="flex min-h-0 flex-col rounded-2xl bg-white/5 p-6">
          <h2 className="mb-4 text-3xl font-bold text-amber-400">{t('Đang chuẩn bị')}</h2>
          <div className="flex flex-wrap content-start gap-4 overflow-hidden p-3">
            {(d?.making ?? []).map((m) => (
              <span key={m.code} className="min-w-24 rounded-xl bg-white/10 px-4 py-2 text-center text-5xl font-bold tabular-nums text-white/80">
                {m.pickupNo}
              </span>
            ))}
          </div>
        </section>
        <section className="flex min-h-0 flex-col rounded-2xl bg-emerald-900/40 p-6">
          <h2 className="mb-4 text-3xl font-bold text-emerald-400">{t('Mời nhận đồ')}</h2>
          <div className="flex flex-wrap content-start gap-5 overflow-hidden p-3">
            {(d?.ready ?? []).map((r) => (
              <div key={r.code} className={`min-w-36 rounded-2xl bg-emerald-500 px-6 py-3 text-center text-emerald-950 ${fresh.has(r.code) ? 'animate-pulse ring-8 ring-yellow-300' : ''}`}>
                <div className="text-7xl font-bold tabular-nums">{r.pickupNo}</div>
                {r.customerName && <div className="max-w-48 truncate text-xl font-semibold">{r.customerName}</div>}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
