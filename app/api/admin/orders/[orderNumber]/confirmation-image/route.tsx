import { ImageResponse } from "next/og";
import sharp from "sharp";
import { getAdminSessionStatus, getAdminWorkerToken } from "@/lib/adminAuth";
import { getCatalogApiBase } from "@/lib/catalogApiBase";
import {
  ORDER_ADDRESS_FIELD_LABELS,
  ORDER_CONTACT_FIELD_LABELS,
  ORDER_DELIVERY_FIELD_LABELS,
  getOrderAddressFields,
  getOrderContactFields,
  getOrderDeliveryFields,
  type OrderDisplaySnapshot,
} from "@/lib/orderDisplayFields";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ConfirmationItem = {
  title: string;
  image_url: string | null;
  size: string;
  color: string | null;
  quantity: number;
  unit_price: number;
  line_total: number;
};

type ConfirmationOrder = {
  order_number: string;
  created_at?: string | null;
  customer_name?: string | null;
  email?: string | null;
  phone?: string | null;
  country_name?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  city?: string | null;
  county: string | null;
  postcode?: string | null;
  shipping_method_label?: string | null;
  shipping_estimate?: string | null;
  shipping_fee?: number | null;
  subtotal?: number | null;
  total?: number | null;
  final_total?: number;
  currency?: "GBP" | "EUR" | "USD" | string | null;
  items?: ConfirmationItem[];
};

type RouteContext = { params: Promise<{ orderNumber: string }> };

const MAX_PRODUCT_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_PRODUCT_IMAGE_PIXELS = 30_000_000;

function workerBaseUrl() {
  return getCatalogApiBase();
}

function money(value: unknown, currency: ConfirmationOrder["currency"]) {
  const safeCurrency = currency === "EUR" || currency === "USD" ? currency : "GBP";
  return new Intl.NumberFormat(safeCurrency === "USD" ? "en-US" : "en-GB", {
    style: "currency",
    currency: safeCurrency,
  }).format(Number(value || 0));
}

function formatDate(value?: string | null) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return "Not specified";
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

async function readImageBody(response: Response) {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_PRODUCT_IMAGE_BYTES) {
    await response.body?.cancel();
    return null;
  }

  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_PRODUCT_IMAGE_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes);
}

async function imageSnapshot(url: string | null) {
  if (!url) return null;
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    const contentType = response.headers.get("content-type") || "";
    if (!response.ok || !contentType.toLowerCase().startsWith("image/")) return null;

    const sourceBytes = await readImageBody(response);
    if (!sourceBytes?.byteLength) return null;

    const pngBytes = await sharp(sourceBytes, { failOn: "none", limitInputPixels: MAX_PRODUCT_IMAGE_PIXELS })
      .rotate()
      .resize({ width: 400, height: 400, fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 6 })
      .toBuffer();
    return `data:image/png;base64,${pngBytes.toString("base64")}`;
  } catch {
    return null;
  }
}

async function loadOrder(orderNumber: string): Promise<ConfirmationOrder | null> {
  const baseUrl = workerBaseUrl();
  const secret = getAdminWorkerToken();
  if (!baseUrl || !secret) return null;
  const response = await fetch(`${baseUrl}/admin/orders/${encodeURIComponent(orderNumber)}`, {
    headers: { Accept: "application/json", Authorization: `Bearer ${secret}` },
    cache: "no-store",
  });
  if (!response.ok) return null;
  const payload = await response.json().catch(() => null) as { order?: ConfirmationOrder } | null;
  return payload?.order || null;
}

function confirmationImage(order: ConfirmationOrder, items: ConfirmationItem[], itemImages: Array<string | null>, height: number) {
  const displaySnapshot: OrderDisplaySnapshot = {
    customerName: order.customer_name,
    email: order.email,
    phone: order.phone,
    addressLine1: order.address_line1,
    addressLine2: order.address_line2,
    city: order.city,
    county: order.county,
    postcode: order.postcode,
    countryName: order.country_name,
    shippingMethodLabel: order.shipping_method_label,
    shippingEstimate: order.shipping_estimate,
  };
  const contactFields = getOrderContactFields(displaySnapshot);
  const addressFields = getOrderAddressFields(displaySnapshot);
  const deliveryFields = getOrderDeliveryFields(displaySnapshot);
  const total = order.final_total ?? order.total ?? 0;

  return new ImageResponse(
    (
      <div
        style={{
          background: "#f7f7f3",
          color: "#171714",
          display: "flex",
          flexDirection: "column",
          fontFamily: "Arial, sans-serif",
          fontSize: 24,
          minHeight: "100%",
          padding: "54px 64px",
          width: "100%",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "2px solid #171714", paddingBottom: 28 }}>
          <div style={{ fontSize: 38, fontWeight: 700 }}>CNFans UK</div>
          <div style={{ fontSize: 24, fontWeight: 700, letterSpacing: 2 }}>ORDER CONFIRMATION</div>
        </div>

        <div style={{ display: "flex", gap: 60, padding: "30px 0 20px" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1 }}>
            <div style={{ color: "#6b6b67", fontSize: 18 }}>Order Number</div>
            <div style={{ fontWeight: 700 }}>{order.order_number}</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1 }}>
            <div style={{ color: "#6b6b67", fontSize: 18 }}>Order Date</div>
            <div>{formatDate(order.created_at)}</div>
          </div>
        </div>

        <div style={{ display: "flex", gap: 36, paddingBottom: 22 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, flex: 1 }}>
            <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: 1 }}>CUSTOMER DETAILS</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 20 }}>
              {contactFields.map((field) => <div key={field.key}>{`${ORDER_CONTACT_FIELD_LABELS[field.key]}: ${field.value}`}</div>)}
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, width: 380 }}>
            <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: 1 }}>DELIVERY</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 20 }}>
              {deliveryFields.map((field) => <div key={field.key}>{`${ORDER_DELIVERY_FIELD_LABELS[field.key]}: ${field.value}`}</div>)}
            </div>
          </div>
        </div>

        <div style={{ borderTop: "1px solid #d8d8d1", display: "flex", flexDirection: "column", gap: 12, padding: "18px 0 24px" }}>
          <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: 1 }}>SHIPPING ADDRESS</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 18 }}>
            {addressFields.length > 0 ? addressFields.map((field) => (
              <div key={field.key} style={{ display: "flex", alignItems: "flex-start", gap: 18, lineHeight: 1.4 }}>
                <div style={{ color: "#6b6b67", flex: "0 0 190px" }}>{ORDER_ADDRESS_FIELD_LABELS[field.key]}</div>
                <div style={{ flex: 1, minWidth: 0, wordBreak: "break-word" }}>{field.value}</div>
              </div>
            )) : <div style={{ color: "#6b6b67" }}>Not specified</div>}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: 1 }}>ORDER ITEMS</div>
          {items.length > 0 ? items.map((item, index) => (
            <div key={`${item.title}-${index}`} style={{ display: "flex", gap: 22, borderTop: "1px solid #d8d8d1", padding: "16px 0" }}>
              <div style={{ alignItems: "center", background: "#fff", display: "flex", height: 132, justifyContent: "center", overflow: "hidden", width: 106 }}>
                {itemImages[index] ? <img alt="" src={itemImages[index] as string} style={{ height: "100%", objectFit: "contain", width: "100%" }} /> : <span style={{ color: "#6b6b67", fontSize: 16, textAlign: "center" }}>Image unavailable</span>}
              </div>
              <div style={{ display: "flex", flex: 1, flexDirection: "column", gap: 7 }}>
                <div style={{ fontSize: 23, fontWeight: 700 }}>{item.title}</div>
                <div style={{ color: "#555550", fontSize: 19 }}>{`Size: ${item.size || "Not specified"}`}</div>
                {item.color ? <div style={{ color: "#555550", fontSize: 19 }}>{`Color: ${item.color}`}</div> : null}
                <div style={{ color: "#555550", fontSize: 19 }}>{`Quantity: ${item.quantity || 0}`}</div>
                <div style={{ fontSize: 21, fontWeight: 700 }}>{`Amount: ${money(item.line_total, order.currency)}`}</div>
              </div>
            </div>
          )) : <div style={{ color: "#6b6b67", padding: "16px 0" }}>No items recorded.</div>}
        </div>

        <div style={{ alignSelf: "flex-end", borderTop: "2px solid #171714", display: "flex", flexDirection: "column", gap: 9, marginTop: 18, paddingTop: 18, width: 420 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span>Subtotal</span><span>{money(order.subtotal, order.currency)}</span></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span>Shipping</span><span>{money(order.shipping_fee, order.currency)}</span></div>
          <div style={{ borderTop: "1px solid #171714", display: "flex", fontSize: 28, fontWeight: 700, justifyContent: "space-between", marginTop: 8, paddingTop: 12 }}><span>Total</span><span>{money(total, order.currency)}</span></div>
        </div>

        <div style={{ color: "#555550", fontSize: 18, marginTop: 30 }}>Thank you for your order.</div>
      </div>
    ),
    { width: 1200, height },
  );
}

export async function GET(_request: Request, context: RouteContext) {
  const authStatus = await getAdminSessionStatus();
  if (!authStatus.authenticated) {
    return new Response(
      authStatus.reason === "service_unavailable" ? "Auth service unavailable" : "Unauthorized",
      { status: authStatus.reason === "service_unavailable" ? 503 : 401, headers: { "Cache-Control": "private, no-store, max-age=0" } },
    );
  }
  const { orderNumber } = await context.params;
  const order = await loadOrder(orderNumber);
  if (!order) return new Response("Order not found", { status: 404 });

  const items = Array.isArray(order.items) ? order.items : [];
  const itemImages = await Promise.all(items.map((item) => imageSnapshot(item.image_url)));
  const addressFields = getOrderAddressFields({
    customerName: order.customer_name,
    addressLine1: order.address_line1,
    addressLine2: order.address_line2,
    city: order.city,
    county: order.county,
    postcode: order.postcode,
    countryName: order.country_name,
  });
  const wrappedAddressLines = addressFields.reduce((count, field) => count + Math.max(0, Math.ceil(field.value.length / 95) - 1), 0);
  const height = 1120 + Math.max(0, items.length - 1) * 190 + wrappedAddressLines * 28;

  return confirmationImage(order, items, itemImages, height);
}
