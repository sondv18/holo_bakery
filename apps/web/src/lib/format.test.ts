// SPDX-License-Identifier: GPL-3.0-or-later
// Định dạng tiền / số: không bao giờ hiện "-0 ₫" / "-0".
import { describe, expect, it } from 'vitest';
import { fmtMinus, fmtNum, fmtVnd } from './format.ts';

const plain = (s: string) => s.replace(/\s/g, ' ');

describe('Định dạng tiền và số', () => {
  it('số 0 mang dấu âm hiện "0 ₫", không "-0 ₫"', () => {
    for (const n of [-0, -0.4, -0.0001, 0, 0.3]) expect(plain(fmtVnd(n)), String(n)).toBe('0 ₫');
    expect(plain(fmtVnd(-5000))).toBe('-5.000 ₫');
    expect(plain(fmtVnd(70000))).toBe('70.000 ₫');
  });
  it('số lượng: -0 và số rất nhỏ hiện "0"', () => {
    for (const n of [-0, -0.0001, -0.0004]) expect(fmtNum(n), String(n)).toBe('0');
    expect(fmtNum(1.5)).toBe('1,5');
    expect(fmtNum(-2)).toBe('-2');
  });
  it('khoản trừ bằng 0 không có dấu trừ', () => {
    expect(plain(fmtMinus(0))).toBe('0 ₫');
    expect(plain(fmtMinus(-0))).toBe('0 ₫');
    expect(plain(fmtMinus(5000))).toBe('−5.000 ₫');
  });
  it('giá trị lạ (NaN) hiện 0', () => {
    expect(plain(fmtVnd(Number.NaN))).toBe('0 ₫');
  });
});
