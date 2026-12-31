import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const avoidance = loadProjectTypeScript(path.join(root, "lib/floatingContactAvoidance.ts"));
const recommendations = loadProjectTypeScript(path.join(root, "lib/productRecommendations.ts"));

test("V5.2/V5.2.1 Public storefront, Cart Drawer, and Checkout use unified cool-neutral tokens while Admin stays isolated via [data-admin-root]", () => {
  const css = read("app/globals.css");
  assert.match(
    css,
    /body:not\(:has\(\[data-admin-root\],\s*\.admin-shell,\s*\.homepage-admin,\s*\.admin-login,\s*\.admin-cards\)\)\s*\{[\s\S]*?--paper:\s*#ffffff;[\s\S]*?--oat:\s*#f7f8fa;[\s\S]*?--oat-deep:\s*#f3f4f6;[\s\S]*?--ink:\s*#17191d;[\s\S]*?--ink-soft:\s*#292d32;[\s\S]*?--muted:\s*#656b73;[\s\S]*?--line:\s*#e5e7eb;/,
  );
  assert.match(
    css,
    /\.cart-drawer\s*\{[\s\S]*?background:\s*#ffffff;[\s\S]*?color:\s*#17191d;/,
    "V5.2.1 unified Cart Drawer to cool-neutral #FFFFFF/#17191D",
  );
  assert.match(
    css,
    /\.checkout\s*\{[\s\S]*?--paper:\s*#ffffff;[\s\S]*?--ink:\s*#17191d;/,
    "V5.2.1 unified Checkout to cool-neutral #FFFFFF/#17191D",
  );
  assert.match(css, /html\s*\{\s*scroll-behavior:\s*auto;\s*\}/, "Scroll behavior guard preserved");
});

test("V5.2 Unified single-bar search form uses inline accessible SVG submit button without live-keystroke API calls", () => {
  const form = read("components/CatalogSearchForm.tsx");
  assert.match(form, /className="category-search-field"/);
  assert.match(form, /aria-label="Search products"/);
  assert.match(form, /enterKeyHint="search"/);
  assert.match(form, /<svg[\s\S]*?<circle cx="11" cy="11" r="7"/);
  assert.doesNotMatch(form, /\bfetch\s*\(/, "Search form must not fire live-keystroke fetch calls");
});

test("V5.2 Filter drawer preserves 3 independent filter triggers, brand search, and full-dataset price sort inside Price drawer only", () => {
  const drawer = read("components/CategoryFilterDrawer.tsx");
  const l1 = read("app/category/[slug]/page.tsx");
  const l2 = read("app/category/[slug]/[subcategory]/page.tsx");
  const catalog = read("app/catalog/page.tsx");
  const css = read("app/globals.css");

  assert.match(drawer, /placeholder="Search brands\.\.\."/);
  assert.match(drawer, /Sort by price/);
  assert.match(drawer, /category-filter-trigger-chevron/);
  assert.match(l1, /label:\s*"Price: Low to High"/);
  assert.match(l1, /label:\s*"Price: High to Low"/);
  assert.match(l2, /label:\s*"Price: Low to High"/);
  assert.match(l2, /label:\s*"Price: High to Low"/);
  assert.doesNotMatch(catalog, /sortOptions|Price: Low to High/, "/catalog keeps Category/Brand/Style only");
  assert.match(css, /\.category-mobile-filter-bar\s*\{[\s\S]*?grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);/);
});

test("V5.2 Product cards stack image -> 2-line title -> dedicated price row with 4-col PC / 2-col Mobile grid", () => {
  const css = read("app/globals.css");
  const card = read("components/ProductCard.tsx");
  assert.match(card, /prefetch=\{false\}/);
  assert.match(css, /\.product \.meta\s*\{[\s\S]*?flex-direction:\s*column;/);
  assert.match(css, /\.product \.pname\s*\{[\s\S]*?min-height:\s*calc\(1\.35em \* 2\);[\s\S]*?font-size:\s*15px;/);
  assert.match(css, /\.product \.price\s*\{[\s\S]*?font-size:\s*16px;/);
  assert.match(css, /\.category-product-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\);/);
  assert.match(css, /@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*?\.category-product-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);/);
});

test("V5.2 Category bottom SEO uses single native details/summary collapsed by default with full SSR copy and links intact", () => {
  for (const file of ["app/category/[slug]/page.tsx", "app/category/[slug]/[subcategory]/page.tsx"]) {
    const src = read(file);
    assert.match(src, /<aside className="category-guide-strip"/, `${file} preserves category-guide-strip`);
    assert.match(src, /<nav className="category-bottom-explore"/, `${file} preserves category-bottom-explore`);
    assert.match(src, /<details className="category-guide-details">/, `${file} defaults to collapsed native <details>`);
    assert.match(src, /<summary className="category-guide-summary">[\s\S]*?<h2 className="category-guide-heading">\{seoBlock\.guideHeading\}<\/h2>/, `${file} keeps category H2 inside <summary>`);
    assert.match(src, /\{seoBlock\.guideSummary\}/, `${file} retains full SEO summary in SSR`);
    assert.match(src, /seoBlock\.tips\.map/, `${file} retains all SEO tips in SSR`);
    assert.match(src, /Related guides/, `${file} retains Related guides in SSR`);
    assert.doesNotMatch(src, /<details[^>]*\bopen\b/, `${file} must remain collapsed by default`);
  }
});

test("V5.2 Floating contact overlap avoidance detects mobile purchase button collision and restores when scrolled clear", () => {
  const viewport = { width: 390, height: 844 };
  const zone = avoidance.computeFloatingTriggerZone(viewport, { width: 145, height: 46 }, { right: 14, bottom: 16 });
  assert.equal(zone.left, 231);
  assert.equal(zone.top, 782);
  assert.equal(zone.right, 376);
  assert.equal(zone.bottom, 828);

  // Exact V5.1 collision reported on 390x844 PDP
  const orderNowColliding = { left: 200, top: 758, right: 374, bottom: 808 };
  assert.equal(avoidance.computeRectOverlapArea(zone, orderNowColliding) > 0, true);
  assert.equal(avoidance.rectsOverlapWithMargin(zone, orderNowColliding, viewport, 10), true);

  // When scrolled well above the floating zone, collision clears and button restores
  const orderNowAbove = { left: 200, top: 320, right: 374, bottom: 370 };
  assert.equal(avoidance.computeRectOverlapArea(zone, orderNowAbove), 0);
  assert.equal(avoidance.rectsOverlapWithMargin(zone, orderNowAbove, viewport, 10), false);

  // Off-screen below viewport does not trigger false avoidance
  const orderNowBelowFold = { left: 200, top: 920, right: 374, bottom: 970 };
  assert.equal(avoidance.rectsOverlapWithMargin(zone, orderNowBelowFold, viewport, 10), false);

  const floatingSrc = read("components/FloatingContact.tsx");
  assert.match(floatingSrc, /computeFloatingTriggerZone/);
  assert.match(floatingSrc, /rectsOverlapWithMargin/);
  assert.match(floatingSrc, /data-overlap-avoided=/);
});

test("V5.2 Product recommendations engine is deterministic, excludes current/inactive items, diversifies styles, and emits minimal DTOs", () => {
  const current = {
    id: "prod-current",
    slug: "dior-red-logo-hoodie",
    name: "Dior Red Logo Hoodie",
    category: "tops",
    style: "hoodies",
    brand: "Dior",
    priceGBP: 95,
    priceEUR: 112,
    priceUSD: 124,
    images: ["https://cdn.example.com/cur.jpg"],
    description: "Long description that must never leak into recommendations",
    productSpecs: { Material: "Cotton" },
  };

  const candidates = [
    current,
    {
      id: "prod-same-style-other-color",
      slug: "dior-black-logo-hoodie",
      name: "Dior Black Logo Hoodie",
      category: "tops",
      style: "hoodies",
      brand: "Dior",
      priceGBP: 95,
      priceEUR: 112,
      priceUSD: 124,
      images: ["https://cdn.example.com/c1.jpg", "https://cdn.example.com/c1-2.jpg"],
      description: "Should be stripped",
      productSpecs: { Fit: "Regular" },
    },
    {
      id: "prod-sub-1",
      slug: "dior-zip-fleece-hoodie",
      name: "Dior Zip Fleece Hoodie",
      category: "tops",
      style: "hoodies",
      brand: "Dior",
      priceGBP: 98,
      priceEUR: 115,
      priceUSD: 128,
      images: ["https://cdn.example.com/sub1.jpg"],
      description: "Should be stripped",
    },
    {
      id: "prod-sub-2",
      slug: "lv-monogram-hoodie",
      name: "LV Monogram Pullover Hoodie",
      category: "tops",
      style: "hoodies",
      brand: "Louis Vuitton",
      priceGBP: 90,
      priceEUR: 105,
      priceUSD: 118,
      images: ["https://cdn.example.com/sub2.jpg"],
    },
    {
      id: "prod-sub-3",
      slug: "prada-knit-hoodie",
      name: "Prada Technical Knit Hoodie",
      category: "tops",
      style: "hoodies",
      brand: "Prada",
      priceGBP: 110,
      priceEUR: 128,
      priceUSD: 142,
      images: ["https://cdn.example.com/sub3.jpg"],
    },
    {
      id: "prod-cat-1",
      slug: "dior-crewneck-sweatshirt",
      name: "Dior Crewneck Sweatshirt",
      category: "tops",
      style: "sweatshirts",
      brand: "Dior",
      priceGBP: 85,
      priceEUR: 100,
      priceUSD: 110,
      images: ["https://cdn.example.com/cat1.jpg"],
    },
    {
      id: "prod-inactive",
      slug: "inactive-hoodie",
      name: "Inactive Hoodie",
      category: "tops",
      style: "hoodies",
      brand: "Dior",
      priceGBP: 95,
      priceEUR: 112,
      priceUSD: 124,
      images: ["https://cdn.example.com/inactive.jpg"],
      status: "archived",
    },
    {
      id: "prod-other-cat",
      slug: "moncler-puffer-jacket",
      name: "Moncler Puffer Jacket",
      category: "outerwear",
      style: "puffers",
      brand: "Moncler",
      priceGBP: 180,
      priceEUR: 210,
      priceUSD: 230,
      images: ["https://cdn.example.com/other.jpg"],
    },
  ];

  const firstRun = Array.from(recommendations.selectRecommendedProducts(current, candidates, 4));
  const secondRun = Array.from(recommendations.selectRecommendedProducts(current, candidates, 4));

  assert.equal(firstRun.length, 4);
  assert.deepEqual(firstRun, secondRun, "Recommendation ordering is strictly deterministic");
  assert.equal(firstRun.some((item) => item.id === current.id), false, "Excludes current product");
  assert.equal(firstRun.some((item) => item.id === "prod-inactive"), false, "Excludes inactive products");
  assert.equal(firstRun.some((item) => item.id === "prod-other-cat"), false, "Stays within matching category");

  // Same-style colorway sibling is softly deferred in favour of distinct styles
  assert.equal(firstRun[0].id, "prod-sub-1");
  assert.equal(firstRun.some((item) => item.id === "prod-same-style-other-color"), false);

  // Verify minimal DTO contains ONLY the 7 allowed keys
  const allowedKeys = ["id", "image", "name", "priceEUR", "priceGBP", "priceUSD", "slug"];
  for (const item of firstRun) {
    assert.deepEqual(Object.keys(item).sort(), allowedKeys, "DTO must strip descriptions, specs, videos, and secondary images");
  }
});

test("V5.2 ProductRecommendations enforces strict IntersectionObserver image mount, zero prefetch, and preserves PDP ISR", () => {
  const recComponent = read("components/ProductRecommendations.tsx");
  const pdpPage = read("app/product/[slug]/page.tsx");

  assert.match(recComponent, /IntersectionObserver/);
  assert.match(recComponent, /\{imagesActivated \? \(\s*<img/);
  assert.doesNotMatch(recComponent, /from "next\/link"|<Link\b/);
  assert.match(recComponent, /<a\s+href=\{`\/product\/\$\{item\.slug\}`\}/);
  assert.doesNotMatch(recComponent, /router\.prefetch|loading="eager"/);
  assert.match(recComponent, /if \(!items\.length\) return null;/);

  // PDP preserves ISR & cached catalog fetch without bypassNextCache
  assert.match(pdpPage, /export const revalidate = 600;/);
  assert.match(pdpPage, /<ProductRecommendations items=\{recommendations\} \/>/);
  assert.doesNotMatch(pdpPage, /bypassNextCache:\s*true|no-store/);
});
