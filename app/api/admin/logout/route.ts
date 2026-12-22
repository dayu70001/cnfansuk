import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  ADMIN_SESSION_COOKIE,
  getAdminCookieOptions,
  revokeAdminSessionToken,
} from "@/lib/adminAuth";

export async function POST() {
  const currentToken = (await cookies()).get(ADMIN_SESSION_COOKIE)?.value || "";
  let remoteRevoked = true;
  if (currentToken) {
    const result = await revokeAdminSessionToken(currentToken);
    remoteRevoked = result.remoteRevoked;
  }
  const response = NextResponse.json(
    remoteRevoked
      ? { ok: true, remoteRevoked: true }
      : {
          ok: false,
          localCleared: true,
          remoteRevoked: false,
          code: "AUTH_REVOCATION_UNAVAILABLE",
          error: "本地会话已清除，但远程会话撤销服务暂时不可用，请稍后重新确认退出。",
        },
    {
      status: remoteRevoked ? 200 : 503,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    },
  );
  response.cookies.set(ADMIN_SESSION_COOKIE, "", getAdminCookieOptions(0));
  return response;
}
