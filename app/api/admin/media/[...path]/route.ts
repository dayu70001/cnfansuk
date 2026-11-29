import { NextResponse } from "next/server";
import { getAdminWorkerToken, isAdminAuthenticated } from "@/lib/adminAuth";
import { getCatalogApiBase } from "@/lib/catalogApiBase";

type RouteContext = { params: Promise<{ path: string[] }> };
const MAX_JSON_BYTES = 64_000;
const MAX_BINARY_CHUNK_BYTES = 4 * 1024 * 1024;
const NO_STORE = "private, no-store, max-age=0";

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": NO_STORE } });
}

function isChunkPath(path: string[]) {
  return path.length === 4 && path[0] === "uploads" && path[2] === "parts" && /^\d{1,4}$/.test(path[3]);
}

async function proxy(request: Request, context: RouteContext) {
  if (!(await isAdminAuthenticated())) return jsonError("未登录或管理员会话已失效。", 401);
  const token = getAdminWorkerToken();
  if (!token) return jsonError("媒体服务尚未配置管理员凭据。", 503);
  const { path } = await context.params;
  if (!path.length || path.some((part) => !/^[A-Za-z0-9._-]+$/.test(part))) return jsonError("媒体接口路径无效。", 404);

  const isPrivatePreview = path[0] === "private";
  const isBinaryUpload = request.method === "PUT" && isChunkPath(path);
  if (request.method === "PUT" && !isBinaryUpload) return jsonError("不支持此写入操作。", 405);
  if (isPrivatePreview && !["GET", "HEAD"].includes(request.method)) return jsonError("不支持此私有预览操作。", 405);
  if (!isPrivatePreview && !["GET", "POST", "PATCH", "PUT"].includes(request.method)) return jsonError("不支持此媒体操作。", 405);

  let body: ArrayBuffer | string | undefined;
  const contentType = request.headers.get("Content-Type") || "application/json";
  if (isBinaryUpload) {
    const announced = Number(request.headers.get("Content-Length") || 0);
    if (announced > MAX_BINARY_CHUNK_BYTES) return jsonError("上传分片不能超过4MiB。", 413);
    body = await request.arrayBuffer();
    if (body.byteLength > MAX_BINARY_CHUNK_BYTES) return jsonError("上传分片不能超过4MiB。", 413);
    if (contentType !== "application/octet-stream") return jsonError("上传分片类型无效。", 415);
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
  const target = new URL(`${base}/${isPrivatePreview ? "admin/media" : "admin/media"}/${path.map(encodeURIComponent).join("/")}`);
  target.search = new URL(request.url).search;
  const headers = new Headers({ Accept: "application/json", Authorization: `Bearer ${token}` });
  if (body !== undefined) headers.set("Content-Type", isBinaryUpload ? "application/octet-stream" : contentType);
  if (isPrivatePreview && request.headers.has("Range")) headers.set("Range", request.headers.get("Range") || "");

  let upstream: Response;
  try {
    upstream = await fetch(target, { method: request.method, headers, body, cache: "no-store" });
  } catch {
    return jsonError("媒体服务暂时无法连接，请检查本地隔离 Worker。", 502);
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

export async function GET(request: Request, context: RouteContext) { return proxy(request, context); }
export async function HEAD(request: Request, context: RouteContext) { return proxy(request, context); }
export async function POST(request: Request, context: RouteContext) { return proxy(request, context); }
export async function PATCH(request: Request, context: RouteContext) { return proxy(request, context); }
export async function PUT(request: Request, context: RouteContext) { return proxy(request, context); }
