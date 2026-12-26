/**
 * Unified product size normalization and matching rules shared by
 * storefront PDP, cart size recovery API, and Cloudflare Worker checkout.
 *
 * Single source of truth: actual D1 `product_options` (`option_name = 'size'`).
 * Never fabricate non-existent sizes or override numeric/small/extended sizes.
 */

export const FIXED_CLOTHING_PURCHASE_SIZES = ["M", "L", "XL", "XXL"] as const;

const CLOTHING_CATEGORY_SLUGS = new Set([
  "outerwear",
  "tops",
  "bottoms",
  "co-ords-sets",
  "co-ords-and-sets",
]);

const SIZE_DISPLAY_ALIASES: Record<string, string> = {
  "2XL": "XXL",
  "XXL": "XXL",
  "XXXL": "3XL",
  "3XL": "3XL",
  "XXXXL": "4XL",
  "4XL": "4XL",
  "XXXXXL": "5XL",
  "5XL": "5XL",
  "ONESIZE": "One Size",
  "ONE-SIZE": "One Size",
  "FREESIZE": "One Size",
  "FREE-SIZE": "One Size",
  "FREE": "One Size",
  "均码": "One Size",
};

const ALPHA_SIZE_SET = new Set(["XXS", "XS", "S", "M", "L", "XL", "XXL", "2XL", "3XL", "XXXL", "4XL", "XXXXL", "5XL", "XXXXXL"]);

export function isClothingCategory(category: string): boolean {
  return CLOTHING_CATEGORY_SLUGS.has(String(category || "").trim().toLowerCase());
}

/**
 * Normalizes a size value for display while preserving real supplier options
 * (e.g., S/M/L/XL/XXL/3XL/4XL/5XL, numeric waist sizes 28-38, shirt collar
 * sizes 39-45, European jacket sizes 46-56). Maps 2XL -> XXL deterministically.
 */
export function normalizeSizeLabel(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const compactUpper = trimmed.replace(/\s+/g, "").toUpperCase();
  if (SIZE_DISPLAY_ALIASES[compactUpper]) return SIZE_DISPLAY_ALIASES[compactUpper];
  if (ALPHA_SIZE_SET.has(compactUpper)) return compactUpper;
  return trimmed;
}

/**
 * Canonical comparison key for strict server-side validation so equivalent
 * supplier/customer notations (such as 2XL <-> XXL and 3XL <-> XXXL) match
 * deterministically without merging distinct sizes.
 */
export function canonicalSizeKey(raw: string): string {
  const normalized = normalizeSizeLabel(raw);
  return normalized ? normalized.toUpperCase() : "";
}

export function normalizePurchaseSizes(rawSizes: readonly string[] = []): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawSizes) {
    const label = normalizeSizeLabel(raw);
    const key = canonicalSizeKey(label);
    if (!label || !key || seen.has(key)) continue;
    seen.add(key);
    result.push(label);
  }
  return result;
}

/**
 * Resolves a customer-submitted size against the product's actual D1 size
 * options. Returns the normalized canonical size label when matched, or null
 * when the size is unavailable or invalid.
 */
export function resolveAvailableSizeMatch(
  submittedSize: string,
  availableSizes: readonly string[],
): string | null {
  const submittedKey = canonicalSizeKey(submittedSize);
  if (!submittedKey) return null;
  for (const available of availableSizes) {
    const availableLabel = normalizeSizeLabel(available);
    if (availableLabel && canonicalSizeKey(availableLabel) === submittedKey) {
      return availableLabel;
    }
  }
  return null;
}

export function getCustomerPurchaseSizes(_category: string, supplierSizes: readonly string[] = []): string[] {
  return normalizePurchaseSizes(supplierSizes);
}
