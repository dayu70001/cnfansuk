import { NextResponse } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import {
  fetchAdminWorkerWithSession,
  getAdminSessionStatus,
  getAdminWorkerToken,
  isAdminAuthenticated,
  safeEqualText,
} from "@/lib/adminAuth";
import { CATALOG_CACHE_TAG, CATALOG_FILTERS_CACHE_TAG, productCacheTag } from "@/lib/catalogApi";
import { getCatalogApiBase } from "@/lib/catalogApiBase";

type RouteContext = { params: Promise<{ path: string[] }> };

function workerBaseUrl() {
  return getCatalogApiBase();
}

function isLocalClassificationServicePath(request: Request, path: string[]) {
  if (process.env.NODE_ENV !== "development" || request.headers.get("origin") !== "http://127.0.0.1:4177") return false;
  const categoryWrite = path[0] === "products" && path[1] === "by-id" && /^\d+$/.test(path[2] || "")
    && ((request.method === "PATCH" && path[3] === "category" && path.length === 4)
      || (request.method === "POST" && path[3] === "category" && path[4] === "rollback" && path.length === 5));
  if (!categoryWrite) return false;
  const secret = getAdminWorkerToken();
  const supplied = request.headers.get("authorization") || "";
  return Boolean(secret) && safeEqualText(supplied, `Bearer ${secret}`);
}

function authFailureResponse(reason: "unauthenticated" | "revoked" | "service_unavailable" | "ok") {
  const unavailable = reason === "service_unavailable";
  return NextResponse.json(
    unavailable
      ? { error: "后台会话验证服务暂时不可用，请稍后重试。", code: "AUTH_SERVICE_UNAVAILABLE" }
      : { error: "未登录" },
    { status: unavailable ? 503 : 401, headers: { "Cache-Control": "private, no-store, max-age=0" } },
  );
}

async function proxyAdminRequest(request: Request, context: RouteContext) {
  const { path } = await context.params;
  const secret = getAdminWorkerToken();
  const baseUrl = workerBaseUrl();
  const isLocalService = isLocalClassificationServicePath(request, path);

  if (
    !path.length
    || !["products", "orders", "classification", "customers", "media-relations"].includes(path[0])
    || path.some((segment) => !segment || segment === "." || segment === ".." || /[\\/]/.test(segment))
  ) {
    // Still enforce auth before disclosing route details to unauthenticated callers
    if (!isLocalService) {
      const authStatus = typeof getAdminSessionStatus === "function"
        ? await getAdminSessionStatus()
        : { authenticated: await isAdminAuthenticated(), reason: "unauthenticated" as const };
      if (!authStatus.authenticated) return authFailureResponse(authStatus.reason);
    }
    return NextResponse.json({ error: "接口不存在" }, { status: 404 });
  }

  const incomingUrl = new URL(request.url);
  const encodedPath = `/admin/${path.map(encodeURIComponent).join("/")}`;
  const target = new URL(`${baseUrl}${encodedPath}`);
  if (!target.pathname.startsWith(`/admin/${path[0]}`)) {
    return NextResponse.json({ error: "接口路径无效" }, { status: 400 });
  }
  target.search = incomingUrl.search;
  const body = request.method === "GET" ? undefined : await request.text();
  if (body && body.length > 64_000) return NextResponse.json({ error: "请求内容过大" }, { status: 413 });

  let response: Response;
  if (!isLocalService && typeof fetchAdminWorkerWithSession === "function") {
    const combined = await fetchAdminWorkerWithSession(`${encodedPath}${incomingUrl.search}`, {
      method: request.method,
      headers: {
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body,
    });
    if (!combined.authStatus.authenticated) {
      return authFailureResponse(combined.authStatus.reason);
    }
    if (!combined.response) {
      return NextResponse.json(
        { error: "后台上游服务暂时无法连接，请稍后重试。" },
        { status: 502, headers: { "Cache-Control": "private, no-store, max-age=0" } },
      );
    }
    response = combined.response;
  } else {
    if (!isLocalService) {
      const authStatus = typeof getAdminSessionStatus === "function"
        ? await getAdminSessionStatus()
        : { authenticated: await isAdminAuthenticated(), reason: "unauthenticated" as const };
      if (!authStatus.authenticated) return authFailureResponse(authStatus.reason);
    }
    if (!secret) return NextResponse.json({ error: "后台服务环境变量尚未配置。" }, { status: 503 });
    response = await fetch(target, {
      method: request.method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${secret}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body,
      cache: "no-store",
    });
  }
  const isProductByCodeWrite = path[0] === "products"
    && path.length === 2
    && request.method === "PATCH";
  const isProductByIdWrite = path[0] === "products"
    && path[1] === "by-id"
    && /^\d+$/.test(path[2] || "")
    && ((request.method === "PATCH" && path.length === 3)
      || (request.method === "DELETE" && path.length === 3)
      || (request.method === "POST" && path[3] === "restore" && path.length === 4)
      || (request.method === "PATCH" && path[3] === "category" && path.length === 4)
      || (request.method === "POST" && path[3] === "category" && path[4] === "rollback" && path.length === 5)
      || (request.method === "POST" && path[3] === "content" && path[4] === "rollback" && path.length === 5));
  if (response.ok && (isProductByIdWrite || isProductByCodeWrite)) {
    const result = await response.clone().json().catch(() => null) as {
      product?: { slug?: string };
      changed?: boolean;
      unchanged?: boolean;
    } | null;
    const isNoOpWrite = result?.changed === false || result?.unchanged === true;
    if (!isNoOpWrite) {
      if (typeof revalidateTag === "function") {
        revalidateTag(CATALOG_CACHE_TAG, { expire: 0 });
        revalidateTag(CATALOG_FILTERS_CACHE_TAG, { expire: 0 });
        if (result?.product?.slug) revalidateTag(productCacheTag(result.product.slug), { expire: 0 });
      }
      if (result?.product?.slug) revalidatePath(`/product/${encodeURIComponent(result.product.slug)}`, "page");
      revalidatePath("/", "page");
      revalidatePath("/catalog", "page");
      revalidatePath("/category/[slug]", "page");
      revalidatePath("/category/[slug]/[subcategory]", "page");
      revalidatePath("/sitemap.xml");
    }
  }
  return new NextResponse(response.body, {
    status: response.status,
    headers: {
      "Content-Type": response.headers.get("Content-Type") || "application/json",
      "Cache-Control": "private, no-store, max-age=0",
      "Vary": "Cookie, Authorization",
    },
  });
}

export async function GET(request: Request, context: RouteContext) {
  return proxyAdminRequest(request, context);
}

export async function POST(request: Request, context: RouteContext) {
  return proxyAdminRequest(request, context);
}

export async function PATCH(request: Request, context: RouteContext) {
  return proxyAdminRequest(request, context);
}

export async function DELETE(request: Request, context: RouteContext) {
  return proxyAdminRequest(request, context);
}
