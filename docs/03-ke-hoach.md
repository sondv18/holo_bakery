# 03 · Kế hoạch xây dựng — HOLO Bakery

Nguyên tắc:
- **Dựng từ khuôn HOLO**: sao chép phần bán tại quầy của khuôn (đăng nhập, phân quyền, i18n, sáng / tối & màu,
  tour hướng dẫn, launcher Windows, bộ cài, Docker, CI, POS, quầy chuẩn bị, ra đồ & gọi số, thanh toán, ca) rồi
  thêm phần riêng của tiệm bánh: đơn đặt bánh, sản xuất theo lệnh, nguyên liệu & định mức, lô bánh.
- **Phần sản xuất viết gọn để dùng lại** cho HOLO Workshop, HOLO Catering (xem 02 mục A3).
- **Mỗi giai đoạn kết thúc bằng một bản dùng được.** Quy tắc nghiệp vụ theo mã trong `02-dac-ta.md`; test đặt tên
  theo mã (ví dụ `BR-B11: thiếu nguyên liệu thì chặn…`).
- Giấy phép & miễn trừ bắt buộc theo khuôn: `MIEN-TRU-TRACH-NHIEM.md`, `DIEU-KHOAN-BO-SUNG.md`, `SECURITY.md`,
  ô đồng ý ở màn Thiết lập lần đầu.

## Tên

| | Giá trị |
|---|---|
| Tên hiển thị | HOLO Bakery |
| Tên kỹ thuật (exe, thư mục dữ liệu, registry, mutex) | `BakeryHoloAI` |
| Repo | GitHub `sondv18/holo_bakery` (thư mục máy `D:/ai_code/holo_bakery`) |
| Thư mục dữ liệu Windows | `%LOCALAPPDATA%\BakeryHoloAI\data` (CSDL `bk.db`, sao lưu `bk-*.db`) |
| Tiền tố biến môi trường | `BK_` (`BK_DATA_DIR`, `BK_WEB_DIR`, `BK_PORT`, `BK_MODE`, `BK_ALLOW_LAN`, `BK_PUBLIC_HOSTS`, `BK_SECRET`, `BK_SETUP_TOKEN`) |
| Cookie phiên | `bksid` |
| Khóa localStorage | `bk.` (`bk.lang`, `bk.mode`, `bk.accent`, `bk.menu`, `bk.nav`, tour `bakery`) |
| Gói | `@bakery/shared`, `@bakery/web`, `@bakery/server` |
| Cổng mặc định | 48310 |
| Ảnh Docker | `ghcr.io/sondv18/holo_bakery` |

> Đã phát hành thì **không đổi tên kỹ thuật** (thư mục dữ liệu, exe, registry) — máy đã cài sẽ mất dữ liệu.

## Giai đoạn 0 — Dựng khung ✅
- Sao chép khuôn → đổi tên theo bảng trên; đổi chữ ngành (quán → tiệm, thực đơn → danh mục, pha chế → chuẩn bị,
  tem cốc → tem dán hộp / túi); favicon, icon đăng nhập, `launcher/assets/app.ico` hình bánh kem.
- Vai trò: Chủ tiệm, Quản lý, Thu ngân, Bán hàng, Thợ bánh, Giao hàng.

## Giai đoạn 1 — MVP tiệm bánh → bản 0.1 ✅

| STT | Màn hình | Ghi chú |
|---|---|---|
| 1 | Tổng quan | đơn quầy, bánh đặt giao hôm nay / trễ, lệnh đang làm, chờ duyệt mẫu, giờ nhận sắp tới, lô sắp hết hạn, nguyên liệu sắp hết |
| 2 | Bán hàng (POS) | bánh bán sẵn trừ theo lô, hiện số còn |
| 3 | Đơn đặt bánh | danh sách lọc theo ngày nhận, trạng thái, tìm mã / tên / điện thoại; nhãn trễ |
| 4 | Tạo / sửa đơn đặt | khách, giờ nhận, cách nhận, dị ứng; bánh: size, vị, chữ, mẫu, ảnh; giảm giá, cọc |
| 5 | Chi tiết đơn đặt | duyệt mẫu, thu cọc, giao, hủy (giữ cọc / hoàn), làm lại, in phiếu, lịch sử |
| 6 | Sản xuất | bảng theo công đoạn, kế hoạch ngày (nguyên liệu cần, thiếu), mẻ bán sẵn, kiểm tra đạt / không đạt |
| 7 | Nguyên liệu | tồn, nhập kho, hao hụt, kiểm kê, sổ xuất nhập, định mức theo sản phẩm × size |
| 8 | Bánh bán sẵn | lô còn hạn / quá hạn, hủy bánh, nhập lô tay, tồn cuối ngày |
| 9 | Báo cáo | tab Tiệm bánh (sản lượng, giá vốn, lãi, hao hụt, đơn trễ, tiền đặt bánh) + Bán tại quầy; xuất Excel |
| 10 | Ca & đối soát | có dòng tiền đơn đặt bánh |
| 11 | Cài đặt | % cọc, bắt buộc cọc, bắt buộc duyệt mẫu |
| 12 | Tour hướng dẫn | các bước cho nguyên liệu, đơn đặt bánh, sản xuất, lô bánh |

Kiểm soát chung (phân quyền, nhật ký ai / lúc nào / vì sao, chống bấm trùng, lọc, Excel, sao lưu, đối soát ca) —
xem 02 mục C.

**Xong khi:** một ngày của tiệm chạy trọn: nhận đơn bánh kem → duyệt mẫu → thu cọc → nướng → trang trí → kiểm tra
→ đóng gói → giao thu nốt; mẻ bánh bán sẵn → lô → bán tại quầy → hủy bánh quá hạn → tồn cuối ngày; đóng ca khớp
tiền. Test đặt tên theo mã BR‑B01..BR‑B24.

## Giai đoạn 2 → bản 0.2
1. Đặt bánh online: đường dẫn cho khách chọn bánh, gửi ảnh mẫu, xem trạng thái đơn.
2. Nhắc khách trước giờ nhận (SMS / Zalo qua dịch vụ ngoài, khách tự cấu hình).
3. Nhà cung cấp, phiếu nhập, công nợ nhà cung cấp; quy đổi đơn vị nhập / dùng (bao 25 kg ↔ gam).
4. Bán thành phẩm (kem nền, cốt bánh làm sẵn) theo mẻ, xuất theo định mức nhiều tầng.
5. Khách hàng & tích điểm, khuyến mãi; in phiếu sản xuất / tem lô.

## Giai đoạn 3 → bản 1.0
- Nhiều chi nhánh, bếp trung tâm chuyển bánh cho cửa hàng (bản VPS).
- Màn công đoạn trên máy tính bảng cho thợ bánh; giao hàng qua đối tác.
- Kiểm thử tại tiệm thật ít nhất một tuần; phát hành `v1.0.0`: Setup.exe, portable.zip, Docker, `install.sh`.
