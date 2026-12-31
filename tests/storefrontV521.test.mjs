import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("V5.2.1 PC category header places breadcrumb on layer 1 and groups search + 3 filter triggers right of title/intro at >=1101px", () => {
  const css = read("app/globals.css");
  for (const file of [
    "app/category/[slug]/page.tsx",
    "app/category/[slug]/[subcategory]/page.tsx",
    "app/catalog/page.tsx",
  ]) {
    const src = read(file);
    assert.match(src, /<nav className="category-breadcrumb"[\s\S]*?<div className="category-header-row">/, `${file} places breadcrumb above category-header-row`);
    assert.match(src, /<div className="category-header-row">[\s\S]*?<div className="category-hero">[\s\S]*?<div className="category-desktop-filter-toolbar">/, `${file} groups hero copy and filter toolbar inside category-header-row`);
  }
  assert.match(
    css,
    /@media\s*\(min-width:\s*1101px\)\s*\{[\s\S]*?\.category-header-row\s*\{[\s\S]*?flex-direction:\s*row;[\s\S]*?align-items:\s*flex-end;[\s\S]*?justify-content:\s*space-between;/,
  );
  assert.match(
    css,
    /@media\s*\(min-width:\s*1101px\)\s*\{[\s\S]*?\.category-desktop-filter-toolbar\s*\{[\s\S]*?justify-content:\s*flex-end;[\s\S]*?gap:\s*8px;/,
  );
});

test("V5.2.1 Mobile category header keeps full-width search (16px input against iOS zoom) and 3 equal-width filter buttons", () => {
  const css = read("app/globals.css");
  assert.match(css, /@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*?\.category-search-field \.category-search-input\s*\{[\s\S]*?font-size:\s*16px;/);
  assert.match(css, /@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*?\.category-mobile-filter-bar\s*\{[\s\S]*?grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\);/);
  assert.match(css, /@media\s*\(max-width:\s*359px\)\s*\{[\s\S]*?\.category-page\s*\{[\s\S]*?width:\s*calc\(100% - 24px\);/);
});

test("V5.2.1 Category bottom uses clean inline text links with SVG chevrons on PC and 2-column CSS Grid (no horizontal scroll/fade) on Mobile", () => {
  const css = read("app/globals.css");
  for (const file of ["app/category/[slug]/page.tsx", "app/category/[slug]/[subcategory]/page.tsx"]) {
    const src = read(file);
    assert.match(src, /className="category-explore-arrow"/, `${file} renders thin SVG right arrow in subcategory links`);
    assert.doesNotMatch(src, /Explore \$\{category\.name\.toLowerCase\(\)\}/, `${file} uses natural Title Case for Explore heading`);
  }
  assert.match(css, /\.category-bottom-explore-label\s*\{[\s\S]*?font-size:\s*16px;[\s\S]*?font-weight:\s*600;[\s\S]*?text-transform:\s*none;/);
  assert.match(css, /\.category-explore-link\s*\{[\s\S]*?border:\s*0;[\s\S]*?background:\s*transparent;/);
  assert.match(
    css,
    /@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*?\.category-bottom-explore-scroll::after\s*\{[\s\S]*?display:\s*none;[\s\S]*?\.category-bottom-explore-links\s*\{[\s\S]*?display:\s*grid;[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);[\s\S]*?overflow:\s*visible;/,
  );
});

test("V5.2.1 Cart Drawer, Checkout, Delivery explorer, and public SEO blocks are unified to cool-neutral while AdminLayout isolates all admin routes", () => {
  const css = read("app/globals.css");
  const adminLayout = read("app/admin/layout.tsx");
  const diagrams = read("components/MeasurementDiagrams.tsx");

  assert.match(adminLayout, /data-admin-root="true"/, "AdminLayout marks every admin route with data-admin-root");
  assert.match(css, /main:has\(> \.checkout-flow\),\s*main:has\(> \.success-wrap\)\s*\{\s*background:\s*#ffffff;/);
  assert.match(css, /\.checkout \.checkout-summary,\s*\.checkout \.checkout-summary-mobile\s*\{[\s\S]*?background:\s*#f7f8fa;/);
  assert.match(css, /\.delivery-explorer,[\s\S]*?\.editorial-diagram-canvas\s*\{\s*background:\s*#f7f8fa;/);
  assert.doesNotMatch(diagrams, /#faf9f6/i, "MeasurementDiagrams removes warm #faf9f6 fill");
});

test("V5.2.1 Preserves V1.8 PDP layout, recommendations on-demand mount, and Worker sorting untouched", () => {
  const pdpPage = read("app/product/[slug]/page.tsx");
  const rec = read("components/ProductRecommendations.tsx");
  const worker = read("workers/catalog-api/src/index.ts");

  assert.match(pdpPage, /export const revalidate = 600;/);
  assert.match(rec, /IntersectionObserver/);
  assert.doesNotMatch(rec, /from "next\/link"|<Link\b|router\.prefetch/);
  assert.match(worker, /if \(sort === "price-low-high"\) return "price_gbp ASC, created_at DESC, id DESC";/);
  assert.match(worker, /return "created_at DESC, id DESC";/);
});
