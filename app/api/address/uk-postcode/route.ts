import { isIP } from "node:net";
import { NextResponse } from "next/server";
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

  const rateLimit = consumeBestEffortRateLimit(request);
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
      signal: AbortSignal.timeout(8_000),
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

function consumeBestEffortRateLimit(request: Request) {
  const now = Date.now();
  const minute = Math.floor(now / 60_000);
  const headerValue = request.headers.get("x-vercel-forwarded-for") || request.headers.get("x-forwarded-for") || "";
  const candidateIp = headerValue.split(",").at(-1)?.trim() || "";
  const localRequest = process.env.NODE_ENV !== "production";
  const key = isIP(candidateIp) ? candidateIp : localRequest ? "local-preview" : "";
  if (!key) return { allowed: true, retryAfter: 0 };

  if (processRateBuckets.size > 2_000) {
    for (const [bucketKey, bucket] of processRateBuckets) {
      if (bucket.window < minute - 1) processRateBuckets.delete(bucketKey);
    }
  }
  return consumeFixedWindowRateLimit(processRateBuckets, key, now, LOOKUPS_PER_MINUTE);
}

function json(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, { status, headers: responseHeaders });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isSameOriginBrowserRequest(request: Request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const host = request.headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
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
