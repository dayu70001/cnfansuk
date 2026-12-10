import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const pagination = loadProjectTypeScript(path.join(root, "lib/pagination.ts"));
const trustpilot = loadProjectTypeScript(path.join(root, "lib/trustpilot.ts"));

test("V3.2.2 pagination URL builder preserves search/filter params and keeps Page 1 canonical", () => {
  assert.equal(
    pagination.buildCatalogPaginationHref("/category/tops", { q: "", brand: "", price: "", sort: "newest" }, 1, 85),
    "/category/tops",
  );
  assert.equal(
    pagination.buildCatalogPaginationHref("/category/tops", { q: "", brand: "", price: "", sort: "newest" }, 2, 85),
    "/category/tops?page=2",
  );
  assert.equal(
    pagination.buildCatalogPaginationHref(
      "/category/tops/hoodies",
      { q: "zip", brand: "Louis Vuitton", price: "50-100", sort: "price-low-high" },
      3,
      12,
    ),
    "/category/tops/hoodies?q=zip&brand=Louis+Vuitton&price=50-100&sort=price-low-high&page=3",
  );
  // Clamps invalid or out-of-range page numbers safely
  assert.equal(
    pagination.buildCatalogPaginationHref("/catalog", { category: "outerwear", brand: "Moncler" }, 999, 10),
    "/catalog?category=outerwear&brand=Moncler&page=10",
  );
  assert.equal(
    pagination.buildCatalogPaginationHref("/catalog", { category: "outerwear" }, -5, 10),
    "/catalog?category=outerwear",
  );
});

test("V3.2.2 public product list pages use unified Scheme A single-line CatalogPagination without numeric input or GO button", () => {
  const component = read("components/CatalogPagination.tsx");
  assert.match(component, /rel="prev"/);
  assert.match(component, /rel="next"/);
  assert.match(component, /<select[\s\S]*Page \{pageNumber\} of \{totalPages\}/);
  assert.doesNotMatch(component, /type="number"|>GO</);

  for (const pageFile of [
    "app/category/[slug]/page.tsx",
    "app/category/[slug]/[subcategory]/page.tsx",
    "app/catalog/page.tsx",
  ]) {
    const src = read(pageFile);
    assert.match(src, /<CatalogPagination\b/, `${pageFile} uses shared CatalogPagination`);
    assert.doesNotMatch(src, /category-pagination-jump|type="number"/, `${pageFile} removes numeric jump input and GO button`);
  }
});

test("V3.2.2 Trustpilot integration obeys Free account boundaries, uses official Review Collector IDs, excludes transactional routes, and avoids duplicate homepage widget", () => {
  assert.equal(trustpilot.TRUSTPILOT_REVIEW_URL, "https://www.trustpilot.com/review/cnfans.co.uk");
  assert.doesNotMatch(trustpilot.TRUSTPILOT_REVIEW_URL, /cnfans\.com/);
  assert.equal(trustpilot.isTrustpilotWidgetConfigured(), true, "Official CNFANS UK Review Collector config is active");
  assert.equal(
    trustpilot.TRUSTPILOT_WIDGET_CONFIG.scriptSrc,
    "https://widget.trustpilot.com/bootstrap/v5/tp.widget.bootstrap.min.js",
  );
  assert.equal(trustpilot.TRUSTPILOT_WIDGET_CONFIG.templateId, "56278e9abfbbba0bdcd568bc");
  assert.equal(trustpilot.TRUSTPILOT_WIDGET_CONFIG.businessUnitId, "6b08486b29a4f8a2ab466af2");
  assert.equal(trustpilot.TRUSTPILOT_WIDGET_CONFIG.locale, "en-GB");

  // Transactional & admin routes strictly excluded
  for (const excluded of [
    "/checkout",
    "/checkout/shipping",
    "/order-success",
    "/payments/stripe/processing",
    "/admin",
    "/admin/orders",
    "/homepage-admin",
  ]) {
    assert.equal(trustpilot.isTrustpilotExcludedPath(excluded), true, `Excludes ${excluded}`);
  }

  // Public routes allowed
  for (const allowed of ["/", "/category/tops", "/category/tops/hoodies", "/product/sample-item", "/guides", "/about", "/delivery"]) {
    assert.equal(trustpilot.isTrustpilotExcludedPath(allowed), false, `Allows ${allowed}`);
  }

  const footerEntry = read("components/FooterTrustpilotEntry.tsx");
  assert.match(footerEntry, /isTrustpilotExcludedPath\(pathname\)/);
  assert.match(footerEntry, /<TrustpilotReviewEntry placement="footer" showWidget \/>/);

  const feedback = read("components/CustomerFeedbackCarousel.tsx");
  assert.match(feedback, /<TrustpilotReviewEntry placement="feedback" showWidget=\{false\} \/>/);

  const footer = read("components/Footer.tsx");
  assert.match(footer, /<FooterTrustpilotEntry \/>/);

  const reviewEntry = read("components/TrustpilotReviewEntry.tsx");
  assert.match(reviewEntry, /Read our reviews on Trustpilot/);
  assert.doesNotMatch(reviewEntry, /AggregateRating|TrustScore|4\.0|4\.1|5 stars/i, "No fabricated scores or stars");
});

test("V3.2.4 Catalog reuses CategoryFilterDrawer (Category/Brand/Style) without SORT or boxed CLEAR while preserving underlying sort compatibility and inline Clear all", () => {
  const catalogPage = read("app/catalog/page.tsx");
  assert.match(catalogPage, /className="category-desktop-filter-toolbar"/);
  assert.match(catalogPage, /<CategoryFilterDrawer\b/);
  assert.match(catalogPage, /id:\s*"category"/);
  assert.match(catalogPage, /id:\s*"brand"/);
  assert.match(catalogPage, /id:\s*"subcategory"/);
  assert.match(catalogPage, /title:\s*"Style"/);
  assert.doesNotMatch(catalogPage, /id:\s*"price"/, "Catalog must not add PRICE filter");
  assert.doesNotMatch(catalogPage, /FilterDropdown/, "Catalog must reuse CategoryFilterDrawer instead of floating FilterDropdown");
  assert.match(catalogPage, /className="catalog-meta-bar"/);
  assert.match(catalogPage, /className="catalog-clear-link"/);
  assert.match(catalogPage, /hasClearableFilters/);
  assert.match(catalogPage, /sort:\s*cleanParam\(query\.sort\)\s*\|\|\s*"newest"/, "Preserves underlying sort query compatibility");
  assert.doesNotMatch(catalogPage, /CatalogSortSelect|label=\{`Sort:|sortOptions/, "Public SORT control must be removed from Catalog");
  assert.doesNotMatch(catalogPage, /clearHref=/, "Large boxed CLEAR button in CatalogSearchForm must be removed on Catalog");
  assert.doesNotMatch(catalogPage, /className="category-count"/, "Product count must not be duplicated in hero");
  assert.equal(fs.existsSync(path.join(root, "components/CatalogSortSelect.tsx")), false, "Unused CatalogSortSelect component removed");

  const drawer = read("components/CategoryFilterDrawer.tsx");
  assert.match(drawer, /"category" \| "brand" \| "price" \| "subcategory"/, "CategoryFilterDrawer preserves price while extending cleanly for subcategory");
});
