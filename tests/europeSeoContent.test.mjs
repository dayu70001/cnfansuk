import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const compact = (value) => value.replace(/\s+/g, " ");
const status = read("app/cnfans-status/page.tsx");
const alternative = read("app/cnfans-alternative/page.tsx");
const delivery = read("app/delivery/page.tsx");
const about = read("app/about/page.tsx");
const spreadsheet = read("app/cnfans-spreadsheet/page.tsx");
const guides = read("app/guides/page.tsx");
const seoPage = read("lib/seoPage.ts");
const sitemap = read("lib/sitemap.ts");
const phaseFour = read("lib/phaseFourGuides.ts");
const policy = read("lib/businessPolicy.ts");
const policyModule = loadProjectTypeScript(path.join(root, "lib/businessPolicy.ts"));

const routes = ["/cnfans-status", "/cnfans-alternative"];

test("status and alternative routes use unique metadata, self-canonicals and sitemap/index entries", () => {
  assert.match(status, /path:\s*"\/cnfans-status"/);
  assert.match(status, /title:\s*"Is CNFans Down\? Website Status & Updates"/);
  assert.match(status, /<h1>Is CNFans Down\? What We Know About the Website Status<\/h1>/);
  assert.match(alternative, /path:\s*"\/cnfans-alternative"/);
  assert.match(alternative, /title:\s*"CNFans Alternative for Clothing Shoppers in the UK & Europe"/);
  assert.match(alternative, /<h1>A CNFans Alternative for Direct Clothing Shopping<\/h1>/);
  assert.match(seoPage, /function buildGuideMetadata/);
  assert.match(seoPage, /const canonical = `\$\{SITE_URL\}\$\{path\}`/);

  for (const route of routes) {
    assert.equal((sitemap.match(new RegExp(`"${route}"`, "g")) || []).length, 1, `${route} appears once in the sitemap manifest`);
    assert.ok(seoPage.includes(`path: "${route}"`), `${route} is included in the Guides schema index`);
    assert.ok(guides.includes(`href: "${route}"`), `${route} is visible in the Guides index`);
  }
});

test("status copy is dated (2026-12-09), source-qualified and does not infer permanent shutdown or official succession", () => {
  assert.match(status, /const checkedDate = "2026-12-09"/);
  assert.match(status, /Last checked:/);
  assert.match(status, /https:\/\/cnfans\.com\//);
  assert.match(compact(status), /ERR_CONNECTION_CLOSED/);
  assert.match(compact(status), /does not establish whether visitors on other networks/i);
  assert.match(status, /We could not verify\s+an official status announcement/);
  assert.match(status, /is not an official replacement or successor/);
  assert.doesNotMatch(status, /CNFans\.com (?:has|is) (?:permanently )?shut down\./i);
  assert.doesNotMatch(status, /The New Official CNFans Website|Authorised Successor/);
});

test("alternative page states the independent clothing model and qualified V3.1 order facts", () => {
  const alternativeText = compact(alternative);
  for (const phrase of [
    "independent clothing retailer",
    "own factory",
    "family factories",
    "manufacturing partners",
    "Retail orders start from one item",
    "added weekly",
    "cannot guarantee an identical",
    "discounts and discuss custom clothing requests",
  ]) assert.ok(alternativeText.includes(phrase), `alternative page contains: ${phrase}`);

  assert.match(alternative, /BUSINESS_POLICY\.shortDeliveryHighlight/);
  assert.match(alternative, /BUSINESS_POLICY\.alternativeDeliverySummary/);
  assert.match(policyModule.BUSINESS_POLICY.alternativeDeliverySummary, /UK standard delivery is £10/);
  assert.match(policyModule.BUSINESS_POLICY.alternativeDeliverySummary, /recommended standard delivery is €10/);
  assert.match(policyModule.BUSINESS_POLICY.alternativeDeliverySummary, /free at €200\+ EUR; optional €15 DHL is paid only/);
  assert.match(policyModule.BUSINESS_POLICY.alternativeDeliverySummary, /US USPS standard delivery is \$12 \(free at \$250\+ USD\)/);
  assert.match(policyModule.BUSINESS_POLICY.alternativeDeliverySummary, /FedEx Priority \(£35 \/ €40 \/ \$45\)/);

  assert.match(alternative, /BUSINESS_POLICY\.preDispatchReviewStatement/);
  assert.match(alternative, /BUSINESS_POLICY\.vatAndDutiesStatement/);
  assert.match(alternative, /<h2>Frequently Asked Questions<\/h2>/);
  assert.match(alternative, /@type": "FAQPage"/);
  assert.match(alternative, /<caption>Direct shopping and purchasing-agent services have different order processes<\/caption>/);
  assert.match(alternativeText, /Can I order just one item/i);
  assert.match(alternativeText, /Can I cancel an order before it is dispatched/i);
  assert.match(alternativeText, /Can I exchange an item for another size/i);
  assert.match(alternativeText, /carrier confirms my parcel is lost/i);
  assert.match(alternativeText, /correct return address/i);
  assert.match(alternativeText, /independent clothing retailer, not CNFans\.com or an official replacement/);
  assert.doesNotMatch(alternativeText, /€5|9–15 working days|5–9 working days/);
});

test("delivery page and FAQ use live shared shipping plans, updated rates, transit estimates and unified VAT statement", () => {
  assert.match(delivery, /const deliveryQuestions = \[/);
  assert.match(delivery, /@type": "FAQPage"/);
  assert.match(delivery, /DeliveryCountryExplorer/);
  assert.match(delivery, /getPublicDeliveryOptionsForCountry/);
  assert.match(delivery, /PUBLIC_DELIVERY_COUNTRY_CODES/);
  assert.match(delivery, /What should I do if a parcel appears to be lost\?/);
  assert.match(delivery, /Which countries does CNFANS UK ship to\?/);
  assert.match(delivery, /BUSINESS_POLICY\.deliveryRatesFaqAnswer/);
  assert.match(policyModule.BUSINESS_POLICY.deliveryRatesFaqAnswer, /UK standard delivery is £10.*free standard delivery at £180\+ GBP.*FedEx Priority is £35/);
  assert.match(policyModule.BUSINESS_POLICY.deliveryRatesFaqAnswer, /recommended standard delivery is €10 \(free at €200\+ EUR\)/);
  assert.match(policyModule.BUSINESS_POLICY.deliveryRatesFaqAnswer, /optional DHL standard delivery \(where offered\) is €15 and does not qualify for free delivery, and FedEx Priority is €40/);
  assert.match(policyModule.BUSINESS_POLICY.deliveryRatesFaqAnswer, /USPS standard delivery is \$12 \(free at \$250\+ USD\) and FedEx Priority is \$45/);
  assert.match(delivery, /BUSINESS_POLICY\.vatAndDutiesStatement/);
  assert.match(policy, /VAT and customs duties are included in all available delivery services\./);
  assert.match(policy, /Depending on the order, we may provide actual product photos, videos or relevant measurements before dispatch\./);
  assert.doesNotMatch(delivery, /€5|9–15 working days|5–9 working days/);
});

test("spreadsheet, dead-link, Reddit and About copy connect the topic cluster without invented community claims", () => {
  for (const route of ["/cnfans-alternative", "/cnfans-status", "/cnfans-dead-links", "/cnfans-finds", "/delivery"]) {
    assert.ok(spreadsheet.includes(`href="${route}"`), `spreadsheet links to ${route}`);
  }
  assert.match(phaseFour, /CNFans Links Not Working\? Spreadsheet & Product Link Help/);
  assert.match(phaseFour, /href=\\"\/cnfans-status\\"/);
  assert.match(phaseFour, /href=\\"\/cnfans-alternative\\"/);
  assert.match(phaseFour, /Reddit replies are individual experiences/);
  assert.doesNotMatch(phaseFour, /This guide does not quote Reddit users or claim community consensus/);
  assert.match(about, /independent clothing retailer serving customers across the UK, Europe and the US/);
  assert.match(about, /Factory-Direct Clothing for the UK &amp; Europe/);
  assert.match(compact(about), /not CNFans\.com or an official replacement/);
  assert.match(about, /BUSINESS_POLICY\.preDispatchReviewStatement/);
});
