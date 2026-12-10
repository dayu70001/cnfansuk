import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const guideProducts = loadProjectTypeScript(path.join(root, "lib/guideProducts.ts"));

function makeLiveProduct(overrides = {}) {
  return {
    id: "CNF-LIVE-001",
    slug: "live-hoodie-cnf-001",
    name: "Live Zip Hoodie",
    brand: "Example",
    category: "tops",
    style: "hoodies",
    priceGBP: 58,
    sizes: ["M", "L"],
    colors: ["Black"],
    images: ["https://cdn.example.test/1.webp"],
    shortDescription: "Hoodie",
    description: "Hoodie",
    status: "active",
    ...overrides,
  };
}

test("V3.1 Guides product selector returns valid active products and enforces limit & deduplication", () => {
  const result = guideProducts.selectSafeGuideProducts(
    {
      products: [
        makeLiveProduct({ slug: "live-a", name: "Live Hoodie A" }),
        makeLiveProduct({ slug: "live-a", name: "Duplicate Hoodie A" }),
        makeLiveProduct({ slug: "live-b", name: "Live Hoodie B" }),
        makeLiveProduct({ slug: "live-c", name: "Live Hoodie C" }),
        makeLiveProduct({ slug: "live-d", name: "Live Hoodie D" }),
        makeLiveProduct({ slug: "live-e", name: "Live Hoodie E" }),
      ],
    },
    { limit: 4 },
  );
  assert.equal(JSON.stringify(result.map((p) => p.slug)), JSON.stringify(["live-a", "live-b", "live-c", "live-d"]));
});

test("V3.1 Guides product selector fails closed on null, empty, timeout/500, and malformed payloads", () => {
  assert.equal(guideProducts.selectSafeGuideProducts(null).length, 0);
  assert.equal(guideProducts.selectSafeGuideProducts({}).length, 0);
  assert.equal(guideProducts.selectSafeGuideProducts({ products: [] }).length, 0);
  assert.equal(guideProducts.selectSafeGuideProducts({ products: "invalid" }).length, 0);
  assert.equal(guideProducts.selectSafeGuideProducts({ products: [null, undefined, 123, {}] }).length, 0);
});

test("V3.1.1 Guides product selector strictly requires status === 'active' and strips missing/non-active, invalid-price and demo slugs", () => {
  const demoSlug = [...guideProducts.DEMO_PRODUCT_SLUGS][0];
  assert.ok(demoSlug, "local demo slug registry is populated");

  const result = guideProducts.selectSafeGuideProducts({
    products: [
      makeLiveProduct({ slug: demoSlug, name: "Historical Demo Product" }),
      makeLiveProduct({ slug: "missing-status-item", status: undefined }),
      makeLiveProduct({ slug: "null-status-item", status: null }),
      makeLiveProduct({ slug: "empty-status-item", status: "   " }),
      makeLiveProduct({ slug: "inactive-item", status: "inactive" }),
      makeLiveProduct({ slug: "draft-item", status: "draft" }),
      makeLiveProduct({ slug: "archived-item", status: "archived" }),
      makeLiveProduct({ slug: "zero-price-item", priceGBP: 0 }),
      makeLiveProduct({ slug: "negative-price-item", priceGBP: -10 }),
      makeLiveProduct({ slug: "   ", name: "Missing Slug" }),
      makeLiveProduct({ slug: "missing-name", name: "   " }),
      makeLiveProduct({ slug: "valid-live-item", name: "Valid Live Puffer Jacket", priceGBP: 85, status: "active" }),
    ],
  });
  assert.equal(JSON.stringify(result.map((p) => p.slug)), JSON.stringify(["valid-live-item"]));

  // Verify catalogApi preserves status from Worker public /catalog responses
  const catalogApiSource = read("lib/catalogApi.ts");
  assert.match(catalogApiSource, /status:\s*cleanText\(product\.status\)\.toLowerCase\(\)/);
});

test("V3.1 Guides product selector supports title pattern include/exclude filtering", () => {
  const result = guideProducts.selectSafeGuideProducts(
    {
      products: [
        makeLiveProduct({ slug: "p1", name: "Baggy Denim Jeans" }),
        makeLiveProduct({ slug: "p2", name: "Slim Tapered Jeans" }),
        makeLiveProduct({ slug: "p3", name: "Baggy Denim Shorts" }),
      ],
    },
    { productPattern: /baggy/i, productExcludePattern: /shorts/i },
  );
  assert.equal(JSON.stringify(result.map((p) => p.slug)), JSON.stringify(["p1"]));
});

test("V3.1 editorial guide renderers use fetchSafeGuideProducts without local demo fallback or bypassNextCache", () => {
  for (const file of [
    "components/LongTailGuidePage.tsx",
    "components/FindsGuidePage.tsx",
    "components/GlobalFindsGuidePage.tsx",
  ]) {
    const source = read(file);
    assert.match(source, /fetchSafeGuideProducts/, `${file} uses fetchSafeGuideProducts`);
    assert.doesNotMatch(source, /@\/data\/products/, `${file} must never import local demo products`);
    assert.doesNotMatch(source, /bypassNextCache:\s*true/, `${file} must not disable fetch caching`);
  }
  const helper = read("lib/guideProducts.ts");
  assert.match(helper, /bypassNextCache:\s*false/);

  // Verify /guides index disables aggressive automatic prefetching on editorial article cards
  // while keeping real <Link href> elements and preserving category purchase links
  const guidesIndex = read("app/guides/page.tsx");
  assert.match(guidesIndex, /<Link href=\{guide\.href\} key=\{guide\.href\} prefetch=\{false\}>/);
  assert.match(guidesIndex, /href="\/category\/outerwear"/);
  assert.doesNotMatch(guidesIndex, /href="\/category\/outerwear"[^>]*prefetch=\{false\}/);
});
