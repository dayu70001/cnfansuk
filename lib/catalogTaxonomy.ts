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
  "outerwear/jackets": {
    label: "Jackets",
    h1: "Jackets",
    title: "Jackets UK | Everyday Outerwear | CNFans UK",
    description: "Browse everyday jackets in practical weights and cuts, with sizing guidance and pre-dispatch checks for UK, European and US buyers.",
  },
  "outerwear/puffers": {
    label: "Puffer Jackets",
    h1: "Puffer Jackets",
    title: "Puffer Jackets UK | Padded & Down Outerwear | CNFans UK",
    description: "Explore padded and down puffer jackets for colder weather, with general guidance on layering room and everyday fit — check each listing for product specifics.",
  },
  "outerwear/coats": {
    label: "Coats",
    h1: "Coats",
    title: "Coats UK | Longer-Line Outerwear | CNFans UK",
    description: "Browse coats built for colder UK layering, with practical notes on length, warmth and fit over knitwear or hoodies.",
  },
  "outerwear/gilets": {
    label: "Gilets",
    h1: "Gilets",
    title: "Gilets & Bodywarmers UK | Layering Outerwear | CNFans UK",
    description: "Shop padded and lightweight gilets designed to layer smoothly over hoodies, sweatshirts and knitwear.",
  },
  "outerwear/bomber-jackets": {
    label: "Bomber Jackets",
    h1: "Bomber Jackets",
    title: "Bomber Jackets UK | Ribbed-Hem Outerwear | CNFans UK",
    description: "Explore bomber jackets with structured shoulders and ribbed hems, with clear notes on chest ease and everyday layering.",
  },
  "outerwear/windbreakers": {
    label: "Windbreakers",
    h1: "Windbreakers",
    title: "Windbreakers UK | Lightweight Shell Jackets | CNFans UK",
    description: "Browse lightweight windbreakers and hooded shell jackets for changeable UK weather, commuting and casual layering.",
  },
  "outerwear/overshirts": {
    label: "Overshirts",
    h1: "Overshirts",
    title: "Overshirts & Shackets UK | Mid-Season Layers | CNFans UK",
    description: "Shop structured overshirts designed to sit between a shirt and a light jacket for spring and autumn layering.",
  },
  "tops/t-shirts": {
    label: "T-Shirts",
    h1: "T-Shirts",
    title: "T-Shirts UK | Everyday & Graphic Tees | CNFans UK",
    description: "Shop everyday T-shirts in regular and relaxed cuts, with guidance on fabric weight, shoulder drop and sizing.",
  },
  "tops/polo-shirts": {
    label: "Polo Shirts",
    h1: "Polo Shirts",
    title: "Polo Shirts UK | Collared Everyday Tops | CNFans UK",
    description: "Browse collared polo shirts in everyday cuts, with general sizing notes on shoulder and sleeve fit — check each listing for fabric details.",
  },
  "tops/hoodies": {
    label: "Hoodies",
    h1: "Hoodies",
    title: "Hoodies UK | Pullover & Zip Hoodies | CNFans UK",
    description: "Browse pullover and zip hoodies for daily wear and layering, with practical guidance on chest ease, shoulder fit and flat measurements.",
  },
  "tops/sweatshirts": {
    label: "Sweatshirts",
    h1: "Sweatshirts",
    title: "Sweatshirts UK | Crewneck Layers | CNFans UK",
    description: "Browse sweatshirts and crewneck layers for everyday wear and clean layering under outerwear — check each listing for fabric and design details.",
  },
  "tops/shirts": {
    label: "Shirts",
    h1: "Shirts",
    title: "Shirts UK | Casual Button-Up Tops | CNFans UK",
    description: "Explore casual button-up shirts for standalone wear and open layering, with clear notes on collar shape and fit.",
  },
  "tops/sweaters": {
    label: "Sweaters",
    h1: "Sweaters",
    title: "Sweaters UK | Knitwear Archive | CNFans UK",
    description: "Historical sweaters archive route. Browse current knitted jumpers and cardigans across our live Tops catalogue.",
  },
  "tops/knitwear": {
    label: "Knitwear",
    h1: "Knitwear",
    title: "Knitwear UK | Jumpers & Cardigans Archive | CNFans UK",
    description: "Historical knitwear archive route. Browse current jumpers and cardigans across our live Tops catalogue.",
  },
  "tops/jumpers": {
    label: "Jumpers",
    h1: "Jumpers",
    title: "Jumpers UK | Knitted Pullovers | CNFans UK",
    description: "Browse knitted jumpers and crewnecks for cooler UK weather, with practical notes on knit texture, layering and fit.",
  },
  "tops/cardigans": {
    label: "Cardigans",
    h1: "Cardigans",
    title: "Cardigans UK | Open-Front Knitwear | CNFans UK",
    description: "Explore button-up and zip cardigans for easy layering over tees and shirts, with clear sizing guidance.",
  },
  "bottoms/jeans": {
    label: "Jeans",
    h1: "Jeans",
    title: "Jeans UK | Straight, Relaxed & Baggy Denim | CNFans UK",
    description: "Shop everyday denim in straight, relaxed and baggy cuts, with practical notes on rise, thigh ease and inside-leg length.",
  },
  "bottoms/trousers": {
    label: "Trousers",
    h1: "Trousers",
    title: "Trousers UK | Casual Everyday Bottoms | CNFans UK",
    description: "Browse casual trousers for everyday outfits, with practical guidance on rise, leg shape and finished hem length.",
  },
  "bottoms/cargo-trousers": {
    label: "Cargo Trousers",
    h1: "Cargo Trousers",
    title: "Cargo Trousers UK | Utility Bottoms | CNFans UK",
    description: "Browse utility cargo trousers with practical fit guidance on pocket placement, thigh room and leg length.",
  },
  "bottoms/joggers": {
    label: "Joggers",
    h1: "Joggers",
    title: "Joggers UK | Relaxed Everyday Bottoms | CNFans UK",
    description: "Explore everyday joggers and relaxed bottoms, with general sizing notes on waistbands, rise and inside leg.",
  },
  "bottoms/shorts": {
    label: "Shorts",
    h1: "Shorts",
    title: "Shorts UK | Casual & Denim Shorts | CNFans UK",
    description: "Explore casual and denim shorts for warmer weather, with practical guidance on outseam length and fit.",
  },
  "co-ords-sets/tracksuits": {
    label: "Tracksuits",
    h1: "Tracksuits",
    title: "Tracksuits UK | Coordinated Two-Piece Sets | CNFans UK",
    description: "Shop coordinated tracksuits combining matching tops and joggers, with sizing advice for checking both halves.",
  },
  "co-ords-sets/casual-co-ords": {
    label: "Casual Co-ords",
    h1: "Casual Co-ords",
    title: "Casual Co-ords UK | Matching Everyday Outfits | CNFans UK",
    description: "Browse casual co-ord sets designed to wear together or split as separates across everyday outfits.",
  },
  "co-ords-sets/tailored-sets": {
    label: "Tailored Sets",
    h1: "Tailored Sets",
    title: "Tailored Sets UK | Structured Two-Piece Outfits | CNFans UK",
    description: "Browse structured two-piece sets and tailored co-ords with clear product details and measurement guidance.",
  },
  "co-ords-sets/knitwear-sets": {
    label: "Knitwear Sets",
    h1: "Knitwear Sets",
    title: "Knitwear Sets UK | Matching Knitted Outfits | CNFans UK",
    description: "Browse coordinated knitwear sets designed for soft drape and easy seasonal layering.",
  },
  "co-ords-sets/denim-sets": {
    label: "Denim Sets",
    h1: "Denim Sets",
    title: "Denim Sets UK | Matching Jackets & Jeans | CNFans UK",
    description: "Browse coordinated denim sets pairing matching washes across jackets and jeans.",
  },
  "co-ords-sets/matching-sets": {
    label: "Matching Sets",
    h1: "Matching Sets",
    title: "Matching Sets UK | Coordinated Clothing Sets | CNFans UK",
    description: "Explore coordinated clothing sets with matching fabrics and colours, plus sizing help for top and bottom fits.",
  },
  "co-ords-sets/shorts-sets": {
    label: "Shorts Sets",
    h1: "Shorts Sets",
    title: "Shorts Sets UK | Coordinated Sets Archive | CNFans UK",
    description: "Historical shorts sets archive route. Browse current casual co-ords and tracksuits in our live Co-ords & Sets catalogue.",
  },
  "co-ords-sets/trouser-sets": {
    label: "Trouser Sets",
    h1: "Trouser Sets",
    title: "Trouser Sets UK | Coordinated Sets Archive | CNFans UK",
    description: "Historical trouser sets archive route. Browse current tracksuits and casual co-ords in our live Co-ords & Sets catalogue.",
  },
};

function seoFor(category: string, value: string, label: string): CatalogSeoSubcategory {
  const key = `${category}/${value}`;
  const retained = retainedSeoCopy[key];
  if (retained) return { category: category as CatalogCategoryValue, value, ...retained };
  return {
    category: category as CatalogCategoryValue,
    value,
    label,
    h1: label,
    title: `${label} UK | CNFans UK`,
    description: `Browse ${label.toLowerCase()} with practical product details, sizing information and UK, European & US delivery options.`,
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
