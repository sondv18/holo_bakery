// SPDX-License-Identifier: GPL-3.0-or-later
// Nghiệp vụ riêng của tiệm bánh (docs/02-dac-ta.md phần B): đơn đặt bánh, sản xuất theo đơn (lệnh / mẻ,
// định mức, xuất nguyên liệu, công đoạn), nguyên liệu, bánh bán sẵn theo lô / hạn, báo cáo sản xuất.
// Tiền là số nguyên đồng. Số lượng nguyên liệu lưu số nguyên phần nghìn (milli) của đơn vị (vd 0,25 kg = 250).
// Thời gian là mili-giây UTC, hiển thị theo giờ máy.
//
// Lõi SẢN XUẤT THEO ĐƠN viết chung để HOLO Workshop / HOLO Catering dùng lại: một LỆNH (production_batches)
// = một sản phẩm × số lượng, đi qua một TUYẾN CÔNG ĐOẠN (route), xuất nguyên liệu theo ĐỊNH MỨC khi bắt đầu,
// kiểm tra đạt / không đạt (làm lại), xong thì nhập kho (bán sẵn) hoặc trả cho đơn (theo đơn).
import { z } from 'zod';

const str = (max: number) => z.string().trim().max(max);
const money = z.coerce.number().int().min(0).max(1_000_000_000);
const qty = z.coerce.number().int().min(1).max(9999);
const milli = z.coerce.number().int().min(0).max(1_000_000_000);
const ms = z.coerce.number().int().min(0).max(32_503_680_000_000); // trước năm 3000
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// ---------- công đoạn (tuyến chung): lên kế hoạch → nướng → trang trí → kiểm tra → đóng gói → xong
export const STAGES = ['planned', 'baking', 'decorating', 'checking', 'packing', 'done'] as const;
export type Stage = (typeof STAGES)[number] | 'cancelled';
export const STAGE_LABELS: Record<Stage, string> = {
  planned: 'Kế hoạch',
  baking: 'Nướng',
  decorating: 'Trang trí',
  checking: 'Kiểm tra',
  packing: 'Đóng gói',
  done: 'Xong',
  cancelled: 'Đã hủy',
};
/** Tuyến công đoạn của một lệnh: bỏ "trang trí" với bánh không cần (bánh mì, bánh bán sẵn đơn giản). */
export function routeOf(decor: boolean): Stage[] {
  return decor ? ['planned', 'baking', 'decorating', 'checking', 'packing', 'done'] : ['planned', 'baking', 'checking', 'packing', 'done'];
}
/** Công đoạn kế tiếp trên tuyến, null nếu đã xong / hủy. */
export function nextStage(route: Stage[], cur: Stage): Stage | null {
  const i = route.indexOf(cur);
  return i < 0 || i >= route.length - 1 ? null : route[i + 1]!;
}

// ---------- thông tin thêm của sản phẩm (gắn vào món trong Danh mục)
export const ProductBakeryInput = z.object({
  lotTracked: z.boolean().default(false), // bánh bán sẵn quản lý theo lô / hạn
  shelfHours: z.coerce.number().int().min(0).max(24 * 365).default(0), // hạn dùng tính từ lúc ra lò (giờ)
  orderable: z.boolean().default(false), // nhận đặt trước
  leadHours: z.coerce.number().int().min(0).max(24 * 60).default(0), // đặt trước tối thiểu (giờ)
  decor: z.boolean().default(false), // có công đoạn trang trí
  allergens: str(200).default(''), // thành phần có thể gây dị ứng (thông tin của tiệm)
});
export interface ProductBakeryDto {
  lotTracked: boolean;
  shelfHours: number;
  orderable: boolean;
  leadHours: number;
  decor: boolean;
  allergens: string;
}

// ---------- nguyên liệu
export const IngredientInput = z.object({
  code: str(30).default(''),
  name: str(120).min(1, 'Nhập tên nguyên liệu'),
  unit: str(20).min(1, 'Nhập đơn vị'),
  minMilli: milli.default(0), // mức tồn tối thiểu (cảnh báo)
  active: z.boolean().default(true),
});
export interface IngredientDto {
  id: string;
  code: string;
  name: string;
  unit: string;
  stockMilli: number;
  avgCost: number; // đồng / 1 đơn vị
  value: number; // giá trị tồn (đồng)
  minMilli: number;
  low: boolean;
  active: boolean;
}
export const INGREDIENT_MOVE_KINDS = ['in', 'issue', 'return', 'waste', 'count'] as const;
export type IngredientMoveKind = (typeof INGREDIENT_MOVE_KINDS)[number];
export const INGREDIENT_MOVE_LABELS: Record<IngredientMoveKind, string> = { in: 'Nhập kho', issue: 'Xuất sản xuất', return: 'Trả lại kho', waste: 'Hao hụt', count: 'Kiểm kê' };
/** Nhập kho nguyên liệu: số lượng + đơn giá; giá vốn bình quân gia quyền. */
export const IngredientInInput = z.object({
  clientKey: str(64).min(1),
  qtyMilli: milli.refine((n) => n > 0, 'Số lượng phải lớn hơn 0'),
  unitCost: money, // đồng / 1 đơn vị
  supplier: str(120).default(''),
  note: str(200).default(''),
});
/** Hao hụt (đổ, hỏng, hết hạn) hoặc kiểm kê (đếm thực tế) — bắt buộc lý do. */
export const IngredientAdjustInput = z.object({
  clientKey: str(64).min(1),
  kind: z.enum(['waste', 'count']),
  qtyMilli: milli, // waste: số hao hụt; count: số đếm được
  reason: str(200).min(1, 'Nhập lý do'),
});
export interface IngredientMoveDto {
  id: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  kind: IngredientMoveKind;
  qtyMilli: number; // có dấu: + vào kho, − ra kho
  unitCost: number;
  amount: number; // có dấu
  refCode: string;
  reason: string;
  user: string;
  createdAt: number;
}

// ---------- định mức (công thức) cho 1 sản phẩm, theo size nếu có
export const RecipeInput = z.object({
  itemId: str(64).min(1),
  variantId: str(64).nullable().default(null),
  lines: z.array(z.object({ ingredientId: str(64).min(1), qtyMilli: milli.refine((n) => n > 0, 'Định mức phải lớn hơn 0') })).max(60),
});
export interface RecipeDto {
  itemId: string;
  variantId: string | null;
  itemName: string;
  variantName: string;
  lines: { ingredientId: string; name: string; unit: string; qtyMilli: number; cost: number }[];
  unitCost: number; // giá vốn nguyên liệu dự tính cho 1 sản phẩm
}

// ---------- lệnh / mẻ sản xuất
export const BATCH_SOURCES = ['order', 'stock'] as const;
export type BatchSource = (typeof BATCH_SOURCES)[number];
export const BATCH_SOURCE_LABELS: Record<BatchSource, string> = { order: 'Theo đơn đặt', stock: 'Bán sẵn' };
/** Lập mẻ bánh bán sẵn (đơn đặt tự sinh lệnh khi đơn được xác nhận). */
export const CreateBatchInput = z.object({
  clientKey: str(64).min(1),
  itemId: str(64).min(1),
  variantId: str(64).optional(),
  qty,
  planDay: day,
  dueAt: ms.optional(),
  note: str(200).default(''),
});
export const AdvanceBatchInput = z.object({
  clientKey: str(64).min(1),
  /** Thiếu nguyên liệu vẫn xuất (tồn âm): cần quyền stock.override và lý do. */
  override: z.boolean().default(false),
  reason: str(200).default(''),
});
/** Kiểm tra: đạt → đóng gói; không đạt → làm lại từ công đoạn chọn (nướng thì xuất nguyên liệu lần nữa). */
export const CheckBatchInput = z.object({
  clientKey: str(64).min(1),
  pass: z.boolean(),
  goodQty: z.coerce.number().int().min(0).max(9999).optional(), // số đạt (bán sẵn có thể đạt một phần)
  reworkFrom: z.enum(['baking', 'decorating']).default('baking'),
  reason: str(200).default(''),
  override: z.boolean().default(false),
});
export const CancelBatchInput = z.object({ reason: str(200).min(1, 'Nhập lý do hủy') });
export const BatchQuery = z.object({
  day: day.optional(),
  stage: z.enum(['active', 'planned', 'baking', 'decorating', 'checking', 'packing', 'done', 'cancelled', 'all']).default('active'),
  source: z.enum(['order', 'stock']).optional(),
});
export interface BatchDto {
  id: string;
  code: string;
  source: BatchSource;
  itemId: string;
  name: string;
  variantName: string;
  options: { groupName: string; name: string }[];
  qty: number;
  goodQty: number;
  route: Stage[];
  stage: Stage;
  planDay: string;
  dueAt: number | null;
  late: boolean; // quá hạn mà chưa xong / xong sau hạn
  cakeOrderId: string | null;
  cakeOrderCode: string;
  customerName: string;
  inscription: string;
  designNote: string;
  allergyNote: string;
  hasImage: boolean;
  imageId: string | null;
  materialCost: number;
  reworks: number;
  lotId: string | null;
  note: string;
  startedAt: number | null;
  doneAt: number | null;
  cancelReason: string;
  createdAt: number;
}
export interface BatchEventDto {
  kind: string;
  fromStage: string;
  toStage: string;
  qty: number;
  amount: number;
  reason: string;
  user: string;
  createdAt: number;
}
/** Kế hoạch ngày: sản phẩm cần làm và nguyên liệu cần so với tồn (thiếu thì báo đỏ). */
export interface PlanDto {
  day: string;
  products: { name: string; variantName: string; qty: number; orderQty: number; stockQty: number }[];
  materials: { ingredientId: string; name: string; unit: string; needMilli: number; stockMilli: number; shortMilli: number }[];
  missingRecipes: string[]; // sản phẩm chưa có định mức
}

// ---------- bánh bán sẵn theo lô / hạn
export const LotInput = z.object({
  clientKey: str(64).min(1),
  itemId: str(64).min(1),
  variantId: str(64).optional(),
  qty,
  unitCost: money.default(0),
  madeAt: ms.optional(),
  expiresAt: ms,
  note: str(200).default(''),
});
export const LotWasteInput = z.object({ clientKey: str(64).min(1), qty, reason: str(200).min(1, 'Nhập lý do hủy') });
export interface LotDto {
  id: string;
  code: string;
  itemId: string;
  name: string;
  variantName: string;
  qtyIn: number;
  qtyLeft: number;
  unitCost: number;
  madeAt: number;
  expiresAt: number;
  expired: boolean;
  expiringSoon: boolean; // còn dưới 6 giờ
  batchCode: string;
  note: string;
}
/** Tồn cuối ngày theo sản phẩm: đầu ngày + làm ra − bán + trả − hủy = cuối ngày. */
export interface EndOfDayDto {
  day: string;
  rows: { name: string; variantName: string; opening: number; produced: number; sold: number; wasted: number; closing: number; expiredLeft: number; wasteCost: number }[];
}

// ---------- đơn đặt bánh
export const CAKE_STATUSES = ['new', 'confirmed', 'producing', 'ready', 'delivering', 'delivered', 'cancelled'] as const;
export type CakeStatus = (typeof CAKE_STATUSES)[number];
export const CAKE_STATUS_LABELS: Record<CakeStatus, string> = {
  new: 'Chờ duyệt / cọc',
  confirmed: 'Chờ sản xuất',
  producing: 'Đang làm',
  ready: 'Chờ giao',
  delivering: 'Đang giao',
  delivered: 'Đã giao',
  cancelled: 'Đã hủy',
};
export const CAKE_CHANNELS = ['counter', 'phone', 'online'] as const;
export type CakeChannel = (typeof CAKE_CHANNELS)[number];
export const CAKE_CHANNEL_LABELS: Record<CakeChannel, string> = { counter: 'Tại quầy', phone: 'Điện thoại', online: 'Nhắn tin / online' };
export const FULFILS = ['pickup', 'delivery'] as const;
export type Fulfil = (typeof FULFILS)[number];
export const FULFIL_LABELS: Record<Fulfil, string> = { pickup: 'Khách đến lấy', delivery: 'Giao tận nơi' };
export type DesignStatus = 'pending' | 'approved';
export const DESIGN_STATUS_LABELS: Record<DesignStatus, string> = { pending: 'Chờ duyệt mẫu', approved: 'Đã duyệt mẫu' };

export const CakeLineInput = z.object({
  id: str(64).optional(), // dòng đã có (khi sửa đơn)
  itemId: str(64).min(1),
  variantId: str(64).optional(),
  optionIds: z.array(str(64).min(1)).max(30).default([]), // vị, nhân, cốt… dùng nhóm tùy chọn của món
  qty,
  inscription: str(120).default(''), // chữ trang trí
  designNote: str(500).default(''), // mô tả mẫu
  imageId: str(64).nullable().default(null), // ảnh mẫu đã tải lên
});
export const CakeOrderInput = z.object({
  clientKey: str(64).min(1),
  channel: z.enum(CAKE_CHANNELS).default('counter'),
  customerName: str(80).min(1, 'Nhập tên khách'),
  customerPhone: str(20).default(''),
  pickupAt: ms.refine((n) => n > 0, 'Chọn giờ nhận bánh'),
  fulfil: z.enum(FULFILS).default('pickup'),
  address: str(300).default(''),
  deliveryFee: money.default(0),
  discount: money.default(0),
  discountReason: str(200).default(''),
  allergyNote: str(300).default(''), // dị ứng do khách khai báo
  note: str(500).default(''),
  depositRequired: money.optional(), // trống = theo % cài đặt
  items: z.array(CakeLineInput).min(1, 'Chưa chọn bánh').max(30),
});
/** Đổi mẫu / sửa đơn: bắt buộc lý do; mẫu đổi thì phải duyệt lại. */
export const CakeOrderEditInput = CakeOrderInput.omit({ clientKey: true }).extend({ reason: str(200).min(1, 'Nhập lý do sửa') });
export const CakePaymentInput = z.object({
  clientKey: str(64).min(1),
  method: z.enum(['cash', 'transfer', 'qr', 'card']),
  amount: money.refine((n) => n > 0, 'Số tiền phải lớn hơn 0'),
  ref: str(80).default(''),
});
export const ApproveDesignInput = z.object({ note: str(200).default('') }); // vd: khách duyệt qua tin nhắn
export const CakeCancelInput = z.object({
  clientKey: str(64).min(1),
  reason: str(200).min(1, 'Nhập lý do hủy'),
  /** Xử lý tiền cọc: giữ cọc theo chính sách (forfeit) hoặc hoàn lại (refund) một phần / toàn bộ. */
  deposit: z.enum(['forfeit', 'refund']).default('forfeit'),
  refundAmount: money.default(0),
  refundMethod: z.enum(['cash', 'transfer', 'qr', 'card']).default('cash'),
});
export const CakeDeliverInput = z.object({
  clientKey: str(64).min(1),
  payments: z.array(z.object({ method: z.enum(['cash', 'transfer', 'qr', 'card']), amount: money.refine((n) => n > 0, 'Số tiền phải lớn hơn 0'), ref: str(80).default('') })).max(5).default([]),
  receiver: str(80).default(''),
  note: str(200).default(''),
});
/** Làm lại một dòng bánh (hỏng khi giao / khách phản ánh): sinh lệnh mới, chi phí cũ thành hao hụt. */
export const CakeRemakeInput = z.object({ clientKey: str(64).min(1), cakeItemId: str(64).min(1), reason: str(200).min(1, 'Nhập lý do làm lại') });
export const CakeQuery = z.object({
  from: day.optional(), // theo ngày nhận bánh
  to: day.optional(),
  status: z.enum([...CAKE_STATUSES, 'open', 'late']).optional(),
  q: str(60).optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(300),
});
export interface CakeItemDto {
  id: string;
  itemId: string;
  name: string;
  variantId: string | null;
  variantName: string;
  options: { groupName: string; name: string; priceDelta: number }[];
  optionIds: string[];
  unitPrice: number; // giá size + tùy chọn, chốt lúc nhận đơn
  qty: number;
  amount: number;
  inscription: string;
  designNote: string;
  imageId: string | null;
  batches: { id: string; code: string; stage: Stage; qty: number }[];
}
export interface CakePaymentDto {
  id: string;
  kind: 'deposit' | 'balance' | 'refund';
  method: string;
  amount: number;
  ref: string;
  reason: string;
  user: string;
  createdAt: number;
}
export interface CakeEventDto {
  action: string;
  reason: string;
  detail: string;
  user: string;
  createdAt: number;
}
export interface CakeOrderDto {
  id: string;
  code: string;
  channel: CakeChannel;
  status: CakeStatus;
  designStatus: DesignStatus;
  designApprovedAt: number | null;
  version: number;
  customerName: string;
  customerPhone: string;
  pickupAt: number;
  fulfil: Fulfil;
  address: string;
  allergyNote: string;
  note: string;
  items: CakeItemDto[];
  subtotal: number;
  deliveryFee: number;
  discount: number;
  discountReason: string;
  total: number;
  depositRequired: number;
  paid: number; // đã thu − đã hoàn
  forfeited: number; // cọc giữ lại khi hủy
  due: number; // còn phải thu
  late: boolean;
  materialCost: number;
  payments: CakePaymentDto[];
  events: CakeEventDto[];
  createdBy: string;
  createdAt: number;
  readyAt: number | null;
  deliveredAt: number | null;
  cancelReason: string;
}
export interface CakeRowDto {
  id: string;
  code: string;
  status: CakeStatus;
  designStatus: DesignStatus;
  customerName: string;
  customerPhone: string;
  pickupAt: number;
  fulfil: Fulfil;
  summary: string; // tên bánh × số lượng
  total: number;
  paid: number;
  due: number;
  late: boolean;
}

// ---------- báo cáo tiệm bánh
export interface BakeryReportDto {
  from: string;
  to: string;
  production: { name: string; variantName: string; batches: number; qty: number; reworks: number; materialCost: number }[];
  totals: { batches: number; qty: number; reworks: number; materialCost: number };
  cakeOrders: { delivered: number; revenue: number; materialCost: number; profit: number; cancelled: number; forfeited: number; late: number };
  lateOrders: { code: string; customerName: string; pickupAt: number; finishedAt: number | null; lateMinutes: number }[];
  counter: { revenue: number; lotCost: number; profit: number };
  waste: { lotQty: number; lotCost: number; ingredientCost: number };
  cakeCash: { deposit: number; balance: number; refund: number };
}
export interface BakeryTodayDto {
  pickupsToday: number;
  pickupsLate: number;
  waitingDesign: number;
  batchesActive: number;
  lotsExpiring: number;
  lowIngredients: number;
  nextPickups: { id: string; code: string; customerName: string; pickupAt: number; status: CakeStatus }[];
}

/** Cài đặt riêng của tiệm bánh. */
export const BakerySettingsInput = z.object({
  depositPercent: z.coerce.number().int().min(0).max(100).default(30), // cọc mặc định (%)
  requireDesignApproval: z.boolean().default(true),
  requireDeposit: z.boolean().default(true),
});
export type BakerySettingsDto = z.infer<typeof BakerySettingsInput>;
