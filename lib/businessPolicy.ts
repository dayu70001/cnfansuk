import type { CurrencyCode } from "./currency";
import { formatMoney } from "./formatMoney";
import {
  FREE_SHIPPING_THRESHOLDS,
  getDeliveryOption,
  getDeliveryOptionsForCountry,
  getFreeShippingThreshold,
  isSupportedDeliveryCountry,
  lastMileCarrierByCountry,
  type DeliveryOption,
} from "./shipping";

export const PUBLIC_DELIVERY_COUNTRY_CODES = Object.keys(lastMileCarrierByCountry) as readonly string[];

export function formatPolicyMoney(amount: number, currency: CurrencyCode): string {
  return formatMoney(amount, currency).replace(/\.00$/, "");
}

/**
 * Operator-confirmed public transit estimates for SEO and support display.
 * Used as a display fallback when lib/shipping.ts leaves `estimate` empty so
 * public SEO pages never require modifying core Checkout or Worker code.
 */
export function getPublicTransitEstimate(option: Pick<DeliveryOption, "providerId" | "currency">): string {
  if (option.providerId === "fedex-priority") return "5–7 working days";
  if (option.currency === "USD") return "10–15 working days";
  return "7–12 working days";
}

function withPublicEstimate(option: DeliveryOption): DeliveryOption {
  return {
    ...option,
    estimate: option.estimate || getPublicTransitEstimate(option),
  };
}

export function getPublicDeliveryOptionsForCountry(countryCode: string): DeliveryOption[] {
  const code = countryCode.trim().toUpperCase();
  if (!isSupportedDeliveryCountry(code)) {
    return [];
  }
  return getDeliveryOptionsForCountry(code).map(withPublicEstimate);
}

function requirePublicOption(id: string, countryCode: string): DeliveryOption {
  const option = getDeliveryOption(id, countryCode);
  if (!option) {
    throw new Error(`Missing required shipping plan "${id}" for country "${countryCode}".`);
  }
  return withPublicEstimate(option);
}

export function getShippingPolicySnapshot() {
  const ukRoyalMail = requirePublicOption("gb-royal-mail-tracked", "GB");
  const ukEvri = requirePublicOption("gb-evri-standard", "GB");
  const ukFedEx = requirePublicOption("gb-fedex-priority", "GB");
  const euDhlStandard = requirePublicOption("eu-dhl-standard", "DE");
  const euAlternativeDhl = requirePublicOption("eu-dhl-alternative", "FR");
  const euFedEx = requirePublicOption("eu-fedex-priority", "FR");
  const usUsps = requirePublicOption("us-usps-standard", "US");
  const usFedEx = requirePublicOption("us-fedex-priority", "US");

  const thresholds = {
    GBP: formatPolicyMoney(getFreeShippingThreshold("GBP"), "GBP"),
    EUR: formatPolicyMoney(getFreeShippingThreshold("EUR"), "EUR"),
    USD: formatPolicyMoney(getFreeShippingThreshold("USD"), "USD"),
  } as const;

  const prices = {
    ukRoyalMail: formatPolicyMoney(ukRoyalMail.price, ukRoyalMail.currency),
    ukEvri: formatPolicyMoney(ukEvri.price, ukEvri.currency),
    ukFedEx: formatPolicyMoney(ukFedEx.price, ukFedEx.currency),
    euStandard: formatPolicyMoney(euDhlStandard.price, euDhlStandard.currency),
    euAlternativeDhl: formatPolicyMoney(euAlternativeDhl.price, euAlternativeDhl.currency),
    euFedEx: formatPolicyMoney(euFedEx.price, euFedEx.currency),
    usUsps: formatPolicyMoney(usUsps.price, usUsps.currency),
    usFedEx: formatPolicyMoney(usFedEx.price, usFedEx.currency),
  } as const;

  const transit = {
    ukStandard: ukRoyalMail.estimate,
    euStandard: euDhlStandard.estimate,
    usStandard: usUsps.estimate,
    fedexPriority: ukFedEx.estimate,
  } as const;

  const otherDestinationsNotice = "For other destinations, please contact us to confirm delivery availability.";

  return {
    freeShippingThresholds: FREE_SHIPPING_THRESHOLDS,
    confirmedCountryCount: PUBLIC_DELIVERY_COUNTRY_CODES.length,
    options: {
      ukRoyalMail,
      ukEvri,
      ukFedEx,
      euDhlStandard,
      euAlternativeDhl,
      euFedEx,
      usUsps,
      usFedEx,
    },
    ukOptions: getPublicDeliveryOptionsForCountry("GB"),
    thresholds,
    prices,
    transit,
    otherDestinationsNotice,
    freeDeliverySummary: `Free standard delivery applies at an eligible merchandise subtotal of ${thresholds.GBP}+ in the UK (${ukRoyalMail.label} or ${ukEvri.label}), ${thresholds.EUR}+ on the recommended ${prices.euStandard} standard service across supported European destinations, and ${thresholds.USD}+ on ${usUsps.label} in the United States. The optional ${prices.euAlternativeDhl} ${euAlternativeDhl.label} standard service in Europe and all ${ukFedEx.label} express services do not qualify for free delivery.`,
    expressPricingNote: `Express option after dispatch (${prices.ukFedEx} UK / ${prices.euFedEx} EU / ${prices.usFedEx} US; no free threshold).`,
    shortDeliveryHighlight: `From ${prices.ukRoyalMail} UK / ${prices.euStandard} EU / ${prices.usUsps} US; VAT & duties included on all routes.`,
    deliveryRatesFaqAnswer: `UK standard delivery is ${prices.ukRoyalMail} (${ukRoyalMail.label} recommended, or ${ukEvri.label}) with free standard delivery at ${thresholds.GBP}+ GBP merchandise subtotal, and ${ukFedEx.label} is ${prices.ukFedEx}. Across our 27 supported European destinations, recommended standard delivery is ${prices.euStandard} (free at ${thresholds.EUR}+ EUR), optional ${euAlternativeDhl.label} standard delivery (where offered) is ${prices.euAlternativeDhl} and does not qualify for free delivery, and ${euFedEx.label} is ${prices.euFedEx}. In the US, ${usUsps.label} standard delivery is ${prices.usUsps} (free at ${thresholds.USD}+ USD) and ${usFedEx.label} is ${prices.usFedEx}. ${ukFedEx.label} never qualifies for free delivery. ${otherDestinationsNotice}`,
    alternativeDeliverySummary: `UK standard delivery is ${prices.ukRoyalMail} (${ukRoyalMail.label} or ${ukEvri.label}; free at ${thresholds.GBP}+ GBP), supported European recommended standard delivery is ${prices.euStandard} (free at ${thresholds.EUR}+ EUR; optional ${prices.euAlternativeDhl} ${euAlternativeDhl.label} is paid only), and US ${usUsps.label} standard delivery is ${prices.usUsps} (free at ${thresholds.USD}+ USD). ${ukFedEx.label} (${prices.ukFedEx} / ${prices.euFedEx} / ${prices.usFedEx}) does not qualify for free delivery.`,
    deliveryHeroSummary: `CNFANS UK ships to ${PUBLIC_DELIVERY_COUNTRY_CODES.length} confirmed destinations across the UK, 27 European countries and the US with VAT and customs duties included. Standard delivery is ${prices.ukRoyalMail} in the UK (free at ${thresholds.GBP}+), ${prices.euStandard} on recommended European services (free at ${thresholds.EUR}+; optional ${prices.euAlternativeDhl} ${euAlternativeDhl.label} is paid only) and ${prices.usUsps} via ${usUsps.label} in the US (free at ${thresholds.USD}+); ${ukFedEx.label} (${prices.ukFedEx} / ${prices.euFedEx} / ${prices.usFedEx}) does not qualify for free delivery. Preparation normally takes 2–3 working days; estimated transit after dispatch is ${transit.ukStandard} for the UK and Europe, ${transit.usStandard} for US standard delivery, and ${transit.fedexPriority} for ${ukFedEx.label}.`,
    productDeliverySummary: `Normal preparation or production takes 2–3 working days, separate from transit after dispatch. Tracked delivery covers ${PUBLIC_DELIVERY_COUNTRY_CODES.length} UK, European and US destinations with VAT and customs duties included: standard shipping from ${prices.ukRoyalMail} UK (free at ${thresholds.GBP}+), ${prices.euStandard} EU (free at ${thresholds.EUR}+; optional ${prices.euAlternativeDhl} ${euAlternativeDhl.label} paid only) and ${prices.usUsps} US (free at ${thresholds.USD}+), or ${ukFedEx.label} (${prices.ukFedEx} / ${prices.euFedEx} / ${prices.usFedEx}, ${transit.fedexPriority} after dispatch).`,
    pdpHelpSummary: `Direct retail from 1 item · 2–3 working days preparation · UK (${prices.ukRoyalMail} / free ${thresholds.GBP}+), EU (${prices.euStandard} / free ${thresholds.EUR}+) & US (${prices.usUsps} / free ${thresholds.USD}+) delivery with VAT & duties included.`,
  };
}

const initialSnapshot = getShippingPolicySnapshot();

/**
 * Shared, operator-confirmed commercial policy copy used across SEO, support
 * and guide pages. All shipping prices, thresholds, carriers and free-delivery
 * eligibility are read directly from lib/shipping.ts so public pages stay
 * accurate without altering Checkout or Worker transaction logic.
 */
export const BUSINESS_POLICY = {
  preparationEstimate: "2–3 working days",
  ukStandardTransit: initialSnapshot.transit.ukStandard,
  euStandardTransit: initialSnapshot.transit.euStandard,
  usStandardTransit: initialSnapshot.transit.usStandard,
  fedexPriorityTransit: initialSnapshot.transit.fedexPriority,
  vatAndDutiesStatement: "VAT and customs duties are included in all available delivery services.",
  preDispatchReviewStatement:
    "Depending on the order, we may provide actual product photos, videos or relevant measurements before dispatch.",
  referenceImageBoundary:
    "Listing or supplier reference images are not presented as photos of a customer's finished item.",
  estimateQualification:
    "Preparation time and transit time are separate; transit begins after dispatch. Public holidays, peak periods, customs processing and local courier conditions can cause delays, and all timings are estimates rather than guaranteed arrival dates.",
  otherDestinationsNotice: initialSnapshot.otherDestinationsNotice,
  freeDeliverySummary: initialSnapshot.freeDeliverySummary,
  expressPricingNote: initialSnapshot.expressPricingNote,
  shortDeliveryHighlight: initialSnapshot.shortDeliveryHighlight,
  deliveryRatesFaqAnswer: initialSnapshot.deliveryRatesFaqAnswer,
  alternativeDeliverySummary: initialSnapshot.alternativeDeliverySummary,
  deliveryHeroSummary: initialSnapshot.deliveryHeroSummary,
  productDeliverySummary: initialSnapshot.productDeliverySummary,
  pdpHelpSummary: initialSnapshot.pdpHelpSummary,
} as const;
