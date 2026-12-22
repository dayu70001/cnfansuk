import { isIP } from "node:net";
import { NextResponse } from "next/server";
import { getAdminWorkerToken } from "@/lib/adminAuth";
import { getCatalogApiBase } from "@/lib/catalogApiBase";
import { consumeFixedWindowRateLimit, isUsableUkPostcodeQuery, mapIdealPostcodeResults, normalizeUkPostcode } from "@/lib/ukPostcodeLookup.mjs";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const responseHeaders = {
  "Cache-Control": "private, no-store, max-age=0, must-revalidate",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
};
const LOOKUPS_PER_MINUTE = 5;
const MAX_PAGE = 99;
const processRateBuckets = new Map<string, { window: number; count: number }>();

export async function POST(request: Request) {
  if (!isSameOriginBrowserRequest(request)) return json({ error: "Address lookup request is not allowed." }, 403);

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 2_048) return json({ error: "The postcode request is too large." }, 413);

  let payload: unknown;
  try {
    const body = await readLimitedBody(request, 2_048);
    if (body === null) return json({ error: "The postcode request is too large." }, 413);
    payload = JSON.parse(body);
  } catch {
    return json({ error: "Enter a postcode and try again." }, 400);
  }

  if (!isRecord(payload) || typeof payload.postcode !== "string") {
    return json({ error: "Enter a valid UK postcode." }, 400);
  }
  const postcode = normalizeUkPostcode(payload.postcode);
  if (!isUsableUkPostcodeQuery(postcode)) return json({ error: "Enter a valid UK postcode." }, 400);
  const page = payload.page === undefined ? 0 : payload.page;
  if (typeof page !== "number" || !Number.isInteger(page) || page < 0 || page > MAX_PAGE) {
    return json({ error: "The address result page is invalid." }, 400);
  }

  const rateLimit = await consumeUkPostcodeRateLimit(request);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "Too many address searches. Please wait a moment or enter your address manually." },
      { status: 429, headers: { ...responseHeaders, "Retry-After": String(rateLimit.retryAfter) } },
    );
  }

  const apiKey = process.env.IDEAL_POSTCODES_API_KEY?.trim();
  if (!apiKey) return json({ error: "Address lookup is temporarily unavailable. Enter your address manually." }, 503);

  const url = new URL(`https://api.ideal-postcodes.co.uk/v1/postcodes/${encodeURIComponent(postcode)}`);
  url.searchParams.set("context", "GBR");
  url.searchParams.set("page", String(page));
  url.searchParams.set("filter", "id,line_1,line_2,line_3,post_town,postcode,country_iso_2,county");

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `api_key="${apiKey}"`,
      },
      cache: "no-store",
      ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(8_000) } : {}),
    });
    const responseLength = Number(response.headers.get("content-length") || 0);
    if (responseLength > 1_048_576) {
      return json({ error: "Address lookup is temporarily unavailable. Please enter your address manually." }, 502);
    }
    const responseText = await readLimitedBody(response, 1_048_576);
    if (responseText === null) {
      return json({ error: "Address lookup is temporarily unavailable. Please enter your address manually." }, 502);
    }
    let body: unknown;
    try {
      body = JSON.parse(responseText) as unknown;
    } catch {
      return json({ error: "Address lookup is temporarily unavailable. Please enter your address manually." }, 502);
    }
    if (isRecord(body) && body.code === 4040) {
      return json({ error: "We couldn’t find this postcode. Please check it or enter your address manually." }, 404);
    }
    if (isRecord(body) && [4020, 4021, 4026].includes(Number(body.code))) {
      return json({ error: "Address lookup is temporarily unavailable. Please enter your address manually." }, 503);
    }
    if (!response.ok) {
      return json({ error: "Address lookup is temporarily unavailable. Please enter your address manually." }, 502);
    }

    const mapped = mapIdealPostcodeResults(body);
    if (!mapped.ok || mapped.page !== page) {
      return json({ error: "Address lookup is temporarily unavailable. Please enter your address manually." }, 502);
    }
    return json({ result: mapped.result, page: mapped.page, limit: mapped.limit, total: mapped.total }, 200);
  } catch {
    return json({ error: "Address lookup is temporarily unavailable. Please enter your address manually." }, 502);
  }
}

function extractClientIpKey(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim() || "";
  if (isIP(cfIp)) return cfIp;
  const vercelHeader = request.headers.get("x-vercel-forwarded-for") || "";
  const vercelCandidate = vercelHeader.split(",").at(-1)?.trim() || "";
  if (isIP(vercelCandidate)) return vercelCandidate;
  const forwardedHeader = request.headers.get("x-forwarded-for") || "";
  const forwardedCandidate = forwardedHeader.split(",")[0]?.trim() || "";
  if (isIP(forwardedCandidate)) return forwardedCandidate;
  return process.env.NODE_ENV !== "production" ? "local-preview" : "unknown-client";
}

function consumeBestEffortRateLimit(request: Request, key = extractClientIpKey(request)) {
  const now = Date.now();
  const minute = Math.floor(now / 60_000);
  if (!key) return { allowed: true, retryAfter: 0 };

  if (processRateBuckets.size > 2_000) {
    for (const [bucketKey, bucket] of processRateBuckets) {
      if (bucket.window < minute - 1) processRateBuckets.delete(bucketKey);
    }
  }
  return consumeFixedWindowRateLimit(processRateBuckets, key, now, LOOKUPS_PER_MINUTE);
}

async function consumeDistributedRateLimit(subject: string): Promise<{ allowed: boolean; retryAfter: number } | null> {
  const workerToken = getAdminWorkerToken();
  if (!workerToken) return null;
  let baseUrl = "";
  try {
    baseUrl = getCatalogApiBase();
  } catch {
    return null;
  }
  if (!baseUrl) return null;
  try {
    const response = await fetch(`${baseUrl}/admin/auth/rate-limit`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${workerToken}`,
      },
      body: JSON.stringify({
        scope: "uk_postcode_lookup",
        subject,
        limit: LOOKUPS_PER_MINUTE,
        windowSeconds: 60,
      }),
      cache: "no-store",
      ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(1_500) } : {}),
    });
    if (response.status === 429) {
      const data = await response.json().catch(() => null) as { retryAfterSeconds?: unknown } | null;
      return { allowed: false, retryAfter: Math.max(1, Number(data?.retryAfterSeconds || 60)) };
    }
    if (response.ok) {
      const data = await response.json().catch(() => null) as { allowed?: unknown; retryAfterSeconds?: unknown } | null;
      if (data && typeof data.allowed === "boolean") {
        return { allowed: data.allowed, retryAfter: Math.max(0, Number(data.retryAfterSeconds || 0)) };
      }
    }
  } catch {
    // Fall back to in-process rate limiter when Worker throttle endpoint is briefly unreachable.
  }
  return null;
}

async function consumeUkPostcodeRateLimit(request: Request) {
  const clientKey = extractClientIpKey(request);
  const localCheck = consumeBestEffortRateLimit(request, clientKey);
  if (!localCheck.allowed) return localCheck;
  const distributed = await consumeDistributedRateLimit(clientKey);
  if (distributed && !distributed.allowed) return distributed;
  return localCheck;
}

function json(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, { status, headers: responseHeaders });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function matchesRequestHost(rawUrl: string, request: Request): boolean {
  const host = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "").split(",")[0]?.trim();
  if (!host) return false;
  try {
    return new URL(rawUrl).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

function isSameOriginBrowserRequest(request: Request) {
  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) return false;

  if ((request.headers.get("sec-fetch-site") || "").toLowerCase() === "cross-site") return false;
  const secFetchSite = (request.headers.get("sec-fetch-site") || "").toLowerCase();

  const origin = request.headers.get("origin");
  if (origin) return matchesRequestHost(origin, request);

  const referer = request.headers.get("referer");
  if (referer) return matchesRequestHost(referer, request);

  if (secFetchSite === "same-origin") return true;
  return process.env.NODE_ENV !== "production";
}

async function readLimitedBody(source: { body: ReadableStream<Uint8Array> | null }, maxBytes: number): Promise<string | null> {
  if (!source.body) return "";
  const reader = source.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(joined);
}
