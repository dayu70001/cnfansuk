import type { CurrencyCode } from "./currency";
import { deriveAdminSimpleOrderStatus, type AdminSimpleOrderStatus } from "./adminOrderTypes";

export type PaymentBreakdownState =
  | "unpaid"
  | "partial"
  | "paid_full"
  | "paid_unknown_amount"
  | "overpaid"
  | "underpaid_after_edit"
  | "cancelled";

export type OrderAmountsInput = {
  subtotal?: number | null;
  shipping_fee?: number | null;
  discount?: number | null;
  payment_fee?: number | null;
  total?: number | null;
  final_total?: number | null;
  paid_amount?: number | null;
  status?: string | null;
  payment_confirmed_at?: string | null;
  currency?: CurrencyCode | string | null;
};

export type OrderAmountsSummary = {
  currency: CurrencyCode;
  simpleStatus: AdminSimpleOrderStatus;
  subtotalCents: number;
  shippingFeeCents: number;
  discountCents: number;
  paymentFeeCents: number;
  orderTotalCents: number;
  paidAmountCents: number | null;
  remainingBalanceCents: number;
  overpaymentCents: number;
  subtotal: number;
  shippingFee: number;
  discount: number;
  paymentFee: number;
  orderTotal: number;
  paidAmount: number | null;
  remainingBalance: number;
  overpayment: number;
  paidAmountUnknown: boolean;
  isPartialPayment: boolean;
  hasOverpayment: boolean;
  hasUnderpaymentAfterPaid: boolean;
  paymentState: PaymentBreakdownState;
};

/**
 * Convert a decimal currency amount into exact integer minor units (pence/cents).
 * Eliminates IEEE-754 floating-point drift across all order math.
 */
export function toMinorUnits(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100);
}

/**
 * Convert integer minor units (pence/cents) back to a clean 2-decimal number.
 */
export function fromMinorUnits(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

/**
 * Compute line subtotal in exact integer minor units: round(unit_price * 100) * quantity.
 */
export function computeLineTotalCents(unitPrice: number, quantity: number): number {
  const unitCents = Math.max(0, toMinorUnits(unitPrice));
  const qty = Number.isFinite(quantity) ? Math.max(0, Math.round(quantity)) : 0;
  return unitCents * qty;
}

/**
 * Compute order totals from exact line items, discount, shipping & payment fee rate
 * strictly in integer minor units.
 */
export function computeDraftOrderTotals(params: {
  items: ReadonlyArray<{ unit_price: number; quantity: number }>;
  discount: number;
  shippingFee: number;
  paymentFeeRate?: number;
}): {
  subtotalCents: number;
  discountCents: number;
  shippingFeeCents: number;
  totalBeforeFeeCents: number;
  paymentFeeCents: number;
  finalTotalCents: number;
  subtotal: number;
  discount: number;
  shippingFee: number;
  total: number;
  paymentFee: number;
  finalTotal: number;
} {
  const subtotalCents = params.items.reduce(
    (sum, item) => sum + computeLineTotalCents(item.unit_price, item.quantity),
    0,
  );
  const rawDiscountCents = Math.max(0, toMinorUnits(params.discount));
  const discountCents = Math.min(rawDiscountCents, subtotalCents);
  const shippingFeeCents = Math.max(0, toMinorUnits(params.shippingFee));
  const totalBeforeFeeCents = Math.max(0, subtotalCents - discountCents + shippingFeeCents);
  const feeRate = Number.isFinite(Number(params.paymentFeeRate)) ? Math.max(0, Number(params.paymentFeeRate)) : 0;
  const paymentFeeCents = feeRate > 0 ? Math.round(totalBeforeFeeCents * feeRate) : 0;
  const finalTotalCents = totalBeforeFeeCents + paymentFeeCents;

  return {
    subtotalCents,
    discountCents,
    shippingFeeCents,
    totalBeforeFeeCents,
    paymentFeeCents,
    finalTotalCents,
    subtotal: fromMinorUnits(subtotalCents),
    discount: fromMinorUnits(discountCents),
    shippingFee: fromMinorUnits(shippingFeeCents),
    total: fromMinorUnits(totalBeforeFeeCents),
    paymentFee: fromMinorUnits(paymentFeeCents),
    finalTotal: fromMinorUnits(finalTotalCents),
  };
}

export function resolveOrderCurrency(currency?: string | null): CurrencyCode {
  if (currency === "EUR" || currency === "USD" || currency === "GBP") return currency;
  return "GBP";
}

/**
 * Single authoritative financial summary for an order.
 * Shared across Worker, Admin Detail, Edit Modal, Confirm Payment Modal,
 * Order Confirmation PNG, and Customer Confirmation page so every surface
 * shows identical subtotal, shipping, discount, order total, paid amount,
 * remaining balance, and overpayment.
 */
export function computeOrderAmounts(order: OrderAmountsInput): OrderAmountsSummary {
  const currency = resolveOrderCurrency(order.currency);
  const { status: simpleStatus } = deriveAdminSimpleOrderStatus({
    status: order.status,
    payment_confirmed_at: order.payment_confirmed_at,
  });

  const subtotalCents = Math.max(0, toMinorUnits(order.subtotal ?? 0));
  const shippingFeeCents = Math.max(0, toMinorUnits(order.shipping_fee ?? 0));
  const discountCents = Math.max(0, toMinorUnits(order.discount ?? 0));
  const paymentFeeCents = Math.max(0, toMinorUnits(order.payment_fee ?? 0));

  const resolvedFinal =
    order.final_total !== null && order.final_total !== undefined && Number.isFinite(Number(order.final_total))
      ? Number(order.final_total)
      : Number(order.total ?? 0);
  const orderTotalCents = Math.max(0, toMinorUnits(resolvedFinal));

  const hasRecordedPaid =
    order.paid_amount !== null
    && order.paid_amount !== undefined
    && Number.isFinite(Number(order.paid_amount));
  const paidAmountCents = hasRecordedPaid ? Math.max(0, toMinorUnits(order.paid_amount)) : null;

  const paidAmountUnknown = simpleStatus === "paid" && paidAmountCents === null;

  let remainingBalanceCents = 0;
  let overpaymentCents = 0;

  if (simpleStatus === "cancelled") {
    remainingBalanceCents = 0;
    overpaymentCents = paidAmountCents !== null && paidAmountCents > orderTotalCents
      ? paidAmountCents - orderTotalCents
      : 0;
  } else if (paidAmountCents !== null) {
    remainingBalanceCents = Math.max(orderTotalCents - paidAmountCents, 0);
    overpaymentCents = Math.max(paidAmountCents - orderTotalCents, 0);
  } else if (simpleStatus === "paid") {
    // Historical paid order without recorded paid_amount: never fabricate 0 or full amount.
    remainingBalanceCents = 0;
    overpaymentCents = 0;
  } else {
    // Unpaid order with no recorded payment yet
    remainingBalanceCents = orderTotalCents;
    overpaymentCents = 0;
  }

  const isPartialPayment =
    simpleStatus === "pending_payment"
    && paidAmountCents !== null
    && paidAmountCents > 0
    && remainingBalanceCents > 0;
  const hasOverpayment = simpleStatus !== "cancelled" && overpaymentCents > 0;
  const hasUnderpaymentAfterPaid =
    simpleStatus === "paid"
    && paidAmountCents !== null
    && remainingBalanceCents > 0;

  let paymentState: PaymentBreakdownState;
  if (simpleStatus === "cancelled") {
    paymentState = "cancelled";
  } else if (hasOverpayment) {
    paymentState = "overpaid";
  } else if (hasUnderpaymentAfterPaid) {
    paymentState = "underpaid_after_edit";
  } else if (paidAmountUnknown) {
    paymentState = "paid_unknown_amount";
  } else if (paidAmountCents !== null && remainingBalanceCents === 0 && (simpleStatus === "paid" || orderTotalCents === 0 || paidAmountCents >= orderTotalCents)) {
    paymentState = "paid_full";
  } else if (isPartialPayment) {
    paymentState = "partial";
  } else {
    paymentState = "unpaid";
  }

  return {
    currency,
    simpleStatus,
    subtotalCents,
    shippingFeeCents,
    discountCents,
    paymentFeeCents,
    orderTotalCents,
    paidAmountCents,
    remainingBalanceCents,
    overpaymentCents,
    subtotal: fromMinorUnits(subtotalCents),
    shippingFee: fromMinorUnits(shippingFeeCents),
    discount: fromMinorUnits(discountCents),
    paymentFee: fromMinorUnits(paymentFeeCents),
    orderTotal: fromMinorUnits(orderTotalCents),
    paidAmount: paidAmountCents !== null ? fromMinorUnits(paidAmountCents) : null,
    remainingBalance: fromMinorUnits(remainingBalanceCents),
    overpayment: fromMinorUnits(overpaymentCents),
    paidAmountUnknown,
    isPartialPayment,
    hasOverpayment,
    hasUnderpaymentAfterPaid,
    paymentState,
  };
}
