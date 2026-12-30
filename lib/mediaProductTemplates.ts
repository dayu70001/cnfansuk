// Deterministic Taxonomy 2.0 product media template engine (Media Library V3.1).
// Uses existing CNFANS Taxonomy 2.0 categories/subcategories directly without AI inference
// and keeps historical single-garment measurement keys & legacy slots fully readable.

import type { MeasureKind, PhotoRole } from "./mediaQuickUpload";

export type ProductMediaTemplateId = "tops" | "bottoms" | "sets" | "generic";
export type ProductMediaRegion = "upper" | "lower" | "general";

export type TemplateSlot = PhotoRole & {
  /** Stable slot identifier stored in media_fit_case_assets.media_slot. */
  key: string;
  /** Structured measurement key stored in media_fit_measurements.measurement_key (only for measurement slots). */
  measurementKey?: string;
  /** Garment region (used to split Sets into Upper & Lower sections). */
  region: ProductMediaRegion;
  /** Legacy media_slot or tag keys accepted when loading older cases into this slot. */
  legacySlots?: readonly string[];
  /** Legacy Chinese tag names accepted when loading pre-V3 cases without media_slot. */
  legacyTags?: readonly string[];
};

export type ProductMediaTemplate = {
  id: ProductMediaTemplateId;
  labelZh: string;
  labelEn: string;
  /** Whether the template uses separate editable top & bottom actual sizes. */
  splitSizes: boolean;
  /** Regions shown in order in the CaseEditor modal. */
  sections: ReadonlyArray<{
    id: ProductMediaRegion;
    titleZh: string;
    photoSlots: readonly TemplateSlot[];
    measurementSlots: readonly TemplateSlot[];
  }>;
  /** All structured slots (photo + measurement) across every section. */
  allSlots: readonly TemplateSlot[];
  /** All structured measurement slots across every section. */
  measurementSlots: readonly TemplateSlot[];
};

// Unified structured measurement definitions (all values stored in cm).
// Flat Chest Width and Flat Waist Width explicitly represent single-side flat measurements,
// never full chest or waist circumference.
export const UNIFIED_MEASUREMENTS = {
  flatChestWidth: {
    measurementKey: "upper:chest-width",
    zh: "平铺胸宽",
    en: "Flat Chest Width",
    kind: "flat-width" as MeasureKind,
  },
  bodyLength: {
    measurementKey: "upper:body-length",
    zh: "衣长",
    en: "Body Length",
    kind: "length" as MeasureKind,
  },
  sleeveLength: {
    measurementKey: "upper:sleeve-length",
    zh: "袖长",
    en: "Sleeve Length",
    kind: "length" as MeasureKind,
  },
  flatWaistWidth: {
    measurementKey: "trousers:waist-width",
    zh: "平铺腰宽",
    en: "Flat Waist Width",
    kind: "flat-width" as MeasureKind,
  },
  trouserLength: {
    measurementKey: "trousers:trouser-length",
    zh: "裤长",
    en: "Trouser Length",
    kind: "length" as MeasureKind,
  },
} as const;

const TOP_PHOTO_SLOTS: readonly TemplateSlot[] = [
  { key: "front", zh: "正面", en: "Front View", region: "upper", legacyTags: ["正面"] },
  { key: "back", zh: "背面", en: "Back View", region: "upper", legacyTags: ["背面", "反面"] },
  { key: "inside", zh: "内部", en: "Inside View", region: "upper", legacyTags: ["内部", "内里"] },
];

const TOP_MEASUREMENT_SLOTS: readonly TemplateSlot[] = [
  {
    key: "chest-width",
    measurementKey: UNIFIED_MEASUREMENTS.flatChestWidth.measurementKey,
    zh: UNIFIED_MEASUREMENTS.flatChestWidth.zh,
    en: UNIFIED_MEASUREMENTS.flatChestWidth.en,
    kind: UNIFIED_MEASUREMENTS.flatChestWidth.kind,
    region: "upper",
    legacyTags: ["平铺胸宽"],
  },
  {
    key: "body-length",
    measurementKey: UNIFIED_MEASUREMENTS.bodyLength.measurementKey,
    zh: UNIFIED_MEASUREMENTS.bodyLength.zh,
    en: UNIFIED_MEASUREMENTS.bodyLength.en,
    kind: UNIFIED_MEASUREMENTS.bodyLength.kind,
    region: "upper",
    legacyTags: ["衣长"],
  },
  {
    key: "sleeve-length",
    measurementKey: UNIFIED_MEASUREMENTS.sleeveLength.measurementKey,
    zh: UNIFIED_MEASUREMENTS.sleeveLength.zh,
    en: UNIFIED_MEASUREMENTS.sleeveLength.en,
    kind: UNIFIED_MEASUREMENTS.sleeveLength.kind,
    region: "upper",
    legacyTags: ["袖长"],
  },
];

const BOTTOM_PHOTO_SLOTS: readonly TemplateSlot[] = [
  { key: "front", zh: "正面", en: "Front View", region: "lower", legacyTags: ["正面"] },
  { key: "back", zh: "背面", en: "Back View", region: "lower", legacyTags: ["背面", "反面"] },
];

const BOTTOM_MEASUREMENT_SLOTS: readonly TemplateSlot[] = [
  {
    key: "waist-width",
    measurementKey: UNIFIED_MEASUREMENTS.flatWaistWidth.measurementKey,
    zh: UNIFIED_MEASUREMENTS.flatWaistWidth.zh,
    en: UNIFIED_MEASUREMENTS.flatWaistWidth.en,
    kind: UNIFIED_MEASUREMENTS.flatWaistWidth.kind,
    region: "lower",
    legacyTags: ["平铺腰宽"],
  },
  {
    key: "trouser-length",
    measurementKey: UNIFIED_MEASUREMENTS.trouserLength.measurementKey,
    zh: UNIFIED_MEASUREMENTS.trouserLength.zh,
    en: UNIFIED_MEASUREMENTS.trouserLength.en,
    kind: UNIFIED_MEASUREMENTS.trouserLength.kind,
    region: "lower",
    legacyTags: ["裤长"],
  },
];

const SET_TOP_PHOTO_SLOTS: readonly TemplateSlot[] = [
  { key: "top-front", zh: "正面", en: "Top Front View", region: "upper", legacySlots: ["front"], legacyTags: ["正面"] },
  { key: "top-back", zh: "背面", en: "Top Back View", region: "upper", legacySlots: ["back"], legacyTags: ["背面", "反面"] },
  { key: "top-inside", zh: "内部", en: "Top Inside View", region: "upper", legacySlots: ["inside"], legacyTags: ["内部", "内里"] },
];

const SET_TOP_MEASUREMENT_SLOTS: readonly TemplateSlot[] = [
  {
    key: "top-chest-width",
    measurementKey: UNIFIED_MEASUREMENTS.flatChestWidth.measurementKey,
    zh: UNIFIED_MEASUREMENTS.flatChestWidth.zh,
    en: UNIFIED_MEASUREMENTS.flatChestWidth.en,
    kind: UNIFIED_MEASUREMENTS.flatChestWidth.kind,
    region: "upper",
    legacySlots: ["chest-width"],
    legacyTags: ["平铺胸宽"],
  },
  {
    key: "top-body-length",
    measurementKey: UNIFIED_MEASUREMENTS.bodyLength.measurementKey,
    zh: UNIFIED_MEASUREMENTS.bodyLength.zh,
    en: UNIFIED_MEASUREMENTS.bodyLength.en,
    kind: UNIFIED_MEASUREMENTS.bodyLength.kind,
    region: "upper",
    legacySlots: ["body-length"],
    legacyTags: ["衣长"],
  },
  {
    key: "top-sleeve-length",
    measurementKey: UNIFIED_MEASUREMENTS.sleeveLength.measurementKey,
    zh: UNIFIED_MEASUREMENTS.sleeveLength.zh,
    en: UNIFIED_MEASUREMENTS.sleeveLength.en,
    kind: UNIFIED_MEASUREMENTS.sleeveLength.kind,
    region: "upper",
    legacySlots: ["sleeve-length"],
    legacyTags: ["袖长"],
  },
];

const SET_BOTTOM_PHOTO_SLOTS: readonly TemplateSlot[] = [
  { key: "bottom-front", zh: "正面", en: "Bottom Front View", region: "lower" },
  { key: "bottom-back", zh: "背面", en: "Bottom Back View", region: "lower" },
];

const SET_BOTTOM_MEASUREMENT_SLOTS: readonly TemplateSlot[] = [
  {
    key: "bottom-waist-width",
    measurementKey: UNIFIED_MEASUREMENTS.flatWaistWidth.measurementKey,
    zh: UNIFIED_MEASUREMENTS.flatWaistWidth.zh,
    en: UNIFIED_MEASUREMENTS.flatWaistWidth.en,
    kind: UNIFIED_MEASUREMENTS.flatWaistWidth.kind,
    region: "lower",
    legacySlots: ["waist-width"],
    legacyTags: ["平铺腰宽"],
  },
  {
    key: "bottom-trouser-length",
    measurementKey: UNIFIED_MEASUREMENTS.trouserLength.measurementKey,
    zh: UNIFIED_MEASUREMENTS.trouserLength.zh,
    en: UNIFIED_MEASUREMENTS.trouserLength.en,
    kind: UNIFIED_MEASUREMENTS.trouserLength.kind,
    region: "lower",
    legacySlots: ["trouser-length"],
    legacyTags: ["裤长"],
  },
];

const GENERIC_PHOTO_SLOTS: readonly TemplateSlot[] = [
  { key: "front", zh: "正面", en: "Front View", region: "general", legacyTags: ["正面"] },
  { key: "back", zh: "背面", en: "Back View", region: "general", legacyTags: ["背面", "反面"] },
  { key: "detail", zh: "细节", en: "Detail View", region: "general", legacyTags: ["其他细节", "细节"] },
];

export const PRODUCT_MEDIA_TEMPLATES: Readonly<Record<ProductMediaTemplateId, ProductMediaTemplate>> = {
  tops: {
    id: "tops",
    labelZh: "上衣模板",
    labelEn: "Tops Template",
    splitSizes: false,
    sections: [{
      id: "upper",
      titleZh: "上衣",
      photoSlots: TOP_PHOTO_SLOTS,
      measurementSlots: TOP_MEASUREMENT_SLOTS,
    }],
    allSlots: [...TOP_PHOTO_SLOTS, ...TOP_MEASUREMENT_SLOTS],
    measurementSlots: TOP_MEASUREMENT_SLOTS,
  },
  bottoms: {
    id: "bottoms",
    labelZh: "裤子模板",
    labelEn: "Bottoms Template",
    splitSizes: false,
    sections: [{
      id: "lower",
      titleZh: "裤子",
      photoSlots: BOTTOM_PHOTO_SLOTS,
      measurementSlots: BOTTOM_MEASUREMENT_SLOTS,
    }],
    allSlots: [...BOTTOM_PHOTO_SLOTS, ...BOTTOM_MEASUREMENT_SLOTS],
    measurementSlots: BOTTOM_MEASUREMENT_SLOTS,
  },
  sets: {
    id: "sets",
    labelZh: "套装模板",
    labelEn: "Sets Template",
    splitSizes: true,
    sections: [
      {
        id: "upper",
        titleZh: "上衣区域",
        photoSlots: SET_TOP_PHOTO_SLOTS,
        measurementSlots: SET_TOP_MEASUREMENT_SLOTS,
      },
      {
        id: "lower",
        titleZh: "裤子区域",
        photoSlots: SET_BOTTOM_PHOTO_SLOTS,
        measurementSlots: SET_BOTTOM_MEASUREMENT_SLOTS,
      },
    ],
    allSlots: [
      ...SET_TOP_PHOTO_SLOTS,
      ...SET_TOP_MEASUREMENT_SLOTS,
      ...SET_BOTTOM_PHOTO_SLOTS,
      ...SET_BOTTOM_MEASUREMENT_SLOTS,
    ],
    measurementSlots: [...SET_TOP_MEASUREMENT_SLOTS, ...SET_BOTTOM_MEASUREMENT_SLOTS],
  },
  generic: {
    id: "generic",
    labelZh: "通用模板",
    labelEn: "General Template",
    splitSizes: false,
    sections: [{
      id: "general",
      titleZh: "通用商品",
      photoSlots: GENERIC_PHOTO_SLOTS,
      measurementSlots: [],
    }],
    allSlots: GENERIC_PHOTO_SLOTS,
    measurementSlots: [],
  },
};

export const TEMPLATE_LIST: readonly ProductMediaTemplate[] = [
  PRODUCT_MEDIA_TEMPLATES.tops,
  PRODUCT_MEDIA_TEMPLATES.bottoms,
  PRODUCT_MEDIA_TEMPLATES.sets,
  PRODUCT_MEDIA_TEMPLATES.generic,
];

export type NumericMeasurementField = {
  measurementKey: string;
  zh: string;
  en: string;
  kind: MeasureKind;
  region: ProductMediaRegion;
};

/**
 * Structured actual-garment measurement fields (all in cm, optional, flat widths never multiplied/divided).
 * Directly reuses existing UNIFIED_MEASUREMENTS keys (`upper:chest-width`, `upper:body-length`,
 * `upper:sleeve-length`, `trousers:waist-width`, `trousers:trouser-length`) plus standard flat-garment keys.
 */
export const UPPER_NUMERIC_MEASUREMENTS: readonly NumericMeasurementField[] = [
  {
    measurementKey: UNIFIED_MEASUREMENTS.flatChestWidth.measurementKey,
    zh: "胸宽（平铺）",
    en: UNIFIED_MEASUREMENTS.flatChestWidth.en,
    kind: "flat-width",
    region: "upper",
  },
  {
    measurementKey: UNIFIED_MEASUREMENTS.bodyLength.measurementKey,
    zh: "衣长",
    en: UNIFIED_MEASUREMENTS.bodyLength.en,
    kind: "length",
    region: "upper",
  },
  {
    measurementKey: UNIFIED_MEASUREMENTS.sleeveLength.measurementKey,
    zh: "袖长",
    en: UNIFIED_MEASUREMENTS.sleeveLength.en,
    kind: "length",
    region: "upper",
  },
  {
    measurementKey: "upper:shoulder-width",
    zh: "肩宽",
    en: "Shoulder Width",
    kind: "flat-width",
    region: "upper",
  },
];

export const LOWER_NUMERIC_MEASUREMENTS: readonly NumericMeasurementField[] = [
  {
    measurementKey: UNIFIED_MEASUREMENTS.flatWaistWidth.measurementKey,
    zh: "腰宽（平铺）",
    en: UNIFIED_MEASUREMENTS.flatWaistWidth.en,
    kind: "flat-width",
    region: "lower",
  },
  {
    measurementKey: UNIFIED_MEASUREMENTS.trouserLength.measurementKey,
    zh: "裤长",
    en: UNIFIED_MEASUREMENTS.trouserLength.en,
    kind: "length",
    region: "lower",
  },
  {
    measurementKey: "trousers:hip-width",
    zh: "臀宽（平铺）",
    en: "Flat Hip Width",
    kind: "flat-width",
    region: "lower",
  },
  {
    measurementKey: "trousers:thigh-width",
    zh: "大腿宽（平铺）",
    en: "Flat Thigh Width",
    kind: "flat-width",
    region: "lower",
  },
  {
    measurementKey: "trousers:hem-width",
    zh: "裤脚宽（平铺）",
    en: "Flat Hem Width",
    kind: "flat-width",
    region: "lower",
  },
];

export const ALL_STANDARD_NUMERIC_MEASUREMENTS: readonly NumericMeasurementField[] = [
  ...UPPER_NUMERIC_MEASUREMENTS,
  ...LOWER_NUMERIC_MEASUREMENTS,
];

export function getTemplateNumericMeasurementSections(templateId: ProductMediaTemplateId): ReadonlyArray<{
  region: ProductMediaRegion;
  titleZh: string;
  fields: readonly NumericMeasurementField[];
}> {
  if (templateId === "tops") {
    return [{ region: "upper", titleZh: "上衣实际测量数据", fields: UPPER_NUMERIC_MEASUREMENTS }];
  }
  if (templateId === "bottoms") {
    return [{ region: "lower", titleZh: "裤子实际测量数据", fields: LOWER_NUMERIC_MEASUREMENTS }];
  }
  if (templateId === "sets") {
    return [
      { region: "upper", titleZh: "上衣实际测量数据", fields: UPPER_NUMERIC_MEASUREMENTS },
      { region: "lower", titleZh: "裤子实际测量数据", fields: LOWER_NUMERIC_MEASUREMENTS },
    ];
  }
  return [];
}

const NUMERIC_MEASUREMENT_BY_KEY: ReadonlyMap<string, NumericMeasurementField> = new Map(
  ALL_STANDARD_NUMERIC_MEASUREMENTS.map((field) => [field.measurementKey, field]),
);

export function getStandardNumericMeasurement(measurementKey: string): NumericMeasurementField | undefined {
  return NUMERIC_MEASUREMENT_BY_KEY.get(measurementKey);
}

const TOPS_CATEGORIES = new Set(["tops", "outerwear"]);
const BOTTOMS_CATEGORIES = new Set(["bottoms"]);
const SETS_CATEGORIES = new Set(["co-ords-sets"]);

const TOPS_SUBCATEGORIES = new Set([
  "t-shirts", "polo-shirts", "shirts", "hoodies", "sweatshirts", "jumpers", "cardigans",
  "sweaters", "knitwear",
  "jackets", "puffers", "coats", "gilets", "bomber-jackets", "windbreakers", "overshirts",
]);
const BOTTOMS_SUBCATEGORIES = new Set([
  "jeans", "trousers", "cargo-trousers", "joggers", "shorts",
]);
const SETS_SUBCATEGORIES = new Set([
  "tracksuits", "casual-co-ords", "tailored-sets", "knitwear-sets", "denim-sets",
  "matching-sets", "trouser-sets", "shorts-sets",
]);

function cleanToken(value?: string | null): string {
  return (value || "").trim().toLowerCase();
}

export function isValidProductMediaTemplateId(value: unknown): value is ProductMediaTemplateId {
  return value === "tops" || value === "bottoms" || value === "sets" || value === "generic";
}

/**
 * Resolves the Product Media Template deterministically from Taxonomy 2.0 category/subcategory.
 * Never forces unknown or missing classifications into the Tops template; uses "generic" instead.
 */
export function resolveProductMediaTemplate(input: {
  category?: string | null;
  subcategory?: string | null;
  savedTemplate?: string | null;
}): ProductMediaTemplateId {
  if (isValidProductMediaTemplateId(input.savedTemplate)) return input.savedTemplate;

  const category = cleanToken(input.category);
  const subcategory = cleanToken(input.subcategory);

  if (SETS_CATEGORIES.has(category)) return "sets";
  if (BOTTOMS_CATEGORIES.has(category)) return "bottoms";
  if (TOPS_CATEGORIES.has(category)) return "tops";

  // When top-level category is absent, fall back strictly to known Taxonomy 2.0 subcategory IDs.
  if (!category && subcategory) {
    if (SETS_SUBCATEGORIES.has(subcategory)) return "sets";
    if (BOTTOMS_SUBCATEGORIES.has(subcategory)) return "bottoms";
    if (TOPS_SUBCATEGORIES.has(subcategory)) return "tops";
  }

  return "generic";
}

export function getProductMediaTemplate(id: ProductMediaTemplateId): ProductMediaTemplate {
  return PRODUCT_MEDIA_TEMPLATES[id];
}

// Non-destructive slot remapping when switching between templates.
// Any slot without an exact semantic counterpart in the target template stays untouched
// in the slots dictionary so switching templates never silently deletes uploaded photos.
const SLOT_BRIDGE: Readonly<Record<string, Readonly<Record<ProductMediaTemplateId, string>>>> = {
  front: { tops: "front", bottoms: "front", sets: "top-front", generic: "front" },
  back: { tops: "back", bottoms: "back", sets: "top-back", generic: "back" },
  inside: { tops: "inside", bottoms: "inside", sets: "top-inside", generic: "inside" },
  "chest-width": { tops: "chest-width", bottoms: "chest-width", sets: "top-chest-width", generic: "chest-width" },
  "body-length": { tops: "body-length", bottoms: "body-length", sets: "top-body-length", generic: "body-length" },
  "sleeve-length": { tops: "sleeve-length", bottoms: "sleeve-length", sets: "top-sleeve-length", generic: "sleeve-length" },
  "waist-width": { tops: "waist-width", bottoms: "waist-width", sets: "bottom-waist-width", generic: "waist-width" },
  "trouser-length": { tops: "trouser-length", bottoms: "trouser-length", sets: "bottom-trouser-length", generic: "trouser-length" },
  "top-front": { tops: "front", bottoms: "top-front", sets: "top-front", generic: "front" },
  "top-back": { tops: "back", bottoms: "top-back", sets: "top-back", generic: "back" },
  "top-inside": { tops: "inside", bottoms: "top-inside", sets: "top-inside", generic: "top-inside" },
  "top-chest-width": { tops: "chest-width", bottoms: "top-chest-width", sets: "top-chest-width", generic: "top-chest-width" },
  "top-body-length": { tops: "body-length", bottoms: "top-body-length", sets: "top-body-length", generic: "top-body-length" },
  "top-sleeve-length": { tops: "sleeve-length", bottoms: "top-sleeve-length", sets: "top-sleeve-length", generic: "top-sleeve-length" },
  "bottom-front": { tops: "bottom-front", bottoms: "front", sets: "bottom-front", generic: "bottom-front" },
  "bottom-back": { tops: "bottom-back", bottoms: "back", sets: "bottom-back", generic: "bottom-back" },
  "bottom-waist-width": { tops: "bottom-waist-width", bottoms: "waist-width", sets: "bottom-waist-width", generic: "bottom-waist-width" },
  "bottom-trouser-length": { tops: "bottom-trouser-length", bottoms: "trouser-length", sets: "bottom-trouser-length", generic: "bottom-trouser-length" },
};

/**
 * Remaps slot photos safely when the user switches templates manually.
 * Never drops or overwrites an occupied slot: if the mapped target key is already occupied,
 * the photo stays at its previous key and remains visible in the preserved-items section.
 */
export function remapSlotsForTemplate<T>(
  current: Readonly<Record<string, T>>,
  fromTemplate: ProductMediaTemplateId,
  targetTemplate: ProductMediaTemplateId,
): Record<string, T> {
  if (fromTemplate === targetTemplate) return { ...current };
  const next: Record<string, T> = {};
  const deferred: Array<[string, T]> = [];
  for (const [key, value] of Object.entries(current)) {
    // From bottoms -> sets, "front"/"back" belong to the lower region, not upper.
    let mapped = SLOT_BRIDGE[key]?.[targetTemplate] || key;
    if (fromTemplate === "bottoms" && targetTemplate === "sets") {
      if (key === "front") mapped = "bottom-front";
      else if (key === "back") mapped = "bottom-back";
    }
    if (!Object.prototype.hasOwnProperty.call(next, mapped)) {
      next[mapped] = value;
    } else {
      deferred.push([key, value]);
    }
  }
  for (const [key, value] of deferred) {
    if (!Object.prototype.hasOwnProperty.call(next, key)) {
      next[key] = value;
    } else {
      next[`preserved-${key}`] = value;
    }
  }
  return next;
}

const KNOWN_SLOT_MAP: ReadonlyMap<string, TemplateSlot> = new Map(
  TEMPLATE_LIST.flatMap((tpl) => tpl.allSlots.map((slot) => [slot.key, slot] as const)),
);

export function describeSlot(slotKey: string): { zh: string; en: string; kind?: MeasureKind } {
  const known = KNOWN_SLOT_MAP.get(slotKey);
  if (known) {
    const prefix = known.key.startsWith("top-") ? "上衣·" : known.key.startsWith("bottom-") ? "裤子·" : "";
    return { zh: `${prefix}${known.zh}`, en: known.en, kind: known.kind };
  }
  return { zh: slotKey || "补充照片", en: "Additional View" };
}

export function formatCombinedSetSize(topSize: string, bottomSize: string): string {
  const top = topSize.trim();
  const bottom = bottomSize.trim();
  if (!top && !bottom) return "";
  if (top && !bottom) return top;
  if (!top && bottom) return bottom;
  if (top.toLowerCase() === bottom.toLowerCase()) return top;
  return `上衣 ${top} / 裤子 ${bottom}`.slice(0, 60);
}

export function parseInitialSetSizes(input: {
  topActualSize?: string | null;
  bottomActualSize?: string | null;
  actualMadeSize?: string | null;
  orderSize?: string | null;
}): { topSize: string; bottomSize: string } {
  const fallback = (input.actualMadeSize || input.orderSize || "").trim();
  const combinedMatch = fallback.match(/^上衣\s+(.+?)\s*\/\s*裤子\s+(.+)$/);
  const topSize = (input.topActualSize || "").trim() || (combinedMatch ? combinedMatch[1].trim() : fallback);
  const bottomSize = (input.bottomActualSize || "").trim() || (combinedMatch ? combinedMatch[2].trim() : fallback);
  return { topSize, bottomSize };
}
