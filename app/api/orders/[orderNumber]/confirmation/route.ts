import { NextResponse } from "next/server";
import { loadAuthorizedOrder, type AuthorizedWorkerOrder } from "@/lib/authorizedOrder";
import { getOrderAccessTokenFromCookieHeader } from "@/lib/orderAccessTokenCookie";
import { computeOrderAmounts } from "@/lib/orderAmounts";

type RouteContext = { params: Promise<{ orderNumber: string }> };

function projectConfirmationOrder(order: AuthorizedWorkerOrder) {
  const amounts = computeOrderAmounts(order);
  return {
    orderNumber: order.order_number,
    status: order.status,
    paymentStage: order.payment_stage,
    subtotal: amounts.subtotal,
    discount: amounts.discount,
    shippingFee: amounts.shippingFee,
    total: amounts.orderTotal,
    paidAmount: amounts.paidAmount,
    remainingBalance: amounts.remainingBalance,
    overpayment: amounts.overpayment,
    currency: amounts.currency,
    shippingMethod: order.shipping_method_label,
    shippingEstimate: order.shipping_estimate,
    lastMileCarrier: order.last_mile_carrier || null,
    customer: order.customer_name && order.address_line1
      ? {
          name: order.customer_name,
          addressLine1: order.address_line1,
          addressLine2: order.address_line2 || null,
          city: order.city || "",
          county: order.county || null,
          postcode: order.postcode || "",
          countryName: order.country_name || "",
        }
      : null,
    items: (order.items || []).map((item) => ({
      productCode: item.product_code,
      title: item.title,
      slug: item.slug,
      image: item.image_url || null,
      size: item.size,
      color: item.color,
      quantity: item.quantity,
      unitPrice: item.unit_price,
      lineTotal: item.line_total,
    })),
  };
}

export async function GET(request: Request, context: RouteContext) {
  const { orderNumber } = await context.params;
  const headerToken = request.headers.get("X-Order-Access-Token") || "";
  const cookieToken = isCanonicalProductionRequest(request)
    ? getOrderAccessTokenFromCookieHeader(request.headers.get("cookie"), orderNumber, "confirmation")
    : "";
  const token = headerToken || cookieToken;
  const result = await loadAuthorizedOrder(orderNumber, token);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ order: projectConfirmationOrder(result.order) }, { headers: { "Cache-Control": "no-store" } });
}

function isCanonicalProductionRequest(request: Request) {
  try {
    const origin = "https://www.cnfans.co.uk";
    const requestUrl = new URL(request.url);
    if (requestUrl.origin !== origin || request.headers.get("host")?.toLowerCase() !== "www.cnfans.co.uk") return false;
    const requestOrigin = request.headers.get("origin");
    return !requestOrigin || requestOrigin === origin;
  } catch {
    return false;
  }
}
