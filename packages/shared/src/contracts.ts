// SPDX-License-Identifier: GPL-3.0-or-later
// Schema dữ liệu vào (Zod) và kiểu dữ liệu trả về (DTO) dùng chung cho server và giao diện.
import { z } from 'zod';
import type { Permission, SystemRole } from './roles.ts';

const str = (max: number) => z.string().trim().max(max);

export interface ApiErrorDto {
  code: string;
  message: string;
  details?: unknown;
  requestId?: string;
}

// ---------- xác thực
export const SetupInput = z.object({
  fullName: str(100).min(1),
  username: str(60).min(3).regex(/^[a-zA-Z0-9._@-]+$/, 'Tên đăng nhập chỉ gồm chữ không dấu, số và . _ @ -'),
  password: z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự').max(200),
  setupToken: z.string().max(200).optional(),
});
export const LoginInput = z.object({ username: str(60).min(1), password: z.string().min(1).max(200) });
export const ChangePasswordInput = z.object({ current: z.string().min(1), next: z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự').max(200) });

export interface MeDto {
  id: string;
  username: string;
  fullName: string;
  role: SystemRole;
  /** Quyền của vai trò, để giao diện ẩn/hiện chức năng (máy chủ vẫn kiểm lại). */
  permissions: Permission[];
  csrfToken: string;
}

// ---------- người dùng
export const UserInput = z.object({
  username: SetupInput.shape.username,
  fullName: str(100).min(1),
  role: z.enum(['manager', 'cashier', 'waiter', 'baker', 'shipper']),
  password: z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự').max(200).optional(),
  active: z.boolean().default(true),
});
export interface UserDto {
  id: string;
  username: string;
  fullName: string;
  role: SystemRole;
  active: boolean;
  lastLoginAt: number | null;
  createdAt: number;
}

// ---------- thông tin tiệm
export const ShopInput = z.object({
  name: str(120).min(1, 'Nhập tên tiệm'),
  address: str(300).default(''),
  phone: str(30).default(''),
  /** Múi giờ tính "ngày" của phiếu; trống = múi giờ của máy chạy phần mềm. */
  timezone: str(60).default(''),
  /** Tài khoản nhận chuyển khoản (hiện mã VietQR trên phiếu). */
  bankBin: str(6).default(''),
  bankAccountNo: str(19).default(''),
  bankAccountName: str(60).default(''),
  /** Khổ giấy in phiếu (máy in nhiệt) và có tự in sau khi lưu không (PH-09). */
  paperWidth: z.enum(['80', '58']).default('80'),
  autoPrint: z.boolean().default(false),
  /** Lời cảm ơn cuối phiếu in. */
  receiptFooter: str(200).default(''),
  /** Hình thức phục vụ đang bật (mục 1 đặc tả). */
  serviceModes: z.array(z.enum(['tai_ban', 'tai_quay', 'tu_nhan', 'mang_ve'])).min(1, 'Bật ít nhất một hình thức phục vụ').default(['tai_ban', 'tai_quay', 'tu_nhan', 'mang_ve']),
  /** Khổ tem (mm) và có tự in tem khi gửi chuẩn bị không. */
  labelSize: z.enum(['40x30', '50x30', '58x40']).default('50x30'),
  labelAutoPrint: z.boolean().default(false),
});
export type ShopDto = z.infer<typeof ShopInput>;
