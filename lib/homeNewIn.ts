import type { Product } from "@/lib/types";

/**
 * Selects up to `limit` (default 6) sellable, deduplicated products for the
 * homepage New In grid while preserving the deterministic upstream ordering
 * (`created_at DESC, id DESC` from `/catalog`). Never shuffles or resorts by
 * `updated_at`.
 */
export function selectHomeNewInProducts(products: readonly Product[], limit = 6): Product[] {
  if (!Array.isArray(products) || limit <= 0) return [];
  const seenKeys = new Set<string>();
  const selected: Product[] = [];

  for (const product of products) {
    if (!product || !product.newIn) continue;
    const status = typeof product.status === "string" ? product.status.trim().toLowerCase() : "";
    if (status && status !== "active") continue;

    const dedupeKey = (product.id || product.productCode || product.slug || "").trim().toLowerCase();
    if (!dedupeKey || seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    selected.push(product);
    if (selected.length >= limit) break;
  }

  return selected;
}
