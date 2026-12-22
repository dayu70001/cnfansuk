import { NextRequest, NextResponse } from "next/server";
import { getOrderPaymentStage, orderPaymentStageLabel } from "@/lib/orderStatus";
import { getCatalogApiBase } from "@/lib/catalogApiBase";

const TARGET_URL = "http://zxdexpress.com/logistic.html";

function workerBaseUrl() {
  return getCatalogApiBase();
}

interface TrackEvent {
  date: string;
  location: string;
  content: string;
}

interface TrackResult {
  ok: boolean;
  trackingNumber?: string;
  destination?: string;
  status?: string;
  latestStatus?: string;
  latestTime?: string;
  events?: TrackEvent[];
  error?: string;
}

function parseLogisticHtml(html: string): TrackResult {
  // Check if there are any results
  if (
    html.includes("暂无轨迹信息") ||
    html.includes("没有找到") ||
    html.includes("No tracking information")
  ) {
    return { ok: false, error: "No tracking information found." };
  }

  const pageContentMatch = html.match(/id="page-content"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/);
  if (!pageContentMatch) {
    return { ok: false, error: "No tracking information found." };
  }

  const content = pageContentMatch[0];

  // Extract summary row from the first table
  const summaryMatch = content.match(
    /<td[^>]*class="td-bk"[^>]*>([^<]*)<\/td>\s*<td[^>]*class="td-bk"[^>]*>([^<]*)<\/td>\s*<td[^>]*class="td-bk"[^>]*>([^<]*)<\/td>\s*<td[^>]*class="td-bk"[^>]*>([^<]*)<\/td>/
  );

  let trackingNumber = "";
  let destination = "";
  let latestTime = "";
  let latestStatus = "";

  if (summaryMatch) {
    trackingNumber = summaryMatch[1].trim();
    destination = summaryMatch[2].trim();
    latestTime = summaryMatch[3].trim();
    latestStatus = summaryMatch[4].trim();
  }

  // Extract detail events from the second table only
  // The second table has 3 columns (日期, 转运地点, 转运记录)
  // while the first summary table has 4 columns.
  const secondTableMatch = content.match(/<table class="out_order">[\s\S]*?<\/table>/g);
  const events: TrackEvent[] = [];

  if (secondTableMatch && secondTableMatch.length >= 2) {
    const detailTable = secondTableMatch[1];
    const eventRegex =
      /<td[^>]*class="td-bk"[^>]*>([^<]*)<\/td>\s*<td[^>]*class="td-bk"[^>]*>([^<]*)<\/td>\s*<td[^>]*class="td-bk"[^>]*>([^<]*)<\/td>/g;

    let match;
    while ((match = eventRegex.exec(detailTable)) !== null) {
      const date = match[1].trim();
      const location = match[2].trim();
      const record = match[3].trim();
      // Skip header row
      if (date === "日期" || date === "当地时间") continue;
      events.push({ date, location, content: record });
    }
  }

  if (!trackingNumber && events.length === 0) {
    return { ok: false, error: "No tracking information found." };
  }

  return {
    ok: true,
    trackingNumber,
    destination,
    status: latestStatus,
    latestStatus,
    latestTime,
    events,
  };
}

const TRACK_NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };
const trackRateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkTrackRateLimit(request: NextRequest, limit = 30, windowSeconds = 300) {
  const ip = request.headers?.get?.("cf-connecting-ip")?.trim()
    || request.headers?.get?.("x-forwarded-for")?.split(",")[0]?.trim()
    || "";
  if (!ip) return { allowed: true, retryAfter: 0 };
  const nowSec = Math.floor(Date.now() / 1000);
  if (trackRateBuckets.size > 500) {
    for (const [k, v] of trackRateBuckets) {
      if (v.resetAt <= nowSec) trackRateBuckets.delete(k);
    }
  }
  const existing = trackRateBuckets.get(ip);
  if (!existing || existing.resetAt <= nowSec) {
    trackRateBuckets.set(ip, { count: 1, resetAt: nowSec + windowSeconds });
    return { allowed: true, retryAfter: 0 };
  }
  existing.count += 1;
  if (existing.count > limit) {
    return { allowed: false, retryAfter: Math.max(1, existing.resetAt - nowSec) };
  }
  return { allowed: true, retryAfter: 0 };
}

export async function GET(request: NextRequest) {
  const rate = checkTrackRateLimit(request);
  if (!rate.allowed) {
    return NextResponse.json(
      { ok: false, error: "Too many tracking requests. Please try again in a few minutes." },
      { status: 429, headers: { ...TRACK_NO_STORE, "Retry-After": String(rate.retryAfter) } },
    );
  }
  const number = request.nextUrl.searchParams.get("number");

  if (!number || !number.trim()) {
    return NextResponse.json(
      { ok: false, error: "Please enter a tracking number." },
      { status: 400, headers: TRACK_NO_STORE },
    );
  }

  const trimmed = number.trim();
  if (trimmed.length > 80 || !/^[A-Za-z0-9_-]+$/.test(trimmed)) {
    return NextResponse.json(
      { ok: false, error: "Invalid tracking number format." },
      { status: 400, headers: TRACK_NO_STORE },
    );
  }

  try {
    const forwardedIp = request.headers?.get?.("cf-connecting-ip") || request.headers?.get?.("x-forwarded-for");
    // Order numbers are valid trackable references before dispatch. Check the
    // catalogue Worker first so an unpaid/submitted order is not misreported
    // as missing logistics data.
    if (/^CNF-/i.test(trimmed)) {
      const baseUrl = workerBaseUrl();
      const orderResponse = await fetch(`${baseUrl}/orders/${encodeURIComponent(trimmed)}`, {
        cache: "no-store",
        headers: forwardedIp ? { "X-Forwarded-For": forwardedIp } : undefined,
        ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(8_000) } : {}),
      });
      if (orderResponse.status === 429) {
        return NextResponse.json(
          { ok: false, error: "Too many tracking requests. Please try again in a few minutes." },
          { status: 429, headers: TRACK_NO_STORE },
        );
      }
      const orderResult = await orderResponse.json().catch(() => ({})) as {
        order?: { orderNumber?: string; status?: string; paymentStage?: ReturnType<typeof getOrderPaymentStage> };
        error?: string;
      };
      if (orderResponse.ok && orderResult.order?.orderNumber) {
        const stage = orderResult.order.paymentStage || getOrderPaymentStage(orderResult.order);
        const status = orderPaymentStageLabel(stage, "en");
        return NextResponse.json({
          ok: true,
          trackingNumber: orderResult.order.orderNumber,
          status,
          message: stage === "created"
            ? "Your order has been created. Tracking information will be available after dispatch."
            : stage === "awaiting_payment"
              ? "Payment is still due. Tracking information will be available after dispatch."
              : stage === "payment_submitted"
                ? "Your transfer has been submitted. Tracking information will be available after dispatch."
                : stage === "cancelled"
                  ? "This order has been cancelled."
                  : "Payment has been confirmed. Tracking information will be available after dispatch.",
          events: [],
        }, { headers: TRACK_NO_STORE });
      }
      if (orderResponse.status === 404) {
        return NextResponse.json({ ok: false, error: "Order number not found." }, { status: 404, headers: TRACK_NO_STORE });
      }
    }

    const response = await fetch(TARGET_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "text/html,application/xhtml+xml",
        Referer: "http://zxdexpress.com/logistic.html",
      },
      body: new URLSearchParams({ numbers: trimmed }).toString(),
      ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(8_000) } : {}),
    });

    if (!response.ok) {
      return NextResponse.json(
        { ok: false, error: "Tracking service unavailable. Please try again later." },
        { status: 502, headers: TRACK_NO_STORE },
      );
    }

    const html = (await response.text()).slice(0, 512_000);
    const result = parseLogisticHtml(html);

    if (!result.ok) {
      return NextResponse.json(result, { status: 404, headers: TRACK_NO_STORE });
    }

    return NextResponse.json(result, { headers: TRACK_NO_STORE });
  } catch {
    return NextResponse.json(
      { ok: false, error: "Network error. Please try again later." },
      { status: 500, headers: TRACK_NO_STORE },
    );
  }
}
