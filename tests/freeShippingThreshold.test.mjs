import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = fs.readFileSync(path.join(root, "lib/shipping.ts"), "utf8");
const loadedModule = { exports: {} };
vm.runInNewContext(ts.transpile(source, { module: ts.ModuleKind.CommonJS }), {
  module: loadedModule,
  exports: loadedModule.exports,
});
const shipping = loadedModule.exports;
const countrySource = fs.readFileSync(path.join(root, "lib/checkoutCountries.ts"), "utf8");
const loadedCountryModule = { exports: {} };
vm.runInNewContext(ts.transpile(countrySource, { module: ts.ModuleKind.CommonJS }), {
  module: loadedCountryModule,
  exports: loadedCountryModule.exports,
});
const countryData = loadedCountryModule.exports;

const routeByCurrency = { GBP: "GB", EUR: "FR", USD: "US" };
const thresholdByCurrency = { GBP: 180, EUR: 200, USD: 250 };
const standardFeeByCurrency = { GBP: 5, EUR: 5, USD: 6.43 };
const priorityFeeByCurrency = { GBP: 15, EUR: 16.88, USD: 19.29 };

for (const currency of ["GBP", "EUR", "USD"]) {
  const countryCode = routeByCurrency[currency];
  const threshold = thresholdByCurrency[currency];
  test(`${currency} delivery threshold applies at ${threshold} without rounding up for ${countryCode}`, () => {
    assert.equal(shipping.getFreeShippingThreshold(currency), threshold);
    assert.equal(shipping.getShippingPrice("royal-mail-tracked", threshold - 0.01, currency, countryCode), standardFeeByCurrency[currency]);
    assert.equal(shipping.getShippingPrice("dhl-express", threshold - 0.01, currency, countryCode), standardFeeByCurrency[currency]);
    assert.equal(shipping.getShippingPrice("royal-mail-tracked", threshold, currency, countryCode), 0);
    assert.equal(shipping.getShippingPrice("dhl-express", threshold + 0.01, currency, countryCode), 0);
    assert.equal(shipping.getShippingPrice("fedex-priority", threshold, currency, countryCode), priorityFeeByCurrency[currency]);
    assert.equal(shipping.getShippingPrice("royal-mail-tracked", threshold - 0.001, currency, countryCode), standardFeeByCurrency[currency]);
  });
}

test("eleven courier providers and all 29 destination mappings resolve without inventing other carriers", () => {
  const expected = {
    GB: "Royal Mail", NL: "DHL", DE: "DHL", IE: "DHL", IT: "IT Post", FR: "Colis Privé",
    ES: "CTT", PT: "CTT", PL: "InPost", BE: "bpost", US: "USPS", EE: "PostPlus",
    LT: "PostPlus", LV: "PostPlus", CY: "PostPlus", HU: "PostPlus", RO: "PostPlus",
    GR: "PostPlus", MT: "PostPlus", SI: "PostPlus", SE: "PostPlus", SK: "PostPlus",
    BG: "PostPlus", HR: "PostPlus", FI: "PostPlus", LU: "PostPlus", AT: "PostPlus",
    DK: "PostPlus", CZ: "PostPlus",
  };
  assert.equal(shipping.courierProviders.length, 11);
  assert.equal(shipping.courierProviders.find(({ id }) => id === "dhl")?.label, "DHL");
  assert.equal(shipping.shippingMethods.length, 3, "legacy customer-facing service levels stay separate from last-mile providers");
  assert.equal(shipping.getShippingMethod("dhl-express").label, "DHL Express");
  assert.doesNotMatch(JSON.stringify(shipping.courierProviders), /DHL \(NL\)/);
  assert.equal(Object.keys(shipping.lastMileCarrierByCountry).length, 29);
  for (const [countryCode, label] of Object.entries(expected)) {
    assert.equal(shipping.getLastMileCarrier(countryCode).label, label);
    assert.equal(shipping.isSupportedDeliveryCountry(countryCode), true);
  }
  assert.equal(shipping.getCheckoutCurrency("GB", "USD"), "GBP");
  assert.equal(shipping.getCheckoutCurrency("FR", "GBP"), "EUR");
  assert.equal(shipping.getCheckoutCurrency("SE", "USD"), "EUR");
  assert.equal(shipping.getCheckoutCurrency("US", "GBP"), "USD");
  for (const countryCode of ["CH", "NO", "MC"]) {
    assert.equal(shipping.isSupportedDeliveryCountry(countryCode), false, `${countryCode} is not a supported delivery country`);
    assert.equal(shipping.getLastMileCarrier(countryCode), null, `${countryCode} is not in the 29-country carrier matrix`);
  }
});

test("shipping V3.2 offers all 14 plans across 29 countries and 83 exact country-specific options", () => {
  assert.equal(shipping.shippingPlans.length, 14);
  const countries = Object.keys(shipping.lastMileCarrierByCountry);
  assert.equal(countries.length, 29);
  let totalOptions = 0;
  for (const countryCode of countries) {
    const options = shipping.getDeliveryOptionsForCountry(countryCode);
    totalOptions += options.length;
    assert.ok(options.length >= 2 && options.length <= 3, `${countryCode} has 2-3 options`);
    assert.equal(options.filter((option) => option.recommended).length, 1, `${countryCode} has one recommendation`);
    assert.equal(JSON.stringify(options.map((option) => option.sortOrder)), JSON.stringify([...options].map((option) => option.sortOrder).sort((a, b) => a - b)));
    assert.ok(options.filter((option) => option.providerId === "dhl").length <= 1, `${countryCode} has at most one DHL option`);
    assert.equal(options.find((option) => option.recommended)?.providerId,
      shipping.lastMileCarrierByCountry[countryCode], `${countryCode} recommends its mapped standard service`);
    assert.ok(options.every((option) => option.estimate === ""), "unverified V2 transit times are not promised");
  }
  assert.equal(totalOptions, 83, "exact 29-country matrix expands to 83 delivery options");

  assert.equal(JSON.stringify(shipping.getDeliveryOptionsForCountry("GB").map(({ id, price, currency, recommended, freeShippingEligible }) => [id, price, currency, recommended, freeShippingEligible])), JSON.stringify([
    ["gb-royal-mail-tracked", 10, "GBP", true, true],
    ["gb-evri-standard", 10, "GBP", false, true],
    ["gb-fedex-priority", 35, "GBP", false, false],
  ]));
  for (const countryCode of ["DE", "NL", "IE"]) {
    assert.equal(JSON.stringify(shipping.getDeliveryOptionsForCountry(countryCode).map(({ id, price, currency, recommended, freeShippingEligible }) => [id, price, currency, recommended, freeShippingEligible])), JSON.stringify([
      ["eu-dhl-standard", 10, "EUR", true, true], ["eu-fedex-priority", 40, "EUR", false, false],
    ]));
  }
  for (const countryCode of ["FR", "IT", "PL", "BE", "ES", "PT", "AT", "BG", "CY", "CZ", "EE", "FI", "GR", "HR", "LT", "LV", "LU", "MT", "HU", "SK", "SI", "SE", "DK", "RO"]) {
    const options = shipping.getDeliveryOptionsForCountry(countryCode);
    assert.equal(JSON.stringify(options.map(({ providerId, price, recommended, freeShippingEligible }) => [providerId, price, recommended, freeShippingEligible])), JSON.stringify([
      [shipping.lastMileCarrierByCountry[countryCode], 10, true, true], ["dhl", 15, false, false], ["fedex-priority", 40, false, false],
    ]), `${countryCode} standard, DHL alternative, and FedEx rates`);
  }
  assert.equal(JSON.stringify(shipping.getDeliveryOptionsForCountry("US").map(({ providerId, price, currency, recommended, freeShippingEligible }) => [providerId, price, currency, recommended, freeShippingEligible])), JSON.stringify([
    ["usps", 12, "USD", true, true], ["fedex-priority", 45, "USD", false, false],
  ]));
});

test("shipping V3.2 full 29-country 83-option matrix enforces exact currency thresholds across all 332 subtotal scenarios", () => {
  let assertions = 0;
  for (const countryCode of Object.keys(shipping.lastMileCarrierByCountry)) {
    const options = shipping.getDeliveryOptionsForCountry(countryCode);
    for (const option of options) {
      const threshold = shipping.getFreeShippingThreshold(option.currency);
      const scenarios = [
        [threshold - 0.01, option.price],
        [threshold, option.freeShippingEligible ? 0 : option.price],
        [threshold + 0.01, option.freeShippingEligible ? 0 : option.price],
        [threshold + 150, option.freeShippingEligible ? 0 : option.price],
      ];
      for (const [subtotal, expectedFee] of scenarios) {
        assert.equal(
          shipping.getDeliveryOptionPrice(option.id, subtotal, option.currency, countryCode),
          expectedFee,
          `${countryCode}/${option.id} at ${option.currency} ${subtotal}`,
        );
        assertions += 1;
      }
      // Cross-currency spoofing must be rejected
      const wrongCurrency = option.currency === "GBP" ? "EUR" : "GBP";
      assert.equal(shipping.getDeliveryOptionPrice(option.id, 999, wrongCurrency, countryCode), null);
    }
  }
  assert.equal(assertions, 332, "83 options x 4 subtotal boundaries = 332 assertions");
});

test("CH, NO, MC and other unsupported countries return no delivery options and never fall back to V1 shipping", () => {
  for (const countryCode of ["CH", "NO", "MC", "CA", "AU", ""]) {
    assert.equal(shipping.isSupportedDeliveryCountry(countryCode), false, countryCode || "(blank)");
    assert.equal(shipping.getDeliveryOptionsForCountry(countryCode, "EUR").length, 0);
    assert.equal(shipping.getDeliveryOptionsForCountry(countryCode, "GBP").length, 0);
    assert.equal(shipping.getDefaultDeliveryOptionId(countryCode), null);
    assert.equal(shipping.getDeliveryOption("royal-mail-tracked", countryCode, "EUR"), null);
    assert.equal(shipping.isDeliveryOptionAvailable("royal-mail-tracked", countryCode), false);
    assert.equal(shipping.isDeliveryOptionAvailable("eu-dhl-standard", countryCode), false);
    assert.equal(shipping.getDeliveryOptionPrice("royal-mail-tracked", 500, "EUR", countryCode), null);
  }
});

test("collapsed delivery plans show three options and keep a later selected option visible", () => {
  const options = Array.from({ length: 5 }, (_, index) => ({
    id: `test-option-${index + 1}`,
    sortOrder: (index + 1) * 10,
  }));
  assert.equal(JSON.stringify(shipping.getVisibleDeliveryOptions(options, "test-option-5", false).map(({ id }) => id)),
    JSON.stringify(["test-option-1", "test-option-2", "test-option-5"]));
  assert.equal(JSON.stringify(shipping.getVisibleDeliveryOptions(options, "test-option-5", true).map(({ id }) => id)),
    JSON.stringify(options.map(({ id }) => id)));
});

test("Checkout offers exactly the 29 supported delivery destinations and excludes CH, NO, MC", async () => {
  const offeredCodes = countryData.checkoutCountries.map(({ code }) => code);
  for (const code of Object.keys(shipping.lastMileCarrierByCountry)) assert.ok(offeredCodes.includes(code), `${code} is selectable in Checkout`);
  for (const removedCode of ["CH", "NO", "MC"]) assert.ok(!offeredCodes.includes(removedCode), `${removedCode} is removed from Checkout`);
  assert.equal(offeredCodes.length, 29, "exactly 29 confirmed destinations remain selectable");
  assert.equal(new Set(offeredCodes).size, offeredCodes.length, "country options have no duplicate codes");
  assert.equal(countryData.getCheckoutCountryName("CZ"), "Czechia");
});

test("delivery service descriptions are Standard except for FedEx Express", () => {
  for (const countryCode of Object.keys(shipping.lastMileCarrierByCountry)) {
    for (const option of shipping.getDeliveryOptionsForCountry(countryCode, "EUR")) {
      assert.equal(option.serviceType, option.providerId === "fedex-priority" ? "Express delivery" : "Standard delivery", `${countryCode}/${option.id}`);
    }
  }
});

test("European flat shipping is a fixed EUR 5 rather than a converted GBP 5", () => {
  assert.equal(shipping.getShippingPrice("royal-mail-tracked", 20, "EUR", "SE"), 5);
  assert.equal(shipping.getShippingPrice("dhl-express", 20, "EUR", "DE"), 5);
});
