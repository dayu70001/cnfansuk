import {
  BUSINESS_POLICY,
  formatPolicyMoney,
  getPublicDeliveryOptionsForCountry,
} from "@/lib/businessPolicy";
import { checkoutCountries, type CheckoutCountry } from "@/lib/checkoutCountries";
import { getFreeShippingThreshold, type DeliveryOption } from "@/lib/shipping";

export type DetectedDestination =
  | { kind: "supported"; country: CheckoutCountry; isRegionOnly?: false }
  | { kind: "region"; region: "EU"; label: string }
  | { kind: "unsupported"; name: string }
  | null;

export const UNSUPPORTED_COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  canada: "Canada",
  canadian: "Canada",
  toronto: "Canada",
  vancouver: "Canada",
  australia: "Australia",
  australian: "Australia",
  sydney: "Australia",
  melbourne: "Australia",
  "new zealand": "New Zealand",
  auckland: "New Zealand",
  nz: "New Zealand",
  switzerland: "Switzerland",
  swiss: "Switzerland",
  zurich: "Switzerland",
  geneva: "Switzerland",
  norway: "Norway",
  oslo: "Norway",
  iceland: "Iceland",
  japan: "Japan",
  tokyo: "Japan",
  singapore: "Singapore",
  dubai: "the UAE",
  uae: "the UAE",
  "united arab emirates": "the UAE",
  "saudi arabia": "Saudi Arabia",
  qatar: "Qatar",
  brazil: "Brazil",
  mexico: "Mexico",
  india: "India",
  "south africa": "South Africa",
  turkey: "Turkey",
  "south korea": "South Korea",
  korea: "South Korea",
  "hong kong": "Hong Kong",
  china: "China",
  thailand: "Thailand",
  malaysia: "Malaysia",
  philippines: "the Philippines",
  indonesia: "Indonesia",
  israel: "Israel",
  nigeria: "Nigeria",
  argentina: "Argentina",
  chile: "Chile",
  colombia: "Colombia",
  serbia: "Serbia",
  ukraine: "Ukraine",
};

const SUPPORTED_COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  uk: "GB",
  "u k": "GB",
  "united kingdom": "GB",
  britain: "GB",
  "great britain": "GB",
  england: "GB",
  scotland: "GB",
  wales: "GB",
  "northern ireland": "GB",
  london: "GB",
  manchester: "GB",
  birmingham: "GB",
  usa: "US",
  "u s a": "US",
  "united states": "US",
  "united states of america": "US",
  america: "US",
  "new york": "US",
  california: "US",
  texas: "US",
  florida: "US",
  washington: "US",
  "washington wa": "US",
  seattle: "US",
  chicago: "US",
  germany: "DE",
  deutschland: "DE",
  berlin: "DE",
  munich: "DE",
  france: "FR",
  paris: "FR",
  ireland: "IE",
  eire: "IE",
  dublin: "IE",
  netherlands: "NL",
  holland: "NL",
  nederland: "NL",
  amsterdam: "NL",
  spain: "ES",
  espana: "ES",
  madrid: "ES",
  barcelona: "ES",
  italy: "IT",
  italia: "IT",
  rome: "IT",
  milan: "IT",
  belgium: "BE",
  belgique: "BE",
  belgie: "BE",
  brussels: "BE",
  poland: "PL",
  polska: "PL",
  warsaw: "PL",
  portugal: "PT",
  lisbon: "PT",
  austria: "AT",
  oesterreich: "AT",
  vienna: "AT",
  sweden: "SE",
  sverige: "SE",
  stockholm: "SE",
  denmark: "DK",
  danmark: "DK",
  copenhagen: "DK",
  finland: "FI",
  suomi: "FI",
  helsinki: "FI",
  greece: "GR",
  athens: "GR",
  czechia: "CZ",
  "czech republic": "CZ",
  prague: "CZ",
  hungary: "HU",
  budapest: "HU",
  romania: "RO",
  bucharest: "RO",
  bulgaria: "BG",
  croatia: "HR",
  slovakia: "SK",
  slovenia: "SI",
  estonia: "EE",
  latvia: "LV",
  lithuania: "LT",
  luxembourg: "LU",
  malta: "MT",
  cyprus: "CY",
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWholeTerm(normalized: string, term: string): boolean {
  const clean = term
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return false;
  return new RegExp(`\\b${escapeRegex(clean)}\\b`).test(normalized);
}

export function getCountryByCode(code: string): CheckoutCountry | undefined {
  const upper = code.trim().toUpperCase();
  return checkoutCountries.find((c) => c.code === upper);
}

export function detectDestination(normalized: string): DetectedDestination {
  if (!normalized) return null;

  // 1. Check unsupported countries first (e.g. "new zealand", "canada", "australia", "switzerland")
  for (const [alias, name] of Object.entries(UNSUPPORTED_COUNTRY_ALIASES)) {
    if (hasWholeTerm(normalized, alias)) {
      return { kind: "unsupported", name };
    }
  }

  // 2. Check supported country aliases
  for (const [alias, code] of Object.entries(SUPPORTED_COUNTRY_ALIASES)) {
    if (hasWholeTerm(normalized, alias)) {
      const country = getCountryByCode(code);
      if (country) return { kind: "supported", country };
    }
  }

  // 3. Careful handling of "us" (only when used as country, not pronoun "contact us" / "help us")
  if (
    /\b(?:to|in|from|for)\s+the\s+us\b/.test(normalized) ||
    /\b(?:ship|shipping|deliver|delivery|postage|fedex|usps|customs)\s+(?:to|in|for)\s+us\b/.test(normalized) ||
    /\bus\s+(?:shipping|delivery|postage|orders?|customs|duties|rates?|threshold)\b/.test(normalized) ||
    normalized === "us"
  ) {
    const us = getCountryByCode("US");
    if (us) return { kind: "supported", country: us };
  }

  // 4. Full CheckoutCountry directory names & aliases
  for (const country of checkoutCountries) {
    if (hasWholeTerm(normalized, country.name)) {
      return { kind: "supported", country };
    }
    for (const alias of country.aliases) {
      if (alias.length >= 3 && hasWholeTerm(normalized, alias)) {
        return { kind: "supported", country };
      }
    }
  }

  // 5. Generic Europe / EU mention (no specific EU country named yet)
  if (/\b(?:europe|european|eu)\b/.test(normalized)) {
    return { kind: "region", region: "EU", label: "Europe" };
  }

  return null;
}

export type CountryShippingProfile = {
  code: string;
  name: string;
  region: "UK" | "EU" | "US";
  currency: "GBP" | "EUR" | "USD";
  freeThresholdText: string;
  standardOptions: DeliveryOption[];
  optionalDhlOption: DeliveryOption | null;
  fedexOption: DeliveryOption | null;
  recommendedStandard: DeliveryOption;
};

export function getCountryShippingProfile(code: string): CountryShippingProfile | null {
  const country = getCountryByCode(code);
  if (!country) return null;
  const options = getPublicDeliveryOptionsForCountry(country.code);
  if (options.length === 0) return null;

  const recommendedStandard = options.find((o) => o.recommended) || options[0];
  const standardOptions = options.filter((o) => o.freeShippingEligible);
  const optionalDhlOption =
    options.find((o) => o.providerId === "dhl" && !o.freeShippingEligible) || null;
  const fedexOption = options.find((o) => o.providerId === "fedex-priority") || null;

  const currency = recommendedStandard.currency;
  const region = country.code === "GB" ? "UK" : country.code === "US" ? "US" : "EU";
  const freeThresholdText = formatPolicyMoney(getFreeShippingThreshold(currency), currency);

  return {
    code: country.code,
    name: country.name,
    region,
    currency,
    freeThresholdText,
    standardOptions,
    optionalDhlOption,
    fedexOption,
    recommendedStandard,
  };
}

export function getAllCountryShippingProfiles(): CountryShippingProfile[] {
  return checkoutCountries
    .map((c) => getCountryShippingProfile(c.code))
    .filter((p): p is CountryShippingProfile => Boolean(p));
}

export function buildCountryCostReply(code: string): string {
  const p = getCountryShippingProfile(code);
  if (!p) {
    return "Please check our delivery page for available destinations and rates.";
  }

  const stdPrice = formatPolicyMoney(p.recommendedStandard.price, p.currency);
  const fedexPrice = p.fedexOption ? formatPolicyMoney(p.fedexOption.price, p.currency) : "";

  if (p.code === "GB") {
    return `Standard UK delivery is ${stdPrice} (Royal Mail Tracked or Evri), or free on orders of ${p.freeThresholdText} or more. FedEx Priority is also available for ${fedexPrice}.`;
  }

  if (p.code === "US") {
    return `Standard ${p.recommendedStandard.label} delivery to the US is ${stdPrice}, or free on orders of ${p.freeThresholdText} or more. FedEx Priority is available for ${fedexPrice}.`;
  }

  // DE, NL, IE — DHL €10 is the standard service (NO €15 DHL!)
  if (p.recommendedStandard.providerId === "dhl") {
    return `Standard DHL delivery to ${p.name} is ${stdPrice}, or free on orders of ${p.freeThresholdText} or more. FedEx Priority is also available for ${fedexPrice}.`;
  }

  // Other 24 EU countries — local standard €10 + optional DHL €15 + FedEx €40
  const dhlPrice = p.optionalDhlOption ? formatPolicyMoney(p.optionalDhlOption.price, p.currency) : "";
  return `Standard delivery to ${p.name} (${p.recommendedStandard.label}) is ${stdPrice}, or free on orders of ${p.freeThresholdText} or more. Optional DHL is available for ${dhlPrice} and FedEx Priority for ${fedexPrice}.`;
}

export function buildCountryCarrierReply(code: string, carrier: "dhl" | "fedex"): string {
  const p = getCountryShippingProfile(code);
  if (!p) {
    return "You can check the available carriers and rates for your destination on our delivery page.";
  }

  if (carrier === "fedex") {
    if (!p.fedexOption) {
      return `FedEx Priority isn’t listed for ${p.name}. You can view available services on our delivery page.`;
    }
    const fedexPrice = formatPolicyMoney(p.fedexOption.price, p.currency);
    const dest = p.code === "GB" ? "the UK" : p.code === "US" ? "the US" : p.name;
    return `FedEx Priority to ${dest} is ${fedexPrice} and usually takes ${p.fedexOption.estimate} after dispatch. Please allow an additional ${BUSINESS_POLICY.preparationEstimate} for preparation.`;
  }

  // DHL query
  if (p.recommendedStandard.providerId === "dhl") {
    const stdPrice = formatPolicyMoney(p.recommendedStandard.price, p.currency);
    return `Standard DHL delivery to ${p.name} is ${stdPrice}, or free on orders of ${p.freeThresholdText} or more, taking around ${p.recommendedStandard.estimate} after dispatch.`;
  }
  if (p.optionalDhlOption) {
    const dhlPrice = formatPolicyMoney(p.optionalDhlOption.price, p.currency);
    return `Optional DHL delivery to ${p.name} is ${dhlPrice} (paid only, not included in free shipping) and takes around ${p.optionalDhlOption.estimate} after dispatch.`;
  }
  const dest = p.code === "GB" ? "the UK" : p.code === "US" ? "the US" : p.name;
  return `DHL isn’t a listed checkout option for ${dest}. You can view the available carriers for ${dest} on our delivery page.`;
}

export function buildCountryTimeReply(code: string, carrier?: "fedex" | null): string {
  if (carrier === "fedex") {
    return buildCountryCarrierReply(code, "fedex");
  }
  const p = getCountryShippingProfile(code);
  if (!p) {
    return `Orders usually take ${BUSINESS_POLICY.preparationEstimate} to prepare. Delivery time after dispatch depends on your destination and chosen shipping service.`;
  }
  const destLabel =
    p.code === "GB" ? "Standard UK delivery" : p.code === "US" ? "Standard US delivery" : `Standard delivery to ${p.name}`;
  return `Orders usually take ${BUSINESS_POLICY.preparationEstimate} to prepare. ${destLabel} then takes around ${p.recommendedStandard.estimate} after dispatch.`;
}

export function buildCountryAvailabilityReply(code: string): string {
  const p = getCountryShippingProfile(code);
  if (!p) {
    return "You can check our supported delivery destinations on the delivery page.";
  }
  const stdPrice = formatPolicyMoney(p.recommendedStandard.price, p.currency);
  const dest = p.code === "GB" ? "the UK" : p.code === "US" ? "the United States" : p.name;
  if (p.recommendedStandard.providerId === "dhl") {
    return `Yes, we deliver to ${dest}. Standard DHL delivery is ${stdPrice} (free on orders of ${p.freeThresholdText}+) and takes around ${p.recommendedStandard.estimate} after ${BUSINESS_POLICY.preparationEstimate} preparation.`;
  }
  return `Yes, we deliver to ${dest}. Standard delivery (${p.recommendedStandard.label}) is ${stdPrice}, or free on orders of ${p.freeThresholdText}+, taking around ${p.recommendedStandard.estimate} after ${BUSINESS_POLICY.preparationEstimate} preparation.`;
}

export function buildCountryFreeShippingReply(code: string | null, mentionsUpgrade: boolean): string {
  if (mentionsUpgrade) {
    if (code === "GB") {
      return `Free UK delivery applies to eligible standard shipping options (Royal Mail or Evri) on orders of £180 or more. FedEx Priority remains a paid upgrade.`;
    }
    if (code === "US") {
      return `Free US delivery applies to standard USPS shipping on orders of $250 or more. FedEx Priority remains a paid upgrade.`;
    }
    if (code) {
      const p = getCountryShippingProfile(code);
      if (p) {
        const extra = p.optionalDhlOption ? "Optional €15 DHL and FedEx Priority remain paid upgrades." : "FedEx Priority remains a paid upgrade.";
        return `Free delivery to ${p.name} applies to eligible standard shipping on orders of ${p.freeThresholdText} or more. ${extra}`;
      }
    }
    return "Free delivery applies to eligible standard shipping options once you reach the order threshold. FedEx Priority and optional €15 EU DHL upgrades remain paid services.";
  }

  if (code) {
    const p = getCountryShippingProfile(code);
    if (p) {
      const dest = p.code === "GB" ? "the UK" : p.code === "US" ? "the US" : p.name;
      return `Standard delivery to ${dest} is free on orders of ${p.freeThresholdText} or more (merchandise subtotal). Express upgrades like FedEx Priority remain paid.`;
    }
  }

  return "Free standard delivery is available on orders of £180+ (UK), €200+ (supported EU countries) or $250+ (US). Express upgrades such as FedEx Priority remain paid.";
}
