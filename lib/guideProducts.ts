import { products as localDemoProducts } from "@/data/products";
import { fetchCatalogPage } from "@/lib/catalogApi";
import type { Product } from "@/lib/types";

export const DEMO_PRODUCT_SLUGS = new Set(
  localDemoProducts.map((product) => product.slug.trim().toLowerCase()).filter(Boolean),
);

export type GuideCatalogCandidate = Partial<Product> & {
  status?: string | null;
};

export type GuideCatalogResponse = {
  products?: unknown;
} | null;

export type GuideProductFilterOptions = {
  limit?: number;
  productPattern?: RegExp;
  productExcludePattern?: RegExp;
};

/**
 * Pure validator that keeps only public catalog products explicitly marked
 * `status: "active"` (matching the Worker `/catalog` response contract) and
 * strips missing/non-active status records, historical demo slugs, or
 * malformed items. Never falls back to data/products.ts demo entries.
 */
export function selectSafeGuideProducts(
  catalogResult: GuideCatalogResponse,
  options: GuideProductFilterOptions = {},
): Product[] {
  if (!catalogResult || !Array.isArray(catalogResult.products)) {
    return [];
  }

  const limit = Math.max(0, options.limit ?? 4);
  if (limit === 0) return [];

  const seenSlugs = new Set<string>();
  const safeProducts: Product[] = [];

  for (const raw of catalogResult.products) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as GuideCatalogCandidate;
    const slug = typeof item.slug === "string" ? item.slug.trim() : "";
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const priceGBP = typeof item.priceGBP === "number" ? item.priceGBP : Number.NaN;
    const status = typeof item.status === "string" ? item.status.trim().toLowerCase() : "";

    if (!slug || !name) continue;
    if (!Number.isFinite(priceGBP) || priceGBP <= 0) continue;
    if (status !== "active") continue;
    if (DEMO_PRODUCT_SLUGS.has(slug.toLowerCase())) continue;
    if (seenSlugs.has(slug.toLowerCase())) continue;

    if (options.productPattern && !options.productPattern.test(name)) continue;
    if (options.productExcludePattern && options.productExcludePattern.test(name)) continue;

    seenSlugs.add(slug.toLowerCase());
    safeProducts.push(item as Product);
    if (safeProducts.length >= limit) break;
  }

  return safeProducts;
}

export type GuideCatalogQuery = {
  category?: string;
  subcategory?: string;
  q?: string;
  limit?: number;
};

/**
 * Fetch live catalog products for editorial Guides using Next's standard
 * revalidate fetch cache (never bypassing cache on every editorial page hit)
 * and failing closed to an empty list rather than showing local demo products.
 */
export async function fetchSafeGuideProducts(
  query: GuideCatalogQuery,
  options: GuideProductFilterOptions = {},
): Promise<Product[]> {
  try {
    const catalog = await fetchCatalogPage(
      {
        ...(query.category && query.category !== "new-in" ? { category: query.category } : {}),
        ...(query.subcategory ? { subcategory: query.subcategory } : {}),
        ...(query.q ? { q: query.q } : {}),
        page: 1,
        limit: query.limit ?? Math.max(options.limit ?? 4, 8),
      },
      { bypassNextCache: false, revalidateSeconds: 3600 },
    );
    return selectSafeGuideProducts(catalog, options);
  } catch {
    return [];
  }
}
