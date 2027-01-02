import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const pdpDelivery = loadProjectTypeScript(path.join(root, "lib/pdpDelivery.ts"));
const shipping = loadProjectTypeScript(path.join(root, "lib/shipping.ts"));
const businessPolicy = loadProjectTypeScript(path.join(root, "lib/businessPolicy.ts"));

test("V5.2.6 pdpDelivery matches Checkout shipping rules across all 29 confirmed countries with zero hardcoded drift", () => {
  const countries = Object.keys(shipping.lastMileCarrierByCountry);
  assert.equal(countries.length, 29);

  // Unconfirmed country never guesses from currency or IP
  const unconfirmedGb = pdpDelivery.buildPdpDeliveryView(false, "GB");
  assert.equal(unconfirmedGb.status, "unconfirmed");
  assert.equal(unconfirmedGb.preparationEstimate, "2–3 working days");

  const unconfirmedEmpty = pdpDelivery.buildPdpDeliveryView(true, "");
  assert.equal(unconfirmedEmpty.status, "unconfirmed");
  assert.equal(unconfirmedEmpty.preparationEstimate, "2–3 working days");

  // Unsupported country (e.g. Canada) shows unsupported state without fake prices
  const ca = pdpDelivery.buildPdpDeliveryView(true, "CA");
  assert.equal(ca.status, "unsupported");
  assert.equal(ca.countryCode, "CA");

  // UK merges identical Royal Mail Tracked / Evri £10 standard rows and keeps FedEx £35 separate
  const uk = pdpDelivery.buildPdpDeliveryView(true, "GB");
  assert.equal(uk.status, "supported");
  assert.equal(uk.rows.length, 2);
  assert.equal(uk.rows[0].title, "Standard delivery");
  assert.equal(uk.rows[0].subtitle, "Royal Mail Tracked / Evri");
  assert.equal(uk.rows[0].priceText, "£10");
  assert.equal(uk.rows[0].estimate, "7–12 working days");
  assert.equal(uk.rows[0].freeThresholdNote, "Free on orders of £180+");
  assert.equal(uk.rows[1].title, "FedEx Priority");
  assert.equal(uk.rows[1].priceText, "£35");
  assert.equal(uk.rows[1].estimate, "5–7 working days");
  assert.equal(uk.rows[1].freeThresholdNote, null);

  // DE, NL, IE show DHL €10 (free €200+) + FedEx €40 ONLY (never €15 DHL)
  for (const code of ["DE", "NL", "IE"]) {
    const view = pdpDelivery.buildPdpDeliveryView(true, code);
    assert.equal(view.status, "supported");
    assert.equal(view.rows.length, 2, `${code} must only have 2 options (no €15 DHL)`);
    assert.equal(view.rows[0].title, "DHL");
    assert.equal(view.rows[0].priceText, "€10");
    assert.equal(view.rows[0].freeThresholdNote, "Free on orders of €200+");
    assert.equal(view.rows[1].title, "FedEx Priority");
    assert.equal(view.rows[1].priceText, "€40");
    assert.equal(view.rows[1].freeThresholdNote, null);
  }

  // US shows USPS $12 (free $250+, 10–15 working days) + FedEx $45
  const us = pdpDelivery.buildPdpDeliveryView(true, "US");
  assert.equal(us.status, "supported");
  assert.equal(us.rows.length, 2);
  assert.equal(us.rows[0].title, "USPS");
  assert.equal(us.rows[0].priceText, "$12");
  assert.equal(us.rows[0].estimate, "10–15 working days");
  assert.equal(us.rows[0].freeThresholdNote, "Free on orders of $250+");
  assert.equal(us.rows[1].title, "FedEx Priority");
  assert.equal(us.rows[1].priceText, "$45");
  assert.equal(us.rows[1].freeThresholdNote, null);

  // Verify every one of the 29 countries matches lib/shipping.ts Checkout plans 1:1
  for (const code of countries) {
    const view = pdpDelivery.buildPdpDeliveryView(true, code);
    assert.equal(view.status, "supported");
    const checkoutOptions = businessPolicy.getPublicDeliveryOptionsForCountry(code);
    if (code === "GB") {
      assert.equal(checkoutOptions.length, 3);
      assert.equal(view.rows.length, 2);
    } else {
      assert.equal(view.rows.length, checkoutOptions.length, `${code} row count matches Checkout`);
      checkoutOptions.forEach((opt, idx) => {
        assert.equal(view.rows[idx].title, opt.label);
        assert.equal(view.rows[idx].priceText, businessPolicy.formatPolicyMoney(opt.price, opt.currency));
        assert.equal(view.rows[idx].estimate, opt.estimate);
        assert.equal(Boolean(view.rows[idx].freeThresholdNote), opt.freeShippingEligible);
      });
    }
  }
});

test("V5.2.6 keeps Shopping guides strictly on historical products as full-width native details and avoids duplicate dividers", () => {
  const pdpPage = read("app/product/[slug]/page.tsx");
  assert.match(pdpPage, /\{!product\.isCollectorProduct \? \(\s*<aside className="pdp-seo-help-bar" aria-label="Shopping guides">/);
  assert.match(pdpPage, /<details className="pdp-guides-details">/);
  assert.match(pdpPage, /<span className="pdp-guides-heading">Shopping guides<\/span>/);
  assert.match(pdpPage, /More \{subcategory\.label\}/);
  assert.match(pdpPage, /href="\/how-to-measure-clothes" prefetch=\{false\}/);
  assert.match(pdpPage, /<ProductRecommendations items=\{recommendations\} \/>/);
  const globalsCss = read("app/globals.css");
  assert.match(globalsCss, /\.pdp-seo-help-bar \+ \[data-pdp-recommendations="true"\]\s*\{[\s\S]*border-top:\s*0;/);

  // New collector layout inside ProductDetailClient must NOT gain Delivery, Returns, or Shopping guides
  const client = read("components/ProductDetailClient.tsx");
  const collectorStart = client.indexOf("{isCollectorLayout ? (");
  const historicalStart = client.indexOf(") : (\n          <div className=\"pdp-accordion\">", collectorStart);
  assert.ok(collectorStart > 0 && historicalStart > collectorStart);
  const collectorBlock = client.slice(collectorStart, historicalStart);
  assert.doesNotMatch(collectorBlock, /Shopping guides|title="Delivery"|title="Returns"|pdp-delivery-panel/);

  // Historical Returns uses structured scannable copy without unauthorized free-return promises
  const historicalBlock = client.slice(historicalStart);
  assert.match(historicalBlock, /14-day returns/);
  assert.match(historicalBlock, /Size exchanges/);
  assert.match(historicalBlock, /Order cancellation/);
  assert.match(historicalBlock, /Please contact us before returning any items\./);
  assert.doesNotMatch(historicalBlock, /free return/i);
});
