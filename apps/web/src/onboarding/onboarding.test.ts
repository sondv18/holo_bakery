// SPDX-License-Identifier: GPL-3.0-or-later
// Kiểm thử module Hướng dẫn: lưu trữ, lọc vai trò, checklist, What's New, bản dịch và selector data-tour.
// Chỉ nạp các file thuần (không React, không Driver.js).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { permissionsOf, type SystemRole } from '@bakery/shared';
import { OnbStorage, normalize, storageKey, type KV } from './storage.ts';
import {
  autoStartJourney,
  autoStartTour,
  canView,
  checklistProgress,
  computeChecklist,
  journeySegments,
  nextPos,
  prevPos,
  resumePosition,
  routeAt,
  routeMatches,
  segmentForRoute,
  startStepForRoute,
  stepCounter,
  stepsForDevice,
  tourStatus,
  toursForRoute,
  visibleTours,
} from './registry.ts';
import { compareVersions, pendingWhatsNew } from './version.ts';
import { CHECKLIST, CHECKLIST_PERM, FULL_JOURNEY, JOURNEYS, TOURS } from './tours/index.ts';
import EN from './i18n.en.ts';
import type { TourDef, Viewer } from './types.ts';

const memKV = (): KV & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const viewer = (role: SystemRole): Viewer => ({ role, permissions: [...permissionsOf(role)] });

describe('Storage (localStorage theo tài khoản + cửa hàng)', () => {
  it('khóa tách theo app, cửa hàng, tài khoản', () => {
    expect(storageKey('bakery', 'S1', 'U1')).toBe('holo.onb.v1:bakery:S1:U1');
    const kv = memKV();
    const a = new OnbStorage('bakery', 'S1', 'U1', kv);
    const b = new OnbStorage('bakery', 'S1', 'U2', kv);
    a.markSeen('pos', 1, true, 100);
    expect(a.isSeen('pos')).toBe(true);
    expect(b.isSeen('pos')).toBe(false);
    expect(new OnbStorage('bakery', 'S1', 'U1', kv).get().seen.pos).toEqual({ at: 100, v: 1, completed: true });
  });

  it('dữ liệu hỏng / thiếu trường / sai kiểu => mặc định, không ném lỗi', () => {
    const kv = memKV();
    kv.setItem(storageKey('bakery', 'S', 'U'), '{không phải json');
    const s = new OnbStorage('bakery', 'S', 'U', kv);
    expect(s.get().enabled).toBe(true);
    expect(normalize({ enabled: 'x', seen: { a: { at: 'x' }, b: { at: 5 } }, events: { e: 'x', f: 3 }, checklist: null, lastVersion: 3 })).toEqual({
      enabled: true,
      seen: { b: { at: 5, v: 1, completed: false } },
      events: { f: 3 },
      checklist: { hidden: false, collapsed: false },
      lastVersion: null,
      resume: null,
    });
    expect(normalize({ resume: { journeyId: 'j', tourId: 't', step: -1 } }).resume).toBeNull();
    expect(normalize({ resume: { journeyId: 'j', tourId: 't', step: 2, at: 5 } }).resume).toEqual({ journeyId: 'j', tourId: 't', step: 2, at: 5 });
  });

  it('ghi lỗi (hết dung lượng) vẫn giữ trạng thái trong phiên', () => {
    const kv = memKV();
    kv.setItem = () => {
      throw new Error('QuotaExceeded');
    };
    const s = new OnbStorage('bakery', 'S', 'U', kv);
    s.setEnabled(false);
    expect(s.get().enabled).toBe(false);
  });

  it('sự kiện chỉ ghi lần đầu; reset giữ công tắc bật và phiên bản', () => {
    const s = new OnbStorage('bakery', 'S', 'U', memKV());
    s.recordEvent('visit:/reports', 1);
    s.recordEvent('visit:/reports', 2);
    expect(s.get().events['visit:/reports']).toBe(1);
    s.setLastVersion('2.0.2');
    s.setEnabled(false);
    s.setChecklist({ hidden: true });
    s.markSeen('welcome');
    s.setResume({ journeyId: 'j', tourId: 'pos', step: 1, at: 1 });
    let calls = 0;
    s.subscribe(() => calls++);
    s.reset();
    expect(calls).toBe(1);
    expect(s.get()).toEqual({ enabled: true, seen: {}, events: {}, checklist: { hidden: false, collapsed: false }, lastVersion: '2.0.2', resume: null });
  });

  it('phiên bản nội dung tour: xem bản cũ => "Có cập nhật"', () => {
    const s = new OnbStorage('bakery', 'S', 'U', memKV());
    const t: TourDef = { id: 'x', title: 'X', summary: '', steps: [], version: 2 };
    expect(tourStatus(t, s.get())).toBe('new');
    s.markSeen('x', 1);
    expect(tourStatus(t, s.get())).toBe('updated');
    expect(s.isSeen('x', 2)).toBe(false);
    s.markSeen('x', 2);
    expect(tourStatus(t, s.get())).toBe('seen');
  });
});

describe('Registry: lọc theo vai trò / quyền / màn', () => {
  const ids = (v: Viewer) => visibleTours(TOURS, v).map((t) => t.id);

  it('nhân viên chỉ thấy tour màn mình được dùng', () => {
    expect(ids(viewer('cashier')).sort()).toEqual(['welcome', 'shift', 'pos', 'orders', 'cakes', 'cake-form', 'production', 'lots', 'table-map', 'serving'].sort());
    expect(ids(viewer('waiter')).sort()).toEqual(['welcome', 'pos', 'orders', 'cakes', 'cake-form', 'production', 'lots', 'table-map', 'serving'].sort());
    expect(ids(viewer('baker')).sort()).toEqual(['welcome', 'ingredients', 'cakes', 'production', 'lots', 'kitchen', 'serving'].sort());
    expect(ids(viewer('shipper')).sort()).toEqual(['welcome', 'cakes'].sort());
  });
  it('quản lý không thấy tour cần quyền cài đặt', () => {
    const m = ids(viewer('manager'));
    expect(m).toEqual(expect.arrayContaining(['menu', 'ingredients', 'venue', 'shift', 'pos', 'production', 'kitchen', 'reports']));
    expect(m).not.toContain('shop');
  });
  it('chủ tiệm thấy tất cả', () => {
    expect(ids(viewer('owner')).length).toBe(TOURS.length);
  });
  it('vai trò + quyền phải thỏa cả hai; chưa đăng nhập => không thấy gì', () => {
    const t: TourDef = { id: 'a', title: '', summary: '', roles: ['manager'], perms: ['report.view'], steps: [] };
    expect(canView(t, viewer('manager'))).toBe(true);
    expect(canView(t, viewer('owner'))).toBe(false);
    expect(canView(t, { role: 'manager', permissions: [] })).toBe(false);
    expect(canView(t, null)).toBe(false);
  });
  it('khớp màn theo từng đoạn đường dẫn', () => {
    expect(routeMatches('/', '/')).toBe(true);
    expect(routeMatches('/', '/pos')).toBe(false);
    expect(routeMatches('/orders', '/orders')).toBe(true);
    expect(routeMatches('/orders', '/orders/abc')).toBe(true);
    expect(routeMatches('/orders', '/orders-x')).toBe(false);
  });
  it('nút ❓: tour của màn hiện tại, đã lọc quyền, không gồm What\'s New', () => {
    expect(toursForRoute(TOURS, '/pos', viewer('cashier')).map((t) => t.id)).toEqual(['pos']);
    expect(toursForRoute(TOURS, '/menu', viewer('cashier'))).toEqual([]);
    expect(toursForRoute(TOURS, '/menu', viewer('owner')).map((t) => t.id)).toEqual(['menu']);
    expect(toursForRoute(TOURS, '/kitchen', viewer('baker')).map((t) => t.id)).toEqual(['kitchen']);
    expect(toursForRoute(TOURS, '/production', viewer('baker')).map((t) => t.id)).toEqual(['production']);
    expect(toursForRoute(TOURS, '/cakes', viewer('shipper')).map((t) => t.id)).toEqual(['cakes']);
  });
  it('hành trình đầy đủ tự hiện lần đầu cho chủ cửa hàng, không cho thu ngân; tắt hướng dẫn => không tự hiện', () => {
    const s = new OnbStorage('bakery', 'S', 'U', memKV());
    expect(autoStartJourney(JOURNEYS, TOURS, viewer('owner'), s.get())?.id).toBe(FULL_JOURNEY.id);
    expect(autoStartJourney(JOURNEYS, TOURS, viewer('cashier'), s.get())).toBeNull();
    expect(autoStartTour(TOURS, viewer('owner'), s.get())).toBeNull(); // tour lẻ không tự hiện nữa
    s.markSeen(FULL_JOURNEY.id);
    expect(autoStartJourney(JOURNEYS, TOURS, viewer('owner'), s.get())).toBeNull();
    s.reset();
    s.setEnabled(false);
    expect(autoStartJourney(JOURNEYS, TOURS, viewer('owner'), s.get())).toBeNull();
  });
});

describe('Hành trình liền mạch qua nhiều màn', () => {
  const ids = (v: Viewer) => journeySegments(FULL_JOURNEY, TOURS, v).map((t) => t.id);
  const tourOf = (id: string) => TOURS.find((x) => x.id === id)!;

  it('thứ tự nghiệp vụ tiệm bánh; màn không có quyền bị bỏ qua', () => {
    expect(ids(viewer('owner'))).toEqual(['welcome', 'dashboard', 'shop', 'menu', 'ingredients', 'venue', 'shift', 'pos', 'orders', 'cakes', 'cake-form', 'production', 'lots', 'table-map', 'kitchen', 'serving', 'reports']);
    expect(ids(viewer('manager'))).toEqual(['welcome', 'dashboard', 'menu', 'ingredients', 'venue', 'shift', 'pos', 'orders', 'cakes', 'cake-form', 'production', 'lots', 'table-map', 'kitchen', 'serving', 'reports']);
    expect(ids(viewer('cashier'))).toEqual(['welcome', 'shift', 'pos', 'orders', 'cakes', 'cake-form', 'production', 'lots', 'table-map', 'serving']);
    expect(ids(viewer('waiter'))).toEqual(['welcome', 'pos', 'orders', 'cakes', 'cake-form', 'production', 'lots', 'table-map', 'serving']);
    expect(ids(viewer('baker'))).toEqual(['welcome', 'ingredients', 'cakes', 'production', 'lots', 'kitchen', 'serving']);
    expect(ids(viewer('shipper'))).toEqual(['welcome', 'cakes']);
    expect(journeySegments({ id: 'x', title: '', summary: '', tourIds: ['khong-co', 'pos'] }, TOURS, viewer('cashier')).map((x) => x.id)).toEqual(['pos']);
  });

  it('chuyển bước qua màn: hết màn này sang bước đầu màn kế; lùi ở bước đầu về bước cuối màn trước; màn rỗng bị nhảy qua', () => {
    const lens = [3, 0, 2];
    expect(nextPos(lens, { seg: 0, step: 1 })).toEqual({ seg: 0, step: 2 });
    expect(nextPos(lens, { seg: 0, step: 2 })).toEqual({ seg: 2, step: 0 });
    expect(nextPos(lens, { seg: 2, step: 1 })).toBeNull();
    expect(prevPos(lens, { seg: 2, step: 0 })).toEqual({ seg: 0, step: 2 });
    expect(prevPos(lens, { seg: 0, step: 0 })).toBeNull();
  });

  it('bắt đầu từ màn hiện tại (nút ❓ ở màn Danh mục chạy Danh mục → hết)', () => {
    const segs = journeySegments(FULL_JOURNEY, TOURS, viewer('owner'));
    expect(segmentForRoute(segs, '/guide')).toBe(0);
    expect(segmentForRoute(segs, '/menu')).toBe(3);
    expect(segmentForRoute(segs, '/kitchen')).toBe(14);
    expect(segmentForRoute(segs, '/audit')).toBe(-1);
    const baker = journeySegments(FULL_JOURNEY, TOURS, viewer('baker'));
    expect(segmentForRoute(baker, '/serving')).toBe(6);
    // bước không ghi route dùng route của bước trước / của tour
    const serving = tourOf('serving');
    const steps = stepsForDevice(serving, true);
    expect(routeAt(serving, steps, 1)).toBe('/serving');
    expect(startStepForRoute(serving, steps, '/serving')).toBe(0);
    expect(routeAt(tourOf('welcome'), stepsForDevice(tourOf('welcome'), true), 0)).toBe('/guide');
  });

  it('tiếp tục từ chỗ dừng; màn không còn (đổi quyền) => từ đầu', () => {
    const segs = journeySegments(FULL_JOURNEY, TOURS, viewer('owner'));
    const r = (tourId: string, step: number) => ({ journeyId: FULL_JOURNEY.id, tourId, step, at: 1 });
    expect(resumePosition(segs, r('menu', 1), true, FULL_JOURNEY.id)).toEqual({ seg: 3, step: 1 });
    expect(resumePosition(segs, r('pos', 3), false, FULL_JOURNEY.id)).toEqual({ seg: 7, step: 3 });
    const cashier = journeySegments(FULL_JOURNEY, TOURS, viewer('cashier'));
    expect(resumePosition(cashier, r('menu', 1), true, FULL_JOURNEY.id)).toBeNull();
    expect(resumePosition(segs, r('menu', 1), true, 'khac')).toBeNull();
    expect(resumePosition(segs, null, true, FULL_JOURNEY.id)).toBeNull();
  });

  it('bộ đếm bước không tính bước bị bỏ qua', () => {
    // bước tùy chọn không có trên màn (vd. "Mở ca" khi ca đã mở) bị bỏ => "Bước 1/8"
    expect(stepCounter(9, new Set([0]), 1)).toEqual({ current: 1, total: 8 });
    expect(stepCounter(9, new Set(), 0)).toEqual({ current: 1, total: 9 });
    expect(stepCounter(5, new Set([4]), 3)).toEqual({ current: 4, total: 4 });
  });

  it('mỗi màn trong hành trình có tên ngắn (nút "Tiếp: <màn> →") và màn đầu', () => {
    for (const id of FULL_JOURNEY.tourIds) {
      expect(tourOf(id).screen, id).toBeTruthy();
      expect(tourOf(id).routes?.length, id).toBeGreaterThan(0);
    }
  });
});

describe('Checklist người mới (tính từ dữ liệu thật)', () => {
  const all = { shopInfo: true, hasMenuItem: true, hasRecipe: true, hasShift: true, hasPaidOrder: true };
  it('6 việc, chỉ chủ tiệm thấy', () => {
    expect(CHECKLIST.map((c) => c.id)).toEqual(['shop-info', 'menu', 'recipes', 'shift', 'first-order', 'reports']);
    expect(permissionsOf('owner')).toContain(CHECKLIST_PERM);
    for (const r of ['manager', 'cashier', 'waiter', 'baker', 'shipper'] as const) expect(permissionsOf(r), r).not.toContain(CHECKLIST_PERM);
  });

  it('việc có dữ kiện: chỉ xong theo dữ liệu, xem tour không tính', () => {
    const s = new OnbStorage('bakery', 'S', 'U', memKV());
    s.markSeen('menu');
    const rows = computeChecklist(CHECKLIST, { hasMenuItem: false, shopInfo: undefined }, s.get());
    expect(rows.find((r) => r.id === 'menu')!.done).toBe(false);
    const rows2 = computeChecklist(CHECKLIST, all, s.get());
    expect(rows2.filter((r) => r.done).map((r) => [r.id, r.source])).toEqual([
      ['shop-info', 'data'],
      ['menu', 'data'],
      ['recipes', 'data'],
      ['shift', 'data'],
      ['first-order', 'data'],
    ]);
  });

  it('việc không suy ra được từ dữ liệu: xong khi xem tour hoặc quan sát điều hướng', () => {
    const s = new OnbStorage('bakery', 'S', 'U', memKV());
    const get = () => computeChecklist(CHECKLIST, {}, s.get());
    expect(get().find((r) => r.id === 'reports')!.done).toBe(false);
    s.recordEvent('visit:/reports');
    expect(get().find((r) => r.id === 'reports')).toMatchObject({ done: true, source: 'event' });
    expect(checklistProgress(get())).toEqual({ done: 1, total: 6, complete: false });
  });

  it('hoàn thành đủ 6 việc', () => {
    const s = new OnbStorage('bakery', 'S', 'U', memKV());
    s.recordEvent('visit:/reports');
    expect(checklistProgress(computeChecklist(CHECKLIST, all, s.get())).complete).toBe(true);
  });
});

describe("What's New theo số phiên bản", () => {
  const wn = (v: string): TourDef => ({ id: 'wn-' + v, title: '', summary: '', whatsNewVersion: v, steps: [] });
  const list = [wn('2.0.2'), wn('2.1.0'), wn('2.0.10')];
  it('so sánh phiên bản theo số', () => {
    expect(compareVersions('2.0.10', '2.0.9')).toBe(1);
    expect(compareVersions('2.0.2', '2.0.2')).toBe(0);
    expect(compareVersions('2.0', '2.0.1')).toBe(-1);
  });
  it('chỉ hiện sau khi cập nhật, một lần, lấy bản mới nhất trong khoảng', () => {
    expect(pendingWhatsNew(list, null, '2.0.2')).toBeNull(); // người dùng mới: không hiện
    expect(pendingWhatsNew(list, '2.0.2', '2.0.2')).toBeNull(); // chưa cập nhật
    expect(pendingWhatsNew(list, '2.0.1', '2.0.2')?.id).toBe('wn-2.0.2');
    expect(pendingWhatsNew(list, '2.0.1', '2.0.10')?.id).toBe('wn-2.0.10');
    expect(pendingWhatsNew(list, '2.0.1', '3.0.0')?.id).toBe('wn-2.1.0');
    expect(pendingWhatsNew(list, '2.1.0', '3.0.0')).toBeNull();
  });
  it('tour "Có gì mới" (nếu có) không vượt phiên bản trong package.json', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(TOURS.every((t) => !t.whatsNewVersion || compareVersions(t.whatsNewVersion, pkg.version) <= 0)).toBe(true);
  });
});

describe('Nội dung tour', () => {
  it('mã tour không trùng, mỗi tour có bước, checklist trỏ tới tour có thật', () => {
    const ids = TOURS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of TOURS) expect(t.steps.length, t.id).toBeGreaterThan(0);
    for (const c of CHECKLIST) expect(ids, c.id).toContain(c.tourId);
  });

  it('mọi câu hiển thị đều có bản dịch tiếng Anh', () => {
    const texts = new Set<string>();
    for (const t of TOURS) {
      texts.add(t.title).add(t.summary);
      for (const s of t.steps) texts.add(s.title).add(s.body);
    }
    for (const c of CHECKLIST) texts.add(c.title);
    for (const j of JOURNEYS) texts.add(j.title).add(j.summary);
    for (const t of TOURS) if (t.screen) texts.add(t.screen);
    const missing = [...texts].filter((x) => EN[x] === undefined);
    expect(missing).toEqual([]);
  });

  it('mọi câu t()/ot() trong giao diện module có bản dịch', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const src = ['components.tsx', 'engine.ts'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
    const keys = [...src.matchAll(/\bot\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]!.replace(/\\'/g, "'"));
    expect(keys.length).toBeGreaterThan(10);
    expect(keys.filter((k) => EN[k] === undefined)).toEqual([]);
  });
});

describe('Selector data-tour có trong giao diện', () => {
  // Kiểm tra tĩnh: mỗi tên data-tour mà tour dùng phải được gắn trong mã nguồn giao diện.
  // Kiểm tra trên màn hình thật (desktop + điện thoại): scripts/tour-e2e.ts (Playwright).
  const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx$/.test(e.name)) files.push(p);
    }
  };
  walk(webSrc);
  const declared = new Set<string>();
  for (const f of files) for (const m of fs.readFileSync(f, 'utf8').matchAll(/data-tour="([^"]+)"/g)) declared.add(m[1]!);

  for (const t of TOURS) {
    it(`tour ${t.id}`, () => {
      const missing: string[] = [];
      for (const s of t.steps) {
        const names = s.target ? (Array.isArray(s.target) ? s.target : [s.target]) : [];
        if (names.length && !names.some((n) => declared.has(n))) missing.push(names.join(' | '));
        if (s.advanceWhen?.appear && !declared.has(s.advanceWhen.appear)) missing.push(s.advanceWhen.appear);
        for (const n of names) if (!declared.has(n)) expect.soft(declared.has(n), `data-tour="${n}" (tour ${t.id})`).toBe(true);
      }
      expect(missing).toEqual([]);
    });
  }
});
