import taxonomy from "./cnfansProductTaxonomy.v2.json";

/** The JSON file is the single local source for the storefront, Worker and 4177. */
export const cnfansProductTaxonomy = taxonomy;
export const catalogTaxonomyVersion = taxonomy.version;
export const catalogTaxonomyStatus = taxonomy.status;
export function isCatalogTaxonomyFrozen(status: string = catalogTaxonomyStatus): boolean {
  return status === "frozen";
}

export const catalogCategories = taxonomy.categories.map(({ id: value, name: label, nameZh }) => ({
  value,
  label,
  labelZh: nameZh,
}));

export type CatalogCategoryValue = (typeof catalogCategories)[number]["value"];
export type CatalogTaxonomySubcategory = (typeof taxonomy.categories)[number]["subcategories"][number];

export const catalogSubcategories: Record<string, Array<{ value: string; label: string; id: string; labelZh: string }>> =
  Object.fromEntries(taxonomy.categories.map((category) => [
    category.id,
    category.subcategories.map((item) => ({ value: item.slug, label: item.name, id: item.id, labelZh: item.nameZh })),
  ]));

export const catalogLegacySubcategories: Record<string, Array<{ value: string; label: string; automatic: boolean }>> = {};
for (const legacy of taxonomy.legacyMappings) {
  if (legacy.kind === "display-rename") continue;
  const items = catalogLegacySubcategories[legacy.category] || [];
  items.push({
    value: legacy.subcategory,
    label: legacy.label.replace(/\s+\(legacy\)$/u, ""),
    automatic: legacy.automatic,
  });
  catalogLegacySubcategories[legacy.category] = items;
}

export type CatalogSeoSubcategory = {
  category: CatalogCategoryValue;
  value: string;
  label: string;
  h1: string;
  title: string;
  description: string;
};

const retainedSeoCopy: Record<string, Omit<CatalogSeoSubcategory, "category" | "value">> = {
  "outerwear/jackets": { label: "Jackets", h1: "Men's Jackets", title: "Men's Jackets UK | CNFans UK", description: "Browse men's jackets in practical weights and everyday fits, with simple notes on layering and sizing for UK buyers." },
  "outerwear/puffers": { label: "Puffer Jackets", h1: "Men's Puffer Jackets", title: "Men's Puffer Jackets UK | CNFans UK", description: "Explore men's puffer jackets for colder days, with useful guidance on insulation, layering room and everyday fit." },
  "outerwear/coats": { label: "Coats", h1: "Men's Coats", title: "Men's Coats UK | CNFans UK", description: "Browse men's coats for everyday UK layering, with practical notes on warmth, fabric and fit over winter clothing." },
  "tops/t-shirts": { label: "T-Shirts", h1: "Men's T-Shirts", title: "Men's T-Shirts UK | CNFans UK", description: "Shop men's T-shirts in everyday fits, with simple guidance on fabric weight, sizing and easy casual styling." },
  "tops/polo-shirts": { label: "Polo Shirts", h1: "Men's Polo Shirts", title: "Men's Polo Shirts UK | CNFans UK", description: "Browse men's polo shirts with clear product details and practical sizing information." },
  "tops/hoodies": { label: "Hoodies", h1: "Men's Hoodies", title: "Men's Hoodies UK | CNFans UK", description: "Browse men's hoodies for everyday wear and layering, with practical notes on fabric weight, fit and sizing." },
  "tops/sweatshirts": { label: "Sweatshirts", h1: "Men's Sweatshirts", title: "Men's Sweatshirts UK | CNFans UK", description: "Browse men's sweatshirts and crewneck layers for everyday wear, with practical guidance on fabric, fit and layering." },
  "tops/shirts": { label: "Shirts", h1: "Men's Shirts", title: "Men's Shirts UK | CNFans UK", description: "Explore men's shirts for casual outfits and light layering, with clear notes on fabric, fit and everyday wear." },
  "tops/sweaters": { label: "Sweaters", h1: "Men's Sweaters", title: "Men's Sweaters UK | CNFans UK", description: "Browse men's sweaters and knit layers for changing UK weather, with practical fit, fabric and styling guidance." },
  "tops/knitwear": { label: "Knitwear", h1: "Men's Knitwear", title: "Men's Knitwear UK | CNFans UK", description: "Browse men's knitwear with practical notes on construction, layering and fit. Existing products remain available while the catalogue is reviewed." },
  "tops/jumpers": { label: "Jumpers", h1: "Men's Jumpers", title: "Men's Jumpers UK | CNFans UK", description: "Browse men's knitted jumpers and pullovers with practical notes on fit and layering." },
  "tops/cardigans": { label: "Cardigans", h1: "Men's Cardigans", title: "Men's Cardigans UK | CNFans UK", description: "Explore men's cardigans and open-front knitwear with clear product details and sizing information." },
  "bottoms/jeans": { label: "Jeans", h1: "Men's Jeans", title: "Men's Jeans UK | CNFans UK", description: "Shop men's jeans in everyday denim fits, with useful notes on rise, leg shape, length and styling." },
  "bottoms/trousers": { label: "Trousers", h1: "Men's Trousers", title: "Men's Trousers UK | CNFans UK", description: "Browse men's trousers for everyday outfits, with simple guidance on rise, leg shape, fabric and finished length." },
  "bottoms/cargo-trousers": { label: "Cargo Trousers", h1: "Men's Cargo Trousers", title: "Men's Cargo Trousers UK | CNFans UK", description: "Browse men's cargo trousers with practical details on fit, pocket construction and sizing." },
  "bottoms/joggers": { label: "Joggers", h1: "Men's Joggers", title: "Men's Joggers UK | CNFans UK", description: "Explore men's joggers and athletic casual trousers with clear notes on fit and product details." },
  "bottoms/shorts": { label: "Shorts", h1: "Men's Shorts", title: "Men's Shorts UK | CNFans UK", description: "Explore men's shorts for warmer days, with practical notes on length, fabric, comfort and casual styling." },
  "co-ords-sets/shorts-sets": { label: "Shorts Sets", h1: "Men's Shorts Sets", title: "Men's Shorts Sets UK | CNFans UK", description: "Browse men's shorts sets and matching casual outfits, with simple guidance on fabric, fit and everyday wear." },
  "co-ords-sets/trouser-sets": { label: "Trouser Sets", h1: "Men's Trouser Sets", title: "Men's Trouser Sets UK | CNFans UK", description: "Explore men's trouser sets and coordinated outfits, with practical notes on proportion, comfort and styling." },
};

function seoFor(category: string, value: string, label: string): CatalogSeoSubcategory {
  const key = `${category}/${value}`;
  const retained = retainedSeoCopy[key];
  if (retained) return { category: category as CatalogCategoryValue, value, ...retained };
  return {
    category: category as CatalogCategoryValue,
    value,
    label,
    h1: `Men's ${label}`,
    title: `Men's ${label} UK | CNFans UK`,
    description: `Browse men's ${label.toLowerCase()} with practical product details, sizing information and everyday styling options.`,
  };
}

const canonicalSeo = taxonomy.categories.flatMap((category) => category.subcategories.map((subcategory) =>
  seoFor(category.id, subcategory.slug, subcategory.id === "outerwear.puffers" ? "Puffer Jackets" : subcategory.name),
));
const legacySeo = taxonomy.legacyMappings
  .filter((item) => item.kind !== "display-rename")
  .map((item) => seoFor(item.category, item.subcategory, retainedSeoCopy[`${item.category}/${item.subcategory}`]?.label || item.label));
export const catalogSeoSubcategories: readonly CatalogSeoSubcategory[] = [
  ...canonicalSeo,
  ...legacySeo.filter((legacy) => !canonicalSeo.some((item) => item.category === legacy.category && item.value === legacy.value)),
];

export function getCatalogSeoSubcategory(category: string, subcategory: string) {
  return catalogSeoSubcategories.find((item) => item.category === category && item.value === subcategory);
}

export function getCatalogSeoSubcategories(category: string) {
  return catalogSeoSubcategories.filter((item) => item.category === category);
}

export function catalogSeoSubcategoryPath(category: string, subcategory: string) {
  return `/category/${category}/${subcategory}`;
}

export function isCatalogCategory(category: string): boolean {
  return catalogCategories.some((item) => item.value === category);
}

/** Only the frozen taxonomy may be assigned to a new or changed record. */
export function isValidCatalogClassification(category: string, subcategory: string | null): boolean {
  return isCatalogCategory(category) && (
    subcategory === null || catalogSubcategories[category].some((item) => item.value === subcategory)
  );
}

export function isKnownCatalogClassification(category: string, subcategory: string | null): boolean {
  return isValidCatalogClassification(category, subcategory)
    || Boolean(isCatalogCategory(category) && catalogLegacySubcategories[category]?.some((item) => item.value === subcategory));
}

/** Existing legacy pairs remain readable and unchanged; changes must use a canonical pair. */
export function canUpdateCatalogClassification(
  current: { category: string; subcategory: string | null },
  next: { category: string; subcategory: string | null },
): boolean {
  return (current.category === next.category && current.subcategory === next.subcategory)
    || isValidCatalogClassification(next.category, next.subcategory);
}

/** Listing filters keep populated legacy routes available without making them assignable. */
export function availableCatalogSubcategories(
  category: string,
  counts: Array<{ category: string; subcategory: string | null; count: number }>,
) {
  if (!isCatalogCategory(category)) return [];
  const canonical = catalogSubcategories[category].filter((option) => counts.some((row) =>
    row.category === category && row.subcategory === option.value && row.count > 0,
  ));
  const legacy = (catalogLegacySubcategories[category] || []).filter((option) => counts.some((row) =>
    row.category === category && row.subcategory === option.value && row.count > 0,
  ));
  return [...canonical, ...legacy];
}

export function mergeCatalogSubcategoryCount(
  counts: Array<{ category: string; subcategory: string | null; count: number }>,
  category: string,
  subcategory: string,
  verifiedCount: number,
) {
  if (!Number.isFinite(verifiedCount) || verifiedCount <= 0 || !isCatalogCategory(category)) return counts;
  if (!catalogSubcategories[category].some((item) => item.value === subcategory)) return counts;

  const existing = counts.find((row) => row.category === category && row.subcategory === subcategory);
  if (existing) {
    return counts.map((row) => row === existing ? { ...row, count: verifiedCount } : row);
  }
  return [...counts, { category, subcategory, count: verifiedCount }];
}
