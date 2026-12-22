import { NextResponse } from "next/server";
import { getCatalogApiBase } from "@/lib/catalogApiBase";

type RouteContext = { params: Promise<{ orderNumber: string }> };

function workerBaseUrl() {
  return getCatalogApiBase();
}

async function proxy(request: Request, context: RouteContext, suffix = "") {
  const baseUrl = workerBaseUrl();
  const { orderNumber } = await context.params;
  if (!orderNumber || orderNumber === "." || orderNumber === ".." || !/^CNF-[A-Za-z0-9-]{1,72}$/i.test(orderNumber)) {
    return NextResponse.json({ error: "Order number is invalid." }, {
      status: 400,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  }
  const target = new URL(`${baseUrl}/orders/${encodeURIComponent(orderNumber)}${suffix}`);
  if (!target.pathname.startsWith("/orders/")) {
    return NextResponse.json({ error: "Order number is invalid." }, {
      status: 400,
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  }
  const forwardedIp = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for");
  const response = await fetch(target, {
    method: request.method,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(forwardedIp ? { "X-Forwarded-For": forwardedIp } : {}),
    },
    body: request.method === "GET" ? undefined : await request.text(),
    cache: "no-store",
    ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? { signal: AbortSignal.timeout(10_000) } : {}),
  });
  return new NextResponse(response.body, {
    status: response.status,
    headers: {
      "Content-Type": response.headers.get("Content-Type") || "application/json",
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}

export async function GET(request: Request, context: RouteContext) {
  return proxy(request, context);
}
