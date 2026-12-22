# HOLO Bakery — ghi chú cho Claude

- Phần mềm quản lý tiệm bánh. **Bản 0.1 = MVP Giai đoạn 1** (`docs/release-notes/v0.1.0.md`); đặc tả ở `docs/`
  (`02-dac-ta.md`: mã BR-xx bán tại quầy, BR-Bxx tiệm bánh).
- Năm lõi: **bán tại quầy** (khuôn, `apps/server/src/app/{orders,prep,menu,shifts}.ts`) — **đơn đặt bánh**
  (`app/bakery/cakes.ts`) — **sản xuất theo lệnh** (`app/bakery/production.ts`, tuyến công đoạn ở
  `packages/shared/src/bakery.ts` `STAGES`/`routeOf`) — **nguyên liệu & định mức** (`app/bakery/stock.ts`) —
  **lô bánh** (`app/bakery/lots.ts`, FEFO, gắn vào bán tại quầy qua `syncOrderStock`). Route ở
  `http/bakery-routes.ts`; migration `0006_bakery`.
- Phần sản xuất là **khuôn cho HOLO Workshop / HOLO Catering**: giữ gọn; chỗ duy nhất nối với đơn đặt bánh là
  `cakeReadyForProduction` / `refreshCakeTx` (import từ `cakes.ts`) — thay bằng nguồn lệnh của app mới khi dùng lại.
- Tên kỹ thuật `BakeryHoloAI`; tiền tố biến `BK_`; cookie `bksid`; localStorage `bk.`; cổng 48310; repo
  `sondv18/holo_bakery`. Monorepo pnpm: `apps/server` (Fastify 5 + node:sqlite), `apps/web` (React 19 + Vite +
  Tailwind 4), `packages/shared` (`@bakery/shared`).
- Node 26 portable trên máy dev: `export PATH="/d/ai_code/pos_local/.tools/node:$PATH"`; vitest chạy từ gốc
  (`pnpm exec vitest run tests/bakery.test.ts`).
- Trước khi commit: `pnpm typecheck && pnpm lint && TZ=UTC pnpm test && pnpm build`.
- Tiền lưu số nguyên đồng; thời gian mili-giây UTC (ô giờ nhập theo giờ máy, đổi bằng `fromLocalInput`);
  nguyên liệu lưu phần nghìn đơn vị. Mọi thao tác ghi có `clientKey`; sửa / hủy / giảm giá / hoàn / xuất âm bắt
  buộc lý do + `ctx.audit`. Realtime qua SSE. Migration chỉ thêm mới.
- i18n: `t('câu Việt')`, tiếng Anh ở `packages/shared/src/i18n/en.ts`; `node scripts/i18n.mjs missing` phải ra 0.
  Tour: `apps/web/src/onboarding/tours/index.ts` + `i18n.en.ts`.
- Giấy phép & miễn trừ bắt buộc (MIEN-TRU-TRACH-NHIEM / DIEU-KHOAN-BO-SUNG / SECURITY + ô đồng ý Thiết lập lần
  đầu). Không nhúng khóa/mật khẩu mặc định vào mã. Không font-weight 800.
