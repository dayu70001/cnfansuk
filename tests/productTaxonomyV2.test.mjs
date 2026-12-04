import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const config = JSON.parse(read("lib/cnfansProductTaxonomy.v2.json"));
const compiled = ts.transpile(read("lib/catalogTaxonomy.ts"), { module: ts.ModuleKind.CommonJS });
const mod = { exports: {} };
vm.runInNewContext(compiled, {
  module: mod, exports: mod.exports,
  require: (specifier) => specifier === "./cnfansProductTaxonomy.v2.json" ? { __esModule: true, default: config } : (() => { throw new Error(specifier); })(),
});
const taxonomy = mod.exports;

test("frozen taxonomy V2.0 has four parents and exactly 25 unique child IDs and slugs", () => {
  assert.equal(config.version, "2.0.0");
  assert.equal(config.categories.length, 4);
  assert.deepEqual(config.categories.map((item) => item.subcategories.length), [7, 7, 5, 6]);
  assert.deepEqual(config.categories.map((item) => [item.name, item.subcategories.map((child) => child.name)]), [
    ["Outerwear", ["Jackets", "Puffer Jackets", "Coats", "Gilets", "Bomber Jackets", "Windbreakers", "Overshirts"]],
    ["Tops", ["T-Shirts", "Polo Shirts", "Shirts", "Hoodies", "Sweatshirts", "Jumpers", "Cardigans"]],
    ["Bottoms", ["Jeans", "Trousers", "Cargo Trousers", "Joggers", "Shorts"]],
    ["Co-ords & Sets", ["Tracksuits", "Casual Co-ords", "Tailored Sets", "Knitwear Sets", "Denim Sets", "Matching Sets"]],
  ]);
  const children = config.categories.flatMap((item) => item.subcategories);
  assert.equal(children.length, 25);
  assert.equal(new Set(children.map((item) => item.id)).size, 25);
  assert.equal(new Set(children.map((item) => `${item.parentId}/${item.slug}`)).size, 25);
  assert.ok(children.every((child) => config.categories.some((parent) => parent.id === child.parentId)));
  assert.equal(config.frozen, true);
  assert.equal(config.status, "frozen");
  assert.equal(taxonomy.isCatalogTaxonomyFrozen("candidate"), false);
  assert.equal(taxonomy.isCatalogTaxonomyFrozen("frozen"), true);
});

test("existing puffer slug stays stable while ambiguous historical classes remain legacy-only", () => {
  assert.equal(taxonomy.catalogSubcategories.outerwear.find((item) => item.id === "outerwear.puffers")?.value, "puffers");
  for (const [parent, legacy] of [["tops", "sweaters"], ["tops", "knitwear"], ["co-ords-sets", "trouser-sets"], ["co-ords-sets", "shorts-sets"]]) {
    assert.equal(taxonomy.isKnownCatalogClassification(parent, legacy), true);
    assert.equal(taxonomy.isValidCatalogClassification(parent, legacy), false);
    assert.equal(taxonomy.canUpdateCatalogClassification({ category: parent, subcategory: legacy }, { category: parent, subcategory: legacy }), true);
  }
});

test("all observed production categories remain readable and their legacy SEO routes remain available", () => {
  const productionPairs = [
    ["bottoms", "jeans"], ["bottoms", "shorts"], ["bottoms", "trousers"],
    ["co-ords-sets", "shorts-sets"], ["co-ords-sets", "trouser-sets"],
    ["outerwear", "coats"], ["outerwear", "gilets"], ["outerwear", "jackets"], ["outerwear", "puffers"],
    ["tops", "hoodies"], ["tops", "knitwear"], ["tops", "shirts"], ["tops", "sweaters"],
    ["tops", "sweatshirts"], ["tops", "t-shirts"],
  ];
  for (const [parent, child] of productionPairs) {
    assert.equal(taxonomy.isKnownCatalogClassification(parent, child), true, `${parent}/${child}`);
    assert.ok(taxonomy.getCatalogSeoSubcategory(parent, child));
    assert.equal(taxonomy.catalogSeoSubcategoryPath(parent, child), `/category/${parent}/${child}`);
  }
  assert.equal(taxonomy.catalogLegacySubcategories.tops.find((item) => item.value === "knitwear")?.label, "Knitwear");
  assert.equal(taxonomy.getCatalogSeoSubcategory("tops", "knitwear")?.label, "Knitwear");
  assert.ok(taxonomy.getCatalogSeoSubcategory("tops", "cardigans"));
  assert.ok(taxonomy.getCatalogSeoSubcategory("co-ords-sets", "denim-sets"));
});

test("all known category URLs remain available when empty while public filters hide zero-count classes", () => {
  const route = read("app/category/[slug]/[subcategory]/page.tsx");
  assert.match(route, /if \(!config \|\| !parent\) notFound\(\)/);
  assert.match(route, /if \(page > 1 && page > totalPages\) notFound\(\)/);
  assert.doesNotMatch(route, /subcategoryProductCount === 0 \|\| totalProducts === 0/);
  assert.match(route, /shouldNoindex = productCount !== null && productCount < 5/);
  assert.match(route, /className="category-empty">No products found for this filter\./);

  const emptyIds = new Set([
    "outerwear.coats",
    "co-ords-sets.tailored-sets",
    "co-ords-sets.knitwear-sets",
    "co-ords-sets.denim-sets",
  ]);
  const counts = config.categories.flatMap((parent) => parent.subcategories.map((child) => ({
    category: parent.id,
    subcategory: child.slug,
    count: emptyIds.has(child.id) ? 0 : child.id === "co-ords-sets.matching-sets" ? 2 : 1,
  })));

  for (const parent of config.categories) {
    for (const child of parent.subcategories) {
      assert.ok(taxonomy.getCatalogSeoSubcategory(parent.id, child.slug), `${parent.id}/${child.slug} remains a known URL`);
      assert.equal(taxonomy.catalogSeoSubcategoryPath(parent.id, child.slug), `/category/${parent.id}/${child.slug}`);
    }
  }

  const visible = config.categories.flatMap((parent) => taxonomy.availableCatalogSubcategories(parent.id, counts));
  assert.equal(visible.length, 21);
  assert.equal(visible.some((item) => item.id === "co-ords-sets.matching-sets"), true);
  assert.equal(visible.some((item) => emptyIds.has(item.id)), false);

  const restoredCounts = counts.map((row) => row.category === "outerwear" && row.subcategory === "coats" ? { ...row, count: 1 } : row);
  assert.equal(taxonomy.availableCatalogSubcategories("outerwear", restoredCounts).some((item) => item.id === "outerwear.coats"), true);
  const emptiedCounts = restoredCounts.map((row) => row.category === "outerwear" && row.subcategory === "coats" ? { ...row, count: 0 } : row);
  assert.equal(taxonomy.availableCatalogSubcategories("outerwear", emptiedCounts).some((item) => item.id === "outerwear.coats"), false);
});
