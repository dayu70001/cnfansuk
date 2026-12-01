import type { CurrencyCode } from "./currency";

export const FREE_SHIPPING_THRESHOLD = 180;
const FREE_SHIPPING_THRESHOLDS: Record<CurrencyCode, number> = {
  GBP: FREE_SHIPPING_THRESHOLD,
  EUR: FREE_SHIPPING_THRESHOLD,
  USD: FREE_SHIPPING_THRESHOLD,
};

export const courierProviders = [
  { id: "royal-mail", label: "Royal Mail" },
  { id: "dhl", label: "DHL" },
  { id: "fedex-priority", label: "FedEx Priority" },
  { id: "it-post", label: "IT Post" },
  { id: "colis-prive", label: "Colis Privé" },
  { id: "ctt", label: "CTT" },
  { id: "inpost", label: "InPost" },
  { id: "bpost", label: "bpost" },
  { id: "usps", label: "USPS" },
  { id: "postplus", label: "PostPlus" },
  { id: "evri", label: "Evri" },
] as const;

export type CourierProviderId = (typeof courierProviders)[number]["id"];

export const lastMileCarrierByCountry: Readonly<Record<string, CourierProviderId>> = {
  GB: "royal-mail",
  NL: "dhl",
  DE: "dhl",
  IE: "dhl",
  IT: "it-post",
  FR: "colis-prive",
  ES: "ctt",
  PT: "ctt",
  PL: "inpost",
  BE: "bpost",
  US: "usps",
  EE: "postplus",
  LT: "postplus",
  LV: "postplus",
  CY: "postplus",
  HU: "postplus",
  RO: "postplus",
  GR: "postplus",
  MT: "postplus",
  SI: "postplus",
  SE: "postplus",
  SK: "postplus",
  BG: "postplus",
  HR: "postplus",
  FI: "postplus",
  LU: "postplus",
  AT: "postplus",
  DK: "postplus",
  CZ: "postplus",
};

const EURO_FIXED_RATE_COUNTRIES = new Set(
  Object.keys(lastMileCarrierByCountry).filter((countryCode) => countryCode !== "GB" && countryCode !== "US"),
);
const EURO_CURRENCY_COUNTRIES = new Set([...Object.keys(lastMileCarrierByCountry).filter((countryCode) => countryCode !== "GB" && countryCode !== "US"), "CH", "NO", "MC"]);

const courierProviderLabels = Object.fromEntries(courierProviders.map(({ id, label }) => [id, label])) as Record<CourierProviderId, string>;

/**
 * The original service-level IDs remain stable for old orders and the short
 * V1 frontend compatibility window. New mapped-country checkouts use the
 * address-specific delivery plans below.
 */
export const shippingMethods = [
  { id: "royal-mail-tracked", label: "Royal Mail Tracked", priceGbp: 5, estimate: "7–12 business days" },
  { id: "dhl-express", label: "DHL Express", priceGbp: 5, estimate: "7–12 business days" },
  { id: "fedex-priority", label: "FedEx Priority", priceGbp: 15, estimate: "5–9 business days" },
] as const;

export type ShippingMethodId = (typeof shippingMethods)[number]["id"];

export function isShippingMethodId(value: string): value is ShippingMethodId {
  return shippingMethods.some((method) => method.id === value);
}

export const DEFAULT_SHIPPING_METHOD_ID: ShippingMethodId = "royal-mail-tracked";

export function getShippingMethod(id: ShippingMethodId) {
  return shippingMethods.find((method) => method.id === id) || shippingMethods[0];
}

export function getLastMileCarrier(countryCode: string) {
  const id = lastMileCarrierByCountry[countryCode.trim().toUpperCase()];
  return id ? { id, label: courierProviderLabels[id] } : null;
}

export function getCheckoutCurrency(countryCode: string, fallbackCurrency: CurrencyCode = "GBP"): CurrencyCode {
  const code = countryCode.trim().toUpperCase();
  if (code === "GB") return "GBP";
  if (code === "US") return "USD";
  if (EURO_CURRENCY_COUNTRIES.has(code)) return "EUR";
  return fallbackCurrency;
}

export function hasFreeShipping(subtotalInEligibilityCurrency: number, currency: CurrencyCode) {
  // Compare the unrounded product subtotal. Formatting/rounding is display-only
  // and must never turn a value below the threshold into free shipping.
  return subtotalInEligibilityCurrency >= FREE_SHIPPING_THRESHOLDS[currency];
}

export function isFreeShippingApplied(
  methodId: ShippingMethodId,
  subtotalInEligibilityCurrency: number,
  currency: CurrencyCode,
) {
  return hasFreeShipping(subtotalInEligibilityCurrency, currency) && methodId !== "fedex-priority";
}

/** Existing V1 pricing. Keep this stable for legacy orders and rollout compatibility. */
export function getShippingPrice(
  methodId: ShippingMethodId,
  subtotalInEligibilityCurrency: number,
  eligibilityCurrency: CurrencyCode,
  countryCode = "",
) {
  if (isFreeShippingApplied(methodId, subtotalInEligibilityCurrency, eligibilityCurrency)) return 0;

  const country = countryCode.trim().toUpperCase();
  const currency = country ? getCheckoutCurrency(country, eligibilityCurrency) : eligibilityCurrency;
  const standardMethod = methodId !== "fedex-priority";
  if (standardMethod && country === "GB") return 5;
  if (standardMethod && EURO_FIXED_RATE_COUNTRIES.has(country)) return 5;

  const priceGbp = getShippingMethod(methodId).priceGbp;
  const converted = currency === "EUR"
    ? priceGbp * 9 / 8
    : currency === "USD"
      ? priceGbp * 9 / 7
      : priceGbp;
  return Math.round((converted + Number.EPSILON) * 100) / 100;
}

export const shippingPlans = [
  { id: "gb-royal-mail-tracked", providerId: "royal-mail", label: "Royal Mail Tracked", serviceType: "Standard delivery", currency: "GBP", price: 5, recommended: true, freeShippingEligible: true, countries: ["GB"], estimate: "", sortOrder: 10 },
  { id: "gb-evri-standard", providerId: "evri", label: "Evri", serviceType: "Standard delivery", currency: "GBP", price: 5, recommended: false, freeShippingEligible: true, countries: ["GB"], estimate: "", sortOrder: 20 },
  { id: "gb-fedex-priority", providerId: "fedex-priority", label: "FedEx Priority", serviceType: "Express delivery", currency: "GBP", price: 25, recommended: false, freeShippingEligible: false, countries: ["GB"], estimate: "", sortOrder: 90 },
  { id: "eu-dhl-standard", providerId: "dhl", label: "DHL", serviceType: "Standard delivery", currency: "EUR", price: 7, recommended: true, freeShippingEligible: true, countries: ["DE", "NL", "IE"], estimate: "", sortOrder: 10 },
  { id: "eu-colis-prive-standard", providerId: "colis-prive", label: "Colis Privé", serviceType: "Standard delivery", currency: "EUR", price: 7, recommended: true, freeShippingEligible: true, countries: ["FR"], estimate: "", sortOrder: 10 },
  { id: "eu-it-post-standard", providerId: "it-post", label: "IT Post", serviceType: "Standard delivery", currency: "EUR", price: 7, recommended: true, freeShippingEligible: true, countries: ["IT"], estimate: "", sortOrder: 10 },
  { id: "eu-inpost-standard", providerId: "inpost", label: "InPost", serviceType: "Standard delivery", currency: "EUR", price: 7, recommended: true, freeShippingEligible: true, countries: ["PL"], estimate: "", sortOrder: 10 },
  { id: "eu-bpost-standard", providerId: "bpost", label: "bpost", serviceType: "Standard delivery", currency: "EUR", price: 7, recommended: true, freeShippingEligible: true, countries: ["BE"], estimate: "", sortOrder: 10 },
  { id: "eu-ctt-standard", providerId: "ctt", label: "CTT", serviceType: "Standard delivery", currency: "EUR", price: 7, recommended: true, freeShippingEligible: true, countries: ["ES", "PT"], estimate: "", sortOrder: 10 },
  { id: "eu-postplus-standard", providerId: "postplus", label: "PostPlus", serviceType: "Standard delivery", currency: "EUR", price: 7, recommended: true, freeShippingEligible: true, countries: ["AT", "BG", "CY", "CZ", "EE", "FI", "GR", "HR", "LT", "LV", "LU", "MT", "HU", "SK", "SI", "SE", "DK", "RO"], estimate: "", sortOrder: 10 },
  { id: "eu-dhl-alternative", providerId: "dhl", label: "DHL", serviceType: "Standard delivery", currency: "EUR", price: 10, recommended: false, freeShippingEligible: false, countries: ["FR", "IT", "PL", "BE", "ES", "PT", "AT", "BG", "CY", "CZ", "EE", "FI", "GR", "HR", "LT", "LV", "LU", "MT", "HU", "SK", "SI", "SE", "DK", "RO"], estimate: "", sortOrder: 20 },
  { id: "eu-fedex-priority", providerId: "fedex-priority", label: "FedEx Priority", serviceType: "Express delivery", currency: "EUR", price: 25, recommended: false, freeShippingEligible: false, countries: ["DE", "NL", "IE", "FR", "IT", "PL", "BE", "ES", "PT", "AT", "BG", "CY", "CZ", "EE", "FI", "GR", "HR", "LT", "LV", "LU", "MT", "HU", "SK", "SI", "SE", "DK", "RO"], estimate: "", sortOrder: 90 },
  { id: "us-usps-standard", providerId: "usps", label: "USPS", serviceType: "Standard delivery", currency: "USD", price: 10, recommended: true, freeShippingEligible: true, countries: ["US"], estimate: "", sortOrder: 10 },
  { id: "us-fedex-priority", providerId: "fedex-priority", label: "FedEx Priority", serviceType: "Express delivery", currency: "USD", price: 35, recommended: false, freeShippingEligible: false, countries: ["US"], estimate: "", sortOrder: 90 },
] as const;

export type ShippingPlanId = (typeof shippingPlans)[number]["id"];
export type DeliveryOptionId = ShippingMethodId | ShippingPlanId;
export type DeliveryOption = {
  id: DeliveryOptionId;
  providerId: CourierProviderId;
  label: string;
  serviceType: string;
  currency: CurrencyCode;
  price: number;
  recommended: boolean;
  freeShippingEligible: boolean;
  estimate: string;
  legacy: boolean;
  sortOrder: number;
};

const deliveryPlanIdsByCountry: Readonly<Record<string, readonly ShippingPlanId[]>> = {
  GB: ["gb-royal-mail-tracked", "gb-evri-standard", "gb-fedex-priority"],
  DE: ["eu-dhl-standard", "eu-fedex-priority"],
  NL: ["eu-dhl-standard", "eu-fedex-priority"],
  IE: ["eu-dhl-standard", "eu-fedex-priority"],
  FR: ["eu-colis-prive-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  IT: ["eu-it-post-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  PL: ["eu-inpost-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  BE: ["eu-bpost-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  ES: ["eu-ctt-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  PT: ["eu-ctt-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  AT: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  BG: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  CY: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  CZ: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  EE: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  FI: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  GR: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  HR: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  LT: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  LV: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  MT: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  HU: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  SK: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  LU: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  SI: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  SE: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  DK: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  RO: ["eu-postplus-standard", "eu-dhl-alternative", "eu-fedex-priority"],
  US: ["us-usps-standard", "us-fedex-priority"],
};

const legacyProviderByMethod: Record<ShippingMethodId, CourierProviderId> = {
  "royal-mail-tracked": "royal-mail",
  "dhl-express": "dhl",
  "fedex-priority": "fedex-priority",
};

export function isShippingPlanId(value: string): value is ShippingPlanId {
  return shippingPlans.some((plan) => plan.id === value);
}

export function getDeliveryOptionsForCountry(countryCode: string, fallbackCurrency: CurrencyCode = "GBP"): DeliveryOption[] {
  const country = countryCode.trim().toUpperCase();
  const planIds = deliveryPlanIdsByCountry[country];
  if (planIds) {
    return planIds
      .map((id) => shippingPlans.find((plan) => plan.id === id))
      .filter((plan): plan is (typeof shippingPlans)[number] => Boolean(plan))
      .map((plan) => ({ ...plan, legacy: false }));
  }

  const currency = getCheckoutCurrency(country, fallbackCurrency);
  return shippingMethods.map((method, index) => ({
    id: method.id,
    providerId: legacyProviderByMethod[method.id],
    label: method.label,
    serviceType: method.id === "fedex-priority" ? "Express delivery" : "Standard delivery",
    currency,
    price: getShippingPrice(method.id, 0, currency, country),
    recommended: method.id === DEFAULT_SHIPPING_METHOD_ID,
    freeShippingEligible: method.id !== "fedex-priority",
    estimate: method.estimate,
    legacy: true,
    sortOrder: (index + 1) * 10,
  }));
}

export function getDeliveryOption(
  id: string,
  countryCode: string,
  fallbackCurrency: CurrencyCode = "GBP",
): DeliveryOption | null {
  return getDeliveryOptionsForCountry(countryCode, fallbackCurrency).find((option) => option.id === id) || null;
}

export function isDeliveryOptionAvailable(id: string, countryCode: string): id is DeliveryOptionId {
  return Boolean(getDeliveryOption(id, countryCode));
}

export function getDefaultDeliveryOptionId(countryCode: string): DeliveryOptionId {
  const options = getDeliveryOptionsForCountry(countryCode);
  return options.find((option) => option.recommended)?.id || options[0]?.id || DEFAULT_SHIPPING_METHOD_ID;
}

export function getDeliveryOptionPrice(
  id: string,
  subtotalInEligibilityCurrency: number,
  eligibilityCurrency: CurrencyCode,
  countryCode: string,
): number | null {
  const option = getDeliveryOption(id, countryCode, eligibilityCurrency);
  if (!option) return null;
  if (option.freeShippingEligible && hasFreeShipping(subtotalInEligibilityCurrency, eligibilityCurrency)) return 0;
  if (option.legacy) {
    return getShippingPrice(option.id as ShippingMethodId, subtotalInEligibilityCurrency, eligibilityCurrency, countryCode);
  }
  return option.price;
}

/** Keep a collapsed list at three options while ensuring a later selection remains visible. */
export function getVisibleDeliveryOptions(
  options: DeliveryOption[],
  selectedId: string,
  expanded: boolean,
  maximumVisible = 3,
): DeliveryOption[] {
  if (expanded || options.length <= maximumVisible) return options;
  const visible = options.slice(0, maximumVisible);
  if (visible.some((option) => option.id === selectedId)) return visible;
  const selected = options.find((option) => option.id === selectedId);
  if (!selected) return visible;
  return [...options.slice(0, Math.max(0, maximumVisible - 1)), selected]
    .sort((left, right) => options.indexOf(left) - options.indexOf(right));
}
