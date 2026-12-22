// SPDX-License-Identifier: GPL-3.0-or-later
// Nhận diện HOLO Bakery: favicon, icon launcher/installer và tên gói không còn sót của HOLO Salon (khuôn cũ).
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(root, f));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

// Mã băm các file icon của khuôn cũ (cái kéo HOLO Salon) — icon mới phải khác
const SALON_FILES = new Set([
  'efdd751c291ea5b23933f9b5d9cafa8f536a4973b403670d356a44d27b18a0a6', // apps/web/public/favicon.svg
  'dbdfbce7ab8a5efb70b452577e1e09e68de8b7fc4abeccbb4dd208dd44e20bae', // launcher/assets/app.ico
  '2c4b1cacfd593760271bcecd0dcff165fd56b5eec46a0dc66b87b21a12bf88ff', // app.ico ly cafe của khuôn HOLO Cafe
  '59c2e6968645ee311a5920a389349e5ecc2d1e7dc426fadf0ab069c803924126', // favicon.svg ly cafe của khuôn HOLO Cafe
]);

describe('Nhận diện HOLO Bakery', () => {
  it('favicon là chiếc bánh kem, không phải cái kéo của Salon hay ly cafe của khuôn', () => {
    const svg = read('apps/web/public/favicon.svg');
    expect(SALON_FILES.has(sha(svg))).toBe(false);
    const s = svg.toString('utf8');
    // thân bánh + nến (biểu tượng Cake, giống logo trên menu và màn đăng nhập)
    expect(s).toContain('M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8');
    expect(s).not.toContain('M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7');
    // hai lưỡi kéo là hai vòng tròn
    expect(s).not.toMatch(/<circle/);
    expect(read('apps/web/index.html').toString('utf8')).toContain('href="/favicon.svg"');
  });

  it('icon launcher/installer (app.ico) đã thay, đủ các cỡ', () => {
    const ico = read('launcher/assets/app.ico');
    expect(SALON_FILES.has(sha(ico))).toBe(false);
    // tiêu đề ICO: reserved 0, type 1, số ảnh
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    const n = ico.readUInt16LE(4);
    const sizes = Array.from({ length: n }, (_, i) => ico.readUInt8(6 + i * 16) || 256).sort((a, b) => a - b);
    expect(sizes).toEqual(expect.arrayContaining([16, 32, 48, 256]));
  });

  it('giao diện không còn chữ của khuôn nhà hàng (HOLO Eat): tiệm ăn, món ăn, gửi bếp, màn hình bếp', () => {
    const web = path.join(root, 'apps/web/src');
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.tsx?$/.test(e.name)) files.push(p);
      }
    };
    walk(web);
    const bad = /\b(?:ot|t)\('[^']*(?:tiệm ăn|[Mm]ón ăn|[Gg]ửi bếp|[Mm]àn hình bếp|nhà hàng)[^']*'/;
    for (const f of files) expect(fs.readFileSync(f, 'utf8'), path.relative(root, f)).not.toMatch(bad);
    expect(read('packages/shared/src/i18n/en.ts').toString('utf8')).not.toMatch(/'(?:Quản lý tiệm ăn|Món ăn|Gửi bếp|Đã gửi bếp|Màn hình bếp|Món chờ bếp|Bếp lạnh)'/);
  });

  it('không còn tên Salon trong manifest launcher và từ điển', () => {
    const manifest = read('launcher/app.manifest').toString('utf8');
    expect(manifest).toContain('name="BakeryHoloAI.Launcher"');
    expect(manifest).not.toMatch(/salon/i);
    expect(read('packages/shared/src/i18n/en.ts').toString('utf8')).not.toMatch(/salon|tiệm tóc/i);
  });
});
