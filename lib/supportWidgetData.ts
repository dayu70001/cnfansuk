import { BUSINESS_POLICY } from "@/lib/businessPolicy";
import { SITE_URL } from "@/lib/site";

export type QuickHelpId =
  | "size-fit"
  | "delivery"
  | "how-to-order"
  | "payment"
  | "track-order"
  | "returns";

export type QuickHelpLink = {
  href: string;
  label: string;
};

export type QuickHelpItem = {
  id: QuickHelpId;
  label: string;
  title: string;
  answer: string;
  links: readonly QuickHelpLink[];
  keywords: readonly string[];
};

/**
 * Local feature flag for the bottom "Ask a question…" local keyword helper.
 * Kept strictly local in V5.1 (zero paid AI APIs, zero external transmission,
 * zero browser API keys). Future AI backend can replace the local matcher
 * behind an independent server route.
 */
export const SUPPORT_LOCAL_ASK_ENABLED = true;

export const QUICK_HELP_ITEMS: readonly QuickHelpItem[] = [
  {
    id: "size-fit",
    label: "Size & Fit",
    title: "Size & Fit",
    answer:
      "Compare flat-lay garment measurements (chest pit-to-pit, body length, sleeve or waist) against a piece you already wear rather than relying on S/M/L labels alone. You can also estimate a starting size with our Size Recommender.",
    links: [
      { href: "/how-to-measure-clothes", label: "How to Measure" },
      { href: "/size-guide", label: "Size Guide" },
      { href: "/size-recommender", label: "Size Recommender" },
    ],
    keywords: [
      "size",
      "sizing",
      "fit",
      "measure",
      "measurement",
      "chest",
      "waist",
      "length",
      "sleeve",
      "small",
      "medium",
      "large",
      "xl",
      "xxl",
      "oversized",
      "true to size",
      "pit to pit",
      "chart",
    ],
  },
  {
    id: "delivery",
    label: "Delivery",
    title: "Delivery",
    answer: BUSINESS_POLICY.deliveryHeroSummary,
    links: [{ href: "/delivery", label: "Full Delivery Policy" }],
    keywords: [
      "delivery",
      "shipping",
      "ship",
      "postage",
      "courier",
      "royal mail",
      "evri",
      "dhl",
      "fedex",
      "usps",
      "customs",
      "duties",
      "vat",
      "tax",
      "free shipping",
      "how long",
      "days",
      "country",
      "uk",
      "europe",
      "us",
    ],
  },
  {
    id: "how-to-order",
    label: "How to Order",
    title: "How to Order",
    answer: `Browse the catalogue, check garment measurements, add items to your bag and submit your delivery details at checkout. Keep your order number and confirm on WhatsApp for next steps. Normal preparation takes ${BUSINESS_POLICY.preparationEstimate}.`,
    links: [{ href: "/how-to-order", label: "Read How to Order" }],
    keywords: [
      "how to order",
      "place an order",
      "order",
      "buy",
      "purchase",
      "checkout",
      "wholesale",
      "single item",
    ],
  },
  {
    id: "payment",
    label: "Payment",
    title: "Payment",
    answer:
      "Online payment through the website is temporarily unavailable. Submitting an order records your request without taking payment — use the WhatsApp confirmation step with your order number to receive the next steps. Never share full card details or passwords in a message.",
    links: [
      { href: "/payment-security", label: "Payment & Security" },
      { href: "/bank-transfer-payment-help", label: "Order & Payment Help" },
    ],
    keywords: [
      "payment",
      "pay",
      "paid",
      "card",
      "bank",
      "transfer",
      "stripe",
      "paypal",
      "apple pay",
      "safe",
      "security",
    ],
  },
  {
    id: "track-order",
    label: "Track Order",
    title: "Track Order",
    answer:
      "Enter your CNFANS UK order number or carrier tracking number on the Track Order page. Parcel tracking updates are shared once your order has been confirmed and dispatched.",
    links: [{ href: "/track-order", label: "Open Track Order" }],
    keywords: [
      "track",
      "tracking",
      "parcel",
      "where is",
      "status",
      "dispatch",
      "dispatched",
      "number",
    ],
  },
  {
    id: "returns",
    label: "Returns",
    title: "Returns",
    answer:
      "Contact us within 14 days of delivery for change-of-mind returns (items should be unworn, unused and in original condition). For wrong, damaged or faulty items, message us with your order number and clear photos before sending anything back.",
    links: [{ href: "/returns", label: "View Returns Policy" }],
    keywords: [
      "return",
      "returns",
      "refund",
      "exchange",
      "damaged",
      "faulty",
      "wrong",
      "broken",
      "missing",
    ],
  },
];

export function getQuickHelpById(id: QuickHelpId): QuickHelpItem | undefined {
  return QUICK_HELP_ITEMS.find((item) => item.id === id);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Local deterministic keyword matcher for preview Q&A.
 * Uses word-boundary matching so short tokens like "us" or "uk" never
 * false-match inside unrelated words (e.g. "custom").
 * Never calls any remote API, never stores user text, and never claims to be AI.
 */
export function matchLocalSupportQuestion(rawInput: string): QuickHelpItem | null {
  const normalized = rawInput.trim().toLowerCase().replace(/[^a-z0-9\s-]/g, " ").replace(/\s+/g, " ");
  if (!normalized) return null;

  let bestItem: QuickHelpItem | null = null;
  let bestScore = 0;

  for (const item of QUICK_HELP_ITEMS) {
    let score = 0;
    for (const kw of item.keywords) {
      const pattern = new RegExp(`\\b${escapeRegex(kw)}\\b`);
      if (pattern.test(normalized)) {
        // Multi-word exact phrases carry higher specificity than single words
        score += kw.includes(" ") ? 3 : 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestItem = item;
    }
  }

  return bestScore > 0 ? bestItem : null;
}

const PRODUCT_DETAIL_PATH_RE = /^\/product\/([^/]+)\/?$/;

/**
 * Builds the direct personal WhatsApp support URL.
 * On Product Detail Pages (`/product/[slug]`), prefills the product title and
 * canonical production URL (`https://www.cnfans.co.uk/product/[slug]`) without
 * leaking localhost preview origins, query params, tracking params, or private data.
 */
export function buildSupportWhatsappHref(
  basePersonalWhatsappUrl: string,
  pathname: string | null | undefined,
  productTitle?: string | null,
): string {
  const cleanBase = basePersonalWhatsappUrl.trim();
  if (!cleanBase) return "";

  const cleanPath = (pathname || "").split("?")[0].split("#")[0];
  const match = cleanPath.match(PRODUCT_DETAIL_PATH_RE);
  if (!match) return cleanBase;

  const slug = match[1];
  const canonicalProductUrl = `${SITE_URL.replace(/\/+$/, "")}/product/${slug}`;
  const cleanTitle = (productTitle || "").replace(/\s+/g, " ").trim();
  const message = cleanTitle
    ? `Hi, I'm interested in this item:\n${cleanTitle}\n${canonicalProductUrl}`
    : `Hi, I'm interested in this item:\n${canonicalProductUrl}`;

  try {
    const parsed = new URL(cleanBase);
    parsed.searchParams.set("text", message);
    return parsed.toString();
  } catch {
    const separator = cleanBase.includes("?") ? "&" : "?";
    return `${cleanBase}${separator}text=${encodeURIComponent(message)}`;
  }
}
