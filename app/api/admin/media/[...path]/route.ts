import { NextResponse } from "next/server";
import sharp from "sharp";
import {
  fetchAdminWorkerWithSession,
  getAdminWorkerToken,
  verifyAdminSessionCookieLocally,
} from "@/lib/adminAuth";
import { getCatalogApiBase } from "@/lib/catalogApiBase";

type RouteContext = { params: Promise<{ path: string[] }> };
const MAX_JSON_BYTES = 64_000;
const MAX_BINARY_CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_PREVIEW_IMAGE_BYTES = 20 * 1024 * 1024;
const NO_STORE = "private, no-store, max-age=0";

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": NO_STORE } });
}

function isChunkPath(path: string[]) {
  return path.length === 4 && path[0] === "uploads" && path[2] === "parts" && /^\d{1,4}$/.test(path[3]);
}

async function proxy(request: Request, context: RouteContext) {
  const localAuth = await verifyAdminSessionCookieLocally();
  if (!localAuth.ok) {
    return jsonError("未登录或管理员会话已失效。", 401);
  }
  const token = getAdminWorkerToken();
  if (!token) return jsonError("媒体服务尚未配置管理员凭据。", 503);
  const { path } = await context.params;
  if (!path.length || path.some((part) => part === "." || part === ".." || !/^[A-Za-z0-9._-]+$/.test(part))) return jsonError("媒体接口路径无效。", 404);

  const isPrivatePreview = path[0] === "private";
  const isVariant = isPrivatePreview && path.length === 4 && path[1] === "assets" && ["thumbnail","preview"].includes(path[3]);
  const isVariantUpload = isVariant && request.method === "PUT";
  const isBinaryUpload = request.method === "PUT" && isChunkPath(path);
  if (request.method === "PUT" && !isBinaryUpload && !isVariantUpload) return jsonError("不支持此写入操作。", 405);
  if (isPrivatePreview && !isVariantUpload && !["GET", "HEAD"].includes(request.method)) return jsonError("不支持此私有预览操作。", 405);
  const isManagedDelete = request.method === "DELETE" && path.length === 2
    && (path[0] === "assets" || path[0] === "folders");
  if (!isPrivatePreview && !isManagedDelete && !["GET", "POST", "PATCH", "PUT"].includes(request.method)) return jsonError("不支持此媒体操作。", 405);

  let body: ArrayBuffer | string | undefined;
  const contentType = request.headers.get("Content-Type") || "application/json";
  if (isBinaryUpload || isVariantUpload) {
    const announced = Number(request.headers.get("Content-Length") || 0);
    if (announced > MAX_BINARY_CHUNK_BYTES) return jsonError("上传分片不能超过4MiB。", 413);
    body = await request.arrayBuffer();
    if (body.byteLength > MAX_BINARY_CHUNK_BYTES) return jsonError("上传分片不能超过4MiB。", 413);
    if (contentType !== (isVariantUpload ? "image/webp" : "application/octet-stream")) return jsonError("上传分片类型无效。", 415);
    if (isVariantUpload) {
      const edge = path[3] === "thumbnail" ? 400 : 2600;
      try {
        const metadata = await sharp(Buffer.from(body), { limitInputPixels: edge * edge }).metadata();
        if (metadata.format !== "webp" || (metadata.pages || 1) !== 1
          || !metadata.width || !metadata.height || Math.max(metadata.width,metadata.height) > edge) {
          return jsonError("WebP 预览尺寸或格式无效。", 415);
        }
      } catch {
        return jsonError("无法读取 WebP 预览。", 415);
      }
    }
  } else if (request.method !== "GET" && request.method !== "HEAD") {
    body = await request.text();
    if (new TextEncoder().encode(body).byteLength > MAX_JSON_BYTES) return jsonError("媒体管理请求不能超过64KB。", 413);
  }

  let base: string;
  try {
    base = getCatalogApiBase();
  } catch {
    return jsonError("素材库 Preview 尚未完成 Staging 隔离配置，已阻止连接生产目录。", 503);
  }
  const encodedPath = `/admin/media/${path.map(encodeURIComponent).join("/")}`;
  const target = new URL(`${base}${encodedPath}`);
  if (!target.pathname.startsWith("/admin/media/")) return jsonError("媒体接口路径无效。", 400);
  const incomingSearch = new URL(request.url).search;
  const headers = new Headers({ Accept: "application/json" });
  if (body !== undefined) headers.set("Content-Type", isBinaryUpload ? "application/octet-stream" : contentType);
  if (isPrivatePreview && !isVariant && request.headers.has("Range")) headers.set("Range", request.headers.get("Range") || "");

  let upstream: Response;
  const combined = await fetchAdminWorkerWithSession(`${encodedPath}${incomingSearch}`, {
    method: request.method,
    headers,
    body,
  });
  if (!combined.authStatus.authenticated) {
    return combined.authStatus.reason === "service_unavailable"
      ? jsonError("后台会话验证服务暂时不可用，请稍后重试。", 503)
      : jsonError("未登录或管理员会话已失效。", 401);
  }
  if (!combined.response) {
    return jsonError("媒体服务暂时无法连接，请检查本地隔离 Worker。", 502);
  }
  upstream = combined.response;
  if (isVariant && !isVariantUpload && upstream.status === 404) {
    // Legacy assets remain read-only until an approved production backfill.
    const originalPath = encodedPath.replace(/\/[^/]+$/, "/original");
    const fallbackCombined = await fetchAdminWorkerWithSession(`${originalPath}${incomingSearch}`, {
      method: request.method,
      headers,
    });
    if (!fallbackCombined.authStatus.authenticated) {
      return fallbackCombined.authStatus.reason === "service_unavailable"
        ? jsonError("后台会话验证服务暂时不可用，请稍后重试。", 503)
        : jsonError("未登录或管理员会话已失效。", 401);
    }
    if (fallbackCombined.response) {
      upstream = fallbackCombined.response;
      if (upstream.ok) return legacyVariant(upstream, path[3], request.method);
    }
  }

  if (isPrivatePreview) {
    const responseHeaders = new Headers({ "Cache-Control": NO_STORE, "X-Content-Type-Options": "nosniff" });
    for (const name of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified", "Content-Disposition"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers: responseHeaders });
  }

  const responseHeaders = new Headers({
    "Content-Type": upstream.headers.get("Content-Type") || "application/json; charset=utf-8",
    "Cache-Control": NO_STORE,
  });
  return new NextResponse(upstream.body, { status: upstream.status, headers: responseHeaders });
}

async function legacyVariant(upstream: Response, kind: string, method: string) {
    const size = Number(upstream.headers.get("Content-Length"));
    const mime = upstream.headers.get("Content-Type") || "";
    if (!size || size > MAX_PREVIEW_IMAGE_BYTES || !/^image\/(?:jpeg|png|webp)$/.test(mime)) {
      await upstream.body?.cancel();
      return jsonError("此文件无可用图片缩略图。", 404);
    }
    const headers = { "Content-Type": "image/webp", "Cache-Control": NO_STORE, "X-Content-Type-Options": "nosniff" };
    if (method === "HEAD") return new NextResponse(null, { headers });
    const edge = kind === "thumbnail" ? 400 : 2600;
    try {
      const image = await sharp(Buffer.from(await upstream.arrayBuffer()), { limitInputPixels: 75_000_000 })
        .rotate().resize(edge, edge, { fit: "inside", withoutEnlargement: true }).webp({ quality: kind === "thumbnail" ? 82 : 92 }).toBuffer();
      return new NextResponse(new Uint8Array(image), { headers });
    } catch {
      return jsonError("此图片暂时无法生成缩略图，可在详情中打开原件。", 422);
    }
  }


export async function GET(request: Request, context: RouteContext) { return proxy(request, context); }
export async function HEAD(request: Request, context: RouteContext) { return proxy(request, context); }
export async function POST(request: Request, context: RouteContext) { return proxy(request, context); }
export async function PATCH(request: Request, context: RouteContext) { return proxy(request, context); }
export async function PUT(request: Request, context: RouteContext) { return proxy(request, context); }
export async function DELETE(request: Request, context: RouteContext) { return proxy(request, context); }
