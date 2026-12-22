import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  ADMIN_SESSION_COOKIE,
  getAdminCookieOptions,
  revokeAdminSessionToken,
} from "@/lib/adminAuth";

export async function POST() {
  const currentToken = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value || "";
  if (currentToken) {
    await revokeAdminSessionToken(currentToken);
  }
  const response = NextResponse.json(
    { ok: true },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } },
  );
  response.cookies.set(ADMIN_SESSION_COOKIE, "", getAdminCookieOptions(0));
  return response;
}
