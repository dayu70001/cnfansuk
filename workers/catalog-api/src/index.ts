import { catalogCategories, catalogSubcategories, catalogTaxonomyStatus, catalogTaxonomyVersion, canUpdateCatalogClassification, isCatalogTaxonomyFrozen, isKnownCatalogClassification, isValidCatalogClassification } from "../../../lib/catalogTaxonomy";
import { resolveAvailableSizeMatch } from "../../../lib/productSizes";
import { buildDuplicateTitleGroups, countExactTitleGroups, normalizeProductTitle } from "../../../lib/productDuplicates";
import { getOrderPaymentStage, type RawOrderStatus } from "../../../lib/orderStatus";
import {
  createSitemapCatalogSnapshot,
  validateSitemapCatalogSnapshot,
  type SitemapCatalogProduct,
  type SitemapCatalogSnapshot,
} from "../../../lib/sitemapSnapshot";
import { buildSitemapEntries, SitemapProtocolError, validateSitemapXml } from "../../../lib/sitemap";
import {
  handleCollectorPublishRoutes,
  MEDIA_ROUTE_SLUG_TO_GROUP,
  mediaAssetsForProductByGroup,
  mediaPresenceForProduct,
} from "./collectorPublish";
import { cleanupExpiredMediaUploads, handleMediaRequest } from "./mediaLibrary";
import { handleCustomerCrm, handleMediaRelations } from "./customerCrm";
import {
  handleAdminOrderDeleteV2,
  handleAdminOrderImageBlobV2,
  handleAdminOrderItemGalleryV2,
  handleAdminOrderMediaListV2,
  handleAdminOrderMediaUnlinkV2,
  handleAdminOrderPatchV2,
  handleAdminOrdersListV2,
  readAdminOrderDetailV2,
  type AdminOrdersV2Helpers,
} from "./adminOrdersV2";
import {
  getDeliveryOption,
  getDeliveryOptionPrice,
  getCheckoutCurrency,
  getLastMileCarrier,
  getShippingMethod,
  getShippingPrice,
  isDeliveryOptionAvailable,
  isShippingMethodId,
  isShippingPlanId,
  isSupportedDeliveryCountry,
  type CourierProviderId,
  type DeliveryOptionId,
  type ShippingMethodId,
} from "../../../lib/shipping";
import {
  DEEPSEEK_API_URL,
  KIMI_API_URL,
  buildDeepSeekRequest,
  buildKimiRequest,
  classifyByTitleRules,
  classificationStatus,
  deepSeekNeedsVision,
  isUnsupportedTitle,
  UNSUPPORTED_TAXONOMY_REASON,
  parseDeepSeekClassification,
  parseKimiClassification,
  safeKimiError,
  type ClassificationSource,
  type ClassificationStatus,
} from "./classification";

type WorkerEnv = Env & {
  ADMIN_TOKEN: string;
  COLLECTOR_PUBLISH_TOKEN?: string;
  MEDIA_PRIVATE: R2Bucket;
  MEDIA_PUBLIC_BASE_URL?: string;
  MEDIA_LOCAL_ORIGIN?: string;
  LEGACY_CHECKOUT_COMPAT_UNTIL?: string;
  SHIPPING_V1_COMPAT_UNTIL?: string;
  KIMI_API_KEY?: string;
  KIMI_MODEL?: string;
  DEEPSEEK_API_KEY?: string;
  DEEPSEEK_MODEL?: string;
  DEEPSEEK_API_BASE?: string;
};
type D1Value = string | number | boolean | null;
type D1QueryResult<T = unknown> = {
  results?: T[];
  meta?: {
    duration?: number;
    rows_read?: number;
    rows_written?: number;
    changes?: number;
  };
};
type D1QueryLogContext = {
  endpoint: string;
  label: string;
  limit?: number;
  offset?: number;
};
type CloudflareCacheStorage = CacheStorage & { default: Cache };

type CatalogStatRow = {
  category: string;
  subcategory: string | null;
  brand: string | null;
  count: number;
};

type CatalogStatFilters = {
  category: string;
  subcategory: string;
  brand: string;
};

type CatalogSizeLabelRow = {
  option_value: string;
  listings: number;
};

type CatalogCategorySizeRow = {
  category: string;
  option_value: string;
  listings: number;
};

type ProductRow = {
  id: number;
  product_code: string;
  slug: string;
  title: string;
  subtitle: string | null;
  description: string | null;
  category: string;
  subcategory: string | null;
  brand: string | null;
  price_gbp: number;
  price_eur: number | null;
  price_usd: number | null;
  compare_at_price_gbp: number | null;
  currency: string;
  status: string;
  sort_order: number;
  source_url: string | null;
  specs_json?: string | null;
  seo_description?: string | null;
  collector_uid?: string | null;
  publish_idempotency_key?: string | null;
  created_at: string;
  updated_at: string;
};

type ProductImageRow = {
  id: number;
  product_code: string;
  image_key: string;
  image_url: string | null;
  position: number;
  alt: string | null;
  created_at: string;
};

type ProductOptionRow = {
  id: number;
  product_code: string;
  option_name: string;
  option_value: string;
  position: number;
};

type ClassificationSuggestionRow = {
  id: number;
  product_id: number;
  product_code: string;
  old_category: string | null;
  old_subcategory: string | null;
  suggested_category: string | null;
  suggested_subcategory: string | null;
  confidence: number | null;
  reason: string | null;
  status: ClassificationStatus;
  image_available: number;
  model: string | null;
  classification_source: ClassificationSource;
  error_message: string | null;
  created_at: string;
  updated_at: string;
};

type ClassificationProductRow = ProductRow & Pick<ClassificationSuggestionRow,
  "old_category" | "old_subcategory" | "suggested_category" | "suggested_subcategory" | "confidence" | "reason" | "image_available" | "model" | "error_message" | "updated_at"> & {
  image_url: string | null;
  suggestion_status: ClassificationStatus | null;
  classification_source: ClassificationSource;
};

type OrderRow = {
  id: string;
  order_number: string;
  checkout_session_id: string | null;
  created_at: string;
  updated_at: string;
  customer_name: string;
  email: string;
  phone: string;
  preferred_contact: string | null;
  whatsapp: string | null;
  telegram: string | null;
  country_code: string;
  country_name: string;
  address_line1: string;
  address_line2: string | null;
  city: string;
  county: string | null;
  postcode: string;
  shipping_method_id: string;
  shipping_method_label: string;
  shipping_estimate: string;
  shipping_fee: number;
  subtotal: number;
  total: number;
  currency: "GBP" | "EUR" | "USD";
  payment_method: string;
  payment_fee: number;
  payment_fee_rate: number;
  final_total: number;
  status: RawOrderStatus;
  payment_page_viewed_at: string | null;
  transfer_submitted_at: string | null;
  whatsapp_clicked_at: string | null;
  payment_confirmed_at: string | null;
};

type OrderItemRow = {
  id: number;
  order_id: string;
  product_code: string;
  title: string;
  slug: string;
  product_url: string;
  image_url: string | null;
  size: string;
  color: string | null;
  quantity: number;
  unit_price: number;
  line_total: number;
  currency: "GBP" | "EUR" | "USD";
};

type OrderStatus = RawOrderStatus;
type CurrencyCode = "GBP" | "EUR" | "USD";

const SERVICE_NAME = "cnfansuk-catalog-api";
const IMAGE_BASE_URL = "https://img.cnfans.co.uk";
const STOREFRONT_BASE_URL = "https://cnfansuk.vercel.app";
const ALLOWED_ORIGINS = new Set([
  "https://cnfansuk.vercel.app",
  "https://cnfans.co.uk",
  "https://www.cnfans.co.uk",
  "http://localhost:4000",
]);
const PAYMENT_METHODS = {
  "bank-transfer": { label: "GBP Bank Transfer", feeRate: 0 },
} as const;
const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;
const NEW_IN_COLLECTION = "new-in";
const NEW_IN_LIMIT = 100;
const FILTER_CACHE_SECONDS = 1800;
const PRODUCT_CACHE_SECONDS = 1800;
const SITEMAP_CACHE_SECONDS = 3600;
const SITEMAP_SNAPSHOT_CACHE_SECONDS = 300;
const SITEMAP_SNAPSHOT_MAX_AGE_SECONDS = 86400;
const SITEMAP_PROACTIVE_REFRESH_SECONDS = 20 * 3600;
const SITEMAP_SNAPSHOT_MAX_BYTES = 25 * 1024 * 1024;
const SITEMAP_SNAPSHOT_R2_KEY = "__cnfans/system/sitemap/catalog-snapshot-v1.json";
const SITEMAP_REFRESH_STATE_KEY = "default";
const SITEMAP_REBUILD_LEASE_SECONDS = 45;
const SITEMAP_QUIET_WINDOW_SECONDS = 30;
const SITEMAP_MAX_DIRTY_WAIT_SECONDS = 120;
const CATALOG_CACHE_SECONDS = 300;
const CATALOG_STATS_CACHE_SECONDS = 86400;
const CATALOG_SIZE_STATS_CACHE_SECONDS = 86400;
// Version the cache namespace so the first deployment of this invalidation
// fix cannot reuse entries created by the previous implementation. The
// catalog data version below then changes whenever a product write updates
// the latest indexed updated_at/id pair, regardless of active status.
// Bump the namespace after the 2026-09-15 hard-delete so old edge keys cannot
// re-serve catalog, filter, product, or sitemap responses containing removed
// rows. Future data writes should continue to use the normal version check.
const CATALOG_CACHE_NAMESPACE = "v3-hard-delete-20260915";

function calculateShippingFee(
  methodId: ShippingMethodId,
  eligibilitySubtotal: number,
  currency: CurrencyCode = "GBP",
  countryCode = "",
) {
  return getShippingPrice(methodId, eligibilitySubtotal, currency, countryCode);
}

function corsHeaders(request: Request): HeadersInit {
  const origin = request.headers.get("Origin");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function jsonResponse(request: Request, body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return Response.json(body, { status, headers: { ...corsHeaders(request), ...headers } });
}

function cleanText(value: unknown, maxLength = 500): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function normaliseLimit(value: string | null, fallback = DEFAULT_LIST_LIMIT, maximum = MAX_LIST_LIMIT): number {
  const limit = Number.parseInt(value ?? String(fallback), 10);
  if (Number.isNaN(limit)) return fallback;
  return Math.min(Math.max(limit, 1), maximum);
}

function normaliseOffset(value: string | null): number {
  const offset = Number.parseInt(value ?? "0", 10);
  return Number.isNaN(offset) ? 0 : Math.max(offset, 0);
}

function normalisePage(value: string | null): number {
  const page = Number.parseInt(value ?? "1", 10);
  return Number.isNaN(page) ? 1 : Math.max(page, 1);
}

function splitFilterValues(value: string): string[] {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

function priceFilter(value: string): { sql: string; values: D1Value[] } | null {
  const clauses: Array<{ sql: string; values: D1Value[] }> = [];
  for (const item of splitFilterValues(value)) {
    if (item === "under-50") clauses.push({ sql: "price_gbp < ?", values: [50] });
    if (item === "50-100") clauses.push({ sql: "price_gbp >= ? AND price_gbp < ?", values: [50, 100] });
    if (item === "100-150") clauses.push({ sql: "price_gbp >= ? AND price_gbp < ?", values: [100, 150] });
    if (item === "150-plus") clauses.push({ sql: "price_gbp >= ?", values: [150] });
  }
  if (!clauses.length) return null;
  return {
    sql: clauses.length === 1 ? clauses[0].sql : `(${clauses.map((clause) => clause.sql).join(" OR ")})`,
    values: clauses.flatMap((clause) => clause.values),
  };
}

function orderByClause(sort: string): string {
  if (sort === "price-low-high") return "price_gbp ASC, created_at DESC, id DESC";
  if (sort === "price-high-low") return "price_gbp DESC, created_at DESC, id DESC";
  if (sort === "popular") return "sort_order ASC, created_at DESC, id DESC";
  return "created_at DESC, id DESC";
}

function newInOrderByClause(sort: string): string {
  if (sort === "price-low-high") return "price_gbp ASC, created_at DESC";
  if (sort === "price-high-low") return "price_gbp DESC, created_at DESC";
  if (sort === "popular") return "sort_order ASC, created_at DESC";
  return "created_at DESC";
}

function logD1Query(context: D1QueryLogContext, result: D1QueryResult | null, durationMs: number) {
  const meta = result?.meta || {};
  console.log(JSON.stringify({
    event: "d1_query",
    endpoint: context.endpoint,
    label: context.label,
    limit: context.limit ?? null,
    offset: context.offset ?? null,
    duration_ms: Math.round(durationMs),
    rows_read: Number(meta.rows_read || 0),
    rows_written: Number(meta.rows_written || 0),
  }));
}

async function d1All<T>(
  env: WorkerEnv,
  context: D1QueryLogContext,
  sql: string,
  values: D1Value[] = [],
): Promise<D1QueryResult<T>> {
  const started = Date.now();
  const result = await env.DB.prepare(sql).bind(...values).all<T>();
  logD1Query(context, result, Date.now() - started);
  return result;
}

async function d1First<T>(
  env: WorkerEnv,
  context: D1QueryLogContext,
  sql: string,
  values: D1Value[] = [],
): Promise<T | null> {
  const result = await d1All<T>(env, context, sql, values);
  return result.results?.[0] || null;
}

async function d1Run(
  env: WorkerEnv,
  context: D1QueryLogContext,
  sql: string,
  values: D1Value[] = [],
) {
  const started = Date.now();
  const result = await env.DB.prepare(sql).bind(...values).run();
  logD1Query(context, result as D1QueryResult, Date.now() - started);
  return result;
}

function addResponseHeaders(response: Response, headers: Record<string, string>) {
  const nextHeaders = new Headers(response.headers);
  for (const [key, value] of Object.entries(headers)) nextHeaders.set(key, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: nextHeaders,
  });
}

function normaliseProductLookup(value: string, field: "slug" | "product_code") {
  const text = cleanText(decodeURIComponent(value), 180);
  return field === "product_code" ? text.toUpperCase() : text.toLowerCase();
}

function publicImageUrl(image: ProductImageRow): string {
  return image.image_url || `${IMAGE_BASE_URL}/${image.image_key.replace(/^\/+/, "")}`;
}

function mapImage(image: ProductImageRow) {
  const url = publicImageUrl(image);
  return { ...image, image_url: url, imageUrl: url, imageKey: image.image_key };
}

function mapProduct(product: ProductRow) {
  const priceGbp = Number(product.price_gbp || 0);
  return {
    ...product,
    productCode: product.product_code,
    productTitle: product.title,
    shortDescription: product.subtitle,
    brand: product.brand || "",
    priceGbp,
    priceEur: product.price_eur ?? priceGbp * 9 / 8,
    priceUsd: product.price_usd ?? priceGbp * 9 / 7,
  };
}

function normalizeCatalogStats(rows: CatalogStatRow[]): CatalogStatRow[] {
  return rows.map((row) => ({
    category: String(row.category || ""),
    subcategory: row.subcategory ? String(row.subcategory) : null,
    brand: row.brand ? String(row.brand) : null,
    count: Math.max(0, Number(row.count) || 0),
  }));
}

function catalogTotalFromStats(rows: CatalogStatRow[], filters: CatalogStatFilters): number {
  const categories = splitFilterValues(filters.category);
  const subcategories = splitFilterValues(filters.subcategory);
  const brands = splitFilterValues(filters.brand).map((value) => value.toLocaleLowerCase("en"));
  return rows.reduce((total, row) => {
    if (categories.length && !categories.includes(row.category)) return total;
    if (subcategories.length && !subcategories.includes(row.subcategory || "")) return total;
    if (brands.length && !brands.includes((row.brand || "").toLocaleLowerCase("en"))) return total;
    return total + row.count;
  }, 0);
}

function catalogFiltersFromStats(rows: CatalogStatRow[]) {
  const categories = new Map<string, number>();
  const subcategories = new Map<string, { category: string; subcategory: string; count: number }>();
  const brands = new Map<string, { brand: string; count: number }>();

  for (const row of rows) {
    if (row.category) categories.set(row.category, (categories.get(row.category) || 0) + row.count);
    if (row.subcategory && row.count > 0 && isKnownCatalogClassification(row.category, row.subcategory)) {
      const key = `${row.category}\u0000${row.subcategory}`;
      const current = subcategories.get(key);
      subcategories.set(key, {
        category: row.category,
        subcategory: row.subcategory,
        count: (current?.count || 0) + row.count,
      });
    }
    if (row.brand?.trim()) {
      const key = row.brand.toLocaleLowerCase("en");
      const current = brands.get(key);
      brands.set(key, { brand: current?.brand || row.brand, count: (current?.count || 0) + row.count });
    }
  }

  const categoryCounts = Array.from(categories, ([category, count]) => ({ category, count }))
    .sort((a, b) => a.category.localeCompare(b.category));
  const subcategoryCounts = Array.from(subcategories.values())
    .sort((a, b) => a.category.localeCompare(b.category) || a.subcategory.localeCompare(b.subcategory));
  // Brand filter options are intentionally limited to brands with at least
  // six currently active products. The underlying stats are already scoped to
  // active rows in getCatalogStats(), so this remains dynamic as products are
  // published or unpublished without maintaining a brand allowlist.
  const brandCounts = Array.from(brands.values())
    .filter((row) => row.count >= 6)
    .sort((a, b) => a.brand.localeCompare(b.brand, "en", { sensitivity: "base" }));
  return {
    categories: categoryCounts.map((row) => row.category),
    subcategories: subcategoryCounts.map((row) => row.subcategory),
    brands: brandCounts.map((row) => row.brand),
    counts: { categories: categoryCounts, subcategories: subcategoryCounts, brands: brandCounts },
  };
}

async function catalogDataVersion(env: WorkerEnv, endpoint: string): Promise<string> {
  // Keep this invalidation check cheap: both status branches use the
  // (status, updated_at, id) covering index and return one row each.
  // In full D1 environments, combine both branches into ONE UNION ALL query
  // (2 index reads, 1 round-trip instead of 2).
  if (typeof env.DB.batch === "function") {
    let results: Array<{ id: number; updated_at: string }> = [];
    try {
      const pinned = await d1All<{ id: number; updated_at: string }>(
        env,
        { endpoint, label: "catalog_cache_version", limit: 2, offset: 0 },
        `SELECT id, updated_at FROM (
           SELECT id, updated_at FROM products INDEXED BY idx_products_status_updated_id WHERE status = ? ORDER BY updated_at DESC, id DESC LIMIT 1
         )
         UNION ALL
         SELECT id, updated_at FROM (
           SELECT id, updated_at FROM products INDEXED BY idx_products_status_updated_id WHERE status = ? ORDER BY updated_at DESC, id DESC LIMIT 1
         )`,
        ["active", "inactive"],
      );
      results = pinned.results || [];
    } catch {
      const fallback = await d1All<{ id: number; updated_at: string }>(
        env,
        { endpoint, label: "catalog_cache_version", limit: 2, offset: 0 },
        `SELECT id, updated_at FROM (
           SELECT id, updated_at FROM products WHERE status = ? ORDER BY updated_at DESC, id DESC LIMIT 1
         )
         UNION ALL
         SELECT id, updated_at FROM (
           SELECT id, updated_at FROM products WHERE status = ? ORDER BY updated_at DESC, id DESC LIMIT 1
         )`,
        ["active", "inactive"],
      );
      results = fallback.results || [];
    }
    const versionRow = results
      .filter((row): row is { id: number; updated_at: string } => Boolean(row && row.id != null))
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)) || b.id - a.id)[0];
    return `${CATALOG_CACHE_NAMESPACE}:${versionRow ? `${versionRow.updated_at}:${versionRow.id}` : "empty"}`;
  }

  const [activeRow, inactiveRow] = await Promise.all([
    d1First<{ id: number; updated_at: string }>(
      env,
      { endpoint, label: "catalog_cache_version_active", limit: 1, offset: 0 },
      `SELECT id, updated_at
       FROM products
       WHERE status = ?
       ORDER BY updated_at DESC, id DESC
       LIMIT 1`,
      ["active"],
    ),
    d1First<{ id: number; updated_at: string }>(
      env,
      { endpoint, label: "catalog_cache_version_inactive", limit: 1, offset: 0 },
      `SELECT id, updated_at
       FROM products
       WHERE status = ?
       ORDER BY updated_at DESC, id DESC
       LIMIT 1`,
      ["inactive"],
    ),
  ]);
  const versionRow = [activeRow, inactiveRow]
    .filter((row): row is { id: number; updated_at: string } => Boolean(row))
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)) || b.id - a.id)[0];
  return `${CATALOG_CACHE_NAMESPACE}:${versionRow ? `${versionRow.updated_at}:${versionRow.id}` : "empty"}`;
}

async function getCatalogStats(env: WorkerEnv, ctx: ExecutionContext, precomputedVersion?: string): Promise<CatalogStatRow[]> {
  const cache = (caches as CloudflareCacheStorage).default;
  const version = precomputedVersion || await catalogDataVersion(env, "/catalog-stats");
  const key = new Request(`https://catalog-stats-${CATALOG_CACHE_NAMESPACE}.internal/?version=${encodeURIComponent(version)}`);
  const cached = await cache.match(key);
  if (cached) return normalizeCatalogStats(await cached.json<CatalogStatRow[]>());

  const { results = [] } = await d1All<CatalogStatRow>(
    env,
    { endpoint: "/catalog-stats", label: "catalog_stats" },
    `SELECT category, subcategory, brand, COUNT(*) AS count
     FROM products
     WHERE status = ?
     GROUP BY category, subcategory, brand`,
    ["active"],
  );
  const stats = normalizeCatalogStats(results);
  const response = Response.json(stats, {
    headers: { "Cache-Control": `max-age=${CATALOG_STATS_CACHE_SECONDS}` },
  });
  ctx.waitUntil(cache.put(key, response));
  return stats;
}

async function getCatalogSizeStats(env: WorkerEnv, ctx: ExecutionContext) {
  const cache = (caches as CloudflareCacheStorage).default;
  const version = await catalogDataVersion(env, "/catalog-size-stats");
  const key = new Request(`https://catalog-size-stats-${CATALOG_CACHE_NAMESPACE}.internal/?version=${encodeURIComponent(version)}`);
  const cached = await cache.match(key);
  if (cached) return cached.json();

  const [totalRow, optionsRow, labels, byCategory] = await Promise.all([
    d1First<{ total: number }>(
      env,
      { endpoint: "/catalog-size-stats", label: "catalog_size_total", limit: 1, offset: 0 },
      "SELECT COUNT(*) AS total FROM products WHERE status = ?",
      ["active"],
    ),
    d1First<{ listings: number }>(
      env,
      { endpoint: "/catalog-size-stats", label: "catalog_size_listings", limit: 1, offset: 0 },
      `SELECT COUNT(DISTINCT p.product_code) AS listings
       FROM products p
       INNER JOIN product_options o ON o.product_code = p.product_code
       WHERE p.status = ? AND lower(o.option_name) = 'size'`,
      ["active"],
    ),
    d1All<CatalogSizeLabelRow>(
      env,
      { endpoint: "/catalog-size-stats", label: "catalog_size_labels" },
      `SELECT o.option_value, COUNT(DISTINCT o.product_code) AS listings
       FROM products p
       INNER JOIN product_options o ON o.product_code = p.product_code
       WHERE p.status = ? AND lower(o.option_name) = 'size'
       GROUP BY o.option_value
       ORDER BY listings DESC, o.option_value ASC`,
      ["active"],
    ),
    d1All<CatalogCategorySizeRow>(
      env,
      { endpoint: "/catalog-size-stats", label: "catalog_category_size_labels" },
      `SELECT p.category, o.option_value, COUNT(DISTINCT o.product_code) AS listings
       FROM products p
       INNER JOIN product_options o ON o.product_code = p.product_code
       WHERE p.status = ? AND lower(o.option_name) = 'size'
       GROUP BY p.category, o.option_value
       ORDER BY p.category ASC, listings DESC, o.option_value ASC`,
      ["active"],
    ),
  ]);

  const byCategoryMap = new Map<string, Array<{ size: string; count: number }>>();
  for (const row of byCategory.results || []) {
    const category = String(row.category || "");
    if (!category) continue;
    const current = byCategoryMap.get(category) || [];
    current.push({ size: String(row.option_value || ""), count: Math.max(0, Number(row.listings) || 0) });
    byCategoryMap.set(category, current);
  }
  const payload = {
    totalListings: Math.max(0, Number(totalRow?.total) || 0),
    listingsWithSizeOptions: Math.max(0, Number(optionsRow?.listings) || 0),
    sizeLabels: (labels.results || []).map((row) => ({
      size: String(row.option_value || ""),
      count: Math.max(0, Number(row.listings) || 0),
    })).filter((row) => row.size),
    categories: Array.from(byCategoryMap, ([category, sizes]) => ({ category, sizes })),
  };
  const response = Response.json(payload, {
    headers: { "Cache-Control": `max-age=${CATALOG_SIZE_STATS_CACHE_SECONDS}` },
  });
  ctx.waitUntil(cache.put(key, response.clone()));
  return payload;
}

async function cachedCatalogSizeStats(request: Request, env: WorkerEnv, ctx: ExecutionContext) {
  const stats = await getCatalogSizeStats(env, ctx);
  return jsonResponse(request, stats, 200, {
    "Cache-Control": `public, max-age=${CATALOG_SIZE_STATS_CACHE_SECONDS}, s-maxage=${CATALOG_SIZE_STATS_CACHE_SECONDS}`,
  });
}

async function imagesForProducts(env: WorkerEnv, endpoint: string, productCodes: string[]) {
  if (productCodes.length === 0) return new Map<string, ReturnType<typeof mapImage>[]>();
  const placeholders = productCodes.map(() => "?").join(", ");
  const { results = [] } = await d1All<ProductImageRow>(
    env,
    { endpoint, label: "product_images_by_codes", limit: productCodes.length },
    `SELECT * FROM product_images WHERE product_code IN (${placeholders}) ORDER BY product_code, position, id`,
    productCodes,
  );
  const grouped = new Map<string, ReturnType<typeof mapImage>[]>();
  for (const image of results) {
    const current = grouped.get(image.product_code) ?? [];
    current.push(mapImage(image));
    grouped.set(image.product_code, current);
  }
  return grouped;
}

async function optionsForProduct(env: WorkerEnv, endpoint: string, productCode: string) {
  const { results = [] } = await d1All<ProductOptionRow>(
    env,
    { endpoint, label: "product_options_by_code" },
    "SELECT * FROM product_options WHERE product_code = ? ORDER BY position, id",
    [productCode],
  );
  if (results.length > 0) return results;
  return ["M", "L", "XL", "XXL"].map((size, index) => ({
    id: index + 1, product_code: productCode, option_name: "Size", option_value: size, position: index + 1,
  }));
}

async function optionsForProducts(env: WorkerEnv, endpoint: string, productCodes: string[]) {
  if (!productCodes.length) return new Map<string, ProductOptionRow[]>();
  const placeholders = productCodes.map(() => "?").join(", ");
  const { results = [] } = await d1All<ProductOptionRow>(
    env,
    { endpoint, label: "product_options_by_codes", limit: productCodes.length },
    `SELECT * FROM product_options WHERE product_code IN (${placeholders}) ORDER BY product_code, position, id`,
    productCodes,
  );
  const grouped = new Map<string, ProductOptionRow[]>();
  for (const option of results) {
    const current = grouped.get(option.product_code) || [];
    current.push(option);
    grouped.set(option.product_code, current);
  }
  return grouped;
}

async function handleCatalog(request: Request, env: WorkerEnv, ctx: ExecutionContext, precomputedVersion?: string): Promise<Response> {
  const url = new URL(request.url);
  const endpoint = url.pathname.replace(/\/+$/, "") || "/catalog";
  const collection = cleanText(url.searchParams.get("collection"), 30);
  const isNewIn = collection === NEW_IN_COLLECTION;
  const filters: string[] = isNewIn ? [] : ["status = ?"];
  const values: D1Value[] = isNewIn ? [] : ["active"];
  const category = cleanText(url.searchParams.get("category"), 100);
  const subcategory = cleanText(url.searchParams.get("subcategory"), 100);
  const brand = cleanText(url.searchParams.get("brand"), 100);
  const price = cleanText(url.searchParams.get("price"), 30);
  const q = cleanText(url.searchParams.get("q"), 100);
  const categoryValues = splitFilterValues(category);
  const subcategoryValues = splitFilterValues(subcategory);
  const brandValues = splitFilterValues(brand);
  if (categoryValues.length) {
    filters.push(`category IN (${categoryValues.map(() => "?").join(", ")})`);
    values.push(...categoryValues);
  }
  if (subcategoryValues.length) {
    filters.push(`subcategory IN (${subcategoryValues.map(() => "?").join(", ")})`);
    values.push(...subcategoryValues);
  }
  if (brandValues.length) {
    filters.push(`brand COLLATE NOCASE IN (${brandValues.map(() => "?").join(", ")})`);
    values.push(...brandValues);
  }
  const priceClause = priceFilter(price);
  if (priceClause) { filters.push(priceClause.sql); values.push(...priceClause.values); }
  if (q) {
    filters.push("(title LIKE ? OR subtitle LIKE ? OR description LIKE ? OR product_code LIKE ? OR brand LIKE ?)");
    const term = `%${q}%`;
    values.push(term, term, term, term, term);
  }
  const limit = normaliseLimit(url.searchParams.get("limit"), DEFAULT_LIST_LIMIT, isNewIn ? NEW_IN_LIMIT : MAX_LIST_LIMIT);
  const page = normalisePage(url.searchParams.get("page"));
  const offset = url.searchParams.has("offset") ? normaliseOffset(url.searchParams.get("offset")) : (page - 1) * limit;
  const source = isNewIn
    ? "WITH new_in AS (SELECT * FROM products WHERE status = ? ORDER BY created_at DESC LIMIT ?) SELECT * FROM new_in"
    : "SELECT * FROM products";
  const countSource = isNewIn
    ? "WITH new_in AS (SELECT * FROM products WHERE status = ? ORDER BY created_at DESC LIMIT ?) SELECT COUNT(*) AS total FROM new_in"
    : "SELECT COUNT(*) AS total FROM products";
  const sourceValues = isNewIn ? ["active", NEW_IN_LIMIT, ...values] : values;
  const whereClause = filters.length ? ` WHERE ${filters.join(" AND ")}` : "";
  const sort = cleanText(url.searchParams.get("sort"), 30);
  const listSql = `${source}${whereClause} ORDER BY ${isNewIn ? newInOrderByClause(sort) : orderByClause(sort)} LIMIT ? OFFSET ?`;
  const countSql = `${countSource}${whereClause}`;
  const listPromise = d1All<ProductRow>(
    env,
    { endpoint, label: "catalog_page", limit, offset },
    listSql,
    [...sourceValues, limit, offset],
  );
  const totalPromise = isNewIn || q || Boolean(priceClause)
    ? d1First<{ total: number }>(
      env,
      { endpoint, label: "catalog_count_search", limit, offset },
      countSql,
      sourceValues,
    )
    : getCatalogStats(env, ctx, precomputedVersion);
  const [{ results = [] }, totalSource] = await Promise.all([listPromise, totalPromise]);
  const images = await imagesForProducts(env, endpoint, results.map((product) => product.product_code));
  const total = isNewIn || q || Boolean(priceClause)
    ? Number((totalSource as { total: number } | null)?.total || 0)
    : catalogTotalFromStats(totalSource as CatalogStatRow[], { category, subcategory, brand });
  const totalPages = limit > 0 ? Math.ceil(total / limit) : 0;
  const items = results.map((product) => ({ ...mapProduct(product), images: images.get(product.product_code) ?? [] }));
  return jsonResponse(request, {
    items,
    products: items,
    total,
    page,
    limit,
    totalPages,
    pagination: { limit, offset, page, total, totalPages },
  });
}

async function catalogCacheKey(request: Request, env: WorkerEnv, precomputedVersion?: string) {
  const sourceUrl = new URL(request.url);
  const url = new URL(request.url);
  url.pathname = sourceUrl.pathname.replace(/\/+$/, "") || "/catalog";
  url.search = "";
  const collection = cleanText(sourceUrl.searchParams.get("collection"), 30);
  const isNewIn = collection === NEW_IN_COLLECTION;
  url.searchParams.set("page", String(normalisePage(sourceUrl.searchParams.get("page"))));
  url.searchParams.set(
    "limit",
    String(normaliseLimit(sourceUrl.searchParams.get("limit"), DEFAULT_LIST_LIMIT, isNewIn ? NEW_IN_LIMIT : MAX_LIST_LIMIT)),
  );
  if (sourceUrl.searchParams.has("offset")) {
    url.searchParams.set("offset", String(normaliseOffset(sourceUrl.searchParams.get("offset"))));
  }
  if (collection) url.searchParams.set("collection", collection);
  const category = cleanText(sourceUrl.searchParams.get("category"), 100);
  const subcategory = cleanText(sourceUrl.searchParams.get("subcategory"), 100);
  const brand = cleanText(sourceUrl.searchParams.get("brand"), 100);
  const price = cleanText(sourceUrl.searchParams.get("price"), 30);
  const q = cleanText(sourceUrl.searchParams.get("q"), 100);
  const sort = cleanText(sourceUrl.searchParams.get("sort"), 30);
  if (category) url.searchParams.set("category", category);
  if (subcategory) url.searchParams.set("subcategory", subcategory);
  if (brand) url.searchParams.set("brand", brand.toLowerCase());
  if (price) url.searchParams.set("price", price);
  if (q) url.searchParams.set("q", q);
  if (sort) url.searchParams.set("sort", sort);
  // Keep this version only in the internal cache key. Public API URLs remain
  // unchanged, while category writes create a new key without scanning rows.
  url.searchParams.set("__catalog_version", precomputedVersion || await catalogDataVersion(env, "/catalog"));
  return new Request(url.toString(), { method: "GET" });
}

function withDynamicCors(request: Request, response: Response, extraHeaders: Record<string, string>) {
  const headers = new Headers(response.headers);
  headers.delete("Access-Control-Allow-Origin");
  headers.delete("Access-Control-Allow-Methods");
  headers.delete("Access-Control-Allow-Headers");
  headers.delete("Vary");
  for (const [k, v] of Object.entries(corsHeaders(request))) headers.set(k, v);
  for (const [k, v] of Object.entries(extraHeaders)) headers.set(k, v);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function stripCorsForSharedCache(response: Response) {
  const headers = new Headers(response.headers);
  headers.delete("Access-Control-Allow-Origin");
  headers.delete("Access-Control-Allow-Methods");
  headers.delete("Access-Control-Allow-Headers");
  headers.delete("Vary");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function cachedCatalog(request: Request, env: WorkerEnv, ctx: ExecutionContext) {
  const cache = (caches as CloudflareCacheStorage).default;
  const version = await catalogDataVersion(env, "/catalog");
  const key = await catalogCacheKey(request, env, version);
  const cached = await cache.match(key);
  if (cached) return withDynamicCors(request, cached, { "x-cnfans-cache": "HIT" });

  const response = await handleCatalog(request, env, ctx, version);
  const responseWithCache = withDynamicCors(request, response, {
    "Cache-Control": `public, max-age=${CATALOG_CACHE_SECONDS}, s-maxage=${CATALOG_CACHE_SECONDS}, stale-while-revalidate=${CATALOG_CACHE_SECONDS * 2}`,
    "x-cnfans-cache": "MISS",
  });
  if (responseWithCache.status === 200) ctx.waitUntil(cache.put(key, stripCorsForSharedCache(responseWithCache.clone())));
  return responseWithCache;
}

async function productByField(request: Request, env: WorkerEnv, field: "slug" | "product_code", value: string) {
  const endpoint = field === "slug" ? "/product/:slug" : "/product-code/:product_code";
  const normalizedValue = normaliseProductLookup(value, field);
  const product = await d1First<ProductRow>(
    env,
    { endpoint, label: field === "slug" ? "product_by_slug" : "product_by_code", limit: 1, offset: 0 },
    `SELECT * FROM products WHERE status = ? AND ${field} = ? LIMIT 1`,
    ["active", normalizedValue],
  );
  if (!product) return jsonResponse(request, { error: "Product not found" }, 404);
  const [images, options, mediaPresence] = await Promise.all([
    imagesForProducts(env, endpoint, [product.product_code]),
    optionsForProduct(env, endpoint, product.product_code),
    mediaPresenceForProduct(env.DB, product.product_code),
  ]);
  return jsonResponse(request, {
    product: {
      ...mapProduct(product),
      images: images.get(product.product_code) ?? [],
      options,
      mediaPresence,
    },
  });
}

async function productMediaByGroup(request: Request, env: WorkerEnv, slug: string, mediaTypeSlug: string) {
  const mediaGroup = MEDIA_ROUTE_SLUG_TO_GROUP[String(mediaTypeSlug || "").trim().toLowerCase()];
  if (!mediaGroup) return jsonResponse(request, { error: "Media section not found" }, 404);

  const normalizedSlug = normaliseProductLookup(slug, "slug");
  const product = await d1First<{
    product_code: string;
    slug: string;
    title: string;
    category: string;
    subcategory: string | null;
    collector_uid: string | null;
  }>(
    env,
    { endpoint: "/product/:slug/media/:mediaType", label: "product_media_parent", limit: 1, offset: 0 },
    `SELECT product_code, slug, title, category, subcategory, collector_uid
     FROM products
     WHERE status = ? AND slug = ?
     LIMIT 1`,
    ["active", normalizedSlug],
  );
  if (!product) return jsonResponse(request, { error: "Product not found" }, 404);

  const items = await mediaAssetsForProductByGroup(env.DB, product.product_code, mediaGroup);
  if (items.length === 0) return jsonResponse(request, { error: "Media assets not found" }, 404);

  return jsonResponse(request, {
    product: {
      productCode: product.product_code,
      slug: product.slug,
      title: product.title,
      category: product.category,
      subcategory: product.subcategory || "",
      isCollectorProduct: Boolean(product.collector_uid),
    },
    mediaType: mediaTypeSlug.toLowerCase(),
    mediaGroup,
    items,
  });
}

async function cachedProductMediaByGroup(
  request: Request,
  env: WorkerEnv,
  ctx: ExecutionContext,
  slug: string,
  mediaTypeSlug: string,
) {
  const mediaGroup = MEDIA_ROUTE_SLUG_TO_GROUP[String(mediaTypeSlug || "").trim().toLowerCase()];
  if (!mediaGroup) return jsonResponse(request, { error: "Media section not found" }, 404);

  const cache = (caches as CloudflareCacheStorage).default;
  const cacheUrl = new URL(request.url);
  cacheUrl.pathname = `/product/${encodeURIComponent(normaliseProductLookup(slug, "slug"))}/media/${encodeURIComponent(mediaTypeSlug.toLowerCase())}`;
  cacheUrl.search = "";
  cacheUrl.searchParams.set("__catalog_version", await catalogDataVersion(env, "/product/media"));
  const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });

  const cached = await cache.match(cacheKey);
  if (cached) return withDynamicCors(request, cached, { "x-cnfans-cache": "HIT" });

  const response = await productMediaByGroup(request, env, slug, mediaTypeSlug);
  const responseWithCache = withDynamicCors(request, response, {
    "Cache-Control": `public, max-age=${PRODUCT_CACHE_SECONDS}, s-maxage=${PRODUCT_CACHE_SECONDS}, stale-while-revalidate=${PRODUCT_CACHE_SECONDS * 2}`,
    "x-cnfans-cache": "MISS",
  });
  if (responseWithCache.status === 200) {
    ctx.waitUntil(cache.put(cacheKey, stripCorsForSharedCache(responseWithCache.clone())));
  }
  return responseWithCache;
}

async function productCacheKey(request: Request, env: WorkerEnv, field: "slug" | "product_code", value: string) {
  const url = new URL(request.url);
  url.pathname = field === "slug"
    ? `/product/${encodeURIComponent(normaliseProductLookup(value, field))}`
    : `/product-code/${encodeURIComponent(normaliseProductLookup(value, field))}`;
  url.search = "";
  // Product lookups are cached at the edge. Include the active catalogue
  // version so publishing/unpublishing a product cannot leave a stale PDP
  // available until the normal product cache TTL expires.
  url.searchParams.set("__catalog_version", await catalogDataVersion(env, "/product"));
  return new Request(url.toString(), { method: "GET" });
}

async function cachedProductByField(request: Request, env: WorkerEnv, ctx: ExecutionContext, field: "slug" | "product_code", value: string) {
  const cache = (caches as CloudflareCacheStorage).default;
  const key = await productCacheKey(request, env, field, value);
  const cached = await cache.match(key);
  if (cached) return withDynamicCors(request, cached, { "x-cnfans-cache": "HIT" });

  const response = await productByField(request, env, field, value);
  const responseWithCache = withDynamicCors(request, response, {
    "Cache-Control": `public, max-age=${PRODUCT_CACHE_SECONDS}, s-maxage=${PRODUCT_CACHE_SECONDS}, stale-while-revalidate=${PRODUCT_CACHE_SECONDS * 2}`,
    "x-cnfans-cache": "MISS",
  });
  if (responseWithCache.status === 200) ctx.waitUntil(cache.put(key, stripCorsForSharedCache(responseWithCache.clone())));
  return responseWithCache;
}

async function handleFilters(request: Request, env: WorkerEnv, ctx: ExecutionContext, precomputedVersion?: string) {
  const stats = await getCatalogStats(env, ctx, precomputedVersion);
  return jsonResponse(request, catalogFiltersFromStats(stats));
}

async function filtersCacheKey(request: Request, env: WorkerEnv, precomputedVersion?: string) {
  const url = new URL(request.url);
  url.pathname = "/filters";
  url.search = "";
  // A category/subcategory write updates the indexed catalog version, so the
  // next request automatically bypasses the prior filters response globally.
  url.searchParams.set("__catalog_version", precomputedVersion || await catalogDataVersion(env, "/filters"));
  // Bump independently when the shape of the public filter counts changes.
  url.searchParams.set("__filters_schema", "2");
  return new Request(url.toString(), { method: "GET" });
}

async function cachedFilters(request: Request, env: WorkerEnv, ctx: ExecutionContext) {
  const cache = (caches as CloudflareCacheStorage).default;
  const version = await catalogDataVersion(env, "/filters");
  const key = await filtersCacheKey(request, env, version);
  const cached = await cache.match(key);
  if (cached) return withDynamicCors(request, cached, { "x-cnfans-cache": "HIT" });

  const response = await handleFilters(request, env, ctx, version);
  const responseWithCache = withDynamicCors(request, response, {
    "Cache-Control": `public, max-age=${FILTER_CACHE_SECONDS}, s-maxage=${FILTER_CACHE_SECONDS}, stale-while-revalidate=${FILTER_CACHE_SECONDS * 2}`,
    "x-cnfans-cache": "MISS",
  });
  if (responseWithCache.status === 200) ctx.waitUntil(cache.put(key, stripCorsForSharedCache(responseWithCache.clone())));
  return responseWithCache;
}

async function handleSitemapProducts(request: Request, env: WorkerEnv) {
  const url = new URL(request.url);
  const page = normalisePage(url.searchParams.get("page"));
  const limit = normaliseLimit(url.searchParams.get("limit"), 1000, 1000);
  const offset = url.searchParams.has("offset") ? normaliseOffset(url.searchParams.get("offset")) : (page - 1) * limit;
  const { results = [] } = await d1All<Pick<ProductRow, "slug" | "product_code" | "updated_at" | "created_at">>(
    env,
    { endpoint: "/sitemap-products", label: "sitemap_products_page", limit, offset },
    `SELECT slug, product_code, updated_at, created_at
     FROM products
     WHERE status = ?
     ORDER BY updated_at DESC, id DESC
     LIMIT ? OFFSET ?`,
    ["active", limit + 1, offset],
  );
  const products = results.slice(0, limit).map((product) => ({
    slug: product.slug,
    product_code: product.product_code,
    lastModified: product.updated_at || product.created_at,
  }));
  return jsonResponse(request, {
    products,
    page,
    limit,
    count: products.length,
    hasMore: results.length > limit,
  });
}

async function sitemapCacheKey(request: Request, env: WorkerEnv) {
  const sourceUrl = new URL(request.url);
  const url = new URL(request.url);
  url.pathname = "/sitemap-products";
  url.search = "";
  url.searchParams.set("page", String(normalisePage(sourceUrl.searchParams.get("page"))));
  url.searchParams.set("limit", String(normaliseLimit(sourceUrl.searchParams.get("limit"), 1000, 1000)));
  if (sourceUrl.searchParams.has("offset")) url.searchParams.set("offset", String(normaliseOffset(sourceUrl.searchParams.get("offset"))));
  // Sitemap responses only contain active products. Version the edge key so
  // status changes remove delisted product URLs without waiting for the TTL.
  url.searchParams.set("__catalog_version", await catalogDataVersion(env, "/sitemap-products"));
  return new Request(url.toString(), { method: "GET" });
}

async function cachedSitemapProducts(request: Request, env: WorkerEnv, ctx: ExecutionContext) {
  const cache = (caches as CloudflareCacheStorage).default;
  const key = await sitemapCacheKey(request, env);
  const cached = await cache.match(key);
  if (cached) return withDynamicCors(request, cached, { "x-cnfans-cache": "HIT" });

  const response = await handleSitemapProducts(request, env);
  const responseWithCache = withDynamicCors(request, response, {
    "Cache-Control": `public, max-age=${SITEMAP_CACHE_SECONDS}, s-maxage=${SITEMAP_CACHE_SECONDS}, stale-while-revalidate=${SITEMAP_CACHE_SECONDS * 2}`,
    "x-cnfans-cache": "MISS",
  });
  if (responseWithCache.status === 200) ctx.waitUntil(cache.put(key, stripCorsForSharedCache(responseWithCache.clone())));
  return responseWithCache;
}

type SitemapSnapshotDbRow = {
  active_count: number | string;
  id: number | null;
  slug: string | null;
  updated_at: string | null;
  created_at: string | null;
  category: string | null;
  subcategory: string | null;
};

type StoredSitemapSnapshot = {
  snapshot: SitemapCatalogSnapshot | null;
  etag: string | null;
};

function normaliseSitemapDate(value: string | null) {
  if (!value) return null;
  const trimmed = value.trim();
  const candidate = trimmed.includes("T") ? trimmed : `${trimmed.replace(" ", "T")}Z`;
  const date = new Date(candidate);
  if (Number.isNaN(date.getTime())) throw new Error("invalid_sitemap_timestamp");
  return date.toISOString();
}

function sitemapSnapshotAgeSeconds(snapshot: SitemapCatalogSnapshot, now = Date.now()) {
  const ageSeconds = Math.floor((now - Date.parse(snapshot.generatedAt)) / 1000);
  if (ageSeconds < -300) return Number.POSITIVE_INFINITY;
  return Math.max(0, ageSeconds);
}

function validatePublishableSitemapSnapshot(snapshot: SitemapCatalogSnapshot) {
  if (snapshot.totalCount === 0) throw new Error("empty_catalog_rejected");
  return validateSitemapXml(buildSitemapEntries(snapshot));
}

function safeSitemapRefreshReason(error: unknown) {
  if (error instanceof SitemapProtocolError) return error.code;
  if (error instanceof Error && [
    "empty_catalog_rejected",
    "invalid_sitemap_timestamp",
    "snapshot_query_returned_no_count",
    "invalid_active_product_count",
    "unexpected_empty_catalog_rows",
    "incomplete_active_catalog_snapshot",
    "invalid_active_catalog_row",
    "snapshot_storage_limit_exceeded",
  ].includes(error.message)) return error.message;
  return "sitemap_snapshot_refresh_failed";
}

function logSitemapRefreshFailure(event: string, error: unknown, snapshot?: SitemapCatalogSnapshot) {
  const protocol = error instanceof SitemapProtocolError;
  console.error(JSON.stringify({
    event,
    reason: safeSitemapRefreshReason(error),
    ...(protocol
      ? { url_count: error.urlCount, xml_bytes: error.xmlBytes }
      : snapshot
        ? { url_count: snapshot.totalCount, xml_bytes: null }
        : {}),
  }));
}

async function readStoredSitemapSnapshot(env: WorkerEnv): Promise<StoredSitemapSnapshot> {
  try {
    const object = await env.PRODUCT_IMAGES.get(SITEMAP_SNAPSHOT_R2_KEY);
    if (!object) return { snapshot: null, etag: null };
    if (object.size > SITEMAP_SNAPSHOT_MAX_BYTES) {
      console.error(JSON.stringify({ event: "sitemap_lkg_read_failed", reason: "stored_object_too_large" }));
      return { snapshot: null, etag: object.etag };
    }
    try {
      const parsed = JSON.parse(await object.text()) as { snapshot?: unknown };
      const snapshot = await validateSitemapCatalogSnapshot(parsed.snapshot);
      return { snapshot, etag: object.etag };
    } catch {
      console.error(JSON.stringify({ event: "sitemap_lkg_read_failed", reason: "stored_object_invalid" }));
      return { snapshot: null, etag: object.etag };
    }
  } catch {
    console.error(JSON.stringify({ event: "sitemap_lkg_read_failed", reason: "r2_unavailable" }));
    return { snapshot: null, etag: null };
  }
}

async function writeStoredSitemapSnapshot(env: WorkerEnv, snapshot: SitemapCatalogSnapshot, etag: string | null) {
  const serialized = JSON.stringify({ snapshot });
  if (new TextEncoder().encode(serialized).byteLength > SITEMAP_SNAPSHOT_MAX_BYTES) {
    throw new Error("snapshot_storage_limit_exceeded");
  }
  const result = await env.PRODUCT_IMAGES.put(SITEMAP_SNAPSHOT_R2_KEY, serialized, {
    onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: "*" },
    customMetadata: {
      catalogVersion: snapshot.catalogVersion,
      generatedAt: snapshot.generatedAt,
      integrityHash: snapshot.integrityHash,
    },
    httpMetadata: {
      contentType: "application/json; charset=utf-8",
      cacheControl: "private, no-store",
    },
  });
  // A lost compare-and-swap means another invocation wrote a snapshot after
  // the read above. Keep that newer/competing value rather than overwriting it.
  return Boolean(result);
}

async function querySitemapCatalogSnapshot(request: Request, env: WorkerEnv, staticManifestHash: string) {
  // The count and active rows are read in one SQLite statement, so a genuine
  // zero-active-products catalogue is distinguishable from a missing or
  // truncated result. The LEFT JOIN emits one sentinel row for a real zero.
  const { results = [] } = await d1All<SitemapSnapshotDbRow>(
    env,
    { endpoint: "/sitemap-snapshot", label: "sitemap_catalog_snapshot" },
    `SELECT catalog.active_count, products.id, products.slug, products.updated_at,
            products.created_at, products.category, products.subcategory
     FROM (SELECT COUNT(*) AS active_count FROM products WHERE status = ?) AS catalog
     LEFT JOIN products ON products.status = ?
     ORDER BY products.id ASC`,
    ["active", "active"],
  );
  if (!results.length) throw new Error("snapshot_query_returned_no_count");

  const expectedCount = Number(results[0].active_count);
  if (!Number.isSafeInteger(expectedCount) || expectedCount < 0) throw new Error("invalid_active_product_count");
  let rows: SitemapSnapshotDbRow[];
  if (expectedCount === 0) {
    if (results.length !== 1 || results[0].id !== null) throw new Error("unexpected_empty_catalog_rows");
    rows = [];
  } else {
    if (results.length !== expectedCount || results.some((row) => Number(row.active_count) !== expectedCount || row.id === null)) {
      throw new Error("incomplete_active_catalog_snapshot");
    }
    rows = results;
  }

  const products: SitemapCatalogProduct[] = rows.map((row) => {
    const id = Number(row.id);
    if (!Number.isSafeInteger(id) || id <= 0 || typeof row.slug !== "string" || typeof row.category !== "string") {
      throw new Error("invalid_active_catalog_row");
    }
    return {
      id,
      slug: row.slug.trim(),
      lastModified: normaliseSitemapDate(row.updated_at || row.created_at),
      category: row.category.trim(),
      subcategory: row.subcategory?.trim() || null,
    };
  });
  const snapshot = await createSitemapCatalogSnapshot(products, new Date().toISOString(), staticManifestHash);
  return validateSitemapCatalogSnapshot(snapshot);
}

function sitemapSnapshotResponse(request: Request, snapshot: SitemapCatalogSnapshot, delivery: "fresh" | "cached" | "last-known-good") {
  return jsonResponse(request, { ...snapshot, delivery }, 200, {
    "Cache-Control": "no-store",
  });
}

type SitemapRefreshStateRow = {
  state_key: string;
  catalog_dirty_version: number;
  last_built_version: number;
  dirty_since: string | null;
  last_mutated_at: string | null;
  rebuild_lease_token: string | null;
  rebuild_lease_until: string | null;
  last_built_at: string | null;
  last_catalog_data_version: string | null;
  last_static_manifest_hash: string | null;
  last_error: string | null;
};

function supportsSitemapStateCoordination(env: WorkerEnv) {
  return typeof env.DB?.batch === "function";
}

function getDefaultEdgeCache(): Cache | null {
  try {
    return (caches as CloudflareCacheStorage)?.default ?? null;
  } catch {
    return null;
  }
}

function sitemapEdgeCacheKey(manifestHash: string, builtVersion: number, catalogVersion: string) {
  return new Request(
    `https://sitemap-snapshot-${CATALOG_CACHE_NAMESPACE}.internal/?manifest=${encodeURIComponent(manifestHash)}&v=${builtVersion}&cv=${encodeURIComponent(catalogVersion)}`,
    { method: "GET" },
  );
}

async function readSitemapRefreshState(env: WorkerEnv): Promise<SitemapRefreshStateRow | null> {
  if (!supportsSitemapStateCoordination(env)) return null;
  try {
    return await d1First<SitemapRefreshStateRow>(
      env,
      { endpoint: "/sitemap-snapshot", label: "sitemap_refresh_state_read", limit: 1, offset: 0 },
      `SELECT state_key, catalog_dirty_version, last_built_version, dirty_since, last_mutated_at,
              rebuild_lease_token, rebuild_lease_until, last_built_at, last_catalog_data_version,
              last_static_manifest_hash, last_error
       FROM sitemap_refresh_state
       WHERE state_key = ?
       LIMIT 1`,
      [SITEMAP_REFRESH_STATE_KEY],
    );
  } catch {
    return null;
  }
}

async function markSitemapCatalogDirty(env: WorkerEnv): Promise<boolean> {
  if (!supportsSitemapStateCoordination(env)) return false;
  const stamp = new Date().toISOString();
  try {
    await d1Run(
      env,
      { endpoint: "/sitemap-snapshot", label: "sitemap_mark_dirty" },
      `INSERT INTO sitemap_refresh_state (
         state_key, catalog_dirty_version, last_built_version, dirty_since, last_mutated_at, updated_at
       ) VALUES (?, 1, 0, ?, ?, ?)
       ON CONFLICT(state_key) DO UPDATE SET
         catalog_dirty_version = catalog_dirty_version + 1,
         dirty_since = COALESCE(dirty_since, excluded.dirty_since),
         last_mutated_at = excluded.last_mutated_at,
         updated_at = excluded.updated_at`,
      [SITEMAP_REFRESH_STATE_KEY, stamp, stamp, stamp],
    );
    return true;
  } catch (error) {
    console.error(JSON.stringify({
      event: "sitemap_mark_dirty_failed",
      reason: error instanceof Error ? error.message : "unknown",
    }));
    return false;
  }
}

async function acquireSitemapRebuildLease(env: WorkerEnv, nowMs = Date.now()): Promise<string | null> {
  if (!supportsSitemapStateCoordination(env)) return null;
  const nowIso = new Date(nowMs).toISOString();
  const leaseUntil = new Date(nowMs + SITEMAP_REBUILD_LEASE_SECONDS * 1000).toISOString();
  const token = crypto.randomUUID();
  try {
    await d1Run(
      env,
      { endpoint: "/sitemap-snapshot", label: "sitemap_state_ensure" },
      `INSERT OR IGNORE INTO sitemap_refresh_state (state_key, catalog_dirty_version, last_built_version, updated_at)
       VALUES (?, 0, 0, ?)`,
      [SITEMAP_REFRESH_STATE_KEY, nowIso],
    );
    const result = await d1Run(
      env,
      { endpoint: "/sitemap-snapshot", label: "sitemap_lease_acquire" },
      `UPDATE sitemap_refresh_state
       SET rebuild_lease_token = ?, rebuild_lease_until = ?, updated_at = ?
       WHERE state_key = ?
         AND (rebuild_lease_until IS NULL OR rebuild_lease_until < ?)`,
      [token, leaseUntil, nowIso, SITEMAP_REFRESH_STATE_KEY, nowIso],
    );
    return Number(result.meta?.changes || 0) > 0 ? token : null;
  } catch {
    return null;
  }
}

async function completeSitemapRebuildLease(
  env: WorkerEnv,
  token: string,
  params: {
    builtVersion: number;
    catalogDataVersion: string;
    staticManifestHash: string;
    builtAt: string;
  },
) {
  if (!supportsSitemapStateCoordination(env)) return;
  try {
    await d1Run(
      env,
      { endpoint: "/sitemap-snapshot", label: "sitemap_lease_complete" },
      `UPDATE sitemap_refresh_state
       SET last_built_version = MAX(last_built_version, ?),
           dirty_since = CASE WHEN catalog_dirty_version <= ? THEN NULL ELSE dirty_since END,
           last_built_at = ?,
           last_catalog_data_version = ?,
           last_static_manifest_hash = ?,
           rebuild_lease_token = NULL,
           rebuild_lease_until = NULL,
           last_error = NULL,
           updated_at = ?
       WHERE state_key = ? AND rebuild_lease_token = ?`,
      [
        params.builtVersion,
        params.builtVersion,
        params.builtAt,
        params.catalogDataVersion,
        params.staticManifestHash,
        params.builtAt,
        SITEMAP_REFRESH_STATE_KEY,
        token,
      ],
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "sitemap_lease_complete_failed",
      reason: error instanceof Error ? error.message : "unknown",
    }));
  }
}

async function releaseSitemapRebuildLease(env: WorkerEnv, token: string, errorReason?: string) {
  if (!supportsSitemapStateCoordination(env)) return;
  try {
    await d1Run(
      env,
      { endpoint: "/sitemap-snapshot", label: "sitemap_lease_release" },
      `UPDATE sitemap_refresh_state
       SET rebuild_lease_token = NULL,
           rebuild_lease_until = NULL,
           last_error = COALESCE(?, last_error),
           updated_at = ?
       WHERE state_key = ? AND rebuild_lease_token = ?`,
      [errorReason || null, new Date().toISOString(), SITEMAP_REFRESH_STATE_KEY, token],
    );
  } catch {
    // Lease will expire naturally after SITEMAP_REBUILD_LEASE_SECONDS.
  }
}

async function readValidStoredSitemapLkg(
  env: WorkerEnv,
  staticManifestHash: string,
  options: { validateXml?: boolean } = {},
): Promise<{ stored: StoredSitemapSnapshot; validSnapshot: SitemapCatalogSnapshot | null; ageSeconds: number }> {
  const stored = await readStoredSitemapSnapshot(env);
  const candidate = stored.snapshot?.staticManifestHash === staticManifestHash ? stored.snapshot : null;
  const candidateAge = candidate ? sitemapSnapshotAgeSeconds(candidate) : Number.POSITIVE_INFINITY;
  let validSnapshot: SitemapCatalogSnapshot | null = null;
  if (candidate && candidate.totalCount > 0 && candidateAge <= SITEMAP_SNAPSHOT_MAX_AGE_SECONDS) {
    if (options.validateXml) {
      try {
        validatePublishableSitemapSnapshot(candidate);
        validSnapshot = candidate;
      } catch (error) {
        logSitemapRefreshFailure("sitemap_lkg_rejected", error, candidate);
      }
    } else if (candidate.totalCount <= 50_000) {
      // Snapshot integrityHash, manifestHash, totalCount and age were verified
      // by validateSitemapCatalogSnapshot(); avoid rebuilding full XML in Worker CPU on read.
      validSnapshot = candidate;
    }
  }
  return { stored, validSnapshot, ageSeconds: validSnapshot ? candidateAge : Number.POSITIVE_INFINITY };
}

function sitemapEdgeCacheTtlSeconds(ageSeconds: number): number {
  const remaining = SITEMAP_SNAPSHOT_MAX_AGE_SECONDS - ageSeconds - 60;
  if (remaining < 30) return 0;
  return Math.min(SITEMAP_SNAPSHOT_CACHE_SECONDS, Math.floor(remaining));
}

async function handleSitemapSnapshot(request: Request, env: WorkerEnv, ctx?: ExecutionContext) {
  const staticManifestHash = new URL(request.url).searchParams.get("manifest");
  if (!staticManifestHash || !/^[a-f0-9]{64}$/.test(staticManifestHash)) {
    return jsonResponse(request, { error: "invalid_sitemap_manifest" }, 400, { "Cache-Control": "no-store" });
  }

  // Coordinated durable dirty-flag + cross-instance lease path for full D1.
  // Eliminates redundant R2 reads via Edge Cache and prevents thundering-herd
  // full-catalog D1 rebuilds across Worker isolates.
  if (supportsSitemapStateCoordination(env)) {
    const [refreshState, currentCatalogVersion] = await Promise.all([
      readSitemapRefreshState(env),
      catalogDataVersion(env, "/sitemap-snapshot").catch(() => null),
    ]);
    const builtVersion = Number(refreshState?.last_built_version || 0);
    const dirtyVersion = Number(refreshState?.catalog_dirty_version || 0);
    const builtAtAgeSeconds = refreshState?.last_built_at
      ? Math.max(0, Math.floor((Date.now() - Date.parse(refreshState.last_built_at)) / 1000))
      : Number.POSITIVE_INFINITY;
    const isDirty = !refreshState
      || dirtyVersion > builtVersion
      || refreshState.last_static_manifest_hash !== staticManifestHash
      || !refreshState.last_built_at
      || builtAtAgeSeconds >= SITEMAP_SNAPSHOT_MAX_AGE_SECONDS - 60
      || (currentCatalogVersion !== null && refreshState.last_catalog_data_version !== currentCatalogVersion);

    const edgeCache = getDefaultEdgeCache();
    const edgeKey = currentCatalogVersion && !isDirty
      ? sitemapEdgeCacheKey(staticManifestHash, builtVersion, currentCatalogVersion)
      : null;

    if (!isDirty && edgeCache && edgeKey) {
      const edgeHit = await edgeCache.match(edgeKey);
      if (edgeHit) {
        const payload = await edgeHit.json() as SitemapCatalogSnapshot;
        if (sitemapSnapshotAgeSeconds(payload) <= SITEMAP_SNAPSHOT_MAX_AGE_SECONDS - 30) {
          return sitemapSnapshotResponse(request, payload, "cached");
        }
      }
    }

    if (!isDirty) {
      const { validSnapshot: existingSnapshot, ageSeconds: existingAge } =
        await readValidStoredSitemapLkg(env, staticManifestHash, { validateXml: false });
      if (existingSnapshot) {
        const edgeTtl = sitemapEdgeCacheTtlSeconds(existingAge);
        if (edgeCache && edgeKey && edgeTtl > 0) {
          const edgeResp = Response.json(existingSnapshot, {
            headers: { "Cache-Control": `public, max-age=${edgeTtl}` },
          });
          if (typeof ctx?.waitUntil === "function") ctx.waitUntil(edgeCache.put(edgeKey, edgeResp));
        }
        return sitemapSnapshotResponse(request, existingSnapshot, "cached");
      }
    }

    // Acquire cross-instance rebuild lease BEFORE reading R2 ETag so concurrent
    // rebuilders do not waste full-catalog D1 scans on stale ETags.
    const leaseToken = await acquireSitemapRebuildLease(env);
    if (!leaseToken) {
      const { validSnapshot: existingSnapshot, ageSeconds: existingAge } =
        await readValidStoredSitemapLkg(env, staticManifestHash, { validateXml: false });
      if (existingSnapshot && existingAge <= SITEMAP_SNAPSHOT_MAX_AGE_SECONDS) {
        return sitemapSnapshotResponse(request, existingSnapshot, "last-known-good");
      }
      return jsonResponse(request, {
        error: "sitemap_snapshot_temporarily_unavailable",
        retryAfterSeconds: 60,
      }, 503, { "Cache-Control": "no-store", "Retry-After": "60" });
    }

    const { stored, validSnapshot: existingSnapshot, ageSeconds: existingAge } =
      await readValidStoredSitemapLkg(env, staticManifestHash, { validateXml: false });

    let leaseCompleted = false;
    try {
      const snapshot = await querySitemapCatalogSnapshot(request, env, staticManifestHash);
      const sitemap = validatePublishableSitemapSnapshot(snapshot);
      let persistedToR2 = false;
      try {
        const written = await writeStoredSitemapSnapshot(env, snapshot, stored.etag);
        persistedToR2 = written;
        if (!written) {
          const conflict = await readStoredSitemapSnapshot(env);
          let conflictSnapshotValid = false;
          if (conflict.snapshot?.staticManifestHash === staticManifestHash && conflict.snapshot.totalCount > 0) {
            try {
              validatePublishableSitemapSnapshot(conflict.snapshot);
              conflictSnapshotValid = true;
            } catch (error) {
              logSitemapRefreshFailure("sitemap_lkg_conflict_object_rejected", error, conflict.snapshot);
            }
          }
          console.error(JSON.stringify({
            event: "sitemap_lkg_write_conflict",
            reason: "etag_condition_failed",
            url_count: sitemap.urlCount,
            xml_bytes: sitemap.xmlBytes,
            conflict_snapshot_valid: conflictSnapshotValid,
          }));
        }
      } catch {
        console.error(JSON.stringify({ event: "sitemap_lkg_write_failed", reason: "r2_write_failed" }));
      }
      if (persistedToR2) {
        await completeSitemapRebuildLease(env, leaseToken, {
          builtVersion: dirtyVersion,
          catalogDataVersion: currentCatalogVersion || snapshot.catalogVersion,
          staticManifestHash,
          builtAt: snapshot.generatedAt,
        });
        leaseCompleted = true;
        if (edgeCache && currentCatalogVersion) {
          const freshEdgeKey = sitemapEdgeCacheKey(staticManifestHash, dirtyVersion, currentCatalogVersion);
          const edgeResp = Response.json(snapshot, {
            headers: { "Cache-Control": `public, max-age=${SITEMAP_SNAPSHOT_CACHE_SECONDS}` },
          });
          if (typeof ctx?.waitUntil === "function") ctx.waitUntil(edgeCache.put(freshEdgeKey, edgeResp));
        }
      }
      return sitemapSnapshotResponse(request, snapshot, "fresh");
    } catch (error) {
      logSitemapRefreshFailure("sitemap_snapshot_refresh_failed", error);
      await releaseSitemapRebuildLease(env, leaseToken, safeSitemapRefreshReason(error));
      leaseCompleted = true;
      if (existingSnapshot && existingAge <= SITEMAP_SNAPSHOT_MAX_AGE_SECONDS) {
        return sitemapSnapshotResponse(request, existingSnapshot, "last-known-good");
      }
      return jsonResponse(request, {
        error: "sitemap_snapshot_temporarily_unavailable",
        retryAfterSeconds: 60,
      }, 503, { "Cache-Control": "no-store", "Retry-After": "60" });
    } finally {
      if (!leaseCompleted) {
        await releaseSitemapRebuildLease(env, leaseToken);
      }
    }
  }

  // Fallback path for minimal unit-test mocks without full D1 batch/coordination tables.
  const { stored, validSnapshot: existingSnapshot, ageSeconds: existingAge } =
    await readValidStoredSitemapLkg(env, staticManifestHash, { validateXml: true });
  if (existingSnapshot && existingAge <= SITEMAP_SNAPSHOT_CACHE_SECONDS) {
    return sitemapSnapshotResponse(request, existingSnapshot, "cached");
  }

  try {
    const snapshot = await querySitemapCatalogSnapshot(request, env, staticManifestHash);
    // Empty catalogues are anomalous for this live retail site. Likewise, a
    // snapshot whose complete Sitemap would violate protocol limits must not
    // replace a still-usable R2 last-known-good object.
    const sitemap = validatePublishableSitemapSnapshot(snapshot);
    try {
      const written = await writeStoredSitemapSnapshot(env, snapshot, stored.etag);
      if (!written) {
        const conflict = await readStoredSitemapSnapshot(env);
        let conflictSnapshotValid = false;
        if (conflict.snapshot?.staticManifestHash === staticManifestHash && conflict.snapshot.totalCount > 0) {
          try {
            validatePublishableSitemapSnapshot(conflict.snapshot);
            conflictSnapshotValid = true;
          } catch (error) {
            logSitemapRefreshFailure("sitemap_lkg_conflict_object_rejected", error, conflict.snapshot);
          }
        }
        console.error(JSON.stringify({
          event: "sitemap_lkg_write_conflict",
          reason: "etag_condition_failed",
          url_count: sitemap.urlCount,
          xml_bytes: sitemap.xmlBytes,
          conflict_snapshot_valid: conflictSnapshotValid,
        }));
      }
    } catch {
      // A fully checked current D1 snapshot remains valid for this response;
      // the R2 write failure only means it cannot become the next LKG.
      console.error(JSON.stringify({ event: "sitemap_lkg_write_failed", reason: "r2_write_failed" }));
    }
    return sitemapSnapshotResponse(request, snapshot, "fresh");
  } catch (error) {
    logSitemapRefreshFailure("sitemap_snapshot_refresh_failed", error);
    if (existingSnapshot && existingAge <= SITEMAP_SNAPSHOT_MAX_AGE_SECONDS) {
      return sitemapSnapshotResponse(request, existingSnapshot, "last-known-good");
    }
    return jsonResponse(request, {
      error: "sitemap_snapshot_temporarily_unavailable",
      retryAfterSeconds: 60,
    }, 503, { "Cache-Control": "no-store", "Retry-After": "60" });
  }
}

async function maybeRefreshDirtySitemapSnapshot(env: WorkerEnv, nowMs = Date.now()): Promise<{
  status: "clean" | "coalescing" | "lease_busy" | "missing_manifest" | "rebuilt" | "failed";
  urlCount?: number;
}> {
  if (!supportsSitemapStateCoordination(env)) return { status: "clean" };
  const [refreshState, currentCatalogVersion] = await Promise.all([
    readSitemapRefreshState(env),
    catalogDataVersion(env, "/sitemap-snapshot").catch(() => null),
  ]);
  const builtVersion = Number(refreshState?.last_built_version || 0);
  const dirtyVersion = Number(refreshState?.catalog_dirty_version || 0);
  const lastBuiltMs = refreshState?.last_built_at ? Date.parse(refreshState.last_built_at) : 0;
  const ageExceedsProactiveWindow = !lastBuiltMs
    || Number.isNaN(lastBuiltMs)
    || ((nowMs - lastBuiltMs) / 1000) >= SITEMAP_PROACTIVE_REFRESH_SECONDS;
  const isDirty = !refreshState
    || dirtyVersion > builtVersion
    || ageExceedsProactiveWindow
    || (currentCatalogVersion !== null && refreshState.last_catalog_data_version !== currentCatalogVersion);
  if (!isDirty) return { status: "clean" };

  // During active batch writes, wait until a brief quiet window has elapsed
  // (or max dirty wait reached) so 100 consecutive writes coalesce into 1 rebuild.
  if (!ageExceedsProactiveWindow) {
    const lastMutatedMs = refreshState?.last_mutated_at ? Date.parse(refreshState.last_mutated_at) : 0;
    const dirtySinceMs = refreshState?.dirty_since ? Date.parse(refreshState.dirty_since) : 0;
    const quietElapsedSec = lastMutatedMs ? (nowMs - lastMutatedMs) / 1000 : Number.POSITIVE_INFINITY;
    const dirtyElapsedSec = dirtySinceMs ? (nowMs - dirtySinceMs) / 1000 : Number.POSITIVE_INFINITY;
    if (quietElapsedSec < SITEMAP_QUIET_WINDOW_SECONDS && dirtyElapsedSec < SITEMAP_MAX_DIRTY_WAIT_SECONDS) {
      return { status: "coalescing" };
    }
  }

  const leaseToken = await acquireSitemapRebuildLease(env, nowMs);
  if (!leaseToken) return { status: "lease_busy" };

  let staticManifestHash = refreshState?.last_static_manifest_hash || null;
  const stored = await readStoredSitemapSnapshot(env);
  if (!staticManifestHash) staticManifestHash = stored.snapshot?.staticManifestHash || null;
  if (!staticManifestHash || !/^[a-f0-9]{64}$/.test(staticManifestHash)) {
    await releaseSitemapRebuildLease(env, leaseToken, "missing_manifest");
    return { status: "missing_manifest" };
  }

  let leaseCompleted = false;
  try {
    const request = new Request("https://internal.cnfans.invalid/sitemap-snapshot");
    const snapshot = await querySitemapCatalogSnapshot(request, env, staticManifestHash);
    const sitemap = validatePublishableSitemapSnapshot(snapshot);
    const written = await writeStoredSitemapSnapshot(env, snapshot, stored.etag);
    if (!written) {
      await releaseSitemapRebuildLease(env, leaseToken, "concurrent_refresh_conflict");
      leaseCompleted = true;
      return { status: "lease_busy" };
    }
    await completeSitemapRebuildLease(env, leaseToken, {
      builtVersion: dirtyVersion,
      catalogDataVersion: currentCatalogVersion || snapshot.catalogVersion,
      staticManifestHash,
      builtAt: snapshot.generatedAt,
    });
    leaseCompleted = true;
    return { status: "rebuilt", urlCount: sitemap.urlCount };
  } catch (error) {
    logSitemapRefreshFailure("sitemap_scheduled_refresh_failed", error);
    await releaseSitemapRebuildLease(env, leaseToken, safeSitemapRefreshReason(error));
    leaseCompleted = true;
    return { status: "failed" };
  } finally {
    if (!leaseCompleted) {
      await releaseSitemapRebuildLease(env, leaseToken);
    }
  }
}

function scheduleSitemapSnapshotRefresh(env: WorkerEnv, ctx: ExecutionContext) {
  // V4.1.3: Never trigger a full-catalog D1 scan or R2 write on every single
  // product mutation. Record a durable 1-row dirty mark in D1; the next
  // /sitemap-snapshot request or scheduled cron flush coalesces all mutations
  // into a single lease-protected rebuild.
  if (typeof ctx?.waitUntil === "function") {
    ctx.waitUntil(markSitemapCatalogDirty(env));
  }
}

async function handleSiteSettings(request: Request, env: WorkerEnv) {
  const row = await d1First<{ settings_json: string }>(
    env,
    { endpoint: "/site-settings", label: "site_settings_storefront", limit: 1, offset: 0 },
    "SELECT settings_json FROM site_settings WHERE settings_key = ? LIMIT 1",
    ["storefront"],
  );
  if (!row) return jsonResponse(request, { settings: null });
  try {
    return jsonResponse(request, { settings: JSON.parse(row.settings_json) });
  } catch {
    return jsonResponse(request, { settings: null });
  }
}

async function handleAdminSiteSettings(request: Request, env: WorkerEnv) {
  const body = await readBoundedJson(request);
  if (!isRecord(body)) return jsonResponse(request, { error: "首页设置数据无效" }, 400);
  const settingsJson = JSON.stringify(body);
  if (settingsJson.length > 60_000) return jsonResponse(request, { error: "首页设置内容过大" }, 413);
  await d1Run(
    env,
    { endpoint: "/admin/site-settings", label: "site_settings_upsert" },
    `INSERT INTO site_settings (settings_key, settings_json) VALUES (?, ?)
     ON CONFLICT(settings_key) DO UPDATE SET settings_json = excluded.settings_json, updated_at = CURRENT_TIMESTAMP`,
    ["storefront", settingsJson],
  );
  return handleSiteSettings(request, env);
}

async function verifyBearerSecret(request: Request, expected: string): Promise<boolean> {
  const provided = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "";
  if (!provided || !expected) return false;
  const encoder = new TextEncoder();
  const [providedHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(providedHash);
  const right = new Uint8Array(expectedHash);
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

async function verifyAdmin(request: Request, env: WorkerEnv): Promise<boolean> {
  return verifyBearerSecret(request, env.ADMIN_TOKEN || "");
}

async function verifyCollectorPublishToken(request: Request, env: WorkerEnv): Promise<boolean> {
  return verifyBearerSecret(request, env.COLLECTOR_PUBLISH_TOKEN || "");
}

async function readBoundedJson(request: Request): Promise<unknown> {
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > 64_000) throw new Error("Payload too large");
  return request.json();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function getCurrencyPrice(product: ProductRow, currency: CurrencyCode): number {
  if (currency === "EUR") return Number(product.price_eur) || Number(product.price_gbp) * 9 / 8;
  if (currency === "USD") return Number(product.price_usd) || Number(product.price_gbp) * 9 / 7;
  return Number(product.price_gbp);
}

type RequestedOrderLine = { productCode: string; size: string; color: string; quantity: number };
type OrderQuote = {
  shippingMethodId: ShippingMethodId;
  subtotal: number;
  shippingFee: number;
  finalTotal: number;
  currency: CurrencyCode;
  eligibilityCurrency: CurrencyCode;
  eligibilitySubtotal: number;
  freeShippingApplied: boolean;
  countryCode: string;
  lastMileCarrier: string | null;
  lineItems: Array<{ productCode: string; size: string; quantity: number; unitPrice: number; lineTotal: number }>;
};

type LegacyOrderQuote = Omit<OrderQuote, "countryCode" | "lastMileCarrier"> & { currency: "GBP" };

type ShippingPlanQuote = {
  shippingPlanVersion: 2;
  shippingMethodId: DeliveryOptionId;
  shippingMethodLabel: string;
  shippingProviderId: CourierProviderId;
  serviceType: string;
  subtotal: number;
  shippingFee: number;
  finalTotal: number;
  currency: CurrencyCode;
  eligibilityCurrency: CurrencyCode;
  eligibilitySubtotal: number;
  freeShippingApplied: boolean;
  countryCode: string;
  lastMileCarrier: null;
  lineItems: Array<{ productCode: string; size: string; quantity: number; unitPrice: number; lineTotal: number }>;
};

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function resolveEligibilityCurrency(value: unknown): CurrencyCode | null {
  if (value === undefined || value === null || value === "") return "GBP";
  return value === "GBP" || value === "EUR" || value === "USD" ? value : null;
}

function isLegacyCheckoutCompatibilityActive(env: WorkerEnv) {
  const expiresAt = Date.parse(env.LEGACY_CHECKOUT_COMPAT_UNTIL || "");
  return Number.isFinite(expiresAt) && Date.now() < expiresAt;
}

function isShippingV1CompatibilityActive(env: WorkerEnv) {
  const expiresAt = Date.parse(env.SHIPPING_V1_COMPAT_UNTIL || "");
  return Number.isFinite(expiresAt) && Date.now() < expiresAt;
}

function isLegacyCheckoutQuote(value: unknown): boolean {
  return isRecord(value)
    && !Object.hasOwn(value, "countryCode")
    && !Object.hasOwn(value, "lastMileCarrier");
}

function buildOrderQuote(
  requestedItems: RequestedOrderLine[],
  productsByCode: Map<string, ProductRow>,
  shippingMethodId: ShippingMethodId,
  eligibilityCurrency: CurrencyCode,
  countryCode: string,
): OrderQuote {
  let subtotalValue = 0;
  let eligibilitySubtotal = 0;
  const lineItems = requestedItems.map((item) => {
    const product = productsByCode.get(item.productCode)!;
    const unitPrice = getCurrencyPrice(product, eligibilityCurrency);
    const lineTotal = unitPrice * item.quantity;
    subtotalValue += lineTotal;
    eligibilitySubtotal += getCurrencyPrice(product, eligibilityCurrency) * item.quantity;
    return { productCode: item.productCode, size: item.size, quantity: item.quantity, unitPrice, lineTotal };
  });
  const subtotal = roundMoney(subtotalValue);
  const shippingFee = calculateShippingFee(shippingMethodId, eligibilitySubtotal, eligibilityCurrency, countryCode);
  const lastMileCarrier = getLastMileCarrier(countryCode)?.label || null;
  return {
    shippingMethodId,
    subtotal,
    shippingFee,
    finalTotal: roundMoney(subtotal + shippingFee),
    currency: eligibilityCurrency,
    eligibilityCurrency,
    eligibilitySubtotal,
    freeShippingApplied: shippingFee === 0 && shippingMethodId !== "fedex-priority",
    countryCode,
    lastMileCarrier,
    lineItems,
  };
}

function buildLegacyOrderQuote(
  requestedItems: RequestedOrderLine[],
  productsByCode: Map<string, ProductRow>,
  shippingMethodId: ShippingMethodId,
  eligibilityCurrency: CurrencyCode,
): LegacyOrderQuote {
  let subtotalGbp = 0;
  let eligibilitySubtotal = 0;
  const lineItems = requestedItems.map((item) => {
    const product = productsByCode.get(item.productCode)!;
    const unitPrice = getCurrencyPrice(product, "GBP");
    const lineTotal = unitPrice * item.quantity;
    subtotalGbp += lineTotal;
    eligibilitySubtotal += getCurrencyPrice(product, eligibilityCurrency) * item.quantity;
    return { productCode: item.productCode, size: item.size, quantity: item.quantity, unitPrice, lineTotal };
  });
  const subtotal = roundMoney(subtotalGbp);
  const shippingFee = calculateShippingFee(shippingMethodId, eligibilitySubtotal, eligibilityCurrency);
  return {
    shippingMethodId,
    subtotal,
    shippingFee,
    finalTotal: roundMoney(subtotal + shippingFee),
    currency: "GBP",
    eligibilityCurrency,
    eligibilitySubtotal,
    freeShippingApplied: shippingFee === 0 && shippingMethodId !== "fedex-priority",
    lineItems,
  };
}

function expectedQuoteMatches(expected: unknown, quote: OrderQuote | LegacyOrderQuote | ShippingPlanQuote) {
  if (!isRecord(expected)) return false;
  const quoteIsV2 = "shippingPlanVersion" in quote;
  if (quoteIsV2) {
    if (expected.shippingPlanVersion !== 2
      || expected.shippingMethodId !== quote.shippingMethodId
      || expected.shippingMethodLabel !== quote.shippingMethodLabel
      || expected.shippingProviderId !== quote.shippingProviderId
      || expected.serviceType !== quote.serviceType) return false;
  } else {
    if (expected.shippingPlanVersion !== undefined) return false;
    if ("shippingMethodId" in quote && expected.shippingMethodId !== quote.shippingMethodId) return false;
  }
  const expectedIsLegacy = isLegacyCheckoutQuote(expected);
  const quoteIsLegacy = !("countryCode" in quote) && !("lastMileCarrier" in quote);
  if (expectedIsLegacy !== quoteIsLegacy) return false;
  const quoteCountryCode = "countryCode" in quote ? quote.countryCode : undefined;
  const quoteLastMileCarrier = "lastMileCarrier" in quote ? quote.lastMileCarrier : undefined;
  const expectedLineItems = expected.lineItems;
  const expectedValues = [expected.subtotal, expected.shippingFee, expected.finalTotal, expected.eligibilitySubtotal];
  if (expectedValues.some((value) => typeof value !== "number" || !Number.isFinite(value))) return false;
  if (expected.currency !== quote.currency
    || expected.eligibilityCurrency !== quote.eligibilityCurrency
    || expected.freeShippingApplied !== quote.freeShippingApplied
    || (!expectedIsLegacy && (expected.countryCode !== quoteCountryCode
      || expected.lastMileCarrier !== quoteLastMileCarrier))
    || expected.subtotal !== quote.subtotal
    || expected.shippingFee !== quote.shippingFee
    || expected.finalTotal !== quote.finalTotal
    || expected.eligibilitySubtotal !== quote.eligibilitySubtotal
    || !Array.isArray(expectedLineItems)
    || expectedLineItems.length !== quote.lineItems.length) return false;

  return quote.lineItems.every((line, index) => {
    const expectedLine = expectedLineItems[index];
    return isRecord(expectedLine)
      && expectedLine.productCode === line.productCode
      && expectedLine.size === line.size
      && expectedLine.quantity === line.quantity
      && expectedLine.unitPrice === line.unitPrice
      && expectedLine.lineTotal === line.lineTotal;
  });
}

function buildShippingPlanQuote(
  requestedItems: RequestedOrderLine[],
  productsByCode: Map<string, ProductRow>,
  shippingMethodId: DeliveryOptionId,
  eligibilityCurrency: CurrencyCode,
  countryCode: string,
): ShippingPlanQuote | null {
  const option = getDeliveryOption(shippingMethodId, countryCode, eligibilityCurrency);
  if (!option || option.currency !== eligibilityCurrency) return null;

  let subtotalValue = 0;
  let eligibilitySubtotal = 0;
  const lineItems = requestedItems.map((item) => {
    const product = productsByCode.get(item.productCode)!;
    const unitPrice = getCurrencyPrice(product, eligibilityCurrency);
    const lineTotal = unitPrice * item.quantity;
    subtotalValue += lineTotal;
    eligibilitySubtotal += getCurrencyPrice(product, eligibilityCurrency) * item.quantity;
    return { productCode: item.productCode, size: item.size, quantity: item.quantity, unitPrice, lineTotal };
  });
  const subtotal = roundMoney(subtotalValue);
  const finalShippingFee = getDeliveryOptionPrice(shippingMethodId, eligibilitySubtotal, eligibilityCurrency, countryCode);
  if (finalShippingFee === null) return null;

  return {
    shippingPlanVersion: 2,
    shippingMethodId,
    shippingMethodLabel: option.label,
    shippingProviderId: option.providerId,
    serviceType: option.serviceType,
    subtotal,
    shippingFee: finalShippingFee,
    finalTotal: roundMoney(subtotal + finalShippingFee),
    currency: eligibilityCurrency,
    eligibilityCurrency,
    eligibilitySubtotal,
    freeShippingApplied: option.freeShippingEligible && finalShippingFee === 0,
    countryCode,
    // The selected service is saved in the order snapshot. Actual fulfillment
    // carrier is unknown until dispatch and must not be inferred from country.
    lastMileCarrier: null,
    lineItems,
  };
}

async function handleOrderQuote(request: Request, env: WorkerEnv): Promise<Response> {
  const body = await readBoundedJson(request);
  if (!isRecord(body) || !Array.isArray(body.items)) {
    return jsonResponse(request, { error: "报价请求格式无效" }, 400);
  }
  if (body.items.length < 1 || body.items.length > 50) {
    return jsonResponse(request, { error: "商品数量无效" }, 400);
  }
  const requestedCurrency = resolveEligibilityCurrency(body.eligibilityCurrency);
  if (!requestedCurrency) return jsonResponse(request, { error: "包邮资格币种无效" }, 400);
  const shippingPlanVersion = body.shippingPlanVersion;
  if (shippingPlanVersion !== undefined && shippingPlanVersion !== 2) {
    return jsonResponse(request, {
      error: "This delivery quote version is not supported. Please refresh checkout.",
      code: "SHIPPING_PLAN_VERSION_UNSUPPORTED",
    }, 409);
  }
  const shippingPlanCheckout = shippingPlanVersion === 2;
  const legacyCheckout = !shippingPlanCheckout && !Object.hasOwn(body, "countryCode");
  if (legacyCheckout && !isLegacyCheckoutCompatibilityActive(env)) {
    return jsonResponse(request, {
      error: "This checkout is out of date. Please refresh the page to get current delivery pricing.",
      code: "CHECKOUT_VERSION_EXPIRED",
    }, 409);
  }
  const countryCode = cleanText(body.countryCode, 3).toUpperCase();
  if (!legacyCheckout && !shippingPlanCheckout && !isShippingV1CompatibilityActive(env)) {
    return jsonResponse(request, {
      error: "This checkout is out of date. Please refresh the page to get current delivery options.",
      code: "CHECKOUT_VERSION_EXPIRED",
    }, 409);
  }
  const currency = legacyCheckout ? "GBP" : getCheckoutCurrency(countryCode, requestedCurrency);
  const shippingMethodValue = cleanText(body.shippingMethodId, 40);
  let shippingMethodId: ShippingMethodId | DeliveryOptionId;
  if (shippingPlanCheckout) {
    if (!/^[A-Z]{2}$/.test(countryCode) || !isSupportedDeliveryCountry(countryCode)) {
      return jsonResponse(request, {
        error: "Delivery to this country is not currently available in online checkout.",
        code: "UNSUPPORTED_DELIVERY_COUNTRY",
      }, 400);
    }
    if (!isDeliveryOptionAvailable(shippingMethodValue, countryCode)) {
      return jsonResponse(request, { error: "配送方式不支持当前收货国家", code: "DELIVERY_OPTION_INVALID" }, 400);
    }
    const option = getDeliveryOption(shippingMethodValue, countryCode, requestedCurrency);
    if (!option || option.currency !== requestedCurrency || currency !== requestedCurrency) {
      return jsonResponse(request, { error: "配送国家与报价币种不匹配", code: "DELIVERY_CURRENCY_MISMATCH" }, 400);
    }
    shippingMethodId = shippingMethodValue;
  } else {
    if (!legacyCheckout && (!/^[A-Z]{2}$/.test(countryCode) || !isSupportedDeliveryCountry(countryCode))) {
      return jsonResponse(request, {
        error: "Delivery to this country is not currently available in online checkout.",
        code: "UNSUPPORTED_DELIVERY_COUNTRY",
      }, 400);
    }
    if (!isShippingMethodId(shippingMethodValue)) return jsonResponse(request, { error: "配送方式无效" }, 400);
    shippingMethodId = shippingMethodValue;
  }

  const requestedItems: RequestedOrderLine[] = [];
  for (const rawItem of body.items) {
    if (!isRecord(rawItem)) return jsonResponse(request, { error: "商品数据无效" }, 400);
    const productCode = cleanText(rawItem.productCode, 120);
    const quantity = Number(rawItem.quantity);
    if (!productCode || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      return jsonResponse(request, { error: "商品编号或数量无效" }, 400);
    }
    requestedItems.push({
      productCode,
      size: cleanText(rawItem.size, 60),
      color: cleanText(rawItem.color, 60),
      quantity,
    });
  }

  const uniqueCodes = Array.from(new Set(requestedItems.map((item) => item.productCode)));
  const placeholders = uniqueCodes.map(() => "?").join(", ");
  const { results: products = [] } = await d1All<ProductRow>(
    env,
    { endpoint: "/orders/quote", label: "quote_products_by_codes", limit: uniqueCodes.length },
    `SELECT * FROM products WHERE status = 'active' AND product_code IN (${placeholders})`,
    uniqueCodes,
  );
  if (products.length !== uniqueCodes.length) {
    return jsonResponse(request, { error: "订单包含不存在或已下架商品" }, 400);
  }

  const { results: sizeOptions = [] } = await d1All<ProductOptionRow>(
    env,
    { endpoint: "/orders/quote", label: "quote_product_sizes_by_codes", limit: uniqueCodes.length },
    `SELECT * FROM product_options
     WHERE product_code IN (${placeholders}) AND LOWER(option_name) = 'size'
     ORDER BY product_code, position, id`,
    uniqueCodes,
  );
  const sizesByProductCode = new Map<string, string[]>();
  for (const option of sizeOptions) {
    const sizes = sizesByProductCode.get(option.product_code) || [];
    const value = String(option.option_value || "").trim();
    if (value) sizes.push(value);
    sizesByProductCode.set(option.product_code, sizes);
  }
  const validatedItems = requestedItems.map((item) => {
    const matchedSize = resolveAvailableSizeMatch(item.size, sizesByProductCode.get(item.productCode) || []);
    return matchedSize ? { ...item, size: matchedSize } : null;
  });
  if (validatedItems.some((item) => !item)) {
    return jsonResponse(request, {
      error: "One or more selected sizes are no longer available. Please review your cart.",
      code: "SIZE_UNAVAILABLE",
    }, 400);
  }
  const normalizedRequestedItems = validatedItems as typeof requestedItems;

  const productsByCode = new Map(products.map((product) => [product.product_code, product]));
  const quote = shippingPlanCheckout
    ? buildShippingPlanQuote(normalizedRequestedItems, productsByCode, shippingMethodId as DeliveryOptionId, requestedCurrency, countryCode)
    : legacyCheckout
      ? buildLegacyOrderQuote(normalizedRequestedItems, productsByCode, shippingMethodId as ShippingMethodId, requestedCurrency)
      : buildOrderQuote(normalizedRequestedItems, productsByCode, shippingMethodId as ShippingMethodId, currency, countryCode);
  if (!quote) return jsonResponse(request, { error: "配送方式不支持当前收货国家" }, 400);
  return jsonResponse(request, { quote });
}

function createOrderNumber() {
  const date = new Date().toISOString().slice(2, 10).replaceAll("-", "");
  const random = new Uint32Array(1);
  crypto.getRandomValues(random);
  return `CNF-${date}-${String(random[0] % 10000).padStart(4, "0")}`;
}

function orderPayload(
  orderNumber: string,
  status: OrderStatus,
  subtotal: number,
  shippingFee: number,
  paymentMethod: string,
  paymentFee: number,
  paymentFeeRate: number,
  finalTotal: number,
  currency: CurrencyCode,
  events: Pick<OrderRow, "payment_page_viewed_at" | "transfer_submitted_at" | "payment_confirmed_at"> = {
    payment_page_viewed_at: null,
    transfer_submitted_at: null,
    payment_confirmed_at: null,
  },
) {
  return {
    orderNumber,
    subtotal,
    shippingFee,
    paymentMethod,
    paymentFee,
    paymentFeeRate,
    finalTotal,
    total: finalTotal,
    currency,
    status,
    paymentStage: getOrderPaymentStage({ status, ...events }),
  };
}

type OrderCheckoutPayloadSource = Pick<OrderRow,
  | "order_number" | "status" | "subtotal" | "shipping_fee" | "payment_method" | "payment_fee"
  | "payment_fee_rate" | "final_total" | "currency" | "payment_page_viewed_at"
  | "transfer_submitted_at" | "payment_confirmed_at" | "customer_name" | "email" | "phone"
  | "address_line1" | "address_line2" | "city" | "county" | "postcode" | "country_code"
  | "country_name" | "shipping_method_id" | "shipping_method_label" | "shipping_estimate"
> & { created_at?: string | null };

function savedOrderLastMileCarrier(order: Pick<OrderRow, "shipping_method_id" | "country_code">) {
  // A selected delivery plan is not proof of the carrier that will eventually
  // fulfil the parcel. The dispatch carrier is unknown until fulfilment.
  if (isShippingPlanId(order.shipping_method_id)) return null;
  return getLastMileCarrier(order.country_code)?.label || null;
}

function checkoutOrderPayload(order: OrderCheckoutPayloadSource, items: OrderItemRow[]) {
  return {
    ...orderPayload(
      order.order_number,
      order.status,
      order.subtotal,
      order.shipping_fee,
      order.payment_method,
      order.payment_fee,
      order.payment_fee_rate,
      order.final_total,
      order.currency,
      order,
    ),
    createdAt: order.created_at || undefined,
    customer: {
      name: order.customer_name,
      email: order.email,
      phone: order.phone,
      addressLine1: order.address_line1,
      addressLine2: order.address_line2,
      city: order.city,
      county: order.county,
      postcode: order.postcode,
      countryCode: order.country_code,
      countryName: order.country_name,
    },
    items: items.map((item) => ({
      productId: item.product_code,
      productCode: item.product_code,
      name: item.title,
      title: item.title,
      slug: item.slug,
      productUrl: item.product_url,
      image: item.image_url || undefined,
      color: item.color || undefined,
      size: item.size,
      quantity: item.quantity,
      priceGBP: item.unit_price,
      unitPrice: item.unit_price,
      lineTotal: item.line_total,
      currency: item.currency,
    })),
    shippingMethodId: order.shipping_method_id,
    shippingMethodLabel: order.shipping_method_label,
    shippingEstimate: order.shipping_estimate,
    lastMileCarrier: savedOrderLastMileCarrier(order),
  };
}

function checkoutSubmissionMatches(
  order: OrderRow,
  storedItems: OrderItemRow[],
  input: {
    customerName: string;
    email: string;
    phone: string;
    preferredContact: string | null;
    whatsapp: string | null;
    telegram: string | null;
    countryCode: string;
    countryName: string;
    addressLine1: string;
    addressLine2: string | null;
    city: string;
    county: string | null;
    postcode: string;
    shippingMethodId: string;
    items: RequestedOrderLine[];
  },
) {
  const customerMatches = order.customer_name === input.customerName
    && order.email === input.email
    && order.phone === input.phone
    && order.preferred_contact === input.preferredContact
    && order.whatsapp === input.whatsapp
    && order.telegram === input.telegram
    && order.country_code === input.countryCode
    && order.country_name === input.countryName
    && order.address_line1 === input.addressLine1
    && order.address_line2 === input.addressLine2
    && order.city === input.city
    && order.county === input.county
    && order.postcode === input.postcode
    && order.shipping_method_id === input.shippingMethodId;
  if (!customerMatches || storedItems.length !== input.items.length) return false;

  const signature = (item: { product_code?: string; productCode?: string; size: string; color?: string | null; quantity: number }) =>
    JSON.stringify([item.product_code || item.productCode, item.size, item.color || "", item.quantity]);
  const stored = storedItems.map(signature).sort();
  const requested = input.items.map((item) => signature({
    productCode: item.productCode,
    size: item.size,
    color: item.color,
    quantity: item.quantity,
  })).sort();
  return stored.every((item, index) => item === requested[index]);
}

function checkoutSessionConflict(request: Request) {
  return jsonResponse(request, {
    error: "This checkout session has already been used for different order details. Please start a new checkout.",
    code: "CHECKOUT_SESSION_CONFLICT",
  }, 409);
}

async function handleCreateOrder(request: Request, env: WorkerEnv): Promise<Response> {
  const body = await readBoundedJson(request);
  if (!isRecord(body) || !isRecord(body.customer) || !Array.isArray(body.items)) {
    return jsonResponse(request, { error: "订单数据格式无效" }, 400);
  }
  const checkoutSessionId = body.checkoutSessionId;
  if (typeof checkoutSessionId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{7,159}$/.test(checkoutSessionId)) {
    return jsonResponse(request, {
      error: "Your checkout session is invalid. Please refresh checkout and try again.",
      code: "CHECKOUT_SESSION_ID_INVALID",
    }, 400);
  }
  if (!isRecord(body.expectedQuote)) {
    return jsonResponse(request, {
      error: "This checkout page is out of date. Please refresh checkout to review your delivery options and confirm the latest total.",
      code: "QUOTE_REQUIRED",
    }, 409);
  }
  const legacyCheckout = isLegacyCheckoutQuote(body.expectedQuote);
  const shippingPlanCheckout = body.shippingPlanVersion === 2;
  if (body.shippingPlanVersion !== undefined && body.shippingPlanVersion !== 2) {
    return jsonResponse(request, {
      error: "This delivery quote version is not supported. Please refresh checkout.",
      code: "SHIPPING_PLAN_VERSION_UNSUPPORTED",
    }, 409);
  }
  if ((shippingPlanCheckout && body.expectedQuote.shippingPlanVersion !== 2)
    || (!shippingPlanCheckout && body.expectedQuote.shippingPlanVersion !== undefined)) {
    return jsonResponse(request, {
      error: "This checkout quote version does not match the selected delivery protocol. Please refresh checkout.",
      code: "SHIPPING_PLAN_VERSION_MISMATCH",
    }, 409);
  }
  if (legacyCheckout && !isLegacyCheckoutCompatibilityActive(env)) {
    return jsonResponse(request, {
      error: "This checkout is out of date. Please refresh the page to get current delivery pricing.",
      code: "CHECKOUT_VERSION_EXPIRED",
    }, 409);
  }
  const requestedCurrency = resolveEligibilityCurrency(body.eligibilityCurrency);
  if (!requestedCurrency) return jsonResponse(request, { error: "包邮资格币种无效" }, 400);
  const shippingMethodValue = cleanText(body.shippingMethodId, 40);
  if (!shippingPlanCheckout) {
    if (!isShippingV1CompatibilityActive(env)) {
      return jsonResponse(request, {
        error: "This checkout is out of date. Please refresh the page to get current delivery options.",
        code: "CHECKOUT_VERSION_EXPIRED",
      }, 409);
    }
    if (!isShippingMethodId(shippingMethodValue)) return jsonResponse(request, { error: "配送方式无效" }, 400);
  }
  const paymentMethodId: keyof typeof PAYMENT_METHODS = "bank-transfer";
  const paymentMethod = PAYMENT_METHODS[paymentMethodId];
  if (body.items.length < 1 || body.items.length > 50) return jsonResponse(request, { error: "商品数量无效" }, 400);

  const customer = body.customer;
  const customerName = cleanText(customer.fullName, 120);
  const email = cleanText(customer.email, 160).toLowerCase();
  const phone = cleanText(customer.phone, 60);
  const addressLine1 = cleanText(customer.addressLine1, 200);
  const city = cleanText(customer.city, 100);
  const postcode = cleanText(customer.postcode, 30);
  const countryCode = cleanText(customer.countryCode, 3).toUpperCase();
  const countryName = cleanText(customer.countryName, 100);
  if (!customerName || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !phone || !addressLine1 || !city || !postcode || !countryCode || !countryName) {
    return jsonResponse(request, { error: "请填写完整有效的客户与地址信息" }, 400);
  }
  const currency = legacyCheckout ? "GBP" : getCheckoutCurrency(countryCode, requestedCurrency);
  const eligibilityCurrency = legacyCheckout ? requestedCurrency : currency;

  const requestedItems: RequestedOrderLine[] = [];
  for (const rawItem of body.items) {
    if (!isRecord(rawItem)) return jsonResponse(request, { error: "商品数据无效" }, 400);
    const productCode = cleanText(rawItem.productCode, 120);
    const size = cleanText(rawItem.size, 60);
    const color = cleanText(rawItem.color, 60);
    const quantity = Number(rawItem.quantity);
    if (!productCode || !size || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      return jsonResponse(request, { error: "商品编号、尺码或数量无效" }, 400);
    }
    requestedItems.push({ productCode, size, color, quantity });
  }

  const checkoutSubmission = {
    customerName,
    email,
    phone,
    preferredContact: cleanText(customer.preferredContact, 30) || null,
    whatsapp: cleanText(customer.whatsapp, 100) || null,
    telegram: cleanText(customer.telegram, 100) || null,
    countryCode,
    countryName,
    addressLine1,
    addressLine2: cleanText(customer.addressLine2, 200) || null,
    city: cleanText(customer.city, 100),
    county: cleanText(customer.county, 100) || null,
    postcode,
    shippingMethodId: shippingMethodValue,
    items: requestedItems,
  };

  if (checkoutSessionId) {
    const existing = await d1First<OrderRow>(
      env,
      { endpoint: "/orders", label: "order_by_checkout_session", limit: 1, offset: 0 },
      "SELECT * FROM orders WHERE checkout_session_id = ? LIMIT 1",
      [checkoutSessionId],
    );
    if (existing) {
      const { results: existingItems = [] } = await d1All<OrderItemRow>(
        env,
        { endpoint: "/orders", label: "order_items_by_checkout_session", limit: 50 },
        "SELECT * FROM order_items WHERE order_id = ? ORDER BY id LIMIT 50",
        [existing.id],
      );
      if (!checkoutSubmissionMatches(existing, existingItems, checkoutSubmission)) return checkoutSessionConflict(request);
      return jsonResponse(request, { order: checkoutOrderPayload(existing, existingItems) });
    }
  }

  if (shippingPlanCheckout) {
    if (!/^[A-Z]{2}$/.test(countryCode) || !isSupportedDeliveryCountry(countryCode)) {
      return jsonResponse(request, {
        error: "Delivery to this country is not currently available in online checkout.",
        code: "UNSUPPORTED_DELIVERY_COUNTRY",
      }, 400);
    }
    if (body.expectedQuote.countryCode !== countryCode || !isDeliveryOptionAvailable(shippingMethodValue, countryCode)) {
      return jsonResponse(request, { error: "配送方式不支持当前收货国家", code: "DELIVERY_OPTION_INVALID" }, 400);
    }
  } else if (!legacyCheckout && (!/^[A-Z]{2}$/.test(countryCode) || !isSupportedDeliveryCountry(countryCode))) {
    return jsonResponse(request, {
      error: "Delivery to this country is not currently available in online checkout.",
      code: "UNSUPPORTED_DELIVERY_COUNTRY",
    }, 400);
  }
  const selectedOption = shippingPlanCheckout
    ? getDeliveryOption(shippingMethodValue, countryCode, requestedCurrency)
    : null;
  if (shippingPlanCheckout && (!selectedOption
    || selectedOption.currency !== requestedCurrency
    || currency !== requestedCurrency)) {
    return jsonResponse(request, { error: "配送国家与报价币种不匹配", code: "DELIVERY_CURRENCY_MISMATCH" }, 400);
  }
  const shippingMethodId: ShippingMethodId | DeliveryOptionId = shippingPlanCheckout
    ? shippingMethodValue as DeliveryOptionId
    : shippingMethodValue as ShippingMethodId;
  const shippingMethodLabel = selectedOption?.label || getShippingMethod(shippingMethodId as ShippingMethodId).label;
  // New options have no confirmed route-specific transit estimate yet.
  const shippingEstimate = selectedOption?.estimate || (selectedOption ? "" : getShippingMethod(shippingMethodId as ShippingMethodId).estimate);

  const uniqueCodes = Array.from(new Set(requestedItems.map((item) => item.productCode)));
  const placeholders = uniqueCodes.map(() => "?").join(", ");
  const { results: products = [] } = await d1All<ProductRow>(
    env,
    { endpoint: "/orders", label: "order_products_by_codes", limit: uniqueCodes.length },
    `SELECT * FROM products WHERE status = 'active' AND product_code IN (${placeholders})`,
    uniqueCodes,
  );
  if (products.length !== uniqueCodes.length) return jsonResponse(request, { error: "订单包含不存在或已下架商品" }, 400);

  const { results: availableSizeRows = [] } = await d1All<ProductOptionRow>(
    env,
    { endpoint: "/orders", label: "order_product_sizes_by_codes", limit: uniqueCodes.length },
    `SELECT * FROM product_options
     WHERE product_code IN (${placeholders}) AND LOWER(option_name) = 'size'
     ORDER BY product_code, position, id`,
    uniqueCodes,
  );
  const sizesByCode = new Map<string, string[]>();
  for (const option of availableSizeRows) {
    const sizes = sizesByCode.get(option.product_code) || [];
    const value = String(option.option_value || "").trim();
    if (value) sizes.push(value);
    sizesByCode.set(option.product_code, sizes);
  }
  const validatedOrderItems = requestedItems.map((item) => {
    const matchedSize = resolveAvailableSizeMatch(item.size, sizesByCode.get(item.productCode) || []);
    return matchedSize ? { ...item, size: matchedSize } : null;
  });
  if (validatedOrderItems.some((item) => !item)) {
    return jsonResponse(request, {
      error: "One or more selected sizes are no longer available. Please review your cart.",
      code: "SIZE_UNAVAILABLE",
    }, 400);
  }
  const normalizedOrderItems = validatedOrderItems as typeof requestedItems;
  checkoutSubmission.items = normalizedOrderItems;

  const productsByCode = new Map(products.map((product) => [product.product_code, product]));
  const images = await imagesForProducts(env, "/orders", uniqueCodes);

  let subtotal = 0;
  let eligibilitySubtotal = 0;
  const orderItems = normalizedOrderItems.map((item) => {
    const product = productsByCode.get(item.productCode)!;
    const unitPrice = getCurrencyPrice(product, currency);
    const lineTotal = unitPrice * item.quantity;
    subtotal += lineTotal;
    eligibilitySubtotal += getCurrencyPrice(product, eligibilityCurrency) * item.quantity;
    return { item, product, unitPrice, lineTotal, imageUrl: images.get(item.productCode)?.[0]?.imageUrl || null };
  });
  subtotal = roundMoney(subtotal);
  const shippingFee = shippingPlanCheckout
    ? getDeliveryOptionPrice(shippingMethodId, eligibilitySubtotal, eligibilityCurrency, countryCode)
    : calculateShippingFee(
      shippingMethodId as ShippingMethodId,
      eligibilitySubtotal,
      eligibilityCurrency,
      legacyCheckout ? "" : countryCode,
    );
  if (shippingFee === null) return jsonResponse(request, { error: "配送方式不支持当前收货国家" }, 400);
  const paymentFee = roundMoney((subtotal + shippingFee) * paymentMethod.feeRate);
  const finalTotal = roundMoney(subtotal + shippingFee + paymentFee);
  const quoteValues = {
    subtotal,
    shippingFee,
    finalTotal,
    eligibilityCurrency,
    eligibilitySubtotal,
    freeShippingApplied: shippingPlanCheckout
      ? Boolean(getDeliveryOption(shippingMethodId, countryCode, eligibilityCurrency)?.freeShippingEligible && shippingFee === 0)
      : shippingFee === 0 && shippingMethodId !== "fedex-priority",
    lineItems: orderItems.map(({ item, unitPrice, lineTotal }) => ({
      productCode: item.productCode,
      size: item.size,
      quantity: item.quantity,
      unitPrice,
      lineTotal,
    })),
  };
  const currentQuote: OrderQuote | LegacyOrderQuote | ShippingPlanQuote = shippingPlanCheckout
    ? {
      ...quoteValues,
      shippingPlanVersion: 2,
      shippingMethodId,
      shippingMethodLabel,
      shippingProviderId: getDeliveryOption(shippingMethodId, countryCode, eligibilityCurrency)!.providerId,
      serviceType: getDeliveryOption(shippingMethodId, countryCode, eligibilityCurrency)!.serviceType,
      currency,
      countryCode,
      lastMileCarrier: null,
    }
    : legacyCheckout
    ? { ...quoteValues, shippingMethodId: shippingMethodId as ShippingMethodId, currency: "GBP" }
    : {
      ...quoteValues,
      shippingMethodId: shippingMethodId as ShippingMethodId,
      currency,
      countryCode,
      lastMileCarrier: getLastMileCarrier(countryCode)?.label || null,
    };
  const customerValues = [
    customerName, email, phone, cleanText(customer.preferredContact, 30) || null,
    cleanText(customer.whatsapp, 100) || null, cleanText(customer.telegram, 100) || null,
    countryCode, countryName, addressLine1, cleanText(customer.addressLine2, 200) || null,
    city, cleanText(customer.county, 100) || null, postcode,
    shippingMethodId, shippingMethodLabel, shippingEstimate, shippingFee,
    subtotal, finalTotal, currency, paymentMethod.label, paymentFee, paymentMethod.feeRate, finalTotal,
  ] as D1Value[];
  const itemStatements = (orderId: string) => orderItems.map(({ item, product, unitPrice, lineTotal, imageUrl }) => env.DB.prepare(
    `INSERT INTO order_items (
      order_id, product_code, title, slug, product_url, image_url, size, color,
      quantity, unit_price, line_total, currency
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    orderId, product.product_code, product.title, product.slug,
    `${STOREFRONT_BASE_URL}/product/${encodeURIComponent(product.slug)}`, imageUrl,
    item.size, item.color || null, item.quantity, unitPrice, lineTotal, currency,
  ));

  if (!expectedQuoteMatches(body.expectedQuote, currentQuote)) {
    return jsonResponse(request, {
      error: "Order totals changed. Please review the updated total before placing your order.",
      code: body.expectedQuote === undefined ? "QUOTE_REQUIRED" : "QUOTE_CHANGED",
      quote: currentQuote,
    }, 409);
  }

  const MAX_ORDER_NUMBER_ATTEMPTS = 5;
  let orderId = "";
  let orderNumber = "";
  let inserted = false;
  for (let attempt = 0; attempt < MAX_ORDER_NUMBER_ATTEMPTS; attempt++) {
    orderId = crypto.randomUUID();
    orderNumber = createOrderNumber();
    const statements = [
      env.DB.prepare(
        `INSERT INTO orders (
          id, order_number, checkout_session_id, customer_name, email, phone, preferred_contact, whatsapp, telegram,
          country_code, country_name, address_line1, address_line2, city, county, postcode,
          shipping_method_id, shipping_method_label, shipping_estimate, shipping_fee,
          subtotal, total, currency, payment_method, payment_fee, payment_fee_rate, final_total, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        orderId, orderNumber, checkoutSessionId, ...customerValues, "pending",
      ),
      ...itemStatements(orderId),
    ];
    try {
      await env.DB.batch(statements);
      inserted = true;
      break;
    } catch (error) {
      const errorText = String(error).toLowerCase();
      const isUniqueError = errorText.includes("unique");
      if (!isUniqueError) throw error;
      // A double-click can race the session lookup. The unique session index is
      // the final guard; return its existing order instead of creating a second one.
      if (checkoutSessionId) {
        const existing = await d1First<OrderRow>(
          env,
          { endpoint: "/orders", label: "order_by_checkout_session_after_race", limit: 1, offset: 0 },
          "SELECT * FROM orders WHERE checkout_session_id = ? LIMIT 1",
          [checkoutSessionId],
        );
        if (existing) {
          const { results: existingItems = [] } = await d1All<OrderItemRow>(
            env,
            { endpoint: "/orders", label: "order_items_by_checkout_session_after_race", limit: 50 },
            "SELECT * FROM order_items WHERE order_id = ? ORDER BY id LIMIT 50",
            [existing.id],
          );
          if (!checkoutSubmissionMatches(existing, existingItems, checkoutSubmission)) return checkoutSessionConflict(request);
          return jsonResponse(request, {
            order: checkoutOrderPayload(existing, existingItems),
          });
        }
      }
      // Otherwise it is an order_number collision; retry with a freshly generated orderNumber up to MAX_ORDER_NUMBER_ATTEMPTS.
      if (attempt === MAX_ORDER_NUMBER_ATTEMPTS - 1) throw error;
    }
  }
  if (!inserted) return jsonResponse(request, { error: "订单创建失败，请重试" }, 500);

  const responseItems: OrderItemRow[] = orderItems.map(({ item, product, unitPrice, lineTotal, imageUrl }, index) => ({
    id: index + 1,
    order_id: orderId,
    product_code: product.product_code,
    title: product.title,
    slug: product.slug,
    product_url: `${STOREFRONT_BASE_URL}/product/${encodeURIComponent(product.slug)}`,
    image_url: imageUrl,
    size: item.size,
    color: item.color || null,
    quantity: item.quantity,
    unit_price: unitPrice,
    line_total: lineTotal,
    currency,
  }));
  let createdAt: string | null = null;
  try {
    const createdAtRow = await d1First<Pick<OrderRow, "created_at">>(
      env,
      { endpoint: "/orders", label: "order_created_at_for_receipt", limit: 1, offset: 0 },
      "SELECT created_at FROM orders WHERE id = ? LIMIT 1",
      [orderId],
    );
    createdAt = createdAtRow?.created_at || null;
  } catch {
    // Receipt dates are optional; don't turn a successful order write into a failed response.
  }
  const responseOrder: OrderCheckoutPayloadSource = {
    order_number: orderNumber,
    created_at: createdAt,
    status: "pending",
    subtotal,
    shipping_fee: shippingFee,
    payment_method: paymentMethod.label,
    payment_fee: paymentFee,
    payment_fee_rate: paymentMethod.feeRate,
    final_total: finalTotal,
    currency,
    payment_page_viewed_at: null,
    transfer_submitted_at: null,
    payment_confirmed_at: null,
    customer_name: customerName,
    email,
    phone,
    address_line1: addressLine1,
    address_line2: cleanText(customer.addressLine2, 200) || null,
    city: cleanText(customer.city, 100),
    county: cleanText(customer.county, 100) || null,
    postcode,
    country_code: countryCode,
    country_name: countryName,
    shipping_method_id: shippingMethodId,
    shipping_method_label: shippingMethodLabel,
    shipping_estimate: shippingEstimate,
  };
  return jsonResponse(request, {
    order: {
      ...checkoutOrderPayload(responseOrder, responseItems),
      eligibilityCurrency,
      eligibilitySubtotal,
      freeShippingApplied: shippingPlanCheckout
        ? Boolean(getDeliveryOption(shippingMethodId, countryCode, eligibilityCurrency)?.freeShippingEligible && shippingFee === 0)
        : shippingFee === 0 && shippingMethodId !== "fedex-priority",
    },
  }, 201);
}

function classificationModel(env: WorkerEnv): string {
  return cleanText(env.KIMI_MODEL, 120);
}

function deepSeekModel(env: WorkerEnv): string {
  return cleanText(env.DEEPSEEK_MODEL, 120);
}

function classificationImageUrl(images: ReturnType<typeof mapImage>[] | undefined): string | null {
  const value = images?.[0]?.imageUrl || images?.[0]?.image_url || "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

async function callKimiClassification(env: WorkerEnv, title: string, imageUrl: string | null) {
  const apiKey = cleanText(env.KIMI_API_KEY, 300);
  const model = classificationModel(env);
  if (!apiKey || !model) throw new Error("KIMI_API_KEY 和 KIMI_MODEL 尚未配置");
  let lastError = "Kimi request failed";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(KIMI_API_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(buildKimiRequest(title, imageUrl, model)),
      });
      if (response.status === 429 || response.status >= 500) {
        lastError = `Kimi returned ${response.status}`;
        if (attempt < 2) {
          const retryAfter = Number(response.headers.get("Retry-After") || 0);
          await new Promise((resolve) => setTimeout(resolve, Math.min(Math.max(retryAfter * 1000, 500 * (attempt + 1)), 5000)));
          continue;
        }
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(`Kimi returned ${response.status}: ${detail.slice(0, 160)}`);
      }
      const parsed = parseKimiClassification(await response.json());
      if (!parsed) throw new Error("Kimi 返回的 JSON 不符合分类格式");
      return { parsed, model };
    } catch (error) {
      lastError = safeKimiError(error);
      if (attempt < 2 && /fetch|network|timeout|returned 5\d\d/i.test(lastError)) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
        continue;
      }
      break;
    }
  }
  throw new Error(lastError);
}

async function callDeepSeekClassification(env: WorkerEnv, title: string) {
  const apiKey = cleanText(env.DEEPSEEK_API_KEY, 300);
  const model = deepSeekModel(env);
  if (!apiKey || !model) throw new Error("DEEPSEEK_API_KEY 和 DEEPSEEK_MODEL 尚未配置");
  const configuredBase = cleanText(env.DEEPSEEK_API_BASE, 300);
  const endpoint = configuredBase
    ? (configuredBase.endsWith("/chat/completions") ? configuredBase : `${configuredBase.replace(/\/$/, "")}/chat/completions`)
    : DEEPSEEK_API_URL;
  let lastError = "DeepSeek request failed";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(buildDeepSeekRequest(title, model)),
      });
      if (response.status === 429 || response.status >= 500) {
        lastError = `DeepSeek returned ${response.status}`;
        if (attempt < 2) {
          const retryAfter = Number(response.headers.get("Retry-After") || 0);
          await new Promise((resolve) => setTimeout(resolve, Math.min(Math.max(retryAfter * 1000, 500 * (attempt + 1)), 5000)));
          continue;
        }
      }
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(`DeepSeek returned ${response.status}: ${detail.slice(0, 160)}`);
      }
      const parsed = parseDeepSeekClassification(await response.json());
      if (!parsed) throw new Error("DeepSeek 返回的 JSON 不符合分类格式");
      return { parsed, model };
    } catch (error) {
      lastError = safeKimiError(error);
      if (attempt < 2 && /fetch|network|timeout|returned 5\d\d/i.test(lastError)) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
        continue;
      }
      break;
    }
  }
  throw new Error(lastError);
}

async function imageAsDataUrl(imageUrl: string): Promise<string> {
  const response = await fetch(imageUrl);
  if (!response.ok) throw new Error(`图片读取失败（HTTP ${response.status}）`);
  const contentType = (response.headers.get("Content-Type") || "image/jpeg").split(";", 1)[0].toLowerCase();
  if (!contentType.startsWith("image/")) throw new Error("图片读取失败（内容类型不是图片）");
  const length = Number(response.headers.get("Content-Length") || 0);
  if (length > 8 * 1024 * 1024) throw new Error("图片读取失败（图片过大）");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > 8 * 1024 * 1024) throw new Error("图片读取失败（图片为空或过大）");
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return `data:${contentType};base64,${btoa(binary)}`;
}

async function saveClassificationSuggestion(
  env: WorkerEnv,
  product: ProductRow,
  input: {
    suggestedCategory: string | null;
    suggestedSubcategory: string | null;
    confidence: number | null;
    reason: string | null;
    status: ClassificationStatus;
    imageAvailable: boolean;
    model: string | null;
    source?: ClassificationSource;
    errorMessage?: string | null;
  },
) {
  await d1Run(
    env,
    { endpoint: "/admin/classification/scan-one", label: "classification_suggestion_upsert", limit: 1 },
    `INSERT INTO product_classification_suggestions (
      product_id, product_code, old_category, old_subcategory,
      suggested_category, suggested_subcategory, confidence, reason,
      status, image_available, model, classification_source, error_message, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(product_id) DO UPDATE SET
      product_code = excluded.product_code,
      old_category = excluded.old_category,
      old_subcategory = excluded.old_subcategory,
      suggested_category = excluded.suggested_category,
      suggested_subcategory = excluded.suggested_subcategory,
      confidence = excluded.confidence,
      reason = excluded.reason,
      status = excluded.status,
      image_available = excluded.image_available,
      model = excluded.model,
      classification_source = excluded.classification_source,
      error_message = excluded.error_message,
      updated_at = CURRENT_TIMESTAMP`,
    [
      product.id, product.product_code, product.category, product.subcategory,
      input.suggestedCategory, input.suggestedSubcategory, input.confidence, input.reason,
      input.status, input.imageAvailable ? 1 : 0, input.model, input.source || null, input.errorMessage || null,
    ],
  );
}

/**
 * Run the image-aware fallback and persist only its staging suggestion. A
 * model uncertainty (including a valid null/null response) is kept as a
 * reviewable result; FAILED is reserved for technical/API/parse failures.
 */
async function runKimiFallback(env: WorkerEnv, product: ProductRow) {
  let imageUrl: string | null = null;
  try {
    if (!cleanText(env.KIMI_API_KEY, 300) || !classificationModel(env)) {
      throw new Error("KIMI_API_KEY 和 KIMI_MODEL 尚未配置");
    }
    const images = await imagesForProducts(env, "/admin/classification/scan-one", [product.product_code]);
    imageUrl = classificationImageUrl(images.get(product.product_code));
    const kimiImage = imageUrl ? await imageAsDataUrl(imageUrl) : null;
    const { parsed, model } = await callKimiClassification(env, product.title, kimiImage);
    const status = classificationStatus({
      result: parsed,
      oldCategory: product.category,
      imageAvailable: Boolean(imageUrl),
      title: product.title,
    });
    await saveClassificationSuggestion(env, product, {
      suggestedCategory: parsed.category,
      suggestedSubcategory: parsed.subcategory,
      confidence: parsed.confidence,
      reason: parsed.reason,
      status,
      imageAvailable: Boolean(imageUrl),
      model,
      source: "kimi-vision",
    });
    return {
      ok: true as const,
      suggestion: {
        productCode: product.product_code,
        status,
        source: "kimi-vision" as const,
        category: parsed.category,
        subcategory: parsed.subcategory,
        confidence: parsed.confidence,
        reason: parsed.reason,
        imageAvailable: Boolean(imageUrl),
      },
    };
  } catch (error) {
    const message = safeKimiError(error);
    await saveClassificationSuggestion(env, product, {
      suggestedCategory: null,
      suggestedSubcategory: null,
      confidence: null,
      reason: null,
      status: "FAILED",
      imageAvailable: Boolean(imageUrl),
      model: classificationModel(env) || null,
      source: "kimi-vision",
      errorMessage: message,
    });
    return {
      ok: false as const,
      error: message,
      suggestion: {
        productCode: product.product_code,
        status: "FAILED" as const,
        source: "kimi-vision" as const,
        imageAvailable: Boolean(imageUrl),
      },
    };
  }
}

async function handleClassificationQueue(request: Request, env: WorkerEnv) {
  const url = new URL(request.url);
  const limit = normaliseLimit(url.searchParams.get("limit"), 50, 50);
  const force = url.searchParams.get("force") === "1";
  const perCategory = Math.max(1, Math.floor(limit / catalogCategories.length));
  const selected = new Map<string, ProductRow>();
  for (const category of catalogCategories.map((item) => item.value)) {
    const { results = [] } = await d1All<ProductRow>(
      env,
      { endpoint: "/admin/classification/queue", label: "classification_queue_by_category", limit: perCategory },
      `SELECT p.*
       FROM products p
       LEFT JOIN product_classification_suggestions s ON s.product_id = p.id
       WHERE p.status = 'active' AND p.category = ?
         AND (? = 1 OR s.product_id IS NULL OR s.status = 'FAILED')
       ORDER BY RANDOM() LIMIT ?`,
      [category, force ? 1 : 0, perCategory],
    );
    for (const product of results) selected.set(product.product_code, product);
  }
  if (selected.size < limit) {
    const { results = [] } = await d1All<ProductRow>(
      env,
      { endpoint: "/admin/classification/queue", label: "classification_queue_fill", limit },
      `SELECT p.*
       FROM products p
       LEFT JOIN product_classification_suggestions s ON s.product_id = p.id
       WHERE p.status = 'active'
         AND (? = 1 OR s.product_id IS NULL OR s.status = 'FAILED')
       ORDER BY RANDOM() LIMIT ?`,
      [force ? 1 : 0, limit],
    );
    for (const product of results) {
      if (selected.size >= limit) break;
      selected.set(product.product_code, product);
    }
  }
  const products = Array.from(selected.values()).slice(0, limit);
  const images = await imagesForProducts(env, "/admin/classification/queue", products.map((product) => product.product_code));
  return jsonResponse(request, {
    limit,
    products: products.map((product) => ({
      ...mapProduct(product),
      imageUrl: classificationImageUrl(images.get(product.product_code)),
    })),
  });
}

async function handleClassificationSummary(request: Request, env: WorkerEnv) {
  const { results = [] } = await d1All<{ status: ClassificationStatus; classification_source: ClassificationSource; count: number }>(
    env,
    { endpoint: "/admin/classification/summary", label: "classification_summary" },
    "SELECT status, classification_source, COUNT(*) AS count FROM product_classification_suggestions GROUP BY status, classification_source",
  );
  const counts = { READY: 0, REVIEW: 0, UNKNOWN: 0, FAILED: 0 } as Record<ClassificationStatus, number>;
  const sourceCounts: Record<Exclude<ClassificationSource, null>, number> = { "title-rule": 0, deepseek: 0, "needs-vision": 0, "kimi-vision": 0 };
  for (const row of results) {
    if (row.status in counts && !(row.status === "REVIEW" && row.classification_source === "needs-vision")) counts[row.status] += Number(row.count) || 0;
    if (row.classification_source && row.classification_source in sourceCounts) sourceCounts[row.classification_source] += Number(row.count) || 0;
  }
  const aggregate = await d1First<{ average_confidence: number | null; parent_changed_count: number }>(
    env,
    { endpoint: "/admin/classification/summary", label: "classification_summary_aggregate" },
    `SELECT AVG(confidence) AS average_confidence,
            SUM(CASE WHEN old_category IS NOT NULL AND suggested_category IS NOT NULL AND old_category != suggested_category THEN 1 ELSE 0 END) AS parent_changed_count
     FROM product_classification_suggestions`,
  );
  const { results: subcategories = [] } = await d1All<{ subcategory: string; count: number }>(
    env,
    { endpoint: "/admin/classification/summary", label: "classification_summary_subcategories" },
    `SELECT suggested_subcategory AS subcategory, COUNT(*) AS count
     FROM product_classification_suggestions
     WHERE suggested_subcategory IS NOT NULL
     GROUP BY suggested_subcategory ORDER BY suggested_subcategory`,
  );
  return jsonResponse(request, {
    counts,
    averageConfidence: aggregate?.average_confidence === null || aggregate?.average_confidence === undefined ? null : Number(aggregate.average_confidence),
    parentChangedCount: Number(aggregate?.parent_changed_count || 0),
    subcategoryCounts: subcategories.map((row) => ({ subcategory: row.subcategory, count: Number(row.count) || 0 })),
    workflow: {
      total: Object.values(sourceCounts).reduce((sum, value) => sum + value, 0),
      titleRule: sourceCounts["title-rule"],
      deepseek: sourceCounts.deepseek,
      needsVision: sourceCounts["needs-vision"],
      failed: counts.FAILED,
    },
    sourceCounts,
    deepseekConfigured: Boolean(cleanText(env.DEEPSEEK_API_KEY, 300) && deepSeekModel(env)),
    kimiConfigured: Boolean(cleanText(env.KIMI_API_KEY, 300) && classificationModel(env)),
  });
}

async function handleClassificationSuggestions(request: Request, env: WorkerEnv) {
  const url = new URL(request.url);
  const status = cleanText(url.searchParams.get("status"), 20);
  const allowed = new Set<ClassificationStatus | "NEEDS_VISION" | "">(["", "READY", "REVIEW", "UNKNOWN", "FAILED", "NEEDS_VISION"]);
  const filter = allowed.has(status as ClassificationStatus | "NEEDS_VISION" | "") && status
    ? status === "NEEDS_VISION" ? "WHERE s.classification_source = ?" : status === "REVIEW" ? "WHERE s.status = ? AND (s.classification_source IS NULL OR s.classification_source != 'needs-vision')" : "WHERE s.status = ?"
    : "";
  const values: D1Value[] = filter ? [status === "NEEDS_VISION" ? "needs-vision" : status] : [];
  const limit = normaliseLimit(url.searchParams.get("limit"), 50, 100);
  const { results = [] } = await d1All<ClassificationProductRow>(
    env,
    { endpoint: "/admin/classification/suggestions", label: "classification_suggestions", limit },
    `SELECT p.*, s.old_category, s.old_subcategory,
            s.suggested_category, s.suggested_subcategory, s.confidence,
            s.reason, s.status AS suggestion_status, s.image_available,
            s.model, s.classification_source, s.error_message, s.updated_at, i.image_url
     FROM product_classification_suggestions s
     INNER JOIN products p ON p.id = s.product_id
     LEFT JOIN product_images i ON i.id = (
       SELECT id FROM product_images WHERE product_code = p.product_code ORDER BY position, id LIMIT 1
     )
     ${filter}
     ORDER BY s.updated_at DESC, s.id DESC LIMIT ?`,
    [...values, limit],
  );
  return jsonResponse(request, {
    suggestions: results.map((row) => ({
      productCode: row.product_code,
      slug: row.slug,
      title: row.title,
      imageUrl: row.image_url || null,
      oldCategory: row.old_category,
      oldSubcategory: row.old_subcategory,
      suggestedCategory: row.suggested_category,
      suggestedSubcategory: row.suggested_subcategory,
      confidence: row.confidence,
      reason: row.reason,
      status: row.classification_source === "needs-vision" ? "NEEDS_VISION" : row.suggestion_status,
      source: row.classification_source || (row.model ? "kimi-vision" : null),
      imageAvailable: Boolean(row.image_available),
      model: row.model,
      errorMessage: row.error_message,
      updatedAt: row.updated_at,
    })),
  });
}

async function handleVisionClassificationScanOne(request: Request, env: WorkerEnv) {
  const body = await readBoundedJson(request);
  const productCode = isRecord(body) ? cleanText(body.productCode, 120).toUpperCase() : "";
  if (!productCode) return jsonResponse(request, { error: "商品编号无效" }, 400);
  if (!cleanText(env.KIMI_API_KEY, 300) || !classificationModel(env)) {
    return jsonResponse(request, { error: "KIMI_API_KEY 和 KIMI_MODEL 尚未配置" }, 503);
  }
  const product = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/classification/scan-one-vision", label: "classification_product", limit: 1 },
    "SELECT * FROM products WHERE product_code = ? LIMIT 1",
    [productCode],
  );
  if (!product) return jsonResponse(request, { error: "未找到商品" }, 404);
  const images = await imagesForProducts(env, "/admin/classification/scan-one-vision", [productCode]);
  const imageUrl = classificationImageUrl(images.get(productCode));
  try {
    const kimiImage = imageUrl ? await imageAsDataUrl(imageUrl) : null;
    const { parsed, model } = await callKimiClassification(env, product.title, kimiImage);
    const status = classificationStatus({ result: parsed, oldCategory: product.category, imageAvailable: Boolean(imageUrl), title: product.title });
    await saveClassificationSuggestion(env, product, {
      suggestedCategory: parsed.category,
      suggestedSubcategory: parsed.subcategory,
      confidence: parsed.confidence,
      reason: parsed.reason,
      status,
      imageAvailable: Boolean(imageUrl),
      model,
      source: "kimi-vision",
    });
    return jsonResponse(request, { suggestion: { productCode, status, category: parsed.category, subcategory: parsed.subcategory, confidence: parsed.confidence, reason: parsed.reason, imageAvailable: Boolean(imageUrl) } });
  } catch (error) {
    const message = safeKimiError(error);
    await saveClassificationSuggestion(env, product, {
      suggestedCategory: null,
      suggestedSubcategory: null,
      confidence: null,
      reason: null,
      status: "FAILED",
      imageAvailable: Boolean(imageUrl),
      model: classificationModel(env) || null,
      source: "kimi-vision",
      errorMessage: message,
    });
    return jsonResponse(request, { error: message, suggestion: { productCode, status: "FAILED", imageAvailable: Boolean(imageUrl) } }, 502);
  }
}

async function handleClassificationScanOne(request: Request, env: WorkerEnv) {
  const body = await readBoundedJson(request);
  const productCode = isRecord(body) ? cleanText(body.productCode, 120).toUpperCase() : "";
  if (!productCode) return jsonResponse(request, { error: "商品编号无效" }, 400);
  const product = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/classification/scan-one", label: "classification_product", limit: 1 },
    "SELECT * FROM products WHERE product_code = ? LIMIT 1",
    [productCode],
  );
  if (!product) return jsonResponse(request, { error: "未找到商品" }, 404);

  if (isUnsupportedTitle(product.title)) {
    await saveClassificationSuggestion(env, product, {
      suggestedCategory: null,
      suggestedSubcategory: null,
      confidence: null,
      reason: UNSUPPORTED_TAXONOMY_REASON,
      status: "REVIEW",
      imageAvailable: false,
      model: "title-rule",
      source: "title-rule",
    });
    return jsonResponse(request, { suggestion: { productCode, status: "REVIEW", source: "title-rule", category: null, subcategory: null, reason: UNSUPPORTED_TAXONOMY_REASON, imageAvailable: false } });
  }

  const rule = classifyByTitleRules(product.title);
  if (rule && isValidCatalogClassification(rule.category, rule.subcategory)) {
    await saveClassificationSuggestion(env, product, {
      suggestedCategory: rule.category,
      suggestedSubcategory: rule.subcategory,
      confidence: 1,
      reason: rule.reason,
      status: "READY",
      imageAvailable: false,
      model: "title-rule",
      source: "title-rule",
    });
    return jsonResponse(request, { suggestion: { productCode, status: "READY", source: "title-rule", category: rule.category, subcategory: rule.subcategory, confidence: 1, reason: rule.reason, imageAvailable: false } });
  }

  if (!cleanText(env.DEEPSEEK_API_KEY, 300) || !deepSeekModel(env)) {
    return jsonResponse(request, { error: "DEEPSEEK_API_KEY 和 DEEPSEEK_MODEL 尚未配置" }, 503);
  }
  try {
    const { parsed, model } = await callDeepSeekClassification(env, product.title);
    if (deepSeekNeedsVision(product.title, parsed)) {
      const fallback = await runKimiFallback(env, product);
      if (!fallback.ok) {
        return jsonResponse(request, { error: fallback.error, suggestion: fallback.suggestion }, 502);
      }
      return jsonResponse(request, { suggestion: fallback.suggestion });
    }
    const status: ClassificationStatus = "READY";
    const source: ClassificationSource = "deepseek";
    await saveClassificationSuggestion(env, product, {
      suggestedCategory: parsed.category,
      suggestedSubcategory: parsed.subcategory,
      confidence: parsed.confidence,
      reason: parsed.reason,
      status,
      imageAvailable: false,
      model,
      source,
    });
    return jsonResponse(request, {
      suggestion: {
        productCode,
        status,
        source,
        category: parsed.category,
        subcategory: parsed.subcategory,
        confidence: parsed.confidence,
        reason: parsed.reason,
        imageAvailable: false,
      },
    });
  } catch (error) {
    const message = safeKimiError(error);
    if (/JSON 不符合分类格式/i.test(message)) {
      const fallback = await runKimiFallback(env, product);
      if (!fallback.ok) {
        return jsonResponse(request, { error: fallback.error, suggestion: fallback.suggestion }, 502);
      }
      return jsonResponse(request, { suggestion: fallback.suggestion });
    }
    await saveClassificationSuggestion(env, product, {
      suggestedCategory: null,
      suggestedSubcategory: null,
      confidence: null,
      reason: null,
      status: "FAILED",
      imageAvailable: false,
      model: deepSeekModel(env) || null,
      source: "deepseek",
      errorMessage: message,
    });
    return jsonResponse(request, { error: message, suggestion: { productCode, status: "FAILED", source: "deepseek", imageAvailable: false } }, 502);
  }
}

const COMPLETE_PRODUCT_CODE_RE = /^CNF-[A-Z0-9]{8,}-[0-9]{3,}$/i;

async function adminProductSinglePayload(env: WorkerEnv, endpoint: string, product: ProductRow) {
  const [images, options] = await Promise.all([
    imagesForProducts(env, endpoint, [product.product_code]),
    optionsForProducts(env, endpoint, [product.product_code]),
  ]);
  return {
    ...mapProduct(product),
    images: images.get(product.product_code) ?? [],
    options: options.get(product.product_code) ?? [],
  };
}

async function handleAdminProductByIdGet(request: Request, env: WorkerEnv, productId: number) {
  const product = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/products/by-id/:id", label: "admin_product_by_id", limit: 1, offset: 0 },
    "SELECT * FROM products WHERE id = ? LIMIT 1",
    [productId],
  );
  if (!product) return jsonResponse(request, { error: "未找到商品" }, 404);
  return jsonResponse(request, {
    product: await adminProductSinglePayload(env, "/admin/products/by-id/:id", product),
  });
}

async function handleAdminProductByCodeGet(request: Request, env: WorkerEnv, productCode: string) {
  const normalizedCode = cleanText(productCode, 80).toUpperCase();
  if (!normalizedCode) return jsonResponse(request, { error: "商品编号无效" }, 400);
  const product = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/products/by-code/:product_code", label: "admin_product_by_code", limit: 1, offset: 0 },
    "SELECT * FROM products WHERE product_code = ? LIMIT 1",
    [normalizedCode],
  );
  if (!product) return jsonResponse(request, { error: "未找到商品" }, 404);
  return jsonResponse(request, {
    product: await adminProductSinglePayload(env, "/admin/products/by-code/:product_code", product),
  });
}

async function handleAdminProducts(request: Request, env: WorkerEnv) {
  const url = new URL(request.url);
  const q = cleanText(url.searchParams.get("q"), 100);
  const exactIdParam = cleanText(url.searchParams.get("id"), 20);
  const exactCodeParam = cleanText(url.searchParams.get("product_code"), 80);
  const exactMode = url.searchParams.get("exact") === "1";
  const status = url.searchParams.get("status") === "all" ? "all" : "active";
  const page = normalisePage(url.searchParams.get("page"));
  const limit = normaliseLimit(url.searchParams.get("limit"), 24, 100);
  const offset = (page - 1) * limit;
  const subcategories = Object.entries(catalogSubcategories).flatMap(([category, values]) =>
    values.map(({ value }) => ({ category, subcategory: value })),
  );

  // V4.1.3 P0 Fast Path: exact PK (id) or UNIQUE (product_code) lookup avoids
  // full-table LIKE scans and redundant COUNT(*) scans (10,217 rows_read -> 1 row_read).
  const lookupExactId = exactIdParam && /^\d+$/.test(exactIdParam)
    ? Number(exactIdParam)
    : exactMode && /^\d+$/.test(q)
      ? Number(q)
      : null;
  if (lookupExactId !== null) {
    const product = await d1First<ProductRow>(
      env,
      { endpoint: "/admin/products", label: "admin_products_exact_id", limit: 1, offset: 0 },
      status === "all"
        ? "SELECT * FROM products WHERE id = ? LIMIT 1"
        : "SELECT * FROM products WHERE id = ? AND status = ? LIMIT 1",
      status === "all" ? [lookupExactId] : [lookupExactId, status],
    );
    const products = product && page === 1
      ? [await adminProductSinglePayload(env, "/admin/products", product)]
      : [];
    const total = product ? 1 : 0;
    return jsonResponse(request, {
      products,
      total,
      page,
      limit,
      totalPages: total > 0 ? 1 : 0,
      categories: catalogCategories.map(({ value }) => value),
      subcategories,
    });
  }

  const lookupExactCode = exactCodeParam
    ? exactCodeParam.toUpperCase()
    : (exactMode && q) || COMPLETE_PRODUCT_CODE_RE.test(q)
      ? q.toUpperCase()
      : null;
  if (lookupExactCode) {
    const product = await d1First<ProductRow>(
      env,
      { endpoint: "/admin/products", label: "admin_products_exact_code", limit: 1, offset: 0 },
      status === "all"
        ? "SELECT * FROM products WHERE product_code = ? LIMIT 1"
        : "SELECT * FROM products WHERE product_code = ? AND status = ? LIMIT 1",
      status === "all" ? [lookupExactCode] : [lookupExactCode, status],
    );
    if (product || exactMode || exactCodeParam) {
      const products = product && page === 1
        ? [await adminProductSinglePayload(env, "/admin/products", product)]
        : [];
      const total = product ? 1 : 0;
      return jsonResponse(request, {
        products,
        total,
        page,
        limit,
        totalPages: total > 0 ? 1 : 0,
        categories: catalogCategories.map(({ value }) => value),
        subcategories,
      });
    }
    // If an auto-detected code returned 0 exact matches, gracefully fall through
    // to fuzzy LIKE search so partial/unusual queries preserve identical semantics.
  }

  const values: D1Value[] = [];
  const clauses = status === "all" ? [] : ["status = ?"];
  if (status !== "all") values.push(status);
  if (q) {
    clauses.push("(CAST(id AS TEXT) LIKE ? COLLATE NOCASE OR product_code LIKE ? COLLATE NOCASE OR title LIKE ? COLLATE NOCASE OR brand LIKE ? COLLATE NOCASE)");
    const term = `%${q}%`;
    values.push(term, term, term, term);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const [productResult, countResult] = await Promise.all([
    d1All<ProductRow>(
      env,
      { endpoint: "/admin/products", label: "admin_products_search", limit, offset },
      `SELECT * FROM products ${where} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?`,
      [...values, limit, offset],
    ),
    d1First<{ total: number }>(
      env,
      { endpoint: "/admin/products", label: "admin_products_search_count", limit, offset },
      `SELECT COUNT(*) AS total FROM products ${where}`,
      values,
    ),
  ]);
  const results = productResult.results || [];
  const codes = results.map((product) => product.product_code);
  const [images, options] = await Promise.all([
    imagesForProducts(env, "/admin/products", codes),
    optionsForProducts(env, "/admin/products", codes),
  ]);
  const total = Number(countResult?.total || 0);
  return jsonResponse(request, {
    products: results.map((product) => ({
      ...mapProduct(product),
      images: images.get(product.product_code) ?? [],
      options: options.get(product.product_code) ?? [],
    })),
    total,
    page,
    limit,
    totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
    categories: catalogCategories.map(({ value }) => value),
    subcategories,
  });
}

type CachedDuplicateGroupSummary = {
  key: string;
  title: string;
  count: number;
  kind: "exact" | "normalized";
  rawTitles: string[];
  productIds: Array<number | string>;
  productCodes: string[];
};

type CachedDuplicateIndex = {
  totalProducts: number;
  duplicateGroupCount: number;
  exactDuplicateGroupCount: number;
  normalizedVariantGroupCount: number;
  affectedProductCount: number;
  groups: CachedDuplicateGroupSummary[];
};

async function adminProductRows(env: WorkerEnv, endpoint: string, status: string) {
  const clause = status === "all" ? "" : " WHERE status = ?";
  const { results = [] } = await d1All<ProductRow>(
    env,
    { endpoint, label: "admin_duplicate_product_titles", limit: 10_000, offset: 0 },
    `SELECT id, product_code, slug, title, category, subcategory, brand, price_gbp, status, updated_at FROM products${clause} ORDER BY id`,
    status === "all" ? [] : ["active"],
  );
  return results;
}

async function loadAdminDuplicateIndex(
  env: WorkerEnv,
  ctx: ExecutionContext | undefined,
  endpoint: string,
  status: "active" | "all",
): Promise<CachedDuplicateIndex> {
  const edgeCache = supportsSitemapStateCoordination(env) ? getDefaultEdgeCache() : null;
  let cacheKey: Request | null = null;
  if (edgeCache) {
    const version = await catalogDataVersion(env, endpoint).catch(() => null);
    if (version) {
      cacheKey = new Request(
        `https://admin-duplicates-${CATALOG_CACHE_NAMESPACE}.internal/?status=${status}&cv=${encodeURIComponent(version)}`,
        { method: "GET" },
      );
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        return await cached.json() as CachedDuplicateIndex;
      }
    }
  }

  const clause = status === "all" ? "" : " WHERE status = ?";
  const { results: rows = [] } = await d1All<Pick<ProductRow, "id" | "product_code" | "title">>(
    env,
    { endpoint, label: "admin_duplicate_product_titles", limit: 50_000, offset: 0 },
    `SELECT id, product_code, title FROM products${clause} ORDER BY id`,
    status === "all" ? [] : ["active"],
  );
  const groups = buildDuplicateTitleGroups(rows);
  const exactDuplicateGroupCount = countExactTitleGroups(rows);
  const indexData: CachedDuplicateIndex = {
    totalProducts: rows.length,
    duplicateGroupCount: groups.length,
    exactDuplicateGroupCount,
    normalizedVariantGroupCount: groups.filter((group) => group.kind === "normalized").length,
    affectedProductCount: new Set(groups.flatMap((group) => group.productIds)).size,
    groups: groups.map((group) => ({
      key: group.key,
      title: group.title,
      count: group.count,
      kind: group.kind,
      rawTitles: group.rawTitles,
      productIds: group.productIds,
      productCodes: group.productCodes,
    })),
  };

  if (edgeCache && cacheKey) {
    const resp = Response.json(indexData, { headers: { "Cache-Control": "public, max-age=300" } });
    if (typeof ctx?.waitUntil === "function") ctx.waitUntil(edgeCache.put(cacheKey, resp));
  }
  return indexData;
}

async function handleAdminDuplicateGroups(request: Request, env: WorkerEnv, ctx?: ExecutionContext) {
  const url = new URL(request.url);
  const status = url.searchParams.get("status") === "all" ? "all" : "active";
  const page = normalisePage(url.searchParams.get("page"));
  const limit = normaliseLimit(url.searchParams.get("limit"), 24, 100);
  const query = cleanText(url.searchParams.get("q"), 100);
  const queryKey = normalizeProductTitle(query);
  const indexData = await loadAdminDuplicateIndex(env, ctx, "/admin/products/duplicates", status);
  const filtered = query
    ? indexData.groups.filter((group) => (queryKey ? group.key.includes(queryKey) : false)
      || group.rawTitles.some((title) => title.toLocaleLowerCase("en").includes(query.toLocaleLowerCase("en")))
      || group.productIds.some((id) => String(id).includes(query))
      || group.productCodes.some((code) => code.toLocaleLowerCase("en").includes(query.toLocaleLowerCase("en"))))
    : indexData.groups;
  const totalPages = Math.ceil(filtered.length / limit);
  const safePage = Math.min(page, Math.max(totalPages, 1));
  const start = (safePage - 1) * limit;
  return jsonResponse(request, {
    totalProducts: indexData.totalProducts,
    duplicateGroupCount: indexData.duplicateGroupCount,
    exactDuplicateGroupCount: indexData.exactDuplicateGroupCount,
    normalizedVariantGroupCount: indexData.normalizedVariantGroupCount,
    affectedProductCount: indexData.affectedProductCount,
    filteredGroupCount: filtered.length,
    page: safePage,
    limit,
    totalPages,
    groups: filtered.slice(start, start + limit),
  });
}

async function handleAdminDuplicateItems(request: Request, env: WorkerEnv, ctx?: ExecutionContext) {
  const url = new URL(request.url);
  const key = cleanText(url.searchParams.get("key"), 240);
  if (!key || normalizeProductTitle(key) !== key) return jsonResponse(request, { error: "重复标题组标识无效。" }, 400);
  const status = url.searchParams.get("status") === "all" ? "all" : "active";
  const page = normalisePage(url.searchParams.get("page"));
  const limit = normaliseLimit(url.searchParams.get("limit"), 12, 24);

  let pageItems: ProductRow[] = [];
  let total = 0;
  let totalPages = 0;
  let safePage = 1;

  if (supportsSitemapStateCoordination(env)) {
    const indexData = await loadAdminDuplicateIndex(env, ctx, "/admin/products/duplicate-items", status);
    const matchedGroup = indexData.groups.find((group) => group.key === key);
    const memberIds = (matchedGroup?.productIds || [])
      .map((id) => Number(id))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
      .sort((a, b) => a - b);
    total = memberIds.length;
    totalPages = Math.ceil(total / limit);
    safePage = Math.min(page, Math.max(totalPages, 1));
    const pageIds = memberIds.slice((safePage - 1) * limit, safePage * limit);
    if (pageIds.length > 0) {
      const placeholders = pageIds.map(() => "?").join(", ");
      const { results = [] } = await d1All<ProductRow>(
        env,
        { endpoint: "/admin/products/duplicate-items", label: "admin_duplicate_items_by_pk", limit: pageIds.length, offset: 0 },
        `SELECT id, product_code, slug, title, category, subcategory, brand, price_gbp, status, updated_at
         FROM products
         WHERE id IN (${placeholders})
         ORDER BY id ASC`,
        pageIds,
      );
      pageItems = results;
    }
  } else {
    const rows = await adminProductRows(env, "/admin/products/duplicate-items", status);
    const items = rows.filter((product) => normalizeProductTitle(product.title) === key)
      .sort((a, b) => Number(a.id) - Number(b.id));
    total = items.length;
    totalPages = Math.ceil(total / limit);
    safePage = Math.min(page, Math.max(totalPages, 1));
    pageItems = items.slice((safePage - 1) * limit, safePage * limit);
  }

  const codes = pageItems.map((product) => product.product_code);
  const [images, options] = await Promise.all([
    imagesForProducts(env, "/admin/products/duplicate-items", codes),
    optionsForProducts(env, "/admin/products/duplicate-items", codes),
  ]);
  return jsonResponse(request, {
    total,
    page: safePage,
    limit,
    totalPages,
    products: pageItems.map((product) => ({
      ...mapProduct(product),
      images: images.get(product.product_code) ?? [],
      options: options.get(product.product_code) ?? [],
    })),
  });
}

function normalizeMultilineText(value: unknown, maxLength = 12_000): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").trim().slice(0, maxLength);
}

function formatSqliteUtcTimestamp(date = new Date()): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}.${pad(date.getUTCMilliseconds(), 3)}`;
}

function parseUtcTimestampMs(value?: string | null): number {
  if (!value) return Number.NaN;
  const trimmed = value.trim();
  if (!trimmed) return Number.NaN;
  const iso = trimmed.includes("T") ? (trimmed.endsWith("Z") ? trimmed : `${trimmed}Z`) : `${trimmed.replace(" ", "T")}Z`;
  return Date.parse(iso);
}

/**
 * Generates a strictly unified SQLite UTC timestamp ('YYYY-MM-DD HH:MM:SS.SSS')
 * that is guaranteed to advance past `previousUpdatedAt` by at least 1 ms when
 * rapid consecutive writes occur within the same millisecond.
 */
function nextProductUpdatedAt(previousUpdatedAt?: string | null, nowMs = Date.now()): string {
  const prevMs = parseUtcTimestampMs(previousUpdatedAt);
  const nextMs = Number.isFinite(prevMs) && prevMs >= nowMs ? prevMs + 1 : nowMs;
  return formatSqliteUtcTimestamp(new Date(nextMs));
}

const PRODUCT_CONTENT_PATCH_ALLOWED_FIELDS = new Set([
  "productCode",
  "expectedTitle",
  "expectedUpdatedAt",
  "expectedDescription",
  "title",
  "description",
  "idempotencyKey",
]);

async function handleAdminProductTitleUpdate(request: Request, env: WorkerEnv, productId: number) {
  const body = await readBoundedJson(request);
  if (!isRecord(body)) return jsonResponse(request, { error: "商品数据无效。" }, 400);
  if (Object.keys(body).some((key) => !PRODUCT_CONTENT_PATCH_ALLOWED_FIELDS.has(key))) {
    return jsonResponse(request, { error: "请求包含不允许修改的字段；本接口仅允许更新标题与商品详情。" }, 400);
  }
  const code = cleanText(body.productCode, 80);
  const expectedTitle = cleanText(body.expectedTitle, 240);
  const expectedUpdatedAt = cleanText(body.expectedUpdatedAt, 40);
  const title = cleanText(body.title, 240);
  const hasDescription = Object.prototype.hasOwnProperty.call(body, "description") && body.description !== undefined;
  const hasExpectedDescription =
    Object.prototype.hasOwnProperty.call(body, "expectedDescription") && body.expectedDescription !== undefined;
  const hasIdempotencyKey =
    Object.prototype.hasOwnProperty.call(body, "idempotencyKey") && body.idempotencyKey !== undefined && body.idempotencyKey !== "";

  if (hasDescription && typeof body.description !== "string") {
    return jsonResponse(request, { error: "商品详情格式无效。" }, 400);
  }
  if (hasExpectedDescription && body.expectedDescription !== null && typeof body.expectedDescription !== "string") {
    return jsonResponse(request, { error: "原商品详情快照格式无效。" }, 400);
  }
  if (hasIdempotencyKey && typeof body.idempotencyKey !== "string") {
    return jsonResponse(request, { error: "幂等请求标识格式无效。" }, 400);
  }

  const description = hasDescription ? normalizeMultilineText(body.description, 12_000) : undefined;
  const expectedDescription = hasExpectedDescription
    ? normalizeMultilineText(body.expectedDescription ?? "", 12_000)
    : undefined;
  const idempotencyKey = hasIdempotencyKey ? cleanText(body.idempotencyKey, 120) : "";

  if (!code || !expectedTitle || !expectedUpdatedAt || !title) {
    return jsonResponse(request, { error: "商品编号、当前版本及新标题均为必填。" }, 400);
  }
  if (hasDescription && !description) {
    return jsonResponse(request, { error: "商品详情不能为空。" }, 400);
  }

  const supportsContentEvents = typeof env.DB.batch === "function";

  // Idempotency check: prevent duplicate updates on network retries or double clicks.
  if (idempotencyKey && supportsContentEvents) {
    const prior = await d1First<{
      event_id: string;
      product_id: number;
      product_code: string;
      new_title: string;
      new_description: string | null;
      status: string;
    }>(
      env,
      { endpoint: "/admin/products/by-id/:id", label: "admin_product_content_idempotency_lookup", limit: 1, offset: 0 },
      "SELECT event_id, product_id, product_code, new_title, new_description, status FROM product_content_change_events WHERE idempotency_key = ? LIMIT 1",
      [idempotencyKey],
    );
    if (prior) {
      const sameTarget =
        Number(prior.product_id) === productId &&
        prior.product_code === code &&
        prior.new_title === title &&
        (!hasDescription || normalizeMultilineText(prior.new_description ?? "", 12_000) === description);
      if (prior.status === "applied" && sameTarget) {
        const current = await d1First<ProductRow>(
          env,
          { endpoint: "/admin/products/by-id/:id", label: "admin_product_content_idempotent_read", limit: 1, offset: 0 },
          "SELECT * FROM products WHERE id = ? AND product_code = ? LIMIT 1",
          [productId, code],
        );
        return jsonResponse(request, {
          product: current ? mapProduct(current) : null,
          eventId: prior.event_id,
          idempotentReplay: true,
          changed: false,
          updatedFields: hasDescription ? ["title", "description"] : ["title"],
        });
      }
      if (prior.status === "pending") {
        return jsonResponse(request, { error: "相同请求正在处理中，请稍后刷新商品状态。" }, 409);
      }
      return jsonResponse(request, { error: "重复请求标识与原提交内容不一致，已拒绝重复写入。" }, 409);
    }
  }

  const existing = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/products/by-id/:id", label: "admin_product_title_before_update", limit: 1, offset: 0 },
    "SELECT * FROM products WHERE id = ? AND product_code = ? LIMIT 1",
    [productId, code],
  );
  if (!existing) return jsonResponse(request, { error: "指定商品不存在。" }, 404);
  if (existing.title !== expectedTitle || existing.updated_at !== expectedUpdatedAt) {
    return jsonResponse(request, { error: "商品已被其他管理员修改，请刷新后重试。" }, 409);
  }
  const existingDescriptionRaw = existing.description ?? "";
  const existingDescriptionNorm = normalizeMultilineText(existingDescriptionRaw, 12_000);
  if (hasExpectedDescription && existingDescriptionNorm !== expectedDescription) {
    return jsonResponse(request, { error: "商品详情已被其他管理员修改，请刷新后重试。" }, 409);
  }

  const nextDescription = hasDescription ? description! : existingDescriptionRaw;
  const titleChanged = existing.title !== title;
  const descriptionChanged = hasDescription && existingDescriptionNorm !== description!;
  if (!titleChanged && !descriptionChanged) {
    return jsonResponse(request, {
      product: mapProduct(existing),
      unchanged: true,
      changed: false,
      updatedFields: [],
    });
  }

  // Legacy single-statement path for title-only callers when DB.batch is unavailable (e.g. legacy unit mocks).
  if (!hasDescription && !hasExpectedDescription && !idempotencyKey && !supportsContentEvents) {
    const result = await d1Run(
      env,
      { endpoint: "/admin/products/by-id/:id", label: "admin_product_title_update" },
      `UPDATE products SET title = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
       WHERE id = ? AND product_code = ? AND title = ? AND updated_at = ?`,
      [title, productId, code, expectedTitle, expectedUpdatedAt],
    );
    if (!result.meta.changes) return jsonResponse(request, { error: "商品内容已发生变化，请刷新后重试。" }, 409);
    const updated = await d1First<ProductRow>(
      env,
      { endpoint: "/admin/products/by-id/:id", label: "admin_product_title_after_update", limit: 1, offset: 0 },
      "SELECT * FROM products WHERE id = ? AND product_code = ? LIMIT 1",
      [productId, code],
    );
    return jsonResponse(request, { product: updated ? mapProduct(updated) : null });
  }

  // Atomic batch: record rollback snapshot + update title & description in ONE SQL UPDATE + confirm audit status.
  const eventId = crypto.randomUUID();
  const appliedAt = nextProductUpdatedAt(existing.updated_at);
  const createdAt = new Date().toISOString();
  const updateSql = hasDescription
    ? `UPDATE products SET title = ?, description = ?, updated_at = ?
       WHERE id = ? AND product_code = ? AND title = ? AND COALESCE(description, '') = ? AND updated_at = ?`
    : `UPDATE products SET title = ?, updated_at = ?
       WHERE id = ? AND product_code = ? AND title = ? AND updated_at = ?`;
  const updateBindings = hasDescription
    ? [title, nextDescription, appliedAt, productId, code, expectedTitle, existingDescriptionRaw, expectedUpdatedAt]
    : [title, appliedAt, productId, code, expectedTitle, expectedUpdatedAt];

  const confirmSql = hasDescription
    ? `UPDATE product_content_change_events SET status = 'applied'
       WHERE event_id = ? AND status = 'pending'
         AND EXISTS (SELECT 1 FROM products WHERE id = ? AND product_code = ? AND title = ? AND COALESCE(description, '') = ? AND updated_at = ?)`
    : `UPDATE product_content_change_events SET status = 'applied'
       WHERE event_id = ? AND status = 'pending'
         AND EXISTS (SELECT 1 FROM products WHERE id = ? AND product_code = ? AND title = ? AND updated_at = ?)`;
  const confirmBindings = hasDescription
    ? [eventId, productId, code, title, nextDescription, appliedAt]
    : [eventId, productId, code, title, appliedAt];

  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO product_content_change_events
        (event_id, idempotency_key, product_id, product_code, slug, old_title, old_description, new_title, new_description, old_updated_at, applied_updated_at, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).bind(
      eventId,
      idempotencyKey || null,
      existing.id,
      existing.product_code,
      existing.slug,
      existing.title,
      existing.description,
      title,
      nextDescription,
      existing.updated_at,
      appliedAt,
      createdAt,
    ),
    env.DB.prepare(updateSql).bind(...updateBindings),
    env.DB.prepare(confirmSql).bind(...confirmBindings),
  ]);

  if (!Number(results[1]?.meta?.changes || 0)) {
    await d1Run(
      env,
      { endpoint: "/admin/products/by-id/:id", label: "admin_product_content_update_conflict" },
      "UPDATE product_content_change_events SET status = 'conflict' WHERE event_id = ? AND status = 'pending'",
      [eventId],
    );
    return jsonResponse(request, { error: "商品内容已发生变化，请刷新后重试。" }, 409);
  }
  if (!Number(results[2]?.meta?.changes || 0)) {
    return jsonResponse(request, { error: "商品已更新，但审计回滚记录未能确认；请核查事件表。", eventId }, 500);
  }

  // Mandatory post-write readback verification before returning success.
  const updated = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/products/by-id/:id", label: "admin_product_title_after_update", limit: 1, offset: 0 },
    "SELECT * FROM products WHERE id = ? AND product_code = ? LIMIT 1",
    [productId, code],
  );
  if (
    !updated ||
    updated.title !== title ||
    (hasDescription && normalizeMultilineText(updated.description ?? "", 12_000) !== description)
  ) {
    return jsonResponse(request, { error: "更新后回读验证失败，请核对商品状态。", eventId }, 500);
  }

  return jsonResponse(request, {
    product: mapProduct(updated),
    eventId,
    changed: true,
    updatedFields: hasDescription ? ["title", "description"] : ["title"],
  });
}

async function handleAdminProductContentRollback(request: Request, env: WorkerEnv, productId: number) {
  const body = await readBoundedJson(request);
  if (!isRecord(body) || Object.keys(body).some((key) => key !== "eventId")) {
    return jsonResponse(request, { error: "回滚请求无效。" }, 400);
  }
  const eventId = cleanText(body.eventId, 80);
  if (!eventId) return jsonResponse(request, { error: "回滚记录 ID 为必填。" }, 400);

  const event = await d1First<{
    event_id: string;
    product_code: string;
    old_title: string;
    old_description: string | null;
    new_title: string;
    new_description: string | null;
    applied_updated_at: string;
    status: string;
  }>(
    env,
    { endpoint: "/admin/products/by-id/:id/content/rollback", label: "content_rollback_event", limit: 1, offset: 0 },
    "SELECT event_id, product_code, old_title, old_description, new_title, new_description, applied_updated_at, status FROM product_content_change_events WHERE event_id = ? AND product_id = ? LIMIT 1",
    [eventId, productId],
  );
  if (!event) return jsonResponse(request, { error: "未找到该商品的内容变更记录。" }, 404);
  if (event.status !== "applied") return jsonResponse(request, { error: "该变更已回滚或处于冲突状态。" }, 409);

  const restoredAt = nextProductUpdatedAt(event.applied_updated_at);
  const rolledBackAt = new Date().toISOString();
  const result = await d1Run(
    env,
    { endpoint: "/admin/products/by-id/:id/content/rollback", label: "content_rollback" },
    `UPDATE products SET title = ?, description = ?, updated_at = ?
     WHERE id = ? AND product_code = ? AND title = ? AND COALESCE(description, '') = ? AND updated_at = ?`,
    [
      event.old_title,
      event.old_description,
      restoredAt,
      productId,
      event.product_code,
      event.new_title,
      event.new_description ?? "",
      event.applied_updated_at,
    ],
  );
  if (!result.meta.changes) {
    return jsonResponse(request, { error: "商品标题、详情或版本已再次变化；为避免覆盖他人修改，回滚已停止。" }, 409);
  }
  await d1Run(
    env,
    { endpoint: "/admin/products/by-id/:id/content/rollback", label: "content_rollback_mark" },
    "UPDATE product_content_change_events SET status = 'rolled_back', rolled_back_at = ? WHERE event_id = ? AND status = 'applied'",
    [rolledBackAt, eventId],
  );
  const restored = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/products/by-id/:id/content/rollback", label: "content_rollback_verify", limit: 1, offset: 0 },
    "SELECT * FROM products WHERE id = ? AND product_code = ? LIMIT 1",
    [productId, event.product_code],
  );
  return jsonResponse(request, { product: restored ? mapProduct(restored) : null, eventId, rolledBack: true });
}

async function handleAdminProductCategoryUpdate(request: Request, env: WorkerEnv, productId: number) {
  if(!isCatalogTaxonomyFrozen(catalogTaxonomyStatus)){
    return jsonResponse(request,{error:'当前分类标准尚未冻结；线上分类写入已锁定。',taxonomyVersion:catalogTaxonomyVersion},409);
  }
  const body=await readBoundedJson(request);
  if(!isRecord(body))return jsonResponse(request,{error:"分类数据无效。"},400);
  const allowed=new Set(["productCode","expectedTitle","expectedSlug","expectedUpdatedAt","expectedCategory","expectedSubcategory","category","subcategory","taxonomyVersion"]);
  if(Object.keys(body).some(key=>!allowed.has(key)))return jsonResponse(request,{error:"请求包含不允许的字段。"},400);
  const code=cleanText(body.productCode,80);const expectedTitle=cleanText(body.expectedTitle,240);const expectedSlug=cleanText(body.expectedSlug,220);
  const expectedUpdatedAt=cleanText(body.expectedUpdatedAt,40);const expectedCategory=cleanText(body.expectedCategory,80);
  const expectedSubcategory=body.expectedSubcategory===null?null:cleanText(body.expectedSubcategory,80);
  const category=cleanText(body.category,80);const subcategory=body.subcategory===null?null:cleanText(body.subcategory,80);
  if(!code||!expectedTitle||!expectedSlug||!expectedUpdatedAt||!expectedCategory||typeof body.taxonomyVersion!=="string"||!category||!subcategory){
    return jsonResponse(request,{error:"商品身份、当前分类、目标分类及标准版本均为必填。"},400);
  }
  if(body.taxonomyVersion!==catalogTaxonomyVersion)return jsonResponse(request,{error:"分类标准版本与当前服务端不一致，请刷新后重新预检。",expectedVersion:catalogTaxonomyVersion},409);
  const existing=await d1First<ProductRow>(env,{endpoint:"/admin/products/by-id/:id/category",label:"category_before_update",limit:1},
    "SELECT * FROM products WHERE id = ? AND product_code = ? LIMIT 1",[productId,code]);
  if(!existing)return jsonResponse(request,{error:"指定商品不存在。"},404);
  if(existing.status!=="active")return jsonResponse(request,{error:"商品已下架，不能修改分类。"},409);
  if(existing.title!==expectedTitle||existing.slug!==expectedSlug||existing.updated_at!==expectedUpdatedAt||existing.category!==expectedCategory||existing.subcategory!==expectedSubcategory){
    return jsonResponse(request,{error:"商品或原分类已被修改，请刷新后重新预检。"},409);
  }
  if(!isValidCatalogClassification(category,subcategory)||!canUpdateCatalogClassification(existing,{category,subcategory})){
    return jsonResponse(request,{error:"目标一级与二级分类不在当前候选标准中或父子关系无效。"},400);
  }
  if(existing.category===category&&existing.subcategory===subcategory)return jsonResponse(request,{product:mapProduct(existing),unchanged:true});
  const eventId=crypto.randomUUID();const appliedAt=nextProductUpdatedAt(existing.updated_at);
  const results=await env.DB.batch([
    env.DB.prepare(`INSERT INTO product_category_change_events
      (event_id,product_id,product_code,title,slug,old_category,old_subcategory,new_category,new_subcategory,taxonomy_version,status,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,'pending',?)`).bind(eventId,existing.id,existing.product_code,existing.title,existing.slug,existing.category,existing.subcategory,category,subcategory,catalogTaxonomyVersion,appliedAt),
    env.DB.prepare(`UPDATE products SET category = ?, subcategory = ?, updated_at = ?
      WHERE id = ? AND product_code = ? AND title = ? AND slug = ? AND status = 'active'
        AND category = ? AND subcategory IS ? AND updated_at = ?`).bind(category,subcategory,appliedAt,productId,code,expectedTitle,expectedSlug,expectedCategory,expectedSubcategory,expectedUpdatedAt),
    env.DB.prepare(`UPDATE product_category_change_events SET status='applied',applied_updated_at=? WHERE event_id=? AND status='pending'
      AND EXISTS (SELECT 1 FROM products WHERE id=? AND product_code=? AND category=? AND subcategory IS ? AND updated_at=?)`)
      .bind(appliedAt,eventId,productId,code,category,subcategory,appliedAt),
  ]);
  if(!Number(results[1]?.meta?.changes||0)){
    await d1Run(env,{endpoint:"/admin/products/by-id/:id/category",label:"category_update_conflict"},
      "UPDATE product_category_change_events SET status='conflict' WHERE event_id=? AND status='pending'",[eventId]);
    return jsonResponse(request,{error:"保存前商品状态发生变化；分类未覆盖。"},409);
  }
  if(!Number(results[2]?.meta?.changes||0))return jsonResponse(request,{error:"分类已更新，但审计记录未能确认；请停止批量操作并检查本地事件表。",eventId},500);
  const updated=await d1First<ProductRow>(env,{endpoint:"/admin/products/by-id/:id/category",label:"category_after_update",limit:1},
    "SELECT * FROM products WHERE id = ? AND product_code = ? LIMIT 1",[productId,code]);
  return jsonResponse(request,{product:updated?mapProduct(updated):null,eventId,changed:true,taxonomyVersion:catalogTaxonomyVersion});
}

async function handleAdminProductCategoryRollback(request: Request, env: WorkerEnv, productId: number) {
  const body=await readBoundedJson(request);
  if(!isRecord(body)||Object.keys(body).some(key=>!['eventId'].includes(key)))return jsonResponse(request,{error:"回滚请求无效。"},400);
  const eventId=cleanText(body.eventId,80);if(!eventId)return jsonResponse(request,{error:"回滚记录 ID 为必填。"},400);
  const event=await d1First<{event_id:string;product_code:string;title:string;slug:string;old_category:string;old_subcategory:string|null;new_category:string;new_subcategory:string|null;applied_updated_at:string;status:string}>(
    env,{endpoint:"/admin/products/by-id/:id/category/rollback",label:"category_rollback_event",limit:1},
    "SELECT event_id,product_code,title,slug,old_category,old_subcategory,new_category,new_subcategory,applied_updated_at,status FROM product_category_change_events WHERE event_id=? AND product_id=? LIMIT 1",[eventId,productId]);
  if(!event)return jsonResponse(request,{error:"未找到该商品的分类变更记录。"},404);
  if(event.status!=="applied")return jsonResponse(request,{error:"该变更已回滚或处于冲突状态。"},409);
  const stamp=nextProductUpdatedAt(event.applied_updated_at);
  const result=await d1Run(env,{endpoint:"/admin/products/by-id/:id/category/rollback",label:"category_rollback"},
    `UPDATE products SET category=?,subcategory=?,updated_at=? WHERE id=? AND product_code=? AND title=? AND slug=? AND status='active'
      AND category=? AND subcategory IS ? AND updated_at=?`,
    [event.old_category,event.old_subcategory,stamp,productId,event.product_code,event.title,event.slug,event.new_category,event.new_subcategory,event.applied_updated_at]);
  if(!result.meta.changes)return jsonResponse(request,{error:"商品分类或商品版本已再次变化；为避免覆盖他人修改，回滚已停止。"},409);
  await d1Run(env,{endpoint:"/admin/products/by-id/:id/category/rollback",label:"category_rollback_mark"},
    "UPDATE product_category_change_events SET status='rolled_back',rolled_back_at=? WHERE event_id=? AND status='applied'",[stamp,eventId]);
  const restored=await d1First<ProductRow>(env,{endpoint:"/admin/products/by-id/:id/category/rollback",label:"category_rollback_verify",limit:1},
    "SELECT * FROM products WHERE id=? AND product_code=? LIMIT 1",[productId,event.product_code]);
  return jsonResponse(request,{product:restored?mapProduct(restored):null,eventId,rolledBack:true});
}

async function handleAdminProductSoftDelete(request: Request, env: WorkerEnv, productId: number) {
  const body = await readBoundedJson(request);
  if (!isRecord(body)) return jsonResponse(request, { error: "商品数据无效。" }, 400);
  const code = cleanText(body.productCode, 80);
  const expectedTitle = cleanText(body.expectedTitle, 240);
  const expectedUpdatedAt = cleanText(body.expectedUpdatedAt, 40);
  if (!code || !expectedTitle || !expectedUpdatedAt) {
    return jsonResponse(request, { error: "商品编号及当前商品版本为必填。" }, 400);
  }
  const existing = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/products/by-id/:id", label: "admin_product_before_unpublish", limit: 1, offset: 0 },
    "SELECT * FROM products WHERE id = ? AND product_code = ? LIMIT 1",
    [productId, code],
  );
  if (!existing) return jsonResponse(request, { error: "指定商品不存在。" }, 404);
  if (existing.status !== "active") return jsonResponse(request, { error: "该商品已不是在售状态，请刷新后确认。" }, 409);
  if (existing.title !== expectedTitle || existing.updated_at !== expectedUpdatedAt) {
    return jsonResponse(request, { error: "商品已被其他管理员修改，请刷新后重试。" }, 409);
  }
  const unpublishStamp = nextProductUpdatedAt(existing.updated_at);
  const result = await d1Run(
    env,
    { endpoint: "/admin/products/by-id/:id", label: "admin_product_unpublish" },
    `UPDATE products SET status = 'inactive', updated_at = ?
     WHERE id = ? AND product_code = ? AND title = ? AND updated_at = ? AND status = 'active'`,
    [unpublishStamp, productId, code, expectedTitle, expectedUpdatedAt],
  );
  if (!result.meta.changes) return jsonResponse(request, { error: "商品状态已发生变化，请刷新后重试。" }, 409);
  const updated = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/products/by-id/:id", label: "admin_product_after_unpublish", limit: 1, offset: 0 },
    "SELECT * FROM products WHERE id = ? AND product_code = ? LIMIT 1",
    [productId, code],
  );
  return jsonResponse(request, { product: updated ? mapProduct(updated) : null, softDeleted: true });
}

async function handleAdminProductRestore(request: Request, env: WorkerEnv, productId: number) {
  const body = await readBoundedJson(request);
  if (!isRecord(body)) return jsonResponse(request, { error: "商品数据无效。" }, 400);
  const code = cleanText(body.productCode, 80);
  const expectedTitle = cleanText(body.expectedTitle, 240);
  const expectedUpdatedAt = cleanText(body.expectedUpdatedAt, 40);
  if (!code || !expectedTitle || !expectedUpdatedAt) {
    return jsonResponse(request, { error: "商品编号及当前商品版本为必填。" }, 400);
  }
  const existing = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/products/by-id/:id/restore", label: "admin_product_before_restore", limit: 1, offset: 0 },
    "SELECT * FROM products WHERE id = ? AND product_code = ? LIMIT 1",
    [productId, code],
  );
  if (!existing) return jsonResponse(request, { error: "指定商品不存在。" }, 404);
  if (existing.status !== "inactive") return jsonResponse(request, { error: "该商品当前并非已移除状态，无法撤销。" }, 409);
  if (existing.title !== expectedTitle || existing.updated_at !== expectedUpdatedAt) {
    return jsonResponse(request, { error: "商品已被其他管理员修改，请刷新后重试。" }, 409);
  }
  const restoreStamp = nextProductUpdatedAt(existing.updated_at);
  const result = await d1Run(
    env,
    { endpoint: "/admin/products/by-id/:id/restore", label: "admin_product_restore" },
    `UPDATE products SET status = 'active', updated_at = ?
     WHERE id = ? AND product_code = ? AND title = ? AND updated_at = ? AND status = 'inactive'`,
    [restoreStamp, productId, code, expectedTitle, expectedUpdatedAt],
  );
  if (!result.meta.changes) return jsonResponse(request, { error: "商品状态已发生变化，请刷新后重试。" }, 409);
  const updated = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/products/by-id/:id/restore", label: "admin_product_after_restore", limit: 1, offset: 0 },
    "SELECT * FROM products WHERE id = ? AND product_code = ? LIMIT 1",
    [productId, code],
  );
  return jsonResponse(request, { product: updated ? mapProduct(updated) : null, restored: true });
}

async function handleAdminProductUpdate(request: Request, env: WorkerEnv, productCode: string) {
  const body = await readBoundedJson(request);
  if (!isRecord(body)) return jsonResponse(request, { error: "商品数据无效" }, 400);
  const existing = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/products/:product_code", label: "admin_product_before_update", limit: 1, offset: 0 },
    "SELECT * FROM products WHERE product_code = ? LIMIT 1",
    [productCode],
  );
  if (!existing) return jsonResponse(request, { error: "未找到商品" }, 404);
  if (("category" in body && typeof body.category !== "string") ||
      ("subcategory" in body && body.subcategory !== null && typeof body.subcategory !== "string")) {
    return jsonResponse(request, { error: "分类字段格式无效" }, 400);
  }
  const category = "category" in body ? String(body.category) : existing.category;
  const subcategory = "subcategory" in body ? (body.subcategory === "" || body.subcategory === null ? null : String(body.subcategory)) : existing.subcategory;
  const brand = "brand" in body ? cleanText(body.brand, 120) : existing.brand;
  const title = "title" in body ? cleanText(body.title, 240) : existing.title;
  if (!title) return jsonResponse(request, { error: "商品标题不能为空" }, 400);
  if (!canUpdateCatalogClassification(existing, { category, subcategory })) {
    return jsonResponse(request, { error: "子类目与当前产品分类不匹配" }, 400);
  }
  const classificationChanged = category !== existing.category || subcategory !== existing.subcategory;
  const updatedAtStamp = nextProductUpdatedAt(existing.updated_at);
  const result = await d1Run(
    env,
    { endpoint: "/admin/products/:product_code", label: "admin_product_update" },
    classificationChanged
      ? "UPDATE products SET title = ?, category = ?, subcategory = ?, brand = ?, updated_at = ? WHERE product_code = ?"
      : "UPDATE products SET title = ?, brand = ?, updated_at = ? WHERE product_code = ?",
    classificationChanged ? [title, category, subcategory, brand, updatedAtStamp, productCode] : [title, brand, updatedAtStamp, productCode],
  );
  if (!result.meta.changes) return jsonResponse(request, { error: "未找到商品" }, 404);
  const updated = await d1First<ProductRow>(
    env,
    { endpoint: "/admin/products/:product_code", label: "admin_product_by_code", limit: 1, offset: 0 },
    "SELECT * FROM products WHERE product_code = ? LIMIT 1",
    [productCode],
  );
  const images = await imagesForProducts(env, "/admin/products/:product_code", [productCode]);
  return jsonResponse(request, { product: updated ? { ...mapProduct(updated), images: images.get(productCode) ?? [] } : null });
}

function adminOrdersV2Helpers(): AdminOrdersV2Helpers {
  return {
    imageBaseUrl: IMAGE_BASE_URL,
    storefrontBaseUrl: STOREFRONT_BASE_URL,
    jsonResponse,
    d1All,
    d1First,
    d1Run,
    readBoundedJson,
    savedOrderLastMileCarrier,
    nextTimestamp: (prev) => nextProductUpdatedAt(prev),
    getCurrencyPrice: (product, currency) => getCurrencyPrice(product as ProductRow, currency),
  };
}

async function handleAdminOrders(request: Request, env: WorkerEnv) {
  return handleAdminOrdersListV2(request, env, adminOrdersV2Helpers());
}

async function readOrder(env: WorkerEnv, orderNumber: string) {
  return readAdminOrderDetailV2(env, orderNumber, adminOrdersV2Helpers());
}

function publicOrderPayload(order: OrderRow, items: OrderItemRow[]) {
  return {
    orderNumber: order.order_number,
    status: order.status,
    paymentStage: getOrderPaymentStage(order),
    createdAt: order.created_at,
    subtotal: order.subtotal,
    shippingFee: order.shipping_fee,
    total: order.final_total,
    currency: order.currency,
    shippingMethod: order.shipping_method_label,
    shippingEstimate: order.shipping_estimate,
    lastMileCarrier: savedOrderLastMileCarrier(order),
    items: items.map((item) => ({
      productCode: item.product_code,
      title: item.title,
      slug: item.slug,
      image: item.image_url,
      size: item.size,
      color: item.color,
      quantity: item.quantity,
      unitPrice: item.unit_price,
      lineTotal: item.line_total,
    })),
  };
}

function publicTrackingOrderPayload(order: Pick<OrderRow,
  "order_number" | "status" | "payment_page_viewed_at" | "transfer_submitted_at" | "payment_confirmed_at"
>) {
  return {
    orderNumber: order.order_number,
    status: order.status,
    paymentStage: getOrderPaymentStage(order),
  };
}

async function handlePublicOrder(request: Request, env: WorkerEnv, orderNumber: string) {
  const order = await d1First<Pick<OrderRow,
    "order_number" | "status" | "payment_page_viewed_at" | "transfer_submitted_at" | "payment_confirmed_at"
  >>(
    env,
    { endpoint: "/orders/:order_number", label: "public_order_by_number", limit: 1, offset: 0 },
    "SELECT order_number, status, payment_page_viewed_at, transfer_submitted_at, payment_confirmed_at FROM orders WHERE order_number = ? LIMIT 1",
    [orderNumber],
  );
  if (!order) return jsonResponse(request, { error: "未找到订单" }, 404);
  return jsonResponse(request, { order: publicTrackingOrderPayload(order) });
}

async function handlePaymentSubmitted(request: Request, env: WorkerEnv, orderNumber: string) {
  const order = await d1First<OrderRow>(
    env,
    { endpoint: "/orders/:order_number/payment-submitted", label: "order_before_payment_submitted", limit: 1, offset: 0 },
    "SELECT * FROM orders WHERE order_number = ? LIMIT 1",
    [orderNumber],
  );
  if (!order) return jsonResponse(request, { error: "未找到订单" }, 404);
  if (order.status === "awaiting_payment" || order.status === "pending") {
    await d1Run(
      env,
      { endpoint: "/orders/:order_number/payment-submitted", label: "order_payment_submitted" },
      "UPDATE orders SET status = 'payment_submitted', transfer_submitted_at = COALESCE(transfer_submitted_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE order_number = ? AND status IN ('awaiting_payment', 'pending')",
      [orderNumber],
    );
  } else if (order.status === "payment_submitted" && !order.transfer_submitted_at) {
    await d1Run(
      env,
      { endpoint: "/orders/:order_number/payment-submitted", label: "order_payment_submitted_backfill" },
      "UPDATE orders SET transfer_submitted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE order_number = ? AND transfer_submitted_at IS NULL",
      [orderNumber],
    );
  } else if (order.status !== "payment_submitted") {
    return jsonResponse(request, { error: "订单当前状态不能提交付款" }, 409);
  }
  const updated = await d1First<OrderRow>(
    env,
    { endpoint: "/orders/:order_number/payment-submitted", label: "order_after_payment_submitted", limit: 1, offset: 0 },
    "SELECT * FROM orders WHERE order_number = ? LIMIT 1",
    [orderNumber],
  );
  if (!updated) return jsonResponse(request, { error: "订单状态更新失败" }, 500);
  return jsonResponse(request, { order: publicOrderPayload(updated, []) });
}

async function handlePaymentPageViewed(request: Request, env: WorkerEnv, orderNumber: string) {
  const order = await d1First<OrderRow>(
    env,
    { endpoint: "/orders/:order_number/payment-viewed", label: "order_before_payment_viewed", limit: 1, offset: 0 },
    "SELECT * FROM orders WHERE order_number = ? LIMIT 1",
    [orderNumber],
  );
  if (!order) return jsonResponse(request, { error: "未找到订单" }, 404);
  if (order.status === "cancelled") return jsonResponse(request, { error: "订单已取消" }, 409);
  await d1Run(
    env,
    { endpoint: "/orders/:order_number/payment-viewed", label: "order_payment_page_viewed" },
    "UPDATE orders SET payment_page_viewed_at = COALESCE(payment_page_viewed_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE order_number = ?",
    [orderNumber],
  );
  const updated = await d1First<OrderRow>(
    env,
    { endpoint: "/orders/:order_number/payment-viewed", label: "order_after_payment_viewed", limit: 1, offset: 0 },
    "SELECT * FROM orders WHERE order_number = ? LIMIT 1",
    [orderNumber],
  );
  if (!updated) return jsonResponse(request, { error: "付款页事件记录失败" }, 500);
  return jsonResponse(request, { order: publicOrderPayload(updated, []) });
}

async function handleWhatsappClicked(request: Request, env: WorkerEnv, orderNumber: string) {
  const result = await d1Run(
    env,
    { endpoint: "/orders/:order_number/whatsapp-clicked", label: "order_whatsapp_clicked" },
    "UPDATE orders SET whatsapp_clicked_at = COALESCE(whatsapp_clicked_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE order_number = ?",
    [orderNumber],
  );
  if (!result.meta.changes) return jsonResponse(request, { error: "未找到订单" }, 404);
  const updated = await d1First<OrderRow>(
    env,
    { endpoint: "/orders/:order_number/whatsapp-clicked", label: "order_after_whatsapp_clicked", limit: 1, offset: 0 },
    "SELECT * FROM orders WHERE order_number = ? LIMIT 1",
    [orderNumber],
  );
  if (!updated) return jsonResponse(request, { error: "WhatsApp 点击事件记录失败" }, 500);
  return jsonResponse(request, { order: publicOrderPayload(updated, []) });
}

async function handleAdminOrderDetail(request: Request, env: WorkerEnv, orderNumber: string) {
  const order = await readOrder(env, orderNumber);
  return order ? jsonResponse(request, { order }) : jsonResponse(request, { error: "未找到订单" }, 404);
}

async function handleAdminOrderPaymentConfirmed(request: Request, env: WorkerEnv, orderNumber: string) {
  const existing = await d1First<OrderRow>(
    env,
    { endpoint: "/admin/orders/:order_number/payment-confirmed", label: "admin_order_before_payment_confirmed", limit: 1, offset: 0 },
    "SELECT * FROM orders WHERE order_number = ? LIMIT 1",
    [orderNumber],
  );
  if (!existing) return jsonResponse(request, { error: "未找到订单" }, 404);
  if (existing.status === "cancelled") return jsonResponse(request, { error: "已取消订单不能确认到账" }, 409);
  await d1Run(
    env,
    { endpoint: "/admin/orders/:order_number/payment-confirmed", label: "admin_order_payment_confirmed" },
    "UPDATE orders SET status = 'payment_confirmed', payment_confirmed_at = COALESCE(payment_confirmed_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE order_number = ? AND status != 'cancelled'",
    [orderNumber],
  );
  return handleAdminOrderDetail(request, env, orderNumber);
}

async function handleAdminOrderStatus(request: Request, env: WorkerEnv, orderNumber: string) {
  const body = await readBoundedJson(request);
  const status = isRecord(body) ? cleanText(body.status, 30) as OrderStatus : "pending";
  if (status !== "cancelled") return jsonResponse(request, { error: "后台仅支持取消订单；确认到账请使用 Confirm payment received" }, 400);
  const result = await d1Run(
    env,
    { endpoint: "/admin/orders/:order_number/status", label: "admin_order_status_update" },
    "UPDATE orders SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE order_number = ?",
    [status, orderNumber],
  );
  if (!result.meta.changes) return jsonResponse(request, { error: "未找到订单" }, 404);
  return handleAdminOrderDetail(request, env, orderNumber);
}

async function handleAdminOrderDelete(request: Request, env: WorkerEnv, orderNumber: string) {
  return handleAdminOrderDeleteV2(request, env, orderNumber, adminOrdersV2Helpers());
}

function extractClientIp(request: Request): string {
  const cfIp = request.headers.get("CF-Connecting-IP")?.trim();
  if (cfIp) return cfIp.slice(0, 80);
  const forwarded = request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim();
  if (forwarded) return forwarded.slice(0, 80);
  return "unknown";
}

async function consumeRateLimit(
  env: WorkerEnv,
  scope: string,
  subject: string,
  limit: number,
  windowSeconds: number,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  if (!supportsSitemapStateCoordination(env)) {
    return { allowed: true, remaining: limit, retryAfterSeconds: 0 };
  }
  const windowId = Math.floor(nowSec / windowSeconds);
  const resetAt = (windowId + 1) * windowSeconds;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${scope}:${subject}`));
  const hashHex = Array.from(new Uint8Array(digest)).slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
  const bucketKey = `${scope}:${windowId}:${hashHex}`;
  try {
    const row = await d1First<{ count: number; reset_at: number }>(
      env,
      { endpoint: `/rate-limit/${scope}`, label: "rate_limit_increment", limit: 1, offset: 0 },
      `INSERT INTO rate_limit_buckets (bucket_key, count, reset_at) VALUES (?, 1, ?)
       ON CONFLICT(bucket_key) DO UPDATE SET count = count + 1
       RETURNING count, reset_at`,
      [bucketKey, resetAt],
    );
    const count = Number(row?.count || 1);
    const retryAfterSeconds = Math.max(1, Number(row?.reset_at || resetAt) - nowSec);
    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      retryAfterSeconds: count <= limit ? 0 : retryAfterSeconds,
    };
  } catch {
    // Graceful fallback when minimal test databases omit rate_limit_buckets.
    return { allowed: true, remaining: limit, retryAfterSeconds: 0 };
  }
}

async function enforcePublicRateLimit(
  request: Request,
  env: WorkerEnv,
  scope: string,
  limit: number,
  windowSeconds: number,
): Promise<Response | null> {
  const ip = extractClientIp(request);
  if (ip === "unknown") return null;
  const result = await consumeRateLimit(env, scope, ip, limit, windowSeconds);
  if (result.allowed) return null;
  return jsonResponse(
    request,
    { error: "Too many requests. Please wait a moment and try again.", code: "RATE_LIMITED" },
    429,
    { "Retry-After": String(result.retryAfterSeconds), "Cache-Control": "no-store" },
  );
}

async function handleAdminAuthRateLimit(request: Request, env: WorkerEnv) {
  const body = await readBoundedJson(request);
  if (!isRecord(body)) return jsonResponse(request, { error: "Invalid rate limit payload" }, 400);
  const subject = cleanText(body.subject, 128);
  const scope = cleanText(body.scope, 40) || "admin_login";
  const limit = Math.max(1, Math.min(100, Number(body.limit) || 10));
  const windowSeconds = Math.max(30, Math.min(3600, Number(body.windowSeconds) || 900));
  if (!subject) return jsonResponse(request, { error: "Missing subject" }, 400);
  const result = await consumeRateLimit(env, scope, subject, limit, windowSeconds);
  return jsonResponse(request, result, result.allowed ? 200 : 429, {
    "Cache-Control": "private, no-store",
    ...(result.allowed ? {} : { "Retry-After": String(result.retryAfterSeconds) }),
  });
}

async function handleAdminSessionRevoke(request: Request, env: WorkerEnv) {
  const body = await readBoundedJson(request);
  if (!isRecord(body)) return jsonResponse(request, { error: "Invalid session payload" }, 400);
  const jti = cleanText(body.jti, 80);
  const expiresAt = Number(body.expiresAt);
  if (!jti || !/^[A-Za-z0-9_-]{8,80}$/.test(jti) || !Number.isSafeInteger(expiresAt) || expiresAt <= 0) {
    return jsonResponse(request, { error: "Invalid jti or expiresAt" }, 400);
  }
  try {
    await d1Run(
      env,
      { endpoint: "/admin/sessions/revoke", label: "admin_session_revoke" },
      `INSERT INTO admin_revoked_sessions (jti, expires_at) VALUES (?, ?)
       ON CONFLICT(jti) DO UPDATE SET expires_at = MAX(expires_at, excluded.expires_at)`,
      [jti, expiresAt],
    );
    return jsonResponse(request, { ok: true, revoked: true }, 200, { "Cache-Control": "private, no-store" });
  } catch {
    return jsonResponse(request, { ok: false, error: "session_revocation_unavailable" }, 503, { "Cache-Control": "private, no-store" });
  }
}

type WorkerAdminSessionJtiState = "active" | "revoked" | "unavailable";

async function checkAdminSessionJtiOnD1(
  env: WorkerEnv,
  jti: string,
): Promise<WorkerAdminSessionJtiState> {
  if (!jti || !/^[A-Za-z0-9_-]{8,80}$/.test(jti)) {
    return "revoked";
  }
  const nowSec = Math.floor(Date.now() / 1000);
  try {
    const row = await d1First<{ jti: string; expires_at: number }>(
      env,
      { endpoint: "/admin/sessions/revoked/:jti", label: "admin_session_revoked_check", limit: 1, offset: 0 },
      "SELECT jti, expires_at FROM admin_revoked_sessions WHERE jti = ? AND expires_at > ? LIMIT 1",
      [jti, nowSec],
    );
    return row ? "revoked" : "active";
  } catch {
    return "unavailable";
  }
}

function withAdminSessionVerifiedHeader(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Admin-Session-Verified", "1");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function handleAdminSessionRevokedCheck(request: Request, env: WorkerEnv, jti: string) {
  const state = await checkAdminSessionJtiOnD1(env, jti);
  if (state === "unavailable") {
    return jsonResponse(request, { error: "session_revocation_unavailable" }, 503, { "Cache-Control": "private, no-store" });
  }
  return jsonResponse(request, { revoked: state === "revoked" }, 200, { "Cache-Control": "private, no-store" });
}

async function cleanupExpiredSecurityState(env: WorkerEnv, nowSec = Math.floor(Date.now() / 1000)) {
  if (!supportsSitemapStateCoordination(env)) return { sessionsDeleted: 0, rateLimitsDeleted: 0 };
  let sessionsDeleted = 0;
  let rateLimitsDeleted = 0;
  try {
    const s = await d1Run(
      env,
      { endpoint: "/scheduled/security-cleanup", label: "admin_revoked_sessions_cleanup" },
      "DELETE FROM admin_revoked_sessions WHERE expires_at < ?",
      [nowSec],
    );
    sessionsDeleted = Number(s.meta?.changes || 0);
  } catch {
    // Table may not exist in older local mocks.
  }
  try {
    const r = await d1Run(
      env,
      { endpoint: "/scheduled/security-cleanup", label: "rate_limit_buckets_cleanup" },
      "DELETE FROM rate_limit_buckets WHERE reset_at < ?",
      [nowSec],
    );
    rateLimitsDeleted = Number(r.meta?.changes || 0);
  } catch {
    // Table may not exist in older local mocks.
  }
  return { sessionsDeleted, rateLimitsDeleted };
}

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (pathname === "/health" && request.method === "GET") return jsonResponse(request, { ok: true, service: SERVICE_NAME });
      if (pathname.startsWith("/assets/") && (request.method === "GET" || request.method === "HEAD")) {
        const mediaResponse = await handleMediaRequest(request, env, pathname);
        if (mediaResponse) return mediaResponse;
      }
      if (pathname === "/catalog" && request.method === "GET") return cachedCatalog(request, env, ctx);
      if (pathname === "/latest" && request.method === "GET") return cachedCatalog(request, env, ctx);
      if (pathname === "/filters" && request.method === "GET") return cachedFilters(request, env, ctx);
      if (pathname === "/catalog-size-stats" && request.method === "GET") return cachedCatalogSizeStats(request, env, ctx);
      if (pathname === "/sitemap-products" && request.method === "GET") return cachedSitemapProducts(request, env, ctx);
      if (pathname === "/sitemap-snapshot" && request.method === "GET") return handleSitemapSnapshot(request, env, ctx);
      if (pathname === "/site-settings" && request.method === "GET") return handleSiteSettings(request, env);
      if (pathname === "/orders/quote" && request.method === "POST") {
        const limited = await enforcePublicRateLimit(request, env, "orders_quote", 60, 300);
        if (limited) return limited;
        return handleOrderQuote(request, env);
      }
      if (pathname === "/orders" && request.method === "POST") {
        const limited = await enforcePublicRateLimit(request, env, "orders_create", 20, 600);
        if (limited) return limited;
        return handleCreateOrder(request, env);
      }
      const publicOrderMatch = pathname.match(/^\/orders\/([^/]+)$/);
      if (publicOrderMatch && request.method === "GET") {
        const limited = await enforcePublicRateLimit(request, env, "orders_lookup", 30, 300);
        if (limited) return limited;
        return handlePublicOrder(request, env, decodeURIComponent(publicOrderMatch[1]));
      }
      const productMediaMatch = pathname.match(/^\/product\/([^/]+)\/media\/([^/]+)$/);
      if (productMediaMatch && request.method === "GET") {
        return cachedProductMediaByGroup(request, env, ctx, productMediaMatch[1], productMediaMatch[2]);
      }
      const productMatch = pathname.match(/^\/product\/([^/]+)$/);
      if (productMatch && request.method === "GET") return cachedProductByField(request, env, ctx, "slug", productMatch[1]);
      const productCodeMatch = pathname.match(/^\/product-code\/([^/]+)$/);
      if (productCodeMatch && request.method === "GET") return cachedProductByField(request, env, ctx, "product_code", productCodeMatch[1]);

      // Scoped least-privilege auth for Collector 10004 publish endpoints ONLY:
      // accepts dedicated COLLECTOR_PUBLISH_TOKEN or existing ADMIN_TOKEN.
      // All other /admin/* routes continue to require ADMIN_TOKEN exclusively.
      if (pathname.startsWith("/admin/collector/")) {
        const isAdmin = await verifyAdmin(request, env);
        const isCollector = !isAdmin && await verifyCollectorPublishToken(request, env);
        if (!isAdmin && !isCollector) {
          return jsonResponse(request, { error: "未授权" }, 401);
        }
        const collectorRes = await handleCollectorPublishRoutes(request, env, ctx, pathname, {
          imageBaseUrl: IMAGE_BASE_URL,
          jsonResponse,
          authScope: isCollector ? "collector_publish" : "admin",
          onProductPublished: () => scheduleSitemapSnapshotRefresh(env, ctx),
        });
        if (collectorRes) return collectorRes;
        return jsonResponse(request, { error: "Not found" }, 404);
      }

      if (pathname.startsWith("/admin/") && !(await verifyAdmin(request, env))) {
        return jsonResponse(request, { error: "未授权" }, 401);
      }
      if (pathname === "/admin/auth/rate-limit" && request.method === "POST") {
        return handleAdminAuthRateLimit(request, env);
      }
      if (pathname === "/admin/sessions/revoke" && request.method === "POST") {
        return handleAdminSessionRevoke(request, env);
      }
      const revokedSessionMatch = pathname.match(/^\/admin\/sessions\/revoked\/([^/]+)$/);
      if (revokedSessionMatch && request.method === "GET") {
        return handleAdminSessionRevokedCheck(request, env, decodeURIComponent(revokedSessionMatch[1]));
      }

      const dispatchProtectedAdminRoute = async (): Promise<Response> => {
        const adminPaymentViewedMatch = pathname.match(/^\/admin\/orders\/([^/]+)\/payment-viewed$/);
        if (adminPaymentViewedMatch && request.method === "POST") {
          return handlePaymentPageViewed(request, env, decodeURIComponent(adminPaymentViewedMatch[1]));
        }
        const adminPaymentSubmittedMatch = pathname.match(/^\/admin\/orders\/([^/]+)\/payment-submitted$/);
        if (adminPaymentSubmittedMatch && request.method === "POST") {
          return handlePaymentSubmitted(request, env, decodeURIComponent(adminPaymentSubmittedMatch[1]));
        }
        if (pathname === "/admin/customers" || pathname.startsWith("/admin/customers/")) {
          return handleCustomerCrm(request, env, pathname);
        }
        if (pathname === "/admin/media-relations" || pathname.startsWith("/admin/media-relations/")) {
          return handleMediaRelations(request, env, pathname);
        }
        const mediaResponse = await handleMediaRequest(request, env, pathname);
        if (mediaResponse) return mediaResponse;
        const adminWhatsappClickedMatch = pathname.match(/^\/admin\/orders\/([^/]+)\/whatsapp-clicked$/);
        if (adminWhatsappClickedMatch && request.method === "POST") {
          return handleWhatsappClicked(request, env, decodeURIComponent(adminWhatsappClickedMatch[1]));
        }
        if (pathname === "/admin/products" && request.method === "GET") return handleAdminProducts(request, env);
        if (pathname === "/admin/products/duplicates" && request.method === "GET") return handleAdminDuplicateGroups(request, env, ctx);
        if (pathname === "/admin/products/duplicate-items" && request.method === "GET") return handleAdminDuplicateItems(request, env, ctx);
        if (pathname === "/admin/classification/queue" && request.method === "GET") return handleClassificationQueue(request, env);
        if (pathname === "/admin/classification/summary" && request.method === "GET") return handleClassificationSummary(request, env);
        if (pathname === "/admin/classification/suggestions" && request.method === "GET") return handleClassificationSuggestions(request, env);
        if (pathname === "/admin/classification/scan-one" && request.method === "POST") return handleClassificationScanOne(request, env);
        if (pathname === "/admin/classification/scan-one-vision" && request.method === "POST") return handleVisionClassificationScanOne(request, env);
        if (pathname === "/admin/site-settings" && request.method === "PUT") return handleAdminSiteSettings(request, env);
        const adminProductByCodeMatch = pathname.match(/^\/admin\/products\/by-code\/([^/]+)$/);
        if (adminProductByCodeMatch && request.method === "GET") {
          return handleAdminProductByCodeGet(request, env, decodeURIComponent(adminProductByCodeMatch[1]));
        }
        const adminProductMatch = pathname.match(/^\/admin\/products\/([^/]+)$/);
        if (adminProductMatch && request.method === "PATCH") {
          const response = await handleAdminProductUpdate(request, env, decodeURIComponent(adminProductMatch[1]));
          if (response.ok) scheduleSitemapSnapshotRefresh(env, ctx);
          return response;
        }
        const adminProductCategoryRollbackMatch=pathname.match(/^\/admin\/products\/by-id\/(\d+)\/category\/rollback$/);
        if(adminProductCategoryRollbackMatch&&request.method==="POST"){
          const response=await handleAdminProductCategoryRollback(request,env,Number(adminProductCategoryRollbackMatch[1]));
          if(response.ok)scheduleSitemapSnapshotRefresh(env,ctx);
          return response;
        }
        const adminProductCategoryMatch=pathname.match(/^\/admin\/products\/by-id\/(\d+)\/category$/);
        if(adminProductCategoryMatch&&request.method==="PATCH"){
          const response=await handleAdminProductCategoryUpdate(request,env,Number(adminProductCategoryMatch[1]));
          if(response.ok){
            const body = await response.clone().json().catch(() => null) as { unchanged?: boolean; changed?: boolean } | null;
            if (body?.unchanged !== true && body?.changed !== false) scheduleSitemapSnapshotRefresh(env,ctx);
          }
          return response;
        }
        const adminProductContentRollbackMatch = pathname.match(/^\/admin\/products\/by-id\/(\d+)\/content\/rollback$/);
        if (adminProductContentRollbackMatch && request.method === "POST") {
          const response = await handleAdminProductContentRollback(request, env, Number(adminProductContentRollbackMatch[1]));
          if (response.ok) scheduleSitemapSnapshotRefresh(env, ctx);
          return response;
        }
        const adminProductByIdMatch = pathname.match(/^\/admin\/products\/by-id\/(\d+)$/);
        if (adminProductByIdMatch && request.method === "GET") {
          return handleAdminProductByIdGet(request, env, Number(adminProductByIdMatch[1]));
        }
        if (adminProductByIdMatch && request.method === "PATCH") {
          const response = await handleAdminProductTitleUpdate(request, env, Number(adminProductByIdMatch[1]));
          if (response.ok) {
            const body = await response.clone().json().catch(() => null) as { unchanged?: boolean; changed?: boolean } | null;
            if (body?.unchanged !== true && body?.changed !== false) scheduleSitemapSnapshotRefresh(env, ctx);
          }
          return response;
        }
        if (adminProductByIdMatch && request.method === "DELETE") {
          const response = await handleAdminProductSoftDelete(request, env, Number(adminProductByIdMatch[1]));
          if (response.ok) scheduleSitemapSnapshotRefresh(env, ctx);
          return response;
        }
        const adminProductRestoreMatch = pathname.match(/^\/admin\/products\/by-id\/(\d+)\/restore$/);
        if (adminProductRestoreMatch && request.method === "POST") {
          const response = await handleAdminProductRestore(request, env, Number(adminProductRestoreMatch[1]));
          if (response.ok) scheduleSitemapSnapshotRefresh(env, ctx);
          return response;
        }
        if (pathname === "/admin/orders" && request.method === "GET") return handleAdminOrders(request, env);
        const orderItemGalleryMatch = pathname.match(/^\/admin\/orders\/([^/]+)\/items\/(\d+)\/gallery$/);
        if (orderItemGalleryMatch && request.method === "GET") {
          return handleAdminOrderItemGalleryV2(
            request,
            env,
            decodeURIComponent(orderItemGalleryMatch[1]),
            Number(orderItemGalleryMatch[2]),
            adminOrdersV2Helpers(),
          );
        }
        const orderImageBlobMatch = pathname.match(/^\/admin\/orders\/([^/]+)\/image-blob$/);
        if (orderImageBlobMatch && request.method === "GET") {
          return handleAdminOrderImageBlobV2(request, env, decodeURIComponent(orderImageBlobMatch[1]), adminOrdersV2Helpers());
        }
        const orderMediaListMatch = pathname.match(/^\/admin\/orders\/([^/]+)\/media$/);
        if (orderMediaListMatch && request.method === "GET") {
          return handleAdminOrderMediaListV2(request, env, decodeURIComponent(orderMediaListMatch[1]), adminOrdersV2Helpers());
        }
        const orderMediaItemMatch = pathname.match(/^\/admin\/orders\/([^/]+)\/media\/([^/]+)$/);
        if (orderMediaItemMatch && request.method === "DELETE") {
          return handleAdminOrderMediaUnlinkV2(
            request,
            env,
            decodeURIComponent(orderMediaItemMatch[1]),
            decodeURIComponent(orderMediaItemMatch[2]),
            adminOrdersV2Helpers(),
          );
        }
        const paymentConfirmedMatch = pathname.match(/^\/admin\/orders\/([^/]+)\/payment-confirmed$/);
        if (paymentConfirmedMatch && request.method === "PATCH") {
          return handleAdminOrderPaymentConfirmed(request, env, decodeURIComponent(paymentConfirmedMatch[1]));
        }
        const orderStatusMatch = pathname.match(/^\/admin\/orders\/([^/]+)\/status$/);
        if (orderStatusMatch && request.method === "PATCH") return handleAdminOrderStatus(request, env, decodeURIComponent(orderStatusMatch[1]));
        const orderMatch = pathname.match(/^\/admin\/orders\/([^/]+)$/);
        if (orderMatch && request.method === "GET") return handleAdminOrderDetail(request, env, decodeURIComponent(orderMatch[1]));
        if (orderMatch && request.method === "PATCH") return handleAdminOrderPatchV2(request, env, decodeURIComponent(orderMatch[1]), adminOrdersV2Helpers());
        if (orderMatch && request.method === "DELETE") return handleAdminOrderDelete(request, env, decodeURIComponent(orderMatch[1]));
        return jsonResponse(request, { error: "Not found" }, 404);
      };

      const sessionJtiHeader = request.headers.get("X-Admin-Session-Jti")?.trim() || "";
      if (pathname.startsWith("/admin/") && sessionJtiHeader) {
        const isSafeRead = request.method === "GET" || request.method === "HEAD";
        if (isSafeRead) {
          // Run revocation verification in parallel with read-only query (zero extra D1 serial wave)
          // and strictly fail closed before returning any data or business error.
          const [jtiState, routeOutcome] = await Promise.all([
            checkAdminSessionJtiOnD1(env, sessionJtiHeader),
            dispatchProtectedAdminRoute().then(
              (response) => ({ ok: true as const, response }),
              (error: unknown) => ({ ok: false as const, error }),
            ),
          ]);
          if (jtiState !== "active") {
            if (routeOutcome.ok) {
              await routeOutcome.response.body?.cancel().catch(() => undefined);
            }
            if (jtiState === "unavailable") {
              return jsonResponse(
                request,
                { error: "session_revocation_unavailable", code: "AUTH_SERVICE_UNAVAILABLE" },
                503,
                { "Cache-Control": "private, no-store, max-age=0", "X-Admin-Session-Status": "unavailable" },
              );
            }
            return jsonResponse(
              request,
              { error: "未登录", code: "ADMIN_SESSION_REVOKED" },
              401,
              { "Cache-Control": "private, no-store, max-age=0", "X-Admin-Session-Status": "revoked" },
            );
          }
          if (!routeOutcome.ok) {
            throw routeOutcome.error;
          }
          return withAdminSessionVerifiedHeader(routeOutcome.response);
        }

        // For write/mutating methods, strictly verify session revocation BEFORE touching D1/R2.
        const jtiState = await checkAdminSessionJtiOnD1(env, sessionJtiHeader);
        if (jtiState === "unavailable") {
          return jsonResponse(
            request,
            { error: "session_revocation_unavailable", code: "AUTH_SERVICE_UNAVAILABLE" },
            503,
            { "Cache-Control": "private, no-store, max-age=0", "X-Admin-Session-Status": "unavailable" },
          );
        }
        if (jtiState !== "active") {
          return jsonResponse(
            request,
            { error: "未登录", code: "ADMIN_SESSION_REVOKED" },
            401,
            { "Cache-Control": "private, no-store, max-age=0", "X-Admin-Session-Status": "revoked" },
          );
        }
        const businessResponse = await dispatchProtectedAdminRoute();
        return withAdminSessionVerifiedHeader(businessResponse);
      }

      return await dispatchProtectedAdminRoute();
    } catch (error) {
      console.error(JSON.stringify({ message: "request failed", path: pathname, error: error instanceof Error ? error.message : String(error) }));
      return jsonResponse(request, { error: "Internal server error" }, 500);
    }
  },
  async scheduled(_controller: ScheduledController, env: WorkerEnv): Promise<void> {
    try {
      const sitemapResult = await maybeRefreshDirtySitemapSnapshot(env);
      console.log(JSON.stringify({ event: "sitemap_scheduled_refresh", ...sitemapResult }));
    } catch (error) {
      console.error(JSON.stringify({ event: "sitemap_scheduled_refresh_failed", reason: error instanceof Error ? error.message : "unknown" }));
    }
    try {
      const cleaned = await cleanupExpiredMediaUploads(env);
      console.log(JSON.stringify({ event: "media_expired_upload_cleanup", cleaned }));
    } catch (error) {
      console.error(JSON.stringify({ event: "media_expired_upload_cleanup_failed", reason: error instanceof Error ? error.message : "unknown" }));
    }
    try {
      const securityCleaned = await cleanupExpiredSecurityState(env);
      console.log(JSON.stringify({ event: "security_state_cleanup", ...securityCleaned }));
    } catch (error) {
      console.error(JSON.stringify({ event: "security_state_cleanup_failed", reason: error instanceof Error ? error.message : "unknown" }));
    }
  },
} satisfies ExportedHandler<WorkerEnv>;

export { calculateShippingFee, catalogFiltersFromStats, catalogTotalFromStats, maybeRefreshDirtySitemapSnapshot, normalizeCatalogStats };
