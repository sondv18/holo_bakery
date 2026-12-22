// SPDX-License-Identifier: GPL-3.0-or-later
// Schema dữ liệu vào (Zod) và DTO trả về cho phần BÁN TẠI QUẦY của tiệm bánh (lấy từ khuôn bán tại quầy): khu vực, bàn, danh mục,
// đơn (orders), quầy chuẩn bị (BDS), ra đồ & gọi số, tem, thanh toán, ca. Tiền là số nguyên đồng.
import { z } from 'zod';

const str = (max: number) => z.string().trim().max(max);
const money = z.coerce.number().int().min(0).max(1_000_000_000);
const qty = z.coerce.number().int().min(1).max(999);

// ---------- trạm chuẩn bị (phân luồng theo sản phẩm) — mã tự do, mặc định 'quay_nuoc'
export const STATIONS = ['quay_nuoc', 'quay_banh', 'bep', 'quay_giao'] as const;
export const STATION_LABELS: Record<string, string> = {
  quay_nuoc: 'Quầy nước',
  quay_banh: 'Quầy bánh',
  bep: 'Bếp bánh',
  quay_giao: 'Quầy giao',
};

// ---------- khu vực
export const AreaInput = z.object({ name: str(80).min(1, 'Nhập tên khu vực'), sort: z.coerce.number().int().default(0), active: z.boolean().default(true) });
export interface AreaDto {
  id: string;
  name: string;
  sort: number;
  active: boolean;
}

// ---------- bàn
export const TableInput = z.object({
  areaId: str(64).min(1, 'Chọn khu vực'),
  name: str(40).min(1, 'Nhập tên bàn'),
  capacity: z.coerce.number().int().min(1).max(100).default(4),
  sort: z.coerce.number().int().default(0),
  active: z.boolean().default(true),
});
export const TableLockInput = z.object({ locked: z.boolean() });
export interface TableDto {
  id: string;
  areaId: string;
  name: string;
  capacity: number;
  sort: number;
  active: boolean;
  locked: boolean;
  needsCleaning: boolean;
}

// ---------- danh mục
export const CategoryInput = z.object({ name: str(80).min(1, 'Nhập tên nhóm'), sort: z.coerce.number().int().default(0), active: z.boolean().default(true) });
export interface CategoryDto {
  id: string;
  name: string;
  sort: number;
  active: boolean;
}


// ---------- size (biến thể) & nhóm tùy chọn dùng chung (vị/cốt/nhân)
export const VariantInput = z.object({ id: str(64).optional(), name: str(40).min(1, 'Nhập tên size'), price: money, sort: z.coerce.number().int().default(0) });
export interface ProductVariantDto {
  id: string;
  name: string;
  price: number;
  sort: number;
}
export const OptionInput = z.object({
  id: str(64).optional(), // giữ id khi sửa để đơn cũ / bộ lọc không bị lệch
  name: str(60).min(1, 'Nhập tên tùy chọn'),
  priceDelta: z.coerce.number().int().min(0).max(1_000_000).default(0),
  sort: z.coerce.number().int().default(0),
  available: z.boolean().default(true),
});
export const OptionAvailabilityInput = z.object({ available: z.boolean() });
export const OptionGroupInput = z.object({
  name: str(60).min(1, 'Nhập tên nhóm tùy chọn'),
  selectType: z.enum(['single', 'multi']).default('single'),
  required: z.boolean().default(false),
  minSelect: z.coerce.number().int().min(0).max(50).default(0),
  maxSelect: z.coerce.number().int().min(0).max(50).default(0),
  sort: z.coerce.number().int().default(0),
  active: z.boolean().default(true),
  options: z.array(OptionInput).max(50).default([]),
});
export interface OptionDto {
  id: string;
  name: string;
  priceDelta: number;
  sort: number;
  available: boolean; // hết lựa chọn thêm → khóa riêng lựa chọn này (BR-07)
}
export interface OptionGroupDto {
  id: string;
  name: string;
  selectType: 'single' | 'multi';
  required: boolean;
  minSelect: number;
  maxSelect: number;
  sort: number;
  active: boolean;
  options: OptionDto[];
}

export const MenuItemInput = z.object({
  categoryId: str(64).min(1, 'Chọn nhóm món'),
  name: str(120).min(1, 'Nhập tên món'),
  unit: str(20).default(''),
  price: money,
  station: str(20).default('quay_nuoc'),
  noCook: z.boolean().default(false),
  available: z.boolean().default(true),
  prepMinutes: z.coerce.number().int().min(0).max(600).default(0),
  imageUrl: str(500).default(''),
  note: str(300).default(''),
  sort: z.coerce.number().int().default(0),
  active: z.boolean().default(true),
  variants: z.array(VariantInput).max(20).default([]),
  optionGroupIds: z.array(str(64).min(1)).max(30).default([]),
  // Tiệm bánh: bán sẵn theo lô / hạn, nhận đặt trước, công đoạn trang trí, thông tin dị ứng
  lotTracked: z.boolean().default(false),
  shelfHours: z.coerce.number().int().min(0).max(24 * 365).default(0),
  orderable: z.boolean().default(false),
  leadHours: z.coerce.number().int().min(0).max(24 * 60).default(0),
  decor: z.boolean().default(false),
  allergens: str(200).default(''),
});
export const AvailabilityInput = z.object({ available: z.boolean() });
export interface MenuItemDto {
  id: string;
  categoryId: string;
  name: string;
  unit: string;
  price: number;
  station: string;
  noCook: boolean;
  available: boolean;
  prepMinutes: number;
  imageUrl: string;
  note: string;
  sort: number;
  active: boolean;
  variants: ProductVariantDto[];
  optionGroups: OptionGroupDto[];
  lotTracked: boolean;
  shelfHours: number;
  orderable: boolean;
  leadHours: number;
  decor: boolean;
  allergens: string;
  /** Bánh bán sẵn: số còn bán được (lô chưa hết hạn). */
  stockLeft: number | null;
}

// ---------- hình thức phục vụ (mục 1 đặc tả)
export const SERVICE_MODES = ['tai_ban', 'tai_quay', 'tu_nhan', 'mang_ve'] as const;
export type ServiceMode = (typeof SERVICE_MODES)[number] | 'giao_hang';
export const SERVICE_MODE_LABELS: Record<ServiceMode, string> = {
  tai_ban: 'Tại bàn',
  tai_quay: 'Tại quầy',
  tu_nhan: 'Tự nhận đồ',
  mang_ve: 'Mang về',
  giao_hang: 'Giao hàng',
};
/** Hình thức mặc định trả trước (mục 1): mọi hình thức trừ tại bàn. */
export const prepaidByDefault = (m: ServiceMode) => m !== 'tai_ban';

// ---------- sơ đồ bàn (table map)
export type TableStatus = 'free' | 'serving' | 'bill' | 'paid' | 'cleaning' | 'locked';
export interface MapTableDto {
  id: string;
  name: string;
  capacity: number;
  status: TableStatus;
  sessionId: string | null;
  guests: number;
  openedAt: number | null;
  total: number; // tổng các đơn trong phiên (đồng)
  unpaid: number; // phần chưa thanh toán
  orders: number; // số đơn trong phiên
  pending: number; // số món chưa làm xong
}
export interface MapAreaDto {
  id: string;
  name: string;
  tables: MapTableDto[];
}
export interface TableMapDto {
  areas: MapAreaDto[];
}

// ---------- phiên ngồi bàn
export const OpenSessionInput = z.object({ tableId: str(64).min(1), guests: z.coerce.number().int().min(0).max(1000).default(0) });
export const MoveSessionInput = z.object({ tableId: str(64).min(1) }); // chuyển phiên sang bàn trống khác
export const MergeTableInput = z.object({ tableId: str(64).min(1) }); // ghép thêm bàn vào phiên
export const BillRequestInput = z.object({ requested: z.boolean() });
export const CloseSessionInput = z.object({ force: z.boolean().default(false), reason: str(200).default('') });

export interface SessionDto {
  id: string;
  code: string;
  status: 'open' | 'paying' | 'closed';
  guests: number;
  note: string;
  tables: { id: string; name: string }[];
  openedAt: number;
  closedAt: number | null;
  orders: OrderDto[];
  total: number;
  unpaid: number;
}

// ---------- đơn & món
/** Một món gọi: món + size + các lựa chọn (vị / cốt / nhân…) + số lượng. */
export const OrderLineInput = z.object({
  itemId: str(64).min(1),
  variantId: str(64).optional(),
  optionIds: z.array(str(64).min(1)).max(30).default([]),
  qty,
  note: str(200).default(''),
});
export const CreateOrderInput = z.object({
  clientKey: str(64).min(1),
  serviceMode: z.enum(['tai_ban', 'tai_quay', 'tu_nhan', 'mang_ve']),
  sessionId: str(64).optional(),
  tableId: str(64).optional(),
  customerName: str(80).default(''),
  note: str(300).default(''),
  /** true: giữ lại, chưa gửi quầy chuẩn bị (lưu nháp / chờ thu tiền trước). */
  hold: z.boolean().default(false),
  items: z.array(OrderLineInput).max(100).default([]),
});
export const AddItemsInput = z.object({
  clientKey: str(64).min(1),
  hold: z.boolean().default(false),
  items: z.array(OrderLineInput).min(1, 'Chưa chọn món').max(100),
});
/** Sửa món chưa làm: số lượng, ghi chú, đổi size / tùy chọn (BR-02). */
export const EditItemInput = z.object({
  qty: z.coerce.number().int().min(1).max(999).optional(),
  note: str(200).optional(),
  variantId: str(64).optional(),
  optionIds: z.array(str(64).min(1)).max(30).optional(),
  reason: str(200).default(''),
});
export const VoidItemInput = z.object({ qty, reason: str(200).min(1, 'Nhập lý do hủy') });
/** Đổi món (BR-05): hủy qty món cũ, thêm món mới trong cùng đơn. */
export const SwapItemInput = z.object({ clientKey: str(64).min(1), qty, reason: str(200).min(1, 'Nhập lý do đổi'), line: OrderLineInput.omit({ qty: true }) });
export const CancelOrderInput = z.object({ reason: str(200).min(1, 'Nhập lý do hủy đơn') });
/** Mang về → ngồi tại bàn (BR-15). */
export const AttachTableInput = z.object({ tableId: str(64).min(1) });
/** Tách một phần món sang đơn mới trong cùng phiên (trả riêng — BR-19). */
export const SplitOrderInput = z.object({ items: z.array(z.object({ orderItemId: str(64).min(1), qty })).min(1, 'Chưa chọn món để tách') });
export const MergeOrderInput = z.object({ fromOrderId: str(64).min(1) });
export const OrderNoteInput = z.object({ note: str(300).default(''), customerName: str(80).default('') });

export type OrderStatus = 'draft' | 'placed' | 'done' | 'handed' | 'cancelled';
export type PayStatus = 'unpaid' | 'partial' | 'paid' | 'refunded';
export type OrderItemStatus = 'held' | 'queued' | 'making' | 'ready' | 'served' | 'void';
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = { draft: 'Nháp', placed: 'Đang chuẩn bị', done: 'Chờ giao', handed: 'Đã giao', cancelled: 'Đã hủy' };
export const PAY_STATUS_LABELS: Record<PayStatus, string> = { unpaid: 'Chưa trả', partial: 'Trả một phần', paid: 'Đã trả', refunded: 'Đã hoàn tiền' };

export interface SelectedOptionDto {
  groupName: string;
  name: string;
  priceDelta: number;
}
export interface OrderItemDto {
  id: string;
  roundNo: number;
  held: boolean;
  itemId: string;
  name: string;
  variantId: string | null;
  variantName: string;
  unitPrice: number;
  options: SelectedOptionDto[];
  optionsPrice: number;
  qty: number;
  note: string;
  station: string;
  noPrep: boolean;
  madeQty: number;
  servedQty: number;
  voidQty: number;
  labelPrints: number;
  status: OrderItemStatus;
  lineTotal: number; // (unitPrice+optionsPrice) * (qty - voidQty)
  createdAt: number;
}
export interface OrderDto {
  id: string;
  code: string;
  pickupNo: number;
  serviceMode: ServiceMode;
  sessionId: string | null;
  tableNames: string[];
  parentOrderId: string | null;
  status: OrderStatus;
  payStatus: PayStatus;
  customerName: string;
  note: string;
  items: OrderItemDto[];
  total: number;
  paid: number; // đã thu (đã xác nhận) trừ hoàn tiền
  refundDue: number; // đã thu nhiều hơn giá trị hiện tại (hủy món sau khi trả)
  openInvoiceId: string | null;
  invoiceIds: string[];
  createdBy: string;
  createdAt: number;
  cancelReason: string;
}
export interface OrderRowDto {
  id: string;
  code: string;
  pickupNo: number;
  serviceMode: ServiceMode;
  tableNames: string[];
  status: OrderStatus;
  payStatus: PayStatus;
  cups: number;
  total: number;
  paid: number;
  createdBy: string;
  createdAt: number;
  note: string;
}
export const OrderQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  mode: z.enum(['tai_ban', 'tai_quay', 'tu_nhan', 'mang_ve', 'giao_hang']).optional(),
  status: z.enum(['draft', 'placed', 'done', 'handed', 'cancelled']).optional(),
  pay: z.enum(['unpaid', 'partial', 'paid', 'refunded']).optional(),
  q: str(60).optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(300),
});

// ---------- quầy chuẩn bị (BDS) — ba chế độ xem cùng một nguồn dữ liệu
export type BdsView = 'order' | 'table' | 'dish';
export interface BdsItemDto {
  orderItemId: string;
  orderId: string;
  orderCode: string;
  pickupNo: number;
  serviceMode: ServiceMode;
  tableName: string;
  name: string;
  variantName: string;
  station: string;
  options: SelectedOptionDto[];
  note: string;
  qty: number; // qty - void
  madeQty: number;
  pending: number;
  waitingMs: number;
}
export interface BdsOrderGroupDto {
  orderId: string;
  code: string;
  pickupNo: number;
  serviceMode: ServiceMode;
  tableName: string;
  payStatus: PayStatus;
  sentAt: number;
  items: BdsItemDto[];
}
export interface BdsTableGroupDto {
  key: string; // session id hoặc "mode:..." cho đơn không gắn bàn
  tableName: string;
  since: number;
  items: BdsItemDto[];
}
export interface BdsDishDto {
  key: string; // tên + size + tùy chọn + trạm
  name: string;
  variantName: string;
  station: string;
  options: SelectedOptionDto[];
  totalPending: number;
  refs: BdsItemDto[];
}
export interface BdsDto {
  totalPending: number;
  orders: BdsOrderGroupDto[];
  tables: BdsTableGroupDto[];
  dishes: BdsDishDto[];
}
export const PrepBatchInput = z.object({ items: z.array(z.object({ orderItemId: str(64).min(1), qty })).min(1).max(200) });
export const UndoMadeInput = z.object({ orderItemId: str(64).min(1), qty, reason: str(200).min(1, 'Nhập lý do') });
export const ServeBatchInput = PrepBatchInput;

// ---------- ra đồ & gọi số
export interface ServingItemDto {
  orderItemId: string;
  name: string;
  variantName: string;
  options: SelectedOptionDto[];
  note: string;
  readyQty: number; // madeQty - servedQty
  remainingQty: number; // còn chưa giao (kể cả chưa làm)
}
export interface ServingOrderDto {
  orderId: string;
  code: string;
  pickupNo: number;
  serviceMode: ServiceMode;
  tableName: string;
  payStatus: PayStatus;
  customerName: string;
  items: ServingItemDto[];
  readyAll: boolean; // mọi món còn lại đã làm xong
}
export interface PickupBoardDto {
  making: { pickupNo: number; code: string }[];
  ready: { pickupNo: number; code: string; customerName: string; readyAt: number }[];
}

// ---------- tem (1 tem / món)
export interface CupLabelDto {
  orderItemId: string;
  orderCode: string;
  pickupNo: number;
  where: string; // tên bàn hoặc hình thức
  name: string;
  variantName: string;
  options: SelectedOptionDto[];
  note: string;
  index: number; // 1..n
  total: number; // n món trong đơn
  createdAt: number;
  staff: string;
}
export const LabelPrintedInput = z.object({ orderItemId: str(64).optional() });

// ---------- thanh toán
export const PAY_METHODS = ['cash', 'transfer', 'qr', 'card'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];
export const PAY_METHOD_LABELS: Record<PayMethod, string> = { cash: 'Tiền mặt', transfer: 'Chuyển khoản', qr: 'Quét QR', card: 'Thẻ' };
export const PaymentLineInput = z.object({
  method: z.enum(PAY_METHODS),
  amount: money.refine((n) => n > 0, 'Số tiền phải lớn hơn 0'),
  /** Chuyển khoản / QR: chỉ tính là đã thu khi nhân viên xác nhận tiền về (BR-16). */
  confirmed: z.boolean().default(false),
  ref: str(80).default(''),
});
export const CreateInvoiceInput = z.object({
  clientKey: str(64).min(1),
  orderIds: z.array(str(64).min(1)).min(1).max(20),
  discount: money.default(0),
  discountReason: str(200).default(''),
  note: str(200).default(''),
  payments: z.array(PaymentLineInput).max(10).default([]),
});
export const AddPaymentInput = PaymentLineInput.extend({ clientKey: str(64).min(1) });
export const RefundInput = z.object({ clientKey: str(64).min(1), amount: money.refine((n) => n > 0, 'Số tiền phải lớn hơn 0'), method: z.enum(PAY_METHODS).default('cash'), reason: str(200).min(1, 'Nhập lý do hoàn tiền') });
export const VoidInvoiceInput = z.object({ reason: str(200).min(1, 'Nhập lý do hủy hóa đơn') });

export interface BillLineDto {
  name: string;
  variantName: string;
  options: SelectedOptionDto[];
  qty: number;
  unitPrice: number;
  amount: number;
}
export interface BillDto {
  orderIds: string[];
  codes: string[];
  tableNames: string[];
  lines: BillLineDto[];
  subtotal: number;
  unservedCount: number; // số món chưa giao (cảnh báo, không chặn — thanh toán độc lập chuẩn bị)
}
export interface PaymentDto {
  id: string;
  method: PayMethod;
  amount: number; // áp vào hóa đơn
  tendered: number; // khách đưa
  status: 'confirmed' | 'pending' | 'cancelled';
  ref: string;
  createdAt: number;
  confirmedAt: number | null;
}
export interface InvoiceDto {
  id: string;
  code: string;
  orderIds: string[];
  orderCodes: string[];
  pickupNos: number[];
  status: 'open' | 'paid' | 'void';
  tableNames: string[];
  lines: BillLineDto[];
  subtotal: number;
  discount: number;
  discountReason: string;
  total: number;
  paid: number; // tổng đã xác nhận
  pending: number; // tổng chờ xác nhận (QR / chuyển khoản)
  refunded: number;
  change: number;
  due: number; // còn phải thu
  payments: PaymentDto[];
  refunds: { amount: number; method: PayMethod; reason: string; createdAt: number }[];
  note: string;
  createdAt: number;
  paidAt: number | null;
  createdBy: string;
}

// ---------- ca làm & đối soát
export const OpenShiftInput = z.object({ openingCash: money.default(0), note: str(200).default('') });
export const CloseShiftInput = z.object({ countedCash: money, note: str(300).default(''), force: z.boolean().default(false) });
export interface ShiftSummaryDto {
  cashIn: number;
  cashRefund: number;
  transfer: number;
  qr: number;
  card: number;
  pendingCount: number; // QR / chuyển khoản chưa xác nhận
  invoices: number;
  revenue: number;
  discount: number;
  unhandedOrders: number; // đơn chưa giao (BR-17)
  unpaidOrders: number;
  expectedCash: number;
  cakeIn: number; // tiền đơn đặt bánh thu trong ca (cọc + thu khi giao), mọi phương thức
  cakeRefund: number; // tiền đơn đặt hoàn trong ca
}
export interface ShiftDto {
  id: string;
  code: string;
  status: 'open' | 'closed';
  openingCash: number;
  countedCash: number | null;
  expectedCash: number | null;
  diff: number | null;
  note: string;
  openedBy: string;
  openedAt: number;
  closedBy: string | null;
  closedAt: number | null;
  summary: ShiftSummaryDto;
}

// ---------- báo cáo
export interface DashboardDto {
  revenueToday: number;
  ordersToday: number;
  cupsToday: number;
  avgOrder: number;
  tablesInUse: number;
  pendingPrep: number;
  byHour: { hour: number; revenue: number }[];
  topItems: { name: string; qty: number; amount: number }[];
}
export const RangeQuery = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
export interface ReportDto {
  from: string;
  to: string;
  revenue: number; // đã thu − hoàn tiền
  invoices: number;
  orders: number;
  cancelledOrders: number;
  cups: number;
  avgOrder: number;
  discount: number;
  refunds: number;
  byMethod: Record<PayMethod, number>;
  byMode: { mode: ServiceMode; orders: number; amount: number }[];
  byDay: { day: string; orders: number; revenue: number }[];
  byHour: { hour: number; revenue: number }[];
  topItems: { name: string; qty: number; amount: number }[];
  voids: { qty: number; amount: number };
}
export const AuditQuery = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  kind: z.enum(['all', 'void', 'discount', 'payment', 'refund', 'edit', 'cancel', 'stock']).default('all'),
  limit: z.coerce.number().int().min(1).max(5000).default(500),
});
export interface AuditRowDto {
  id: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  user: string;
  reason: string;
  detail: string;
  createdAt: number;
}
