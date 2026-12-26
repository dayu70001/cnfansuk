import { isValidCatalogClassification } from "../../../lib/catalogTaxonomy";
import { normalizeProductTitle } from "../../../lib/productDuplicates";
import { normalizePurchaseSizes } from "../../../lib/productSizes";

const SHA256_RE = /^[a-f0-9]{64}$/;
const ALLOWED_KINDS = new Set(["img", "thumb", "size-chart", "poster", "vid"]);
const ALLOWED_EXTS = new Set(["webp", "jpg", "png", "mp4"]);
const ALLOWED_MEDIA_GROUPS = new Set(["detail", "model", "size_chart", "product_video", "manufacturing"]);

export const MEDIA_ROUTE_SLUG_TO_GROUP: Record<string, string> = {
  "size-chart": "size_chart",
  details: "detail",
  "on-model": "model",
  videos: "product_video",
  construction: "manufacturing",
};

export type ProductMediaPresence = {
  size_chart: boolean;
  detail: boolean;
  model: boolean;
  product_video: boolean;
  manufacturing: boolean;
};
const MAX_UPLOAD_BYTES_IMAGE = 15 * 1024 * 1024;
const MAX_UPLOAD_BYTES_VIDEO = 80 * 1024 * 1024;

export type ProductMediaAssetRow = {
  id: number;
  product_code: string;
  media_group: string;
  media_type: string;
  position: number;
  r2_key: string;
  url: string;
  thumb_r2_key: string;
  thumb_url: string;
  poster_r2_key: string;
  poster_url: string;
  sha256: string;
  width: number | null;
  height: number | null;
  duration_sec: number | null;
  bytes: number | null;
  meta_json?: string | null;
};

type CollectorEnv = {
  DB: D1Database;
  PRODUCT_IMAGES: R2Bucket;
};

type CollectorDeps = {
  imageBaseUrl: string;
  jsonResponse: (request: Request, body: unknown, status?: number) => Response;
  onProductPublished: () => void;
  authScope?: "collector_publish" | "admin";
};

export function buildCollectorMediaR2Key(kind: string, sha256: string, ext: string): string {
  return `catalog/media/${kind}/${sha256}.${ext}`;
}

export function buildCollectorPublicUrl(baseUrl: string, key: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${key.replace(/^\/+/, "")}`;
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function slugifyTitle(title: string, suffix: string): string {
  const base = String(title || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return `${base || "item"}-${suffix.toLowerCase()}`;
}

function generateProductCode(seedHex: string): string {
  const short = seedHex.replace(/[^a-f0-9]/gi, "").slice(0, 8).toUpperCase();
  return `CF-${short || Math.random().toString(36).slice(2, 10).toUpperCase()}`;
}

function formatD1Timestamp(date = new Date()): string {
  // Match existing D1 products.updated_at format ("YYYY-MM-DD HH:MM:SS.SSS")
  return date.toISOString().replace("T", " ").replace("Z", "");
}

async function checkOnlinePublishConflicts(
  db: D1Database,
  {
    idempotencyKey,
    collectorUid,
    title,
    productCode,
    slug,
  }: {
    idempotencyKey: string;
    collectorUid: string;
    title: string;
    productCode: string;
    slug: string;
  },
) {
  const existingByIdem = idempotencyKey
    ? await db
        .prepare(`SELECT id, product_code, slug, title FROM products WHERE publish_idempotency_key = ? LIMIT 1`)
        .bind(idempotencyKey)
        .first<{ id: number; product_code: string; slug: string; title: string }>()
    : null;

  const existingByUid = !existingByIdem && collectorUid
    ? await db
        .prepare(`SELECT id, product_code, slug, title FROM products WHERE collector_uid = ? LIMIT 1`)
        .bind(collectorUid)
        .first<{ id: number; product_code: string; slug: string; title: string }>()
    : null;

  const idempotentMatch = existingByIdem || existingByUid || null;
  if (idempotentMatch) {
    return { idempotentMatch, skuSlugConflict: null, duplicateTitles: [] as Array<{ id: number; productCode: string; slug: string; title: string }> };
  }

  // Indexed UNIQUE lookups on product_code and slug — NEVER overwrite historical products!
  const skuSlugConflict = await db
    .prepare(`SELECT id, product_code, slug, title FROM products WHERE product_code = ? OR slug = ? LIMIT 1`)
    .bind(productCode, slug)
    .first<{ id: number; product_code: string; slug: string; title: string }>();

  // Check active exact/normalized title duplicates before publishing
  const normalizedTarget = normalizeProductTitle(title);
  const lowerTrimTitle = String(title || "").trim().toLowerCase();
  const duplicateTitles: Array<{ id: number; productCode: string; slug: string; title: string }> = [];
  if (lowerTrimTitle) {
    const { results = [] } = await db
      .prepare(`SELECT id, product_code, slug, title FROM products WHERE status = 'active' AND lower(trim(title)) = ? LIMIT 5`)
      .bind(lowerTrimTitle)
      .all<{ id: number; product_code: string; slug: string; title: string }>();
    for (const row of results) {
      if (normalizeProductTitle(row.title) === normalizedTarget) {
        duplicateTitles.push({
          id: row.id,
          productCode: row.product_code,
          slug: row.slug,
          title: row.title,
        });
      }
    }
  }

  return { idempotentMatch: null, skuSlugConflict: skuSlugConflict || null, duplicateTitles };
}

function sanitizeSpecs(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = String(k || "").trim().slice(0, 60);
    const val = String(v ?? "").trim().slice(0, 240);
    if (!key || !val) continue;
    if (/^(?:available\s+sizes?|sizes?|size\s+range|sizing|尺码)$/i.test(key)) continue;
    out[key] = val;
  }
  return out;
}

export async function mediaPresenceForProduct(
  db: D1Database,
  productCode: string,
): Promise<ProductMediaPresence> {
  const presence: ProductMediaPresence = {
    size_chart: false,
    detail: false,
    model: false,
    product_video: false,
    manufacturing: false,
  };
  try {
    // Covering index lookup on idx_product_media_assets_code_group_pos (product_code=?)
    // Returns ONLY boolean existence flags — zero full media rows sent to PDP!
    const { results = [] } = await db
      .prepare(
        `SELECT DISTINCT media_group
         FROM product_media_assets
         WHERE product_code = ?`,
      )
      .bind(productCode)
      .all<{ media_group: string }>();
    for (const row of results) {
      const grp = String(row.media_group || "");
      if (grp in presence) {
        presence[grp as keyof ProductMediaPresence] = true;
      }
    }
  } catch {
    // Graceful compatibility prior to migration 0029.
  }
  return presence;
}

function sanitizeMediaAssetMeta(raw: unknown): string {
  if (!raw) return "";
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return "";
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return "";
  const src = obj as Record<string, unknown>;
  const clean: Record<string, unknown> = {};

  if (Array.isArray(src.glossaryRows)) {
    const rows = src.glossaryRows
      .slice(0, 24)
      .map((r) => ({
        zh: String((r as Record<string, unknown>)?.zh || "").trim().slice(0, 40),
        en: String((r as Record<string, unknown>)?.en || "").trim().slice(0, 80),
      }))
      .filter((r) => r.zh && r.en);
    if (rows.length > 0) clean.glossaryRows = rows;
  }
  if (typeof src.toleranceNote === "string" && src.toleranceNote.trim()) {
    clean.toleranceNote = src.toleranceNote.trim().slice(0, 240);
  }
  for (const numKey of ["rotation", "codedWidth", "codedHeight", "displayWidth", "displayHeight"] as const) {
    if (src[numKey] !== undefined && src[numKey] !== null && Number.isFinite(Number(src[numKey]))) {
      clean[numKey] = Math.round(Number(src[numKey]));
    }
  }
  if (typeof src.hasAudio === "boolean") {
    clean.hasAudio = src.hasAudio;
  }
  if (typeof src.audioCodec === "string" && src.audioCodec.trim()) {
    clean.audioCodec = src.audioCodec.trim().toLowerCase().slice(0, 24);
  }

  return Object.keys(clean).length > 0 ? JSON.stringify(clean) : "";
}

function parseMediaAssetMeta(raw?: string | null): Record<string, unknown> | null {
  if (!raw || typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function mapMediaAssetRow(r: ProductMediaAssetRow): Record<string, unknown> {
  const meta = parseMediaAssetMeta(r.meta_json);
  return {
    id: r.id,
    mediaGroup: r.media_group,
    mediaType: r.media_type,
    position: r.position,
    r2Key: r.r2_key,
    url: r.url,
    thumbR2Key: r.thumb_r2_key || "",
    thumbUrl: r.thumb_url || "",
    posterR2Key: r.poster_r2_key || "",
    posterUrl: r.poster_url || "",
    sha256: r.sha256 || "",
    width: r.width,
    height: r.height,
    durationSec: r.duration_sec,
    bytes: r.bytes,
    ...(meta ? { meta } : {}),
  };
}

export async function mediaAssetsForProductByGroup(
  db: D1Database,
  productCode: string,
  mediaGroup: string,
): Promise<Array<Record<string, unknown>>> {
  if (!ALLOWED_MEDIA_GROUPS.has(mediaGroup)) return [];
  try {
    const { results = [] } = await db
      .prepare(
        `SELECT id, product_code, media_group, media_type, position, r2_key, url,
                thumb_r2_key, thumb_url, poster_r2_key, poster_url, sha256,
                width, height, duration_sec, bytes, meta_json
         FROM product_media_assets
         WHERE product_code = ? AND media_group = ?
         ORDER BY position ASC, id ASC`,
      )
      .bind(productCode, mediaGroup)
      .all<ProductMediaAssetRow>();
    return results.map(mapMediaAssetRow);
  } catch {
    // Graceful compatibility prior to migration 0030 (before meta_json column exists).
    try {
      const { results = [] } = await db
        .prepare(
          `SELECT id, product_code, media_group, media_type, position, r2_key, url,
                  thumb_r2_key, thumb_url, poster_r2_key, poster_url, sha256,
                  width, height, duration_sec, bytes
           FROM product_media_assets
           WHERE product_code = ? AND media_group = ?
           ORDER BY position ASC, id ASC`,
        )
        .bind(productCode, mediaGroup)
        .all<ProductMediaAssetRow>();
      return results.map(mapMediaAssetRow);
    } catch {
      return [];
    }
  }
}

export async function mediaAssetsForProduct(
  db: D1Database,
  productCode: string,
): Promise<Array<Record<string, unknown>>> {
  try {
    const { results = [] } = await db
      .prepare(
        `SELECT id, product_code, media_group, media_type, position, r2_key, url,
                thumb_r2_key, thumb_url, poster_r2_key, poster_url, sha256,
                width, height, duration_sec, bytes, meta_json
         FROM product_media_assets
         WHERE product_code = ?
         ORDER BY media_group ASC, position ASC, id ASC`,
      )
      .bind(productCode)
      .all<ProductMediaAssetRow>();
    return results.map(mapMediaAssetRow);
  } catch {
    try {
      const { results = [] } = await db
        .prepare(
          `SELECT id, product_code, media_group, media_type, position, r2_key, url,
                  thumb_r2_key, thumb_url, poster_r2_key, poster_url, sha256,
                  width, height, duration_sec, bytes
           FROM product_media_assets
           WHERE product_code = ?
           ORDER BY media_group ASC, position ASC, id ASC`,
        )
        .bind(productCode)
        .all<ProductMediaAssetRow>();
      return results.map(mapMediaAssetRow);
    } catch {
      // Graceful compatibility if queried against a D1 database prior to migration 0029.
      return [];
    }
  }
}

async function cleanupOrphanR2Keys(env: CollectorEnv, keys: string[]): Promise<number> {
  let deleted = 0;
  for (const key of keys) {
    if (!key || !key.startsWith("catalog/media/")) continue;
    try {
      const refImg = await env.DB.prepare("SELECT 1 AS hit FROM product_images WHERE image_key = ? LIMIT 1").bind(key).first();
      if (refImg) continue;
      const refAsset = await env.DB.prepare(
        "SELECT 1 AS hit FROM product_media_assets WHERE r2_key = ? OR thumb_r2_key = ? OR poster_r2_key = ? LIMIT 1",
      ).bind(key, key, key).first();
      if (refAsset) continue;
      await env.PRODUCT_IMAGES.delete(key);
      deleted++;
    } catch {
      // Best-effort cleanup
    }
  }
  return deleted;
}

export async function handleCollectorPublishRoutes(
  request: Request,
  env: CollectorEnv,
  _ctx: ExecutionContext,
  pathname: string,
  deps: CollectorDeps,
): Promise<Response | null> {
  // 0a. Authenticated read-only health, D1 schema & R2 binding readiness check for Collector 10004
  if (pathname === "/admin/collector/health" && request.method === "GET") {
    let schemaReady = false;
    let r2Ready = false;
    let activeProducts = 0;
    try {
      const countRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM products WHERE status = 'active'").first<{ n: number }>();
      activeProducts = Number(countRow?.n || 0);
      await env.DB.prepare("SELECT id FROM product_media_assets LIMIT 1").first();
      await env.DB.prepare("SELECT specs_json, seo_description, collector_uid, publish_idempotency_key FROM products LIMIT 1").first();
      schemaReady = true;
    } catch {
      schemaReady = false;
    }
    try {
      await env.PRODUCT_IMAGES.head("__collector_health_probe__");
      r2Ready = true;
    } catch {
      r2Ready = false;
    }
    const ready = schemaReady && r2Ready;
    return deps.jsonResponse(request, {
      ok: ready,
      schemaReady,
      r2Ready,
      activeProducts,
      authScope: deps.authScope || "admin",
      imageBaseUrl: deps.imageBaseUrl,
      publishProtocol: "collector-v1.6.2",
    }, ready ? 200 : 503);
  }

  // 0b. Pre-publish online SKU, Slug & duplicate title preflight check (read-only, zero writes)
  if (pathname === "/admin/collector/preflight" && request.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return deps.jsonResponse(request, { error: "Invalid JSON payload" }, 400);
    }
    const idempotencyKey = String(body.idempotencyKey || "").trim().slice(0, 180);
    const collectorUid = String(body.collectorUid || idempotencyKey).trim().slice(0, 180);
    const title = String(body.title || "").trim().slice(0, 260);
    const category = String(body.categoryL1 || "").trim().toLowerCase();
    const subcategory = String(body.categoryL2 || "").trim().toLowerCase();
    if (!idempotencyKey || !title) {
      return deps.jsonResponse(request, { error: "idempotencyKey and title are required" }, 400);
    }
    const taxonomyValid = isValidCatalogClassification(category, subcategory);
    const seedHash = await sha256Hex(new TextEncoder().encode(idempotencyKey).buffer);
    const productCode = generateProductCode(seedHash);
    const slug = slugifyTitle(title, productCode);
    const conflicts = await checkOnlinePublishConflicts(env.DB, {
      idempotencyKey,
      collectorUid,
      title,
      productCode,
      slug,
    });
    return deps.jsonResponse(request, {
      ok: taxonomyValid && !conflicts.skuSlugConflict && conflicts.duplicateTitles.length === 0,
      taxonomyValid,
      proposedProductCode: productCode,
      proposedSlug: slug,
      idempotentHit: Boolean(conflicts.idempotentMatch),
      existingProduct: conflicts.idempotentMatch
        ? {
            productId: conflicts.idempotentMatch.id,
            productCode: conflicts.idempotentMatch.product_code,
            slug: conflicts.idempotentMatch.slug,
          }
        : null,
      skuSlugConflict: conflicts.skuSlugConflict
        ? {
            productId: conflicts.skuSlugConflict.id,
            productCode: conflicts.skuSlugConflict.product_code,
            slug: conflicts.skuSlugConflict.slug,
            title: conflicts.skuSlugConflict.title,
          }
        : null,
      duplicateTitles: conflicts.duplicateTitles,
    }, 200);
  }

  // 1. Batch SHA-256 existence check for content-addressed R2 deduplication
  if (pathname === "/admin/collector/media/check" && request.method === "POST") {
    let body: { blobs?: Array<{ sha256?: string; kind?: string; ext?: string }> };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return deps.jsonResponse(request, { error: "Invalid JSON payload" }, 400);
    }
    const blobs = Array.isArray(body?.blobs) ? body.blobs.slice(0, 200) : [];
    const existing: Record<string, { key: string; url: string }> = {};

    await Promise.all(
      blobs.map(async (b) => {
        const sha = String(b?.sha256 || "").toLowerCase();
        const kind = String(b?.kind || "").toLowerCase();
        const ext = String(b?.ext || "").toLowerCase();
        if (!SHA256_RE.test(sha) || !ALLOWED_KINDS.has(kind) || !ALLOWED_EXTS.has(ext)) return;
        const key = buildCollectorMediaR2Key(kind, sha, ext);
        const head = await env.PRODUCT_IMAGES.head(key);
        if (head) {
          existing[sha] = { key, url: buildCollectorPublicUrl(deps.imageBaseUrl, key) };
        }
      }),
    );

    return deps.jsonResponse(request, { ok: true, existing }, 200);
  }

  // 2. Content-addressed binary upload with SHA-256 verification and R2 deduplication
  if (pathname === "/admin/collector/media/upload" && request.method === "PUT") {
    const expectedSha = String(request.headers.get("x-media-sha256") || "").trim().toLowerCase();
    const kind = String(request.headers.get("x-media-kind") || "").trim().toLowerCase();
    const ext = String(request.headers.get("x-media-ext") || "").trim().toLowerCase();
    const contentType = String(request.headers.get("content-type") || "application/octet-stream").trim();

    if (!SHA256_RE.test(expectedSha)) {
      return deps.jsonResponse(request, { error: "Invalid or missing X-Media-Sha256 header" }, 400);
    }
    if (!ALLOWED_KINDS.has(kind) || !ALLOWED_EXTS.has(ext)) {
      return deps.jsonResponse(request, { error: "Unsupported media kind or extension" }, 400);
    }

    const maxBytes = kind === "vid" ? MAX_UPLOAD_BYTES_VIDEO : MAX_UPLOAD_BYTES_IMAGE;
    const rawBuf = await request.arrayBuffer();
    if (rawBuf.byteLength === 0 || rawBuf.byteLength > maxBytes) {
      return deps.jsonResponse(request, { error: `Payload size out of range (max ${maxBytes} bytes)` }, 413);
    }

    const actualSha = await sha256Hex(rawBuf);
    if (actualSha !== expectedSha) {
      return deps.jsonResponse(request, { error: "SHA-256 checksum mismatch", expected: expectedSha, actual: actualSha }, 422);
    }

    const key = buildCollectorMediaR2Key(kind, actualSha, ext);
    const url = buildCollectorPublicUrl(deps.imageBaseUrl, key);
    const existingHead = await env.PRODUCT_IMAGES.head(key);
    if (existingHead) {
      return deps.jsonResponse(request, {
        ok: true,
        key,
        url,
        sha256: actualSha,
        bytes: existingHead.size,
        deduplicated: true,
      }, 200);
    }

    await env.PRODUCT_IMAGES.put(key, rawBuf, {
      httpMetadata: {
        contentType,
        cacheControl: "public, max-age=31536000, immutable",
      },
      customMetadata: {
        sha256: actualSha,
        kind,
      },
    });

    return deps.jsonResponse(request, {
      ok: true,
      key,
      url,
      sha256: actualSha,
      bytes: rawBuf.byteLength,
      deduplicated: false,
    }, 201);
  }

  // 3. Atomic, idempotent product publish with R2 verification & orphan rollback on D1 failure
  if (pathname === "/admin/collector/publish" && request.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return deps.jsonResponse(request, { error: "Invalid JSON payload" }, 400);
    }

    const idempotencyKey = String(body.idempotencyKey || request.headers.get("idempotency-key") || "").trim().slice(0, 180);
    const collectorUid = String(body.collectorUid || idempotencyKey).trim().slice(0, 180);
    if (!idempotencyKey) {
      return deps.jsonResponse(request, { error: "Missing idempotencyKey" }, 400);
    }

    // Idempotency check BEFORE creating anything (indexed O(log N) lookups — zero table scan!)
    const existingByIdem = await env.DB.prepare(
      `SELECT id, product_code, slug, title FROM products WHERE publish_idempotency_key = ? LIMIT 1`,
    )
      .bind(idempotencyKey)
      .first<{ id: number; product_code: string; slug: string; title: string }>();

    const existingProduct = existingByIdem || (collectorUid
      ? await env.DB.prepare(
          `SELECT id, product_code, slug, title FROM products WHERE collector_uid = ? LIMIT 1`,
        )
          .bind(collectorUid)
          .first<{ id: number; product_code: string; slug: string; title: string }>()
      : null);

    if (existingProduct) {
      return deps.jsonResponse(request, {
        ok: true,
        idempotentHit: true,
        productId: existingProduct.id,
        productCode: existingProduct.product_code,
        slug: existingProduct.slug,
      }, 200);
    }

    const title = String(body.title || "").trim().slice(0, 260);
    const description = String(body.description || "").trim().slice(0, 12000);
    const seoDescription = String(body.seoDescription || "").trim().slice(0, 400);
    const brand = String(body.brand || "").trim().slice(0, 120);
    const category = String(body.categoryL1 || "").trim().toLowerCase();
    const subcategory = String(body.categoryL2 || "").trim().toLowerCase();
    const priceGbp = Math.round(Number(body.priceGbp));
    const priceEur = Math.round(Number(body.priceEur));
    const priceUsd = Math.round(Number(body.priceUsd));
    const sizes = normalizePurchaseSizes(Array.isArray(body.sizes) ? body.sizes.map(String) : []);
    const specs = sanitizeSpecs(body.specs);
    const mainImages = Array.isArray(body.mainImages) ? body.mainImages.slice(0, 9) : [];
    const mediaAssets = Array.isArray(body.mediaAssets) ? body.mediaAssets.slice(0, 120) : [];
    const uploadedKeys = Array.isArray(body.uploadedKeys) ? body.uploadedKeys.map(String) : [];

    if (!title || !description) {
      return deps.jsonResponse(request, { error: "Title and description are required" }, 400);
    }
    if (!isValidCatalogClassification(category, subcategory)) {
      return deps.jsonResponse(request, { error: `Invalid Taxonomy 2.0 pair: ${category}/${subcategory}` }, 400);
    }
    if (!Number.isFinite(priceGbp) || priceGbp <= 0 || !Number.isFinite(priceEur) || priceEur <= 0 || !Number.isFinite(priceUsd) || priceUsd <= 0) {
      return deps.jsonResponse(request, { error: "Positive integer GBP/EUR/USD prices are required" }, 400);
    }
    if (sizes.length === 0) {
      return deps.jsonResponse(request, { error: "At least one actual supplier size is required" }, 400);
    }
    if (mainImages.length === 0) {
      return deps.jsonResponse(request, { error: "At least one main image is required" }, 400);
    }

    const seedHash = await sha256Hex(new TextEncoder().encode(idempotencyKey).buffer);
    const productCode = generateProductCode(seedHash);
    const slug = slugifyTitle(title, productCode);
    const allowDuplicateTitle = body.allowDuplicateTitle === true;

    // Pre-publish online SKU, Slug & duplicate title collision guard (NEVER overwrite historical products!)
    const preflight = await checkOnlinePublishConflicts(env.DB, {
      idempotencyKey,
      collectorUid,
      title,
      productCode,
      slug,
    });
    if (preflight.idempotentMatch) {
      return deps.jsonResponse(request, {
        ok: true,
        idempotentHit: true,
        productId: preflight.idempotentMatch.id,
        productCode: preflight.idempotentMatch.product_code,
        slug: preflight.idempotentMatch.slug,
      }, 200);
    }
    if (preflight.skuSlugConflict) {
      return deps.jsonResponse(request, {
        error: `Online SKU or slug collision with existing product ${preflight.skuSlugConflict.product_code} (${preflight.skuSlugConflict.slug}); historical products are protected.`,
        code: "SKU_OR_SLUG_CONFLICT",
        conflict: preflight.skuSlugConflict,
      }, 409);
    }
    if (preflight.duplicateTitles.length > 0 && !allowDuplicateTitle) {
      return deps.jsonResponse(request, {
        error: `Online catalog already has an active product with identical title (${preflight.duplicateTitles[0].productCode}). Adjust title before publishing.`,
        code: "DUPLICATE_TITLE_CONFLICT",
        duplicateTitles: preflight.duplicateTitles,
      }, 409);
    }

    // Verify all referenced R2 keys actually exist before writing D1
    const keysToVerify = new Set<string>();
    for (const img of mainImages as Array<Record<string, unknown>>) {
      const k = String(img?.r2Key || "").trim();
      if (!k) return deps.jsonResponse(request, { error: "Main image missing r2Key" }, 400);
      keysToVerify.add(k);
    }
    for (const asset of mediaAssets as Array<Record<string, unknown>>) {
      const grp = String(asset?.category || asset?.mediaGroup || "").trim().toLowerCase();
      if (!ALLOWED_MEDIA_GROUPS.has(grp)) {
        return deps.jsonResponse(request, { error: `Unsupported media asset category: ${grp}` }, 400);
      }
      const k = String(asset?.r2Key || "").trim();
      if (!k) return deps.jsonResponse(request, { error: `Media asset (${grp}) missing r2Key` }, 400);
      keysToVerify.add(k);
      const thumbK = String(asset?.thumbR2Key || "").trim();
      if (thumbK) keysToVerify.add(thumbK);
      const posterK = String(asset?.posterR2Key || "").trim();
      if (posterK) keysToVerify.add(posterK);
    }

    const missingKeys: string[] = [];
    await Promise.all(
      [...keysToVerify].map(async (k) => {
        const h = await env.PRODUCT_IMAGES.head(k);
        if (!h) missingKeys.push(k);
      }),
    );
    if (missingKeys.length > 0) {
      return deps.jsonResponse(request, { error: "Referenced R2 media objects missing", missingKeys }, 422);
    }

    const nowIso = formatD1Timestamp();
    const specsJson = Object.keys(specs).length ? JSON.stringify(specs) : "";

    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        `INSERT INTO products (
           product_code, slug, title, subtitle, description,
           category, subcategory, brand,
           price_gbp, price_eur, price_usd, currency, status, sort_order,
           specs_json, seo_description, collector_uid, publish_idempotency_key,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'GBP', 'active', 0, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        productCode,
        slug,
        title,
        seoDescription || title,
        description,
        category,
        subcategory,
        brand,
        priceGbp,
        priceEur,
        priceUsd,
        specsJson,
        seoDescription,
        collectorUid,
        idempotencyKey,
        nowIso,
        nowIso,
      ),
    ];

    (mainImages as Array<Record<string, unknown>>).forEach((img, idx) => {
      const r2Key = String(img.r2Key || "");
      const url = String(img.url || buildCollectorPublicUrl(deps.imageBaseUrl, r2Key));
      statements.push(
        env.DB.prepare(
          `INSERT INTO product_images (product_code, image_key, image_url, position, alt, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind(productCode, r2Key, url, idx, `${title} image ${idx + 1}`, nowIso),
      );
    });

    sizes.forEach((sizeVal, idx) => {
      statements.push(
        env.DB.prepare(
          `INSERT INTO product_options (product_code, option_name, option_value, position)
           VALUES (?, 'size', ?, ?)`,
        ).bind(productCode, sizeVal, idx),
      );
    });

    (mediaAssets as Array<Record<string, unknown>>).forEach((asset, idx) => {
      const mediaGroup = String(asset.category || asset.mediaGroup || "").toLowerCase();
      const mediaType = String(asset.mediaType || "image").toLowerCase() === "video" ? "video" : "image";
      const r2Key = String(asset.r2Key || "");
      const url = String(asset.url || buildCollectorPublicUrl(deps.imageBaseUrl, r2Key));
      const thumbR2Key = String(asset.thumbR2Key || "");
      const thumbUrl = thumbR2Key ? String(asset.thumbUrl || buildCollectorPublicUrl(deps.imageBaseUrl, thumbR2Key)) : "";
      const posterR2Key = String(asset.posterR2Key || "");
      const posterUrl = posterR2Key ? String(asset.posterUrl || buildCollectorPublicUrl(deps.imageBaseUrl, posterR2Key)) : "";
      const metaJson = sanitizeMediaAssetMeta(asset.meta ?? asset.metaJson);
      statements.push(
        env.DB.prepare(
          `INSERT INTO product_media_assets (
             product_code, media_group, media_type, position,
             r2_key, url, thumb_r2_key, thumb_url, poster_r2_key, poster_url,
             sha256, width, height, duration_sec, bytes, meta_json, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          productCode,
          mediaGroup,
          mediaType,
          Number.isFinite(Number(asset.position)) ? Number(asset.position) : idx,
          r2Key,
          url,
          thumbR2Key,
          thumbUrl,
          posterR2Key,
          posterUrl,
          String(asset.sha256 || ""),
          asset.width != null ? Number(asset.width) : null,
          asset.height != null ? Number(asset.height) : null,
          asset.durationSec != null ? Number(asset.durationSec) : null,
          asset.bytes != null ? Number(asset.bytes) : null,
          metaJson,
          nowIso,
        ),
      );
    });

    try {
      await env.DB.batch(statements);
    } catch (err) {
      // Atomic failure: clean up newly uploaded orphan R2 keys that are not referenced by any other product!
      const cleaned = await cleanupOrphanR2Keys(env, uploadedKeys);
      return deps.jsonResponse(request, {
        error: `Product publish transaction failed: ${err instanceof Error ? err.message : String(err)}`,
        rolledBackOrphanR2Keys: cleaned,
      }, 500);
    }

    const created = await env.DB.prepare("SELECT id, product_code, slug FROM products WHERE product_code = ? LIMIT 1")
      .bind(productCode)
      .first<{ id: number; product_code: string; slug: string }>();

    // Single coalesced sitemap dirty mark per published product (NEVER per image!)
    deps.onProductPublished();

    return deps.jsonResponse(request, {
      ok: true,
      idempotentHit: false,
      productId: created?.id ?? null,
      productCode,
      slug,
      mainImageCount: mainImages.length,
      mediaAssetCount: mediaAssets.length,
      sizeCount: sizes.length,
    }, 201);
  }

  // 4. Authenticated in-place update for an existing collector-owned product (NEVER mutates historical products, slug, ID, SKU, prices, sizes, category, or created_at!)
  const patchMatch = pathname.match(/^\/admin\/collector\/products\/([^/]+)$/);
  if (patchMatch && request.method === "PATCH") {
    const productCode = decodeURIComponent(patchMatch[1]).trim();
    if (!productCode) {
      return deps.jsonResponse(request, { error: "Missing productCode" }, 400);
    }

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return deps.jsonResponse(request, { error: "Invalid JSON payload" }, 400);
    }

    const existing = await env.DB.prepare(
      `SELECT id, product_code, slug, title, description, seo_description, specs_json, collector_uid, status, created_at
       FROM products
       WHERE product_code = ?
       LIMIT 1`,
    )
      .bind(productCode)
      .first<{
        id: number;
        product_code: string;
        slug: string;
        title: string;
        description: string;
        seo_description: string;
        specs_json: string;
        collector_uid: string | null;
        status: string;
        created_at: string;
      }>();

    if (!existing) {
      return deps.jsonResponse(request, { error: "Product not found" }, 404);
    }
    if (!existing.collector_uid || !String(existing.collector_uid).trim()) {
      return deps.jsonResponse(request, {
        error: "Historical non-collector products cannot be modified through the collector update endpoint.",
        code: "HISTORICAL_PRODUCT_PROTECTED",
      }, 403);
    }

    const expectedUid = String(body.collectorUid || "").trim();
    if (expectedUid && expectedUid !== existing.collector_uid) {
      return deps.jsonResponse(request, {
        error: "collectorUid does not match existing product record.",
        code: "COLLECTOR_UID_MISMATCH",
      }, 409);
    }

    const nextTitle = body.title !== undefined ? String(body.title || "").trim().slice(0, 260) : existing.title;
    const nextDescription = body.description !== undefined ? String(body.description || "").trim().slice(0, 12000) : existing.description;
    const nextSeoDescription = body.seoDescription !== undefined
      ? String(body.seoDescription || "").trim().slice(0, 400)
      : existing.seo_description;
    if (!nextTitle || !nextDescription) {
      return deps.jsonResponse(request, { error: "Title and description cannot be empty" }, 400);
    }

    // Check title uniqueness against OTHER active products (never bypass global duplicate guard)
    const normalizedTarget = normalizeProductTitle(nextTitle);
    const lowerTrimTitle = nextTitle.trim().toLowerCase();
    const { results: dupRows = [] } = await env.DB.prepare(
      `SELECT id, product_code, slug, title
       FROM products
       WHERE status = 'active' AND product_code <> ? AND lower(trim(title)) = ?
       LIMIT 5`,
    )
      .bind(productCode, lowerTrimTitle)
      .all<{ id: number; product_code: string; slug: string; title: string }>();
    const dupHit = dupRows.find((row) => normalizeProductTitle(row.title) === normalizedTarget);
    if (dupHit) {
      return deps.jsonResponse(request, {
        error: `Online catalog already has another active product with identical title (${dupHit.product_code}).`,
        code: "DUPLICATE_TITLE_CONFLICT",
        conflict: dupHit,
      }, 409);
    }

    const nextSpecsJson = body.specs !== undefined
      ? (() => {
          const clean = sanitizeSpecs(body.specs);
          return Object.keys(clean).length ? JSON.stringify(clean) : "";
        })()
      : existing.specs_json;

    const hasMediaAssetsUpdate = Array.isArray(body.mediaAssets);
    const mediaAssets = hasMediaAssetsUpdate ? (body.mediaAssets as Array<Record<string, unknown>>).slice(0, 120) : [];

    // Verify all referenced R2 keys exist BEFORE mutating D1 (and NEVER delete old R2 keys during update!)
    if (hasMediaAssetsUpdate) {
      const keysToVerify = new Set<string>();
      for (const asset of mediaAssets) {
        const grp = String(asset?.category || asset?.mediaGroup || "").trim().toLowerCase();
        if (!ALLOWED_MEDIA_GROUPS.has(grp)) {
          return deps.jsonResponse(request, { error: `Unsupported media asset category: ${grp}` }, 400);
        }
        const k = String(asset?.r2Key || "").trim();
        if (!k) return deps.jsonResponse(request, { error: `Media asset (${grp}) missing r2Key` }, 400);
        keysToVerify.add(k);
        const thumbK = String(asset?.thumbR2Key || "").trim();
        if (thumbK) keysToVerify.add(thumbK);
        const posterK = String(asset?.posterR2Key || "").trim();
        if (posterK) keysToVerify.add(posterK);
      }
      const missingKeys: string[] = [];
      await Promise.all(
        [...keysToVerify].map(async (k) => {
          const h = await env.PRODUCT_IMAGES.head(k);
          if (!h) missingKeys.push(k);
        }),
      );
      if (missingKeys.length > 0) {
        return deps.jsonResponse(request, { error: "Referenced R2 media objects missing", missingKeys }, 422);
      }
    }

    const nowIso = formatD1Timestamp();
    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        `UPDATE products
         SET title = ?,
             subtitle = ?,
             description = ?,
             seo_description = ?,
             specs_json = ?,
             updated_at = ?
         WHERE product_code = ?`,
      ).bind(
        nextTitle,
        nextSeoDescription || nextTitle,
        nextDescription,
        nextSeoDescription,
        nextSpecsJson,
        nowIso,
        productCode,
      ),
    ];

    if (hasMediaAssetsUpdate) {
      statements.push(
        env.DB.prepare(`DELETE FROM product_media_assets WHERE product_code = ?`).bind(productCode),
      );
      mediaAssets.forEach((asset, idx) => {
        const mediaGroup = String(asset.category || asset.mediaGroup || "").toLowerCase();
        const mediaType = String(asset.mediaType || "image").toLowerCase() === "video" ? "video" : "image";
        const r2Key = String(asset.r2Key || "");
        const url = String(asset.url || buildCollectorPublicUrl(deps.imageBaseUrl, r2Key));
        const thumbR2Key = String(asset.thumbR2Key || "");
        const thumbUrl = thumbR2Key ? String(asset.thumbUrl || buildCollectorPublicUrl(deps.imageBaseUrl, thumbR2Key)) : "";
        const posterR2Key = String(asset.posterR2Key || "");
        const posterUrl = posterR2Key ? String(asset.posterUrl || buildCollectorPublicUrl(deps.imageBaseUrl, posterR2Key)) : "";
        const metaJson = sanitizeMediaAssetMeta(asset.meta ?? asset.metaJson);
        statements.push(
          env.DB.prepare(
            `INSERT INTO product_media_assets (
               product_code, media_group, media_type, position,
               r2_key, url, thumb_r2_key, thumb_url, poster_r2_key, poster_url,
               sha256, width, height, duration_sec, bytes, meta_json, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).bind(
            productCode,
            mediaGroup,
            mediaType,
            Number.isFinite(Number(asset.position)) ? Number(asset.position) : idx,
            r2Key,
            url,
            thumbR2Key,
            thumbUrl,
            posterR2Key,
            posterUrl,
            String(asset.sha256 || ""),
            asset.width != null ? Number(asset.width) : null,
            asset.height != null ? Number(asset.height) : null,
            asset.durationSec != null ? Number(asset.durationSec) : null,
            asset.bytes != null ? Number(asset.bytes) : null,
            metaJson,
            nowIso,
          ),
        );
      });
    }

    await env.DB.batch(statements);
    deps.onProductPublished();

    return deps.jsonResponse(request, {
      ok: true,
      updatedInPlace: true,
      productId: existing.id,
      productCode: existing.product_code,
      slug: existing.slug,
      title: nextTitle,
      mediaAssetCount: hasMediaAssetsUpdate ? mediaAssets.length : null,
      updatedAt: nowIso,
    }, 200);
  }

  return null;
}
