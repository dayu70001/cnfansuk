import type {
  Product,
  ProductMediaAsset,
  ProductMediaAssetMeta,
  ProductMediaGroup,
  ProductMediaPresence,
  ProductMediaRouteType,
  ProductMediaSectionPayload,
} from "@/lib/types";
import { getCustomerPurchaseSizes, normalizePurchaseSizes } from "@/lib/productSizes";
import { getCatalogApiBase } from "@/lib/catalogApiBase";
import {
  SitemapSnapshotError,
  validateSitemapCatalogSnapshot,
  type SitemapCatalogSnapshot,
} from "@/lib/sitemapSnapshot";

export const CATALOG_CACHE_TAG = "catalog";
export const CATALOG_FILTERS_CACHE_TAG = "catalog-filters";

export function productCacheTag(slug: string): string {
  return `product:${slug.trim().toLowerCase()}`;
}

export function catalogApiUrl(path: string): string {
  const normalisedPath = path.startsWith("/") ? path : `/${path}`;
  return `${getCatalogApiBase()}${normalisedPath}`;
}

type CatalogImage = {
  imageUrl?: string | null;
  imageKey?: string | null;
  image_key?: string | null;
  image_url?: string | null;
  position?: number | null;
  alt?: string | null;
};

type CatalogOption = {
  option_name?: string | null;
  option_value?: string | null;
  position?: number | null;
};

type CatalogMediaAsset = {
  id?: string | number | null;
  media_group?: string | null;
  mediaGroup?: string | null;
  media_type?: string | null;
  mediaType?: string | null;
  position?: number | null;
  r2_key?: string | null;
  r2Key?: string | null;
  url?: string | null;
  thumb_r2_key?: string | null;
  thumbR2Key?: string | null;
  thumb_url?: string | null;
  thumbUrl?: string | null;
  poster_r2_key?: string | null;
  posterR2Key?: string | null;
  poster_url?: string | null;
  posterUrl?: string | null;
  width?: number | null;
  height?: number | null;
  duration_sec?: number | null;
  durationSec?: number | null;
  meta?: ProductMediaAssetMeta | string | null;
  meta_json?: string | null;
};

type CatalogProduct = {
  id?: number | string;
  product_code?: string | null;
  slug?: string | null;
  title?: string | null;
  subtitle?: string | null;
  description?: string | null;
  seo_description?: string | null;
  seoDescription?: string | null;
  specs_json?: string | null;
  specs?: Record<string, string> | null;
  collector_uid?: string | null;
  collectorUid?: string | null;
  category?: string | null;
  subcategory?: string | null;
  brand?: string | null;
  productDetails?: string[] | string | null;
  product_details?: string[] | string | null;
  sizeFit?: string[] | string | null;
  size_fit?: string[] | string | null;
  material?: string | null;
  priceGbp?: number | string | null;
  priceEur?: number | string | null;
  priceUsd?: number | string | null;
  price_gbp?: number | string | null;
  price_eur?: number | string | null;
  price_usd?: number | string | null;
  status?: string | null;
  sort_order?: number | null;
  images?: CatalogImage[] | null;
  options?: CatalogOption[] | null;
  mediaPresence?: Partial<ProductMediaPresence> | null;
  media_presence?: Partial<ProductMediaPresence> | null;
  media_assets?: CatalogMediaAsset[] | null;
  mediaAssets?: CatalogMediaAsset[] | null;
};

type CatalogResponse = {
  items?: CatalogProduct[];
  products?: CatalogProduct[];
  total?: number;
  page?: number;
  limit?: number;
  totalPages?: number;
  pagination?: {
    limit?: number;
    offset?: number;
    page?: number;
    total?: number;
    totalPages?: number;
  };
};

type ProductResponse = {
  product?: CatalogProduct;
};

type ProductMediaSectionApiResponse = {
  product?: {
    productCode?: string | null;
    product_code?: string | null;
    slug?: string | null;
    title?: string | null;
    category?: string | null;
    subcategory?: string | null;
    isCollectorProduct?: boolean;
  };
  mediaType?: string | null;
  mediaGroup?: string | null;
  items?: CatalogMediaAsset[] | null;
};

type SitemapProductsResponse = {
  products?: Array<{
    slug?: string | null;
    product_code?: string | null;
    lastModified?: string | null;
  }>;
  hasMore?: boolean;
  page?: number;
  limit?: number;
};

export type CatalogFilters = {
  categories: string[];
  subcategories: string[];
  brands: string[];
  counts: {
    categories: Array<{ category: string; count: number }>;
    subcategories: Array<{ category: string; subcategory: string; count: number }>;
    brands: Array<{ brand: string; count: number }>;
  };
};

export type CatalogSizeStats = {
  totalListings: number;
  listingsWithSizeOptions: number;
  sizeLabels: Array<{ size: string; count: number }>;
  categories: Array<{
    category: string;
    sizes: Array<{ size: string; count: number }>;
  }>;
};

type CatalogQuery = {
  collection?: string;
  category?: string;
  subcategory?: string;
  brand?: string;
  price?: string;
  q?: string;
  sort?: string;
  page?: number;
  limit?: number;
  offset?: number;
};

export async function fetchCatalogProducts(query: CatalogQuery = {}): Promise<Product[] | null> {
  // V4.1.3: Enable short tagged Next Data Cache + ISR (5 min) on homepage
  // catalog reads, immediately invalidated via revalidateTag on product writes.
  const response = await requestCatalog<CatalogResponse>("/catalog", query, 300, false, [CATALOG_CACHE_TAG]);
  if (!response?.products) return response ? [] : null;
  return response.products.map(mapCatalogProduct);
}

export async function fetchCatalogPage(
  query: CatalogQuery = {},
  options: { bypassNextCache?: boolean; revalidateSeconds?: number } = {},
): Promise<{ products: Product[]; total: number; page: number; limit: number; totalPages: number } | null> {
  const defaultRevalidate = query.q ? 60 : 120;
  const revalidateSeconds = typeof options.revalidateSeconds === "number" && options.revalidateSeconds > 0
    ? options.revalidateSeconds
    : defaultRevalidate;
  const response = await requestCatalog<CatalogResponse>(
    "/catalog",
    query,
    revalidateSeconds,
    Boolean(options.bypassNextCache),
    [CATALOG_CACHE_TAG],
  );
  const catalogItems = response?.products || response?.items;
  if (!response || !Array.isArray(catalogItems)) return null;
  const total = Number(response.total ?? response.pagination?.total ?? catalogItems.length);
  const limit = Number(response.limit ?? response.pagination?.limit ?? query.limit ?? 20);
  const totalPages = Number(response.totalPages ?? response.pagination?.totalPages ?? (limit > 0 ? Math.ceil(total / limit) : 0));
  const activeCatalogItems = catalogItems.filter((item) => {
    const status = cleanText(item.status).toLowerCase();
    return !status || status === "active";
  });
  return {
    products: activeCatalogItems.map(mapCatalogProduct),
    total,
    page: Number(response.page ?? response.pagination?.page ?? query.page ?? 1),
    limit,
    totalPages,
  };
}

export async function fetchCatalogProductBySlug(slug: string): Promise<Product | null> {
  // V4.2.2 (AUD-014): Tag individual PDP fetches ONLY with productCacheTag(slug)
  // so editing Product A invalidates /product/A and list pages without purging
  // all other cached PDPs across the catalogue.
  const response = await requestCatalog<ProductResponse>(
    `/product/${encodeURIComponent(slug)}`,
    {},
    600,
    false,
    [productCacheTag(slug)],
  );
  return response?.product ? mapCatalogProduct(response.product) : null;
}

export async function fetchProductMediaSection(
  slug: string,
  mediaType: ProductMediaRouteType,
): Promise<ProductMediaSectionPayload | null> {
  const response = await requestCatalog<ProductMediaSectionApiResponse>(
    `/product/${encodeURIComponent(slug)}/media/${encodeURIComponent(mediaType)}`,
    {},
    600,
    false,
    [productCacheTag(slug)],
  );
  if (!response?.product || !Array.isArray(response.items) || response.items.length === 0) {
    return null;
  }
  const items = mapMediaAssets(response.items);
  if (items.length === 0) return null;
  const mediaGroup = cleanText(response.mediaGroup).toLowerCase() as ProductMediaGroup;
  if (!ALLOWED_MEDIA_GROUPS.has(mediaGroup)) return null;
  const category = toSlug(response.product.category) || "uncategorised";
  const style = toSlug(response.product.subcategory) || category;

  return {
    product: {
      productCode: cleanText(response.product.productCode ?? response.product.product_code),
      slug: cleanText(response.product.slug) || slug,
      title: cleanText(response.product.title) || slug,
      category,
      style,
      isCollectorProduct: Boolean(response.product.isCollectorProduct),
    },
    mediaType,
    mediaGroup,
    items,
  };
}

export async function fetchCatalogSizeOptionsBySlug(slug: string): Promise<string[] | null> {
  // Used by live cart/checkout size recovery API (/api/cart/product-sizes):
  // MUST remain no-store so cart & checkout never serve stale size availability.
  const response = await requestCatalog<ProductResponse>(`/product/${encodeURIComponent(slug)}`, {}, 0, true);
  return response?.product ? getSupplierSizes(response.product.options) : null;
}

export async function fetchSitemapProducts(): Promise<Array<{ slug: string; lastModified?: string | null }> | null> {
  const pageSize = 1000;
  const products: Array<{ slug: string; lastModified?: string | null }> = [];

  // The Worker caps sitemap responses at 1,000 rows. Fetch every page so the
  // storefront sitemap covers the full active catalogue instead of silently
  // omitting products after the first page.
  for (let page = 1; page <= 50; page += 1) {
    const response = await requestCatalog<SitemapProductsResponse>(
      "/sitemap-products",
      { limit: pageSize, page },
      3600,
      true,
    );
    if (!response?.products) return products.length ? products : response ? [] : null;

    products.push(
      ...response.products
        .map((product) => ({
          slug: cleanText(product.slug),
          lastModified: cleanText(product.lastModified) || null,
        }))
        .filter((product) => product.slug),
    );

    if (!response.hasMore && response.products.length < pageSize) break;
  }

  return products;
}

export async function fetchSitemapCatalogSnapshot(staticManifestHash: string): Promise<SitemapCatalogSnapshot> {
  let base: string;
  try {
    base = getCatalogApiBase();
  } catch {
    throw new Error("sitemap_catalog_upstream_unavailable");
  }
  const url = new URL(`${base.replace(/\/+$/, "")}/sitemap-snapshot`);
  url.searchParams.set("manifest", staticManifestHash);
  const failures: Array<"network_error" | "upstream_error" | "invalid_snapshot"> = [];

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(url, {
        cache: "no-store",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status >= 500) {
        failures.push("upstream_error");
        if (attempt === 0) continue;
        break;
      }
      if (!response.ok) throw new Error("sitemap_catalog_upstream_rejected");

      const contentLength = Number(response.headers.get("content-length") || 0);
      if (contentLength > 25 * 1024 * 1024) throw new Error("sitemap_catalog_payload_too_large");
      const text = await response.text();
      if (new TextEncoder().encode(text).byteLength > 25 * 1024 * 1024) throw new Error("sitemap_catalog_payload_too_large");
      const parsed: unknown = JSON.parse(text);
      const snapshot = await validateSitemapCatalogSnapshot(parsed);
      if (snapshot.staticManifestHash !== staticManifestHash) {
        throw new SitemapSnapshotError("static_manifest_mismatch");
      }
      return snapshot;
    } catch (error) {
      if (error instanceof Error && error.message === "sitemap_catalog_upstream_rejected") throw error;
      failures.push(error instanceof SyntaxError || error instanceof SitemapSnapshotError ? "invalid_snapshot" : "network_error");
      if (attempt === 1) break;
    }
  }

  const finalFailure = failures.at(-1) || "upstream_error";
  throw new Error(`sitemap_catalog_${finalFailure}`);
}

export async function fetchCatalogFilters(): Promise<CatalogFilters | null> {
  // V4.1.3: Short 5-min tagged Next Data Cache backed by Worker versioned edge cache,
  // immediately invalidated via revalidateTag on category/product mutations.
  return requestCatalog<CatalogFilters>("/filters", {}, 300, false, [CATALOG_CACHE_TAG, CATALOG_FILTERS_CACHE_TAG]);
}

export async function fetchCatalogSizeStats(): Promise<CatalogSizeStats | null> {
  // Size distribution is aggregated once at the Worker and served from its
  // versioned cache; 1-hour tagged Data Cache avoids repeated guide origin hits.
  return requestCatalog<CatalogSizeStats>("/catalog-size-stats", {}, 3600, false, [CATALOG_CACHE_TAG]);
}

async function requestCatalog<T>(
  path: string,
  query: CatalogQuery = {},
  revalidate = 300,
  bypassNextCache = false,
  tags?: string[],
): Promise<T | null> {
  const catalogApiBase = getCatalogApiBase();
  if (!catalogApiBase) return null;

  const url = new URL(catalogApiUrl(path));
  Object.entries(query).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  });

  try {
    const init: RequestInit & { next?: { revalidate: number; tags?: string[] } } = {
      headers: { Accept: "application/json" },
    };
    if (bypassNextCache) {
      // Explicit no-store for cart/checkout size recovery and sitemap snapshots.
      init.cache = "no-store";
    } else {
      // Public read-only catalog data. Cached in the Next.js Data Cache with
      // explicit cache tags for immediate on-demand invalidation on writes.
      init.next = tags?.length ? { revalidate, tags } : { revalidate };
    }
    const response = await fetch(url, init);

    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function mapCatalogProduct(product: CatalogProduct): Product {
  const productCode = cleanText(product.product_code) || String(product.id || "catalog-product");
  const title = cleanText(product.title) || productCode;
  const category = toSlug(product.category) || "uncategorised";
  const style = toSlug(product.subcategory) || category;
  const images = (product.images || [])
    .map((image) => cleanText(image.imageUrl) || cleanText(image.image_url) || imageFromKey(image.imageKey || image.image_key))
    .filter((image): image is string => Boolean(image));
  const priceGBP = toPrice(product.priceGbp ?? product.price_gbp);
  const priceEUR = toPrice(product.priceEur ?? product.price_eur) || priceGBP * 9 / 8;
  const priceUSD = toPrice(product.priceUsd ?? product.price_usd) || priceGBP * 9 / 7;
  const productDetails = toFactList(product.productDetails ?? product.product_details);
  const sizeFit = toFactList(product.sizeFit ?? product.size_fit);
  const productSpecs = parseProductSpecs(product.specs ?? product.specs_json);
  const seoDescription = cleanText(product.seoDescription ?? product.seo_description);
  const mediaAssets = mapMediaAssets(product.mediaAssets ?? product.media_assets);
  const rawPresence = product.mediaPresence ?? product.media_presence;
  const mediaPresence: ProductMediaPresence = {
    size_chart: Boolean(rawPresence?.size_chart) || mediaAssets.some((a) => a.mediaGroup === "size_chart"),
    detail: Boolean(rawPresence?.detail) || mediaAssets.some((a) => a.mediaGroup === "detail"),
    model: Boolean(rawPresence?.model) || mediaAssets.some((a) => a.mediaGroup === "model"),
    product_video: Boolean(rawPresence?.product_video) || mediaAssets.some((a) => a.mediaGroup === "product_video"),
    manufacturing: Boolean(rawPresence?.manufacturing) || mediaAssets.some((a) => a.mediaGroup === "manufacturing"),
  };
  const hasAnyMediaPresence = Object.values(mediaPresence).some(Boolean);
  const isCollectorProduct = Boolean(
    cleanText(product.collectorUid ?? product.collector_uid)
    || hasAnyMediaPresence
    || mediaAssets.length > 0
    || Object.keys(productSpecs).length > 0,
  );

  return {
    id: productCode,
    productCode,
    slug: cleanText(product.slug) || toSlug(title) || productCode.toLowerCase(),
    name: title,
    category,
    style,
    // Keep missing source brands empty so Product JSON-LD can omit `brand`
    // instead of mislabelling the storefront as the item's manufacturer.
    brand: cleanText(product.brand),
    priceGBP,
    priceEUR,
    priceUSD,
    images,
    colors: [],
    sizes: getCustomerPurchaseSizes(category, getSupplierSizes(product.options)),
    shortDescription: cleanText(product.subtitle) || cleanText(product.description) || title,
    description: cleanText(product.description) || cleanText(product.subtitle) || title,
    ...(seoDescription ? { seoDescription } : {}),
    ...(productDetails.length ? { productDetails } : {}),
    ...(Object.keys(productSpecs).length ? { productSpecs } : {}),
    ...(hasAnyMediaPresence ? { mediaPresence } : {}),
    ...(mediaAssets.length ? { mediaAssets } : {}),
    ...(isCollectorProduct ? { isCollectorProduct: true } : {}),
    ...(sizeFit.length ? { sizeFit } : {}),
    ...(cleanText(product.material) ? { material: cleanText(product.material) } : {}),
    ...(cleanText(product.status) ? { status: cleanText(product.status).toLowerCase() } : {}),
    featured: Number(product.sort_order || 0) <= 10,
    newIn: true,
  };
}

const ALLOWED_MEDIA_GROUPS = new Set<ProductMediaGroup>([
  "detail",
  "model",
  "size_chart",
  "product_video",
  "manufacturing",
]);

function parseProductSpecs(raw: unknown): Record<string, string> {
  let obj: unknown = raw;
  if (typeof raw === "string" && raw.trim()) {
    try {
      obj = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const key = cleanText(k);
    const val = cleanText(String(v ?? ""));
    if (!key || !val) continue;
    // Never include Available Sizes inside Product Specifications.
    if (/^(?:available\s+sizes?|sizes?|size\s+range|sizing|尺码)$/i.test(key)) continue;
    result[key] = val;
  }
  return result;
}

function mapMediaAssets(raw: CatalogMediaAsset[] | null | undefined): ProductMediaAsset[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const mapped: ProductMediaAsset[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item) continue;
    const group = cleanText(item.mediaGroup ?? item.media_group).toLowerCase() as ProductMediaGroup;
    if (!ALLOWED_MEDIA_GROUPS.has(group)) continue;
    const mediaType = cleanText(item.mediaType ?? item.media_type).toLowerCase() === "video" ? "video" : "image";
    const url = cleanText(item.url) || imageFromKey(item.r2Key ?? item.r2_key);
    if (!url) continue;
    const thumbUrl = cleanText(item.thumbUrl ?? item.thumb_url) || imageFromKey(item.thumbR2Key ?? item.thumb_r2_key);
    const posterUrl = cleanText(item.posterUrl ?? item.poster_url) || imageFromKey(item.posterR2Key ?? item.poster_r2_key);
    const rawMeta = item.meta ?? item.meta_json;
    let parsedMeta: ProductMediaAssetMeta | null = null;
    if (rawMeta && typeof rawMeta === "object") {
      parsedMeta = rawMeta as ProductMediaAssetMeta;
    } else if (typeof rawMeta === "string" && rawMeta.trim()) {
      try {
        const obj = JSON.parse(rawMeta);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          parsedMeta = obj as ProductMediaAssetMeta;
        }
      } catch {
        parsedMeta = null;
      }
    }
    mapped.push({
      id: item.id !== undefined && item.id !== null ? String(item.id) : `${group}-${i}`,
      mediaGroup: group,
      mediaType,
      position: Number.isFinite(Number(item.position)) ? Number(item.position) : i,
      url,
      ...(thumbUrl ? { thumbUrl } : {}),
      ...(posterUrl ? { posterUrl } : {}),
      ...(Number.isFinite(Number(item.width)) ? { width: Number(item.width) } : {}),
      ...(Number.isFinite(Number(item.height)) ? { height: Number(item.height) } : {}),
      ...(Number.isFinite(Number(item.durationSec ?? item.duration_sec))
        ? { durationSec: Number(item.durationSec ?? item.duration_sec) }
        : {}),
      ...(parsedMeta ? { meta: parsedMeta } : {}),
    });
  }
  return mapped.sort((a, b) => a.position - b.position);
}

function toFactList(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/\r?\n|[•·;]/) : [];
  return Array.from(new Set(raw.map((item) => cleanText(item).replace(/^[•·*\-–—]\s*/, "")).filter(Boolean)));
}

function getSupplierSizes(options: CatalogOption[] | null | undefined) {
  const sizes = (options || [])
    .filter((option) => cleanText(option.option_name).toLowerCase() === "size")
    .sort((a, b) => Number(a.position || 0) - Number(b.position || 0))
    .map((option) => cleanText(option.option_value))
    .filter(Boolean);
  return normalizePurchaseSizes(sizes);
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function toPrice(value: unknown): number {
  const price = typeof value === "number" ? value : Number(value);
  return Number.isFinite(price) ? price : 0;
}

function toSlug(value: unknown): string {
  return cleanText(value)
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function imageFromKey(value: unknown): string {
  const key = cleanText(value);
  if (!key) return "";
  if (/^https?:\/\//i.test(key)) return key;
  return `https://img.cnfans.co.uk/${key.replace(/^\/+/, "")}`;
}
