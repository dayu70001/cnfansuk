import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("V4.1.3 storefront caching uses short tagged Next Data Cache / ISR for public catalog while strictly keeping sensitive routes no-store", () => {
  const catalogApi = read("lib/catalogApi.ts");
  assert.match(catalogApi, /export const CATALOG_CACHE_TAG = "catalog";/);
  assert.match(catalogApi, /export const CATALOG_FILTERS_CACHE_TAG = "catalog-filters";/);
  assert.match(catalogApi, /export function productCacheTag\(slug: string\)/);
  assert.match(catalogApi, /requestCatalog<CatalogResponse>\("\/catalog", query, 300, false, \[CATALOG_CACHE_TAG\]\)/);
  assert.match(catalogApi, /requestCatalog<ProductResponse>\(\s*`\/product\/\$\{encodeURIComponent\(slug\)\}`,\s*\{\},\s*600,\s*false,\s*\[CATALOG_CACHE_TAG, productCacheTag\(slug\)\]/);
  // Live cart/checkout size recovery MUST stay no-store
  assert.match(catalogApi, /fetchCatalogSizeOptionsBySlug[\s\S]*?requestCatalog<ProductResponse>\(`\/product\/\$\{encodeURIComponent\(slug\)\}`, \{\}, 0, true\)/);

  // Listing routes no longer force bypassNextCache: true
  for (const file of [
    "app/category/[slug]/page.tsx",
    "app/category/[slug]/[subcategory]/page.tsx",
    "app/catalog/page.tsx",
  ]) {
    assert.doesNotMatch(read(file), /bypassNextCache:\s*true/, `${file} must allow tagged Data Cache reuse`);
  }

  // Sensitive routes strictly remain private, no-store
  for (const file of [
    "app/api/admin/[...path]/route.ts",
    "app/api/cart/product-sizes/route.ts",
    "app/api/orders/quote/route.ts",
    "app/api/shopping-region/route.ts",
    "app/api/address/uk-postcode/route.ts",
    "app/sitemap.xml/route.ts",
  ]) {
    assert.match(read(file), /no-store/, `${file} must remain no-store`);
  }
});

test("V4.1.3 admin proxy invalidates catalog & product tags on both by-id and by-code product writes", () => {
  const proxy = read("app/api/admin/[...path]/route.ts");
  assert.match(proxy, /isProductByCodeWrite/);
  assert.match(proxy, /revalidateTag\(CATALOG_CACHE_TAG/);
  assert.match(proxy, /revalidateTag\(CATALOG_FILTERS_CACHE_TAG/);
  assert.match(proxy, /revalidateTag\(productCacheTag\(result\.product\.slug\)/);
});

test("V4.1.3 collector panel caches D1 source_url lookup, skips duplicate R2 uploads, and skips unchanged D1 writes", () => {
  const collector = read("scripts/cnfans-catalog-panel/server.mjs");
  assert.match(collector, /d1PublishedSourceCache/);
  assert.match(collector, /existingUploadedByKey/);
  assert.match(collector, /skippedUnchanged:\s*true/);
});

test("V4.1.3 AGENTS.md embeds all five permanent production release acceptance criteria", () => {
  const agents = read("AGENTS.md");
  for (const criterion of [
    "功能正确性",
    "SEO + GEO",
    "页面及操作性能",
    "数据库、CDN、Worker、R2 资源消耗",
    "长期运营成本",
  ]) {
    assert.ok(agents.includes(criterion), `AGENTS.md must include permanent criterion: ${criterion}`);
  }
});
