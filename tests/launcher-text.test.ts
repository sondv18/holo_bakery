// SPDX-License-Identifier: GPL-3.0-or-later
// Mô tả launcher (thuộc tính file .exe) và package.json đúng ngành của app, không sót mô tả của khuôn dựng.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const cs = fs.readdirSync(path.join(root, 'launcher')).filter((f) => f.endsWith('.cs'));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { description?: string };

describe('mô tả phần mềm', () => {
  it.each(cs)('launcher/%s không mang mô tả của khuôn, ghi đúng ngành tiệm bánh', (f) => {
    const src = fs.readFileSync(path.join(root, 'launcher', f), 'utf8');
    expect(src).not.toMatch(/cat toc|san xuat noi dung|quan an|nha hang|cafe|tra sua/i);
    expect(src).toMatch(/AssemblyDescription\("[^"]*tiem banh[^"]* - GPL-3\.0-or-later"\)/i);
  });
  it('package.json không mang mô tả của khuôn', () => {
    expect(pkg.description ?? '').not.toMatch(/cắt tóc|cho thuê ô tô|tiệm ăn|nhà hàng|cafe|trà sữa/);
    expect(pkg.description ?? '').toMatch(/tiệm bánh/);
  });
});
