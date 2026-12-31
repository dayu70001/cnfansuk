import type { Product } from "./types";

/**
 * Minimal recommendation card payload sent to the client.
 * Intentionally excludes descriptions, secondary images, videos, size charts,
 * standalone media flags, and detailed specifications so PDP payloads stay lean.
 */
export type RecommendedProductCardItem = {
  id: string;
  slug: string;
  name: string;
  image: string;
  priceGBP: number;
  priceEUR?: number;
  priceUSD?: number;
};

const COLOR_STOPWORDS = new Set([
  "black",
  "white",
  "grey",
  "gray",
  "charcoal",
  "navy",
  "blue",
  "red",
  "green",
  "olive",
  "beige",
  "cream",
  "khaki",
  "brown",
  "tan",
  "camel",
  "pink",
  "purple",
  "yellow",
  "orange",
  "burgundy",
  "maroon",
  "silver",
  "gold",
  "stone",
  "sand",
  "ecru",
  "ivory",
  "dark",
  "light",
  "washed",
  "faded",
  "off",
]);

function normalizeText(value: string | undefined | null): string {
  return String(value || "").trim().toLowerCase();
}

/**
 * Extracts a lightweight structural style fingerprint by stripping common color
 * tokens so obvious multi-colorway siblings of the same garment can be
 * diversified softly when ample alternatives exist.
 */
function buildSoftStyleSignature(product: Product): string {
  const brand = normalizeText(product.brand);
  const tokens = normalizeText(product.name)
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 1 && !COLOR_STOPWORDS.has(token));
  return `${brand}|${tokens.slice(0, 6).join(" ")}`;
}

export function toRecommendedProductCardItem(product: Product): RecommendedProductCardItem | null {
  const slug = String(product.slug || "").trim();
  const name = String(product.name || "").trim();
  const image = (product.images || []).find((url) => Boolean(url && url !== "placeholder"));
  if (!product.id || !slug || !name || !image) return null;
  if (!Number.isFinite(product.priceGBP) || product.priceGBP <= 0) return null;

  return {
    id: product.id,
    slug,
    name,
    image,
    priceGBP: product.priceGBP,
    priceEUR: product.priceEUR,
    priceUSD: product.priceUSD,
  };
}

/**
 * Deterministic recommendation selector:
 * 1. Excludes the current product (by id or slug) and invalid/unavailable entries.
 * 2. Deduplicates by id and slug.
 * 3. Ranks candidates deterministically:
 *    - Same L2 subcategory > Same L1 category
 *    - Brand match & price proximity as secondary signals
 *    - Stable id tie-breaker (zero randomness across refreshes)
 * 4. Softly avoids repeating obvious same-style colorways when alternatives exist.
 */
export function selectRecommendedProducts(
  current: Pick<Product, "id" | "slug" | "name" | "category" | "style" | "brand" | "priceGBP">,
  candidates: Product[],
  limit = 4,
): RecommendedProductCardItem[] {
  if (limit <= 0 || !candidates.length) return [];

  const currentId = normalizeText(current.id);
  const currentSlug = normalizeText(current.slug);
  const currentCategory = normalizeText(current.category);
  const currentStyle = normalizeText(current.style);
  const currentBrand = normalizeText(current.brand);
  const currentPrice = Number.isFinite(current.priceGBP) && current.priceGBP > 0 ? current.priceGBP : 0;

  const seenIds = new Set<string>([currentId]);
  const seenSlugs = new Set<string>([currentSlug]);

  type ScoredCandidate = {
    card: RecommendedProductCardItem;
    tier: number;
    brandMatch: number;
    priceScore: number;
    signature: string;
  };

  const scored: ScoredCandidate[] = [];

  for (const candidate of candidates) {
    const candId = normalizeText(candidate.id);
    const candSlug = normalizeText(candidate.slug);
    if (!candId || !candSlug || seenIds.has(candId) || seenSlugs.has(candSlug)) continue;

    // Exclude explicitly inactive products if status is present on runtime objects
    const maybeStatus = (candidate as Product & { status?: string }).status;
    if (maybeStatus && normalizeText(maybeStatus) !== "active") continue;

    const card = toRecommendedProductCardItem(candidate);
    if (!card) continue;

    seenIds.add(candId);
    seenSlugs.add(candSlug);

    const sameCategory = Boolean(currentCategory) && normalizeText(candidate.category) === currentCategory;
    const sameSubcategory = sameCategory && Boolean(currentStyle) && normalizeText(candidate.style) === currentStyle;
    const tier = sameSubcategory ? 2 : sameCategory ? 1 : 0;
    if (tier === 0) continue;

    const brandMatch = currentBrand && currentBrand !== "cnfans uk" && normalizeText(candidate.brand) === currentBrand ? 1 : 0;
    const priceDiff = currentPrice > 0 ? Math.abs(candidate.priceGBP - currentPrice) : 0;
    const priceScore = 1 / (1 + priceDiff / 50);

    scored.push({
      card,
      tier,
      brandMatch,
      priceScore,
      signature: buildSoftStyleSignature(candidate),
    });
  }

  scored.sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier;
    if (b.brandMatch !== a.brandMatch) return b.brandMatch - a.brandMatch;
    const priceDelta = b.priceScore - a.priceScore;
    if (Math.abs(priceDelta) > 0.001) return priceDelta;
    return a.card.id.localeCompare(b.card.id);
  });

  const currentSignature = buildSoftStyleSignature(current as Product);
  const picked: RecommendedProductCardItem[] = [];
  const usedSignatures = new Set<string>([currentSignature]);
  const deferred: ScoredCandidate[] = [];

  for (const item of scored) {
    if (picked.length >= limit) break;
    if (item.signature && usedSignatures.has(item.signature)) {
      deferred.push(item);
      continue;
    }
    usedSignatures.add(item.signature);
    picked.push(item.card);
  }

  // If fewer than `limit` unique styles were found, backfill deterministically
  // from remaining valid candidates so we never leave empty gaps when products exist.
  for (const item of deferred) {
    if (picked.length >= limit) break;
    picked.push(item.card);
  }

  return picked;
}
