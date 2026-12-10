export const TRUSTPILOT_REVIEW_URL = "https://www.trustpilot.com/review/cnfans.co.uk";

export type TrustpilotWidgetConfig = {
  scriptSrc: string | null;
  templateId: string | null;
  businessUnitId: string | null;
  locale: string;
  styleHeight: string;
  styleWidth: string;
};

/**
 * Official Trustpilot Free Review Collector configuration exported from the
 * CNFANS UK Trustpilot Business account.
 */
export const TRUSTPILOT_WIDGET_CONFIG: TrustpilotWidgetConfig = {
  scriptSrc: "https://widget.trustpilot.com/bootstrap/v5/tp.widget.bootstrap.min.js",
  templateId: "56278e9abfbbba0bdcd568bc",
  businessUnitId: "6b08486b29a4f8a2ab466af2",
  locale: "en-GB",
  styleHeight: "40px",
  styleWidth: "220px",
};

export function isTrustpilotWidgetConfigured(
  config: TrustpilotWidgetConfig = TRUSTPILOT_WIDGET_CONFIG,
): boolean {
  return Boolean(
    config.scriptSrc?.trim() &&
    config.templateId?.trim() &&
    config.businessUnitId?.trim(),
  );
}

const TRUSTPILOT_EXCLUDED_PREFIXES = [
  "/checkout",
  "/order-success",
  "/payments",
  "/admin",
  "/homepage-admin",
];

/**
 * Checkout, payment, order-confirmation and admin routes must never render
 * Trustpilot widgets or load third-party review scripts.
 */
export function isTrustpilotExcludedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const cleanPath = pathname.split("?")[0].split("#")[0];
  return TRUSTPILOT_EXCLUDED_PREFIXES.some(
    (prefix) => cleanPath === prefix || cleanPath.startsWith(`${prefix}/`),
  );
}
