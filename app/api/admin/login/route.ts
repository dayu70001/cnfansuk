import { NextResponse } from "next/server";
import {
  ADMIN_SESSION_COOKIE,
  ADMIN_SESSION_TTL_SECONDS,
  checkAdminLoginRateLimit,
  createAdminSessionValue,
  getAdminCookieOptions,
  getAdminLoginSecret,
  safeEqualText,
} from "@/lib/adminAuth";

const NO_STORE_HEADERS = { "Cache-Control": "private, no-store, max-age=0" };

function clientIpFromRequest(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp.slice(0, 80);
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (forwarded) return forwarded.slice(0, 80);
  return "unknown";
}

export async function POST(request: Request) {
  const secret = getAdminLoginSecret();
  if (!secret) {
    return NextResponse.json({ error: "后台环境变量尚未配置。" }, { status: 503, headers: NO_STORE_HEADERS });
  }

  const rate = await checkAdminLoginRateLimit(clientIpFromRequest(request), 10, 900);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "登录尝试过于频繁，请稍后再试。", code: "RATE_LIMITED" },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rate.retryAfterSeconds || 60),
        },
      },
    );
  }

  const body = await request.json().catch(() => null) as { password?: unknown } | null;
  const password = typeof body?.password === "string" ? body.password : "";
  if (!password || !safeEqualText(password, secret)) {
    return NextResponse.json({ error: "密码或令牌不正确。" }, { status: 401, headers: NO_STORE_HEADERS });
  }

  const response = NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  response.cookies.set(
    ADMIN_SESSION_COOKIE,
    createAdminSessionValue(secret),
    getAdminCookieOptions(ADMIN_SESSION_TTL_SECONDS),
  );
  return response;
}
