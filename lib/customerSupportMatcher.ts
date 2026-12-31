import { SITE_URL } from "@/lib/site";
import {
  buildCountryAvailabilityReply,
  buildCountryCarrierReply,
  buildCountryCostReply,
  buildCountryFreeShippingReply,
  buildCountryTimeReply,
  detectDestination,
  getCountryByCode,
  type DetectedDestination,
} from "@/lib/customerSupportCountryRules";
import {
  getSupportIntentRule,
  SUPPORT_FALLBACK_CONCISE,
  SUPPORT_FALLBACK_FIRST,
  SUPPORT_FALLBACK_REPEAT,
  SUPPORT_KNOWLEDGE_BASE,
  type SupportActionLink,
  type SupportIntentId,
  type SupportIntentRule,
  type SupportQuickReplyChip,
} from "@/lib/customerSupportKnowledge";

export type PreferredHumanChannel = "whatsapp" | "telegram" | null;

export type SupportConversationContext = {
  lastIntentId?: SupportIntentId | "fallback";
  lastDomain?: SupportIntentRule["domain"];
  lastCountryCode?: string;
  lastUnsupportedCountry?: string;
  lastShippingFocus?: "cost" | "time" | "free" | "countries" | "fedex" | "dhl";
  awaitingCountry?: boolean;
  awaitingEuropeCountry?: boolean;
  consecutiveUnknownCount: number;
  turnsSinceContextUpdate: number;
  updatedAt: number;
};

export type SupportMatchOptions = {
  context?: SupportConversationContext | null;
  consecutiveUnknownCount?: number;
  isProductPage?: boolean;
  productTitle?: string | null;
  siteCountryCode?: string | null;
};

export type SupportMatchResult = {
  matched: boolean;
  intentId: SupportIntentId | "fallback";
  secondaryIntentId?: SupportIntentId;
  reply: string;
  links: SupportActionLink[];
  quickReplies?: SupportQuickReplyChip[];
  needsHuman: boolean;
  showChannels?: boolean;
  sensitiveHandoff?: boolean;
  preferredChannel: PreferredHumanChannel;
  showQuickQuestionsPrompt?: boolean;
  isFallback: boolean;
  nextContext: SupportConversationContext;
};

const CONTEXT_TTL_MS = 30 * 60 * 1000; // 30 minutes

const TYPO_AND_ABBREV_MAP: Readonly<Record<string, string>> = {
  delivry: "delivery",
  delivary: "delivery",
  delevery: "delivery",
  deliv: "delivery",
  shiping: "shipping",
  shippin: "shipping",
  shpping: "shipping",
  shping: "shipping",
  traking: "tracking",
  trackng: "tracking",
  trak: "track",
  trck: "track",
  paymnt: "payment",
  payemnt: "payment",
  paymet: "payment",
  payed: "paid",
  pypal: "paypal",
  refnd: "refund",
  refud: "refund",
  retun: "return",
  retrun: "return",
  retrn: "return",
  exchnge: "exchange",
  exhange: "exchange",
  sz: "size",
  sise: "size",
  sizng: "sizing",
  measurments: "measurements",
  mesurements: "measurements",
  customz: "customs",
  custms: "customs",
  adres: "address",
  adress: "address",
  addres: "address",
  cancle: "cancel",
  cancell: "cancel",
  ordr: "order",
  oder: "order",
  parcle: "parcel",
  pakage: "package",
  whatsap: "whatsapp",
  watsapp: "whatsapp",
  wapp: "whatsapp",
  telegran: "telegram",
  telgram: "telegram",
  availble: "available",
  avalable: "available",
  dmgd: "damaged",
  damged: "damaged",
  missng: "missing",
  recieved: "received",
  receved: "received",
  arived: "arrived",
  havnt: "havent",
  didnt: "didnt",
  doesnt: "doesnt",
  hasnt: "hasnt",
  cant: "cant",
  wont: "wont",
  whats: "what is",
  wheres: "where is",
  im: "i am",
  pls: "please",
  plz: "please",
  u: "you",
  ur: "your",
  germny: "germany",
  irland: "ireland",
  frnce: "france",
};

const PERSONAL_BODY_STATS_RE =
  /\b(?:\d\s*(?:ft|foot|feet)\s*(?:\d{1,2}\s*(?:in|inch|inches)?)?|\d\s*['’]\s*\d{1,2}|1\.\d{2}\s*m\b|1[4-9]\d\s*cm|20\d\s*cm|[4-9]\d\s*kg|1[0-4]\d\s*kg|\d{1,2}\s*(?:st|stone)\b|[12]\d{2}\s*(?:lb|lbs|pounds)|(?:chest|waist)\s*(?:is|of)?\s*\d{2,3}\s*(?:cm|in|inch|inches)?)\b/i;

const SPECIFIC_SIZE_AVAILABILITY_RE =
  /\b(?:do you have|have (?:you got|this|it)|got this|is (?:this|it) available|available)\b.*\b(?:xs|xxl|2xl|3xl|xl|small|medium|large)\b/i;

const COLOUR_LIST = [
  "black",
  "white",
  "grey",
  "gray",
  "navy",
  "blue",
  "green",
  "olive",
  "red",
  "burgundy",
  "beige",
  "cream",
  "brown",
  "tan",
  "khaki",
  "pink",
  "purple",
  "yellow",
  "orange",
  "charcoal",
  "sand",
] as const;

const SPECIFIC_COLOUR_QUERY_RE = new RegExp(
  `\\b(?:do you have|have (?:this|it|you got)|come|available|stock|get this|in)\\b.*\\b(${COLOUR_LIST.join("|")})\\b`,
  "i",
);

const HUMAN_REQUEST_PHRASE_RE =
  /\b(?:speak|talk|chat|connect|put me through)\s+(?:to|with)\s+(?:a\s+)?(?:human|real person|person|someone|agent|representative|staff|support|team)\b/i;

const SPECIFIC_RETURN_REQUEST_RE =
  /\b(?:want to return|need to return|like to return|return my|exchange my|swap my)\b/i;

const COUNTRY_QUICK_REPLIES: SupportQuickReplyChip[] = [
  { label: "United Kingdom", sendText: "United Kingdom" },
  { label: "Europe", sendText: "Europe" },
  { label: "United States", sendText: "United States" },
];

const EUROPE_QUICK_REPLIES: SupportQuickReplyChip[] = [
  { label: "Germany", sendText: "Germany" },
  { label: "France", sendText: "France" },
  { label: "Ireland", sendText: "Ireland" },
  { label: "Italy", sendText: "Italy" },
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function createInitialSupportContext(): SupportConversationContext {
  return {
    consecutiveUnknownCount: 0,
    turnsSinceContextUpdate: 0,
    updatedAt: Date.now(),
  };
}

function getFreshContext(raw?: SupportConversationContext | null, fallbackUnknownCount?: number): SupportConversationContext {
  const now = Date.now();
  if (!raw || now - raw.updatedAt > CONTEXT_TTL_MS) {
    return {
      consecutiveUnknownCount: fallbackUnknownCount ?? 0,
      turnsSinceContextUpdate: 0,
      updatedAt: now,
    };
  }
  return {
    ...raw,
    consecutiveUnknownCount:
      typeof fallbackUnknownCount === "number" ? fallbackUnknownCount : raw.consecutiveUnknownCount,
  };
}

export function normalizeSupportInput(raw: string): string {
  const cleaned = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/['’`]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";

  return cleaned
    .split(" ")
    .map((token) => TYPO_AND_ABBREV_MAP[token] ?? token)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasTerm(normalized: string, term: string): boolean {
  const cleanTerm = normalizeSupportInput(term);
  if (!cleanTerm) return false;
  return new RegExp(`\\b${escapeRegex(cleanTerm)}\\b`).test(normalized);
}

function detectPreferredChannel(normalized: string): PreferredHumanChannel {
  const hasWa = /\bwhatsapp\b/.test(normalized) && !/\bwhatsapp channel\b/.test(normalized);
  const hasTg = /\btelegram\b/.test(normalized) && !/\btelegram channel\b/.test(normalized);
  if (hasWa && !hasTg) return "whatsapp";
  if (hasTg && !hasWa) return "telegram";
  return null;
}

function scoreRule(rule: SupportIntentRule, normalized: string): number {
  for (const excluded of rule.excludeTerms) {
    if (hasTerm(normalized, excluded)) {
      return 0;
    }
  }
  let score = 0;
  for (const phrase of rule.highPriorityPhrases) {
    if (hasTerm(normalized, phrase)) {
      const words = normalizeSupportInput(phrase).split(" ").length;
      score += words >= 3 ? 14 : words === 2 ? 10 : 7;
    }
  }
  for (const kw of rule.keywords) {
    if (hasTerm(normalized, kw)) {
      score += 5;
    }
  }
  for (const syn of rule.synonyms) {
    if (hasTerm(normalized, syn)) {
      score += 6;
    }
  }
  return score;
}

function dedupeLinks(links: readonly SupportActionLink[]): SupportActionLink[] {
  const seen = new Set<string>();
  const out: SupportActionLink[] = [];
  for (const link of links) {
    if (seen.has(link.href)) continue;
    seen.add(link.href);
    out.push(link);
  }
  return out;
}

function pickFallbackReply(unknownCount: number): string {
  if (unknownCount <= 0) return SUPPORT_FALLBACK_FIRST;
  if (unknownCount === 1) return SUPPORT_FALLBACK_REPEAT;
  return SUPPORT_FALLBACK_CONCISE;
}

function isShortFollowUp(normalized: string): boolean {
  const words = normalized.split(" ").filter(Boolean);
  return (
    words.length <= 5 &&
    /^(?:and|what about|how about|what of|also|or|to|for|how much|how long|is it|is that|what is it|does it|free|fedex|dhl)?\b/.test(
      normalized,
    )
  );
}

function buildCardOtherReply(normalized: string): string {
  if (/\bapple pay\b/.test(normalized)) {
    return "Apple Pay isn’t currently available on our website checkout. We accept PayPal and bank transfers — place your order and contact us on WhatsApp to confirm payment details.";
  }
  if (/\bgoogle pay\b/.test(normalized)) {
    return "Google Pay isn’t currently available on our website checkout. We accept PayPal and bank transfers — place your order and contact us on WhatsApp to confirm payment details.";
  }
  if (/\b(?:klarna|clearpay|afterpay)\b/.test(normalized)) {
    return "Buy-now-pay-later options such as Klarna aren’t currently supported. We accept PayPal and bank transfers — message us on WhatsApp after ordering for payment details.";
  }
  return "Direct card payments on our website are currently unavailable. Please contact us on WhatsApp to check the available payment options.";
}

function buildPersonalSizingReply(rawInput: string, isProductPage?: boolean): string {
  const hasStats = PERSONAL_BODY_STATS_RE.test(rawInput);
  if (hasStats) {
    return isProductPage
      ? "We’d be happy to help you choose a size for this item. Let our team know whether you prefer a fitted, regular or relaxed fit."
      : "We’d be happy to help you choose a size. Send us the product link and let us know whether you prefer a fitted, regular or relaxed fit.";
  }
  return isProductPage
    ? "Please message our team with your height, weight and preferred fit so we can help you choose a suitable size for this item."
    : "Please send us the product link, your height, weight and preferred fit so we can help you choose a suitable size.";
}

function buildColourReply(normalized: string, isProductPage?: boolean): string {
  const match = normalized.match(new RegExp(`\\b(${COLOUR_LIST.join("|")})\\b`));
  const colour = match ? match[1] : null;
  if (colour) {
    return isProductPage
      ? `We can check whether this style is available in ${colour}. Message our team below and we’ll look into it for you.`
      : `We can check whether this style is available in ${colour}. Please message our team with the item link and we’ll look into it for you.`;
  }
  return isProductPage
    ? "We can check whether this style is available in other colours. Message our team below and we’ll look into it for you."
    : "We can check whether this style is available in other colours. Please message our team with the item link and we’ll look into it for you.";
}

function buildShippingResponse(
  focus: "cost" | "time" | "free" | "countries" | "fedex" | "dhl",
  destination: DetectedDestination,
  asksUpgradeFree: boolean,
  prevCtx: SupportConversationContext,
): SupportMatchResult {
  const now = Date.now();

  // Unsupported country (e.g. Canada, Australia)
  if (destination?.kind === "unsupported") {
    return {
      matched: true,
      intentId: focus === "cost" ? "shipping-cost" : focus === "time" ? "delivery-time" : "shipping-countries",
      reply: `${destination.name} isn’t currently listed as a standard checkout destination. Please message our team so we can check the available options for you.`,
      links: [{ href: "/delivery", label: "View delivery options" }],
      needsHuman: true,
      preferredChannel: null,
      isFallback: false,
      nextContext: {
        lastIntentId: "shipping-countries",
        lastDomain: "shipping",
        lastUnsupportedCountry: destination.name,
        lastShippingFocus: focus,
        awaitingCountry: false,
        awaitingEuropeCountry: false,
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // Generic Europe region clicked or typed (ask which European country)
  if (destination?.kind === "region") {
    return {
      matched: true,
      intentId: focus === "cost" ? "shipping-cost" : focus === "time" ? "delivery-time" : "shipping-countries",
      reply:
        "We deliver to 27 European Union countries (standard delivery €10, free from €200+, FedEx Priority €40). Type your country — such as Germany, France or Ireland — for exact carrier options.",
      links: [{ href: "/delivery", label: "View all delivery options" }],
      quickReplies: EUROPE_QUICK_REPLIES,
      needsHuman: false,
      preferredChannel: null,
      isFallback: false,
      nextContext: {
        lastIntentId: "shipping-cost",
        lastDomain: "shipping",
        lastShippingFocus: focus,
        awaitingCountry: true,
        awaitingEuropeCountry: true,
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // Supported specific country
  if (destination?.kind === "supported") {
    const code = destination.country.code;
    let intentId: SupportIntentId = "shipping-cost";
    let reply = "";
    if (focus === "fedex") {
      intentId = "delivery-time";
      reply = buildCountryCarrierReply(code, "fedex");
    } else if (focus === "dhl") {
      intentId = "shipping-cost";
      reply = buildCountryCarrierReply(code, "dhl");
    } else if (focus === "free") {
      intentId = "free-shipping";
      reply = buildCountryFreeShippingReply(code, asksUpgradeFree);
    } else if (focus === "time") {
      intentId = "delivery-time";
      reply = buildCountryTimeReply(code);
    } else if (focus === "countries") {
      intentId = "shipping-countries";
      reply = buildCountryAvailabilityReply(code);
    } else {
      intentId = "shipping-cost";
      reply = buildCountryCostReply(code);
    }

    return {
      matched: true,
      intentId,
      reply,
      links: [{ href: "/delivery", label: "View delivery options" }],
      needsHuman: false,
      preferredChannel: null,
      isFallback: false,
      nextContext: {
        lastIntentId: intentId,
        lastDomain: "shipping",
        lastCountryCode: code,
        lastShippingFocus: focus,
        awaitingCountry: false,
        awaitingEuropeCountry: false,
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // No country mentioned
  if (focus === "fedex") {
    return {
      matched: true,
      intentId: "delivery-time",
      reply:
        "FedEx Priority usually takes 5–7 working days after dispatch (£35 UK / €40 EU / $45 US). Please allow an additional 2–3 working days for preparation.",
      links: [{ href: "/delivery", label: "View delivery options" }],
      needsHuman: false,
      preferredChannel: null,
      isFallback: false,
      nextContext: {
        ...prevCtx,
        lastIntentId: "delivery-time",
        lastDomain: "shipping",
        lastShippingFocus: "fedex",
        awaitingCountry: false,
        awaitingEuropeCountry: false,
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  if (focus === "free") {
    return {
      matched: true,
      intentId: "free-shipping",
      reply: buildCountryFreeShippingReply(null, asksUpgradeFree),
      links: [{ href: "/delivery", label: "View delivery options" }],
      needsHuman: false,
      preferredChannel: null,
      isFallback: false,
      nextContext: {
        lastIntentId: "free-shipping",
        lastDomain: "shipping",
        lastShippingFocus: "free",
        awaitingCountry: false,
        awaitingEuropeCountry: false,
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  if (focus === "time") {
    const rule = getSupportIntentRule("delivery-time")!;
    return {
      matched: true,
      intentId: "delivery-time",
      reply: rule.reply,
      links: [...rule.links],
      needsHuman: false,
      preferredChannel: null,
      isFallback: false,
      nextContext: {
        lastIntentId: "delivery-time",
        lastDomain: "shipping",
        lastShippingFocus: "time",
        awaitingCountry: false,
        awaitingEuropeCountry: false,
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  if (focus === "countries") {
    const rule = getSupportIntentRule("shipping-countries")!;
    return {
      matched: true,
      intentId: "shipping-countries",
      reply: rule.reply,
      links: [...rule.links],
      needsHuman: false,
      preferredChannel: null,
      isFallback: false,
      nextContext: {
        lastIntentId: "shipping-countries",
        lastDomain: "shipping",
        lastShippingFocus: "countries",
        awaitingCountry: false,
        awaitingEuropeCountry: false,
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // Unspecified country for shipping cost ("How much is shipping?") -> ask country + quick chips
  return {
    matched: true,
    intentId: "shipping-cost",
    reply:
      "Which country would you like your order delivered to? I can help you check the delivery cost and free shipping threshold.",
    links: [{ href: "/delivery", label: "View all delivery options" }],
    quickReplies: COUNTRY_QUICK_REPLIES,
    needsHuman: false,
    preferredChannel: null,
    isFallback: false,
    nextContext: {
      lastIntentId: "shipping-cost",
      lastDomain: "shipping",
      lastShippingFocus: "cost",
      awaitingCountry: true,
      awaitingEuropeCountry: false,
      consecutiveUnknownCount: 0,
      turnsSinceContextUpdate: 0,
      updatedAt: now,
    },
  };
}

export function matchCustomerSupportMessage(
  rawInput: string,
  options?: SupportMatchOptions,
): SupportMatchResult {
  const now = Date.now();
  const prevCtx = getFreshContext(options?.context, options?.consecutiveUnknownCount);
  const trimmed = rawInput.trim();
  const normalized = normalizeSupportInput(trimmed);

  if (!normalized || normalized.length < 2) {
    const nextUnknown = prevCtx.consecutiveUnknownCount + 1;
    return {
      matched: false,
      intentId: "fallback",
      reply: pickFallbackReply(prevCtx.consecutiveUnknownCount),
      links: [],
      needsHuman: true,
      preferredChannel: null,
      isFallback: true,
      nextContext: {
        ...prevCtx,
        lastIntentId: "fallback",
        consecutiveUnknownCount: nextUnknown,
        turnsSinceContextUpdate: prevCtx.turnsSinceContextUpdate + 1,
        updatedAt: now,
      },
    };
  }

  const preferredChannel = detectPreferredChannel(normalized);
  const detectedDestination = detectDestination(normalized);

  // ── 0. Lightweight Multi-Turn Context Resolution (Short Follow-Ups) ────────
  const contextFresh = prevCtx.turnsSinceContextUpdate < 3;

  // 0a. User replies with a country/region when we asked "Which country?" or follow-up "And France?"
  if (
    detectedDestination &&
    (prevCtx.awaitingCountry ||
      (contextFresh && prevCtx.lastDomain === "shipping" && isShortFollowUp(normalized)))
  ) {
    const hasCarrierFedex = /\bfedex\b/.test(normalized);
    const hasCarrierDhl = /\bdhl\b/.test(normalized);
    const focus = hasCarrierFedex
      ? "fedex"
      : hasCarrierDhl
        ? "dhl"
        : prevCtx.lastShippingFocus === "time"
          ? "time"
          : prevCtx.lastShippingFocus === "free"
            ? "free"
            : "cost";
    return buildShippingResponse(focus, detectedDestination, /\b(?:fedex|express|dhl)\b/.test(normalized), prevCtx);
  }

  // 0b. User asks short follow-up ("How much?", "What about FedEx?", "What about DHL?", "How long?") after naming a country
  if (!detectedDestination && contextFresh && prevCtx.lastDomain === "shipping" && prevCtx.lastCountryCode) {
    const rememberedCountry = getCountryByCode(prevCtx.lastCountryCode);
    if (rememberedCountry) {
      const rememberedDest: DetectedDestination = { kind: "supported", country: rememberedCountry };
      if (/^(?:what about|how about|and)?\s*fedex\b/.test(normalized)) {
        return buildShippingResponse("fedex", rememberedDest, false, prevCtx);
      }
      if (/^(?:what about|how about|and)?\s*dhl\b/.test(normalized)) {
        return buildShippingResponse("dhl", rememberedDest, false, prevCtx);
      }
      if (/^(?:how much|what is the cost|whats the cost|cost|price|shipping cost|delivery cost)\b/.test(normalized) && normalized.split(" ").length <= 5) {
        return buildShippingResponse("cost", rememberedDest, false, prevCtx);
      }
      if (/^(?:how long|delivery time|shipping time|how many days)\b/.test(normalized) && normalized.split(" ").length <= 5) {
        return buildShippingResponse("time", rememberedDest, false, prevCtx);
      }
    }
  }

  // ── 1. Official Channels (checked BEFORE Human Support so "WhatsApp channel" never misroutes) ──
  const channelRule = getSupportIntentRule("official-channels")!;
  if (scoreRule(channelRule, normalized) >= 7) {
    return {
      matched: true,
      intentId: "official-channels",
      reply: channelRule.reply,
      links: [],
      needsHuman: false,
      showChannels: true,
      preferredChannel: null,
      isFallback: false,
      nextContext: {
        lastIntentId: "official-channels",
        lastDomain: "general",
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // ── 2. Explicit Human Support Request ──────────────────────────────────────
  // Guard: "Can I pay through WhatsApp?" is payment, NOT generic human-support.
  const isPaymentViaWhatsapp = /\bpay\b.*\bwhatsapp\b|\bwhatsapp\b.*\bpay\b/.test(normalized);
  const humanRule = getSupportIntentRule("human-support")!;
  const humanScore = isPaymentViaWhatsapp ? 0 : scoreRule(humanRule, normalized);
  const asksSpecificChannelContact =
    !isPaymentViaWhatsapp &&
    (/\b(?:whatsapp|telegram)\b/.test(normalized) &&
      (/\b(?:speak|talk|chat|message|contact|number|username|support|help)\b/.test(normalized) ||
        normalized === "whatsapp" ||
        normalized === "telegram"));

  if (HUMAN_REQUEST_PHRASE_RE.test(normalized) || humanScore >= 5 || asksSpecificChannelContact) {
    let reply = humanRule.reply;
    if (preferredChannel === "whatsapp") {
      reply = "Of course — tap WhatsApp below to message our team directly (Telegram is also available if you prefer).";
    } else if (preferredChannel === "telegram") {
      reply = "Of course — tap Telegram below to message our team directly (WhatsApp is also available if you prefer).";
    }
    return {
      matched: true,
      intentId: "human-support",
      reply,
      links: [...humanRule.links],
      needsHuman: true,
      preferredChannel,
      isFallback: false,
      nextContext: {
        lastIntentId: "human-support",
        lastDomain: "general",
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // ── 3. Tier 2: Payment Issues & Split After-Sales (Strict Priority) ────────
  const tier2Ids: SupportIntentId[] = [
    "payment-duplicate",
    "payment-pending",
    "payment-failed",
    "refund-request",
    "wrong-size-received",
    "wrong-item",
    "damaged-item",
    "missing-item",
    "size-doesnt-fit",
  ];

  // Check refund-request vs damaged/wrong-item: if user explicitly asks for a refund ("I need a refund for the damaged jacket"),
  // match refund-request so we don't ignore their refund question while still providing human support + /returns!
  const scoredTier2 = tier2Ids
    .map((id) => {
      const rule = getSupportIntentRule(id)!;
      return { rule, score: scoreRule(rule, normalized) };
    })
    .filter((entry) => entry.score >= 5)
    .sort((a, b) => b.score - a.score);

  if (scoredTier2.length > 0) {
    // Prefer refund-request if user explicitly said "refund" or "money back"
    const refundEntry = scoredTier2.find((e) => e.rule.id === "refund-request");
    const chosen = refundEntry && /\b(?:refund|refunds|money back)\b/.test(normalized) ? refundEntry : scoredTier2[0];
    return {
      matched: true,
      intentId: chosen.rule.id,
      reply: chosen.rule.reply,
      links: [...chosen.rule.links],
      needsHuman: chosen.rule.needsHuman,
      sensitiveHandoff: chosen.rule.sensitiveHandoff,
      preferredChannel,
      isFallback: false,
      nextContext: {
        lastIntentId: chosen.rule.id,
        lastDomain: chosen.rule.domain,
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // ── 4. Tier 3: Order Modifications, Cancellation & Tracking Exceptions ─────
  const tier3Ids: SupportIntentId[] = [
    "delivered-not-received",
    "missing-tracking",
    "tracking-no-update",
    "order-dispatch-time",
    "change-address",
    "change-order-size",
    "cancel-order",
    "customs-notice",
  ];

  const scoredTier3 = tier3Ids
    .map((id) => {
      const rule = getSupportIntentRule(id)!;
      return { rule, score: scoreRule(rule, normalized) };
    })
    .filter((entry) => entry.score >= 5)
    .sort((a, b) => b.score - a.score);

  if (scoredTier3.length > 0) {
    const chosen = scoredTier3[0].rule;
    return {
      matched: true,
      intentId: chosen.id,
      reply: chosen.reply,
      links: [...chosen.links],
      needsHuman: chosen.needsHuman,
      sensitiveHandoff: chosen.sensitiveHandoff,
      preferredChannel,
      isFallback: false,
      nextContext: {
        lastIntentId: chosen.id,
        lastDomain: chosen.domain,
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // ── 5. Tier 4: Personal Sizing, Garment Measurements, Real Photos, Sourcing, Stock, Colours ──
  const personalSizingRule = getSupportIntentRule("personal-sizing")!;
  if (
    (PERSONAL_BODY_STATS_RE.test(trimmed) && !/\b(?:wrong size|too big|too small)\b/.test(normalized)) ||
    scoreRule(personalSizingRule, normalized) >= 6
  ) {
    return {
      matched: true,
      intentId: "personal-sizing",
      reply: buildPersonalSizingReply(trimmed, options?.isProductPage),
      links: [...personalSizingRule.links],
      needsHuman: true,
      sensitiveHandoff: true,
      preferredChannel,
      isFallback: false,
      nextContext: {
        lastIntentId: "personal-sizing",
        lastDomain: "sizing",
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // Garment measurements (trousers / sets / tops)
  const measurementIds: SupportIntentId[] = [
    "garment-measurements-trousers",
    "garment-measurements-sets",
    "garment-measurements-tops",
  ];
  for (const id of measurementIds) {
    const rule = getSupportIntentRule(id)!;
    if (scoreRule(rule, normalized) >= 6) {
      return {
        matched: true,
        intentId: rule.id,
        reply: rule.reply,
        links: [...rule.links],
        needsHuman: true,
        preferredChannel,
        isFallback: false,
        nextContext: {
          lastIntentId: rule.id,
          lastDomain: "sizing",
          consecutiveUnknownCount: 0,
          turnsSinceContextUpdate: 0,
          updatedAt: now,
        },
      };
    }
  }

  // Real photos / detail photos / videos
  const photoIds: SupportIntentId[] = ["product-detail-photos", "product-videos", "qc-real-photos"];
  const scoredPhoto = photoIds
    .map((id) => ({ rule: getSupportIntentRule(id)!, score: scoreRule(getSupportIntentRule(id)!, normalized) }))
    .filter((e) => e.score >= 5)
    .sort((a, b) => b.score - a.score);

  if (scoredPhoto.length > 0) {
    const chosen = scoredPhoto[0].rule;
    const reply =
      chosen.id === "qc-real-photos" && options?.isProductPage
        ? "We can arrange real product photos and measurements before dispatch so you can check the details and sizing. Message our team below and we’ll check what’s available for this item."
        : chosen.id === "product-detail-photos" && options?.isProductPage
          ? "Looking for a closer look at a particular detail on this item? Message our team below and let us know which part you’d like to see."
          : chosen.reply;
    return {
      matched: true,
      intentId: chosen.id,
      reply,
      links: [...chosen.links],
      needsHuman: true,
      preferredChannel,
      isFallback: false,
      nextContext: {
        lastIntentId: chosen.id,
        lastDomain: "sourcing",
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // Sourcing from photo / screenshot
  const sourcingRule = getSupportIntentRule("product-sourcing")!;
  if (scoreRule(sourcingRule, normalized) >= 5) {
    return {
      matched: true,
      intentId: "product-sourcing",
      reply: sourcingRule.reply,
      links: [...sourcingRule.links],
      needsHuman: true,
      preferredChannel,
      isFallback: false,
      nextContext: {
        lastIntentId: "product-sourcing",
        lastDomain: "sourcing",
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // Other colours (dynamic colour echo!)
  const colourRule = getSupportIntentRule("other-colours")!;
  if (
    scoreRule(colourRule, normalized) >= 6 ||
    (SPECIFIC_COLOUR_QUERY_RE.test(normalized) && !/\b(?:wrong colour|wrong color)\b/.test(normalized))
  ) {
    return {
      matched: true,
      intentId: "other-colours",
      reply: buildColourReply(normalized, options?.isProductPage),
      links: [...colourRule.links],
      needsHuman: true,
      preferredChannel,
      isFallback: false,
      nextContext: {
        lastIntentId: "other-colours",
        lastDomain: "sourcing",
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // Stock & size availability (guard: "Is this available in Germany?" is shipping-countries, NOT stock!)
  const stockRule = getSupportIntentRule("stock-availability")!;
  if (
    !detectedDestination &&
    (SPECIFIC_SIZE_AVAILABILITY_RE.test(normalized) || scoreRule(stockRule, normalized) >= 5)
  ) {
    const reply = options?.isProductPage
      ? "Please message our team with the size or colour you’re looking for, and we’ll check availability for this item."
      : stockRule.reply;
    return {
      matched: true,
      intentId: "stock-availability",
      reply,
      links: [...stockRule.links],
      needsHuman: true,
      preferredChannel,
      isFallback: false,
      nextContext: {
        lastIntentId: "stock-availability",
        lastDomain: "sourcing",
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // Discounts / wholesale
  const bulkRule = getSupportIntentRule("bulk-discount")!;
  if (scoreRule(bulkRule, normalized) >= 5) {
    return {
      matched: true,
      intentId: "bulk-discount",
      reply: bulkRule.reply,
      links: [...bulkRule.links],
      needsHuman: true,
      preferredChannel,
      isFallback: false,
      nextContext: {
        lastIntentId: "bulk-discount",
        lastDomain: "sourcing",
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // ── 6. Tier 5: Clear Business Questions (Shipping, Payment, Tracking, Sizing, Ordering, Returns, Customs, Currency) ──
  const tier5Rules = SUPPORT_KNOWLEDGE_BASE.filter((r) => r.tier === 5);
  const scoredTier5 = tier5Rules
    .map((rule) => ({ rule, score: scoreRule(rule, normalized) }))
    .filter((entry) => entry.score >= 5)
    .sort((a, b) => b.score - a.score);

  // Special country + "available in Germany" / "deliver there" check even if score was low
  const asksShippingFamily = scoredTier5.some((e) =>
    ["shipping-cost", "delivery-time", "free-shipping", "shipping-countries"].includes(e.rule.id),
  );
  const explicitShippingSignals =
    /\b(?:ship|shipping|deliver|delivery|postage|fedex|dhl|royal mail|evri|usps|courier|carrier)\b/.test(normalized);

  if (asksShippingFamily || (detectedDestination && /\b(?:available in|deliver|ship)\b/.test(normalized))) {
    const asksFree =
      /\b(?:free delivery|free shipping|free postage|spend 180|spend 200|spend 250|over 180|over 200|over 250|is fedex free|fedex free|shipping threshold)\b/.test(
        normalized,
      );
    const asksUpgradeFree = /\b(?:fedex|express|dhl)\b/.test(normalized);
    const asksCost =
      /\b(?:how much|cost|costs|fee|fees|price|rates?|charge|charges|postage)\b/.test(normalized);
    const asksTime =
      /\b(?:how long|how many days|when will|delivery time|shipping time|transit time|estimated delivery|how fast)\b/.test(
        normalized,
      );
    const asksFedex = /\bfedex\b/.test(normalized);
    const asksDhl = /\bdhl\b/.test(normalized);
    const asksDestination =
      /\b(?:do you ship|do you deliver|can you ship|can you deliver|deliver there|ship there|available in|which countries|what countries|worldwide|international|outside the uk|ship abroad|deliver abroad)\b/.test(
        normalized,
      );

    // Infer country from £180 / €200 / $250 currency symbols if country not explicitly named
    let resolvedDest: DetectedDestination = detectedDestination;
    if (!resolvedDest && /£\s*180|\b180\s*gbp\b/i.test(trimmed)) {
      const gb = getCountryByCode("GB");
      if (gb) resolvedDest = { kind: "supported", country: gb };
    } else if (!resolvedDest && /€\s*200|\b200\s*eur\b/i.test(trimmed)) {
      resolvedDest = { kind: "region", region: "EU", label: "Europe" };
    } else if (!resolvedDest && /\$\s*250|\b250\s*usd\b/i.test(trimmed)) {
      const us = getCountryByCode("US");
      if (us) resolvedDest = { kind: "supported", country: us };
    }

    let focus: "cost" | "time" | "free" | "countries" | "fedex" | "dhl" = "cost";
    if (asksFree) {
      focus = "free";
    } else if (asksFedex && !asksDestination) {
      focus = "fedex";
    } else if (asksDhl && asksCost) {
      focus = "dhl";
    } else if (asksCost) {
      focus = "cost";
    } else if (asksTime) {
      focus = "time";
    } else if (asksDestination) {
      focus = "countries";
    } else if (scoredTier5[0]?.rule.id === "delivery-time") {
      focus = "time";
    } else if (scoredTier5[0]?.rule.id === "shipping-countries") {
      focus = "countries";
    }

    const shippingResult = buildShippingResponse(focus, resolvedDest, asksUpgradeFree, prevCtx);

    // Check for genuine second non-shipping basic intent (e.g. "How long does delivery take and what is your returns policy?")
    const secondary = scoredTier5.find(
      (e) =>
        !["shipping-cost", "delivery-time", "free-shipping", "shipping-countries"].includes(e.rule.id) &&
        e.score >= 7,
    );
    if (secondary && !shippingResult.quickReplies) {
      return {
        ...shippingResult,
        secondaryIntentId: secondary.rule.id,
        reply: `${shippingResult.reply}\n\n${secondary.rule.reply}`,
        links: dedupeLinks([...shippingResult.links, ...secondary.rule.links]).slice(0, 2),
      };
    }

    return shippingResult;
  }

  if (scoredTier5.length > 0) {
    // Payment specificity: PayPal / Bank Transfer / Card / Security override generic payment-methods
    const specificPayment = scoredTier5.find((e) =>
      ["payment-paypal", "payment-bank-transfer", "payment-card-other", "payment-security"].includes(e.rule.id),
    );
    const primary = specificPayment || scoredTier5[0];

    let reply = primary.rule.reply;
    let links: SupportActionLink[] = [...primary.rule.links];
    let needsHuman = primary.rule.needsHuman;

    if (primary.rule.id === "payment-card-other") {
      reply = buildCardOtherReply(normalized);
    } else if (primary.rule.id === "customs-duties") {
      // Region-aware customs links: UK -> /uk-customs-and-import-charges, EU/US -> /delivery
      if (detectedDestination?.kind === "unsupported") {
        reply = `VAT and customs duties are included on our confirmed UK, EU and US checkout routes. For ${detectedDestination.name}, please message our team to check available shipping arrangements.`;
        links = [{ href: "/delivery", label: "View delivery options" }];
        needsHuman = true;
      } else if (
        detectedDestination?.kind === "region" ||
        (detectedDestination?.kind === "supported" && detectedDestination.country.code !== "GB")
      ) {
        const regionName =
          detectedDestination.kind === "region" ? "Europe" : detectedDestination.country.name;
        reply = `VAT and customs duties are included in all available checkout delivery services for ${regionName}. You can review shipping details below.`;
        links = [{ href: "/delivery", label: "Delivery & customs info" }];
      } else {
        links = [{ href: "/uk-customs-and-import-charges", label: "UK customs information" }];
      }
    } else if (primary.rule.id === "returns-exchanges" && SPECIFIC_RETURN_REQUEST_RE.test(normalized)) {
      needsHuman = true;
    }

    // Optional second distinct non-conflicting basic intent
    const secondary = scoredTier5.find(
      (e) =>
        e.rule.id !== primary.rule.id &&
        e.rule.domain !== primary.rule.domain &&
        e.score >= 7,
    );

    if (secondary) {
      return {
        matched: true,
        intentId: primary.rule.id,
        secondaryIntentId: secondary.rule.id,
        reply: `${reply}\n\n${secondary.rule.reply}`,
        links: dedupeLinks([...links, ...secondary.rule.links]).slice(0, 2),
        needsHuman: needsHuman || secondary.rule.needsHuman,
        preferredChannel,
        isFallback: false,
        nextContext: {
          lastIntentId: primary.rule.id,
          lastDomain: primary.rule.domain,
          consecutiveUnknownCount: 0,
          turnsSinceContextUpdate: 0,
          updatedAt: now,
        },
      };
    }

    return {
      matched: true,
      intentId: primary.rule.id,
      reply,
      links: dedupeLinks(links).slice(0, 2),
      needsHuman,
      preferredChannel,
      isFallback: false,
      nextContext: {
        lastIntentId: primary.rule.id,
        lastDomain: primary.rule.domain,
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // Multi-item order natural phrasing ("Can I order a jacket and jeans together?")
  if (/\b(?:order|buy|purchase)\b.*\btogether\b/.test(normalized)) {
    const multiRule = getSupportIntentRule("multi-item-order")!;
    return {
      matched: true,
      intentId: "multi-item-order",
      reply: multiRule.reply,
      links: [...multiRule.links],
      needsHuman: false,
      preferredChannel: null,
      isFallback: false,
      nextContext: {
        lastIntentId: "multi-item-order",
        lastDomain: "sourcing",
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: 0,
        updatedAt: now,
      },
    };
  }

  // Fallback for bare single/two-word shipping enquiries only ("shipping", "delivery", "delivery info")
  if (/^(?:shipping|delivery)(?:\s+(?:info|information|details))?$/.test(normalized)) {
    return buildShippingResponse("time", detectedDestination, false, prevCtx);
  }

  // ── 7. Tier 7: Greetings & Thanks (Lowest Priority) ────────────────────────
  const thanksRule = getSupportIntentRule("thanks")!;
  if (scoreRule(thanksRule, normalized) >= 5) {
    return {
      matched: true,
      intentId: "thanks",
      reply: thanksRule.reply,
      links: [],
      needsHuman: false,
      preferredChannel: null,
      isFallback: false,
      nextContext: {
        ...prevCtx,
        lastIntentId: "thanks",
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: prevCtx.turnsSinceContextUpdate + 1,
        updatedAt: now,
      },
    };
  }

  const greetingRule = getSupportIntentRule("greeting")!;
  if (scoreRule(greetingRule, normalized) >= 5) {
    return {
      matched: true,
      intentId: "greeting",
      reply: greetingRule.reply,
      links: [],
      needsHuman: false,
      preferredChannel: null,
      showQuickQuestionsPrompt: true,
      isFallback: false,
      nextContext: {
        ...prevCtx,
        lastIntentId: "greeting",
        consecutiveUnknownCount: 0,
        turnsSinceContextUpdate: prevCtx.turnsSinceContextUpdate + 1,
        updatedAt: now,
      },
    };
  }

  // ── 8. Graceful Unknown Fallback + Human Support ───────────────────────────
  const nextUnknown = prevCtx.consecutiveUnknownCount + 1;
  return {
    matched: false,
    intentId: "fallback",
    reply: pickFallbackReply(prevCtx.consecutiveUnknownCount),
    links: [],
    needsHuman: true,
    preferredChannel: null,
    isFallback: true,
    nextContext: {
      ...prevCtx,
      lastIntentId: "fallback",
      awaitingCountry: false,
      awaitingEuropeCountry: false,
      consecutiveUnknownCount: nextUnknown,
      turnsSinceContextUpdate: prevCtx.turnsSinceContextUpdate + 1,
      updatedAt: now,
    },
  };
}

// ── Privacy & Safe Link Builders ────────────────────────────────────────────

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /(?:\+?\d[\d\s\-()]{7,}\d)/;
const CARD_DIGITS_RE = /(?:\d[\s-]?){13,19}/;
const UK_POSTCODE_RE = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i;
const ORDER_NUM_RE = /\b(?:CF[-_ ]?[A-Z0-9]{4,}|order\s*(?:no\.?|number|#)\s*[:#]?\s*[A-Z0-9-]{4,})\b/i;
const SENSITIVE_TERMS_RE =
  /\b(?:password|passcode|pin code|otp|one[- ]time code|cvv|cvc|sort code|account number|iban|swift|routing number|cookie|session token|access token|bearer|street address|my address is|live at \d|house number|flat \d+|apt \d+|localhost|127\.0\.0\.1|order-success|\/checkout\b)\b/i;

export function containsSensitiveSupportData(text: string): boolean {
  if (!text) return false;
  return (
    EMAIL_RE.test(text) ||
    PHONE_RE.test(text) ||
    CARD_DIGITS_RE.test(text) ||
    UK_POSTCODE_RE.test(text) ||
    ORDER_NUM_RE.test(text) ||
    PERSONAL_BODY_STATS_RE.test(text) ||
    SENSITIVE_TERMS_RE.test(text)
  );
}

const PRODUCT_DETAIL_PATH_RE = /^\/product\/([^/]+)\/?$/;

export function buildSafeSupportWhatsappHref(
  basePersonalWhatsappUrl: string,
  pathname: string | null | undefined,
  productTitle?: string | null,
  userQuestion?: string | null,
  sensitiveHandoff = false,
): string {
  const cleanBase = basePersonalWhatsappUrl.trim();
  if (!cleanBase) return "";

  const cleanPath = (pathname || "").split("?")[0].split("#")[0];
  const pdpMatch = cleanPath.match(PRODUCT_DETAIL_PATH_RE);
  const canonicalProductUrl = pdpMatch ? `${SITE_URL.replace(/\/+$/, "")}/product/${pdpMatch[1]}` : null;
  const cleanTitle = (productTitle || "").replace(/\s+/g, " ").trim().slice(0, 140);

  const cleanQuestion = (userQuestion || "")
    .replace(/<[^>]*>/g, "")
    .replace(/\s+/g, " ")
    .trim();

  let message = "";

  if (sensitiveHandoff) {
    message = "Hi, I need some help with an enquiry from the CNFANS UK website.";
    if (canonicalProductUrl) {
      message += cleanTitle ? `\n\nItem: ${cleanTitle}\n${canonicalProductUrl}` : `\n\nItem: ${canonicalProductUrl}`;
    }
  } else if (cleanQuestion) {
    const safeQuestion =
      cleanQuestion.length <= 240 && !containsSensitiveSupportData(cleanQuestion) ? cleanQuestion : null;
    if (safeQuestion) {
      message = `Hi, I need some help with this question:\n\n${safeQuestion}`;
    } else {
      message = "Hi, I need some help with a question about my order or an item.";
    }
    if (canonicalProductUrl) {
      message += cleanTitle ? `\n\nItem: ${cleanTitle}\n${canonicalProductUrl}` : `\n\nItem: ${canonicalProductUrl}`;
    }
  } else if (canonicalProductUrl) {
    message = cleanTitle
      ? `Hi, I'm interested in this item:\n${cleanTitle}\n${canonicalProductUrl}`
      : `Hi, I'm interested in this item:\n${canonicalProductUrl}`;
  } else {
    return cleanBase;
  }

  try {
    const parsed = new URL(cleanBase);
    parsed.searchParams.set("text", message);
    return parsed.toString();
  } catch {
    const separator = cleanBase.includes("?") ? "&" : "?";
    return `${cleanBase}${separator}text=${encodeURIComponent(message)}`;
  }
}

export function buildSafeSupportTelegramHref(basePersonalTelegramUrl: string): string {
  const clean = basePersonalTelegramUrl.trim();
  if (!clean) return "";
  try {
    const parsed = new URL(clean);
    if (parsed.pathname.startsWith("/share")) {
      return "";
    }
    return parsed.toString();
  } catch {
    return "";
  }
}
