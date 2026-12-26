import type { ProductMediaAsset } from "@/lib/types";

export type SizeGlossaryGroup = "tops" | "bottoms" | "sets" | "general";

export type SizeGlossaryRow = {
  zh: string;
  en: string;
};

export type SizeChartGlossary = {
  group: SizeGlossaryGroup;
  sections: Array<{
    heading?: string;
    rows: SizeGlossaryRow[];
  }>;
  toleranceNote?: string;
};

const TOPS_ROWS: SizeGlossaryRow[] = [
  { zh: "尺码", en: "Size" },
  { zh: "衣长", en: "Garment Length" },
  { zh: "胸围", en: "Chest Measurement" },
  { zh: "肩宽", en: "Shoulder Width" },
  { zh: "袖长", en: "Sleeve Length" },
];

const BOTTOMS_ROWS: SizeGlossaryRow[] = [
  { zh: "尺码", en: "Size" },
  { zh: "腰围", en: "Waist Measurement" },
  { zh: "臀围", en: "Hip Measurement" },
  { zh: "裤长", en: "Trouser Length" },
  { zh: "裤脚宽", en: "Leg Opening Width" },
  { zh: "档长", en: "Rise" },
];

const GENERAL_ROWS: SizeGlossaryRow[] = [
  { zh: "尺码", en: "Size" },
  { zh: "长", en: "Length" },
  { zh: "宽", en: "Width" },
  { zh: "高", en: "Height" },
];

const SETS_SLUGS = new Set([
  "co-ords-sets",
  "co-ords-and-sets",
  "sets",
  "tracksuits",
  "matching-sets",
]);

const BOTTOMS_SLUGS = new Set([
  "bottoms",
  "trousers",
  "jeans",
  "shorts",
  "joggers",
  "track-pants",
  "cargo-pants",
  "pants",
  "skirts",
]);

const TOPS_SLUGS = new Set([
  "outerwear",
  "tops",
  "jackets",
  "coats",
  "down-jackets",
  "puffers",
  "vests",
  "gilets",
  "hoodies",
  "sweatshirts",
  "knitwear",
  "sweaters",
  "jumpers",
  "cardigans",
  "t-shirts",
  "tees",
  "shirts",
  "polos",
  "polo-shirts",
  "zip-hoodies",
]);

export function resolveSizeGlossaryGroup(category: string, subcategory = ""): SizeGlossaryGroup {
  const cat = String(category || "").trim().toLowerCase();
  const sub = String(subcategory || "").trim().toLowerCase();

  if (SETS_SLUGS.has(cat) || SETS_SLUGS.has(sub)) return "sets";
  if (BOTTOMS_SLUGS.has(cat) || BOTTOMS_SLUGS.has(sub)) return "bottoms";
  if (TOPS_SLUGS.has(cat) || TOPS_SLUGS.has(sub)) return "tops";
  return "general";
}

export function getSizeChartGlossary(
  category: string,
  subcategory = "",
  items: ProductMediaAsset[] = [],
): SizeChartGlossary {
  const group = resolveSizeGlossaryGroup(category, subcategory);

  // Prefer verified per-chart extracted headers & explicit tolerance note when available.
  // Never invent tolerance notes or weight rows when absent from the supplier chart.
  const firstMeta = items.find((item) => item.meta && (
    (Array.isArray(item.meta.glossaryRows) && item.meta.glossaryRows.length > 0)
    || Boolean(item.meta.toleranceNote)
  ))?.meta;

  const toleranceNote = typeof firstMeta?.toleranceNote === "string"
    ? firstMeta.toleranceNote.trim()
    : "";

  const detectedRows = Array.isArray(firstMeta?.glossaryRows)
    ? firstMeta.glossaryRows
        .map((row) => ({
          zh: String(row?.zh || "").trim(),
          en: String(row?.en || "").trim(),
        }))
        .filter((row) => row.zh && row.en)
    : [];

  if (detectedRows.length > 0) {
    return {
      group,
      sections: [{ rows: detectedRows }],
      ...(toleranceNote ? { toleranceNote } : {}),
    };
  }

  if (group === "sets") {
    return {
      group,
      sections: [
        { heading: "Top", rows: TOPS_ROWS },
        { heading: "Trousers", rows: BOTTOMS_ROWS },
      ],
      ...(toleranceNote ? { toleranceNote } : {}),
    };
  }
  if (group === "bottoms") {
    return {
      group,
      sections: [{ rows: BOTTOMS_ROWS }],
      ...(toleranceNote ? { toleranceNote } : {}),
    };
  }
  if (group === "tops") {
    return {
      group,
      sections: [{ rows: TOPS_ROWS }],
      ...(toleranceNote ? { toleranceNote } : {}),
    };
  }
  return {
    group,
    sections: [{ rows: GENERAL_ROWS }],
    ...(toleranceNote ? { toleranceNote } : {}),
  };
}
