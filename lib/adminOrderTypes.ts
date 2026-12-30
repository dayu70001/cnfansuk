import type { CurrencyCode } from "./currency";
import type { OrderPaymentStage, RawOrderStatus } from "./orderStatus";

export type AdminSimpleOrderStatus =
  | "pending_payment"
  | "paid"
  | "cancelled";

export type AdminWorkflowStatus =
  | "pending_payment"
  | "pending_shipment"
  | "shipped"
  | "completed"
  | "cancelled";

export type AdminPaymentDisplayStatus =
  | "unpaid"
  | "payment_submitted"
  | "payment_confirmed";

export type AdminOrderStatusFilter = "" | AdminSimpleOrderStatus;
export type AdminOrderSubFilter = "" | "payment_submitted" | "whatsapp_not_clicked";

export type AdminOrderCounts = {
  all: number;
  pending_payment: number;
  paid: number;
  cancelled: number;
  pending_shipment?: number;
  shipped?: number;
  completed?: number;
  payment_submitted?: number;
  whatsapp_not_clicked?: number;
};

export type AdminOrderListRow = {
  id: string;
  order_number: string;
  created_at: string;
  updated_at: string;
  customer_name: string;
  country_code: string;
  country_name: string;
  item_count: number;
  shipping_method_id: string;
  shipping_method_label: string;
  shipping_fee: number;
  subtotal: number;
  discount?: number;
  total: number;
  final_total: number;
  currency: CurrencyCode;
  status: RawOrderStatus;
  simple_status: AdminSimpleOrderStatus;
  status_mapping_note?: string | null;
  workflow_status: AdminWorkflowStatus;
  payment_status: AdminPaymentDisplayStatus;
  payment_stage: OrderPaymentStage;
  whatsapp_clicked: boolean;
  whatsapp_clicked_at: string | null;
  transfer_submitted_at: string | null;
  payment_confirmed_at: string | null;
  shipped_at?: string | null;
  completed_at?: string | null;
  edit_version?: number;
};

export type AdminOrderItemDetail = {
  id: number;
  order_id: string;
  product_code: string;
  title: string;
  slug: string;
  product_url: string;
  image_url: string | null;
  size: string;
  color: string | null;
  quantity: number;
  unit_price: number;
  line_total: number;
  currency: CurrencyCode;
  current_product_exists?: boolean;
  current_product_status?: string | null;
  gallery_count?: number;
};

export type AdminOrderLinkedMedia = {
  asset_id: string;
  order_item_id: number;
  product_code: string;
  order_size_snapshot?: string;
  category_id?: string | null;
  display_name: string;
  media_type: "image" | "video";
  category_name: string | null;
  thumbnail_url: string | null;
  preview_url: string | null;
  original_url: string | null;
  original_mime_type?: string | null;
  created_at: string;
};

export type AdminOrderChangeEvent = {
  event_id: string;
  order_number: string;
  action: string;
  actor: string;
  changed_fields: string[];
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  before_total: number | null;
  after_total: number | null;
  currency: CurrencyCode;
  note: string;
  created_at: string;
};

export type AdminOrderDetail = {
  id: string;
  order_number: string;
  checkout_session_id: string | null;
  created_at: string;
  updated_at: string;
  customer_name: string;
  email: string;
  phone: string;
  preferred_contact: string | null;
  whatsapp: string | null;
  telegram: string | null;
  country_code: string;
  country_name: string;
  address_line1: string;
  address_line2: string | null;
  city: string;
  county: string | null;
  postcode: string;
  shipping_method_id: string;
  shipping_method_label: string;
  shipping_estimate: string;
  shipping_fee: number;
  quoted_shipping_fee: number | null;
  manual_shipping_fee: number | null;
  shipping_fee_is_manual: boolean;
  subtotal: number;
  discount: number;
  total: number;
  currency: CurrencyCode;
  payment_method: string;
  payment_fee: number;
  payment_fee_rate: number;
  final_total: number;
  paid_amount: number | null;
  remaining_balance?: number;
  overpayment_amount?: number;
  paid_amount_unknown?: boolean;
  status: RawOrderStatus;
  simple_status: AdminSimpleOrderStatus;
  status_mapping_note?: string | null;
  workflow_status: AdminWorkflowStatus;
  payment_status: AdminPaymentDisplayStatus;
  payment_stage: OrderPaymentStage;
  payment_page_viewed_at: string | null;
  transfer_submitted_at: string | null;
  whatsapp_clicked_at: string | null;
  payment_confirmed_at: string | null;
  whatsapp_clicked: boolean;
  notes: string;
  tracking_carrier: string;
  tracking_number: string;
  shipped_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  edit_version: number;
  last_mile_carrier: string | null;
  item_count: number;
  items: AdminOrderItemDetail[];
  item_meta?: Record<string, {
    current_product_exists: boolean;
    current_product_status: string | null;
    gallery_count: number;
    category?: string | null;
    subcategory?: string | null;
    fit_case_id?: string | null;
    photo_count?: number;
    measurement_count?: number;
    media_template?: string | null;
  }>;
  linked_media: AdminOrderLinkedMedia[];
  change_events: AdminOrderChangeEvent[];
};

export type AdminOrderGalleryImage = {
  id: string;
  source: "order_item" | "product_image" | "product_media";
  sourceId: number;
  url: string;
  thumbUrl: string;
  label: string;
  group?: string;
};

export const SIMPLE_ORDER_STATUS_LABELS: Record<AdminSimpleOrderStatus, string> = {
  pending_payment: "待付款",
  paid: "已付款",
  cancelled: "已取消",
};

export const WORKFLOW_STATUS_LABELS: Record<AdminWorkflowStatus, string> = {
  pending_payment: "待付款",
  pending_shipment: "待发货",
  shipped: "已发货",
  completed: "已完成",
  cancelled: "已取消",
};

export const PAYMENT_DISPLAY_LABELS: Record<AdminPaymentDisplayStatus, string> = {
  unpaid: "未付款",
  payment_submitted: "已提交转账",
  payment_confirmed: "已确认到账",
};

export const RAW_STATUS_EXTRA_LABELS: Record<RawOrderStatus, string> = {
  pending: "待付款 (pending)",
  awaiting_payment: "等待付款 (awaiting_payment)",
  payment_submitted: "已提交转账 (payment_submitted)",
  payment_confirmed: "已确认到账 (payment_confirmed)",
  confirmed: "已确认 (confirmed)",
  paid: "已付款 (paid)",
  processing: "配货处理中 (processing)",
  shipped: "已发货 (shipped)",
  completed: "已完成 (completed)",
  cancelled: "已取消 (cancelled)",
};

const PAID_RAW_STATUSES = new Set<string>([
  "payment_confirmed",
  "confirmed",
  "paid",
  "processing",
  "shipped",
  "completed",
]);

const KNOWN_UNPAID_RAW_STATUSES = new Set<string>([
  "pending",
  "awaiting_payment",
  "payment_submitted",
]);

/**
 * Derive the simplified 3-state operational status (待付款 / 已付款 / 已取消)
 * from real cancellation and real payment confirmation data without mutating
 * historical database status values. Never fabricates "paid" for unknown states.
 */
export function deriveAdminSimpleOrderStatus(order: {
  status?: string | null;
  payment_confirmed_at?: string | null;
}): { status: AdminSimpleOrderStatus; mappingNote: string | null } {
  const raw = String(order.status || "").trim();
  if (raw === "cancelled") {
    return { status: "cancelled", mappingNote: null };
  }
  if (order.payment_confirmed_at || PAID_RAW_STATUSES.has(raw)) {
    return { status: "paid", mappingNote: null };
  }
  if (!raw || KNOWN_UNPAID_RAW_STATUSES.has(raw)) {
    return { status: "pending_payment", mappingNote: null };
  }
  return {
    status: "pending_payment",
    mappingNote: `异常历史状态(${raw})无确认收款记录，保守映射为待付款`,
  };
}

/**
 * Derive payment status independently from workflow/order status so cancelling
 * or shipping an order never erases or alters its true payment confirmation state.
 */
export function deriveAdminPaymentStatus(order: {
  status?: string | null;
  transfer_submitted_at?: string | null;
  payment_confirmed_at?: string | null;
}): AdminPaymentDisplayStatus {
  const raw = String(order.status || "");
  if (order.payment_confirmed_at || PAID_RAW_STATUSES.has(raw)) {
    return "payment_confirmed";
  }
  if (order.transfer_submitted_at || raw === "payment_submitted") {
    return "payment_submitted";
  }
  return "unpaid";
}

/**
 * Map every real CNFANS raw status + payment confirmation event into the 5
 * UUFINDS-style workflow buckets while preserving raw status fidelity.
 */
export function deriveAdminWorkflowStatus(order: {
  status?: string | null;
  payment_confirmed_at?: string | null;
}): AdminWorkflowStatus {
  const raw = String(order.status || "");
  if (raw === "cancelled") return "cancelled";
  if (raw === "completed") return "completed";
  if (raw === "shipped") return "shipped";
  if (order.payment_confirmed_at || PAID_RAW_STATUSES.has(raw)) {
    return "pending_shipment";
  }
  return "pending_payment";
}

/**
 * Paid, shipped, and completed orders cannot be permanently deleted.
 * Only unpaid orders (including unpaid cancelled orders) may be deleted.
 */
export function canDeleteAdminOrder(order: {
  status?: string | null;
  payment_confirmed_at?: string | null;
}): boolean {
  const payment = deriveAdminPaymentStatus(order);
  const workflow = deriveAdminWorkflowStatus(order);
  if (payment === "payment_confirmed") return false;
  if (workflow === "shipped" || workflow === "completed" || workflow === "pending_shipment") return false;
  return true;
}

/**
 * Shipped, completed, and cancelled orders lock core item & financial edits.
 */
export function canEditAdminOrderCore(order: {
  status?: string | null;
  payment_confirmed_at?: string | null;
}): boolean {
  const workflow = deriveAdminWorkflowStatus(order);
  return workflow === "pending_payment" || workflow === "pending_shipment";
}

export function formatAdminDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function roundOrderMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export const ORDER_CHANGE_ACTION_LABELS: Record<string, string> = {
  edit_order: "编辑订单",
  confirm_payment: "确认收款到账",
  confirm_shipment: "确认发货",
  complete_order: "完成订单",
  cancel_order: "取消订单",
  update_notes_tracking: "更新备注/物流",
};

export const ORDER_FIELD_LABELS: Record<string, string> = {
  items: "商品明细",
  customer_name: "收件人姓名",
  email: "邮箱",
  phone: "联系电话",
  country_code: "配送国家",
  address_line1: "地址 1",
  address_line2: "地址 2",
  city: "城市",
  county: "郡/省/州",
  postcode: "邮编",
  shipping_method_id: "物流方式",
  shipping_fee: "运费",
  discount: "折扣",
  subtotal: "商品小计",
  total: "订单总额",
  final_total: "最终总额",
  notes: "订单备注",
  tracking_carrier: "实际发货物流",
  tracking_number: "物流运单号",
  status: "订单状态",
  payment_confirmed_at: "确认到账时间",
  paid_amount: "实付金额",
  crm_address_sync: "同步 CRM 默认地址",
};
