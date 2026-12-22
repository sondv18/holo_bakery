# 02 · Đặc tả nghiệp vụ và kỹ thuật — HOLO Bakery

Tiền lưu **số nguyên đồng**. Thời gian lưu **mili-giây UTC**, hiển thị theo giờ máy (ô giờ nhận bánh nhập theo
giờ máy rồi đổi sang UTC). **Ngày làm việc** theo múi giờ của tiệm (Cài đặt → Múi giờ; trống = giờ máy) — dùng cho
mã trong ngày, ngày kế hoạch sản xuất, tồn cuối ngày. Số lượng nguyên liệu lưu **phần nghìn đơn vị** (số nguyên:
1,5 kg = 1500).

Nguyên tắc chung: giá và tùy chọn khi vào đơn được **chốt**; máy chủ luôn tự tính lại tiền; mọi thao tác ghi dữ
liệu có `client_key` để bấm hai lần / mất mạng gửi lại **không tạo trùng**; sửa, hủy, giảm giá, hoàn tiền, đổi
mẫu, làm lại, xuất âm kho, hủy bánh **bắt buộc lý do** và ghi nhật ký (ai, lúc nào, vì sao). Máy chủ luôn kiểm quyền.

Tài liệu chia: **A. Tiệm bánh** (đơn đặt, sản xuất theo lệnh, nguyên liệu, lô bánh) · **B. Bán tại quầy** (lấy từ
khuôn bán tại quầy, đã đổi chữ cho tiệm bánh) · **C. Kiểm soát chung** · **D. Kỹ thuật**.

---

# A. Tiệm bánh

## A1. Danh mục bánh
Mỗi sản phẩm (`menu_items`) ngoài giá, size (`product_variants`), nhóm tùy chọn dùng chung (vị kem, cốt bánh, phụ
kiện, độ ngọt) có thêm khối **Tiệm bánh**:

| Cột | Nghĩa |
|---|---|
| `lot_tracked`, `shelf_hours` | Bán sẵn theo lô; hạn dùng = lúc ra lò + `shelf_hours` giờ |
| `orderable`, `lead_hours` | Nhận đặt trước; giờ nhận phải cách lúc đặt ít nhất `lead_hours` giờ |
| `decor` | Có công đoạn trang trí (kem, chữ, hoa) |
| `allergens` | Thành phần dễ gây dị ứng **do tiệm tự khai** (in trên phiếu, hiện khi nhận đơn) |

Danh mục trả thêm `stockLeft` = tổng còn lại của các lô **chưa hết hạn** (null nếu không theo lô).

## A2. Đơn đặt bánh (`cake_orders`, `cake_order_items`, `cake_payments`, `cake_events`)
- Mã `DByyMMddNNNN`; kênh (`counter` tại quầy / `phone` / `online`); khách; **giờ nhận** (`pickup_at`); cách nhận
  (`pickup` khách đến lấy / `delivery` giao tận nơi + địa chỉ + phí giao); **dị ứng khách khai báo**; ghi chú; giảm
  giá + lý do; **cọc cần thu** (trống = `depositPercent` của Cài đặt, mặc định 30 %, làm tròn lên nghìn); phiên bản
  mẫu (`version`).
- Mỗi dòng bánh: sản phẩm + size + tùy chọn (giá chốt ở máy chủ), số lượng, **chữ trang trí**, **mô tả mẫu**,
  **ảnh mẫu** (PNG / JPEG / WebP ≤ 3 MB, lưu trong CSDL, xem cần đăng nhập).
- Trạng thái: `new` chờ duyệt / cọc → `confirmed` chờ sản xuất → `producing` đang làm → `ready` chờ giao →
  `delivering` đang giao → `delivered` đã giao; `cancelled` đã hủy. Trạng thái mẫu: `pending` / `approved`.
- **Trễ**: chưa giao mà đã qua giờ hẹn và bánh chưa sẵn sàng, hoặc bánh xong sau giờ hẹn (BR‑B16).
- Tiền: `paid` = đã thu − đã hoàn; `forfeited` = cọc giữ lại khi hủy; `due` = tổng − đã thu.
- Thu tiền (`deposit` / `balance` / `refund` / `forfeit`) bằng tiền mặt, chuyển khoản, QR, thẻ — **cộng vào ca đang
  mở** (đối soát cuối ca có dòng *Đơn đặt bánh: thu · hoàn*).
- In **phiếu đặt bánh** khổ máy in nhiệt (`/print/cake/:id`).

## A3. Sản xuất theo lệnh — khuôn dùng lại cho xưởng / suất ăn
Một **lệnh sản xuất** (`production_batches`) = một sản phẩm × số lượng × **tuyến công đoạn** (`route`):

```
planned (kế hoạch) → baking (nướng) → [decorating (trang trí)] → checking (kiểm tra) → packing (đóng gói) → done
```

- Tuyến lấy từ sản phẩm: có `decor` thì có trang trí. Nguồn lệnh: `order` (theo đơn đặt, tự sinh khi đơn đủ điều
  kiện) hoặc `stock` (mẻ bán sẵn, lập tay). Lệnh có `plan_day` (ngày làm) và `due_at` (hạn = giờ nhận bánh).
- **planned → baking** xuất nguyên liệu theo định mức × số lượng (giá vốn bình quân hiện tại), cộng vào
  `material_cost`. Thiếu nguyên liệu → chặn (409 `SHORTAGE` kèm danh sách thiếu); người có `stock.override` vẫn
  làm được nếu ghi lý do, tồn có thể âm (BR‑B11).
- **checking**: *Đạt* → đóng gói; *Không đạt* → làm lại từ nướng (xuất nguyên liệu lần nữa, cộng dồn chi phí) hoặc
  từ trang trí (không xuất thêm). Lệnh theo đơn phải đạt đủ số lượng; mẻ bán sẵn đạt một phần được, phần còn lại
  là hao hụt (BR‑B06, BR‑B07).
- **done**: mẻ bán sẵn sinh **lô** (`stock_lots`) với số đạt, hạn = lúc xong + `shelf_hours`, giá vốn lô =
  `material_cost / số đạt`; lệnh theo đơn làm đơn chuyển *Chờ giao* khi mọi dòng xong (BR‑B05, BR‑B07).
- Hủy lệnh cần lý do; nguyên liệu đã xuất không trả lại kho (là hao hụt). Lệnh theo đơn chỉ hủy / sửa từ đơn.
- Mỗi bước ghi `production_events` (create / stage / issue / check_pass / check_fail / cancel) kèm người, giờ, số
  lượng, tiền, lý do.

**Dùng lại làm khuôn (HOLO Workshop, HOLO Catering):** phần sản xuất gói gọn trong
`apps/server/src/app/bakery/production.ts` (tuyến, chuyển công đoạn, kiểm tra, làm lại) + `stock.ts` (nguyên liệu,
định mức, xuất kho) + `lots.ts` (thành phẩm theo lô, FEFO) và màn `apps/web/src/pages/Production.tsx`. Đổi
`STAGES` / `routeOf()` trong `packages/shared/src/bakery.ts` để có tuyến khác (xưởng: cắt → may → kiểm → đóng gói;
suất ăn: sơ chế → nấu → chia suất → giao). Kiểm thử mẫu ở `tests/bakery.test.ts` (nhóm *Sản xuất theo đơn*).

## A4. Kế hoạch ngày
`GET /production/plan?day=` cộng các lệnh **chưa nướng** của ngày: sản phẩm cần làm (theo đơn / bán sẵn) và nguyên
liệu cần = Σ định mức × số lượng, so với tồn → số thiếu; liệt kê sản phẩm chưa có định mức (BR‑B02).

## A5. Nguyên liệu và định mức (`ingredients`, `ingredient_moves`, `recipe_lines`)
- Nguyên liệu: mã, tên (không trùng), đơn vị, tồn (`stock_milli`), giá vốn bình quân (`avg_cost` đồng / đơn vị),
  mức tối thiểu (cảnh báo *Sắp hết*).
- Sổ xuất nhập: `in` nhập kho (bình quân gia quyền, BR‑B12), `issue` xuất sản xuất, `return`, `waste` hao hụt,
  `count` kiểm kê (đặt lại theo số đếm). Hao hụt / kiểm kê bắt buộc lý do (BR‑B13).
- Định mức cho **1 sản phẩm**: chung theo sản phẩm và riêng từng size; size không có định mức riêng dùng định mức
  chung (BR‑B10). Sửa định mức cần `menu.manage`, ghi nhật ký trước / sau.

## A6. Bánh bán sẵn theo lô (`stock_lots`, `lot_moves`)
- Lô: mã `LOyyMMddNNNN`, sản phẩm, size, số làm ra / còn lại, giá vốn / cái, lúc ra lò, hạn dùng, mẻ nguồn.
- **Bán tại quầy** sản phẩm theo lô: khi đơn được gửi (với đơn trả trước là sau khi thu tiền), máy chủ trừ lô **hạn
  gần nhất trước** (FEFO), không bán quá số còn, **không bán lô quá hạn**; hủy món / hủy đơn trả lại đúng lô; đơn
  nháp / chờ thu tiền chưa trừ (BR‑B20, BR‑B21).
- Hủy bánh hỏng / quá hạn cần quyền `lot.waste` và lý do; giá trị hao hụt = số hủy × giá vốn lô (BR‑B22).
- Thêm lô thủ công (tồn trước khi dùng phần mềm, chuyển từ cơ sở khác) cần ghi chú; hạn phải sau lúc làm.
- **Tồn cuối ngày** theo sản phẩm: đầu ngày + làm ra − bán + trả lại − hủy = cuối ngày, kèm số *còn mà hết hạn trước cuối ngày* (để xử lý khi đóng tiệm)
  và giá trị hủy (BR‑B23).

## A7. Báo cáo tiệm bánh
`GET /bakery/report?from=&to=` (+ `/export` Excel): sản lượng theo sản phẩm (số mẻ, số cái, số lần làm lại, giá vốn
nguyên liệu); đơn đặt đã giao (doanh thu, giá vốn, **lãi gộp**), đơn hủy và cọc giữ lại, đơn trễ; bánh bán sẵn tại
quầy (doanh thu, giá vốn theo lô, lãi gộp); hao hụt (bánh theo lô, nguyên liệu); tiền đặt bánh (cọc, thu khi giao,
hoàn) (BR‑B24). **Tổng quan hôm nay** (`/bakery/today`): đơn nhận hôm nay / trễ, chờ duyệt mẫu, lệnh đang làm, lô
sắp hết hạn, nguyên liệu dưới mức tối thiểu, các giờ nhận sắp tới.

## A8. Quy tắc tiệm bánh (mã BR‑B)
| Mã | Tình huống | Xử lý |
|---|---|---|
| BR-B01 | Nhận đơn đặt | Chỉ sản phẩm *nhận đặt trước*; vị bắt buộc phải chọn; giá chốt ở máy chủ theo size + tùy chọn; cọc mặc định theo % làm tròn nghìn |
| BR-B02 | Kế hoạch ngày | Gom sản phẩm và nguyên liệu cần của các lệnh chưa nướng, báo thiếu, báo sản phẩm chưa có định mức |
| BR-B03 | Mẻ bán sẵn | Chỉ cho sản phẩm theo lô; hủy mẻ cần lý do; lệnh theo đơn không hủy ở màn Sản xuất |
| BR-B04 | Khi nào bắt đầu làm | Chỉ lập lệnh khi khách đã duyệt mẫu và đủ cọc (tắt được trong Cài đặt); hạn lệnh = giờ nhận, ngày làm = ngày nhận |
| BR-B05 | Tuyến công đoạn | Đi đúng thứ tự; xong hết các dòng → đơn *Chờ giao* |
| BR-B06 | Kiểm tra không đạt | Làm lại từ nướng (xuất nguyên liệu lần nữa, cộng chi phí) hoặc từ trang trí; đơn đặt phải đạt đủ |
| BR-B07 | Mẻ bán sẵn xong | Sinh lô với số đạt, hạn = ra lò + giờ bảo quản, giá vốn lô = chi phí / số đạt |
| BR-B08 | Phân quyền sản xuất | Bán hàng / thu ngân xem lệnh; thợ bánh, quản lý, chủ tiệm mới chuyển công đoạn, lập mẻ |
| BR-B09 | Bấm hai lần / mất mạng | Cùng `client_key` không tạo đơn, khoản thu, bước công đoạn trùng |
| BR-B10 | Định mức theo size | Size có định mức riêng thì dùng riêng, không có thì dùng định mức chung |
| BR-B11 | Xuất nguyên liệu | Bắt đầu nướng xuất theo định mức × số lượng, giá bình quân; thiếu thì chặn, xuất âm cần quyền + lý do |
| BR-B12 | Nhập kho | Giá vốn bình quân gia quyền |
| BR-B13 | Hao hụt / kiểm kê | Bắt buộc lý do; kiểm kê đặt lại tồn theo số đếm |
| BR-B14 | Giờ nhận quá sát | Phải sau thời gian đặt trước tối thiểu của từng bánh |
| BR-B15 | Đổi mẫu / làm lại | Đổi chữ, mẫu, size, vị → khách duyệt lại, tăng phiên bản mẫu; đã tới trang trí thì không đổi mẫu, đã nướng thì không đổi size; *Làm lại* tạo lệnh mới, chi phí cũ vẫn tính vào đơn; sửa đơn bắt buộc lý do |
| BR-B16 | Đơn trễ | Đến giờ hẹn mà bánh chưa sẵn sàng / xong sau giờ hẹn → đánh dấu trễ, vào báo cáo đơn trễ |
| BR-B17 | Thu quá | Không thu quá giá trị đơn |
| BR-B18 | Giao bánh | Phải thu đủ mới giao; người giao hàng thu hộ khi giao được nhưng không thu cọc |
| BR-B19 | Hủy đơn đặt | Giữ cọc theo chính sách hoặc hoàn tiền (cần quyền hoàn tiền, tiền hoàn trừ vào ca); lệnh dở bị hủy, nguyên liệu đã xuất là hao hụt |
| BR-B20 | Bán bánh theo lô | Trừ lô hạn gần trước, không bán quá số còn, không bán lô quá hạn |
| BR-B21 | Hủy món / hủy đơn quầy | Trả lại đúng lô đã trừ; đơn chưa gửi thì chưa trừ |
| BR-B22 | Hủy bánh hỏng / quá hạn | Cần quyền `lot.waste` và lý do; tính giá trị hao hụt |
| BR-B23 | Tồn cuối ngày | Đầu ngày + làm ra − bán − hủy = cuối ngày; báo số còn mà hết hạn trong ngày |
| BR-B24 | Báo cáo | Sản lượng, giá vốn, lãi đơn đặt và bán tại quầy, hao hụt, tiền đặt bánh; xuất Excel |

Mỗi mã có kiểm thử mang tên mã trong `tests/bakery.test.ts`.

---

# B. Bán tại quầy

## B1. Hình thức phục vụ
| `service_mode` | Nghĩa | Gắn bàn? | Thanh toán mặc định |
|---|---|---|---|
| `tai_ban` | Khách ngồi tại tiệm | Bắt buộc | Sau (có thể trả trước) |
| `tai_quay` | Gọi & trả tại quầy | Tùy chọn | Trước |
| `tu_nhan` | Tự nhận theo số | Không | Trước |
| `mang_ve` | Mua mang về | Không | Trước |

Chủ tiệm bật / tắt từng loại trong Cài đặt; hình thức chỉ quyết định luồng mặc định, không khóa cứng.

## B2. Danh mục: nhóm, sản phẩm, size, tùy chọn
- Sản phẩm có `station` (trạm chuẩn bị: `quay_nuoc`, `quay_banh`, `bep`, `quay_giao`), `no_prep` (không cần chuẩn bị
  tại quầy: bánh bày sẵn, nước đóng chai), còn / hết.
- Size 1..n, giá riêng; nhiều size thì bắt buộc chọn. Nhóm tùy chọn dùng chung `single` / `multi`, bắt buộc, tối
  thiểu / tối đa, phụ thu. Giá một món = giá size + phụ thu tùy chọn, chốt vào đơn.

## B3. Đơn (`orders`, `order_rounds`, `order_items`)
- Đơn là đơn vị trung tâm (có / không gắn bàn), mã `DHyyMMddNNNN`, số nhận đồ trong ngày, trạng thái thanh toán tách
  khỏi tiến độ chuẩn bị. Mỗi lần gửi là một **đợt** có `client_key` (BR‑14).
- Mỗi dòng theo dõi số lượng theo trạng thái: `qty` đặt, `made_qty` làm xong, `served_qty` đã giao, `void_qty` đã
  hủy. Món `no_prep` coi như làm xong ngay. Hai món khác size / tùy chọn là hai dòng (BR‑01).
- Màn **Quầy chuẩn bị** xem theo đơn / bàn / món, lọc theo trạm; màn **Ra đồ & gọi số** và màn gọi số trên TV; in
  tem dán hộp / túi (in lại không tạo yêu cầu làm mới, BR‑12).

## B4. Thanh toán và ca
Hóa đơn gắn đơn (gộp nhiều đơn cùng bàn được); tiền mặt / chuyển khoản / VietQR / thẻ, trả từng phần, kết hợp; QR chỉ
thành *đã trả* khi xác nhận tiền về (BR‑16); hoàn tiền cần quyền (BR‑11). Ca: mở ca với tiền đầu ca, thu trong ca
(gồm tiền đơn đặt bánh), đóng ca đếm tiền → chênh lệch; còn đơn chưa giao thì cảnh báo (BR‑17).

## B5. Quy tắc bán tại quầy (mã BR)
| Mã | Tình huống | Xử lý |
|---|---|---|
| BR-01 | Hai món giống nhau khác tùy chọn | Tách thành hai dòng |
| BR-02 | Đổi size sau khi gọi | Tính lại giá; món đã làm thì chặn |
| BR-03 | Gọi thêm sau khi đã thanh toán | Tạo đơn bổ sung cùng phiên bàn |
| BR-04 | Thanh toán nhưng vẫn ngồi | Bàn vẫn *Có khách*; giải phóng khi nhân viên xác nhận |
| BR-05 | Đổi món | Hủy món cũ (hao hụt nếu đã làm), thêm món mới, chênh lệch tính vào đơn |
| BR-07 | Hết một lựa chọn | Khóa riêng lựa chọn đó, món khác vẫn bán |
| BR-08 | Hết món | Đánh dấu hết thì không gọi được |
| BR-10 | Nhận từng phần | `served_qty` tăng dần, không vượt số đã làm |
| BR-11 | Hủy đơn đã thanh toán | Hoàn tiền cần quyền và lý do |
| BR-12 | In lại tem | Không phát sinh yêu cầu làm mới |
| BR-13 | Hai người cùng mở bàn / thu một đơn | Lần hai bị chặn 409 |
| BR-14 | Mất mạng gửi lại | Cùng `client_key` không tạo trùng đơn / đợt / hóa đơn |
| BR-15 | Mang về chuyển sang ngồi | Gắn đơn vào phiên bàn |
| BR-16 | Quét QR, tiền chưa về | Chưa *đã trả*, chưa gửi chuẩn bị tới khi xác nhận |
| BR-17 | Đóng ca còn đơn chưa giao | Cảnh báo, xác nhận thì bàn giao; đối soát tiền mặt |
| BR-18 | Đổi giá bán | Không ảnh hưởng món đã chốt giá |
| BR-19 | Hai khách trả riêng một bàn | Nhiều đơn trong một phiên, hóa đơn riêng; tách món sang đơn mới |
| BR-20 | Trả trước rồi bỏ về | Hủy theo trạng thái thực, hoàn tiền / hao hụt |

Kiểm thử ở `tests/counter.test.ts`, `tests/menu.test.ts`.

---

# C. Kiểm soát chung

| Yêu cầu | Cách làm |
|---|---|
| Phân quyền theo vai trò | Chủ tiệm (toàn quyền), Quản lý (trừ cài đặt tiệm, tài khoản), Thu ngân, Bán hàng, Thợ bánh, Giao hàng — bảng quyền ở `packages/shared/src/roles.ts`; máy chủ kiểm mọi lệnh |
| Ai / lúc nào / vì sao | Sửa, hủy, giảm giá, hoàn tiền, đổi mẫu, làm lại, xuất âm kho, hủy bánh, sửa định mức ghi `audit_log`; màn *Nhật ký thao tác* lọc theo loại, xuất Excel; đơn đặt và lệnh có lịch sử riêng |
| Chống bấm trùng | `client_key` trên mọi thao tác ghi |
| Tìm kiếm, lọc | Đơn đặt theo ngày nhận / trạng thái / mã, tên, điện thoại; lệnh theo ngày, công đoạn; sổ xuất nhập theo nguyên liệu |
| Xuất Excel | Báo cáo tiệm bánh, báo cáo bán tại quầy, nhật ký thao tác |
| Sao lưu | Tự sao lưu hằng ngày + sao lưu thủ công, giữ N bản (`bk-<thời điểm>-<lý do>.db`) |
| Đối soát cuối ca | Tiền mặt dự kiến gồm cả cọc / thu khi giao / hoàn của đơn đặt |

# D. Kỹ thuật
Realtime qua SSE (`orders`, `prep`, `menu`, `shift`, `tables`, `pickup`). Ghi dữ liệu trong transaction (lồng nhau
bằng savepoint). Fastify 5 + `node:sqlite`; React 19 + Vite + Tailwind 4; `@bakery/shared`. Migration chỉ thêm mới —
phần tiệm bánh ở `0006_bakery`. Bảng tiệm bánh: `ingredients`, `ingredient_moves`, `recipe_lines`, `attachments`,
`cake_orders`, `cake_order_items`, `cake_payments`, `cake_events`, `production_batches`, `production_events`,
`stock_lots`, `lot_moves` (+ các bảng bán tại quầy: `areas`, `dining_tables`, `menu_*`, `product_variants`,
`option_groups`, `options`, `dining_sessions`, `orders`, `order_rounds`, `order_items`, `invoices`, `shifts`…).
