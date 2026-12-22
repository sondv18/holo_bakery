# 01 · Mô tả sản phẩm — HOLO Bakery

**HOLO Bakery** — phần mềm quản lý **tiệm bánh**: bán tại quầy bánh bày sẵn và đồ uống, nhận **đơn đặt bánh**
(bánh kem sinh nhật, bánh theo mẫu), **sản xuất theo lệnh** qua các công đoạn nướng → trang trí → kiểm tra →
đóng gói → giao, quản lý **nguyên liệu và định mức**, theo dõi **bánh bán sẵn theo lô và hạn dùng**, đối soát
ca và báo cáo sản lượng, giá vốn, lãi.

Hướng đến tiệm bánh nhỏ và vừa: tiệm bánh kem nhận đặt, tiệm bánh mì / bánh ngọt có quầy, tiệm vừa bán vừa
cho khách ngồi uống nước. Thuộc bộ HOLO: chạy **offline trên một máy Windows** hoặc **trên VPS** (nhiều máy,
điện thoại, TV qua mạng), giao diện Việt / Anh, sáng / tối, mã nguồn mở GPL-3.0-or-later.

## Khác tiệm bán thuần (quán nước, cửa hàng)
| Nghiệp vụ | Cửa hàng bán thuần | Tiệm bánh |
|---|---|---|
| Hàng bán | Có sẵn hoặc làm ngay | **Làm trước theo mẻ** (bán sẵn) hoặc **làm theo đơn** (bánh kem đặt) |
| Đơn đặt trước | Ít | **Lõi**: giờ nhận, chữ trên bánh, ảnh mẫu, duyệt mẫu, cọc, giao tận nơi |
| Sản xuất | Không có | **Lệnh sản xuất** qua công đoạn, kiểm tra đạt / không đạt, làm lại |
| Nguyên liệu | Ít theo dõi | **Định mức theo size**, xuất kho khi bắt đầu nướng, giá vốn bình quân |
| Hạn dùng | Ít | **Lô bánh** có hạn theo giờ; bán lô hạn gần trước; hủy bánh quá hạn |

## Năm lõi nghiệp vụ
1. **Bán tại quầy** — lấy từ khuôn bán tại quầy: POS, hình thức phục vụ (tại bàn / tại quầy / tự nhận / mang về),
   size và tùy chọn, quầy chuẩn bị, gọi số, tem dán hộp, thanh toán (tiền mặt, chuyển khoản, VietQR, thẻ), ca.
   Bánh bán sẵn trừ theo lô, hạn gần trước.
2. **Đơn đặt bánh** — nhận đơn (khách, giờ nhận, cách nhận, dị ứng khách khai báo), từng bánh có size, vị, chữ,
   mô tả mẫu, ảnh mẫu; khách duyệt mẫu; thu cọc; giao bánh thu nốt; hủy giữ cọc hoặc hoàn; in phiếu đặt bánh.
3. **Sản xuất theo lệnh** — đơn đủ điều kiện tự sinh lệnh; mẻ bán sẵn lập tay; mỗi lệnh đi theo tuyến công
   đoạn, kiểm tra không đạt thì làm lại; kế hoạch ngày cộng nguyên liệu cần và báo thiếu. Phần này viết gọn để
   **làm khuôn cho HOLO Workshop, HOLO Catering**.
4. **Nguyên liệu & định mức** — nhập kho (giá vốn bình quân), xuất theo định mức khi bắt đầu nướng, hao hụt,
   kiểm kê, sổ xuất nhập; định mức chung và riêng từng size.
5. **Bánh bán sẵn theo lô** — mẻ xong sinh lô có hạn dùng; bán lô hạn gần trước; hủy bánh hỏng / quá hạn có lý
   do; tồn cuối ngày.

## Quy trình đơn đặt bánh
```
Nhận đơn ─► Khách duyệt mẫu ─► Thu cọc ─► (tự sinh lệnh) Nướng ─► Trang trí ─► Kiểm tra ─► Đóng gói ─► Chờ giao ─► Giao / khách lấy (thu nốt)
                                                              ▲                │ không đạt
                                                              └────────────────┘ làm lại
```
Đổi chữ / mẫu trước khi trang trí thì khách duyệt lại; đã nướng thì không đổi size được nữa; bánh lỗi sau khi
xong thì *Làm lại* (lệnh mới, chi phí cũ vẫn tính vào đơn).

## Quy trình bánh bán sẵn
```
Lập mẻ ─► Nướng (xuất nguyên liệu) ─► Kiểm tra (đạt N cái) ─► Đóng gói ─► Lô N cái, hạn = ra lò + giờ bảo quản ─► Bán tại quầy (hạn gần trước) / Hủy khi hỏng, quá hạn
```

## Phạm vi theo giai đoạn
- **Bản 0.1 (Giai đoạn 1):** năm lõi trên + kiểm soát chung (phân quyền theo vai trò; ai / lúc nào / vì sao khi
  sửa, hủy, giảm giá; chống bấm trùng; tìm kiếm lọc; xuất Excel; sao lưu; đối soát cuối ca) + báo cáo tiệm bánh.
- **Giai đoạn 2:** đặt bánh online qua đường dẫn cho khách, nhắc khách trước giờ nhận, nhà cung cấp và phiếu nhập,
  quy đổi đơn vị nhập / dùng, sơ chế theo mẻ (kem nền, cốt bánh), khách hàng & tích điểm, khuyến mãi.
- **Giai đoạn 3:** nhiều chi nhánh / bếp trung tâm chuyển bánh cho cửa hàng, giao hàng qua đối tác, màn bếp theo
  công đoạn trên máy tính bảng, phát hành 1.0.

Chi tiết đặc tả ở [02-dac-ta.md](02-dac-ta.md); kế hoạch & màn hình ở [03-ke-hoach.md](03-ke-hoach.md).
