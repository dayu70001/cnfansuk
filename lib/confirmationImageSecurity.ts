/**
 * Security validation & safe fetching for order confirmation PNG product thumbnails.
 *
 * Production policy:
 * - Strictly HTTPS only, default port (443), no embedded credentials.
 * - Strict hostname allowlist covering all real CNFans product/media origins
 *   (verified across production D1: 100% of product_images & order_items use img.cnfans.co.uk).
 * - Blocks all loopback, private, link-local, metadata, and non-public IP addresses.
 * - Re-validates every redirect target (max 2 hops) and never forwards cookies or auth headers.
 * - Enforces raster image Content-Type allowlist (rejects SVG/HTML/etc.), 8 MiB streaming byte cap,
 *   and per-request timeout.
 *
 * Isolated local QA adapter:
 * - Never active on Vercel Production (VERCEL_ENV === "production").
 * - Only permits the exact configured loopback CATALOG_API_BASE origin when
 *   CNFANS_LOCAL_QA_PREVIEW === "1" or (NODE_ENV !== "production" && LOCAL_CATALOG_ISOLATION === "true").
 */

export const MAX_PRODUCT_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_PRODUCT_IMAGE_PIXELS = 30_000_000;
export const PER_IMAGE_FETCH_TIMEOUT_MS = 6_000;
export const TOTAL_IMAGE_FETCH_BUDGET_MS = 25_000;
export const MAX_IMAGE_REDIRECTS = 2;

export const ALLOWED_RASTER_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/gif",
]);

export const ALLOWED_SHARP_FORMATS = new Set([
  "jpeg",
  "png",
  "webp",
  "avif",
  "gif",
]);

const DEFAULT_ALLOWED_PRODUCTION_HOSTS = [
  "img.cnfans.co.uk",
  "www.cnfans.co.uk",
  "cnfans.co.uk",
];

export type ImageSecurityEnv = {
  NODE_ENV?: string;
  VERCEL_ENV?: string;
  CNFANS_LOCAL_QA_PREVIEW?: string;
  LOCAL_CATALOG_ISOLATION?: string;
  CATALOG_API_BASE?: string;
  NEXT_PUBLIC_CATALOG_API_BASE?: string;
  CONFIRMATION_IMAGE_ALLOWED_HOSTS?: string;
};

export type ImageUrlValidationResult =
  | { allowed: true; normalizedUrl: string; isLocalIsolatedAdapter: boolean }
  | { allowed: false; reason: string };

function normalizeHost(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
  const parts = host.split(".").map((segment) => Number(segment));
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return [parts[0], parts[1], parts[2], parts[3]];
}

export function isPrivateOrNonPublicHost(rawHostname: string): boolean {
  const host = normalizeHost(rawHostname);
  if (!host) return true;

  if (
    host === "localhost"
    || host.endsWith(".localhost")
    || host.endsWith(".local")
    || host.endsWith(".internal")
    || host.endsWith(".home.arpa")
    || host === "metadata.google.internal"
  ) {
    return true;
  }

  // Block integer / hex / octal single-token IP obfuscations (e.g. 2130706433, 0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) {
    return true;
  }

  const ipv4 = parseIpv4Octets(host);
  if (ipv4) {
    const [a, b] = ipv4;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 0 && ipv4[2] === 0) return true; // 192.0.0.0/24
    if (a === 192 && b === 0 && ipv4[2] === 2) return true; // TEST-NET-1
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  // Any IPv6 literal (contains ':')
  if (host.includes(":")) {
    if (
      host === "::"
      || host === "::1"
      || host.startsWith("fc")
      || host.startsWith("fd")
      || host.startsWith("fe8")
      || host.startsWith("fe9")
      || host.startsWith("fea")
      || host.startsWith("feb")
      || host.startsWith("ff")
      || host.startsWith("::ffff:")
    ) {
      return true;
    }
    // Block all raw IPv6 literals by default (production uses named HTTPS allowlist domains)
    return true;
  }

  return false;
}

function getAllowedLocalAdapterOrigin(env: ImageSecurityEnv): string | null {
  if (env.VERCEL_ENV === "production") return null;

  const localAdapterEnabled =
    env.CNFANS_LOCAL_QA_PREVIEW === "1"
    || (env.NODE_ENV !== "production" && env.LOCAL_CATALOG_ISOLATION === "true");
  if (!localAdapterEnabled) return null;

  const candidateBase = (env.CATALOG_API_BASE || env.NEXT_PUBLIC_CATALOG_API_BASE || "").trim();
  if (!candidateBase) return null;

  try {
    const parsed = new URL(candidateBase);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = normalizeHost(parsed.hostname);
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getAllowedProductionImageHosts(env: ImageSecurityEnv = process.env): Set<string> {
  const hosts = new Set<string>(DEFAULT_ALLOWED_PRODUCTION_HOSTS);

  const extra = (env.CONFIRMATION_IMAGE_ALLOWED_HOSTS || "")
    .split(",")
    .map((entry) => normalizeHost(entry))
    .filter((entry) => Boolean(entry) && !isPrivateOrNonPublicHost(entry));
  for (const host of extra) {
    hosts.add(host);
  }

  // Also allow the configured HTTPS public catalog API host (e.g. workers.dev) if non-private
  const apiBase = (env.CATALOG_API_BASE || env.NEXT_PUBLIC_CATALOG_API_BASE || "").trim();
  if (apiBase) {
    try {
      const parsed = new URL(apiBase);
      const host = normalizeHost(parsed.hostname);
      if (parsed.protocol === "https:" && !isPrivateOrNonPublicHost(host)) {
        hosts.add(host);
      }
    } catch {
      // Ignore malformed env value
    }
  }

  return hosts;
}

export function validateConfirmationImageUrl(
  rawUrl: string | null | undefined,
  env: ImageSecurityEnv = process.env,
): ImageUrlValidationResult {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { allowed: false, reason: "empty_url" };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    return { allowed: false, reason: "invalid_length" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { allowed: false, reason: "malformed_url" };
  }

  if (parsed.username || parsed.password) {
    return { allowed: false, reason: "credentials_disallowed" };
  }

  const host = normalizeHost(parsed.hostname);

  // Explicit isolated local QA adapter: ONLY exact configured loopback worker origin
  const allowedLocalOrigin = getAllowedLocalAdapterOrigin(env);
  if (allowedLocalOrigin && parsed.origin === allowedLocalOrigin) {
    return {
      allowed: true,
      normalizedUrl: parsed.toString(),
      isLocalIsolatedAdapter: true,
    };
  }

  // Production policy: strictly HTTPS, default port, non-private, allowlisted host
  if (parsed.protocol !== "https:") {
    return { allowed: false, reason: "protocol_not_https" };
  }
  if (parsed.port && parsed.port !== "443") {
    return { allowed: false, reason: "non_standard_port" };
  }
  if (isPrivateOrNonPublicHost(host)) {
    return { allowed: false, reason: "private_or_non_public_host" };
  }

  const allowedHosts = getAllowedProductionImageHosts(env);
  if (!allowedHosts.has(host)) {
    return { allowed: false, reason: "host_not_allowlisted" };
  }

  return {
    allowed: true,
    normalizedUrl: parsed.toString(),
    isLocalIsolatedAdapter: false,
  };
}

export function isAllowedImageContentType(headerValue: string | null): boolean {
  if (!headerValue) return false;
  const mime = headerValue.split(";")[0]?.trim().toLowerCase() || "";
  return ALLOWED_RASTER_CONTENT_TYPES.has(mime);
}

async function readBoundedImageBody(response: Response, maxBytes: number): Promise<Buffer | null> {
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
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
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  return totalBytes > 0 ? Buffer.concat(chunks, totalBytes) : null;
}

export type SafeImageFetchOptions = {
  env?: ImageSecurityEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
};

/**
 * Fetch an image safely with strict allowlist validation, manual redirect re-validation,
 * zero admin cookies/auth headers, Content-Type verification, and bounded streaming download.
 */
export async function fetchValidatedImageBytes(
  rawUrl: string | null | undefined,
  options: SafeImageFetchOptions = {},
): Promise<Buffer | null> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = Math.max(250, options.timeoutMs ?? PER_IMAGE_FETCH_TIMEOUT_MS);
  const maxBytes = options.maxBytes ?? MAX_PRODUCT_IMAGE_BYTES;
  const maxRedirects = options.maxRedirects ?? MAX_IMAGE_REDIRECTS;

  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const check = validateConfirmationImageUrl(currentUrl, env);
    if (!check.allowed) {
      return null;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetchImpl(check.normalizedUrl, {
        method: "GET",
        cache: "no-store",
        redirect: "manual",
        credentials: "omit",
        headers: {
          Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif",
        },
        signal: controller.signal,
      });
    } catch {
      clearTimeout(timer);
      return null;
    }

    // Re-validate redirects explicitly against the same allowlist & SSRF rules
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      clearTimeout(timer);
      if (!location || hop === maxRedirects) {
        return null;
      }
      try {
        currentUrl = new URL(location, check.normalizedUrl).toString();
      } catch {
        return null;
      }
      continue;
    }

    if (!response.ok || !isAllowedImageContentType(response.headers.get("content-type"))) {
      await response.body?.cancel().catch(() => {});
      clearTimeout(timer);
      return null;
    }

    try {
      return await readBoundedImageBody(response, maxBytes);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}
