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
const standardFeeByCurrency = { GBP: 5, EUR: 5, USD: 6.43 };
const priorityFeeByCurrency = { GBP: 15, EUR: 16.88, USD: 19.29 };

for (const currency of ["GBP", "EUR", "USD"]) {
  const countryCode = routeByCurrency[currency];
  test(`${currency} delivery threshold applies at 180 without rounding up for ${countryCode}`, () => {
    assert.equal(shipping.getShippingPrice("royal-mail-tracked", 179.99, currency, countryCode), standardFeeByCurrency[currency]);
    assert.equal(shipping.getShippingPrice("dhl-express", 179.99, currency, countryCode), standardFeeByCurrency[currency]);
    assert.equal(shipping.getShippingPrice("royal-mail-tracked", 180, currency, countryCode), 0);
    assert.equal(shipping.getShippingPrice("dhl-express", 180.01, currency, countryCode), 0);
    assert.equal(shipping.getShippingPrice("fedex-priority", 180, currency, countryCode), priorityFeeByCurrency[currency]);
    assert.equal(shipping.getShippingPrice("royal-mail-tracked", 179.999, currency, countryCode), standardFeeByCurrency[currency]);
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
  }
  assert.equal(shipping.getLastMileCarrier("CH"), null);
  assert.equal(shipping.getCheckoutCurrency("GB", "USD"), "GBP");
  assert.equal(shipping.getCheckoutCurrency("FR", "GBP"), "EUR");
  assert.equal(shipping.getCheckoutCurrency("SE", "USD"), "EUR");
  assert.equal(shipping.getCheckoutCurrency("US", "GBP"), "USD");
  assert.equal(shipping.getCheckoutCurrency("CH", "EUR"), "EUR");
  for (const countryCode of ["CH", "NO", "MC"]) {
    assert.equal(shipping.getCheckoutCurrency(countryCode, "GBP"), "EUR", `${countryCode} uses EUR regardless of browsing currency`);
    assert.equal(shipping.getLastMileCarrier(countryCode), null, `${countryCode} is not added to the 29-country carrier matrix`);
  }
});

test("shipping V2 offers the exact country-specific plans, rates and recommendations", () => {
  const countries = Object.keys(shipping.lastMileCarrierByCountry);
  assert.equal(countries.length, 29);
  for (const countryCode of countries) {
    const options = shipping.getDeliveryOptionsForCountry(countryCode);
    assert.ok(options.length >= 2 && options.length <= 3, `${countryCode} has 2-3 options`);
    assert.equal(options.filter((option) => option.recommended).length, 1, `${countryCode} has one recommendation`);
    assert.equal(JSON.stringify(options.map((option) => option.sortOrder)), JSON.stringify([...options].map((option) => option.sortOrder).sort((a, b) => a - b)));
    assert.ok(options.filter((option) => option.providerId === "dhl").length <= 1, `${countryCode} has at most one DHL option`);
    assert.equal(options.find((option) => option.recommended)?.providerId,
      shipping.lastMileCarrierByCountry[countryCode], `${countryCode} recommends its mapped standard service`);
    assert.ok(options.every((option) => option.estimate === ""), "unverified V2 transit times are not promised");
  }

  assert.equal(JSON.stringify(shipping.getDeliveryOptionsForCountry("GB").map(({ id, price, currency, recommended, freeShippingEligible }) => [id, price, currency, recommended, freeShippingEligible])), JSON.stringify([
    ["gb-royal-mail-tracked", 5, "GBP", true, true],
    ["gb-evri-standard", 5, "GBP", false, true],
    ["gb-fedex-priority", 25, "GBP", false, false],
  ]));
  for (const countryCode of ["DE", "NL", "IE"]) {
    assert.equal(JSON.stringify(shipping.getDeliveryOptionsForCountry(countryCode).map(({ id, price, currency, recommended }) => [id, price, currency, recommended])), JSON.stringify([
      ["eu-dhl-standard", 7, "EUR", true], ["eu-fedex-priority", 25, "EUR", false],
    ]));
  }
  for (const countryCode of ["FR", "IT", "PL", "BE", "ES", "PT", "AT", "BG", "CY", "CZ", "EE", "FI", "GR", "HR", "LT", "LV", "LU", "MT", "HU", "SK", "SI", "SE", "DK", "RO"]) {
    const options = shipping.getDeliveryOptionsForCountry(countryCode);
    assert.equal(JSON.stringify(options.map(({ providerId, price, recommended, freeShippingEligible }) => [providerId, price, recommended, freeShippingEligible])), JSON.stringify([
      [shipping.lastMileCarrierByCountry[countryCode], 7, true, true], ["dhl", 10, false, false], ["fedex-priority", 25, false, false],
    ]), `${countryCode} standard, DHL alternative, and FedEx rates`);
  }
  assert.equal(JSON.stringify(shipping.getDeliveryOptionsForCountry("US").map(({ providerId, price, currency, recommended, freeShippingEligible }) => [providerId, price, currency, recommended, freeShippingEligible])), JSON.stringify([
    ["usps", 10, "USD", true, true], ["fedex-priority", 35, "USD", false, false],
  ]));
});

test("shipping V2 free-delivery applies only to eligible standard plans at exact currency boundaries", () => {
  const cases = [
    ["GB", "GBP", ["gb-royal-mail-tracked", "gb-evri-standard"], ["gb-fedex-priority"], 5],
    ["DE", "EUR", ["eu-dhl-standard"], ["eu-fedex-priority"], 7],
    ["FR", "EUR", ["eu-colis-prive-standard"], ["eu-dhl-alternative", "eu-fedex-priority"], 7],
    ["US", "USD", ["us-usps-standard"], ["us-fedex-priority"], 10],
  ];
  for (const [country, currency, freeIds, paidIds, fee] of cases) {
    for (const id of freeIds) {
      assert.equal(shipping.getDeliveryOptionPrice(id, 179.99, currency, country), fee);
      assert.equal(shipping.getDeliveryOptionPrice(id, 180, currency, country), 0);
      assert.equal(shipping.getDeliveryOptionPrice(id, 180.01, currency, country), 0);
    }
    for (const id of paidIds) {
      const options = shipping.getDeliveryOptionsForCountry(country);
      const option = options.find((item) => item.id === id);
      assert.equal(shipping.getDeliveryOptionPrice(id, 180, currency, country), option.price);
    }
  }
});

test("countries outside the new matrix retain existing V1 service choices and price behavior", () => {
  for (const countryCode of ["CH", "NO", "MC"]) {
    const options = shipping.getDeliveryOptionsForCountry(countryCode, "EUR");
    assert.deepEqual(options.map((option) => option.id), shipping.shippingMethods.map((method) => method.id));
    assert.equal(options.find((option) => option.id === "dhl-express").price, shipping.getShippingPrice("dhl-express", 0, "EUR", countryCode));
    assert.equal(options.find((option) => option.id === "fedex-priority").price, shipping.getShippingPrice("fedex-priority", 0, "EUR", countryCode));
  }
});

test("CH, NO, and MC retain legacy shipping amounts while using EUR and the existing EUR free-shipping threshold", () => {
  for (const countryCode of ["CH", "NO", "MC"]) {
    const options = shipping.getDeliveryOptionsForCountry(countryCode, "GBP");
    assert.equal(JSON.stringify(options.map((option) => option.id)), JSON.stringify(["royal-mail-tracked", "dhl-express", "fedex-priority"]));
    assert.ok(options.every((option) => option.currency === "EUR"));
    assert.equal(shipping.getShippingPrice("royal-mail-tracked", 0, "EUR", countryCode), 5.63);
    assert.equal(shipping.getShippingPrice("dhl-express", 0, "EUR", countryCode), 5.63);
    assert.equal(shipping.getShippingPrice("fedex-priority", 0, "EUR", countryCode), 16.88);
    assert.equal(shipping.getShippingPrice("royal-mail-tracked", 180, "EUR", countryCode), 0);
    assert.equal(shipping.getShippingPrice("dhl-express", 180, "EUR", countryCode), 0);
    assert.equal(shipping.getShippingPrice("fedex-priority", 180, "EUR", countryCode), 16.88);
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

test("Checkout offers all mapped destinations while retaining its previous country choices", async () => {
  const offeredCodes = countryData.checkoutCountries.map(({ code }) => code);
  for (const code of Object.keys(shipping.lastMileCarrierByCountry)) assert.ok(offeredCodes.includes(code), `${code} is selectable in Checkout`);
  for (const legacyCode of ["CH", "NO", "MC"]) assert.ok(offeredCodes.includes(legacyCode), `${legacyCode} remains selectable`);
  assert.equal(offeredCodes.length, 32, "the existing 32 destinations remain selectable");
  assert.equal(new Set(offeredCodes).size, offeredCodes.length, "country options have no duplicate codes");
  assert.equal(countryData.getCheckoutCountryName("CZ"), "Czechia");
});

test("delivery service descriptions are Standard except for FedEx Express", () => {
  for (const countryCode of [...Object.keys(shipping.lastMileCarrierByCountry), "CH", "NO", "MC"]) {
    for (const option of shipping.getDeliveryOptionsForCountry(countryCode, "EUR")) {
      assert.equal(option.serviceType, option.providerId === "fedex-priority" ? "Express delivery" : "Standard delivery", `${countryCode}/${option.id}`);
    }
  }
});

test("European flat shipping is a fixed EUR 5 rather than a converted GBP 5", () => {
  assert.equal(shipping.getShippingPrice("royal-mail-tracked", 20, "EUR", "SE"), 5);
  assert.equal(shipping.getShippingPrice("dhl-express", 20, "EUR", "DE"), 5);
});
