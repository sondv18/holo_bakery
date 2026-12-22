// SPDX-License-Identifier: GPL-3.0-or-later
// Nâng cấp từ bản 0.0.1 (đơn theo phiên) lên 0.1 (orders): dữ liệu cũ thành đơn tại bàn, giữ hóa đơn.
import { describe, expect, it } from 'vitest';
import { Db } from '../apps/server/src/db/database.ts';
import { MIGRATIONS } from '../apps/server/src/db/migrations.ts';

type R = Record<string, unknown>;

describe('migration 0005_cafe_mvp', () => {
  it('chép phiên / đợt / món / hóa đơn của 0.0.1 sang mô hình orders', () => {
    const db = new Db(':memory:');
    db.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)');
    for (const m of MIGRATIONS.slice(0, 4)) {
      db.exec(m.sql);
      db.run('INSERT INTO schema_migrations(name, applied_at) VALUES (?, ?)', m.name, 1);
    }
    const t = 1_700_000_000_000;
    db.exec(`
      INSERT INTO areas VALUES ('a1','Tầng 1',0,1,${t},${t});
      INSERT INTO dining_tables(id, area_id, name, created_at, updated_at) VALUES ('t1','a1','Bàn 01',${t},${t});
      INSERT INTO dining_sessions(id, code, status, opened_at, created_at, updated_at) VALUES ('s1','DS2612150001','closed',${t},${t},${t});
      INSERT INTO session_tables VALUES ('s1','t1');
      INSERT INTO order_rounds VALUES ('r1','s1',1,'ck1',NULL,${t});
      INSERT INTO order_items(id, session_id, round_id, item_id, name, unit_price, qty, done_qty, served_qty, void_qty, created_at, updated_at) VALUES ('i1','s1','r1','m1','Cafe',20000,2,2,2,0,${t},${t});
      INSERT INTO kitchen_item_events VALUES ('e1','i1','done',2,'','',NULL,${t});
      INSERT INTO invoices(id, session_id, code, status, subtotal, total, created_at, paid_at) VALUES ('v1','s1','HD2612150001','paid',40000,40000,${t},${t});
      INSERT INTO invoice_payments VALUES ('p1','v1','cash',40000,${t});
    `);
    db.migrate();
    const o = db.get<R>('SELECT * FROM orders WHERE id = ?', 's1')!;
    expect(o.code).toBe('DS2612150001');
    expect(o.day).toBe('2026-12-15');
    expect(o.pay_status).toBe('paid');
    expect(o.status).toBe('handed');
    expect(db.get<R>('SELECT made_qty FROM order_items WHERE id = ?', 'i1')!.made_qty).toBe(2);
    expect(db.get<R>('SELECT kind FROM prep_item_events WHERE id = ?', 'e1')!.kind).toBe('made');
    expect(db.get<R>('SELECT order_id FROM invoice_orders WHERE invoice_id = ?', 'v1')!.order_id).toBe('s1');
    expect(db.get<R>('SELECT amount FROM invoice_items WHERE invoice_id = ?', 'v1')!.amount).toBe(40000);
    expect(db.get<R>('SELECT tendered FROM invoice_payments WHERE id = ?', 'p1')!.tendered).toBe(40000);
    expect(db.get<R>("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'legacy_%'")!.n).toBe(0);
    expect(db.quickCheck()).toBe('ok');
    expect(db.get<R>('PRAGMA foreign_key_check')).toBeUndefined();
    // Ràng buộc khóa ngoại trỏ đúng bảng mới (không còn trỏ legacy_*)
    const sql = db.all<R>("SELECT sql FROM sqlite_master WHERE type = 'table'").map((r) => String(r.sql)).join('\n');
    expect(sql).not.toContain('legacy_');
  });
});
