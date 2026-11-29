import { createHash } from "node:crypto";

const IMAGE_LIMIT = 20 * 1024 * 1024;
const VIDEO_LIMIT = 50 * 1024 * 1024;
const CHUNK_SIZE = 4 * 1024 * 1024;
const MAX_UPLOADS_PER_BATCH = 100;
const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_TAGS = 20;
const MAX_REFERENCES = 20;
const PRIVATE_CACHE = "private, no-store, max-age=0";
const PUBLIC_CACHE = "public, max-age=60, s-maxage=60";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256_PATTERN = /^[0-9a-f]{64}$/i;
const CATEGORY_NAMES = [
  "工厂照片", "生产过程", "商品实拍", "尺码测量", "包装发货", "物流签收", "客户评价", "定制案例", "首页及活动", "其他素材",
];

type MediaEnv = Env & {
  ADMIN_TOKEN: string;
  MEDIA_PRIVATE: R2Bucket;
  MEDIA_PUBLIC_BASE_URL?: string;
  MEDIA_LOCAL_ORIGIN?: string;
  MEDIA_STAGING?: string;
  CLOUDFLARE_ZONE_ID?: string;
  CLOUDFLARE_CACHE_PURGE_TOKEN?: string;
};

type MediaAssetRow = {
  id: string;
  display_name: string;
  original_filename: string;
  media_type: "image" | "video";
  original_mime_type: string;
  original_extension: string;
  category_id: string | null;
  category_name?: string | null;
  original_key: string;
  public_key: string | null;
  thumbnail_key: string | null;
  original_bytes: number;
  public_bytes: number;
  thumbnail_bytes: number;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  client_sha256: string;
  sha256: string | null;
  note_zh: string;
  alt_text_en: string;
  visibility: "private" | "public";
  upload_status: "uploading" | "processing" | "ready" | "failed";
  is_archived: number;
  failed_reason: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

type UploadSessionRow = {
  id: string;
  batch_id: string;
  asset_id: string;
  target: "original" | "public" | "thumbnail";
  expected_bytes: number;
  expected_chunks: number;
  mime_type: string;
  width: number | null;
  height: number | null;
  status: "open" | "complete" | "failed";
  last_error: string;
  created_at: string;
};

type TagRow = { asset_id: string; name: string };
type ReferenceRow = { asset_id: string; page_name: string; page_url: string };

function json(request: Request, body: unknown, status = 200, headers: HeadersInit = {}) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  responseHeaders.set("Cache-Control", PRIVATE_CACHE);
  responseHeaders.set("Vary", "Cookie, Authorization");
  return Response.json(body, { status, headers: responseHeaders });
}

function error(request: Request, message: string, status: number) {
  return json(request, { error: message }, status);
}

async function parseJson(request: Request): Promise<Record<string, unknown> | null> {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > 64_000) return null;
  const value: unknown = await request.json().catch(() => null);
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function text(value: unknown, max = 300) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function safeTags(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_TAGS) return null;
  const result = [...new Set(value.map((item) => text(item, 40)).filter(Boolean))];
  if (result.length > MAX_TAGS || result.some((tag) => /[\u0000-\u001f]/.test(tag))) return null;
  return result;
}

function safeReferences(value: unknown): Array<{ pageName: string; pageUrl: string }> | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_REFERENCES) return null;
  const result: Array<{ pageName: string; pageUrl: string }> = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const record = item as Record<string, unknown>;
    const pageName = text(record.pageName, 120);
    const pageUrl = text(record.pageUrl, 500);
    if (!pageName || !pageUrl) continue;
    let url: URL;
    try { url = new URL(pageUrl); } catch { return null; }
    if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return null;
    result.push({ pageName, pageUrl: url.toString() });
  }
  return result;
}

function validId(value: string | undefined) {
  return Boolean(value && UUID_PATTERN.test(value));
}

function extensionFor(filename: string): string | null {
  const match = filename.toLowerCase().match(/\.([a-z0-9]{1,8})$/);
  const extension = match?.[1] || "";
  return ["jpg", "jpeg", "png", "webp", "mp4"].includes(extension) ? extension : null;
}

function mimeMatches(extension: string, mime: string): boolean {
  const allowed: Record<string, string> = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
    mp4: "video/mp4",
  };
  return allowed[extension] === mime.toLowerCase();
}

function mediaTypeFor(extension: string): "image" | "video" {
  return extension === "mp4" ? "video" : "image";
}

function assetPublicKey(asset: Pick<MediaAssetRow, "id" | "media_type" | "original_extension">) {
  return asset.media_type === "image" ? `assets/${asset.id}.webp` : `assets/${asset.id}.${asset.original_extension}`;
}

function assetThumbKey(assetId: string) {
  return `assets/${assetId}-thumb.webp`;
}

function privateOriginalKey(assetId: string, extension: string) {
  return `originals/${assetId}/source.${extension}`;
}

function uploadChunkKey(sessionId: string, index: number) {
  return `uploads/${sessionId}/chunks/${String(index).padStart(4, "0")}`;
}

function isLoopbackOrigin(value: string | undefined) {
  if (!value) return false;
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return url.protocol === "http:"
      && !url.username
      && !url.password
      && url.pathname === "/"
      && !url.search
      && !url.hash
      && (hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1" || hostname === "::1");
  } catch {
    return false;
  }
}

function isMediaStaging(env: MediaEnv) {
  if (env.MEDIA_STAGING !== "true" || !env.MEDIA_PUBLIC_BASE_URL) return false;
  try {
    const url = new URL(env.MEDIA_PUBLIC_BASE_URL);
    return url.protocol === "https:" && url.hostname === "cnfansuk-media-staging.dayu70001.workers.dev"
      && url.pathname === "/" && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function getPublicUrl(env: MediaEnv, key: string | null) {
  if (!key) return null;
  const localBase = env.MEDIA_PUBLIC_BASE_URL;
  const stagingBaseIsSafe = isMediaStaging(env);
  // Only explicit local loopback or the single staging Worker origin can
  // override the stable production media domain. Production ignores both.
  const base = localBase && isLoopbackOrigin(env.MEDIA_LOCAL_ORIGIN) && isLoopbackOrigin(localBase)
    ? localBase.replace(/\/+$/, "")
    : stagingBaseIsSafe ? localBase!.replace(/\/+$/, "") : "https://img.cnfans.co.uk";
  return `${base}/${key}`;
}

async function purgePublicMediaCache(env: MediaEnv, assetId: string, publicKey: string, thumbnailKey: string) {
  // Staging uses a workers.dev hostname rather than the Production R2 custom
  // domain. Never let a Staging revoke request purge URLs in the Production zone.
  if (isMediaStaging(env)) return { ok: true as const, mode: "staging-source-only" as const };

  const zoneId = env.CLOUDFLARE_ZONE_ID?.trim() || "";
  const token = env.CLOUDFLARE_CACHE_PURGE_TOKEN?.trim() || "";
  if (!/^[0-9a-f]{32}$/i.test(zoneId) || !token || !validId(assetId)) {
    return { ok: false as const, mode: "production-purge-unconfigured" as const };
  }
  const expectedPublicKey = `assets/${assetId}${publicKey.endsWith(".webp") ? ".webp" : publicKey.endsWith(".mp4") ? ".mp4" : ""}`;
  const expectedThumbnailKey = `assets/${assetId}-thumb.webp`;
  if (publicKey !== expectedPublicKey || thumbnailKey !== expectedThumbnailKey) {
    return { ok: false as const, mode: "invalid-public-key" as const };
  }
  const files = [
    `https://img.cnfans.co.uk/${expectedPublicKey}`,
    `https://img.cnfans.co.uk/${expectedThumbnailKey}`,
  ];
  try {
    const response = await fetch(`https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ files }),
    });
    const result = await response.json().catch(() => null) as { success?: unknown } | null;
    if (!response.ok || result?.success !== true) {
      console.error(JSON.stringify({ event: "media_cdn_purge_failed", assetId, status: response.status }));
      return { ok: false as const, mode: "production-purge-failed" as const };
    }
    return { ok: true as const, mode: "production-urls-purged" as const };
  } catch {
    console.error(JSON.stringify({ event: "media_cdn_purge_unreachable", assetId }));
    return { ok: false as const, mode: "production-purge-failed" as const };
  }
}

async function categoryExists(env: MediaEnv, id: string | null): Promise<boolean> {
  if (id === null) return true;
  const row = await env.DB.prepare("SELECT id FROM media_categories WHERE id = ? LIMIT 1").bind(id).first<{ id: string }>();
  return Boolean(row);
}

async function syncAssetTags(env: MediaEnv, assetId: string, tags: string[]) {
  const statements: D1PreparedStatement[] = [env.DB.prepare("DELETE FROM media_asset_tags WHERE asset_id = ?").bind(assetId)];
  for (const tag of tags) {
    const tagId = crypto.randomUUID();
    statements.push(env.DB.prepare("INSERT OR IGNORE INTO media_tags (id, name) VALUES (?, ?)").bind(tagId, tag));
    statements.push(env.DB.prepare(
      "INSERT OR IGNORE INTO media_asset_tags (asset_id, tag_id) SELECT ?, id FROM media_tags WHERE name = ? COLLATE NOCASE",
    ).bind(assetId, tag));
  }
  await env.DB.batch(statements);
}

async function replaceReferences(env: MediaEnv, assetId: string, references: Array<{ pageName: string; pageUrl: string }>) {
  const statements: D1PreparedStatement[] = [env.DB.prepare("DELETE FROM media_asset_references WHERE asset_id = ?").bind(assetId)];
  for (const reference of references) {
    statements.push(env.DB.prepare(
      "INSERT OR IGNORE INTO media_asset_references (id, asset_id, page_name, page_url) VALUES (?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), assetId, reference.pageName, reference.pageUrl));
  }
  await env.DB.batch(statements);
}

async function mediaOverview(request: Request, env: MediaEnv) {
  const totals = await env.DB.prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN media_type = 'image' THEN 1 ELSE 0 END) AS images,
      SUM(CASE WHEN media_type = 'video' THEN 1 ELSE 0 END) AS videos,
      SUM(CASE WHEN visibility = 'public' AND upload_status = 'ready' THEN 1 ELSE 0 END) AS public_count,
      SUM(CASE WHEN visibility = 'private' AND upload_status = 'ready' THEN 1 ELSE 0 END) AS private_count,
      COALESCE(SUM(original_bytes + public_bytes + thumbnail_bytes), 0) AS storage_bytes
    FROM media_assets WHERE upload_status <> 'failed'
  `).first<Record<string, number>>();
  return json(request, {
    total: Number(totals?.total || 0), images: Number(totals?.images || 0), videos: Number(totals?.videos || 0),
    public: Number(totals?.public_count || 0), private: Number(totals?.private_count || 0),
    storageBytes: Number(totals?.storage_bytes || 0),
  });
}

async function listCategories(request: Request, env: MediaEnv) {
  const result = await env.DB.prepare(`
    SELECT c.id, c.name, c.sort_order, c.is_system, c.created_at, c.updated_at,
      COUNT(a.id) AS asset_count
    FROM media_categories c LEFT JOIN media_assets a ON a.category_id = c.id AND a.upload_status = 'ready'
    GROUP BY c.id ORDER BY c.sort_order ASC, c.name COLLATE NOCASE ASC
  `).all<Record<string, unknown>>();
  return json(request, { categories: result.results || [] });
}

async function saveCategory(request: Request, env: MediaEnv, categoryId?: string) {
  const body = await parseJson(request);
  const name = text(body?.name, 40);
  if (!name || /[\u0000-\u001f]/.test(name)) return error(request, "分类名称不能为空，且不能超过40个字符。", 400);
  if (categoryId && !/^[a-z0-9][a-z0-9-]{1,63}$/i.test(categoryId)) return error(request, "分类标识无效。", 400);
  const conflict = await env.DB.prepare("SELECT id FROM media_categories WHERE name = ? COLLATE NOCASE AND id <> ? LIMIT 1")
    .bind(name, categoryId || "").first<{ id: string }>();
  if (conflict) return error(request, "已有同名分类。", 409);
  if (!categoryId) {
    const id = `cat-${crypto.randomUUID()}`;
    await env.DB.prepare("INSERT INTO media_categories (id, name, sort_order, is_system) VALUES (?, ?, 200, 0)").bind(id, name).run();
    return json(request, { category: { id, name, is_system: 0 } }, 201);
  }
  const result = await env.DB.prepare("UPDATE media_categories SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
    .bind(name, categoryId).run();
  if (!result.meta.changes) return error(request, "未找到该分类。", 404);
  return json(request, { category: { id: categoryId, name } });
}

function normalizedQuery(value: string | null) {
  return (value || "").trim().slice(0, 120);
}

async function listAssets(request: Request, env: MediaEnv) {
  const url = new URL(request.url);
  const query = normalizedQuery(url.searchParams.get("q"));
  const type = url.searchParams.get("type");
  const visibility = url.searchParams.get("visibility");
  const categoryId = url.searchParams.get("categoryId");
  const archived = url.searchParams.get("archived") === "true" ? 1 : 0;
  const status = url.searchParams.get("status") || "ready";
  const sort = url.searchParams.get("sort") === "size" ? "original_bytes" : "created_at";
  const direction = url.searchParams.get("direction") === "asc" ? "ASC" : "DESC";
  const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get("limit") || "24", 10) || 24, 1), 48);
  const offset = Math.max(Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0, 0);
  const clauses = ["a.is_archived = ?"];
  const values: Array<string | number> = [archived];
  if (status !== "all") { clauses.push("a.upload_status = ?"); values.push(status === "failed" ? "failed" : "ready"); }
  if (type === "image" || type === "video") { clauses.push("a.media_type = ?"); values.push(type); }
  if (visibility === "public" || visibility === "private") { clauses.push("a.visibility = ?"); values.push(visibility); }
  if (categoryId) { clauses.push("a.category_id = ?"); values.push(categoryId); }
  if (query) {
    const escaped = query.replace(/[\\%_]/g, "\\$&");
    clauses.push(`(a.display_name LIKE ? ESCAPE '\\' OR a.original_filename LIKE ? ESCAPE '\\'
      OR a.id LIKE ? OR EXISTS (SELECT 1 FROM media_asset_tags mt JOIN media_tags t ON t.id = mt.tag_id
        WHERE mt.asset_id = a.id AND t.name LIKE ? ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM media_categories mc WHERE mc.id = a.category_id AND mc.name LIKE ? ESCAPE '\\'))`);
    const pattern = `%${escaped}%`;
    values.push(pattern, pattern, pattern, pattern, pattern);
  }
  const where = clauses.join(" AND ");
  const count = await env.DB.prepare(`SELECT COUNT(*) AS total FROM media_assets a WHERE ${where}`).bind(...values).first<{ total: number }>();
  const rows = await env.DB.prepare(`
    SELECT a.*, c.name AS category_name FROM media_assets a
    LEFT JOIN media_categories c ON c.id = a.category_id
    WHERE ${where} ORDER BY a.${sort} ${direction}, a.id ASC LIMIT ? OFFSET ?
  `).bind(...values, limit, offset).all<MediaAssetRow>();
  const assets = rows.results || [];
  const ids = assets.map((asset) => asset.id);
  let tags: TagRow[] = [];
  let references: ReferenceRow[] = [];
  if (ids.length) {
    const placeholders = ids.map(() => "?").join(",");
    const [tagResult, referenceResult] = await Promise.all([
      env.DB.prepare(`SELECT at.asset_id, t.name FROM media_asset_tags at JOIN media_tags t ON t.id = at.tag_id WHERE at.asset_id IN (${placeholders}) ORDER BY t.name`)
        .bind(...ids).all<TagRow>(),
      env.DB.prepare(`SELECT asset_id, page_name, page_url FROM media_asset_references WHERE asset_id IN (${placeholders}) ORDER BY page_name`)
        .bind(...ids).all<ReferenceRow>(),
    ]);
    tags = tagResult.results || [];
    references = referenceResult.results || [];
  }
  const responseAssets = assets.map((asset) => ({
    id: asset.id,
    display_name: asset.display_name,
    original_filename: asset.original_filename,
    media_type: asset.media_type,
    original_mime_type: asset.original_mime_type,
    category_id: asset.category_id,
    category_name: asset.category_name || null,
    original_bytes: asset.original_bytes,
    public_bytes: asset.public_bytes,
    thumbnail_bytes: asset.thumbnail_bytes,
    width: asset.width,
    height: asset.height,
    duration_ms: asset.duration_ms,
    note_zh: asset.note_zh,
    alt_text_en: asset.alt_text_en,
    visibility: asset.visibility,
    upload_status: asset.upload_status,
    is_archived: asset.is_archived,
    created_at: asset.created_at,
    updated_at: asset.updated_at,
    public_url: asset.visibility === "public" && asset.upload_status === "ready" ? getPublicUrl(env, asset.public_key) : null,
    thumbnail_url: asset.visibility === "public" && asset.upload_status === "ready" ? getPublicUrl(env, asset.thumbnail_key) : null,
    tags: tags.filter((tag) => tag.asset_id === asset.id).map((tag) => tag.name),
    references: references.filter((reference) => reference.asset_id === asset.id).map(({ page_name, page_url }) => ({ pageName: page_name, pageUrl: page_url })),
  }));
  return json(request, { assets: responseAssets, total: Number(count?.total || 0), limit, offset });
}

async function getAsset(env: MediaEnv, id: string) {
  return env.DB.prepare("SELECT * FROM media_assets WHERE id = ? LIMIT 1").bind(id).first<MediaAssetRow>();
}

async function createUpload(request: Request, env: MediaEnv) {
  await cleanupExpiredMediaUploads(env);
  const body = await parseJson(request);
  const originalFilename = text(body?.originalFilename, 240).replace(/[\\/]/g, "_");
  const extension = extensionFor(originalFilename);
  const mimeType = text(body?.mimeType, 80).toLowerCase();
  const size = Number(body?.size);
  const clientSha256 = text(body?.sha256, 64).toLowerCase();
  const visibility = body?.visibility === "public" ? "public" : body?.visibility === "private" ? "private" : "";
  const publicConsent = body?.publicConsent === true;
  const categoryId = body?.categoryId === null || body?.categoryId === "" ? null : text(body?.categoryId, 80);
  const tags = safeTags(body?.tags);
  const references = safeReferences(body?.references);
  const mediaType = extension ? mediaTypeFor(extension) : null;
  const maxSize = mediaType === "image" ? IMAGE_LIMIT : VIDEO_LIMIT;
  const displayName = text(body?.displayName || originalFilename.replace(/\.[^.]+$/, ""), 180);
  const width = Number.isSafeInteger(body?.width) ? Number(body?.width) : null;
  const height = Number.isSafeInteger(body?.height) ? Number(body?.height) : null;
  const durationMs = Number.isSafeInteger(body?.durationMs) ? Number(body?.durationMs) : null;
  const batchId = text(body?.batchId, 36);
  const altText = text(body?.altText, 400);
  const note = text(body?.note, 2000);
  if (!extension || !mimeMatches(extension, mimeType) || !mediaType) return error(request, "文件格式不受支持。请上传 JPG、JPEG、PNG、WebP 或 MP4；WebM 和 HEIC 暂不支持。", 415);
  if (!Number.isSafeInteger(size) || size < 1 || size > maxSize) return error(request, mediaType === "image" ? "图片不能超过20MB。" : "视频不能超过50MB。", 413);
  if (!SHA256_PATTERN.test(clientSha256) || !validId(batchId)) return error(request, "文件校验信息或批次标识无效。", 400);
  if (!visibility || (visibility === "public" && !publicConsent)) return error(request, "选择公开素材前，必须确认素材可公开且不含个人信息。", 400);
  if (tags === null || references === null) return error(request, "标签或引用页面数据无效。", 400);
  if (mediaType === "image" && (width !== null || height !== null) && (!width || !height || width > 20_000 || height > 20_000)) {
    return error(request, "图片尺寸信息无效。", 400);
  }
  if (mediaType === "video" && durationMs !== null && (durationMs < 0 || durationMs > 86_400_000)) return error(request, "视频时长无效。", 400);
  if (!await categoryExists(env, categoryId)) return error(request, "所选分类不存在。", 400);
  const batchCount = await env.DB.prepare("SELECT COUNT(DISTINCT asset_id) AS count FROM media_upload_sessions WHERE batch_id = ?")
    .bind(batchId).first<{ count: number }>();
  if (Number(batchCount?.count || 0) >= MAX_UPLOADS_PER_BATCH) return error(request, "每批最多上传100个文件。", 413);
  const id = crypto.randomUUID();
  const originalKey = privateOriginalKey(id, extension);
  const sessionId = crypto.randomUUID();
  const chunkCount = Math.ceil(size / CHUNK_SIZE);
  const insert = env.DB.prepare(`INSERT INTO media_assets (
    id, display_name, original_filename, media_type, original_mime_type, original_extension,
    category_id, original_key, original_bytes, duration_ms, client_sha256, sha256, note_zh, alt_text_en,
    visibility, upload_status, width, height
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'uploading', ?, ?)`)
    .bind(id, displayName, originalFilename, mediaType, mimeType, extension, categoryId, originalKey,
      size, durationMs, clientSha256, note, altText, visibility, width, height);
  const createSession = env.DB.prepare(`INSERT INTO media_upload_sessions
    (id, batch_id, asset_id, target, expected_bytes, expected_chunks, mime_type, status)
    VALUES (?, ?, ?, 'original', ?, ?, ?, 'open')`).bind(sessionId, batchId, id, size, chunkCount, mimeType);
  try {
    await env.DB.batch([insert, createSession]);
    await syncAssetTags(env, id, tags);
    await replaceReferences(env, id, references);
  } catch (cause) {
    console.error(JSON.stringify({ event: "media_upload_init_failed", assetId: id, cause: cause instanceof Error ? cause.message : "unknown" }));
    await env.DB.batch([
      env.DB.prepare("UPDATE media_assets SET upload_status = 'failed', failed_reason = '上传任务初始化失败', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND upload_status = 'uploading'").bind(id),
      env.DB.prepare("UPDATE media_upload_sessions SET status = 'failed', last_error = 'init_failed' WHERE id = ? AND status = 'open'").bind(sessionId),
    ]).catch(() => undefined);
    return error(request, "创建上传任务失败，请重试。", 500);
  }
  return json(request, { assetId: id, uploadSessionId: sessionId, chunkSize: CHUNK_SIZE, chunks: chunkCount }, 201);
}

function startsWithBytes(bytes: Uint8Array, signature: number[]) {
  return signature.every((value, index) => bytes[index] === value);
}

function isWebp(bytes: Uint8Array) {
  return bytes.length >= 12 && startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46])
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
}

function validSignature(target: UploadSessionRow["target"], mimeType: string, bytes: Uint8Array) {
  if (target === "public" || target === "thumbnail") return mimeType === "image/webp" && isWebp(bytes);
  if (mimeType === "image/jpeg") return startsWithBytes(bytes, [0xff, 0xd8, 0xff]);
  if (mimeType === "image/png") return startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    && bytes.length >= 16 && bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52;
  if (mimeType === "image/webp") return isWebp(bytes);
  if (mimeType === "video/mp4") return bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
  return false;
}

function validCompleteSignature(target: UploadSessionRow["target"], mimeType: string, prefix: Uint8Array, tail: Uint8Array, size: number) {
  if (!validSignature(target, mimeType, prefix) || size < 12) return false;
  if (mimeType === "image/jpeg") return size >= 4 && tail.length >= 2 && tail[tail.length - 2] === 0xff && tail[tail.length - 1] === 0xd9;
  if (mimeType === "image/png") return size >= 33 && tail.length >= 8
    && startsWithBytes(tail.subarray(tail.length - 8), [0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  if (mimeType === "image/webp") {
    const riffSize = prefix[4] | (prefix[5] << 8) | (prefix[6] << 16) | (prefix[7] << 24);
    return size >= 20 && riffSize >>> 0 === size - 8;
  }
  if (mimeType === "video/mp4") {
    const firstBoxSize = (prefix[0] * 0x1000000) + (prefix[1] << 16) + (prefix[2] << 8) + prefix[3];
    return size >= 24 && firstBoxSize >= 12 && firstBoxSize <= size;
  }
  return false;
}

async function inspectStoredObject(bucket: R2Bucket, key: string, session: UploadSessionRow) {
  const object = await bucket.get(key);
  if (!object || object.size !== session.expected_bytes) throw new Error("stored object missing or size mismatch");

  const hash = createHash("sha256");
  const prefix = new Uint8Array(32);
  const tail = new Uint8Array(12);
  let prefixLength = 0;
  let tailLength = 0;
  let bytesRead = 0;
  const reader = object.body.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      bytesRead += value.byteLength;
      if (bytesRead > session.expected_bytes) throw new Error("stored object exceeds expected size");
      hash.update(value);
      if (prefixLength < prefix.byteLength) {
        const count = Math.min(prefix.byteLength - prefixLength, value.byteLength);
        prefix.set(value.subarray(0, count), prefixLength);
        prefixLength += count;
      }
      if (value.byteLength >= tail.byteLength) {
        tail.set(value.subarray(value.byteLength - tail.byteLength));
        tailLength = tail.byteLength;
      } else {
        const retain = Math.min(tailLength, tail.byteLength - value.byteLength);
        if (retain) tail.copyWithin(0, tailLength - retain, tailLength);
        tail.set(value, retain);
        tailLength = retain + value.byteLength;
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (bytesRead !== session.expected_bytes) throw new Error("stored object stream size mismatch");
  const actualSha256 = hash.digest("hex");
  const actualType = validCompleteSignature(session.target, session.mime_type, prefix.subarray(0, prefixLength), tail.subarray(0, tailLength), bytesRead);
  return { actualSha256, actualType, bytesRead };
}

async function uploadChunk(request: Request, env: MediaEnv, sessionId: string, indexText: string) {
  if (!validId(sessionId) || !/^\d{1,4}$/.test(indexText)) return error(request, "上传任务无效。", 400);
  const index = Number(indexText);
  const session = await env.DB.prepare("SELECT * FROM media_upload_sessions WHERE id = ? LIMIT 1")
    .bind(sessionId).first<UploadSessionRow>();
  if (!session || session.status !== "open") return error(request, "上传任务不存在或已结束。", 404);
  if (uploadSessionExpired(session.created_at, Date.now())) {
    await expireUploadSession(env, session);
    return error(request, "上传任务已超过24小时有效期，请重新选择文件上传。", 410);
  }
  if (index < 0 || index >= session.expected_chunks) return error(request, "分片序号无效。", 400);
  const expectedChunkBytes = index === session.expected_chunks - 1
    ? session.expected_bytes - CHUNK_SIZE * index
    : CHUNK_SIZE;
  const announcedLength = Number(request.headers.get("Content-Length") || 0);
  if (announcedLength > CHUNK_SIZE) return error(request, "单个上传分片不能超过4MiB。", 413);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength !== expectedChunkBytes) return error(request, "上传分片大小与任务不一致。", 400);
  if (index === 0 && !validSignature(session.target, session.mime_type, new Uint8Array(bytes).subarray(0, 32))) {
    return error(request, "文件内容与声明格式不匹配。", 415);
  }
  const key = uploadChunkKey(session.id, index);
  await env.MEDIA_PRIVATE.put(key, bytes, { httpMetadata: { contentType: "application/octet-stream", cacheControl: PRIVATE_CACHE } });
  return json(request, { ok: true, index, bytes: bytes.byteLength });
}

async function finishMultipart(env: MediaEnv, bucket: R2Bucket, key: string, session: UploadSessionRow, cacheControl: string) {
  for (let index = 0; index < session.expected_chunks; index += 1) {
    const staged = await env.MEDIA_PRIVATE.head(uploadChunkKey(session.id, index));
    const expectedBytes = index === session.expected_chunks - 1
      ? session.expected_bytes - CHUNK_SIZE * index
      : CHUNK_SIZE;
    if (!staged || staged.size !== expectedBytes) throw new Error("missing or invalid upload chunk");
  }
  const upload = await bucket.createMultipartUpload(key, {
    httpMetadata: { contentType: session.mime_type, cacheControl },
  });
  const uploadedParts: R2UploadedPart[] = [];
  try {
    for (let index = 0; index < session.expected_chunks; index += 2) {
      const pair: Uint8Array[] = [];
      for (let chunkIndex = index; chunkIndex < Math.min(index + 2, session.expected_chunks); chunkIndex += 1) {
        const object = await env.MEDIA_PRIVATE.get(uploadChunkKey(session.id, chunkIndex));
        const expectedBytes = chunkIndex === session.expected_chunks - 1
          ? session.expected_bytes - CHUNK_SIZE * chunkIndex
          : CHUNK_SIZE;
        if (!object || object.size !== expectedBytes) throw new Error("missing or invalid upload chunk");
        pair.push(new Uint8Array(await object.arrayBuffer()));
      }
      const value = new Uint8Array(pair.reduce((total, chunk) => total + chunk.byteLength, 0));
      let cursor = 0;
      for (const chunk of pair) { value.set(chunk, cursor); cursor += chunk.byteLength; }
      uploadedParts.push(await upload.uploadPart(uploadedParts.length + 1, value));
    }
    return await upload.complete(uploadedParts);
  } catch (cause) {
    await upload.abort().catch(() => undefined);
    throw cause;
  }
}

async function removeChunkObjects(env: MediaEnv, session: UploadSessionRow) {
  if (!validId(session.id) || !Number.isSafeInteger(session.expected_chunks) || session.expected_chunks < 1 || session.expected_chunks > 13) {
    throw new Error("unsafe upload session cleanup identity");
  }
  const keys = Array.from({ length: session.expected_chunks }, (_, index) => uploadChunkKey(session.id, index));
  await env.MEDIA_PRIVATE.delete(keys);
}

function uploadSessionExpired(createdAt: string, now: number) {
  const parsed = Date.parse(`${createdAt.replace(" ", "T")}Z`);
  return !Number.isFinite(parsed) || now - parsed >= UPLOAD_SESSION_TTL_MS;
}

async function expireUploadSession(env: MediaEnv, session: UploadSessionRow) {
  const asset = await getAsset(env, session.asset_id);
  if (!asset) {
    await removeChunkObjects(env, session);
    await env.DB.prepare("UPDATE media_upload_sessions SET status = 'failed', last_error = 'expired' WHERE id = ? AND status = 'open'")
      .bind(session.id).run();
    return;
  }

  // Only remove session-owned temporary chunks. Never delete originals here.
  await removeChunkObjects(env, session);
  if ((session.target === "public" || session.target === "thumbnail")
    && asset.visibility === "public" && asset.upload_status === "processing") {
    const publicKeys = [assetPublicKey(asset), assetThumbKey(asset.id)];
    await env.PRODUCT_IMAGES.delete(publicKeys);
    const stillPresent = await Promise.all(publicKeys.map((key) => env.PRODUCT_IMAGES.head(key)));
    if (stillPresent.some(Boolean)) throw new Error("public media cleanup verification failed");
  }

  const statements: D1PreparedStatement[] = [
    env.DB.prepare("UPDATE media_upload_sessions SET status = 'failed', last_error = 'expired' WHERE id = ? AND status = 'open'")
      .bind(session.id),
  ];
  if (session.target === "original" && ["uploading", "processing"].includes(asset.upload_status)) {
    statements.push(env.DB.prepare("UPDATE media_assets SET upload_status = 'failed', failed_reason = '上传会话超过24小时未完成；私有原件保留供恢复核查', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND upload_status IN ('uploading', 'processing')")
      .bind(asset.id));
  }
  if ((session.target === "public" || session.target === "thumbnail")
    && asset.visibility === "public" && asset.upload_status === "processing") {
    statements.push(env.DB.prepare(`UPDATE media_assets SET visibility = 'private', upload_status = 'ready', public_key = NULL,
      thumbnail_key = NULL, public_bytes = 0, thumbnail_bytes = 0, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND visibility = 'public' AND upload_status = 'processing'`).bind(asset.id));
  }
  await env.DB.batch(statements);
}

export async function cleanupExpiredMediaUploads(env: MediaEnv, now = Date.now(), limit = 50) {
  const sessions = await env.DB.prepare(`SELECT s.*, a.original_extension, a.visibility AS asset_visibility,
    a.upload_status AS asset_status FROM media_upload_sessions s
    JOIN media_assets a ON a.id = s.asset_id
    WHERE s.status = 'open' ORDER BY s.created_at ASC LIMIT ?`).bind(Math.min(100, Math.max(1, limit)))
    .all<UploadSessionRow>();
  let expired = 0;
  for (const session of sessions.results || []) {
    if (!uploadSessionExpired(session.created_at, now)) break;
    await expireUploadSession(env, session);
    expired += 1;
  }
  const terminalSessions = await env.DB.prepare(`SELECT * FROM media_upload_sessions
    WHERE status IN ('complete', 'failed') AND created_at < datetime(?, '-24 hours')
    ORDER BY created_at ASC LIMIT ?`).bind(new Date(now).toISOString().slice(0, 19).replace("T", " "), Math.min(100, Math.max(1, limit)))
    .all<UploadSessionRow>();
  for (const session of terminalSessions.results || []) {
    try {
      await removeChunkObjects(env, session);
      expired += 1;
    } catch {
      console.error(JSON.stringify({ event: "media_terminal_chunk_cleanup_failed", sessionId: validId(session.id) ? session.id : "invalid" }));
    }
  }
  return expired;
}

async function removeDuplicateOriginal(env: MediaEnv, asset: MediaAssetRow, session: UploadSessionRow, existingId: string) {
  // Preserve the private original for controlled diagnosis; do not auto-delete originals.
  await env.DB.batch([
    env.DB.prepare("UPDATE media_assets SET upload_status = 'failed', failed_reason = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND upload_status IN ('uploading', 'processing')")
      .bind(`与已有素材 ${existingId} 重复`, asset.id),
    env.DB.prepare("UPDATE media_upload_sessions SET status = 'failed', last_error = 'duplicate' WHERE id = ? AND status = 'open'")
      .bind(session.id),
  ]);
}

async function failOriginalUpload(env: MediaEnv, assetId: string, sessionId: string, reason: string) {
  await env.DB.batch([
    env.DB.prepare(`UPDATE media_assets SET upload_status = 'failed', failed_reason = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND upload_status IN ('uploading', 'processing')`).bind(reason, assetId),
    env.DB.prepare(`UPDATE media_upload_sessions SET status = 'failed', last_error = ?
      WHERE id = ? AND status = 'open'`).bind(reason, sessionId),
  ]);
}

async function publishVerifiedVideo(env: MediaEnv, asset: MediaAssetRow, request: Request) {
  if (!asset.sha256 || asset.sha256.toLowerCase() !== asset.client_sha256.toLowerCase()) {
    return error(request, "缺少有效的服务端原文件校验，未发布公开视频。", 409);
  }
  const checkSession = {
    target: "original", mime_type: asset.original_mime_type, expected_bytes: asset.original_bytes,
  } as UploadSessionRow;
  let source: R2ObjectBody | null;
  try {
    const verified = await inspectStoredObject(env.MEDIA_PRIVATE, asset.original_key, checkSession);
    if (!verified.actualType || verified.actualSha256 !== asset.sha256) {
      return error(request, "私有视频原件校验失败，未发布公开版本。", 409);
    }
    source = await env.MEDIA_PRIVATE.get(asset.original_key);
  } catch {
    return error(request, "私有视频原件无法完成服务端校验，未发布公开版本。", 503);
  }
  if (!source || source.size !== asset.original_bytes) return error(request, "私有原文件缺失或大小不符，未发布公开版本。", 503);
  const key = assetPublicKey(asset);
  try {
    const existing = await env.PRODUCT_IMAGES.head(key);
    let saved: R2Object;
    if (existing?.size === asset.original_bytes) {
      const verifiedPublic = await inspectStoredObject(env.PRODUCT_IMAGES, key, checkSession);
      if (verifiedPublic.actualType && verifiedPublic.actualSha256 === asset.sha256) {
        saved = existing;
      } else {
        await env.PRODUCT_IMAGES.delete(key);
        const replacement = await env.MEDIA_PRIVATE.get(asset.original_key);
        if (!replacement) return error(request, "私有视频原件读取失败，未完成公开发布。", 503);
        saved = await env.PRODUCT_IMAGES.put(key, replacement.body, {
          httpMetadata: { contentType: asset.original_mime_type, cacheControl: PUBLIC_CACHE },
        });
      }
    } else {
      if (existing) await env.PRODUCT_IMAGES.delete(key);
      saved = await env.PRODUCT_IMAGES.put(key, source.body, {
        httpMetadata: { contentType: asset.original_mime_type, cacheControl: PUBLIC_CACHE },
      });
    }
    if (saved.size !== asset.original_bytes) {
      await env.PRODUCT_IMAGES.delete(key).catch(() => undefined);
      return error(request, "公开视频大小校验失败，未完成发布。", 503);
    }
    const copied = await inspectStoredObject(env.PRODUCT_IMAGES, key, checkSession);
    if (!copied.actualType || copied.actualSha256 !== asset.sha256) {
      await env.PRODUCT_IMAGES.delete(key).catch(() => undefined);
      return error(request, "公开视频副本校验失败，未完成发布。", 503);
    }
    const update = await env.DB.prepare(`UPDATE media_assets SET public_key = ?, public_bytes = ?, upload_status = 'ready',
      updated_at = CURRENT_TIMESTAMP WHERE id = ? AND visibility = 'public' AND upload_status = 'processing' AND sha256 = ?`)
      .bind(key, saved.size, asset.id, asset.sha256).run();
    if (!update.meta.changes) {
      await env.PRODUCT_IMAGES.delete(key).catch(() => undefined);
      return error(request, "公开视频已保存但状态未能确认；请重试发布。", 503);
    }
  } catch {
    await env.PRODUCT_IMAGES.delete(key).catch(() => undefined);
    return error(request, "私有原文件已安全保存，公开视频复制失败；可稍后重试。", 503);
  }
  const updated = await getAsset(env, asset.id);
  return json(request, { ok: true, asset: updated ? publicAsset(env, updated) : null });
}

async function createDerivative(request: Request, env: MediaEnv, assetId: string) {
  if (!validId(assetId)) return error(request, "素材标识无效。", 400);
  const asset = await getAsset(env, assetId);
  if (!asset) return error(request, "未找到素材。", 404);
  if (asset.visibility !== "public" || !["processing", "ready"].includes(asset.upload_status)) {
    return error(request, "该素材当前不能生成公开图片版本。", 409);
  }
  const body = await parseJson(request);
  const target = body?.target === "thumbnail" ? "thumbnail" : body?.target === "public" ? "public" : null;
  const size = Number(body?.size);
  const width = Number(body?.width);
  const height = Number(body?.height);
  if (!target || !Number.isSafeInteger(size) || size < 1 || size > IMAGE_LIMIT || !Number.isSafeInteger(width)
    || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > 1600 || height > 1600) {
    return error(request, "公开图片尺寸、类型或大小无效。", 400);
  }
  if (target === "public" && asset.media_type !== "image") return error(request, "公开视频沿用原文件，不需要图片转换。", 400);
  if (target === "thumbnail" && (width > 400 || height > 400)) return error(request, "缩略图最长边不能超过400px。", 400);
  if ((target === "public" && asset.public_key) || (target === "thumbnail" && asset.thumbnail_key)) {
    return json(request, { completed: true, asset: publicAsset(env, asset) });
  }
  const open = await env.DB.prepare("SELECT * FROM media_upload_sessions WHERE asset_id = ? AND target = ? AND status = 'open' LIMIT 1")
    .bind(assetId, target).first<UploadSessionRow>();
  if (open && uploadSessionExpired(open.created_at, Date.now())) await expireUploadSession(env, open);
  else if (open) {
    if (open.expected_bytes !== size || open.width !== width || open.height !== height) return error(request, "该素材已有不同参数的未完成任务，请先重试或联系管理员处理。", 409);
    return json(request, { uploadSessionId: open.id, chunkSize: CHUNK_SIZE, chunks: open.expected_chunks, expectedBytes: open.expected_bytes, reused: true });
  }
  const originalSession = await env.DB.prepare("SELECT batch_id FROM media_upload_sessions WHERE asset_id = ? AND target = 'original' ORDER BY created_at LIMIT 1")
    .bind(assetId).first<{ batch_id: string }>();
  if (!originalSession) return error(request, "原始上传记录不存在。", 409);
  const id = crypto.randomUUID();
  const chunks = Math.ceil(size / CHUNK_SIZE);
  await env.DB.prepare(`INSERT INTO media_upload_sessions
    (id, batch_id, asset_id, target, expected_bytes, expected_chunks, mime_type, width, height, status)
    VALUES (?, ?, ?, ?, ?, ?, 'image/webp', ?, ?, 'open')`)
    .bind(id, originalSession.batch_id, assetId, target, size, chunks, width, height).run();
  return json(request, { uploadSessionId: id, chunkSize: CHUNK_SIZE, chunks }, 201);
}

async function finalizeUpload(request: Request, env: MediaEnv, sessionId: string) {
  if (!validId(sessionId)) return error(request, "上传任务无效。", 400);
  const session = await env.DB.prepare("SELECT * FROM media_upload_sessions WHERE id = ? LIMIT 1")
    .bind(sessionId).first<UploadSessionRow>();
  if (!session) return error(request, "未找到上传任务。", 404);
  if (session.status === "open" && uploadSessionExpired(session.created_at, Date.now())) {
    await expireUploadSession(env, session);
    return error(request, "上传任务已超过24小时有效期，请重新选择文件上传。", 410);
  }
  if (session.status === "failed") return error(request, "上传任务已失败，请重新上传。", 409);
  const asset = await getAsset(env, session.asset_id);
  if (!asset) return error(request, "未找到素材记录。", 404);

  if (session.target === "original") {
    if (session.status === "open") {
      let info: { actualSha256: string; actualType: boolean; bytesRead: number };
      try {
        const existing = await env.MEDIA_PRIVATE.head(asset.original_key);
        if (existing && existing.size !== session.expected_bytes) {
          await failOriginalUpload(env, asset.id, session.id, "existing_original_size_mismatch");
          return error(request, "已存在的私有原文件大小异常，任务已安全停止；原文件已保留供核查。", 409);
        }
        if (!existing) await finishMultipart(env, env.MEDIA_PRIVATE, asset.original_key, session, PRIVATE_CACHE);
        info = await inspectStoredObject(env.MEDIA_PRIVATE, asset.original_key, session);
      } catch (cause) {
        console.error(JSON.stringify({ event: "media_original_verify_failed", sessionId, cause: cause instanceof Error ? cause.message : "unknown" }));
        return error(request, "原文件尚未完整写入或无法验证；分片和任务记录已保留，可重试。", 503);
      }
      if (!info.actualType) {
        await failOriginalUpload(env, asset.id, session.id, "content_signature_mismatch");
        return error(request, "文件内容与声明的图片或视频格式不匹配；未生成公开地址。", 415);
      }
      if (!SHA256_PATTERN.test(asset.client_sha256) || info.actualSha256.toLowerCase() !== asset.client_sha256.toLowerCase()) {
        await failOriginalUpload(env, asset.id, session.id, "client_server_sha256_mismatch");
        return error(request, "文件完整性校验失败；服务端计算值与客户端不一致，素材未就绪且未生成公开地址。", 422);
      }
      let results: D1Result[];
      try {
        results = await env.DB.batch([
          env.DB.prepare(`UPDATE media_assets SET sha256 = ?, upload_status = CASE WHEN visibility = 'private' THEN 'ready' ELSE 'processing' END,
            failed_reason = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND upload_status = 'uploading'
            AND original_bytes = ? AND client_sha256 = ? AND original_key = ?`)
            .bind(info.actualSha256, asset.id, session.expected_bytes, asset.client_sha256, asset.original_key),
          env.DB.prepare(`UPDATE media_upload_sessions SET status = 'complete', completed_at = CURRENT_TIMESTAMP, last_error = ''
            WHERE id = ? AND status = 'open'`).bind(session.id),
        ]);
      } catch (cause) {
        const duplicate = await env.DB.prepare(`SELECT id, display_name FROM media_assets WHERE sha256 = ? AND id <> ?
          AND upload_status IN ('processing', 'ready') ORDER BY created_at LIMIT 1`)
          .bind(info.actualSha256, asset.id).first<{ id: string; display_name: string }>().catch(() => null);
        if (duplicate) {
          await removeDuplicateOriginal(env, asset, session, duplicate.id);
          return json(request, { duplicate: true, existing: duplicate }, 409);
        }
        console.error(JSON.stringify({ event: "media_original_database_finalize_failed", sessionId, cause: cause instanceof Error ? cause.message : "unknown" }));
        return error(request, "文件已通过完整性校验，但数据库暂时未确认；可安全重试。", 503);
      }
      if (Number(results?.[0]?.meta?.changes || 0) !== 1 || Number(results?.[1]?.meta?.changes || 0) !== 1) {
        const latest = await env.DB.prepare("SELECT status FROM media_upload_sessions WHERE id = ? LIMIT 1").bind(session.id).first<{ status: string }>();
        if (latest?.status !== "complete") return error(request, "上传状态并发变化，文件已保留，可安全重试。", 409);
      }
      const fresh = await getAsset(env, asset.id);
      if (!fresh) return error(request, "素材状态读取失败；已验证文件保留在私有存储，可重试。", 503);
      let response: Response;
      if (fresh.visibility === "public" && fresh.media_type === "video") {
        response = await publishVerifiedVideo(env, fresh, request);
      } else {
        response = json(request, { ok: true, duplicate: false,
          needsDerivatives: fresh.visibility === "public" && fresh.media_type === "image", asset: publicAsset(env, fresh) });
      }
      if (response.ok) {
        try { await removeChunkObjects(env, session); }
        catch { console.error(JSON.stringify({ event: "media_chunk_cleanup_failed", sessionId })); }
      }
      return response;
    }
    if (session.status === "complete") {
      if (!asset.sha256 || asset.sha256.toLowerCase() !== asset.client_sha256.toLowerCase()) {
        return error(request, "已完成任务缺少可信服务端哈希，未返回公开地址。", 409);
      }
      if (asset.visibility === "public" && asset.media_type === "video" && asset.upload_status === "processing") {
        const response = await publishVerifiedVideo(env, asset, request);
        if (response.ok) {
          try { await removeChunkObjects(env, session); } catch { console.error(JSON.stringify({ event: "media_chunk_cleanup_failed", sessionId })); }
        }
        return response;
      }
      return json(request, { ok: true, duplicate: false,
        needsDerivatives: asset.visibility === "public" && asset.media_type === "image" && asset.upload_status === "processing",
        asset: publicAsset(env, asset) });
    }
  }

  if (session.status === "complete") {
    if (asset.visibility === "public" && asset.upload_status === "processing" && asset.public_key && asset.thumbnail_key) {
      await env.DB.prepare(`UPDATE media_assets SET upload_status = 'ready', updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND visibility = 'public' AND upload_status = 'processing' AND public_key IS NOT NULL AND thumbnail_key IS NOT NULL`)
        .bind(asset.id).run();
    }
    const completed = await getAsset(env, asset.id);
    return json(request, { ok: true, asset: completed ? publicAsset(env, completed) : null });
  }
  if (session.status !== "open") return error(request, "上传任务已结束。", 409);
  const targetKey = session.target === "thumbnail" ? assetThumbKey(asset.id) : assetPublicKey(asset);
  try {
    const existing = await env.PRODUCT_IMAGES.head(targetKey);
    if (existing && existing.size !== session.expected_bytes) await env.PRODUCT_IMAGES.delete(targetKey);
    if (!await env.PRODUCT_IMAGES.head(targetKey)) await finishMultipart(env, env.PRODUCT_IMAGES, targetKey, session, PUBLIC_CACHE);
    const verified = await inspectStoredObject(env.PRODUCT_IMAGES, targetKey, session);
    if (!verified.actualType) {
      await env.PRODUCT_IMAGES.delete(targetKey);
      await env.DB.prepare("UPDATE media_upload_sessions SET status = 'failed', last_error = 'content_signature_mismatch' WHERE id = ? AND status = 'open'")
        .bind(session.id).run();
      return error(request, "公开衍生文件不是有效的WebP容器，未关联到素材。", 415);
    }
    const statement = session.target === "public"
      ? env.DB.prepare(`UPDATE media_assets SET public_key = ?, public_bytes = ?, width = ?, height = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND visibility = 'public' AND upload_status = 'processing'`)
        .bind(targetKey, verified.bytesRead, session.width, session.height, asset.id)
      : env.DB.prepare(`UPDATE media_assets SET thumbnail_key = ?, thumbnail_bytes = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND visibility = 'public' AND upload_status = 'processing'`)
        .bind(targetKey, verified.bytesRead, asset.id);
    const results = await env.DB.batch([
      statement,
      env.DB.prepare(`UPDATE media_upload_sessions SET status = 'complete', completed_at = CURRENT_TIMESTAMP, last_error = ''
        WHERE id = ? AND status = 'open'`).bind(session.id),
    ]);
    if (Number(results?.[0]?.meta?.changes || 0) !== 1 || Number(results?.[1]?.meta?.changes || 0) !== 1) {
      return error(request, "衍生文件已写入，但素材状态未确认；请安全重试。", 503);
    }
    const updatedAsset = await getAsset(env, asset.id);
    if (updatedAsset?.public_key && updatedAsset.thumbnail_key && updatedAsset.visibility === "public") {
      await env.DB.prepare(`UPDATE media_assets SET upload_status = 'ready', updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND visibility = 'public' AND upload_status = 'processing' AND public_key IS NOT NULL AND thumbnail_key IS NOT NULL`)
        .bind(asset.id).run();
    }
    try { await removeChunkObjects(env, session); } catch { console.error(JSON.stringify({ event: "media_chunk_cleanup_failed", sessionId })); }
    const finalAsset = await getAsset(env, asset.id);
    return json(request, { ok: true, asset: finalAsset ? publicAsset(env, finalAsset) : null });
  } catch (cause) {
    console.error(JSON.stringify({ event: "media_derivative_finalize_failed", sessionId, cause: cause instanceof Error ? cause.message : "unknown" }));
    return error(request, "衍生文件保存或校验失败；任务和分片已保留，可重试。", 503);
  }
}

function publicAsset(env: MediaEnv, asset: MediaAssetRow) {
  return {
    id: asset.id, displayName: asset.display_name, originalFilename: asset.original_filename,
    mediaType: asset.media_type, originalMimeType: asset.original_mime_type,
    categoryId: asset.category_id, originalBytes: asset.original_bytes,
    publicBytes: asset.public_bytes, thumbnailBytes: asset.thumbnail_bytes,
    width: asset.width, height: asset.height, durationMs: asset.duration_ms,
    note: asset.note_zh, altText: asset.alt_text_en, visibility: asset.visibility,
    uploadStatus: asset.upload_status, archived: asset.is_archived === 1,
    hasPublicFile: Boolean(asset.public_key), hasThumbnail: Boolean(asset.thumbnail_key),
    publicUrl: asset.visibility === "public" && asset.upload_status === "ready" ? getPublicUrl(env, asset.public_key) : null,
    thumbnailUrl: asset.visibility === "public" && asset.upload_status === "ready" ? getPublicUrl(env, asset.thumbnail_key) : null,
    createdAt: asset.created_at, updatedAt: asset.updated_at,
  };
}

async function getAssetDetail(request: Request, env: MediaEnv, assetId: string) {
  if (!validId(assetId)) return error(request, "素材标识无效。", 400);
  const asset = await getAsset(env, assetId);
  if (!asset) return error(request, "未找到素材。", 404);
  return json(request, { asset: await assetDetailPayload(env, asset) });
}

async function assetDetailPayload(env: MediaEnv, asset: MediaAssetRow) {
  const assetId = asset.id;
  const [tagRows, referenceRows, category] = await Promise.all([
    env.DB.prepare("SELECT t.name FROM media_asset_tags at JOIN media_tags t ON t.id = at.tag_id WHERE at.asset_id = ? ORDER BY t.name")
      .bind(assetId).all<{ name: string }>(),
    env.DB.prepare("SELECT page_name, page_url FROM media_asset_references WHERE asset_id = ? ORDER BY page_name")
      .bind(assetId).all<{ page_name: string; page_url: string }>(),
    asset.category_id
      ? env.DB.prepare("SELECT name FROM media_categories WHERE id = ? LIMIT 1").bind(asset.category_id).first<{ name: string }>()
      : Promise.resolve(null),
  ]);
  return {
    ...publicAsset(env, asset), categoryName: category?.name || "",
    tags: (tagRows.results || []).map((row) => row.name),
    references: (referenceRows.results || []).map((row) => ({ pageName: row.page_name, pageUrl: row.page_url })),
  };
}

async function updateAsset(request: Request, env: MediaEnv, assetId: string) {
  if (!validId(assetId)) return error(request, "素材标识无效。", 400);
  const asset = await getAsset(env, assetId);
  if (!asset) return error(request, "未找到素材。", 404);
  const body = await parseJson(request);
  if (!body) return error(request, "请求内容无效。", 400);
  const displayName = text(body.displayName, 180);
  const categoryId = body.categoryId === null || body.categoryId === "" ? null : text(body.categoryId, 80);
  const tags = safeTags(body.tags);
  const references = safeReferences(body.references);
  const note = text(body.note, 2000);
  const altText = text(body.altText, 400);
  if (!displayName || tags === null || references === null) return error(request, "名称、标签或引用页面无效。", 400);
  if (!await categoryExists(env, categoryId)) return error(request, "所选分类不存在。", 400);
  const visibility = body.visibility === "private" ? "private" : body.visibility === "public" ? "public" : asset.visibility;
  if (visibility === "public" && (!asset.public_key || asset.upload_status !== "ready")) return error(request, "请先完成公开文件处理。", 409);
  if (visibility === "private" && asset.visibility === "public") {
    const publicKey = assetPublicKey(asset);
    const thumbnailKey = assetThumbKey(asset.id);
    if (!validId(asset.id) || (asset.public_key && asset.public_key !== publicKey)
      || (asset.thumbnail_key && asset.thumbnail_key !== thumbnailKey)) return error(request, "公开对象路径不符合媒体库安全范围，已拒绝撤销。", 409);
    try {
      const pending = await env.DB.prepare(`UPDATE media_assets SET upload_status = 'processing', failed_reason = '撤销公开待完成',
        updated_at = CURRENT_TIMESTAMP WHERE id = ? AND visibility = 'public' AND upload_status IN ('ready', 'processing')`)
        .bind(assetId).run();
      if (!pending.meta.changes) return error(request, "素材状态已变化，请刷新后重试撤销公开。", 409);
      await env.PRODUCT_IMAGES.delete([publicKey, thumbnailKey]);
      const remaining = await Promise.all([publicKey, thumbnailKey].map((key) => env.PRODUCT_IMAGES.head(key)));
      if (remaining.some(Boolean)) return error(request, "公开对象删除尚未完成；素材仍标记为待撤销，CDN或源站可能仍可访问，请重试。", 503);
      const purge = await purgePublicMediaCache(env, asset.id, publicKey, thumbnailKey);
      if (!purge.ok) {
        await env.DB.prepare(`UPDATE media_assets SET failed_reason = '公开缓存清理待重试', updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND visibility = 'public' AND upload_status = 'processing'`).bind(assetId).run().catch(() => undefined);
        return error(request, "公开源站对象已移除，但CDN缓存清理未确认；素材状态保留为待撤销，请重试。", 503);
      }
    }
    catch {
      await env.DB.prepare(`UPDATE media_assets SET failed_reason = '撤销公开待重试', updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND visibility = 'public' AND upload_status = 'processing'`).bind(assetId).run().catch(() => undefined);
      return error(request, "公开对象撤销未能完成；素材没有标记为已撤销，请重试。", 503);
    }
  }
  let saved;
  try {
    saved = await env.DB.prepare(`UPDATE media_assets SET display_name = ?, category_id = ?, note_zh = ?, alt_text_en = ?, visibility = ?,
      public_key = CASE WHEN ? = 'private' THEN NULL ELSE public_key END,
      thumbnail_key = CASE WHEN ? = 'private' THEN NULL ELSE thumbnail_key END,
      public_bytes = CASE WHEN ? = 'private' THEN 0 ELSE public_bytes END,
      thumbnail_bytes = CASE WHEN ? = 'private' THEN 0 ELSE thumbnail_bytes END,
      upload_status = CASE WHEN ? = 1 AND upload_status = 'processing' THEN 'ready' ELSE upload_status END,
      failed_reason = CASE WHEN ? = 'private' THEN '' ELSE failed_reason END,
      updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .bind(displayName, categoryId, note, altText, visibility, visibility, visibility, visibility, visibility,
        visibility === "private" && asset.visibility === "public" ? 1 : 0, visibility, assetId).run();
  } catch {
    return error(request, visibility === "private" && asset.visibility === "public"
      ? "公开对象已移除，但数据库尚未确认撤销状态；请重试，当前不会生成素材公开链接。"
      : "素材信息保存失败，请重试。", 503);
  }
  if (!saved.meta.changes) return error(request, "素材状态已变化，未确认保存结果，请刷新后重试。", 409);
  try {
    await syncAssetTags(env, assetId, tags);
    await replaceReferences(env, assetId, references);
  } catch {
    return error(request, "素材基础信息已保存，但标签或引用记录未完成同步；请重新保存。", 503);
  }
  const updated = await getAsset(env, assetId);
  const revoked = visibility === "private" && asset.visibility === "public";
  return json(request, { asset: updated ? await assetDetailPayload(env, updated) : null,
    notice: revoked
      ? isMediaStaging(env)
        ? "隔离环境的公开源站对象已删除并核验；此 workers.dev 验收未执行生产自定义域名的 CDN 清理。浏览器或第三方已缓存、下载的副本无法追回。"
        : "公开源站对象已删除并核验，Cloudflare 已确认清理这两个素材专属公开 URL 的边缘缓存。浏览器或第三方已缓存、下载的副本无法追回。"
      : undefined });
}

async function preparePublic(request: Request, env: MediaEnv, assetId: string) {
  if (!validId(assetId)) return error(request, "素材标识无效。", 400);
  const body = await parseJson(request);
  if (body?.publicConsent !== true) return error(request, "请先确认素材可公开展示且不含个人信息。", 400);
  const asset = await getAsset(env, assetId);
  if (!asset || asset.upload_status !== "ready") return error(request, "未找到可发布的已完成素材。", 404);
  if (asset.visibility === "public") return json(request, { asset: publicAsset(env, asset), alreadyPublic: true });
  if (asset.media_type === "video") {
    if (!asset.sha256 || asset.sha256.toLowerCase() !== asset.client_sha256.toLowerCase()) {
      return error(request, "缺少有效的服务端原文件校验，未发布公开视频。", 409);
    }
    const claim = await env.DB.prepare(`UPDATE media_assets SET visibility = 'public', upload_status = 'processing', updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND visibility = 'private' AND upload_status = 'ready' AND sha256 = ?`)
      .bind(assetId, asset.sha256).run();
    if (!claim.meta.changes) return error(request, "素材状态已变化，请刷新后重试公开操作。", 409);
    const publishing = await getAsset(env, assetId);
    if (!publishing) return error(request, "公开状态初始化失败。", 503);
    return publishVerifiedVideo(env, publishing, request);
  }
  await env.DB.prepare(`UPDATE media_assets SET visibility = 'public', upload_status = 'processing', public_key = NULL,
    thumbnail_key = NULL, public_bytes = 0, thumbnail_bytes = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND visibility = 'private'`)
    .bind(assetId).run();
  return json(request, { asset: publicAsset(env, (await getAsset(env, assetId)) as MediaAssetRow), needsDerivatives: true });
}

async function changeArchive(request: Request, env: MediaEnv, assetId: string, archived: boolean) {
  if (!validId(assetId)) return error(request, "素材标识无效。", 400);
  const result = await env.DB.prepare(`UPDATE media_assets SET is_archived = ?, archived_at = ${archived ? "CURRENT_TIMESTAMP" : "NULL"},
      updated_at = CURRENT_TIMESTAMP WHERE id = ? AND upload_status = 'ready'`)
    .bind(archived ? 1 : 0, assetId).run();
  if (!result.meta.changes) return error(request, "未找到可归档的已完成素材。", 404);
  return json(request, { ok: true, archived });
}

async function bulkAction(request: Request, env: MediaEnv, action: "category" | "archive" | "restore") {
  const body = await parseJson(request);
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.filter((id): id is string => typeof id === "string" && validId(id)))] : [];
  if (ids.length < 1 || ids.length > 100) return error(request, "请一次选择1至100个素材。", 400);
  const placeholders = ids.map(() => "?").join(",");
  if (action === "category") {
    const categoryId = body?.categoryId === null || body?.categoryId === "" ? null : text(body?.categoryId, 80);
    if (!await categoryExists(env, categoryId)) return error(request, "所选分类不存在。", 400);
    const result = await env.DB.prepare(`UPDATE media_assets SET category_id = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id IN (${placeholders}) AND upload_status = 'ready'`).bind(categoryId, ...ids).run();
    return json(request, { ok: true, changed: result.meta.changes || 0 });
  }
  const archived = action === "archive" ? 1 : 0;
  const result = await env.DB.prepare(`UPDATE media_assets SET is_archived = ?, archived_at = ${archived ? "CURRENT_TIMESTAMP" : "NULL"},
    updated_at = CURRENT_TIMESTAMP WHERE id IN (${placeholders}) AND upload_status = 'ready'`).bind(archived, ...ids).run();
  return json(request, { ok: true, changed: result.meta.changes || 0, archived: Boolean(archived) });
}

function parseRangeHeader(value: string | null, size: number): { offset: number; length: number } | null {
  if (!value) return null;
  const match = value.trim().match(/^bytes=(\d*)-(\d*)$/i);
  if (!match || (!match[1] && !match[2]) || size < 1) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix < 1) return null;
    const length = Math.min(suffix, size);
    return { offset: size - length, length };
  }
  const offset = Number(match[1]);
  const requestedEnd = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(requestedEnd) || offset < 0 || requestedEnd < offset || offset >= size) return null;
  return { offset, length: Math.min(requestedEnd, size - 1) - offset + 1 };
}

async function getPrivateOriginal(request: Request, env: MediaEnv, assetId: string) {
  if (!validId(assetId)) return new Response("Not found", { status: 404, headers: { "Cache-Control": PRIVATE_CACHE } });
  const asset = await getAsset(env, assetId);
  if (!asset || !["ready", "processing"].includes(asset.upload_status)) return new Response("Not found", { status: 404, headers: { "Cache-Control": PRIVATE_CACHE } });
  const requestedRange = request.headers.get("Range");
  const range = parseRangeHeader(requestedRange, asset.original_bytes);
  if (requestedRange && !range) return new Response(null, { status: 416, headers: { "Cache-Control": PRIVATE_CACHE, "Content-Range": `bytes */${asset.original_bytes}` } });
  const object = await env.MEDIA_PRIVATE.get(asset.original_key, range ? { range } : undefined);
  if (!object) return new Response("Not found", { status: 404, headers: { "Cache-Control": PRIVATE_CACHE } });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control", PRIVATE_CACHE);
  headers.set("Content-Disposition", "inline");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Accept-Ranges", "bytes");
  headers.set("Content-Type", asset.original_mime_type);
  headers.set("Content-Length", String(range?.length ?? object.size));
  headers.set("ETag", object.httpEtag);
  let status = 200;
  if (range) {
    status = 206;
    headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
  }
  return new Response(request.method === "HEAD" ? null : object.body, { status, headers });
}

async function servePublicAsset(request: Request, env: MediaEnv, path: string) {
  const match = path.match(/^assets\/([0-9a-f-]{36}(?:-thumb)?\.(?:webp|mp4))$/i);
  if (!match) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const key = `assets/${match[1]}`;
  const id = match[1].replace(/-thumb\.webp$/i, "").replace(/\.(?:webp|mp4)$/i, "");
  if (!validId(id)) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const asset = await getAsset(env, id);
  if (!asset || asset.visibility !== "public" || asset.upload_status !== "ready"
    || ![asset.public_key, asset.thumbnail_key].includes(key)) {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const assetBytes = key === asset.public_key ? asset.public_bytes : asset.thumbnail_bytes;
  const requestedRange = request.headers.get("Range");
  const range = parseRangeHeader(requestedRange, assetBytes);
  if (requestedRange && !range) return new Response(null, { status: 416, headers: { "Cache-Control": "no-store", "Content-Range": `bytes */${assetBytes}` } });
  const object = await env.PRODUCT_IMAGES.get(key, range ? { range } : undefined);
  if (!object) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control", PUBLIC_CACHE);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Accept-Ranges", "bytes");
  headers.set("Content-Length", String(range?.length ?? object.size));
  headers.set("ETag", object.httpEtag);
  let status = 200;
  if (range) {
    status = 206;
    headers.set("Content-Range", `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
  }
  return new Response(request.method === "HEAD" ? null : object.body, { status, headers });
}

async function retryVideoPublish(request: Request, env: MediaEnv, assetId: string) {
  if (!validId(assetId)) return error(request, "素材标识无效。", 400);
  const asset = await getAsset(env, assetId);
  if (!asset || asset.media_type !== "video" || asset.visibility !== "public") return error(request, "公开视频任务不存在。", 404);
  if (!asset.sha256 || asset.upload_status !== "processing") return error(request, "视频尚未完成私有原件校验或当前状态不可重试。", 409);
  return publishVerifiedVideo(env, asset, request);
}

export async function handleMediaRequest(request: Request, env: MediaEnv, pathname: string): Promise<Response | null> {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] === "assets" && ["GET", "HEAD"].includes(request.method)) {
    return servePublicAsset(request, env, segments.join("/"));
  }
  if (segments[0] !== "admin" || segments[1] !== "media") return null;
  const rest = segments.slice(2);
  if (request.method === "GET" && rest.length === 1 && rest[0] === "overview") return mediaOverview(request, env);
  if (request.method === "GET" && rest.length === 1 && rest[0] === "categories") return listCategories(request, env);
  if (request.method === "POST" && rest.length === 1 && rest[0] === "categories") return saveCategory(request, env);
  if (request.method === "PATCH" && rest.length === 2 && rest[0] === "categories") return saveCategory(request, env, rest[1]);
  if (request.method === "GET" && rest.length === 1 && rest[0] === "assets") return listAssets(request, env);
  if (request.method === "GET" && rest.length === 2 && rest[0] === "assets") return getAssetDetail(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 1 && rest[0] === "uploads") return createUpload(request, env);
  if (request.method === "PUT" && rest.length === 4 && rest[0] === "uploads" && rest[2] === "parts") {
    return uploadChunk(request, env, rest[1], rest[3]);
  }
  if (request.method === "POST" && rest.length === 3 && rest[0] === "uploads" && rest[2] === "complete") return finalizeUpload(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "derivatives") return createDerivative(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "prepare-public") return preparePublic(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "retry-public") return retryVideoPublish(request, env, rest[1]);
  if (request.method === "PATCH" && rest.length === 2 && rest[0] === "assets") return updateAsset(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "archive") return changeArchive(request, env, rest[1], true);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "restore") return changeArchive(request, env, rest[1], false);
  if (request.method === "POST" && rest.length === 1 && rest[0] === "bulk-category") return bulkAction(request, env, "category");
  if (request.method === "POST" && rest.length === 1 && rest[0] === "bulk-archive") return bulkAction(request, env, "archive");
  if (request.method === "POST" && rest.length === 1 && rest[0] === "bulk-restore") return bulkAction(request, env, "restore");
  if (request.method === "GET" && rest.length === 4 && rest[0] === "private" && rest[1] === "assets" && rest[3] === "original") {
    return getPrivateOriginal(request, env, rest[2]);
  }
  return null;
}

export const mediaConstants = {
  imageLimit: IMAGE_LIMIT,
  videoLimit: VIDEO_LIMIT,
  chunkSize: CHUNK_SIZE,
  maxBatch: MAX_UPLOADS_PER_BATCH,
  defaultCategories: CATEGORY_NAMES,
  privateCache: PRIVATE_CACHE,
  publicCache: PUBLIC_CACHE,
};
