import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const shipping = loadProjectTypeScript(path.join(root, "lib/shipping.ts"));
const policy = loadProjectTypeScript(path.join(root, "lib/businessPolicy.ts"));

const EUROPE_18_POSTPLUS = [
  "AT", "BG", "CY", "CZ", "EE", "FI", "GR", "HR", "LT",
  "LV", "LU", "MT", "HU", "SK", "SI", "SE", "DK", "RO",
];

test("V3.2 public delivery display covers exactly the 29 confirmed countries with accurate carriers, rates, estimates and free-delivery rules", () => {
  const publicCodes = policy.PUBLIC_DELIVERY_COUNTRY_CODES;
  assert.equal(publicCodes.length, 29);

  // UK
  assert.equal(
    JSON.stringify(policy.getPublicDeliveryOptionsForCountry("GB").map((o) => [o.label, o.currency, o.price, o.recommended, o.freeShippingEligible, o.estimate])),
    JSON.stringify([
      ["Royal Mail Tracked", "GBP", 10, true, true, "7–12 working days"],
      ["Evri", "GBP", 10, false, true, "7–12 working days"],
      ["FedEx Priority", "GBP", 35, false, false, "5–7 working days"],
    ]),
  );

  // DE / NL / IE: €10 DHL recommended (free eligible at €200+), €40 FedEx, NO €15 optional DHL
  for (const code of ["DE", "NL", "IE"]) {
    assert.equal(
      JSON.stringify(policy.getPublicDeliveryOptionsForCountry(code).map((o) => [o.label, o.currency, o.price, o.recommended, o.freeShippingEligible, o.estimate])),
      JSON.stringify([
        ["DHL", "EUR", 10, true, true, "7–12 working days"],
        ["FedEx Priority", "EUR", 40, false, false, "5–7 working days"],
      ]),
      code,
    );
  }

  // FR, IT, ES, PT, PL, BE + 18 PostPlus EU countries
  const expectedLocalByCode = {
    FR: "Colis Privé",
    IT: "IT Post",
    ES: "CTT",
    PT: "CTT",
    PL: "InPost",
    BE: "bpost",
    ...Object.fromEntries(EUROPE_18_POSTPLUS.map((code) => [code, "PostPlus"])),
  };
  for (const [code, localLabel] of Object.entries(expectedLocalByCode)) {
    assert.equal(
      JSON.stringify(policy.getPublicDeliveryOptionsForCountry(code).map((o) => [o.label, o.currency, o.price, o.recommended, o.freeShippingEligible, o.estimate])),
      JSON.stringify([
        [localLabel, "EUR", 10, true, true, "7–12 working days"],
        ["DHL", "EUR", 15, false, false, "7–12 working days"],
        ["FedEx Priority", "EUR", 40, false, false, "5–7 working days"],
      ]),
      code,
    );
  }

  // US: $12 USPS (free eligible at $250+, 10–15 working days), $45 FedEx (NOT free, 5–7 working days)
  assert.equal(
    JSON.stringify(policy.getPublicDeliveryOptionsForCountry("US").map((o) => [o.label, o.currency, o.price, o.recommended, o.freeShippingEligible, o.estimate])),
    JSON.stringify([
      ["USPS", "USD", 12, true, true, "10–15 working days"],
      ["FedEx Priority", "USD", 45, false, false, "5–7 working days"],
    ]),
  );
});

test("V3.2 public delivery display and shipping helpers exclude CH, NO, MC", () => {
  const publicCodes = policy.PUBLIC_DELIVERY_COUNTRY_CODES;
  for (const excluded of ["CH", "NO", "MC", "CA", "AU"]) {
    assert.ok(!publicCodes.includes(excluded), `Public Delivery list excludes ${excluded}`);
    assert.equal(policy.getPublicDeliveryOptionsForCountry(excluded).length, 0, `${excluded} not displayed publicly`);
    assert.equal(shipping.isSupportedDeliveryCountry(excluded), false, `${excluded} is not a supported delivery country`);
    assert.equal(shipping.getDeliveryOptionsForCountry(excluded).length, 0, `${excluded} has no delivery options`);
    assert.equal(shipping.getDefaultDeliveryOptionId(excluded), null, `${excluded} has no default delivery option`);
  }

  for (const file of ["app/delivery/page.tsx", "components/DeliveryCountryExplorer.tsx", "lib/businessPolicy.ts"]) {
    const content = read(file);
    assert.doesNotMatch(content, /Switzerland|Norway|Monaco/i, `${file} must not publish unconfirmed CH/NO/MC delivery info`);
    assert.doesNotMatch(content, /5\.63|16\.88/, `${file} must not publish legacy compatibility fees`);
    assert.doesNotMatch(content, /32\s+(?:countries|destinations)/i, `${file} must not advertise 32 countries`);
  }
});

test("V3.2 free-shipping boundary checks enforce GBP £180 / EUR €200 / USD $250 plus €15 optional DHL and FedEx exclusions", () => {
  assert.equal(shipping.getDeliveryOptionPrice("gb-royal-mail-tracked", 179.99, "GBP", "GB"), 10);
  assert.equal(shipping.getDeliveryOptionPrice("gb-royal-mail-tracked", 180, "GBP", "GB"), 0);
  assert.equal(shipping.getDeliveryOptionPrice("gb-evri-standard", 179.99, "GBP", "GB"), 10);
  assert.equal(shipping.getDeliveryOptionPrice("gb-evri-standard", 180, "GBP", "GB"), 0);
  assert.equal(shipping.getDeliveryOptionPrice("gb-fedex-priority", 250, "GBP", "GB"), 35);

  assert.equal(shipping.getDeliveryOptionPrice("eu-colis-prive-standard", 180, "EUR", "FR"), 10);
  assert.equal(shipping.getDeliveryOptionPrice("eu-colis-prive-standard", 199.99, "EUR", "FR"), 10);
  assert.equal(shipping.getDeliveryOptionPrice("eu-colis-prive-standard", 200, "EUR", "FR"), 0);
  assert.equal(shipping.getDeliveryOptionPrice("eu-dhl-alternative", 200, "EUR", "FR"), 15);
  assert.equal(shipping.getDeliveryOptionPrice("eu-dhl-alternative", 500, "EUR", "FR"), 15);
  assert.equal(shipping.getDeliveryOptionPrice("eu-fedex-priority", 500, "EUR", "FR"), 40);

  assert.equal(shipping.getDeliveryOptionPrice("us-usps-standard", 180, "USD", "US"), 12);
  assert.equal(shipping.getDeliveryOptionPrice("us-usps-standard", 249.99, "USD", "US"), 12);
  assert.equal(shipping.getDeliveryOptionPrice("us-usps-standard", 250, "USD", "US"), 0);
  assert.equal(shipping.getDeliveryOptionPrice("us-fedex-priority", 300, "USD", "US"), 45);
});

test("V3.2 EU FedEx €40 subtotal matrix stays consistent with UK £35 and US $45", () => {
  for (const subtotal of [100, 179.99, 180, 199.99, 200, 249.99, 250, 500]) {
    assert.equal(shipping.getDeliveryOptionPrice("eu-fedex-priority", subtotal, "EUR", "FR"), 40, `FR subtotal ${subtotal}`);
    assert.equal(shipping.getDeliveryOptionPrice("eu-fedex-priority", subtotal, "EUR", "DE"), 40, `DE subtotal ${subtotal}`);
    assert.equal(shipping.getDeliveryOptionPrice("eu-fedex-priority", subtotal, "EUR", "BE"), 40, `BE subtotal ${subtotal}`);
    assert.equal(shipping.getDeliveryOptionPrice("eu-dhl-alternative", subtotal, "EUR", "FR"), 15, `FR optional DHL ${subtotal}`);
    assert.equal(shipping.getDeliveryOptionPrice("gb-fedex-priority", subtotal, "GBP", "GB"), 35, `GB FedEx ${subtotal}`);
    assert.equal(shipping.getDeliveryOptionPrice("us-fedex-priority", subtotal, "USD", "US"), 45, `US FedEx ${subtotal}`);
  }
});

test("V3.2 single source of truth: businessPolicy and public delivery pages read prices and thresholds from lib/shipping.ts without circular imports", () => {
  const shippingSource = read("lib/shipping.ts");
  assert.doesNotMatch(shippingSource, /businessPolicy/, "lib/shipping.ts must never import lib/businessPolicy.ts");

  const snap = policy.getShippingPolicySnapshot();
  assert.equal(snap.confirmedCountryCount, 29);
  assert.equal(snap.prices.ukRoyalMail, "£10");
  assert.equal(snap.prices.ukEvri, "£10");
  assert.equal(snap.prices.ukFedEx, "£35");
  assert.equal(snap.prices.euStandard, "€10");
  assert.equal(snap.prices.euAlternativeDhl, "€15");
  assert.equal(snap.prices.euFedEx, "€40");
  assert.equal(snap.prices.usUsps, "$12");
  assert.equal(snap.prices.usFedEx, "$45");
  assert.equal(snap.thresholds.GBP, "£180");
  assert.equal(snap.thresholds.EUR, "€200");
  assert.equal(snap.thresholds.USD, "$250");
  assert.equal(JSON.stringify(snap.freeShippingThresholds), JSON.stringify({ GBP: 180, EUR: 200, USD: 250 }));
  assert.equal(snap.transit.ukStandard, "7–12 working days");
  assert.equal(snap.transit.euStandard, "7–12 working days");
  assert.equal(snap.transit.usStandard, "10–15 working days");
  assert.equal(snap.transit.fedexPriority, "5–7 working days");
  assert.equal(
    policy.BUSINESS_POLICY.otherDestinationsNotice,
    "For other destinations, please contact us to confirm delivery availability.",
  );

  assert.match(policy.BUSINESS_POLICY.freeDeliverySummary, /£180\+.*€200\+.*€10.*\$250\+.*€15 DHL/i);
  assert.match(policy.BUSINESS_POLICY.expressPricingNote, /£35 UK \/ €40 EU \/ \$45 US/);
  assert.match(policy.BUSINESS_POLICY.deliveryRatesFaqAnswer, /£10.*£180\+.*£35.*€10.*€200\+.*€15.*€40.*\$12.*\$250\+.*\$45/);
  assert.match(policy.BUSINESS_POLICY.alternativeDeliverySummary, /£10.*£180\+.*€10.*€200\+.*€15.*\$12.*\$250\+.*£35 \/ €40 \/ \$45/);

  for (const file of [
    "lib/businessPolicy.ts",
    "app/delivery/page.tsx",
    "app/cnfans-alternative/page.tsx",
    "app/cnfans-delivery-uk/page.tsx",
    "components/DeliveryCountryExplorer.tsx",
  ]) {
    const content = read(file);
    assert.doesNotMatch(
      content,
      /(?:€7|€10|€15|€25|€30|€40|€180|€200|£5|£10|£25|£35|£180|\$10|\$12|\$35|\$45|\$180|\$250)\b/,
      `${file} must derive shipping amounts and thresholds from lib/shipping.ts instead of hardcoding`,
    );
  }
});

test("V3.1.2 public pages contain zero internal developer terminology", () => {
  for (const file of [
    "app/delivery/page.tsx",
    "app/cnfans-alternative/page.tsx",
    "app/cnfans-delivery-uk/page.tsx",
    "app/guides/page.tsx",
    "components/DeliveryCountryExplorer.tsx",
    "lib/businessPolicy.ts",
  ]) {
    const content = read(file);
    assert.doesNotMatch(content, /shipping\s+v[12]\b/i, `${file} must not expose Shipping V1/V2`);
    assert.doesNotMatch(content, /mapped\s+(?:destinations?|european|countries)/i, `${file} must not expose internal "mapped" wording`);
    assert.doesNotMatch(content, /compatibility\s+(?:tariff|rates?)/i, `${file} must not expose compatibility tariff wording`);
    assert.doesNotMatch(content, /legacy\s+(?:pricing|shipping)/i, `${file} must not expose legacy pricing wording`);
    assert.doesNotMatch(content, /live\s+checkout\s+rates/i, `${file} must not expose internal optgroup wording`);
  }
});

test("V3.1.2 sitewide SEO and support pages contain zero stale €5, €30, 5–9, or unified 9–15 phrasing and enforce unified policy", () => {
  assert.equal(policy.BUSINESS_POLICY.vatAndDutiesStatement, "VAT and customs duties are included in all available delivery services.");
  assert.equal(
    policy.BUSINESS_POLICY.preDispatchReviewStatement,
    "Depending on the order, we may provide actual product photos, videos or relevant measurements before dispatch.",
  );
  for (const file of [
    "app/delivery/page.tsx",
    "app/cnfans-delivery-uk/page.tsx",
    "app/cnfans-alternative/page.tsx",
    "app/how-to-order/page.tsx",
    "app/about/page.tsx",
    "app/customer-care/page.tsx",
    "app/cnfans-qc-photos/page.tsx",
    "app/cnfans-spreadsheet/page.tsx",
    "app/cnfans-finds/page.tsx",
    "app/cnfans-status/page.tsx",
    "app/uk-customs-and-import-charges/page.tsx",
    "lib/categorySeoContent.ts",
    "lib/catalogTaxonomy.ts",
  ]) {
    const content = read(file);
    assert.doesNotMatch(content, /€5\b/, `${file} must not contain old €5 Europe rate`);
    assert.doesNotMatch(content, /€30\b/, `${file} must not contain incorrect €30 Europe FedEx rate`);
    assert.doesNotMatch(content, /5[–-]9\s+(?:working|business)\s+days/i, `${file} must not contain old 5–9 FedEx estimate`);
    assert.doesNotMatch(content, /9[–-]15\s+working\s+days/i, `${file} must not use unified 9–15 total estimate`);
    assert.doesNotMatch(content, /we provide actual (?:product )?photos or video/i, `${file} must not over-promise mandatory photos/video`);
  }
});
