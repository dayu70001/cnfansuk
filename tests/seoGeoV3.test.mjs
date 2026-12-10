import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const taxonomy = loadProjectTypeScript(path.join(root, "lib/catalogTaxonomy.ts"));

test("SEO V3: category landing copy is gender-neutral and avoids mechanical fallback boilerplate", () => {
  for (const item of taxonomy.catalogSeoSubcategories) {
    assert.doesNotMatch(`${item.h1} ${item.title} ${item.description}`, /\bmen's\b/iu, item.value);
    assert.doesNotMatch(
      item.description,
      /with practical product details, sizing information and everyday styling options/i,
      `${item.category}/${item.value} has unique description`,
    );
  }
  const l1Page = read("app/category/[slug]/page.tsx");
  assert.doesNotMatch(l1Page, /Men's/);
  assert.doesNotMatch(l1Page, /category-subcat-nav/, "L1 category hero must not duplicate top CATEGORY filter with top subcategory pills");
  assert.match(l1Page, /category-bottom-explore/, "L1 category page preserves crawlable subcategory links in bottom section");
  assert.match(l1Page, /category-guide-strip/);
  assert.match(l1Page, /CategoryFilterDrawer/);
  assert.match(l1Page, /"@type": "CollectionPage"/);

  const l2Page = read("app/category/[slug]/[subcategory]/page.tsx");
  assert.doesNotMatch(l2Page, /category-subcat-nav/, "L2 category hero must not duplicate top CATEGORY filter with top subcategory pills");
  assert.match(l2Page, /category-bottom-explore/, "L2 category page preserves crawlable parent & sibling links in bottom section");
  assert.match(l2Page, /category-guide-strip/);
  assert.match(l2Page, /CategoryFilterDrawer/);
  assert.match(l2Page, /"@type": "CollectionPage"/);
});

test("SEO V3: /cnfans-uk-new-in has a distinct title from /category/new-in and active guides avoid empty legacy subcategories", () => {
  const phaseThree = read("lib/phaseThreeGuides.ts");
  const phaseFive = read("lib/phaseFiveGuides.ts");
  const findsPage = read("app/cnfans-finds/page.tsx");

  assert.doesNotMatch(phaseThree, /title:\s*"New Men's Clothing UK \| Latest Styles \| CNFans UK"/);
  assert.doesNotMatch(phaseThree, /catalogSubcategory:\s*"trouser-sets"/);
  assert.match(phaseThree, /subcategoryHref:\s*"\/category\/co-ords-sets\/tracksuits"/);
  assert.match(phaseThree, /subcategoryHref:\s*"\/category\/tops\/sweatshirts"/);
  assert.match(phaseThree, /subcategoryHref:\s*"\/category\/bottoms\/cargo-trousers"/);
  assert.doesNotMatch(phaseFive, /catalogSubcategory:\s*"sweaters"/);
  assert.doesNotMatch(phaseFive, /\/category\/co-ords-sets\/shorts-sets/);
  assert.doesNotMatch(findsPage, /\/category\/co-ords-sets\/trouser-sets/);
});

test("SEO V3: public SEO and support pages avoid nested <main> landmarks and /customer-care has independent metadata", () => {
  const checkedFiles = [
    "app/about/page.tsx",
    "app/delivery/page.tsx",
    "app/returns/page.tsx",
    "app/size-guide/page.tsx",
    "app/contact/page.tsx",
    "app/customer-care/page.tsx",
    "app/how-to-order/page.tsx",
    "app/cnfans-status/page.tsx",
    "app/cnfans-alternative/page.tsx",
    "app/cnfans-spreadsheet/page.tsx",
    "app/cnfans-finds/page.tsx",
    "app/cnfans-qc-photos/page.tsx",
    "app/guides/page.tsx",
    "components/LongTailGuidePage.tsx",
    "components/FindsGuidePage.tsx",
    "components/GlobalFindsGuidePage.tsx",
  ];
  for (const file of checkedFiles) {
    assert.doesNotMatch(read(file), /<main\b/, `${file} must not nest <main> inside RootLayout <main>`);
  }

  const care = read("app/customer-care/page.tsx");
  assert.match(care, /export const metadata:\s*Metadata/);
  assert.match(care, /canonical:\s*`\$\{SITE_URL\}\/customer-care`/);
});

test("SEO V3: PDP server wrapper outputs subcategory breadcrumb JSON-LD and guide links without changing ProductDetailClient", () => {
  const pdpPage = read("app/product/[slug]/page.tsx");
  assert.match(pdpPage, /getCatalogSeoSubcategory\(product\.category, product\.style\)/);
  assert.match(pdpPage, /pdp-seo-breadcrumb/);
  assert.match(pdpPage, /pdp-seo-help-bar/);
});

test("SEO V3: QC Photos guide accurately explains listing checks and conditional pre-dispatch checks", () => {
  const qc = read("app/cnfans-qc-photos/page.tsx");
  assert.match(qc, /BUSINESS_POLICY\.preparationEstimate/);
  assert.match(qc, /BUSINESS_POLICY\.preDispatchReviewStatement/);
  assert.match(qc, /BUSINESS_POLICY\.referenceImageBoundary/);
  assert.match(qc, /\/cnfans-puffer-qc/);
  assert.match(qc, /\/cnfans-hoodie-qc/);
});

test("SEO V3.2.1: homepage unifies 2 indexable subcategory links per category inside fixed 4-category cards without Popular Types block", () => {
  const home = read("app/page.tsx");
  assert.match(home, /className="home-cat-grid"/);
  assert.doesNotMatch(home, /home-subcat-strip|Popular types/);
  const unifiedSubcats = [
    "/category/outerwear/jackets",
    "/category/outerwear/puffers",
    "/category/tops/t-shirts",
    "/category/tops/hoodies",
    "/category/bottoms/jeans",
    "/category/bottoms/trousers",
    "/category/co-ords-sets/tracksuits",
    "/category/co-ords-sets/casual-co-ords",
  ];
  for (const href of unifiedSubcats) {
    assert.ok(home.includes(`href: "${href}"`), `Homepage preserves unified subcategory link ${href}`);
  }
  assert.doesNotMatch(home, /\/category\/co-ords-sets\/matching-sets/, "Must not promote low-count noindex matching-sets on homepage");
  const subcatMatches = home.match(/href: "\/category\/[^/]+\/[^"]+"/g) || [];
  assert.equal(subcatMatches.length, 8, "Homepage displays exactly 2 subcategory links per L1 category (8 total)");
});

test("SEO V3.2.1: Guides hub preserves Featured/Selected/64 links, articles deduplicate images, and diagrams include mobile-readable flat-lay legends", () => {
  const guides = read("app/guides/page.tsx");
  assert.match(guides, /className="guides-featured"/);
  assert.match(guides, /id="selected-guides"/);
  assert.doesNotMatch(guides, /Popular Guides/i, "Must not claim unverified view-ranked Popular Guides");
  assert.match(guides, /prefetch=\{false\}/);

  const longTail = read("components/LongTailGuidePage.tsx");
  const findsGuide = read("components/FindsGuidePage.tsx");
  assert.match(longTail, /leadPhotoUrls/, "LongTailGuidePage deduplicates top editorial photos from bottom product grid");
  assert.match(findsGuide, /leadPhotoUrls/, "FindsGuidePage deduplicates top editorial photos from bottom product grid");

  const diagrams = read("components/MeasurementDiagrams.tsx");
  assert.match(diagrams, /not body circumference/i);
  assert.match(diagrams, /not waist\s+circumference/i);
  assert.match(diagrams, /editorial-diagram-legend/);
  assert.match(diagrams, /Illustrative flat-lay/i);

  const editorialMap = read("lib/guideEditorialMedia.ts");
  assert.doesNotMatch(editorialMap, /\/cnfans-qc-photos/, "QC Photos guide must not mislabel catalog images as customer QC photos");
});
