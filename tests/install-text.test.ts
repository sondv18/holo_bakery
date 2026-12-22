// SPDX-License-Identifier: GPL-3.0-or-later
// Hộp thoại gỡ cài đặt và Caddyfile không mang chữ của khuôn Salon (phiếu, thợ, xoay tua).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const nsi = fs.readdirSync(path.join(root, 'installer')).filter((f) => f.endsWith('.nsi'));

describe('chữ trong bộ cài', () => {
  it.each(nsi)('installer/%s: hộp thoại xóa dữ liệu nêu đúng dữ liệu của tiệm bánh', (f) => {
    const src = fs.readFileSync(path.join(root, 'installer', f), 'utf8');
    expect(src).toMatch(/DỮ LIỆU \([^)]*đơn đặt bánh[^)]*\)/);
    expect(src).not.toContain('DỮ LIỆU (phiếu, thợ, khách hàng)');
  });
  it('deploy/Caddyfile không nhắc bảng xoay tua', () => {
    const s = fs.readFileSync(path.join(root, 'deploy/Caddyfile'), 'utf8');
    expect(s).not.toMatch(/xoay tua/i);
    expect(s).toContain('# Màn hình cập nhật tức thời (SSE)');
  });
});
