import { catalogSubcategories, isValidCatalogClassification } from "../../../lib/catalogTaxonomy";

export type ClassificationStatus = "READY" | "REVIEW" | "UNKNOWN" | "FAILED";

export type ClassificationSource = "title-rule" | "deepseek" | "needs-vision" | "kimi-vision" | null;

// product_code is the source-facing unique identifier and is stable across
// local/production catalog exports. Numeric D1 ids are environment-local.
export const CROSS_ENV_PRODUCT_KEY = "product_code" as const;

export type TitleClassification = {
  category: string;
  subcategory: string;
  reason: string;
  source: "title-rule";
};

export type DeepSeekClassification = {
  category: string | null;
  subcategory: string | null;
  confidence: number;
  reason: string;
};

export type KimiClassification = {
  category: string | null;
  subcategory: string | null;
  confidence: number;
  reason: string;
  image_available: boolean;
};

export const KIMI_API_URL = "https://api.moonshot.cn/v1/chat/completions";
export const DEEPSEEK_API_URL = "https://api.deepseek.com/chat/completions";

const categoryLabels = Object.entries(catalogSubcategories)
  .map(([category, options]) => `${category}: ${options.map((option) => `${option.value} (${option.label})`).join(", ")}`)
  .join("\n");

function titleText(title: string): string {
  return title.toLocaleLowerCase("en").replace(/[–—]/g, "-").replace(/[&+]/g, " and ").replace(/\s+/g, " ").trim();
}

function hasWord(title: string, pattern: RegExp): boolean {
  return pattern.test(title);
}

export const UNSUPPORTED_TAXONOMY_REASON = "Product type is outside current clothing taxonomy.";

export function isUnsupportedTitle(title: string): boolean {
  return hasWord(titleText(title), /\b(?:scarf|scarves|hats?|caps?|belts?|bags?|shoes?|socks?|gloves?)\b/);
}

export function classifyByTitleRules(title: string): TitleClassification | null {
  const value = titleText(title);
  if (!value) return null;

  const setSignal = hasWord(value, /\b(?:sets?|two[- ]?pieces?|2[- ]?pieces?|matching sets?|co[- ]?ords?|coords?)\b/);
  if (setSignal) {
    if (hasWord(value, /\btracksuit sets?\b/)) return { category: "co-ords-sets", subcategory: "tracksuits", reason: "Explicit title rule: tracksuit set wording.", source: "title-rule" };
    if (hasWord(value, /\bdenim sets?\b/)) return { category: "co-ords-sets", subcategory: "denim-sets", reason: "Explicit title rule: denim set wording.", source: "title-rule" };
    if (hasWord(value, /\bknit(?:ted)?wear sets?\b/)) return { category: "co-ords-sets", subcategory: "knitwear-sets", reason: "Explicit title rule: knitwear set wording.", source: "title-rule" };
    if (hasWord(value, /\b(?:tailored|suit) sets?\b/)) return { category: "co-ords-sets", subcategory: "tailored-sets", reason: "Explicit title rule: tailored set wording.", source: "title-rule" };
    if (hasWord(value, /\bcasual co[- ]?ords?\b/)) return { category: "co-ords-sets", subcategory: "casual-co-ords", reason: "Explicit title rule: casual co-ord wording.", source: "title-rule" };
    if (hasWord(value, /\bmatching sets?\b/)) return { category: "co-ords-sets", subcategory: "matching-sets", reason: "Explicit title rule: matching set wording.", source: "title-rule" };
    return null;
  }
  if (hasWord(value, /\btracksuits?\b/)) return null;

  if (hasWord(value, /\b(?:gilets?|bodywarmers?|puffer vests?|down vests?)\b/)) return { category: "outerwear", subcategory: "gilets", reason: "Explicit title rule: sleeveless outerwear wording.", source: "title-rule" };
  if (hasWord(value, /\b(?:down jackets?|down coats?|puffer jackets?|puffer coats?|puffers?|padded jackets?|padded coats?)\b/)) return { category: "outerwear", subcategory: "puffers", reason: "Explicit title rule: padded or puffer outerwear wording.", source: "title-rule" };
  if (hasWord(value, /\b(?:bomber|flight) jackets?\b/)) return { category: "outerwear", subcategory: "bomber-jackets", reason: "Explicit title rule: bomber jacket wording.", source: "title-rule" };
  if (hasWord(value, /\bwindbreakers?\b/)) return { category: "outerwear", subcategory: "windbreakers", reason: "Explicit title rule: windbreaker wording.", source: "title-rule" };
  if (hasWord(value, /\bovershirts?\b|\bshirt jackets?\b/)) return { category: "outerwear", subcategory: "overshirts", reason: "Explicit title rule: overshirt wording.", source: "title-rule" };
  if (hasWord(value, /\b(?:trench coats?|overcoats?|wool coats?|long coats?|coats?)\b/)) return { category: "outerwear", subcategory: "coats", reason: "Explicit title rule: coat wording.", source: "title-rule" };
  if (hasWord(value, /\bjackets?\b/)) return { category: "outerwear", subcategory: "jackets", reason: "Explicit title rule: jacket wording without a more specific supported type.", source: "title-rule" };

  if (hasWord(value, /\bcardigans?\b/)) return { category: "tops", subcategory: "cardigans", reason: "Explicit title rule: cardigan wording.", source: "title-rule" };
  if (hasWord(value, /\b(?:jumpers?|knit jumpers?|knitted jumpers?)\b/)) return { category: "tops", subcategory: "jumpers", reason: "Explicit title rule: jumper wording.", source: "title-rule" };
  if (hasWord(value, /\b(?:sweaters?|knit sweaters?|knitted sweaters?|pullovers?)\b/)) return null;
  if (hasWord(value, /\b(?:hoodies?|hooded sweatshirts?|zip hoodies?|zip-up hoodies?)\b/)) return { category: "tops", subcategory: "hoodies", reason: "Explicit title rule: hoodie wording.", source: "title-rule" };
  if (hasWord(value, /\b(?:sweatshirts?|crewneck sweatshirts?|crew neck sweatshirts?)\b/)) return { category: "tops", subcategory: "sweatshirts", reason: "Explicit title rule: non-hooded sweatshirt wording.", source: "title-rule" };
  if (hasWord(value, /\bpolos?\b|\bpolo shirts?\b/)) return { category: "tops", subcategory: "polo-shirts", reason: "Explicit title rule: polo shirt wording.", source: "title-rule" };
  if (hasWord(value, /\b(?:t-?shirts?|tees?|short sleeve tees?|long sleeve tees?)\b/)) return { category: "tops", subcategory: "t-shirts", reason: "Explicit title rule: T-shirt or tee wording.", source: "title-rule" };
  if (hasWord(value, /\bshirts?\b/)) return { category: "tops", subcategory: "shirts", reason: "Explicit title rule: shirt wording.", source: "title-rule" };

  if (hasWord(value, /\bshorts\b/)) return { category: "bottoms", subcategory: "shorts", reason: "Explicit title rule: shorts wording.", source: "title-rule" };
  if (hasWord(value, /\bjeans\b/)) return { category: "bottoms", subcategory: "jeans", reason: "Explicit title rule: jeans wording.", source: "title-rule" };
  if (hasWord(value, /\b(?:cargo trousers?|cargo pants?)\b/)) return { category: "bottoms", subcategory: "cargo-trousers", reason: "Explicit title rule: cargo trousers wording.", source: "title-rule" };
  if (hasWord(value, /\b(?:joggers?|sweatpants?|track pants?)\b/)) return { category: "bottoms", subcategory: "joggers", reason: "Explicit title rule: joggers wording.", source: "title-rule" };
  if (hasWord(value, /\b(?:trousers?|pants?|chinos?|casual pants?|dress pants?|suit trousers?|wide[- ]leg pants?)\b/)) return { category: "bottoms", subcategory: "trousers", reason: "Explicit title rule: long trousers wording.", source: "title-rule" };
  return null;
}

export const DEEPSEEK_SYSTEM_PROMPT = `Classify one clothing product from its English title only. Return one JSON object with exactly category, subcategory, confidence and reason. Allowed taxonomy only:\n${categoryLabels}\nUse only the canonical subcategories above. Sweaters alone are ambiguous between Jumpers and Cardigans; use null when the title does not distinguish them. Sweatshirts are non-hooded; Hoodies require a sweatshirt-style hood. Do not infer that garments are sold together from title styling words; only explicit matching-set or set composition wording may use Co-ords & Sets. Do not guess windproof performance or fill material. Products outside this taxonomy must return category and subcategory as null. If title evidence is ambiguous, return null. Never invent a category or force a choice. confidence must be 0 to 1 and reason must be one short sentence. Do not use images, brand history or any existing classification.`;

export function buildDeepSeekRequest(title: string, model: string) {
  return {
    model,
    temperature: 0.2,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: DEEPSEEK_SYSTEM_PROMPT },
      { role: "user", content: `Product title: ${title}` },
    ],
  };
}

export function parseDeepSeekClassification(payload: unknown): DeepSeekClassification | null {
  const content = (payload as { choices?: Array<{ message?: { content?: unknown } }> } | null)
    ?.choices?.[0]?.message?.content;
  if (typeof content !== "string") return null;
  let raw: unknown;
  try { raw = JSON.parse(unwrapJsonText(content)); } catch { return null; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (!Object.hasOwn(value, "category") || !Object.hasOwn(value, "subcategory")) return null;
  const category = value.category === null ? null : typeof value.category === "string" ? value.category.trim() : null;
  const subcategory = value.subcategory === null ? null : typeof value.subcategory === "string" ? value.subcategory.trim() : null;
  const confidence = Number(value.confidence);
  const reason = typeof value.reason === "string" ? value.reason.trim().slice(0, 240) : "";
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1 || !reason) return null;
  if ((category === null) !== (subcategory === null)) return null;
  if (category !== null && !isValidCatalogClassification(category, subcategory)) return null;
  return { category, subcategory, confidence, reason };
}

export function hasObviousTitleConflict(title: string, result: DeepSeekClassification): boolean {
  if (!result.category || !result.subcategory) return false;
  const value = titleText(title);
  if (/\b(?:sets?|two[- ]?pieces?|2[- ]?pieces?|matching sets?|co[- ]?ords?|coords?|tracksuits?)\b/.test(value) && result.category !== "co-ords-sets") return true;
  if (/\bshorts?\b/.test(value) && !/\b(?:sets?|two[- ]?pieces?|2[- ]?pieces?|matching sets?|co[- ]?ords?|coords?|tracksuits?)\b/.test(value) && (result.category !== "bottoms" || result.subcategory !== "shorts")) return true;
  if (/\bjeans\b/.test(value) && (result.category !== "bottoms" || result.subcategory !== "jeans")) return true;
  if (/\b(?:shirt jackets?|overshirts?)\b/.test(value) && (result.category !== "outerwear" || result.subcategory !== "overshirts")) return true;
  if (/\b(?:bomber|flight) jackets?\b/.test(value) && (result.category !== "outerwear" || result.subcategory !== "bomber-jackets")) return true;
  if (/\bwindbreakers?\b/.test(value) && (result.category !== "outerwear" || result.subcategory !== "windbreakers")) return true;
  if (/\b(?:down vests?|puffer vests?)\b/.test(value) && (result.category !== "outerwear" || result.subcategory !== "gilets")) return true;
  if (/\bcardigans?\b/.test(value) && (result.category !== "tops" || result.subcategory !== "cardigans")) return true;
  if (/\bjumpers?\b/.test(value) && (result.category !== "tops" || result.subcategory !== "jumpers")) return true;
  if (/\b(?:cargo trousers?|cargo pants?)\b/.test(value) && (result.category !== "bottoms" || result.subcategory !== "cargo-trousers")) return true;
  if (/\bpolos?\b|\bpolo shirts?\b/.test(value) && (result.category !== "tops" || result.subcategory !== "polo-shirts")) return true;
  if (/\bhoodies?\b|\bhooded sweatshirts?\b/.test(value) && (result.category !== "tops" || result.subcategory !== "hoodies")) return true;
  if (/\bsweatshirts?\b/.test(value) && !/\bhooded sweatshirts?\b/.test(value) && (result.category !== "tops" || result.subcategory !== "sweatshirts")) return true;
  return false;
}

export function hasUnresolvedSetLength(title: string): boolean {
  const value = titleText(title);
  const isSet = /\b(?:sets?|two[- ]?pieces?|2[- ]?pieces?|matching sets?|co[- ]?ords?|coords?|tracksuits?)\b/.test(value);
  if (!isSet) return false;
  return !/\b(?:tracksuits?|denim sets?|knit(?:ted)?wear sets?|tailored sets?|suit sets?|casual co[- ]?ords?|matching sets?)\b/.test(value);
}

const DEEPSEEK_UNCERTAIN_REASON = /conflict|unclear|ambiguous|uncertain|cannot|not enough|not state|unknown|unsure|insufficient|unable to determine/i;

/**
 * A valid DeepSeek JSON response can still be too uncertain to use directly.
 * These cases are model uncertainty, not technical failures, and must be
 * escalated to the image-aware Kimi pass.
 */
export function deepSeekNeedsVision(title: string, result: DeepSeekClassification): boolean {
  if (result.category === null || result.subcategory === null) return true;
  if (!isValidCatalogClassification(result.category, result.subcategory)) return true;
  if (hasObviousTitleConflict(title, result) || hasUnresolvedSetLength(title)) return true;
  const value = titleText(title);
  // Technical shell products are often labelled "hoody" but are outerwear;
  // do not let a title-only model place an Airshell/windbreaker into Hoodies.
  if (result.category === "tops" && result.subcategory === "hoodies"
    && /\b(?:airshell|shell jacket|windbreakers?|rain jackets?)\b/.test(value)) return true;
  if (result.confidence < 0.9) return true;
  return DEEPSEEK_UNCERTAIN_REASON.test(result.reason);
}

export const KIMI_SYSTEM_PROMPT = `You classify clothing products for a UK clothing catalogue. Return JSON only with exactly these keys: category, subcategory, confidence, reason, image_available. Use only this canonical taxonomy:\n${categoryLabels}\nA product outside the taxonomy or one you cannot classify reliably must return category: null and subcategory: null. Use title and reliable listing facts together with the image; the image is not evidence that separate garments are sold together. Sets require actual sales-composition evidence. Sleeveless padded outerwear belongs to Outerwear/Gilets. Do not infer fill material or windproof performance. A hooded jacket is not a Hoodie. A non-hooded sweatshirt is Sweatshirts; a knitted pullover is Jumpers; an open-front knitted top is Cardigans. Ordinary Shirts and Overshirts require evidence about outer-layer use. Puffer Jackets require clear padded/puffed construction. Specific bomber, windbreaker and polo categories require supporting structure or listing facts. Cargo Trousers require cargo construction. Do not force Sweaters into Jumpers or Cardigans if the distinction is unclear; request review by returning null. Never invent a category or rewrite the title. If evidence is unclear, return both category and subcategory as null. confidence must be a number from 0 to 1. reason must be one short sentence. image_available must reflect whether an image was supplied.`;

export function buildKimiUserContent(title: string, imageUrl: string | null) {
  const content: Array<Record<string, unknown>> = [
    { type: "text", text: `Product title: ${title}` },
  ];
  if (imageUrl) content.push({ type: "image_url", image_url: { url: imageUrl } });
  return content;
}

export function buildKimiRequest(title: string, imageUrl: string | null, model: string) {
  return {
    model,
    temperature: 1,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: KIMI_SYSTEM_PROMPT },
      { role: "user", content: buildKimiUserContent(title, imageUrl) },
    ],
  };
}

function unwrapJsonText(value: string): string {
  const trimmed = value.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

export function parseKimiClassification(payload: unknown): KimiClassification | null {
  const content = (payload as { choices?: Array<{ message?: { content?: unknown } }> } | null)
    ?.choices?.[0]?.message?.content;
  if (typeof content !== "string") return null;
  let value: unknown;
  try {
    value = JSON.parse(unwrapJsonText(content));
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!Object.hasOwn(raw, "category") || !Object.hasOwn(raw, "subcategory")) return null;
  const category = raw.category === null ? null : typeof raw.category === "string" ? raw.category.trim() : null;
  const subcategory = raw.subcategory === null ? null : typeof raw.subcategory === "string" ? raw.subcategory.trim() : null;
  const confidence = Number(raw.confidence);
  const reason = typeof raw.reason === "string" ? raw.reason.trim().slice(0, 240) : "";
  if ((category === null) !== (subcategory === null) || !Number.isFinite(confidence) || confidence < 0 || confidence > 1 || !reason) return null;
  if (category !== null && !isValidCatalogClassification(category, subcategory)) return null;
  return {
    category,
    subcategory,
    confidence,
    reason,
    image_available: Boolean(raw.image_available),
  };
}

export function titleHasClearSignal(title: string): boolean {
  return /\b(t-?shirts?|tees?|hoodies?|sweatshirts?|crewnecks?|shirts?|polos?|sweaters?|jumpers?|cardigans?|knit(?:ted)?|pullovers?|jeans?|shorts?|trousers?|pants?|joggers?|jacket|jackets|puffer|puffers|padded|coat|coats|overcoat|trench|gilet|gilets|vest|bodywarmer|set|sets|two[- ]piece|tracksuit|matching|co-?ord|bomber|windbreaker|overshirt|cargo)\b/i.test(title);
}

export function classificationStatus(input: {
  result: KimiClassification;
  oldCategory: string;
  imageAvailable: boolean;
  title: string;
}): ClassificationStatus {
  const { result, oldCategory, imageAvailable, title } = input;
  if (result.category === null && result.subcategory === null) return "UNKNOWN";
  if (result.category === null || result.subcategory === null) return "FAILED";
  if (!isValidCatalogClassification(result.category, result.subcategory)) return "FAILED";
  if (!titleHasClearSignal(title) && !imageAvailable) return "UNKNOWN";
  const reasonConflict = /conflict|unclear|ambiguous|uncertain|cannot|different/i.test(result.reason);
  if (result.confidence < 0.9 || result.category !== oldCategory || reasonConflict || !imageAvailable) return "REVIEW";
  return "READY";
}

export function safeKimiError(value: unknown): string {
  const message = value instanceof Error ? value.message : String(value);
  return message.replace(/bearer\s+\S+/gi, "Bearer [redacted]").replace(/api[_-]?key[=:]\s*\S+/gi, "api_key=[redacted]").slice(0, 240);
}
