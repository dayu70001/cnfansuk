import {
  computeOrderAmounts,
  fromMinorUnits,
  toMinorUnits,
  type OrderAmountsSummary,
} from "./orderAmounts";
import type { AdminSimpleOrderStatus } from "./adminOrderTypes";

export type ConfirmationItemInput = {
  product_code?: string | null;
  title?: string | null;
  image_url?: string | null;
  size?: string | null;
  color?: string | null;
  quantity?: number | null;
  unit_price?: number | null;
  line_total?: number | null;
};

export type ConfirmationOrderInput = {
  order_number: string;
  created_at?: string | null;
  customer_name?: string | null;
  recipient_name?: string | null;
  email?: string | null;
  phone?: string | null;
  country_code?: string | null;
  country_name?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  county?: string | null;
  postcode?: string | null;
  shipping_method_label?: string | null;
  shipping_estimate?: string | null;
  shipping_fee?: number | null;
  subtotal?: number | null;
  discount?: number | null;
  payment_fee?: number | null;
  total?: number | null;
  final_total?: number | null;
  paid_amount?: number | null;
  status?: string | null;
  payment_confirmed_at?: string | null;
  currency?: "GBP" | "EUR" | "USD" | string | null;
  items?: ConfirmationItemInput[];
};

export type ConfirmationSummaryRow = {
  key: string;
  label: string;
  value: string;
  emphasis?: "hero" | "normal" | "secondary";
  thickDividerBefore?: boolean;
};

export type ConfirmationItemDisplay = {
  title: string;
  productCode: string;
  size: string;
  color: string;
  subInfoLine: string;
  metaLine: string;
  quantity: number;
  unitPriceFormatted: string;
  lineTotalFormatted: string;
  unitBreakdown: string | null;
  imageUrl: string | null;
};

export type ConfirmationPageViewModel = {
  page: number;
  totalPages: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  orderNumber: string;
  dateFormatted: string;
  simpleStatus: AdminSimpleOrderStatus;
  statusLabel: "Awaiting payment" | "Paid" | "Cancelled";
  currency: "GBP" | "EUR" | "USD";
  customerLines: string[];
  addressLines: string[];
  shippingMethodLine: string | null;
  totalQuantity: number;
  totalLineItems: number;
  pageItemStart: number;
  pageItemEnd: number;
  itemsCountLabel: string;
  footerSummaryLabel: string;
  items: ConfirmationItemDisplay[];
  summaryRows: ConfirmationSummaryRow[];
  amounts: OrderAmountsSummary;
  width: number;
  estimatedHeaderHeight: number;
  estimatedCanvasHeight: number;
};

export type ConfirmationViewModel = ConfirmationPageViewModel;

// A3 Canvas & Three-Column Fixed Grid Geometry (1080px PNG, 56px side margins -> 968px content width)
export const CONFIRMATION_PNG_WIDTH = 1080;
export const CONFIRMATION_MARGIN_X = 56;
export const CONFIRMATION_CONTENT_WIDTH = 968;
export const CONFIRMATION_A3_GRID = {
  col1X: 56,
  col1Width: 350,
  col2X: 440,
  col2Width: 320,
  col3X: 794,
  col3Width: 230,
  gap: 34, // 350 + 34 + 320 + 34 + 230 = 968
} as const;
export const CONFIRMATION_TABLE_COLS = {
  productWidth: 484,   // 50%
  sizeWidth: 97,       // 10%
  qtyWidth: 97,        // 10%
  unitPriceWidth: 145, // 15%
  amountWidth: 145,    // 15%
} as const;

export const CONFIRMATION_TARGET_BOTTOM_MARGIN = 44;
export const CONFIRMATION_INTERNAL_CHUNK_SIZE = 6;
export const CONFIRMATION_MAX_ITEMS_SUPPORTED = 80;
export const CONFIRMATION_MAX_STITCHED_HEIGHT = 16_000;

function cleanStr(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower === "undefined" || lower === "null") return "";
  return trimmed;
}

export function resolveConfirmationCurrency(currency?: string | null): "GBP" | "EUR" | "USD" {
  if (currency === "EUR" || currency === "USD" || currency === "GBP") return currency;
  return "GBP";
}

export function formatConfirmationMoney(value: unknown, currency: "GBP" | "EUR" | "USD"): string {
  const safe = fromMinorUnits(toMinorUnits(value));
  return new Intl.NumberFormat(currency === "USD" ? "en-US" : "en-GB", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatConfirmationDateUk(value?: string | null): string {
  const raw = cleanStr(value);
  if (!raw) return "";
  const normalized = raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).formatToParts(parsed);
  const day = parts.find((p) => p.type === "day")?.value || "";
  const month = parts.find((p) => p.type === "month")?.value || "";
  const year = parts.find((p) => p.type === "year")?.value || "";
  return [day, month, year].filter(Boolean).join(" ");
}

function estimateWrappedLines(text: string, charsPerLine: number): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / charsPerLine));
}

function resolveAddressStyle(countryCode: string, countryName: string): "us_ca" | "uk" | "eu" {
  const cc = countryCode.toUpperCase();
  const cn = countryName.toLowerCase();
  if (cc === "US" || cc === "CA" || cn.includes("united states") || cn.includes("canada")) {
    return "us_ca";
  }
  if (cc === "GB" || cc === "UK" || cn.includes("united kingdom")) {
    return "uk";
  }
  return "eu";
}

function formatDeliveryAddressLines(order: ConfirmationOrderInput, customerName: string): string[] {
  const addressLines: string[] = [];
  const recipientName = cleanStr(order.recipient_name);
  if (recipientName && recipientName.toLowerCase() !== customerName.toLowerCase()) {
    addressLines.push(recipientName);
  }

  const line1 = cleanStr(order.address_line1);
  const line2 = cleanStr(order.address_line2);
  const city = cleanStr(order.city);
  const county = cleanStr(order.county);
  const postcode = cleanStr(order.postcode);
  const country = cleanStr(order.country_name);
  const countryCode = cleanStr(order.country_code);
  const style = resolveAddressStyle(countryCode, country);

  if (line1) addressLines.push(line1);
  if (line2) addressLines.push(line2);

  const distinctCounty = county && (!city || county.toLowerCase() !== city.toLowerCase()) ? county : "";

  if (style === "us_ca") {
    // North America: "Boston, MA 02116" / "Toronto, ON M5V 2T6"
    const cityState = [city, distinctCounty].filter(Boolean).join(", ");
    const locality = [cityState, postcode].filter(Boolean).join(" ");
    if (locality) addressLines.push(locality);
  } else if (style === "uk") {
    // UK: "Bristol BS1 4TR" when no distinct county; preserves distinct county without dropping anything
    if (distinctCounty) {
      if (city) addressLines.push(`${city}, ${distinctCounty}`);
      else addressLines.push(distinctCounty);
      if (postcode) addressLines.push(postcode);
    } else {
      const cityPost = [city, postcode].filter(Boolean).join(" ");
      if (cityPost) addressLines.push(cityPost);
    }
  } else {
    // Continental Europe & Rest of World: "10117 Berlin" (+ county line if distinct)
    const postCity = [postcode, city].filter(Boolean).join(" ");
    if (postCity) addressLines.push(postCity);
    if (distinctCounty) addressLines.push(distinctCounty);
  }

  if (country) addressLines.push(country);
  return addressLines;
}

function buildSummaryRows(amounts: OrderAmountsSummary): ConfirmationSummaryRow[] {
  const cur = amounts.currency;
  const rows: ConfirmationSummaryRow[] = [
    { key: "subtotal", label: "Subtotal", value: formatConfirmationMoney(amounts.subtotal, cur), emphasis: "normal" },
    {
      // A3: shipping method lives in top-right column 3; summary uses concise "Shipping" only
      key: "shipping",
      label: "Shipping",
      value: amounts.shippingFeeCents === 0 ? "Free" : formatConfirmationMoney(amounts.shippingFee, cur),
      emphasis: "normal",
    },
  ];

  if (amounts.discountCents > 0) {
    rows.push({
      key: "discount",
      label: "Discount",
      value: `−${formatConfirmationMoney(amounts.discount, cur)}`,
      emphasis: "normal",
    });
  }
  if (amounts.paymentFeeCents > 0) {
    rows.push({
      key: "payment_fee",
      label: "Payment fee",
      value: formatConfirmationMoney(amounts.paymentFee, cur),
      emphasis: "normal",
    });
  }

  // Strictly preserves V2.2.2/V2.2.3 financial state machine (zero change to order math)
  switch (amounts.paymentState) {
    case "unpaid": {
      rows.push({
        key: "total_to_pay",
        label: "Total to pay",
        value: formatConfirmationMoney(amounts.orderTotal, cur),
        emphasis: "hero",
        thickDividerBefore: true,
      });
      break;
    }
    case "paid_full": {
      rows.push({
        key: "order_total",
        label: "Order total",
        value: formatConfirmationMoney(amounts.orderTotal, cur),
        emphasis: "normal",
      });
      rows.push({
        key: "amount_paid",
        label: "Amount paid",
        value: formatConfirmationMoney(amounts.paidAmount ?? amounts.orderTotal, cur),
        emphasis: "hero",
        thickDividerBefore: true,
      });
      break;
    }
    case "paid_unknown_amount": {
      // Historical paid order where exact paid_amount is unknown -> never fabricate!
      rows.push({
        key: "order_total",
        label: "Order total",
        value: formatConfirmationMoney(amounts.orderTotal, cur),
        emphasis: "hero",
        thickDividerBefore: true,
      });
      break;
    }
    case "partial":
    case "underpaid_after_edit": {
      rows.push({
        key: "order_total",
        label: "Order total",
        value: formatConfirmationMoney(amounts.orderTotal, cur),
        emphasis: "normal",
      });
      rows.push({
        key: "amount_paid",
        label: "Amount paid",
        value: formatConfirmationMoney(amounts.paidAmount ?? 0, cur),
        emphasis: "normal",
      });
      rows.push({
        key: "balance_to_pay",
        label: "Balance to pay",
        value: formatConfirmationMoney(amounts.remainingBalance, cur),
        emphasis: "hero",
        thickDividerBefore: true,
      });
      break;
    }
    case "overpaid": {
      rows.push({
        key: "order_total",
        label: "Order total",
        value: formatConfirmationMoney(amounts.orderTotal, cur),
        emphasis: "normal",
      });
      rows.push({
        key: "amount_paid",
        label: "Amount paid",
        value: formatConfirmationMoney(amounts.paidAmount ?? 0, cur),
        emphasis: "normal",
      });
      rows.push({
        key: "overpayment",
        label: "Overpayment",
        value: formatConfirmationMoney(amounts.overpayment, cur),
        emphasis: "hero",
        thickDividerBefore: true,
      });
      break;
    }
    case "cancelled": {
      rows.push({
        key: "order_total",
        label: "Order total",
        value: formatConfirmationMoney(amounts.orderTotal, cur),
        emphasis: "hero",
        thickDividerBefore: true,
      });
      if (amounts.paidAmount !== null && amounts.paidAmount > 0) {
        rows.push({
          key: "amount_paid",
          label: "Amount paid",
          value: formatConfirmationMoney(amounts.paidAmount, cur),
          emphasis: "secondary",
        });
      }
      break;
    }
  }

  return rows;
}

function estimateHeaderSectionHeight(params: {
  customerLines: string[];
  addressLines: string[];
  shippingMethodLine: string | null;
}): number {
  const col1Lines = params.customerLines.reduce((sum, line) => sum + estimateWrappedLines(line, 24), 0);
  const col2Lines = params.addressLines.reduce((sum, line) => sum + estimateWrappedLines(line, 22), 0);
  const col3Lines = params.shippingMethodLine ? estimateWrappedLines(params.shippingMethodLine, 16) : 0;
  const maxDetailLines = Math.max(col1Lines, col2Lines, col3Lines, 1);

  return Math.ceil(
    48 // top padding
    + 88 // brand header + 2px rule
    + 112 // row 1 (order meta) + 1px rule
    + 80 + maxDetailLines * 34 // row 2 (3-col details) + 2px rule
    + 64 // product table header
    + 120, // safe Satori headroom before exact pixel trim
  );
}

function estimatePageCanvasHeight(params: {
  estimatedHeaderHeight: number;
  pageItems: ConfirmationItemDisplay[];
  summaryRows: ConfirmationSummaryRow[];
}): number {
  const itemsHeight = params.pageItems.length === 0
    ? 80
    : params.pageItems.reduce((sum, item) => {
        const titleLines = estimateWrappedLines(item.title, 28);
        const subLines = item.subInfoLine ? estimateWrappedLines(item.subInfoLine, 30) : 0;
        const textHeight = titleLines * 28 + subLines * 24 + 16;
        return sum + Math.max(100, textHeight) + 42;
      }, 0);

  const summaryHeight = 80 + params.summaryRows.reduce(
    (sum, row) => sum + (row.emphasis === "hero" ? 56 : 40) + (row.thickDividerBefore ? 24 : 0),
    0,
  );

  const footerHeight = 96;

  // Generous vertical headroom because route.tsx trims the rendered PNG mathematically to exact content bottom + 44px
  return Math.ceil(params.estimatedHeaderHeight + itemsHeight + summaryHeight + footerHeight + 240);
}

/**
 * Build ONE single complete Order Confirmation model containing ALL order items (V2.2.4 A3).
 * Uses exact 3-column upper/lower alignment, A2 product table & summary/footer layout,
 * never paginates, and reuses computeOrderAmounts() unchanged.
 */
export function buildOrderConfirmationModel(order: ConfirmationOrderInput): ConfirmationViewModel {
  const amounts = computeOrderAmounts(order);
  const currency = amounts.currency;
  const simpleStatus = amounts.simpleStatus;
  const statusLabel: ConfirmationPageViewModel["statusLabel"] =
    simpleStatus === "paid"
      ? "Paid"
      : simpleStatus === "cancelled"
        ? "Cancelled"
        : "Awaiting payment";

  const customerName = cleanStr(order.customer_name);
  const phone = cleanStr(order.phone);
  const email = cleanStr(order.email);
  // A3 Section 7: Customer Details strictly ordered Name -> Phone -> Email (missing omitted)
  const customerLines = [customerName, phone, email].filter(Boolean);

  const addressLines = formatDeliveryAddressLines(order, customerName);
  const shippingMethodLine = cleanStr(order.shipping_method_label) || null;

  const rawItems = Array.isArray(order.items) ? order.items : [];
  const allItems: ConfirmationItemDisplay[] = rawItems.map((item) => {
    const title = cleanStr(item.title) || "Item";
    const productCode = cleanStr(item.product_code);
    const size = cleanStr(item.size);
    const color = cleanStr(item.color);
    const qty = Number.isFinite(Number(item.quantity)) ? Math.max(0, Math.round(Number(item.quantity))) : 0;
    const unitCents = Math.max(0, toMinorUnits(item.unit_price ?? 0));
    const lineCents =
      item.line_total !== null && item.line_total !== undefined && Number.isFinite(Number(item.line_total))
        ? Math.max(0, toMinorUnits(item.line_total))
        : unitCents * qty;

    const subInfoLine = [color, productCode].filter(Boolean).join(" / ");
    const metaParts: string[] = [];
    if (size) metaParts.push(`Size ${size}`);
    if (color) metaParts.push(color);
    metaParts.push(`Qty ${qty}`);

    const unitPriceFormatted = formatConfirmationMoney(fromMinorUnits(unitCents), currency);
    const lineTotalFormatted = formatConfirmationMoney(fromMinorUnits(lineCents), currency);

    return {
      title,
      productCode,
      size: size || "—",
      color,
      subInfoLine,
      metaLine: metaParts.join(" · "),
      quantity: qty,
      unitPriceFormatted,
      lineTotalFormatted,
      unitBreakdown: qty > 1 ? `${qty} × ${unitPriceFormatted}` : null,
      imageUrl: cleanStr(item.image_url) || null,
    };
  });

  const totalQuantity = allItems.reduce((sum, item) => sum + item.quantity, 0);
  const totalLineItems = allItems.length;
  const summaryRows = buildSummaryRows(amounts);
  const orderNumber = cleanStr(order.order_number);
  const dateFormatted = formatConfirmationDateUk(order.created_at);
  const itemsCountLabel = totalQuantity === 1 ? "1 item" : `${totalQuantity} items`;
  const footerSummaryLabel = `${currency} / ${itemsCountLabel}`;

  const estimatedHeaderHeight = estimateHeaderSectionHeight({
    customerLines,
    addressLines,
    shippingMethodLine,
  });

  const estimatedCanvasHeight = estimatePageCanvasHeight({
    estimatedHeaderHeight,
    pageItems: allItems,
    summaryRows,
  });

  return {
    page: 1,
    totalPages: 1,
    isFirstPage: true,
    isLastPage: true,
    orderNumber,
    dateFormatted,
    simpleStatus,
    statusLabel,
    currency,
    customerLines,
    addressLines,
    shippingMethodLine,
    totalQuantity,
    totalLineItems,
    pageItemStart: totalLineItems > 0 ? 1 : 0,
    pageItemEnd: totalLineItems,
    itemsCountLabel,
    footerSummaryLabel,
    items: allItems,
    summaryRows,
    amounts,
    width: CONFIRMATION_PNG_WIDTH,
    estimatedHeaderHeight,
    estimatedCanvasHeight,
  };
}

/**
 * Compatibility helper — always returns the single complete confirmation model as a 1-element array.
 */
export function buildOrderConfirmationPages(order: ConfirmationOrderInput): ConfirmationPageViewModel[] {
  return [buildOrderConfirmationModel(order)];
}
