// SPDX-License-Identifier: GPL-3.0-or-later
// Vai trò và quyền trong tiệm bánh (docs/02-dac-ta.md mục Phân quyền).

export type SystemRole = 'owner' | 'manager' | 'cashier' | 'waiter' | 'baker' | 'shipper';
export const SYSTEM_ROLES: SystemRole[] = ['owner', 'manager', 'cashier', 'waiter', 'baker', 'shipper'];

export const ROLE_LABELS: Record<SystemRole, string> = {
  owner: 'Chủ tiệm',
  manager: 'Quản lý',
  cashier: 'Thu ngân',
  waiter: 'Bán hàng',
  baker: 'Thợ bánh',
  shipper: 'Giao hàng',
};

/** Quyền trong tiệm bánh. Giao diện ẩn/hiện theo quyền; máy chủ luôn kiểm lại. */
export type Permission =
  | 'table.view' // xem sơ đồ bàn (khu ngồi tại tiệm)
  | 'table.manage' // mở bàn, chuyển/ghép bàn, khóa bàn
  | 'order.create' // bán tại quầy, gửi quầy chuẩn bị
  | 'order.edit' // sửa số lượng, gọi thêm, hủy món chưa làm
  | 'order.void' // hủy món đã/đang làm (cần quyền)
  | 'order.price' // giảm giá, sửa giá trên hóa đơn
  | 'prep.view' // màn quầy chuẩn bị (đồ uống, món làm ngay)
  | 'prep.update' // đánh dấu làm xong
  | 'serve.confirm' // xác nhận đã giao đồ cho khách
  | 'label.print' // in / in lại tem
  | 'payment.process' // thanh toán, in hóa đơn, thu cọc / thu tiền đơn đặt
  | 'payment.refund' // hoàn tiền
  | 'clean.confirm' // xác nhận dọn bàn xong
  | 'report.view' // báo cáo, giá vốn, lãi
  | 'menu.manage' // danh mục bánh, size, vị, giá, định mức
  | 'venue.manage' // khu vực, bàn
  | 'settings.manage' // cài đặt tiệm
  | 'users.manage' // tài khoản đăng nhập
  | 'shift.manage' // mở / đóng ca, đối soát tiền
  | 'audit.view' // lịch sử sửa / hủy / giảm giá / hoàn tiền
  | 'cake.view' // xem đơn đặt bánh
  | 'cake.create' // nhận đơn đặt, ghi khách duyệt mẫu
  | 'cake.edit' // đổi mẫu / sửa đơn đặt (có lý do)
  | 'cake.cancel' // hủy đơn đặt, xử lý cọc, làm lại
  | 'cake.deliver' // giao bánh cho khách / đi giao
  | 'production.view' // xem kế hoạch, lệnh sản xuất
  | 'production.update' // chuyển công đoạn, kiểm tra
  | 'production.plan' // lập mẻ, hủy mẻ
  | 'stock.manage' // nguyên liệu: nhập kho, hao hụt, kiểm kê; lô bánh
  | 'stock.override' // xuất nguyên liệu khi thiếu tồn (tồn âm)
  | 'lot.waste'; // hủy bánh hết hạn / hỏng

const ALL: Permission[] = [
  'table.view',
  'table.manage',
  'order.create',
  'order.edit',
  'order.void',
  'order.price',
  'prep.view',
  'prep.update',
  'serve.confirm',
  'label.print',
  'payment.process',
  'payment.refund',
  'clean.confirm',
  'report.view',
  'menu.manage',
  'venue.manage',
  'settings.manage',
  'users.manage',
  'shift.manage',
  'audit.view',
  'cake.view',
  'cake.create',
  'cake.edit',
  'cake.cancel',
  'cake.deliver',
  'production.view',
  'production.update',
  'production.plan',
  'stock.manage',
  'stock.override',
  'lot.waste',
];

const MATRIX: Record<SystemRole, Permission[]> = {
  owner: ALL,
  manager: ALL.filter((p) => p !== 'settings.manage' && p !== 'users.manage'),
  cashier: [
    'table.view',
    'table.manage',
    'order.create',
    'order.edit',
    'order.price',
    'serve.confirm',
    'label.print',
    'payment.process',
    'clean.confirm',
    'shift.manage',
    'cake.view',
    'cake.create',
    'cake.edit',
    'cake.deliver',
    'production.view',
  ],
  waiter: ['table.view', 'table.manage', 'order.create', 'order.edit', 'serve.confirm', 'label.print', 'clean.confirm', 'cake.view', 'cake.create', 'production.view'],
  baker: ['prep.view', 'prep.update', 'serve.confirm', 'label.print', 'cake.view', 'production.view', 'production.update', 'production.plan', 'stock.manage', 'lot.waste'],
  shipper: ['cake.view', 'cake.deliver'],
};

export function roleCan(role: SystemRole, p: Permission): boolean {
  return MATRIX[role]?.includes(p) ?? false;
}

export function permissionsOf(role: SystemRole): Permission[] {
  return [...(MATRIX[role] ?? [])];
}

export const isOwner = (r: SystemRole) => r === 'owner';
