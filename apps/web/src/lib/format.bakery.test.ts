// SPDX-License-Identifier: GPL-3.0-or-later
// Ô giờ nhận bánh: lưu mili-giây UTC, hiển thị theo giờ máy — đi một vòng không lệch dù máy ở múi giờ nào.
import { describe, expect, it } from 'vitest';
import { fromLocalInput, toLocalInput, toMilli } from './format.ts';

describe('giờ nhận bánh (datetime-local ↔ mili-giây UTC)', () => {
  it('đi một vòng không lệch giờ', () => {
    const ms = new Date(2026, 11, 24, 18, 30).getTime(); // 18:30 giờ máy
    expect(toLocalInput(ms)).toBe('2026-12-24T18:30');
    expect(fromLocalInput('2026-12-24T18:30')).toBe(ms);
  });
  it('rỗng / sai định dạng → 0', () => {
    expect(fromLocalInput('')).toBe(0);
    expect(toLocalInput(0)).toBe('');
  });
  it('số lượng thập phân dấu phẩy → milli', () => {
    expect(toMilli('2,5')).toBe(2500);
    expect(toMilli('0.08')).toBe(80);
    expect(toMilli('abc')).toBe(0);
  });
});
