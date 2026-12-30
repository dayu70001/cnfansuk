import "server-only";

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getCatalogApiBase, isSafeMediaLibraryPreviewConfig } from "@/lib/catalogApiBase";

export const ADMIN_SESSION_COOKIE = "cnfans_admin_session";
export const ADMIN_SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours
export const ADMIN_SESSION_JTI_HEADER = "X-Admin-Session-Jti";
export const ADMIN_SESSION_VERIFIED_HEADER = "X-Admin-Session-Verified";
export const ADMIN_SESSION_STATUS_HEADER = "X-Admin-Session-Status";

const ADMIN_SESSION_VERSION = "v2";
const ADMIN_SESSION_DOMAIN = "cnfans-admin-session-v2";

// Local process revocation cache (supplements distributed D1 revocation so
// same-instance logout takes effect immediately even if network is slow).
const localRevokedJtis = new Map<string, number>();
// In-flight single-flight deduplication for concurrent identical jti checks
// (zero cross-request stale caching; entry is removed immediately on settle).
const inFlightRevocationChecks = new Map<string, Promise<AdminSessionRevocationState>>();
// Local fallback rate-limit buckets if Worker rate-limit endpoint is unavailable.
const localLoginRateBuckets = new Map<string, { count: number; resetAt: number }>();

function pruneLocalMaps(nowSec = Math.floor(Date.now() / 1000)) {
  if (localRevokedJtis.size > 500) {
    for (const [jti, exp] of localRevokedJtis) {
      if (exp < nowSec) localRevokedJtis.delete(jti);
    }
  }
  if (localLoginRateBuckets.size > 500) {
    for (const [key, bucket] of localLoginRateBuckets) {
      if (bucket.resetAt <= nowSec) localLoginRateBuckets.delete(key);
    }
  }
}

function mediaLibraryPreviewIsNotIsolated() {
  return process.env.VERCEL_ENV === "preview"
    && process.env.VERCEL_GIT_COMMIT_REF === "feature/media-library"
    && !isSafeMediaLibraryPreviewConfig(process.env);
}

export function getAdminLoginSecret() {
  if (mediaLibraryPreviewIsNotIsolated()) return "";
  return process.env.ADMIN_PASSWORD?.trim() || process.env.ADMIN_TOKEN?.trim() || "";
}

export function getAdminWorkerToken() {
  if (mediaLibraryPreviewIsNotIsolated()) return "";
  return process.env.ADMIN_TOKEN?.trim() || process.env.ADMIN_PASSWORD?.trim() || "";
}

function signAdminSessionPayload(secret: string, expiresAtSec: number, jti: string): string {
  return createHmac("sha256", secret)
    .update(`${ADMIN_SESSION_DOMAIN}:${expiresAtSec}.${jti}`)
    .digest("hex");
}

export type ParsedAdminSession = {
  version: string;
  expiresAt: number;
  jti: string;
  signature: string;
};

export function parseAdminSessionToken(token: string): ParsedAdminSession | null {
  const parts = String(token || "").trim().split(".");
  if (parts.length !== 4) return null;
  const [version, expRaw, jti, signature] = parts;
  if (version !== ADMIN_SESSION_VERSION) return null;
  if (!/^\d{9,12}$/.test(expRaw)) return null;
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(jti)) return null;
  if (!/^[a-f0-9]{64}$/.test(signature)) return null;
  const expiresAt = Number(expRaw);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= 0) return null;
  return { version, expiresAt, jti, signature };
}

export function createAdminSessionValue(
  secret: string,
  nowMs = Date.now(),
  ttlSeconds = ADMIN_SESSION_TTL_SECONDS,
  jti = randomBytes(16).toString("hex"),
) {
  const expiresAtSec = Math.floor(nowMs / 1000) + ttlSeconds;
  const signature = signAdminSessionPayload(secret, expiresAtSec, jti);
  return `${ADMIN_SESSION_VERSION}.${expiresAtSec}.${jti}.${signature}`;
}

export function safeEqualText(left: string, right: string) {
  const leftHash = createHash("sha256").update(left).digest();
  const rightHash = createHash("sha256").update(right).digest();
  return timingSafeEqual(leftHash, rightHash);
}

export function verifyAdminSessionToken(
  token: string,
  secret: string,
  nowMs = Date.now(),
): ParsedAdminSession | null {
  if (!token || !secret) return null;
  const parsed = parseAdminSessionToken(token);
  if (!parsed) return null;
  const nowSec = Math.floor(nowMs / 1000);
  if (parsed.expiresAt <= nowSec) return null;
  const expectedSig = signAdminSessionPayload(secret, parsed.expiresAt, parsed.jti);
  if (!safeEqualText(parsed.signature, expectedSig)) return null;
  return parsed;
}

export function isLocallyRevokedSession(jti: string, nowMs = Date.now()): boolean {
  const nowSec = Math.floor(nowMs / 1000);
  const exp = localRevokedJtis.get(jti);
  if (exp === undefined) return false;
  if (exp < nowSec) {
    localRevokedJtis.delete(jti);
    return false;
  }
  return true;
}

export type AdminSessionRevocationState = "active" | "revoked" | "unavailable";

export type AdminSessionStatus = {
  authenticated: boolean;
  reason: "ok" | "unauthenticated" | "revoked" | "service_unavailable";
};

export type AdminSessionRevocationResult = {
  localRevoked: boolean;
  remoteRevoked: boolean;
};

async function checkSessionRevocationOnWorker(jti: string): Promise<AdminSessionRevocationState> {
  const existing = inFlightRevocationChecks.get(jti);
  if (existing) return existing;

  const checkPromise = (async (): Promise<AdminSessionRevocationState> => {
    const workerToken = getAdminWorkerToken();
    if (!workerToken) return "unavailable";
    let baseUrl = "";
    try {
      baseUrl = getCatalogApiBase();
    } catch {
      return "unavailable";
    }
    if (!baseUrl) return "unavailable";
    try {
      const response = await fetch(`${baseUrl}/admin/sessions/revoked/${encodeURIComponent(jti)}`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${workerToken}`,
        },
        cache: "no-store",
        ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(3000) } : {}),
      });
      if (!response.ok) return "unavailable";
      const data = await response.json().catch(() => null) as { revoked?: unknown } | null;
      if (!data || typeof data.revoked !== "boolean") return "unavailable";
      return data.revoked ? "revoked" : "active";
    } catch {
      return "unavailable";
    }
  })().finally(() => {
    if (inFlightRevocationChecks.get(jti) === checkPromise) {
      inFlightRevocationChecks.delete(jti);
    }
  });

  inFlightRevocationChecks.set(jti, checkPromise);
  return checkPromise;
}

export async function revokeAdminSessionToken(token: string): Promise<AdminSessionRevocationResult> {
  const secret = getAdminLoginSecret();
  const parsed = verifyAdminSessionToken(token, secret);
  if (!parsed) return { localRevoked: false, remoteRevoked: true };
  pruneLocalMaps();
  localRevokedJtis.set(parsed.jti, parsed.expiresAt);
  inFlightRevocationChecks.delete(parsed.jti);

  const workerToken = getAdminWorkerToken();
  if (!workerToken) return { localRevoked: true, remoteRevoked: false };
  let baseUrl = "";
  try {
    baseUrl = getCatalogApiBase();
  } catch {
    return { localRevoked: true, remoteRevoked: false };
  }
  if (!baseUrl) return { localRevoked: true, remoteRevoked: false };
  try {
    const response = await fetch(`${baseUrl}/admin/sessions/revoke`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${workerToken}`,
      },
      body: JSON.stringify({ jti: parsed.jti, expiresAt: parsed.expiresAt }),
      cache: "no-store",
      ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(3000) } : {}),
    });
    if (!response.ok) return { localRevoked: true, remoteRevoked: false };
    const data = await response.json().catch(() => null) as { ok?: unknown; revoked?: unknown } | null;
    return {
      localRevoked: true,
      remoteRevoked: Boolean(data && (data.ok === true || data.revoked === true)),
    };
  } catch {
    return { localRevoked: true, remoteRevoked: false };
  }
}

export async function checkAdminLoginRateLimit(
  clientIp: string,
  limit = 10,
  windowSeconds = 900,
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const subject = clientIp || "unknown";
  const nowSec = Math.floor(Date.now() / 1000);
  pruneLocalMaps(nowSec);

  const workerToken = getAdminWorkerToken();
  if (workerToken) {
    try {
      const baseUrl = getCatalogApiBase();
      const response = await fetch(`${baseUrl}/admin/auth/rate-limit`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: `Bearer ${workerToken}`,
        },
        body: JSON.stringify({ scope: "admin_login", subject, limit, windowSeconds }),
        cache: "no-store",
        ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(3000) } : {}),
      });
      if (response.status === 429) {
        const data = await response.json().catch(() => null) as { retryAfterSeconds?: number } | null;
        return { allowed: false, retryAfterSeconds: Number(data?.retryAfterSeconds || 60) };
      }
      if (response.ok) {
        const data = await response.json().catch(() => null) as { allowed?: boolean; retryAfterSeconds?: number } | null;
        if (data && typeof data.allowed === "boolean") {
          return { allowed: data.allowed, retryAfterSeconds: Number(data.retryAfterSeconds || 0) };
        }
      }
    } catch {
      // Fall through to local per-instance bucket so brute-force is still throttled.
    }
  }

  const key = `admin_login:${subject}`;
  const existing = localLoginRateBuckets.get(key);
  if (!existing || existing.resetAt <= nowSec) {
    localLoginRateBuckets.set(key, { count: 1, resetAt: nowSec + windowSeconds });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  existing.count += 1;
  if (existing.count > limit) {
    return { allowed: false, retryAfterSeconds: Math.max(1, existing.resetAt - nowSec) };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function getAdminCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

export type LocalAdminSessionCheck =
  | { ok: true; parsed: ParsedAdminSession }
  | { ok: false; reason: "unauthenticated" | "revoked" };

export async function verifyAdminSessionCookieLocally(): Promise<LocalAdminSessionCheck> {
  const secret = getAdminLoginSecret();
  if (!secret) return { ok: false, reason: "unauthenticated" };
  const session = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value || "";
  const parsed = verifyAdminSessionToken(session, secret);
  if (!parsed) return { ok: false, reason: "unauthenticated" };
  if (isLocallyRevokedSession(parsed.jti)) return { ok: false, reason: "revoked" };
  return { ok: true, parsed };
}

export type AdminWorkerFetchResult = {
  authStatus: AdminSessionStatus;
  response: Response | null;
  upstreamError?: boolean;
};

/**
 * Execute a single combined server-to-Worker admin request carrying the
 * locally HMAC-verified session `jti` so the Worker enforces distributed D1
 * revocation in the same invocation (zero separate auth round-trip).
 *
 * Security invariants:
 * - Only Next.js server sets `Authorization: Bearer <ADMIN_TOKEN>` and `X-Admin-Session-Jti`.
 * - Caller-supplied `X-Admin-Session-Jti` headers are always overwritten with the
 *   cookie-verified jti (never trusted from browser input).
 * - Strict fail-closed: if the Worker does not confirm `X-Admin-Session-Verified: 1`
 *   (e.g., rolling deploy against older Worker), falls back to an explicit remote
 *   revocation check before returning any business response.
 */
export async function fetchAdminWorkerWithSession(
  pathAndQuery: string,
  init: RequestInit = {},
): Promise<AdminWorkerFetchResult> {
  const local = await verifyAdminSessionCookieLocally();
  if (!local.ok) {
    return { authStatus: { authenticated: false, reason: local.reason }, response: null };
  }

  const workerToken = getAdminWorkerToken();
  if (!workerToken) {
    return { authStatus: { authenticated: false, reason: "service_unavailable" }, response: null };
  }

  let baseUrl = "";
  try {
    baseUrl = getCatalogApiBase();
  } catch {
    return { authStatus: { authenticated: false, reason: "service_unavailable" }, response: null };
  }
  if (!baseUrl) {
    return { authStatus: { authenticated: false, reason: "service_unavailable" }, response: null };
  }

  const normalizedPath = pathAndQuery.startsWith("/") ? pathAndQuery : `/${pathAndQuery}`;
  const target = new URL(`${baseUrl}${normalizedPath}`);
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${workerToken}`);
  headers.set(ADMIN_SESSION_JTI_HEADER, local.parsed.jti);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");

  let response: Response;
  try {
    response = await fetch(target, {
      ...init,
      headers,
      cache: "no-store",
    });
  } catch {
    return {
      authStatus: { authenticated: true, reason: "ok" },
      response: null,
      upstreamError: true,
    };
  }

  const sessionStatusHeader = response.headers.get(ADMIN_SESSION_STATUS_HEADER);
  if (response.status === 401 && sessionStatusHeader === "revoked") {
    pruneLocalMaps();
    localRevokedJtis.set(local.parsed.jti, local.parsed.expiresAt);
    await response.body?.cancel().catch(() => undefined);
    return { authStatus: { authenticated: false, reason: "revoked" }, response: null };
  }
  if (response.status === 503 && sessionStatusHeader === "unavailable") {
    await response.body?.cancel().catch(() => undefined);
    return { authStatus: { authenticated: false, reason: "service_unavailable" }, response: null };
  }

  // Worker confirmed distributed D1 revocation check within the same invocation.
  if (response.headers.get(ADMIN_SESSION_VERIFIED_HEADER) === "1") {
    return { authStatus: { authenticated: true, reason: "ok" }, response };
  }

  // Rolling-deploy fallback: Worker did not echo X-Admin-Session-Verified: 1.
  // Verify revocation explicitly before exposing any upstream payload.
  const fallbackState = await checkSessionRevocationOnWorker(local.parsed.jti);
  if (fallbackState === "revoked") {
    pruneLocalMaps();
    localRevokedJtis.set(local.parsed.jti, local.parsed.expiresAt);
    await response.body?.cancel().catch(() => undefined);
    return { authStatus: { authenticated: false, reason: "revoked" }, response: null };
  }
  if (fallbackState === "unavailable") {
    await response.body?.cancel().catch(() => undefined);
    return { authStatus: { authenticated: false, reason: "service_unavailable" }, response: null };
  }
  return { authStatus: { authenticated: true, reason: "ok" }, response };
}

async function computeAdminSessionStatus(): Promise<AdminSessionStatus> {
  const local = await verifyAdminSessionCookieLocally();
  if (!local.ok) return { authenticated: false, reason: local.reason };

  const remoteState = await checkSessionRevocationOnWorker(local.parsed.jti);
  if (remoteState === "revoked") {
    pruneLocalMaps();
    localRevokedJtis.set(local.parsed.jti, local.parsed.expiresAt);
    return { authenticated: false, reason: "revoked" };
  }
  if (remoteState === "unavailable") {
    return { authenticated: false, reason: "service_unavailable" };
  }
  return { authenticated: true, reason: "ok" };
}

export async function getAdminSessionStatus(): Promise<AdminSessionStatus> {
  return computeAdminSessionStatus();
}

export async function isAdminAuthenticated() {
  const status = await getAdminSessionStatus();
  return status.authenticated;
}

export async function requireAdmin() {
  if (!(await isAdminAuthenticated())) redirect("/admin/login");
}
