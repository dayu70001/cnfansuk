import {
  BUSINESS_POLICY,
  formatPolicyMoney,
  getPublicDeliveryOptionsForCountry,
} from "./businessPolicy";
import { getFreeShippingThreshold, isSupportedDeliveryCountry, type DeliveryOption } from "./shipping";
import { getCountryFlagEmoji, getShoppingCountry } from "./shoppingCountries";

export type PdpDeliveryRow = Readonly<{
  key: string;
  title: string;
  subtitle: string | null;
  priceText: string;
  estimate: string;
  freeThresholdNote: string | null;
}>;

export type PdpDeliveryView =
  | Readonly<{
      status: "unconfirmed";
      preparationEstimate: string;
    }>
  | Readonly<{
      status: "unsupported";
      countryCode: string;
      countryName: string;
      flag: string;
    }>
  | Readonly<{
      status: "supported";
      countryCode: string;
      countryName: string;
      flag: string;
      preparationEstimate: string;
      rows: readonly PdpDeliveryRow[];
    }>;

function groupDeliveryOptions(options: readonly DeliveryOption[]): PdpDeliveryRow[] {
  const rows: PdpDeliveryRow[] = [];
  let index = 0;

  while (index < options.length) {
    const current = options[index];
    const matching: DeliveryOption[] = [current];

    // Merge consecutive standard options that share identical pricing, currency,
    // transit estimate and free-shipping eligibility (e.g. UK Royal Mail Tracked / Evri).
    // If future config ever diverges, they automatically render separately.
    while (
      index + 1 < options.length &&
      current.serviceType === "Standard delivery" &&
      options[index + 1].serviceType === current.serviceType &&
      options[index + 1].price === current.price &&
      options[index + 1].currency === current.currency &&
      options[index + 1].estimate === current.estimate &&
      options[index + 1].freeShippingEligible === current.freeShippingEligible
    ) {
      index += 1;
      matching.push(options[index]);
    }

    const freeThresholdNote = current.freeShippingEligible
      ? `Free on orders of ${formatPolicyMoney(getFreeShippingThreshold(current.currency), current.currency)}+`
      : null;

    if (matching.length > 1) {
      rows.push({
        key: matching.map((item) => item.id).join("+"),
        title: current.serviceType,
        subtitle: matching.map((item) => item.label).join(" / "),
        priceText: formatPolicyMoney(current.price, current.currency),
        estimate: current.estimate,
        freeThresholdNote,
      });
    } else {
      rows.push({
        key: current.id,
        title: current.label,
        subtitle: null,
        priceText: formatPolicyMoney(current.price, current.currency),
        estimate: current.estimate,
        freeThresholdNote,
      });
    }

    index += 1;
  }

  return rows;
}

/**
 * Resolves the historical PDP Delivery panel view strictly from an explicitly
 * confirmed shopping country (never inferred from currency or IP) using the
 * single source of truth in lib/shipping.ts and lib/businessPolicy.ts.
 */
export function buildPdpDeliveryView(
  confirmedCountry: boolean,
  countryCode: string | null | undefined,
): PdpDeliveryView {
  const normalizedCode = typeof countryCode === "string" ? countryCode.trim().toUpperCase() : "";
  if (!confirmedCountry || !normalizedCode) {
    return {
      status: "unconfirmed",
      preparationEstimate: BUSINESS_POLICY.preparationEstimate,
    };
  }

  const country = getShoppingCountry(normalizedCode);
  const countryName = country?.name || normalizedCode;
  const flag = getCountryFlagEmoji(normalizedCode);

  if (!isSupportedDeliveryCountry(normalizedCode)) {
    return {
      status: "unsupported",
      countryCode: normalizedCode,
      countryName,
      flag,
    };
  }

  const options = getPublicDeliveryOptionsForCountry(normalizedCode);
  return {
    status: "supported",
    countryCode: normalizedCode,
    countryName,
    flag,
    preparationEstimate: BUSINESS_POLICY.preparationEstimate,
    rows: groupDeliveryOptions(options),
  };
}
