import { createHash } from "node:crypto";
import { categoryKeyForLegacyId, ensureUploadFolder, handleMediaFolderRequest } from "./mediaFolders";
import { standaloneMedia, standaloneProductMatches, unfiledProductMedia } from "./mediaV3Queries";

const IMAGE_LIMIT = 20 * 1024 * 1024;
const VIDEO_LIMIT = 50 * 1024 * 1024;
const CHUNK_SIZE = 4 * 1024 * 1024;
const MULTIPART_HEAD_CONCURRENCY = 4;
const MULTIPART_PART_CONCURRENCY = 2;
const MAX_UPLOADS_PER_BATCH = 100;
const MAX_UPLOAD_INIT_WAVE = 25;
const CLEANUP_COOLDOWN_MS = 30_000;
const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
let lastHotCleanupAt = 0;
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
  folder_id?: string | null;
  display_name_base?: string;
  sequence_number?: number | null;
  upload_request_id?: string | null;
  deleted_at?: string | null;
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
  duplicate_policy?: "reuse" | "independent" | "skip";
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

function uploadExtension(filename: string, mime: string): string | null {
  const extension = extensionFor(filename);
  if (!extension) return null;
  if (extension === "mp4") return mime === "video/mp4" ? extension : null;
  // The original filename is kept for reference. The archive extension follows the
  // declared image format, which is verified against the bytes during upload.
  if (mime === "image/jpeg") return extension === "jpeg" ? "jpeg" : "jpg";
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  return null;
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
  if (isLoopbackOrigin(env.MEDIA_LOCAL_ORIGIN) && isLoopbackOrigin(env.MEDIA_PUBLIC_BASE_URL)) {
    return { ok: true as const, mode: "local-source-only" as const };
  }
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

function assetTagStatements(env: MediaEnv, assetId: string, tags: string[]) {
  const statements: D1PreparedStatement[] = [env.DB.prepare("DELETE FROM media_asset_tags WHERE asset_id = ?").bind(assetId)];
  for (const tag of tags) {
    const tagId = crypto.randomUUID();
    statements.push(env.DB.prepare("INSERT OR IGNORE INTO media_tags (id, name) VALUES (?, ?)").bind(tagId, tag));
    statements.push(env.DB.prepare(
      "INSERT OR IGNORE INTO media_asset_tags (asset_id, tag_id) SELECT ?, id FROM media_tags WHERE name = ? COLLATE NOCASE",
    ).bind(assetId, tag));
  }
  return statements;
}

function assetReferenceStatements(env: MediaEnv, assetId: string, references: Array<{ pageName: string; pageUrl: string }>) {
  const statements: D1PreparedStatement[] = [env.DB.prepare("DELETE FROM media_asset_references WHERE asset_id = ?").bind(assetId)];
  for (const reference of references) {
    statements.push(env.DB.prepare(
      "INSERT OR IGNORE INTO media_asset_references (id, asset_id, page_name, page_url) VALUES (?, ?, ?, ?)",
    ).bind(crypto.randomUUID(), assetId, reference.pageName, reference.pageUrl));
  }
  return statements;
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

function sequencedDisplayName(baseValue: string, sequence: number | null | undefined, extension: string) {
  const base = text(baseValue, 150).replace(/\s+-\s+\d+\.[a-z0-9]{1,8}$/i, "").replace(/\.[a-z0-9]{1,8}$/i, "").trim();
  return sequence && sequence > 0
    ? `${base || "素材"} - ${String(sequence).padStart(3, "0")}.${extension.toLowerCase()}`
    : text(baseValue, 180);
}

async function listAssets(request: Request, env: MediaEnv) {
  const url = new URL(request.url);
  const query = normalizedQuery(url.searchParams.get("q"));
  const type = url.searchParams.get("type");
  const visibility = url.searchParams.get("visibility");
  const categoryId = url.searchParams.get("categoryId");
  const archived = url.searchParams.get("archived") === "true" ? 1 : 0;
  const deleted = url.searchParams.get("deleted") === "true";
  const folderId = text(url.searchParams.get("folderId"), 100);
  const status = url.searchParams.get("status") || "ready";
  const sort = url.searchParams.get("sort") === "size" ? "original_bytes" : "created_at";
  const direction = url.searchParams.get("direction") === "asc" ? "ASC" : "DESC";
  const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get("limit") || "24", 10) || 24, 1), 48);
  const offset = Math.max(Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0, 0);
  const clauses = ["a.is_archived = ?", deleted ? "a.deleted_at IS NOT NULL" : "a.deleted_at IS NULL"];
  const values: Array<string | number> = [archived];
  if (url.searchParams.get("standalone") === "1") {
    clauses.push(standaloneMedia);
    const productCode = text(url.searchParams.get("productCode"), 120);
    if (productCode) {
      clauses.push(standaloneProductMatches);
      values.push(productCode, productCode, productCode);
    } else if (url.searchParams.get("unfiled") === "1") clauses.push(unfiledProductMedia);
  }
  if (folderId) { clauses.push("a.folder_id = ?"); values.push(folderId); }
  if (status !== "all") { clauses.push("a.upload_status = ?"); values.push(status === "failed" ? "failed" : "ready"); }
  if (type === "image" || type === "video") { clauses.push("a.media_type = ?"); values.push(type); }
  if (visibility === "public" || visibility === "private") { clauses.push("a.visibility = ?"); values.push(visibility); }
  if (categoryId) {
    const aliases: Record<string, string[]> = { "cat-product": ["cat-product", "cat-sizing"], "cat-other": ["cat-other","cat-campaign"], "cat-production": ["cat-production","cat-factory"], "cat-packing": ["cat-packing","cat-delivery"] };
    const ids = url.searchParams.get("flat") === "1" ? aliases[categoryId] || [categoryId] : [categoryId];
    clauses.push(`(a.category_id IN (${ids.map(() => "?").join(",")})${categoryId === "cat-other" && ids.length > 1 ? " OR a.category_id IS NULL" : ""})`);
    values.push(...ids);
  }
  if (query) {
    const escaped = query.replace(/[\\%_]/g, "\\$&");
    clauses.push(`(a.display_name LIKE ? ESCAPE '\\' OR a.original_filename LIKE ? ESCAPE '\\'
      OR a.id LIKE ? OR EXISTS (SELECT 1 FROM media_asset_tags mt JOIN media_tags t ON t.id = mt.tag_id
        WHERE mt.asset_id = a.id AND t.name LIKE ? ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM media_categories mc WHERE mc.id = a.category_id AND mc.name LIKE ? ESCAPE '\\')
      OR EXISTS (SELECT 1 FROM media_asset_products p WHERE p.asset_id=a.id AND (p.product_code LIKE ? ESCAPE '\\' OR p.product_title_snapshot LIKE ? ESCAPE '\\'))
      OR EXISTS (SELECT 1 FROM media_asset_orders o WHERE o.asset_id=a.id AND (o.order_number LIKE ? ESCAPE '\\' OR o.actual_made_size LIKE ? ESCAPE '\\')))`);
    const pattern = `%${escaped}%`;
    values.push(...Array(9).fill(pattern));
  }
  const where = clauses.join(" AND ");
  const [count, rows] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) AS total FROM media_assets a WHERE ${where}`).bind(...values).first<{ total: number }>(),
    env.DB.prepare(`
      SELECT a.*, c.name AS category_name FROM media_assets a
      LEFT JOIN media_categories c ON c.id = a.category_id
      WHERE ${where} ORDER BY a.${sort} ${direction}, a.id ASC LIMIT ? OFFSET ?
    `).bind(...values, limit, offset).all<MediaAssetRow>(),
  ]);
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
    folder_id: asset.folder_id || null,
    sequence_number: asset.sequence_number ?? null,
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

async function runBounded<T, R>(items: readonly T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  if (!items.length) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const size = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  async function runner() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: size }, runner));
  return results;
}

async function maybeCleanupExpiredMediaUploads(env: MediaEnv) {
  const now = Date.now();
  if (now - lastHotCleanupAt < CLEANUP_COOLDOWN_MS) return;
  lastHotCleanupAt = now;
  await cleanupExpiredMediaUploads(env, now, 50);
}

type ValidatedUploadInput = {
  originalFilename: string;
  mimeType: string;
  extension: string;
  size: number;
  clientSha256: string;
  visibility: "private" | "public";
  categoryId: string | null;
  categoryKey: string;
  productCode: string;
  orderNumber: string;
  orderItemId: number;
  folderId: string;
  productTitle: string;
  duplicatePolicy: "reuse" | "independent" | "skip";
  clientRequestId: string;
  tags: string[];
  references: Array<{ pageName: string; pageUrl: string }>;
  mediaType: "image" | "video";
  displayNameBase: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  batchId: string;
  altText: string;
  note: string;
};

function validateUploadInput(body: Record<string, unknown> | null): { ok: true; data: ValidatedUploadInput } | { ok: false; message: string; status: number } {
  const originalFilename = text(body?.originalFilename, 240).replace(/[\\/]/g, "_");
  const mimeType = text(body?.mimeType, 80).toLowerCase();
  const extension = uploadExtension(originalFilename, mimeType);
  const size = Number(body?.size);
  const clientSha256 = text(body?.sha256, 64).toLowerCase();
  const visibility = body?.visibility === "public" ? "public" : body?.visibility === "private" ? "private" : "";
  const publicConsent = body?.publicConsent === true;
  const categoryId = body?.categoryId === null || body?.categoryId === "" ? null : text(body?.categoryId, 80);
  const categoryKey = text(body?.categoryKey, 50) || categoryKeyForLegacyId(categoryId);
  const productCode = text(body?.productCode, 40);
  const orderNumber = text(body?.orderNumber, 40);
  const orderItemId = Number(body?.orderItemId || 0);
  const folderId = text(body?.folderId, 100);
  const productTitle = text(body?.productTitle, 180);
  const duplicatePolicy = body?.duplicatePolicy === "independent" ? "independent" : body?.duplicatePolicy === "skip" ? "skip" : "reuse";
  const clientRequestId = text(body?.clientRequestId, 36) || crypto.randomUUID();
  const tags = safeTags(body?.tags);
  const references = safeReferences(body?.references);
  const mediaType = extension ? mediaTypeFor(extension) : null;
  const maxSize = mediaType === "image" ? IMAGE_LIMIT : VIDEO_LIMIT;
  const displayNameBase = text(body?.displayNameBase || body?.displayName || originalFilename.replace(/\.[^.]+$/, ""), 150);
  const width = Number.isSafeInteger(body?.width) ? Number(body?.width) : null;
  const height = Number.isSafeInteger(body?.height) ? Number(body?.height) : null;
  const durationMs = Number.isSafeInteger(body?.durationMs) ? Number(body?.durationMs) : null;
  const batchId = text(body?.batchId, 36);
  const altText = text(body?.altText, 400);
  const note = text(body?.note, 2000);
  if (!extension || !mediaType) return { ok: false, message: "文件格式不受支持。请上传 JPG、JPEG、PNG、WebP 或 MP4；WebM 和 HEIC 暂不支持。", status: 415 };
  if (!Number.isSafeInteger(size) || size < 1 || size > maxSize) return { ok: false, message: mediaType === "image" ? "图片不能超过20MB。" : "视频不能超过50MB。", status: 413 };
  if (!SHA256_PATTERN.test(clientSha256) || !validId(batchId) || !validId(clientRequestId)) return { ok: false, message: "文件校验信息、批次或单文件任务标识无效。", status: 400 };
  if (visibility === "public" && [categoryKey, categoryKeyForLegacyId(categoryId)].some(
    (key) => key === "size-measurements" || key === "customer-feedback"
  )) return { ok: false, message: "实测及客户反馈请先上传为私有，再完成案例确认后公开。", status: 403 };
  if (!visibility || (visibility === "public" && !publicConsent)) return { ok: false, message: "选择公开素材前，必须确认素材可公开且不含个人信息。", status: 400 };
  if (tags === null || references === null) return { ok: false, message: "标签或引用页面数据无效。", status: 400 };
  if (mediaType === "image" && (width !== null || height !== null) && (!width || !height || width > 20_000 || height > 20_000)) {
    return { ok: false, message: "图片尺寸信息无效。", status: 400 };
  }
  if (mediaType === "video" && durationMs !== null && (durationMs < 0 || durationMs > 86_400_000)) return { ok: false, message: "视频时长无效。", status: 400 };
  if (!displayNameBase) return { ok: false, message: "素材名称不能为空。", status: 400 };
  return {
    ok: true,
    data: {
      originalFilename, mimeType, extension, size, clientSha256, visibility, categoryId, categoryKey,
      productCode, orderNumber, orderItemId, folderId, productTitle, duplicatePolicy, clientRequestId,
      tags, references, mediaType, displayNameBase, width, height, durationMs, batchId, altText, note,
    },
  };
}

async function createUpload(request: Request, env: MediaEnv) {
  await maybeCleanupExpiredMediaUploads(env);
  const body = await parseJson(request);
  const validated = validateUploadInput(body);
  if (!validated.ok) return error(request, validated.message, validated.status);
  const {
    originalFilename, mimeType, extension, size, clientSha256, visibility, categoryId, categoryKey,
    productCode, orderNumber, orderItemId, folderId, productTitle, duplicatePolicy, clientRequestId,
    tags, references, mediaType, displayNameBase, width, height, durationMs, batchId, altText, note,
  } = validated.data;
  const requestLookup = env.DB.prepare(`SELECT a.*, s.id AS session_id, s.expected_chunks FROM media_assets a
    LEFT JOIN media_upload_sessions s ON s.asset_id=a.id AND s.target='original'
    WHERE a.upload_request_id=? ORDER BY s.created_at DESC LIMIT 1`)
    .bind(clientRequestId);
  async function replayRequest() {
    const retried = await requestLookup.first<MediaAssetRow & { session_id?: string; expected_chunks?: number }>();
    if (!retried) return null;
    if (requiresFreshUpload(retried)) return error(request, "旧上传任务的格式声明无效，请重新选择文件上传。", 409);
    if (!retried.session_id) return error(request, "该上传任务已存在但缺少分片会话，请在任务列表中重新核查。", 409);
    return json(request, { assetId: retried.id, uploadSessionId: retried.session_id, chunkSize: CHUNK_SIZE,
      chunks: retried.expected_chunks, reusedRequest: true, ready: retried.upload_status === "ready" }, 200);
  }
  const [hasCategory, replayed, duplicate] = await Promise.all([
    categoryExists(env, categoryId),
    replayRequest(),
    duplicatePolicy !== "independent"
      ? env.DB.prepare(`SELECT a.id,a.display_name,a.upload_status,a.folder_id,a.sequence_number,
          f.id AS resolved_folder_id,f.parent_id AS folder_parent_id,f.category_key,f.folder_type,
          f.name AS folder_name,f.product_code,f.product_title_snapshot
          FROM media_assets a LEFT JOIN media_folders f ON f.id=a.folder_id
          WHERE a.client_sha256=? AND a.upload_status IN ('uploading','processing','ready')
          ORDER BY CASE WHEN a.upload_status='ready' THEN 0 ELSE 1 END, a.created_at LIMIT 1`)
          .bind(clientSha256).first<Record<string, unknown>>()
      : Promise.resolve(null),
  ]);
  if (!hasCategory) return error(request, "所选分类不存在。", 400);
  if (replayed) return replayed;
  if (duplicate) return json(request, { duplicate: true, duplicatePolicy, existing: duplicate }, 409);
  let folder;
  try {
    folder = await ensureUploadFolder(env, { folderId: folderId || undefined, categoryKey, productCode: productCode || undefined,
      orderNumber: orderNumber || undefined, orderItemId: orderItemId || undefined, productTitle: productTitle || undefined });
  } catch (cause) { return error(request, cause instanceof Error ? cause.message : "素材归档目录无效。", 409); }
  if (!folder) return error(request, "未能确定素材保存目录。", 409);
  const [sequenceScope, batchCount, existingAllocation] = await Promise.all([
    env.DB.prepare(`WITH RECURSIVE ancestors(id,parent_id,folder_type,depth) AS (
        SELECT id,parent_id,folder_type,0 FROM media_folders WHERE id=?
        UNION ALL SELECT parent.id,parent.parent_id,parent.folder_type,ancestors.depth+1
        FROM media_folders parent JOIN ancestors ON parent.id=ancestors.parent_id
      ) SELECT id FROM ancestors WHERE folder_type='product' ORDER BY depth DESC LIMIT 1`)
      .bind(folder.id).first<{ id: string }>(),
    env.DB.prepare("SELECT COUNT(DISTINCT asset_id) AS count FROM media_upload_sessions WHERE batch_id = ?")
      .bind(batchId).first<{ count: number }>(),
    env.DB.prepare("SELECT folder_id,scope_folder_id,sequence_number,asset_id FROM media_folder_sequence_allocations WHERE idempotency_key=? LIMIT 1")
      .bind(clientRequestId).first<{ folder_id: string; scope_folder_id: string; sequence_number: number; asset_id: string }>(),
  ]);
  const sequenceScopeId = sequenceScope?.id || folder.id;
  if (Number(batchCount?.count || 0) >= MAX_UPLOADS_PER_BATCH) return error(request, "每批最多上传100个文件。", 413);
  if (existingAllocation && (existingAllocation.folder_id !== folder.id || existingAllocation.scope_folder_id !== sequenceScopeId)) return error(request, "同一文件任务的目标文件夹已变化；请使用原上传任务恢复，不要重复创建。", 409);
  let id = existingAllocation?.asset_id || crypto.randomUUID();
  let sequenceNumber = existingAllocation?.sequence_number;
  if (!sequenceNumber) {
    await env.DB.prepare(`INSERT OR IGNORE INTO media_folder_sequence_counters(scope_folder_id,next_number)
      SELECT ?, COALESCE(MAX(sequence_number),0)+1 FROM media_assets WHERE sequence_scope_id=?`)
      .bind(sequenceScopeId, sequenceScopeId).run();
    const next = await env.DB.prepare(`UPDATE media_folder_sequence_counters SET next_number=next_number+1
      WHERE scope_folder_id=? RETURNING next_number-1 AS sequence_number`).bind(sequenceScopeId).first<{ sequence_number: number }>();
    if (!next?.sequence_number) return error(request, "无法分配素材序号；未创建素材记录。", 503);
    sequenceNumber = next.sequence_number;
    try {
      await env.DB.prepare(`INSERT INTO media_folder_sequence_allocations(idempotency_key,folder_id,scope_folder_id,sequence_number,asset_id)
        VALUES(?,?,?,?,?)`).bind(clientRequestId, folder.id, sequenceScopeId, sequenceNumber, id).run();
    } catch {
      const concurrent = await env.DB.prepare("SELECT folder_id,scope_folder_id,sequence_number,asset_id FROM media_folder_sequence_allocations WHERE idempotency_key=? LIMIT 1")
        .bind(clientRequestId).first<{ folder_id: string; scope_folder_id: string; sequence_number: number; asset_id: string }>();
      if (!concurrent) return error(request, "上传请求并发冲突；请使用原任务重试。", 409);
      if (concurrent.folder_id !== folder.id || concurrent.scope_folder_id !== sequenceScopeId) return error(request, "同一文件任务同时指定了不同保存文件夹，未创建素材。", 409);
      id = concurrent.asset_id;
      sequenceNumber = concurrent.sequence_number;
    }
  }
  const originalKey = privateOriginalKey(id, extension);
  const sessionId = crypto.randomUUID();
  const chunkCount = Math.ceil(size / CHUNK_SIZE);
  const displayName = sequencedDisplayName(displayNameBase, sequenceNumber, extension);
  const insert = env.DB.prepare(`INSERT INTO media_assets (
    id, display_name, display_name_base, sequence_number, upload_request_id, folder_id, sequence_scope_id,
    original_filename, media_type, original_mime_type, original_extension,
    category_id, original_key, original_bytes, duration_ms, client_sha256, sha256, note_zh, alt_text_en,
    visibility, upload_status, width, height
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'uploading', ?, ?)`)
    .bind(id, displayName, displayNameBase, sequenceNumber, clientRequestId, folder.id, sequenceScopeId,
      originalFilename, mediaType, mimeType, extension, categoryId, originalKey,
      size, durationMs, clientSha256, note, altText, visibility, width, height);
  const createSession = env.DB.prepare(`INSERT INTO media_upload_sessions
    (id, batch_id, asset_id, target, expected_bytes, expected_chunks, mime_type, status, duplicate_policy)
    VALUES (?, ?, ?, 'original', ?, ?, ?, 'open', ?)`).bind(sessionId, batchId, id, size, chunkCount, mimeType, duplicatePolicy);
  const statements = [insert, createSession];
  if (duplicatePolicy !== "independent") statements.push(env.DB.prepare("INSERT INTO media_content_hash_claims(sha256,asset_id) VALUES(?,?)").bind(clientSha256, id));
  if (tags.length) statements.push(...assetTagStatements(env, id, tags));
  if (references.length) statements.push(...assetReferenceStatements(env, id, references));
  try {
    await env.DB.batch(statements);
  } catch (cause) {
    // A failed batch leaves no session or claim. A concurrent replay can still own the request.
    const concurrent = await replayRequest().catch(() => null);
    if (concurrent) return concurrent;
    if (duplicatePolicy !== "independent") {
      const existing = await env.DB.prepare(`SELECT a.id,a.display_name,a.upload_status,a.folder_id,a.sequence_number,
        f.id AS resolved_folder_id,f.parent_id AS folder_parent_id,f.category_key,f.folder_type,
        f.name AS folder_name,f.product_code,f.product_title_snapshot
        FROM media_content_hash_claims h JOIN media_assets a ON a.id=h.asset_id
        LEFT JOIN media_folders f ON f.id=a.folder_id WHERE h.sha256=? LIMIT 1`).bind(clientSha256).first().catch(() => null);
      if (existing) return json(request, { duplicate: true, duplicatePolicy, existing }, 409);
    }
    console.error(JSON.stringify({ event: "media_upload_init_failed", assetId: id, cause: cause instanceof Error ? cause.message : "unknown" }));
    return error(request, "创建上传任务失败，请重试。", 500);
  }
  return json(request, { assetId: id, uploadSessionId: sessionId, chunkSize: CHUNK_SIZE, chunks: chunkCount,
    folder: { id: folder.id, parent_id: folder.parent_id, category_key: folder.category_key, folder_type: folder.folder_type,
      name: folder.name, product_code: folder.product_code, product_title_snapshot: folder.product_title_snapshot } }, 201);
}

/**
 * Initializes up to MAX_UPLOAD_INIT_WAVE upload sessions in one HTTP request and one atomic D1 batch
 * while preserving exact selection-order sequence numbers and per-item duplicate/validation isolation.
 */
async function createUploadBatch(request: Request, env: MediaEnv) {
  await maybeCleanupExpiredMediaUploads(env);
  const body = await parseJson(request);
  const rawItems = Array.isArray(body?.items) ? body.items : null;
  if (!rawItems || !rawItems.length || rawItems.length > MAX_UPLOAD_INIT_WAVE) {
    return error(request, `单次批量建单仅支持 1 至 ${MAX_UPLOAD_INIT_WAVE} 个文件。`, 400);
  }
  type BatchItemOutcome =
    | { ok: true; status: number; assetId: string; uploadSessionId: string; chunkSize: number; chunks: number; reusedRequest?: boolean; ready?: boolean }
    | { ok: false; status: number; error: string; duplicate?: boolean; duplicatePolicy?: string; existing?: unknown };

  const outcomes: Array<BatchItemOutcome | null> = new Array(rawItems.length).fill(null);
  const validEntries: Array<{ index: number; data: ValidatedUploadInput }> = [];

  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i];
    const parsed = validateUploadInput(raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : null);
    if (!parsed.ok) outcomes[i] = { ok: false, status: parsed.status, error: parsed.message };
    else validEntries.push({ index: i, data: parsed.data });
  }
  if (!validEntries.length) return json(request, { items: outcomes }, 200);

  // Batch-check distinct categories, replays, duplicates, and batch counts in parallel.
  const distinctCategories = [...new Set(validEntries.map((e) => e.data.categoryId).filter((id): id is string => Boolean(id)))];
  const distinctRequestIds = [...new Set(validEntries.map((e) => e.data.clientRequestId))];
  const distinctShas = [...new Set(validEntries.filter((e) => e.data.duplicatePolicy !== "independent").map((e) => e.data.clientSha256))];
  const distinctBatches = [...new Set(validEntries.map((e) => e.data.batchId))];

  const [catRows, replayRows, dupRows, batchCountRows, allocRows] = await Promise.all([
    distinctCategories.length
      ? env.DB.prepare(`SELECT id FROM media_categories WHERE id IN (${distinctCategories.map(() => "?").join(",")})`)
          .bind(...distinctCategories).all<{ id: string }>()
      : Promise.resolve({ results: [] as Array<{ id: string }> }),
    env.DB.prepare(`SELECT a.upload_request_id, a.id, a.upload_status, a.failed_reason, s.id AS session_id, s.expected_chunks
      FROM media_assets a LEFT JOIN media_upload_sessions s ON s.asset_id=a.id AND s.target='original'
      WHERE a.upload_request_id IN (${distinctRequestIds.map(() => "?").join(",")})`)
      .bind(...distinctRequestIds).all<MediaAssetRow & { session_id?: string; expected_chunks?: number }>(),
    distinctShas.length
      ? env.DB.prepare(`SELECT a.client_sha256, a.id, a.display_name, a.upload_status, a.folder_id, a.sequence_number,
          f.id AS resolved_folder_id, f.parent_id AS folder_parent_id, f.category_key, f.folder_type,
          f.name AS folder_name, f.product_code, f.product_title_snapshot
          FROM media_assets a LEFT JOIN media_folders f ON f.id=a.folder_id
          WHERE a.client_sha256 IN (${distinctShas.map(() => "?").join(",")}) AND a.upload_status IN ('uploading','processing','ready')
          ORDER BY CASE WHEN a.upload_status='ready' THEN 0 ELSE 1 END, a.created_at`)
          .bind(...distinctShas).all<Record<string, unknown>>()
      : Promise.resolve({ results: [] as Array<Record<string, unknown>> }),
    env.DB.prepare(`SELECT batch_id, COUNT(DISTINCT asset_id) AS count FROM media_upload_sessions
      WHERE batch_id IN (${distinctBatches.map(() => "?").join(",")}) GROUP BY batch_id`)
      .bind(...distinctBatches).all<{ batch_id: string; count: number }>(),
    env.DB.prepare(`SELECT idempotency_key, folder_id, scope_folder_id, sequence_number, asset_id
      FROM media_folder_sequence_allocations WHERE idempotency_key IN (${distinctRequestIds.map(() => "?").join(",")})`)
      .bind(...distinctRequestIds).all<{ idempotency_key: string; folder_id: string; scope_folder_id: string; sequence_number: number; asset_id: string }>(),
  ]);

  const validCategorySet = new Set((catRows.results || []).map((r) => r.id));
  const replayByReq = new Map<string, MediaAssetRow & { session_id?: string; expected_chunks?: number }>();
  for (const row of replayRows.results || []) {
    if (row.upload_request_id && !replayByReq.has(row.upload_request_id)) replayByReq.set(row.upload_request_id, row);
  }
  const dupBySha = new Map<string, Record<string, unknown>>();
  for (const row of dupRows.results || []) {
    const sha = String(row.client_sha256 || "");
    if (sha && !dupBySha.has(sha)) dupBySha.set(sha, row);
  }
  const batchCounts = new Map<string, number>((batchCountRows.results || []).map((r) => [r.batch_id, Number(r.count || 0)]));
  const allocByReq = new Map((allocRows.results || []).map((r) => [r.idempotency_key, r]));

  // Resolve distinct folders once per unique target key.
  const folderCache = new Map<string, Awaited<ReturnType<typeof ensureUploadFolder>>>();
  const scopeCache = new Map<string, string>();
  const seenBatchReq = new Set<string>();
  const seenBatchSha = new Set<string>();

  type ReadyEntry = {
    index: number;
    data: ValidatedUploadInput;
    folder: NonNullable<Awaited<ReturnType<typeof ensureUploadFolder>>>;
    scopeId: string;
    existingAlloc?: { folder_id: string; scope_folder_id: string; sequence_number: number; asset_id: string };
  };
  const toCreate: ReadyEntry[] = [];

  for (const { index, data } of validEntries) {
    if (data.categoryId && !validCategorySet.has(data.categoryId)) {
      outcomes[index] = { ok: false, status: 400, error: "所选分类不存在。" };
      continue;
    }
    const replayed = replayByReq.get(data.clientRequestId);
    if (replayed) {
      if (requiresFreshUpload(replayed)) {
        outcomes[index] = { ok: false, status: 409, error: "旧上传任务的格式声明无效，请重新选择文件上传。" };
      } else if (!replayed.session_id) {
        outcomes[index] = { ok: false, status: 409, error: "该上传任务已存在但缺少分片会话，请在任务列表中重新核查。" };
      } else {
        outcomes[index] = {
          ok: true, status: 200, assetId: replayed.id, uploadSessionId: replayed.session_id,
          chunkSize: CHUNK_SIZE, chunks: Number(replayed.expected_chunks || 1),
          reusedRequest: true, ready: replayed.upload_status === "ready",
        };
      }
      continue;
    }
    if (seenBatchReq.has(data.clientRequestId)) {
      outcomes[index] = { ok: false, status: 409, error: "批次中存在重复的单文件任务标识。" };
      continue;
    }
    if (data.duplicatePolicy !== "independent") {
      const existing = dupBySha.get(data.clientSha256);
      if (existing || seenBatchSha.has(data.clientSha256)) {
        outcomes[index] = { ok: false, status: 409, error: "该文件已存在，请保留现有素材或选择其他文件。", duplicate: true, duplicatePolicy: data.duplicatePolicy, existing };
        continue;
      }
    }
    const currentBatchCount = batchCounts.get(data.batchId) || 0;
    if (currentBatchCount >= MAX_UPLOADS_PER_BATCH) {
      outcomes[index] = { ok: false, status: 413, error: "每批最多上传100个文件。" };
      continue;
    }
    const fKey = `${data.folderId}|${data.categoryKey}|${data.productCode}|${data.orderNumber}|${data.orderItemId}`;
    let folder = folderCache.get(fKey);
    if (folder === undefined) {
      try {
        folder = await ensureUploadFolder(env, {
          folderId: data.folderId || undefined, categoryKey: data.categoryKey,
          productCode: data.productCode || undefined, orderNumber: data.orderNumber || undefined,
          orderItemId: data.orderItemId || undefined, productTitle: data.productTitle || undefined,
        });
      } catch (cause) {
        outcomes[index] = { ok: false, status: 409, error: cause instanceof Error ? cause.message : "素材归档目录无效。" };
        continue;
      }
      folderCache.set(fKey, folder);
    }
    if (!folder) {
      outcomes[index] = { ok: false, status: 409, error: "未能确定素材保存目录。" };
      continue;
    }
    let scopeId = scopeCache.get(folder.id);
    if (!scopeId) {
      const scopeRow = await env.DB.prepare(`WITH RECURSIVE ancestors(id,parent_id,folder_type,depth) AS (
        SELECT id,parent_id,folder_type,0 FROM media_folders WHERE id=?
        UNION ALL SELECT parent.id,parent.parent_id,parent.folder_type,ancestors.depth+1
        FROM media_folders parent JOIN ancestors ON parent.id=ancestors.parent_id
      ) SELECT id FROM ancestors WHERE folder_type='product' ORDER BY depth DESC LIMIT 1`)
        .bind(folder.id).first<{ id: string }>();
      scopeId = scopeRow?.id || folder.id;
      scopeCache.set(folder.id, scopeId);
    }
    const existingAlloc = allocByReq.get(data.clientRequestId);
    if (existingAlloc && (existingAlloc.folder_id !== folder.id || existingAlloc.scope_folder_id !== scopeId)) {
      outcomes[index] = { ok: false, status: 409, error: "同一文件任务的目标文件夹已变化；请使用原上传任务恢复，不要重复创建。" };
      continue;
    }
    seenBatchReq.add(data.clientRequestId);
    if (data.duplicatePolicy !== "independent") seenBatchSha.add(data.clientSha256);
    batchCounts.set(data.batchId, currentBatchCount + 1);
    toCreate.push({ index, data, folder, scopeId, existingAlloc });
  }

  if (!toCreate.length) return json(request, { items: outcomes }, 200);

  // Allocate exact consecutive sequence numbers per scope in ONE atomic counter update per scope!
  const neededByScope = new Map<string, number>();
  for (const entry of toCreate) {
    if (!entry.existingAlloc) neededByScope.set(entry.scopeId, (neededByScope.get(entry.scopeId) || 0) + 1);
  }
  const nextSeqByScope = new Map<string, number>();
  if (neededByScope.size) {
    const scopeEntries = [...neededByScope.entries()];
    const seqStmts: D1PreparedStatement[] = [];
    for (const [scopeId, count] of scopeEntries) {
      seqStmts.push(
        env.DB.prepare(`INSERT OR IGNORE INTO media_folder_sequence_counters(scope_folder_id,next_number)
          SELECT ?, COALESCE(MAX(sequence_number),0)+1 FROM media_assets WHERE sequence_scope_id=?`)
          .bind(scopeId, scopeId),
        env.DB.prepare(`UPDATE media_folder_sequence_counters SET next_number=next_number+?
          WHERE scope_folder_id=? RETURNING next_number-? AS first_sequence`)
          .bind(count, scopeId, count),
      );
    }
    const seqResults = await env.DB.batch(seqStmts);
    for (let i = 0; i < scopeEntries.length; i += 1) {
      const firstSeq = (seqResults?.[i * 2 + 1]?.results?.[0] as { first_sequence?: number } | undefined)?.first_sequence;
      if (!firstSeq) return error(request, "无法分配素材序号；未创建素材记录。", 503);
      nextSeqByScope.set(scopeEntries[i][0], firstSeq);
    }
  }

  const preparedRows = toCreate.map((entry) => {
    const id = entry.existingAlloc?.asset_id || crypto.randomUUID();
    const sequenceNumber = entry.existingAlloc?.sequence_number ?? (() => {
      const current = nextSeqByScope.get(entry.scopeId)!;
      nextSeqByScope.set(entry.scopeId, current + 1);
      return current;
    })();
    const sessionId = crypto.randomUUID();
    const chunkCount = Math.ceil(entry.data.size / CHUNK_SIZE);
    const originalKey = privateOriginalKey(id, entry.data.extension);
    const displayName = sequencedDisplayName(entry.data.displayNameBase, sequenceNumber, entry.data.extension);
    return { entry, id, sequenceNumber, sessionId, chunkCount, originalKey, displayName };
  });

  const statements: D1PreparedStatement[] = [];
  for (const row of preparedRows) {
    const { entry, id, sequenceNumber, sessionId, chunkCount, originalKey, displayName } = row;
    const { data, folder, scopeId, existingAlloc } = entry;
    if (!existingAlloc) {
      statements.push(env.DB.prepare(`INSERT INTO media_folder_sequence_allocations(idempotency_key,folder_id,scope_folder_id,sequence_number,asset_id)
        VALUES(?,?,?,?,?)`).bind(data.clientRequestId, folder.id, scopeId, sequenceNumber, id));
    }
    statements.push(
      env.DB.prepare(`INSERT INTO media_assets (
        id, display_name, display_name_base, sequence_number, upload_request_id, folder_id, sequence_scope_id,
        original_filename, media_type, original_mime_type, original_extension,
        category_id, original_key, original_bytes, duration_ms, client_sha256, sha256, note_zh, alt_text_en,
        visibility, upload_status, width, height
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'uploading', ?, ?)`)
        .bind(id, displayName, data.displayNameBase, sequenceNumber, data.clientRequestId, folder.id, scopeId,
          data.originalFilename, data.mediaType, data.mimeType, data.extension, data.categoryId, originalKey,
          data.size, data.durationMs, data.clientSha256, data.note, data.altText, data.visibility, data.width, data.height),
      env.DB.prepare(`INSERT INTO media_upload_sessions
        (id, batch_id, asset_id, target, expected_bytes, expected_chunks, mime_type, status, duplicate_policy)
        VALUES (?, ?, ?, 'original', ?, ?, ?, 'open', ?)`)
        .bind(sessionId, data.batchId, id, data.size, chunkCount, data.mimeType, data.duplicatePolicy),
    );
    if (data.duplicatePolicy !== "independent") {
      statements.push(env.DB.prepare("INSERT INTO media_content_hash_claims(sha256,asset_id) VALUES(?,?)").bind(data.clientSha256, id));
    }
    if (data.tags.length) statements.push(...assetTagStatements(env, id, data.tags));
    if (data.references.length) statements.push(...assetReferenceStatements(env, id, data.references));
  }

  try {
    await env.DB.batch(statements);
    for (const row of preparedRows) {
      outcomes[row.entry.index] = {
        ok: true, status: 201, assetId: row.id, uploadSessionId: row.sessionId,
        chunkSize: CHUNK_SIZE, chunks: row.chunkCount,
      };
    }
  } catch {
    // On any concurrent conflict across the wave, fall back per item via createUpload so healthy items still succeed!
    for (const entry of toCreate) {
      const subReq = new Request(request.url.replace(/\/uploads\/batch$/, "/uploads"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(rawItems[entry.index]),
      });
      const subRes = await createUpload(subReq, env);
      const payload = await subRes.json().catch(() => ({})) as Record<string, unknown>;
      if (subRes.ok) {
        outcomes[entry.index] = {
          ok: true, status: subRes.status,
          assetId: String(payload.assetId), uploadSessionId: String(payload.uploadSessionId),
          chunkSize: Number(payload.chunkSize || CHUNK_SIZE), chunks: Number(payload.chunks || 1),
          reusedRequest: Boolean(payload.reusedRequest), ready: Boolean(payload.ready),
        };
      } else {
        outcomes[entry.index] = {
          ok: false, status: subRes.status,
          error: String(payload.error || "创建上传任务失败，请重试。"),
          duplicate: Boolean(payload.duplicate),
          duplicatePolicy: typeof payload.duplicatePolicy === "string" ? payload.duplicatePolicy : undefined,
          existing: payload.existing,
        };
      }
    }
  }
  return json(request, { items: outcomes }, 200);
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

function inspectBuffer(bytes: Uint8Array, session: Pick<UploadSessionRow, "target" | "mime_type" | "expected_bytes">) {
  if (bytes.byteLength !== session.expected_bytes) throw new Error("buffer size mismatch");
  const actualSha256 = createHash("sha256").update(bytes).digest("hex");
  const prefix = bytes.subarray(0, Math.min(32, bytes.byteLength));
  const tail = bytes.subarray(Math.max(0, bytes.byteLength - 12));
  const actualType = validCompleteSignature(session.target, session.mime_type, prefix, tail, bytes.byteLength);
  return { actualSha256, actualType, bytesRead: bytes.byteLength };
}

async function commitVerifiedOriginal(
  request: Request,
  env: MediaEnv,
  asset: MediaAssetRow,
  session: UploadSessionRow,
  actualSha256: string,
  options: { cleanupChunks: boolean; extra?: Record<string, unknown> },
) {
  let results: D1Result[];
  try {
    results = await env.DB.batch([
      env.DB.prepare(`UPDATE media_assets SET sha256 = ?, upload_status = CASE WHEN visibility = 'private' THEN 'ready' ELSE 'processing' END,
        failed_reason = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND upload_status = 'uploading'
        AND original_bytes = ? AND client_sha256 = ? AND original_key = ?
        AND EXISTS (SELECT 1 FROM media_upload_sessions WHERE id = ? AND status = 'open')`)
        .bind(actualSha256, asset.id, session.expected_bytes, asset.client_sha256, asset.original_key, session.id),
      env.DB.prepare(`UPDATE media_upload_sessions SET status = 'complete', completed_at = CURRENT_TIMESTAMP, last_error = ''${options.cleanupChunks ? "" : ", chunks_cleaned_at = CURRENT_TIMESTAMP"}
        WHERE id = ? AND status = 'open' AND changes() = 1`).bind(session.id),
    ]);
  } catch (cause) {
    const duplicate = await env.DB.prepare(`SELECT a.id,a.display_name,a.upload_status,a.folder_id,a.sequence_number,
      f.id AS resolved_folder_id,f.parent_id AS folder_parent_id,f.category_key,f.folder_type,
      f.name AS folder_name,f.product_code,f.product_title_snapshot
      FROM media_assets a LEFT JOIN media_folders f ON f.id=a.folder_id WHERE a.sha256 = ? AND a.id <> ?
      AND a.upload_status IN ('processing','ready') ORDER BY a.created_at LIMIT 1`)
      .bind(actualSha256, asset.id).first<Record<string, unknown>>().catch(() => null);
    if (duplicate) {
      await removeDuplicateOriginal(env, asset, session, String(duplicate.id));
      return json(request, { duplicate: true, existing: duplicate }, 409);
    }
    console.error(JSON.stringify({ event: "media_original_database_finalize_failed", sessionId: session.id, cause: cause instanceof Error ? cause.message : "unknown" }));
    return error(request, "文件已通过完整性校验，但数据库暂时未确认；可安全重试。", 503);
  }
  const updatedNormally = Number(results?.[0]?.meta?.changes || 0) === 1 && Number(results?.[1]?.meta?.changes || 0) === 1;
  if (!updatedNormally) {
    const latest = await env.DB.prepare("SELECT status FROM media_upload_sessions WHERE id = ? LIMIT 1").bind(session.id).first<{ status: string }>();
    if (latest?.status !== "complete") return error(request, "上传状态并发变化，文件已保留，可安全重试。", 409);
  }
  const fresh: MediaAssetRow | null = updatedNormally
    ? {
        ...asset,
        sha256: actualSha256,
        upload_status: asset.visibility === "private" ? "ready" : "processing",
        failed_reason: "",
        updated_at: new Date().toISOString(),
      }
    : await getAsset(env, asset.id);
  if (!fresh) return error(request, "素材状态读取失败；已验证文件保留在私有存储，可重试。", 503);
  let response: Response;
  if (fresh.visibility === "public" && fresh.media_type === "video") {
    response = await publishVerifiedVideo(env, fresh, request);
  } else {
    response = json(request, {
      ok: true, duplicate: false,
      needsDerivatives: fresh.visibility === "public" && fresh.media_type === "image",
      asset: publicAsset(env, fresh),
      ...options.extra,
    });
  }
  if (response.ok && options.cleanupChunks) {
    try {
      await removeChunkObjects(env, session);
      await env.DB.prepare("UPDATE media_upload_sessions SET chunks_cleaned_at = CURRENT_TIMESTAMP WHERE id = ?").bind(session.id).run();
    } catch { console.error(JSON.stringify({ event: "media_chunk_cleanup_failed", sessionId: session.id })); }
  }
  return response;
}

async function uploadChunk(request: Request, env: MediaEnv, sessionId: string, indexText: string) {
  if (!validId(sessionId) || !/^\d{1,4}$/.test(indexText)) return error(request, "上传任务无效。", 400);
  const index = Number(indexText);
  const completeRequested = new URL(request.url).searchParams.get("complete") === "1";
  const session = await env.DB.prepare("SELECT * FROM media_upload_sessions WHERE id = ? LIMIT 1")
    .bind(sessionId).first<UploadSessionRow>();
  if (!session) return error(request, "上传任务不存在或已结束。", 404);
  if (completeRequested && index === 0 && session.expected_chunks === 1 && session.target === "original") {
    if (session.status === "complete") {
      const asset = await getAsset(env, session.asset_id);
      if (!asset) return error(request, "未找到素材记录。", 404);
      if (!asset.sha256 || asset.sha256.toLowerCase() !== asset.client_sha256.toLowerCase()) {
        return error(request, "已完成任务缺少可信服务端哈希，未返回公开地址。", 409);
      }
      if (asset.visibility === "public" && asset.media_type === "video" && asset.upload_status === "processing") {
        return publishVerifiedVideo(env, asset, request);
      }
      return json(request, {
        ok: true, index: 0, bytes: session.expected_bytes, completed: true, duplicate: false,
        needsDerivatives: asset.visibility === "public" && asset.media_type === "image" && asset.upload_status === "processing",
        asset: publicAsset(env, asset),
      });
    }
    if (session.status === "failed") return error(request, "上传任务已失败，请重新上传。", 409);
  }
  if (session.status !== "open") return error(request, "上传任务不存在或已结束。", 404);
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
  const view = new Uint8Array(bytes);

  // Small-file fast path (<= 4 MiB, single chunk): verify bytes & SHA-256 directly,
  // write once to the private original key with R2 SHA-256 verification, and commit D1.
  if (completeRequested && index === 0 && session.expected_chunks === 1 && session.target === "original") {
    const asset = await getAsset(env, session.asset_id);
    if (!asset) return error(request, "未找到素材记录。", 404);
    const info = inspectBuffer(view, session);
    if (!info.actualType) {
      if (asset.upload_status === "uploading" && info.actualSha256 === asset.client_sha256.toLowerCase()) {
        await failOriginalUpload(env, asset.id, session.id, "content_signature_mismatch");
        return error(request, "文件内容与声明的图片或视频格式不匹配；未生成公开地址。", 415);
      }
      return error(request, "文件内容与声明格式不匹配。", 415);
    }
    if (!SHA256_PATTERN.test(asset.client_sha256) || info.actualSha256 !== asset.client_sha256.toLowerCase()) {
      await failOriginalUpload(env, asset.id, session.id, "client_server_sha256_mismatch");
      return error(request, "文件完整性校验失败；服务端计算值与客户端不一致，素材未就绪且未生成公开地址。", 422);
    }
    try {
      const written = await env.MEDIA_PRIVATE.put(asset.original_key, bytes, {
        sha256: info.actualSha256,
        onlyIf: { etagDoesNotMatch: "*" },
        httpMetadata: { contentType: session.mime_type, cacheControl: PRIVATE_CACHE },
      });
      if (written === null) {
        const existing = await env.MEDIA_PRIVATE.head(asset.original_key);
        if (!existing || existing.size !== session.expected_bytes) {
          await failOriginalUpload(env, asset.id, session.id, "existing_original_size_mismatch");
          return error(request, "已存在的私有原文件大小异常，任务已安全停止；原文件已保留供核查。", 409);
        }
        const verified = await inspectStoredObject(env.MEDIA_PRIVATE, asset.original_key, session);
        if (!verified.actualType || verified.actualSha256 !== info.actualSha256) {
          await failOriginalUpload(env, asset.id, session.id, "existing_original_checksum_mismatch");
          return error(request, "已存在的私有原文件校验异常，任务已安全停止；原文件已保留供核查。", 409);
        }
      } else if (written.size !== session.expected_bytes) {
        throw new Error("direct original put size mismatch");
      }
    } catch (cause) {
      console.error(JSON.stringify({ event: "media_direct_original_put_failed", sessionId, cause: cause instanceof Error ? cause.message : "unknown" }));
      return error(request, "原文件写入或校验失败；任务记录已保留，可安全重试。", 503);
    }
    return commitVerifiedOriginal(request, env, asset, session, info.actualSha256, {
      cleanupChunks: false,
      extra: { index: 0, bytes: bytes.byteLength, completed: true },
    });
  }

  if (index === 0 && !validSignature(session.target, session.mime_type, view.subarray(0, 32))) {
    // A bad part alone is retryable. Only a full, hash-matching file proves this declaration is unusable.
    if (session.target === "original" && session.expected_chunks === 1) {
      const asset = await getAsset(env, session.asset_id);
      if (asset?.upload_status === "uploading" && createHash("sha256").update(view).digest("hex") === asset.client_sha256) {
        await failOriginalUpload(env, asset.id, session.id, "first_part_signature_mismatch");
        return error(request, "文件内容与声明格式不匹配。请重新选择文件上传。", 415);
      }
    }
    return error(request, "文件内容与声明格式不匹配。", 415);
  }
  const key = uploadChunkKey(session.id, index);
  await env.MEDIA_PRIVATE.put(key, bytes, { httpMetadata: { contentType: "application/octet-stream", cacheControl: PRIVATE_CACHE } });
  return json(request, { ok: true, index, bytes: bytes.byteLength });
}

async function finishMultipart(env: MediaEnv, bucket: R2Bucket, key: string, session: UploadSessionRow, cacheControl: string) {
  const chunkIndexes = Array.from({ length: session.expected_chunks }, (_, index) => index);
  await runBounded(chunkIndexes, MULTIPART_HEAD_CONCURRENCY, async (index) => {
    const staged = await env.MEDIA_PRIVATE.head(uploadChunkKey(session.id, index));
    const expectedBytes = index === session.expected_chunks - 1
      ? session.expected_bytes - CHUNK_SIZE * index
      : CHUNK_SIZE;
    if (!staged || staged.size !== expectedBytes) throw new Error("missing or invalid upload chunk");
  });
  const upload = await bucket.createMultipartUpload(key, {
    httpMetadata: { contentType: session.mime_type, cacheControl },
  });
  const pairStarts: number[] = [];
  for (let index = 0; index < session.expected_chunks; index += 2) pairStarts.push(index);
  try {
    const uploadedParts = await runBounded(pairStarts, MULTIPART_PART_CONCURRENCY, async (start, pairIndex) => {
      const pairIndexes = start + 1 < session.expected_chunks ? [start, start + 1] : [start];
      const pair = await Promise.all(pairIndexes.map(async (chunkIndex) => {
        const object = await env.MEDIA_PRIVATE.get(uploadChunkKey(session.id, chunkIndex));
        const expectedBytes = chunkIndex === session.expected_chunks - 1
          ? session.expected_bytes - CHUNK_SIZE * chunkIndex
          : CHUNK_SIZE;
        if (!object || object.size !== expectedBytes) throw new Error("missing or invalid upload chunk");
        return new Uint8Array(await object.arrayBuffer());
      }));
      let value: Uint8Array;
      if (pair.length === 1) {
        value = pair[0];
      } else {
        value = new Uint8Array(pair[0].byteLength + pair[1].byteLength);
        value.set(pair[0], 0);
        value.set(pair[1], pair[0].byteLength);
      }
      return upload.uploadPart(pairIndex + 1, value);
    });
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
    env.DB.prepare("UPDATE media_upload_sessions SET status = 'failed', last_error = 'expired', chunks_cleaned_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'open'")
      .bind(session.id),
  ];
  if (session.target === "original" && ["uploading", "processing"].includes(asset.upload_status)) {
    statements.push(env.DB.prepare("UPDATE media_assets SET upload_status = 'failed', failed_reason = '上传会话超过24小时未完成；私有原件保留供恢复核查', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND upload_status IN ('uploading', 'processing')")
      .bind(asset.id));
    statements.push(env.DB.prepare("DELETE FROM media_content_hash_claims WHERE asset_id=?").bind(asset.id));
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
  const safeLimit = Math.min(100, Math.max(1, limit));
  const cutoff = new Date(now).toISOString().slice(0, 19).replace("T", " ");
  const [sessions, terminalSessions] = await Promise.all([
    env.DB.prepare(`SELECT s.*, a.original_extension, a.visibility AS asset_visibility,
      a.upload_status AS asset_status FROM media_upload_sessions s
      JOIN media_assets a ON a.id = s.asset_id
      WHERE s.status = 'open' ORDER BY s.created_at ASC LIMIT ?`).bind(safeLimit)
      .all<UploadSessionRow>(),
    env.DB.prepare(`SELECT * FROM media_upload_sessions
      WHERE status IN ('complete', 'failed') AND chunks_cleaned_at IS NULL AND created_at < datetime(?, '-24 hours')
      ORDER BY created_at ASC LIMIT ?`).bind(cutoff, safeLimit)
      .all<UploadSessionRow>(),
  ]);
  let expired = 0;
  for (const session of sessions.results || []) {
    if (!uploadSessionExpired(session.created_at, now)) break;
    await expireUploadSession(env, session);
    expired += 1;
  }
  const terminalList = (terminalSessions.results || []).filter(
    (s) => validId(s.id) && Number.isSafeInteger(s.expected_chunks) && s.expected_chunks >= 1 && s.expected_chunks <= 13,
  );
  if (terminalList.length) {
    const allKeys: string[] = [];
    for (const session of terminalList) {
      for (let idx = 0; idx < session.expected_chunks; idx += 1) {
        allKeys.push(uploadChunkKey(session.id, idx));
      }
    }
    try {
      for (let offset = 0; offset < allKeys.length; offset += 500) {
        await env.MEDIA_PRIVATE.delete(allKeys.slice(offset, offset + 500));
      }
      const ids = terminalList.map((s) => s.id);
      await env.DB.prepare(
        `UPDATE media_upload_sessions SET chunks_cleaned_at = CURRENT_TIMESTAMP WHERE id IN (${ids.map(() => "?").join(",")})`,
      ).bind(...ids).run();
      expired += terminalList.length;
    } catch {
      console.error(JSON.stringify({ event: "media_terminal_chunk_cleanup_failed", count: terminalList.length }));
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
    env.DB.prepare("DELETE FROM media_content_hash_claims WHERE asset_id=?").bind(asset.id),
  ]);
}

async function failOriginalUpload(env: MediaEnv, assetId: string, sessionId: string, reason: string) {
  // The exact pending session must transition first, or this batch leaves the asset and hash alone.
  await env.DB.batch([
    env.DB.prepare(`UPDATE media_upload_sessions SET status = 'failed', last_error = ?
      WHERE id = ? AND asset_id = ? AND target = 'original' AND status = 'open'
        AND EXISTS (SELECT 1 FROM media_assets WHERE id = ? AND upload_status = 'uploading' AND deleted_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM media_upload_sessions WHERE asset_id = ? AND id <> ? AND target = 'original' AND status = 'open')`)
      .bind(reason, sessionId, assetId, assetId, assetId, sessionId),
    env.DB.prepare(`UPDATE media_assets SET upload_status = 'failed', failed_reason = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND changes() = 1`).bind(reason, assetId),
    env.DB.prepare("DELETE FROM media_content_hash_claims WHERE asset_id = ? AND changes() = 1").bind(assetId),
  ]);
}

function requiresFreshUpload(asset: MediaAssetRow) {
  return asset.upload_status === "failed" && (asset.failed_reason === "first_part_signature_mismatch"
    || asset.failed_reason === "legacy_failed_upload_no_staged_objects");
}

async function publishVerifiedVideo(env: MediaEnv, asset: MediaAssetRow, request: Request) {
  if (!await measurementMayBePublic(env, asset.id, asset.category_id)
    || !await customerFeedbackMayBePublic(env, asset.id, asset.category_id)) {
    return error(request, "素材未满足实测确认或反馈授权要求，未生成公开版本。", 403);
  }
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
  if (!await measurementMayBePublic(env, asset.id, asset.category_id)
    || !await customerFeedbackMayBePublic(env, asset.id, asset.category_id)) {
    return error(request, "素材未满足实测确认或反馈授权要求，未生成公开版本。", 403);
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

async function retryOriginalUpload(request: Request, env: MediaEnv, assetId: string) {
  if (!validId(assetId)) return error(request, "素材标识无效。", 400);
  const asset = await getAsset(env, assetId);
  if (!asset || asset.deleted_at) return error(request, "未找到可重试素材。", 404);
  if (requiresFreshUpload(asset)) return error(request, "旧上传任务的格式声明无效，请重新选择文件上传。", 409);
  const prior = await env.DB.prepare("SELECT * FROM media_upload_sessions WHERE asset_id=? AND target='original' ORDER BY created_at DESC LIMIT 1")
    .bind(assetId).first<UploadSessionRow>();
  if (!prior) return error(request, "原始上传会话不存在。", 409);
  if (prior.status === "open" && !uploadSessionExpired(prior.created_at, Date.now())) {
    return json(request, { uploadSessionId: prior.id, chunkSize: CHUNK_SIZE, chunks: prior.expected_chunks, reused: true });
  }
  if (asset.upload_status !== "failed" && prior.status !== "failed") return error(request, "只有失败任务可以重建上传会话。", 409);
  const object = await env.MEDIA_PRIVATE.head(asset.original_key);
  if (object) {
    try {
      const verified = await inspectStoredObject(env.MEDIA_PRIVATE, asset.original_key, prior);
      if (verified.actualType && verified.actualSha256.toLowerCase() === asset.client_sha256.toLowerCase()) {
        if ((prior.duplicate_policy || "reuse") !== "independent") {
          await env.DB.prepare("INSERT OR IGNORE INTO media_content_hash_claims(sha256,asset_id) VALUES(?,?)").bind(asset.client_sha256, assetId).run();
          const claim = await env.DB.prepare("SELECT asset_id FROM media_content_hash_claims WHERE sha256=? LIMIT 1").bind(asset.client_sha256).first<{ asset_id: string }>();
          if (claim && claim.asset_id !== assetId) return error(request, "相同文件已由另一个素材记录占用；当前失败任务保留，可选择独立记录后重试。", 409);
        }
        await env.DB.batch([
          env.DB.prepare(`UPDATE media_assets SET sha256=?,upload_status=CASE WHEN visibility='private' THEN 'ready' ELSE 'processing' END,
            failed_reason='',updated_at=CURRENT_TIMESTAMP WHERE id=? AND upload_status='failed'`).bind(verified.actualSha256, assetId),
          env.DB.prepare("UPDATE media_upload_sessions SET status='complete',completed_at=CURRENT_TIMESTAMP,last_error='' WHERE id=?")
            .bind(prior.id),
        ]);
        return json(request, { uploadSessionId: prior.id, chunkSize: CHUNK_SIZE, chunks: prior.expected_chunks, recovered: true });
      }
    } catch { /* The asset-owned partial original will be replaced below. */ }
    await env.MEDIA_PRIVATE.delete(asset.original_key);
    if (await env.MEDIA_PRIVATE.head(asset.original_key)) return error(request, "失败原件仍在私有存储，未开始重试；请稍后再次操作。", 503);
  }
  const sessionId = crypto.randomUUID();
  const chunkCount = Math.ceil(asset.original_bytes / CHUNK_SIZE);
  const policy = prior.duplicate_policy || "reuse";
  if (policy !== "independent") {
    await env.DB.prepare("INSERT OR IGNORE INTO media_content_hash_claims(sha256,asset_id) VALUES(?,?)").bind(asset.client_sha256, assetId).run();
    const claim = await env.DB.prepare("SELECT asset_id FROM media_content_hash_claims WHERE sha256=? LIMIT 1").bind(asset.client_sha256).first<{ asset_id: string }>();
    if (claim && claim.asset_id !== assetId) return error(request, "相同文件正在由另一个上传任务处理；未重新上传。", 409);
  }
  await env.DB.batch([
    env.DB.prepare("UPDATE media_assets SET upload_status='uploading',sha256=NULL,failed_reason='',updated_at=CURRENT_TIMESTAMP WHERE id=? AND upload_status='failed'").bind(assetId),
    env.DB.prepare(`INSERT INTO media_upload_sessions(id,batch_id,asset_id,target,expected_bytes,expected_chunks,mime_type,status,duplicate_policy)
      VALUES(?,?,?,'original',?,?,?,'open',?)`).bind(sessionId, prior.batch_id, assetId, asset.original_bytes, chunkCount, asset.original_mime_type, policy),
  ]);
  return json(request, { uploadSessionId: sessionId, chunkSize: CHUNK_SIZE, chunks: chunkCount, retried: true }, 201);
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
        if (!existing) {
          if (session.expected_chunks === 1 && typeof env.MEDIA_PRIVATE.put === "function") {
            const staged = await env.MEDIA_PRIVATE.get(uploadChunkKey(session.id, 0));
            if (!staged || staged.size !== session.expected_bytes) throw new Error("missing or invalid upload chunk");
            const chunkBytes = await staged.arrayBuffer();
            info = inspectBuffer(new Uint8Array(chunkBytes), session);
            const written = await env.MEDIA_PRIVATE.put(asset.original_key, chunkBytes, {
              sha256: info.actualSha256,
              httpMetadata: { contentType: session.mime_type, cacheControl: PRIVATE_CACHE },
            });
            if (!written || written.size !== session.expected_bytes) throw new Error("single-part original put failed");
          } else {
            await finishMultipart(env, env.MEDIA_PRIVATE, asset.original_key, session, PRIVATE_CACHE);
            info = await inspectStoredObject(env.MEDIA_PRIVATE, asset.original_key, session);
          }
        } else {
          info = await inspectStoredObject(env.MEDIA_PRIVATE, asset.original_key, session);
        }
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
      return commitVerifiedOriginal(request, env, asset, session, info.actualSha256, { cleanupChunks: true });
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
  if (asset.deleted_at || asset.visibility !== "public"
    || !await measurementMayBePublic(env, asset.id, asset.category_id)
    || !await customerFeedbackMayBePublic(env, asset.id, asset.category_id)) {
    return error(request, "素材已不可公开，未写入公开存储。", 403);
  }
  const targetKey = session.target === "thumbnail" ? assetThumbKey(asset.id) : assetPublicKey(asset);
  try {
    const existing = await env.PRODUCT_IMAGES.head(targetKey);
    let verified: { actualSha256: string; actualType: boolean; bytesRead: number };
    if (existing && existing.size === session.expected_bytes) {
      verified = await inspectStoredObject(env.PRODUCT_IMAGES, targetKey, session);
    } else {
      if (existing) await env.PRODUCT_IMAGES.delete(targetKey);
      if (session.expected_chunks === 1 && typeof env.PRODUCT_IMAGES.put === "function") {
        const staged = await env.MEDIA_PRIVATE.get(uploadChunkKey(session.id, 0));
        if (!staged || staged.size !== session.expected_bytes) throw new Error("missing or invalid upload chunk");
        const chunkBytes = await staged.arrayBuffer();
        verified = inspectBuffer(new Uint8Array(chunkBytes), session);
        if (!verified.actualType) {
          await env.DB.prepare("UPDATE media_upload_sessions SET status = 'failed', last_error = 'content_signature_mismatch' WHERE id = ? AND status = 'open'")
            .bind(session.id).run();
          return error(request, "公开衍生文件不是有效的WebP容器，未关联到素材。", 415);
        }
        const written = await env.PRODUCT_IMAGES.put(targetKey, chunkBytes, {
          sha256: verified.actualSha256,
          httpMetadata: { contentType: session.mime_type, cacheControl: PUBLIC_CACHE },
        });
        if (!written || written.size !== session.expected_bytes) throw new Error("single-part derivative put failed");
      } else {
        await finishMultipart(env, env.PRODUCT_IMAGES, targetKey, session, PUBLIC_CACHE);
        verified = await inspectStoredObject(env.PRODUCT_IMAGES, targetKey, session);
      }
    }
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
    folderId: asset.folder_id || null, sequenceNumber: asset.sequence_number ?? null, deletedAt: asset.deleted_at || null,
    publicBytes: asset.public_bytes, thumbnailBytes: asset.thumbnail_bytes,
    width: asset.width, height: asset.height, durationMs: asset.duration_ms,
    note: asset.note_zh, altText: asset.alt_text_en, visibility: asset.visibility,
    uploadStatus: asset.upload_status, archived: asset.is_archived === 1,
    hasPublicFile: Boolean(asset.public_key), hasThumbnail: Boolean(asset.thumbnail_key),
    publicUrl: asset.visibility === "public" && asset.upload_status === "ready" && !asset.deleted_at ? getPublicUrl(env, asset.public_key) : null,
    thumbnailUrl: asset.visibility === "public" && asset.upload_status === "ready" && !asset.deleted_at ? getPublicUrl(env, asset.thumbnail_key) : null,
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
  const [tagRows, referenceRows, category, folder] = await Promise.all([
    env.DB.prepare("SELECT t.name FROM media_asset_tags at JOIN media_tags t ON t.id = at.tag_id WHERE at.asset_id = ? ORDER BY t.name")
      .bind(assetId).all<{ name: string }>(),
    env.DB.prepare("SELECT page_name, page_url FROM media_asset_references WHERE asset_id = ? ORDER BY page_name")
      .bind(assetId).all<{ page_name: string; page_url: string }>(),
    asset.category_id
      ? env.DB.prepare("SELECT name FROM media_categories WHERE id = ? LIMIT 1").bind(asset.category_id).first<{ name: string }>()
      : Promise.resolve(null),
    asset.folder_id
      ? env.DB.prepare("SELECT id,name,parent_id,category_key,folder_type,product_code,product_title_snapshot FROM media_folders WHERE id = ? LIMIT 1").bind(asset.folder_id).first<Record<string, unknown>>()
      : Promise.resolve(null),
  ]);
  return {
    ...publicAsset(env, asset), categoryName: category?.name || "", folder: folder || null,
    tags: (tagRows.results || []).map((row) => row.name),
    references: (referenceRows.results || []).map((row) => ({ pageName: row.page_name, pageUrl: row.page_url })),
  };
}

async function customerFeedbackMayBePublic(env: MediaEnv, assetId: string, categoryId: string | null) {
  const category = categoryId
    ? await env.DB.prepare("SELECT name FROM media_categories WHERE id = ? LIMIT 1").bind(categoryId).first<{ name: string }>()
    : null;
  const folder = await env.DB.prepare(`SELECT f.category_key FROM media_assets a LEFT JOIN media_folders f ON f.id=a.folder_id WHERE a.id=? LIMIT 1`)
    .bind(assetId).first<{ category_key: string | null }>();
  const linked = await env.DB.prepare(`SELECT COUNT(*) AS total,
      SUM(CASE WHEN f.public_permission = 1 AND f.anonymized = 1 THEN 1 ELSE 0 END) AS approved
    FROM media_feedback_case_assets a JOIN media_feedback_cases f ON f.id = a.case_id WHERE a.asset_id = ?`)
    .bind(assetId).first<{ total: number; approved: number | null }>();
  const isFeedback = categoryId === "cat-review" || category?.name === "客户评价" || folder?.category_key === "customer-feedback" || Number(linked?.total || 0) > 0;
  if (!isFeedback) return true;
  return Number(linked?.total || 0) > 0 && Number(linked?.approved || 0) === Number(linked?.total || 0);
}

function safePublicText(value: unknown, max = 400) {
  const result = text(value, max);
  const containsEmail = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(result);
  const containsPhone = /(?:^|\D)\+?\d[\d\s().-]{7,}\d(?:\D|$)/.test(result);
  const containsCustomerOrOrderId = /\b(?:CUS-\d{8}-[A-Z0-9]{6}|(?:ORD|ORDER)[-_ ]?[A-Z0-9-]{5,})\b/i.test(result);
  return containsEmail || containsPhone || containsCustomerOrOrderId ? "" : result;
}

async function measurementMayBePublic(env: MediaEnv, assetId: string, categoryId: string | null) {
  const linked = await env.DB.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(c.measurements_confirmed),0) AS confirmed
    FROM media_fit_case_assets a JOIN media_fit_cases c ON c.id=a.case_id WHERE a.asset_id=?`)
    .bind(assetId).first<{ total: number; confirmed: number }>();
  const total = Number(linked?.total || 0);
  return total ? Number(linked?.confirmed || 0) === total : categoryId !== "cat-sizing";
}

async function updateFlatAsset(request: Request, env: MediaEnv, asset: MediaAssetRow, input: Record<string, unknown>) {
  const expectedUpdatedAt = typeof input.expectedUpdatedAt === "string" ? input.expectedUpdatedAt.trim() : "";
  if (expectedUpdatedAt && expectedUpdatedAt !== asset.updated_at) {
    return error(request, "素材已被其他人更新，请刷新后再保存。", 409);
  }
  const categoryId = input.categoryId === undefined ? asset.category_id : text(input.categoryId,80);
  const nameInput = input.displayName === undefined ? asset.display_name : text(input.displayName,150);
  if (!nameInput || !await categoryExists(env, categoryId)) return error(request, "名称或分类无效。", 400);
  let folderId = asset.folder_id;
  if (categoryId !== asset.category_id && categoryKeyForLegacyId(categoryId) !== categoryKeyForLegacyId(asset.category_id)) {
    if (asset.visibility === "public" && (!await customerFeedbackMayBePublic(env,asset.id,categoryId)
      || !await measurementMayBePublic(env,asset.id,categoryId))) return error(request, "此素材尚未满足目标分类的公开条件。", 403);
    const folder = await ensureUploadFolder(env,{ categoryKey:categoryKeyForLegacyId(categoryId) });
    if (!folder) return error(request, "无法确定目标分类。", 409);
    folderId = folder.id;
  }
  const nameBase = asset.sequence_number
    ? nameInput.replace(/\s+-\s+\d+\.[a-z0-9]{1,8}$/i,"").replace(/\.[a-z0-9]{1,8}$/i,"").trim()
    : nameInput;
  const name = input.displayName === undefined ? asset.display_name : asset.sequence_number
    ? sequencedDisplayName(nameBase,asset.sequence_number,asset.original_extension) : nameBase;
  if (!nameBase) return error(request,"请输入名称。",400);
  const casSql = expectedUpdatedAt ? " AND updated_at=?" : "";
  const bindings: unknown[] = [categoryId,folderId,name,Number(input.displayName!==undefined),nameBase,asset.id,asset.visibility];
  if (expectedUpdatedAt) bindings.push(expectedUpdatedAt);
  const saved = await env.DB.prepare(`UPDATE media_assets SET category_id=?, folder_id=?, display_name=?,
    display_name_base=CASE WHEN ?=1 THEN ? ELSE display_name_base END, updated_at=CURRENT_TIMESTAMP
    WHERE id=? AND deleted_at IS NULL AND visibility=?${casSql}`)
    .bind(...bindings).run();
  return saved.meta.changes ? json(request,{ok:true}) : error(request,"素材状态已变化，请刷新后再修改。",409);
}

async function updateAsset(request: Request, env: MediaEnv, assetId: string) {
  if (!validId(assetId)) return error(request, "素材标识无效。", 400);
  const asset = await getAsset(env, assetId);
  if (!asset || asset.deleted_at) return error(request, "未找到可编辑的素材。", 404);
  const body = await parseJson(request);
  if (!body) return error(request, "请求内容无效。", 400);
  if (body.flatEdit === true) return updateFlatAsset(request,env,asset,body);
  const expectedUpdatedAt = typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt.trim() : "";
  if (expectedUpdatedAt && expectedUpdatedAt !== asset.updated_at) {
    return error(request, "素材已被其他人更新，请刷新后再保存。", 409);
  }
  const displayNameInput = text(body.displayName, 180);
  const displayNameBase = asset.sequence_number ? text(body.displayNameBase || displayNameInput, 150)
    .replace(/\s+-\s+\d+\.[a-z0-9]{1,8}$/i, "").replace(/\.[a-z0-9]{1,8}$/i, "").trim() : displayNameInput;
  const displayName = asset.sequence_number ? sequencedDisplayName(displayNameBase, asset.sequence_number, asset.original_extension) : displayNameInput;
  const categoryId = body.categoryId === null || body.categoryId === "" ? null : text(body.categoryId, 80);
  const tags = safeTags(body.tags);
  const references = safeReferences(body.references);
  const note = text(body.note, 2000);
  const altText = text(body.altText, 400);
  if (!displayName || tags === null || references === null) return error(request, "名称、标签或引用页面无效。", 400);
  if (!await categoryExists(env, categoryId)) return error(request, "所选分类不存在。", 400);
  const folderId = body.folderId === undefined ? asset.folder_id || null : text(body.folderId, 100) || null;
  const targetFolder = folderId ? await env.DB.prepare("SELECT * FROM media_folders WHERE id=? LIMIT 1").bind(folderId).first<{ id: string; category_key: string; folder_type: string; product_code: string }>() : null;
  let productAssociationToUpdate: { product_code: string; slug: string; title: string } | null = null;
  if (!targetFolder || targetFolder.folder_type === "root") return error(request, "素材必须归入具体业务文件夹。", 409);
  if (targetFolder.category_key !== categoryKeyForLegacyId(categoryId)) return error(request, "目标文件夹与所选业务分类不一致。", 409);
  if (asset.folder_id !== folderId && targetFolder.product_code) {
    const linked = await env.DB.prepare("SELECT product_code FROM media_asset_products WHERE asset_id=? AND relationship_status='active' LIMIT 1").bind(assetId).first<{ product_code: string }>();
    if (linked && linked.product_code !== targetFolder.product_code && body.confirmProductChange !== true) {
      return error(request, `目标文件夹属于商品 ${targetFolder.product_code}，素材当前关联 ${linked.product_code}。请明确确认同步修改商品关联。`, 409);
    }
    if (linked && linked.product_code !== targetFolder.product_code && body.confirmProductChange === true) {
      const product = await env.DB.prepare("SELECT product_code,slug,title FROM products WHERE product_code=? LIMIT 1").bind(targetFolder.product_code).first<{ product_code: string; slug: string; title: string }>();
      if (!product) return error(request, "目标商品已不可用；未更改文件夹或关联。", 409);
      productAssociationToUpdate = product;
    }
  }
  const visibility = body.visibility === "private" ? "private" : body.visibility === "public" ? "public" : asset.visibility;
  if (visibility === "public" && (!asset.public_key || asset.upload_status !== "ready")) return error(request, "请先完成公开文件处理。", 409);
  if (visibility === "public" && !await measurementMayBePublic(env, assetId, categoryId)) {
    return error(request, "公开前请确认案例实测数值。", 403);
  }
  if (visibility === "public" && !await customerFeedbackMayBePublic(env, assetId, categoryId)) {
    return error(request, "客户反馈素材必须先关联已获公开许可且完成脱敏的反馈记录，当前素材保持私有。", 403);
  }
  if (visibility === "private" && asset.visibility === "public") {
    const publicKey = assetPublicKey(asset);
    const thumbnailKey = assetThumbKey(asset.id);
    if (!validId(asset.id) || (asset.public_key && asset.public_key !== publicKey)
      || (asset.thumbnail_key && asset.thumbnail_key !== thumbnailKey)) return error(request, "公开对象路径不符合媒体库安全范围，已拒绝撤销。", 409);
    try {
      const pendingCasSql = expectedUpdatedAt ? " AND updated_at = ?" : "";
      const pendingBindings = expectedUpdatedAt ? [assetId, expectedUpdatedAt] : [assetId];
      const pending = await env.DB.prepare(`UPDATE media_assets SET upload_status = 'processing', failed_reason = '撤销公开待完成',
        updated_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL AND visibility = 'public' AND upload_status IN ('ready', 'processing')${pendingCasSql}`)
        .bind(...pendingBindings).run();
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
  const revokingPublic = visibility === "private" && asset.visibility === "public";
  const saveCasSql = expectedUpdatedAt && !revokingPublic ? " AND updated_at = ?" : "";
  const saveBindings: unknown[] = [displayName, displayNameBase, folderId, categoryId, note, altText, visibility, visibility, visibility, visibility, visibility,
    revokingPublic ? 1 : 0, visibility, assetId];
  if (expectedUpdatedAt && !revokingPublic) saveBindings.push(expectedUpdatedAt);
  try {
    saved = await env.DB.prepare(`UPDATE media_assets SET display_name = ?, display_name_base = ?, folder_id = ?, category_id = ?, note_zh = ?, alt_text_en = ?, visibility = ?,
      public_key = CASE WHEN ? = 'private' THEN NULL ELSE public_key END,
      thumbnail_key = CASE WHEN ? = 'private' THEN NULL ELSE thumbnail_key END,
      public_bytes = CASE WHEN ? = 'private' THEN 0 ELSE public_bytes END,
      thumbnail_bytes = CASE WHEN ? = 'private' THEN 0 ELSE thumbnail_bytes END,
      upload_status = CASE WHEN ? = 1 AND upload_status = 'processing' THEN 'ready' ELSE upload_status END,
      failed_reason = CASE WHEN ? = 'private' THEN '' ELSE failed_reason END,
      updated_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL${saveCasSql}`)
      .bind(...saveBindings).run();
  } catch {
    return error(request, visibility === "private" && asset.visibility === "public"
      ? "公开对象已移除，但数据库尚未确认撤销状态；请重试，当前不会生成素材公开链接。"
      : "素材信息保存失败，请重试。", 503);
  }
  if (!saved.meta.changes) return error(request, "素材状态已变化，未确认保存结果，请刷新后重试。", 409);
  try {
    if (productAssociationToUpdate) await env.DB.batch([
      env.DB.prepare("DELETE FROM media_asset_products WHERE asset_id=?").bind(assetId),
      env.DB.prepare(`INSERT INTO media_asset_products(asset_id,product_code,product_title_snapshot,product_slug_snapshot,product_url_snapshot)
        VALUES(?,?,?,?,?)`).bind(assetId, productAssociationToUpdate.product_code, productAssociationToUpdate.title,
        productAssociationToUpdate.slug, `/product/${encodeURIComponent(productAssociationToUpdate.slug)}`),
    ]);
    await env.DB.batch([...assetTagStatements(env, assetId, tags), ...assetReferenceStatements(env, assetId, references)]);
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
  if (!asset || asset.deleted_at || asset.upload_status !== "ready") return error(request, "未找到可发布的已完成素材。", 404);
  if (!await measurementMayBePublic(env, assetId, asset.category_id)) return error(request, "公开前请确认案例实测数值。", 403);
  if (!await customerFeedbackMayBePublic(env, assetId, asset.category_id)) {
    return error(request, "客户反馈素材必须先关联已获公开许可且完成脱敏的反馈记录，当前素材保持私有。", 403);
  }
  if (asset.visibility === "public") return json(request, { asset: publicAsset(env, asset), alreadyPublic: true });
  if (asset.media_type === "video") {
    if (!asset.sha256 || asset.sha256.toLowerCase() !== asset.client_sha256.toLowerCase()) {
      return error(request, "缺少有效的服务端原文件校验，未发布公开视频。", 409);
    }
    const claim = await env.DB.prepare(`UPDATE media_assets SET visibility = 'public', upload_status = 'processing', updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND deleted_at IS NULL AND visibility = 'private' AND upload_status = 'ready' AND sha256 = ?`)
      .bind(assetId, asset.sha256).run();
    if (!claim.meta.changes) return error(request, "素材状态已变化，请刷新后重试公开操作。", 409);
    const publishing = await getAsset(env, assetId);
    if (!publishing) return error(request, "公开状态初始化失败。", 503);
    return publishVerifiedVideo(env, publishing, request);
  }
  await env.DB.prepare(`UPDATE media_assets SET visibility = 'public', upload_status = 'processing', public_key = NULL,
    thumbnail_key = NULL, public_bytes = 0, thumbnail_bytes = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL AND visibility = 'private'`)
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

async function appendBulkTags(request: Request, env: MediaEnv) {
  const body = await parseJson(request);
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.filter((id): id is string => typeof id === "string" && validId(id)))] : [];
  const tags = safeTags(body?.tags);
  if (!ids.length || ids.length > 100 || !tags?.length) return error(request, "请选择最多100件素材并输入有效标签。", 400);
  const statements = tags.map((tag) => env.DB.prepare("INSERT OR IGNORE INTO media_tags(id,name) VALUES(?,?)")
    .bind(crypto.randomUUID(), tag));
  for (let start = 0; start < ids.length; start += 40) {
    const group = ids.slice(start, start + 40);
    statements.push(env.DB.prepare(`INSERT OR IGNORE INTO media_asset_tags(asset_id,tag_id)
      SELECT a.id,t.id FROM media_assets a CROSS JOIN media_tags t
      WHERE a.id IN (${group.map(() => "?").join(",")}) AND a.deleted_at IS NULL AND a.upload_status='ready'
      AND t.name COLLATE NOCASE IN (${tags.map(() => "?").join(",")})`).bind(...group, ...tags));
  }
  const results = await env.DB.batch(statements);
  return json(request, { ok: true, added: results.slice(tags.length).reduce((sum, row) => sum + Number(row.meta.changes || 0), 0) });
}

async function bulkAction(request: Request, env: MediaEnv, action: "category" | "archive" | "restore") {
  const body = await parseJson(request);
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.filter((id): id is string => typeof id === "string" && validId(id)))] : [];
  if (ids.length < 1 || ids.length > 100) return error(request, "请一次选择1至100个素材。", 400);
  const placeholders = ids.map(() => "?").join(",");
  if (action === "category") {
    const categoryId = body?.categoryId === null || body?.categoryId === "" ? null : text(body?.categoryId, 80);
    if (!await categoryExists(env, categoryId)) return error(request, "所选分类不存在。", 400);
    const assets = await env.DB.prepare(`SELECT id, visibility FROM media_assets WHERE id IN (${placeholders}) AND upload_status = 'ready'`)
      .bind(...ids).all<{ id: string; visibility: string }>();
    const blocked = [] as string[];
    for (const asset of assets.results || []) {
      if (asset.visibility === "public" && (!await customerFeedbackMayBePublic(env, asset.id, categoryId)
        || !await measurementMayBePublic(env, asset.id, categoryId))) blocked.push(asset.id);
    }
    if (blocked.length) return error(request, `素材尚未满足该分类的公开条件；未更改素材：${blocked.join(", ")}`, 403);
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

const privateVariantKey = (id: string, variant: string) => `originals/${id}/${variant}-v3.webp`;

async function privateImageVariant(request: Request, env: MediaEnv, id: string, variant: string) {
  const asset = validId(id) && await getAsset(env, id);
  if (!asset || asset.deleted_at || asset.upload_status !== "ready" || asset.media_type !== "image") {
    return error(request, "图片不存在。", 404);
  }
  const key = privateVariantKey(id, variant);
  if (request.method === "PUT") {
    if (request.headers.get("Content-Type") !== "image/webp") return error(request, "预览必须是 WebP。", 415);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > 4 * 1024 * 1024 || !validCompleteSignature("thumbnail","image/webp",bytes,bytes,bytes.length))
      return error(request, "预览图格式或大小无效。", 400);
    await env.MEDIA_PRIVATE.put(key, bytes, { onlyIf: { etagDoesNotMatch: "*" },
      httpMetadata: { contentType: "image/webp", cacheControl: PRIVATE_CACHE } });
    return json(request, { ok: true });
  }
  const object = request.method === "HEAD" ? await env.MEDIA_PRIVATE.head(key) : await env.MEDIA_PRIVATE.get(key);
  if (!object) return new Response(null, { status: 404, headers: { "Cache-Control": PRIVATE_CACHE } });
  return new Response("body" in object ? (object as R2ObjectBody).body : null, { headers: {
    "Content-Type": "image/webp", "Content-Length": String(object.size), "Cache-Control": PRIVATE_CACHE,
    "X-Content-Type-Options": "nosniff", ETag: object.httpEtag,
  } });
}

async function getPrivateOriginal(request: Request, env: MediaEnv, assetId: string) {
  if (!validId(assetId)) return new Response("Not found", { status: 404, headers: { "Cache-Control": PRIVATE_CACHE } });
  const asset = await getAsset(env, assetId);
  if (!asset || asset.deleted_at || !["ready", "processing"].includes(asset.upload_status)) return new Response("Not found", { status: 404, headers: { "Cache-Control": PRIVATE_CACHE } });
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
  if (!asset || asset.deleted_at || asset.visibility !== "public" || asset.upload_status !== "ready"
    || ![asset.public_key, asset.thumbnail_key].includes(key)
    || !await measurementMayBePublic(env, id, asset.category_id)
    || !await customerFeedbackMayBePublic(env, id, asset.category_id)) {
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

async function duplicateCheck(request: Request, env: MediaEnv) {
  const hash = text(new URL(request.url).searchParams.get("sha256"), 64).toLowerCase();
  if (!SHA256_PATTERN.test(hash)) return error(request, "文件哈希格式无效。", 400);
  const result = await env.DB.prepare(`SELECT id,display_name,upload_status,folder_id,sequence_number,created_at
    FROM media_assets WHERE (sha256=? OR client_sha256=?) AND upload_status IN ('processing','ready')
    AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 10`).bind(hash, hash).all<Record<string, unknown>>();
  return json(request, { duplicates: result.results || [], policies: ["reuse", "independent", "skip"] });
}

async function publicMediaQuery(request: Request, env: MediaEnv) {
  const url = new URL(request.url);
  const productCode = text(url.searchParams.get("productCode"), 40);
  const categoryKey = text(url.searchParams.get("categoryKey"), 50);
  const size = text(url.searchParams.get("size"), 60);
  const q = normalizedQuery(url.searchParams.get("q"));
  const requestedLimit = Number(url.searchParams.get("limit"));
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0 ? Math.min(Math.trunc(requestedLimit), 24) : 24;
  const clauses = ["a.visibility='public'", "a.upload_status='ready'", "a.deleted_at IS NULL", "a.is_archived=0"];
  const values: Array<string | number> = [];
  if (productCode) {
    clauses.push(`(
      (f.product_code=? AND EXISTS (SELECT 1 FROM products p WHERE p.product_code=f.product_code AND p.status='active'))
      OR EXISTS (
        SELECT 1 FROM media_asset_products ap
        JOIN products p ON p.product_code=ap.product_code AND p.status='active'
        WHERE ap.asset_id=a.id AND ap.product_code=? AND ap.relationship_status='active'
      )
    )`);
    values.push(productCode, productCode);
  }
  if (categoryKey) { clauses.push("f.category_key=?"); values.push(categoryKey); }
  if (size) {
    clauses.push(`EXISTS (SELECT 1 FROM media_fit_case_assets fa JOIN media_fit_cases fc ON fc.id=fa.case_id
      WHERE fa.asset_id=a.id AND (fc.actual_made_size=? OR fc.top_actual_size=? OR fc.bottom_actual_size=? OR EXISTS (SELECT 1 FROM media_fit_measurements fm WHERE fm.case_id=fc.id AND fm.measurement_label LIKE ?)))`);
    values.push(size, size, size, `%${size}%`);
  }
  if (q) { const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`; clauses.push("(a.display_name LIKE ? ESCAPE '\\' OR a.alt_text_en LIKE ? ESCAPE '\\' OR f.name LIKE ? ESCAPE '\\')"); values.push(pattern, pattern, pattern); }
  // V4.2.2 (AUD-019): Single batched SQL query replacing up to 201 sequential
  // per-row N+1 approval queries while preserving identical privacy rules.
  const rows = await env.DB.prepare(`SELECT a.id,a.display_name,a.original_filename,a.media_type,a.category_id,a.folder_id,
      a.sequence_number,a.alt_text_en,a.width,a.height,a.duration_ms,a.public_key,a.thumbnail_key,a.created_at,
      f.category_key,f.name AS folder_name,f.product_code,f.product_title_snapshot,
      mc.name AS category_name,
      (EXISTS(SELECT 1 FROM media_feedback_case_assets fa WHERE fa.asset_id=a.id)
        OR EXISTS(SELECT 1 FROM media_asset_orders o WHERE o.asset_id=a.id)
        OR EXISTS(SELECT 1 FROM media_asset_customers c WHERE c.asset_id=a.id)) AS has_private_context,
      (SELECT COUNT(*) FROM media_feedback_case_assets fa JOIN media_feedback_cases fc ON fc.id=fa.case_id WHERE fa.asset_id=a.id) AS feedback_total,
      (SELECT COALESCE(SUM(CASE WHEN fc.public_permission=1 AND fc.anonymized=1 THEN 1 ELSE 0 END),0) FROM media_feedback_case_assets fa JOIN media_feedback_cases fc ON fc.id=fa.case_id WHERE fa.asset_id=a.id) AS feedback_approved,
      (SELECT COUNT(*) FROM media_fit_case_assets fa JOIN media_fit_cases fc ON fc.id=fa.case_id WHERE fa.asset_id=a.id) AS fit_total,
      (SELECT COALESCE(SUM(fc.measurements_confirmed),0) FROM media_fit_case_assets fa JOIN media_fit_cases fc ON fc.id=fa.case_id WHERE fa.asset_id=a.id) AS fit_confirmed
    FROM media_assets a
    LEFT JOIN media_folders f ON f.id=a.folder_id
    LEFT JOIN media_categories mc ON mc.id=a.category_id
    WHERE ${clauses.join(" AND ")}
    ORDER BY a.created_at DESC,a.id LIMIT ?`).bind(...values, limit).all<Record<string, unknown>>();
  const safeRows = [];
  for (const row of rows.results || []) {
    const categoryId = String(row.category_id || "") || null;
    const feedbackTotal = Number(row.feedback_total || 0);
    const feedbackApproved = Number(row.feedback_approved || 0);
    const isFeedback = categoryId === "cat-review" || row.category_name === "客户评价" || row.category_key === "customer-feedback" || feedbackTotal > 0;
    const feedbackOk = !isFeedback || (feedbackTotal > 0 && feedbackApproved === feedbackTotal);
    const fitTotal = Number(row.fit_total || 0);
    const fitConfirmed = Number(row.fit_confirmed || 0);
    const measurementOk = fitTotal > 0 ? fitConfirmed === fitTotal : categoryId !== "cat-sizing";
    if (!feedbackOk || !measurementOk) continue;

    const sensitive = row.has_private_context || row.category_key === "customer-feedback" || row.category_key === "size-measurements";
    const title = sensitive ? "" : safePublicText(row.display_name, 180);
    safeRows.push({
      id: row.id, title: title || (row.category_key === "customer-feedback" ? "Approved customer feedback media" : "Media asset"), mediaType: row.media_type, category: row.category_key,
      productCode: row.product_code || null, productTitle: row.product_title_snapshot || null,
      folder: null, sequenceNumber: row.sequence_number,
      altText: sensitive ? "" : safePublicText(row.alt_text_en), width: row.width, height: row.height,
      durationMs: row.duration_ms, url: getPublicUrl(env, String(row.public_key || "")),
      thumbnailUrl: getPublicUrl(env, String(row.thumbnail_key || "")), createdAt: row.created_at,
    });
  }
  return new Response(JSON.stringify({ assets: safeRows, total: safeRows.length }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=60, s-maxage=60",
    },
  });
}

async function withRecycleLease(
  request: Request, env: MediaEnv, assetId: string, operation: (asset: MediaAssetRow) => Promise<Response>,
) {
  if (!validId(assetId)) return error(request, "素材标识无效。", 400);
  const leaseId = crypto.randomUUID();
  const now = Date.now();
  const claim = await env.DB.prepare(`UPDATE media_assets SET recycle_lease_id=?,recycle_lease_until=?
    WHERE id=? AND recycle_lease_until <= ?`).bind(leaseId, now + 10 * 60_000, assetId, now).run();
  if (!claim.meta.changes) {
    return await getAsset(env, assetId)
      ? error(request, "素材正在回收、恢复或永久删除，请稍后刷新重试。", 409)
      : error(request, "未找到素材。", 404);
  }
  try {
    const asset = await getAsset(env, assetId);
    return asset ? await operation(asset) : error(request, "未找到素材。", 404);
  } finally {
    await env.DB.prepare("UPDATE media_assets SET recycle_lease_id=NULL,recycle_lease_until=0 WHERE id=? AND recycle_lease_id=?")
      .bind(assetId, leaseId).run().catch(() => undefined);
  }
}

function recycleCopyKey(publicKey: string) {
  return `recycle/${publicKey}`;
}

async function copyRecycleObject(from: R2Bucket, to: R2Bucket, fromKey: string, toKey: string) {
  if (await to.head(toKey)) return true;
  const source = await from.get(fromKey);
  if (!source) return false;
  const written = await to.put(toKey, source.body, { httpMetadata: source.httpMetadata });
  return written.size === source.size;
}

async function recycleAsset(request: Request, env: MediaEnv, assetId: string, restore = false) {
  return withRecycleLease(request, env, assetId, async (asset) => {
    if (restore && !asset.deleted_at) return json(request, { ok: true, restored: false });
    if (asset.upload_status !== "ready") return error(request, "只可回收或恢复已完成上传的素材。", 409);
    const expectedPublic = assetPublicKey(asset);
    const expectedThumb = assetThumbKey(asset.id);
    if ((asset.public_key && asset.public_key !== expectedPublic) || (asset.thumbnail_key && asset.thumbnail_key !== expectedThumb)) {
      return error(request, "公开对象路径不符合媒体库安全范围。", 409);
    }
    const publicKeys = asset.visibility === "public"
      ? [asset.public_key, asset.thumbnail_key].filter((key): key is string => Boolean(key))
      : [];
    try {
      if (restore) {
        if (publicKeys.length && (!await measurementMayBePublic(env, assetId, asset.category_id)
          || !await customerFeedbackMayBePublic(env, assetId, asset.category_id))) {
          return error(request, "素材已不满足公开条件，继续保留在回收站。", 403);
        }
        const missing = [];
        for (const key of publicKeys) {
          if (await env.PRODUCT_IMAGES.head(key)) continue;
          if (!await env.MEDIA_PRIVATE.head(recycleCopyKey(key))) {
            return error(request, "缺少公开文件备份，素材仍在回收站，请联系管理员核对。", 503);
          }
          missing.push(key);
        }
        try {
          for (const key of missing) {
            if (!await copyRecycleObject(env.MEDIA_PRIVATE, env.PRODUCT_IMAGES, recycleCopyKey(key), key)) {
              throw new Error("media_recycle_copy_missing");
            }
          }
          await env.DB.prepare("UPDATE media_assets SET deleted_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?")
            .bind(assetId).run();
        } catch {
          if (missing.length) {
            await env.PRODUCT_IMAGES.delete(missing).catch(() => console.error(JSON.stringify({
              event: "media_restore_rollback_failed", assetId,
            })));
          }
          return error(request, "公开文件恢复尚未完成；仍保留私有副本，请重试。", 503);
        }
        if (publicKeys.length) await env.MEDIA_PRIVATE.delete(publicKeys.map(recycleCopyKey)).catch(() => undefined);
        return json(request, { ok: true, restored: true });
      }
      await env.DB.prepare("UPDATE media_assets SET deleted_at=COALESCE(deleted_at,CURRENT_TIMESTAMP),updated_at=CURRENT_TIMESTAMP WHERE id=?")
        .bind(assetId).run();
      for (const key of publicKeys) {
        if (!await copyRecycleObject(env.PRODUCT_IMAGES, env.MEDIA_PRIVATE, key, recycleCopyKey(key))) {
          return error(request, "公开文件备份尚未完成；请从回收站重试撤下公开文件。", 503);
        }
      }
      if (publicKeys.length) {
        await env.PRODUCT_IMAGES.delete(publicKeys);
        if ((await Promise.all(publicKeys.map((key) => env.PRODUCT_IMAGES.head(key)))).some(Boolean)) {
          return error(request, "公开源站仍有对象，请从回收站重试撤下公开文件。", 503);
        }
        const purge = await purgePublicMediaCache(env, assetId, expectedPublic, expectedThumb);
        if (!purge.ok) return error(request, "公开对象已移入私有存储，CDN 缓存清理待重试。", 503);
      }
      return json(request, { ok: true, recycled: true, objectsPreserved: true });
    } catch {
      return error(request, "回收或恢复尚未完成；原件仍在私有存储，请刷新后重试。", 503);
    }
  });
}

async function permanentDeleteAsset(request: Request, env: MediaEnv, assetId: string) {
  return withRecycleLease(request, env, assetId, (asset) => deleteRecycledAsset(request, env, asset));
}

async function deleteRecycledAsset(request: Request, env: MediaEnv, asset: MediaAssetRow) {
  const assetId = asset.id;
  if (!asset.deleted_at) return error(request, "永久删除仅适用于已移入回收站的素材。", 409);
  const checks = [
    ["引用页面", "SELECT COUNT(*) AS n FROM media_asset_references WHERE asset_id=?"],
    ["商品关联", "SELECT COUNT(*) AS n FROM media_asset_products WHERE asset_id=?"],
    ["订单关联", "SELECT COUNT(*) AS n FROM media_asset_orders WHERE asset_id=?"],
    ["客户关联", "SELECT COUNT(*) AS n FROM media_asset_customers WHERE asset_id=?"],
    ["实测案例", "SELECT COUNT(*) AS n FROM media_fit_case_assets WHERE asset_id=?"],
    ["客户反馈案例", "SELECT COUNT(*) AS n FROM media_feedback_case_assets WHERE asset_id=?"],
  ] as const;
  const references = [] as Array<{ source: string; count: number }>;
  for (const [source, sql] of checks) {
    const row = await env.DB.prepare(sql).bind(assetId).first<{ n: number }>();
    if (Number(row?.n || 0)) references.push({ source, count: Number(row?.n || 0) });
  }
  if (references.length) return json(request, { error: "素材仍有关联，已阻止永久删除。", references }, 409);
  const expectedOriginal = privateOriginalKey(assetId, asset.original_extension);
  const expectedPublic = assetPublicKey(asset);
  const expectedThumb = assetThumbKey(assetId);
  if (asset.original_key !== expectedOriginal || (asset.public_key && asset.public_key !== expectedPublic)
    || (asset.thumbnail_key && asset.thumbnail_key !== expectedThumb)) return error(request, "对象路径校验失败，未删除任何文件。", 409);
  try {
    await env.MEDIA_PRIVATE.delete(asset.original_key);
    const recycleCopies = [...[expectedPublic, expectedThumb].map(recycleCopyKey),
      ...["preview", "thumbnail"].map((variant) => privateVariantKey(assetId, variant))];
    await env.MEDIA_PRIVATE.delete(recycleCopies);
    const privateRemaining = await Promise.all([asset.original_key, ...recycleCopies].map((key) => env.MEDIA_PRIVATE.head(key)));
    if (privateRemaining.some(Boolean)) return error(request, "私有原件或回收副本仍存在，数据库记录保留；可安全重试。", 503);
    if (asset.public_key) await env.PRODUCT_IMAGES.delete(asset.public_key);
    if (asset.thumbnail_key) await env.PRODUCT_IMAGES.delete(asset.thumbnail_key);
    const publicRemaining = await Promise.all([asset.public_key, asset.thumbnail_key].filter(Boolean).map((key) => env.PRODUCT_IMAGES.head(key!)));
    if (publicRemaining.some(Boolean)) return error(request, "公开对象仍存在，数据库记录保留；可安全重试。", 503);
    if (asset.visibility === "public" && asset.public_key && asset.thumbnail_key && !isMediaStaging(env)) {
      const purge = await purgePublicMediaCache(env, assetId, asset.public_key, asset.thumbnail_key);
      if (!purge.ok) return error(request, "源站对象已删除，但CDN缓存清理未确认；素材记录保留供重试。", 503);
    }
    await env.DB.prepare("DELETE FROM media_assets WHERE id=? AND deleted_at IS NOT NULL").bind(assetId).run();
    return json(request, { ok: true, permanentlyDeleted: true, sequenceRetained: true });
  } catch {
    await env.DB.prepare("UPDATE media_assets SET failed_reason='永久删除部分对象失败，可在回收站重试',updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .bind(assetId).run().catch(() => undefined);
    return error(request, "永久删除未完成；素材记录保留，可重试并继续核验对象状态。", 503);
  }
}

export async function handleMediaRequest(request: Request, env: MediaEnv, pathname: string): Promise<Response | null> {
  const segments = pathname.split("/").filter(Boolean);
  if (pathname === "/media/public-query" && request.method === "GET") return publicMediaQuery(request, env);
  if (segments[0] === "assets" && ["GET", "HEAD"].includes(request.method)) {
    return servePublicAsset(request, env, segments.join("/"));
  }
  if (segments[0] !== "admin" || segments[1] !== "media") return null;
  const rest = segments.slice(2);
  if (rest[0] === "folders") return await handleMediaFolderRequest(request, env, pathname) || error(request, "文件夹操作不受支持。", 405);
  if (request.method === "GET" && rest.length === 1 && rest[0] === "duplicates") return duplicateCheck(request, env);
  if (request.method === "GET" && rest.length === 1 && rest[0] === "overview") return mediaOverview(request, env);
  if (request.method === "GET" && rest.length === 1 && rest[0] === "categories") return listCategories(request, env);
  if (request.method === "POST" && rest.length === 1 && rest[0] === "categories") return saveCategory(request, env);
  if (request.method === "PATCH" && rest.length === 2 && rest[0] === "categories") return saveCategory(request, env, rest[1]);
  if (request.method === "GET" && rest.length === 1 && rest[0] === "assets") return listAssets(request, env);
  if (request.method === "GET" && rest.length === 2 && rest[0] === "assets") return getAssetDetail(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "recycle") return recycleAsset(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "restore-from-recycle") return recycleAsset(request, env, rest[1], true);
  if (request.method === "DELETE" && rest.length === 2 && rest[0] === "assets") return permanentDeleteAsset(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 1 && rest[0] === "uploads") return createUpload(request, env);
  if (request.method === "POST" && rest.length === 2 && rest[0] === "uploads" && rest[1] === "batch") return createUploadBatch(request, env);
  if (request.method === "PUT" && rest.length === 4 && rest[0] === "uploads" && rest[2] === "parts") {
    return uploadChunk(request, env, rest[1], rest[3]);
  }
  if (request.method === "POST" && rest.length === 3 && rest[0] === "uploads" && rest[2] === "complete") return finalizeUpload(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "derivatives") return createDerivative(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "retry-upload") return retryOriginalUpload(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "prepare-public") return preparePublic(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "retry-public") return retryVideoPublish(request, env, rest[1]);
  if (request.method === "PATCH" && rest.length === 2 && rest[0] === "assets") return updateAsset(request, env, rest[1]);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "archive") return changeArchive(request, env, rest[1], true);
  if (request.method === "POST" && rest.length === 3 && rest[0] === "assets" && rest[2] === "restore") return changeArchive(request, env, rest[1], false);
  if (request.method === "POST" && rest.length === 1 && rest[0] === "bulk-tags") return appendBulkTags(request, env);
  if (request.method === "POST" && rest.length === 1 && rest[0] === "bulk-category") return bulkAction(request, env, "category");
  if (request.method === "POST" && rest.length === 1 && rest[0] === "bulk-archive") return bulkAction(request, env, "archive");
  if (request.method === "POST" && rest.length === 1 && rest[0] === "bulk-restore") return bulkAction(request, env, "restore");
  if (["GET", "HEAD", "PUT"].includes(request.method) && rest.length === 4 && rest[0] === "private"
    && rest[1] === "assets" && ["preview", "thumbnail"].includes(rest[3])) {
    return privateImageVariant(request, env, rest[2], rest[3]);
  }
  if (["GET", "HEAD"].includes(request.method) && rest.length === 4 && rest[0] === "private" && rest[1] === "assets" && rest[3] === "original") {
    return getPrivateOriginal(request, env, rest[2]);
  }
  return null;
}

export const mediaConstants = {
  imageLimit: IMAGE_LIMIT,
  videoLimit: VIDEO_LIMIT,
  chunkSize: CHUNK_SIZE,
  multipartHeadConcurrency: MULTIPART_HEAD_CONCURRENCY,
  multipartPartConcurrency: MULTIPART_PART_CONCURRENCY,
  smallFileFastPath: true,
  maxBatch: MAX_UPLOADS_PER_BATCH,
  defaultCategories: CATEGORY_NAMES,
  privateCache: PRIVATE_CACHE,
  publicCache: PUBLIC_CACHE,
};
