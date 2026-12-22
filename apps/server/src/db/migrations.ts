// SPDX-License-Identifier: GPL-3.0-or-later
// Migration chỉ THÊM MỚI, không sửa migration đã phát hành. Thời gian lưu mili-giây UTC.
// Mô hình bán tại quầy (chép từ khuôn HOLO Cafe): bàn (areas, dining_tables, dining_sessions) — đơn (orders, order_rounds, order_items) — quầy pha chế
// (prep_item_events) — thanh toán (invoices, invoice_orders, invoice_payments, refunds) — ca (cash_shifts).
// Xem docs/02-dac-ta.md.

export interface Migration {
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    name: '0001_init',
    sql: `
CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at INTEGER NOT NULL);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','cashier','waiter','baker','shipper')),
  active INTEGER NOT NULL DEFAULT 1,
  last_login_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  meta_json TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_audit_time ON audit_log(created_at);
`,
  },
  {
    // Lõi 1: khu vực + bàn. Trạng thái bàn suy ra từ phiên phục vụ; cờ locked (tạm khóa) và
    // needs_cleaning (chờ dọn) không gắn với phiên nên lưu ngay trên bàn.
    name: '0002_venue',
    sql: `
CREATE TABLE areas (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE dining_tables (
  id TEXT PRIMARY KEY,
  area_id TEXT NOT NULL REFERENCES areas(id),
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 4,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  locked INTEGER NOT NULL DEFAULT 0,
  needs_cleaning INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_tables_area ON dining_tables(area_id, sort);
`,
  },
  {
    // Thực đơn: nhóm món, món, tùy chọn (topping/size/mức cay). Giá là số nguyên đồng.
    name: '0003_menu',
    sql: `
CREATE TABLE menu_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE menu_items (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES menu_categories(id),
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL DEFAULT 0,
  station TEXT NOT NULL DEFAULT 'quay_nuoc',
  no_cook INTEGER NOT NULL DEFAULT 0,        -- món không cần chế biến (bia lon, nước chai)
  available INTEGER NOT NULL DEFAULT 1,      -- còn/hết món
  prep_minutes INTEGER NOT NULL DEFAULT 0,
  image_url TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_menu_items_cat ON menu_items(category_id, sort);

CREATE TABLE menu_item_options (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  price_delta INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_menu_opts_item ON menu_item_options(item_id, sort);
`,
  },
  {
    // Lõi 1+2+3: phiên phục vụ, đợt gọi món, món trong đơn, nhật ký bếp, thanh toán.
    name: '0004_sessions_orders',
    sql: `
CREATE TABLE dining_sessions (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paying','closed')),
  guests INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  opened_by TEXT,
  opened_at INTEGER NOT NULL,
  closed_by TEXT,
  closed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_status ON dining_sessions(status, opened_at);

-- Một phiên chiếm 1..n bàn (ghép bàn). Mỗi bàn chỉ thuộc tối đa 1 phiên đang mở: ràng buộc ở tầng nghiệp vụ.
CREATE TABLE session_tables (
  session_id TEXT NOT NULL REFERENCES dining_sessions(id) ON DELETE CASCADE,
  table_id TEXT NOT NULL REFERENCES dining_tables(id),
  PRIMARY KEY (session_id, table_id)
);
CREATE INDEX idx_session_tables_table ON session_tables(table_id);

-- Mỗi lần "gửi bếp" = một đợt (round). client_key chống gửi trùng khi mất mạng rồi gửi lại (BR-03/BR-10).
CREATE TABLE order_rounds (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES dining_sessions(id) ON DELETE CASCADE,
  round_no INTEGER NOT NULL,
  client_key TEXT NOT NULL UNIQUE,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_rounds_session ON order_rounds(session_id, round_no);

-- Theo dõi SỐ LƯỢNG theo trạng thái, không chỉ 1 trạng thái cho cả dòng (KDS-04):
-- qty đặt, done_qty đã làm xong, served_qty đã mang ra, void_qty đã hủy.
CREATE TABLE order_items (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES dining_sessions(id) ON DELETE CASCADE,
  round_id TEXT NOT NULL REFERENCES order_rounds(id),
  item_id TEXT NOT NULL,
  name TEXT NOT NULL,
  unit_price INTEGER NOT NULL,
  options_json TEXT NOT NULL DEFAULT '[]',
  options_price INTEGER NOT NULL DEFAULT 0,
  qty INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  station TEXT NOT NULL DEFAULT 'quay_nuoc',
  no_cook INTEGER NOT NULL DEFAULT 0,
  done_qty INTEGER NOT NULL DEFAULT 0,
  served_qty INTEGER NOT NULL DEFAULT 0,
  void_qty INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_order_items_session ON order_items(session_id);
CREATE INDEX idx_order_items_round ON order_items(round_id);

-- Nhật ký chế biến/ra đồ/hủy: lưu người thực hiện, thời gian, số lượng, lý do (mục 7 đặc tả).
CREATE TABLE kitchen_item_events (
  id TEXT PRIMARY KEY,
  order_item_id TEXT NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('done','serve','void','undo_done')),
  qty INTEGER NOT NULL,
  station TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  user_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_kitchen_events_item ON kitchen_item_events(order_item_id, created_at);

CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES dining_sessions(id),
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','void')),
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at INTEGER NOT NULL,
  paid_by TEXT,
  paid_at INTEGER
);
CREATE INDEX idx_invoices_session ON invoices(session_id);

CREATE TABLE invoice_payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('cash','transfer','card')),
  amount INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_invoice_payments ON invoice_payments(invoice_id);
`,
  },
  {
    // MVP cafe (bản 0.1): size, nhóm tùy chọn dùng chung, lớp orders làm đơn vị trung tâm (nhiều đơn trả
    // riêng trong một phiên — BR-19), số nhận đồ, đợt giữ lại chờ thu tiền trước, hóa đơn theo đơn, thanh
    // toán QR chờ xác nhận (BR-16), hoàn tiền (BR-11), ca làm. Bảng cũ của 0.0.1 (đơn theo phiên) được
    // dựng lại: đổi tên → tạo bảng mới → chép dữ liệu → xóa bảng cũ; mỗi phiên cũ thành một đơn tại bàn.
    name: '0005_cafe_mvp',
    sql: `
CREATE TABLE product_variants (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  name TEXT NOT NULL,                        -- S / M / L, Nóng / Đá…
  price INTEGER NOT NULL DEFAULT 0,          -- giá bán của size (số nguyên đồng)
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_variants_item ON product_variants(item_id, sort);

-- Nhóm tùy chọn dùng chung, gắn vào nhiều món qua product_option_groups.
CREATE TABLE option_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,                         -- Đường, Đá, Nhiệt độ, Topping…
  select_type TEXT NOT NULL DEFAULT 'single' CHECK (select_type IN ('single','multi')),
  required INTEGER NOT NULL DEFAULT 0,
  min_select INTEGER NOT NULL DEFAULT 0,
  max_select INTEGER NOT NULL DEFAULT 0,      -- 0 = không giới hạn (với multi)
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE options (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES option_groups(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_delta INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 0,
  available INTEGER NOT NULL DEFAULT 1       -- hết topping: khóa riêng lựa chọn này (BR-07)
);
CREATE INDEX idx_options_group ON options(group_id, sort);

CREATE TABLE product_option_groups (
  item_id TEXT NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  group_id TEXT NOT NULL REFERENCES option_groups(id) ON DELETE CASCADE,
  sort INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, group_id)
);
CREATE INDEX idx_pog_item ON product_option_groups(item_id, sort);

-- Bảng cũ (0.0.1) đổi tên để dựng lại.
ALTER TABLE kitchen_item_events RENAME TO legacy_kitchen_item_events;
ALTER TABLE order_items RENAME TO legacy_order_items;
ALTER TABLE order_rounds RENAME TO legacy_order_rounds;
ALTER TABLE invoice_payments RENAME TO legacy_invoice_payments;
ALTER TABLE invoices RENAME TO legacy_invoices;

-- Đơn: có / không gắn phiên ngồi bàn. pay_status tách khỏi tiến độ pha chế (mục 8).
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,                  -- DHyyMMddNNNN
  day TEXT NOT NULL,                          -- ngày làm việc yyyy-mm-dd (cấp số nhận đồ)
  pickup_no INTEGER NOT NULL DEFAULT 0,       -- số nhận đồ trong ngày
  service_mode TEXT NOT NULL DEFAULT 'tai_ban' CHECK (service_mode IN ('tai_ban','tai_quay','tu_nhan','mang_ve','giao_hang')),
  session_id TEXT REFERENCES dining_sessions(id),
  parent_order_id TEXT,                       -- đơn bổ sung / tách từ đơn nào (BR-03)
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','placed','done','handed','cancelled')),
  pay_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (pay_status IN ('unpaid','partial','paid','refunded')),
  customer_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  client_key TEXT UNIQUE,                     -- chống tạo trùng khi gửi lại (BR-14)
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  done_at INTEGER,
  handed_at INTEGER,
  cancelled_by TEXT,
  cancelled_at INTEGER,
  cancel_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_orders_session ON orders(session_id);
CREATE INDEX idx_orders_day ON orders(day, pickup_no);
CREATE INDEX idx_orders_created ON orders(created_at);
CREATE INDEX idx_orders_status ON orders(status);

-- Mỗi lần gửi = một đợt; held = giữ lại chưa gửi quầy (nháp / chờ thu trước), sent_at = lúc gửi.
CREATE TABLE order_rounds (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  round_no INTEGER NOT NULL,
  client_key TEXT NOT NULL UNIQUE,
  held INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_rounds_order ON order_rounds(order_id, round_no);

-- Theo dõi số lượng theo trạng thái: qty đặt, made_qty pha xong, served_qty đã giao, void_qty đã hủy.
CREATE TABLE order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  round_id TEXT NOT NULL REFERENCES order_rounds(id),
  item_id TEXT NOT NULL,
  name TEXT NOT NULL,
  variant_id TEXT,
  variant_name TEXT NOT NULL DEFAULT '',
  unit_price INTEGER NOT NULL,                -- giá size chốt lúc gọi (BR-18)
  options_json TEXT NOT NULL DEFAULT '[]',    -- [{groupName,name,priceDelta}] chốt lúc gọi
  options_price INTEGER NOT NULL DEFAULT 0,
  qty INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  station TEXT NOT NULL DEFAULT 'quay_nuoc',
  no_prep INTEGER NOT NULL DEFAULT 0,
  made_qty INTEGER NOT NULL DEFAULT 0,
  served_qty INTEGER NOT NULL DEFAULT 0,
  void_qty INTEGER NOT NULL DEFAULT 0,
  label_prints INTEGER NOT NULL DEFAULT 0,    -- số lần in tem (in lại không tạo yêu cầu pha — BR-12)
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_oitems_order ON order_items(order_id);
CREATE INDEX idx_oitems_round ON order_items(round_id);

CREATE TABLE prep_item_events (
  id TEXT PRIMARY KEY,
  order_item_id TEXT NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('made','serve','void','undo_made')),
  qty INTEGER NOT NULL,
  station TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  wasted INTEGER NOT NULL DEFAULT 0,          -- số ly đã pha bị bỏ (hao hụt, dùng cho kho GĐ2)
  user_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_prep_events_item ON prep_item_events(order_item_id, created_at);

-- Hóa đơn gắn 1..n đơn (cùng phiên nếu gộp). status: open (đang thu) / paid / void.
CREATE TABLE invoices (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  session_id TEXT REFERENCES dining_sessions(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','void')),
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  discount_reason TEXT NOT NULL DEFAULT '',
  total INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  client_key TEXT UNIQUE,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  paid_by TEXT,
  paid_at INTEGER,
  void_by TEXT,
  void_at INTEGER,
  void_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_invoices_paid ON invoices(status, paid_at);

CREATE TABLE invoice_orders (
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id),
  PRIMARY KEY (invoice_id, order_id)
);
CREATE INDEX idx_invoice_orders_order ON invoice_orders(order_id);

CREATE TABLE invoice_items (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  order_item_id TEXT,
  name TEXT NOT NULL,
  variant_name TEXT NOT NULL DEFAULT '',
  options_json TEXT NOT NULL DEFAULT '[]',
  qty INTEGER NOT NULL,
  unit_price INTEGER NOT NULL,
  amount INTEGER NOT NULL
);
CREATE INDEX idx_invoice_items ON invoice_items(invoice_id);

CREATE TABLE invoice_payments (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  method TEXT NOT NULL CHECK (method IN ('cash','transfer','qr','card')),
  amount INTEGER NOT NULL,                    -- số tiền áp vào hóa đơn
  tendered INTEGER NOT NULL DEFAULT 0,        -- khách đưa (tiền mặt: amount + tiền thừa)
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','pending','cancelled')),
  ref TEXT NOT NULL DEFAULT '',
  client_key TEXT UNIQUE,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  confirmed_by TEXT,
  confirmed_at INTEGER
);
CREATE INDEX idx_inv_payments ON invoice_payments(invoice_id);
CREATE INDEX idx_inv_payments_time ON invoice_payments(status, confirmed_at);

CREATE TABLE refunds (
  id TEXT PRIMARY KEY,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  amount INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('cash','transfer','qr','card')),
  reason TEXT NOT NULL,
  client_key TEXT UNIQUE,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_refunds_invoice ON refunds(invoice_id);
CREATE INDEX idx_refunds_time ON refunds(created_at);

-- Ca làm: tiền đầu ca, đếm tiền cuối ca, đối soát (tối giản cho MVP; GĐ2 mở rộng thu chi).
CREATE TABLE cash_shifts (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  opening_cash INTEGER NOT NULL DEFAULT 0,
  counted_cash INTEGER,
  expected_cash INTEGER,
  summary_json TEXT,
  note TEXT NOT NULL DEFAULT '',
  opened_by TEXT,
  opened_at INTEGER NOT NULL,
  closed_by TEXT,
  closed_at INTEGER
);
CREATE INDEX idx_shifts_status ON cash_shifts(status, opened_at);

-- Chép dữ liệu 0.0.1: mỗi phiên có gọi món → một đơn tại bàn (giữ mã phiên làm mã đơn).
INSERT INTO orders(id, code, day, pickup_no, service_mode, session_id, status, pay_status, created_by, created_at, updated_at)
SELECT s.id, s.code,
  '20' || substr(s.code, 3, 2) || '-' || substr(s.code, 5, 2) || '-' || substr(s.code, 7, 2),
  0, 'tai_ban', s.id,
  CASE WHEN s.status = 'closed' THEN 'handed' ELSE 'placed' END,
  CASE WHEN EXISTS (SELECT 1 FROM legacy_invoices i WHERE i.session_id = s.id AND i.status = 'paid') THEN 'paid' ELSE 'unpaid' END,
  s.opened_by, s.opened_at, s.updated_at
FROM dining_sessions s WHERE EXISTS (SELECT 1 FROM legacy_order_rounds r WHERE r.session_id = s.id);

INSERT INTO order_rounds(id, order_id, round_no, client_key, held, sent_at, created_by, created_at)
SELECT id, session_id, round_no, client_key, 0, created_at, created_by, created_at FROM legacy_order_rounds;

INSERT INTO order_items(id, order_id, round_id, item_id, name, variant_id, variant_name, unit_price, options_json, options_price, qty, note, station, no_prep, made_qty, served_qty, void_qty, label_prints, created_by, created_at, updated_at)
SELECT id, session_id, round_id, item_id, name, NULL, '', unit_price, options_json, options_price, qty, note, station, no_cook, done_qty, served_qty, void_qty, 0, created_by, created_at, updated_at FROM legacy_order_items;

INSERT INTO prep_item_events(id, order_item_id, kind, qty, station, reason, wasted, user_id, created_at)
SELECT id, order_item_id, CASE kind WHEN 'done' THEN 'made' WHEN 'undo_done' THEN 'undo_made' ELSE kind END, qty, station, reason, 0, user_id, created_at FROM legacy_kitchen_item_events;

INSERT INTO invoices(id, code, session_id, status, subtotal, discount, total, note, created_by, created_at, paid_by, paid_at)
SELECT id, code, session_id, status, subtotal, discount, total, note, created_by, created_at, paid_by, paid_at FROM legacy_invoices;

INSERT INTO invoice_orders(invoice_id, order_id)
SELECT i.id, i.session_id FROM legacy_invoices i WHERE EXISTS (SELECT 1 FROM orders o WHERE o.id = i.session_id);

INSERT INTO invoice_items(id, invoice_id, order_item_id, name, variant_name, options_json, qty, unit_price, amount)
SELECT li.id, i.id, li.id, li.name, '', li.options_json, li.qty - li.void_qty, li.unit_price + li.options_price, (li.unit_price + li.options_price) * (li.qty - li.void_qty)
FROM legacy_invoices i JOIN legacy_order_items li ON li.session_id = i.session_id WHERE li.qty - li.void_qty > 0;

INSERT INTO invoice_payments(id, invoice_id, method, amount, tendered, status, created_at, confirmed_at)
SELECT id, invoice_id, method, amount, amount, 'confirmed', created_at, created_at FROM legacy_invoice_payments;

DROP TABLE legacy_kitchen_item_events;
DROP TABLE legacy_order_items;
DROP TABLE legacy_order_rounds;
DROP TABLE legacy_invoice_payments;
DROP TABLE legacy_invoices;
`,
  },
  {
    // Tiệm bánh (bản 0.1): thông tin bánh trên sản phẩm, nguyên liệu + định mức, lệnh / mẻ sản xuất theo
    // tuyến công đoạn, bánh bán sẵn theo lô / hạn, đơn đặt bánh (cọc, duyệt mẫu, đổi mẫu, giao), ảnh mẫu.
    // Số lượng nguyên liệu: số nguyên phần nghìn đơn vị (milli). Xem docs/02-dac-ta.md phần B.
    name: '0006_bakery',
    sql: `
ALTER TABLE menu_items ADD COLUMN lot_tracked INTEGER NOT NULL DEFAULT 0;  -- bánh bán sẵn theo lô / hạn
ALTER TABLE menu_items ADD COLUMN shelf_hours INTEGER NOT NULL DEFAULT 0;  -- hạn dùng từ lúc ra lò (giờ)
ALTER TABLE menu_items ADD COLUMN orderable INTEGER NOT NULL DEFAULT 0;    -- nhận đặt trước
ALTER TABLE menu_items ADD COLUMN lead_hours INTEGER NOT NULL DEFAULT 0;   -- đặt trước tối thiểu (giờ)
ALTER TABLE menu_items ADD COLUMN decor INTEGER NOT NULL DEFAULT 0;        -- có công đoạn trang trí
ALTER TABLE menu_items ADD COLUMN allergens TEXT NOT NULL DEFAULT '';

CREATE TABLE ingredients (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  stock_milli INTEGER NOT NULL DEFAULT 0,
  avg_cost INTEGER NOT NULL DEFAULT 0,        -- đồng / 1 đơn vị, bình quân gia quyền
  min_milli INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Sổ kho nguyên liệu: mọi thay đổi tồn đều qua đây (có dấu: + vào, − ra).
CREATE TABLE ingredient_moves (
  id TEXT PRIMARY KEY,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  kind TEXT NOT NULL CHECK (kind IN ('in','issue','return','waste','count')),
  qty_milli INTEGER NOT NULL,
  unit_cost INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0,
  batch_id TEXT,
  supplier TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  client_key TEXT UNIQUE,
  user_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_ing_moves_ing ON ingredient_moves(ingredient_id, created_at);
CREATE INDEX idx_ing_moves_time ON ingredient_moves(created_at);
CREATE INDEX idx_ing_moves_batch ON ingredient_moves(batch_id);

-- Định mức cho 1 sản phẩm; variant_id = '' là định mức chung của món (size nào không có riêng thì dùng).
CREATE TABLE recipe_lines (
  item_id TEXT NOT NULL REFERENCES menu_items(id) ON DELETE CASCADE,
  variant_id TEXT NOT NULL DEFAULT '',
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id),
  qty_milli INTEGER NOT NULL,
  PRIMARY KEY (item_id, variant_id, ingredient_id)
);

-- Ảnh mẫu bánh: lưu trong CSDL để đi cùng bản sao lưu.
CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE cake_orders (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,                  -- DByyMMddNNNN
  client_key TEXT UNIQUE,
  channel TEXT NOT NULL DEFAULT 'counter' CHECK (channel IN ('counter','phone','online')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','confirmed','producing','ready','delivering','delivered','cancelled')),
  design_status TEXT NOT NULL DEFAULT 'pending' CHECK (design_status IN ('pending','approved')),
  design_approved_by TEXT,
  design_approved_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1,         -- tăng mỗi lần đổi mẫu
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL DEFAULT '',
  pickup_at INTEGER NOT NULL,                 -- giờ nhận bánh, mili-giây UTC
  fulfil TEXT NOT NULL DEFAULT 'pickup' CHECK (fulfil IN ('pickup','delivery')),
  address TEXT NOT NULL DEFAULT '',
  delivery_fee INTEGER NOT NULL DEFAULT 0,
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  discount_reason TEXT NOT NULL DEFAULT '',
  total INTEGER NOT NULL DEFAULT 0,
  deposit_required INTEGER NOT NULL DEFAULT 0,
  allergy_note TEXT NOT NULL DEFAULT '',      -- dị ứng do khách khai báo
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ready_at INTEGER,
  dispatched_at INTEGER,
  delivered_at INTEGER,
  delivered_by TEXT,
  receiver TEXT NOT NULL DEFAULT '',
  cancelled_at INTEGER,
  cancelled_by TEXT,
  cancel_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_cake_orders_pickup ON cake_orders(pickup_at);
CREATE INDEX idx_cake_orders_status ON cake_orders(status, pickup_at);

CREATE TABLE cake_order_items (
  id TEXT PRIMARY KEY,
  cake_order_id TEXT NOT NULL REFERENCES cake_orders(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  name TEXT NOT NULL,
  variant_id TEXT,
  variant_name TEXT NOT NULL DEFAULT '',
  options_json TEXT NOT NULL DEFAULT '[]',
  option_ids_json TEXT NOT NULL DEFAULT '[]',
  unit_price INTEGER NOT NULL,                -- size + tùy chọn, chốt lúc nhận đơn
  qty INTEGER NOT NULL,
  inscription TEXT NOT NULL DEFAULT '',       -- chữ trang trí
  design_note TEXT NOT NULL DEFAULT '',
  image_id TEXT,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_cake_items_order ON cake_order_items(cake_order_id, sort);

-- Tiền của đơn đặt: cọc, thu phần còn lại, hoàn; giữ cọc khi hủy ghi kind = 'forfeit' (không phải dòng tiền).
CREATE TABLE cake_payments (
  id TEXT PRIMARY KEY,
  cake_order_id TEXT NOT NULL REFERENCES cake_orders(id),
  kind TEXT NOT NULL CHECK (kind IN ('deposit','balance','refund','forfeit')),
  method TEXT NOT NULL CHECK (method IN ('cash','transfer','qr','card','none')),
  amount INTEGER NOT NULL,
  ref TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  client_key TEXT UNIQUE,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_cake_payments_order ON cake_payments(cake_order_id);
CREATE INDEX idx_cake_payments_time ON cake_payments(created_at);

CREATE TABLE cake_events (
  id TEXT PRIMARY KEY,
  cake_order_id TEXT NOT NULL REFERENCES cake_orders(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  detail_json TEXT NOT NULL DEFAULT '{}',
  user_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_cake_events_order ON cake_events(cake_order_id, created_at);

-- Lệnh / mẻ sản xuất: 1 sản phẩm × số lượng, đi qua tuyến công đoạn (route). Lõi dùng lại cho Workshop.
CREATE TABLE production_batches (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,                  -- MEyyMMddNNNN
  client_key TEXT UNIQUE,
  source TEXT NOT NULL CHECK (source IN ('order','stock')),
  cake_order_id TEXT REFERENCES cake_orders(id),
  cake_item_id TEXT,
  item_id TEXT NOT NULL,
  variant_id TEXT,
  name TEXT NOT NULL,
  variant_name TEXT NOT NULL DEFAULT '',
  options_json TEXT NOT NULL DEFAULT '[]',
  qty INTEGER NOT NULL,
  good_qty INTEGER NOT NULL DEFAULT 0,
  route TEXT NOT NULL,                        -- công đoạn cách nhau dấu phẩy
  stage TEXT NOT NULL DEFAULT 'planned',
  plan_day TEXT NOT NULL,
  due_at INTEGER,
  material_cost INTEGER NOT NULL DEFAULT 0,   -- cộng dồn mọi lần xuất nguyên liệu (kể cả làm lại)
  reworks INTEGER NOT NULL DEFAULT 0,
  lot_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  started_at INTEGER,
  done_at INTEGER,
  cancelled_at INTEGER,
  cancelled_by TEXT,
  cancel_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_batches_day ON production_batches(plan_day, stage);
CREATE INDEX idx_batches_order ON production_batches(cake_order_id);
CREATE INDEX idx_batches_stage ON production_batches(stage);

CREATE TABLE production_events (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES production_batches(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                         -- stage / issue / check_pass / check_fail / cancel
  from_stage TEXT NOT NULL DEFAULT '',
  to_stage TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  client_key TEXT UNIQUE,
  user_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_prod_events_batch ON production_events(batch_id, created_at);

-- Bánh bán sẵn theo lô / hạn.
CREATE TABLE stock_lots (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,                  -- LOyyMMddNNNN
  client_key TEXT UNIQUE,
  item_id TEXT NOT NULL,
  variant_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  variant_name TEXT NOT NULL DEFAULT '',
  qty_in INTEGER NOT NULL,
  qty_left INTEGER NOT NULL,
  unit_cost INTEGER NOT NULL DEFAULT 0,
  made_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  batch_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_lots_item ON stock_lots(item_id, variant_id, expires_at);

-- Sổ lô: in (làm ra / nhập), sale (bán), return (hủy món đã bán trả lại lô), waste (hủy / hao hụt).
CREATE TABLE lot_moves (
  id TEXT PRIMARY KEY,
  lot_id TEXT NOT NULL REFERENCES stock_lots(id),
  kind TEXT NOT NULL CHECK (kind IN ('in','sale','return','waste')),
  qty INTEGER NOT NULL,                       -- có dấu
  order_item_id TEXT,
  reason TEXT NOT NULL DEFAULT '',
  client_key TEXT UNIQUE,
  user_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_lot_moves_lot ON lot_moves(lot_id, created_at);
CREATE INDEX idx_lot_moves_item ON lot_moves(order_item_id);
CREATE INDEX idx_lot_moves_time ON lot_moves(created_at);
`,
  },
];
