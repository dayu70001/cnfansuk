import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { getCustomerPurchaseSizes, normalizeSizeLabel, resolveAvailableSizeMatch } from "../lib/productSizes.ts";
import { getSizeChartGlossary, resolveSizeGlossaryGroup } from "../lib/sizeChartGlossary.ts";

test("V1.4 dynamic supplier sizes cover S/M/L/XL, 1/2/3/4, 46/48/50/52, 28-32, One Size & legacy M-XXL", () => {
  assert.deepEqual(getCustomerPurchaseSizes("tops", ["S", "M", "L", "XL"]), ["S", "M", "L", "XL"]);
  assert.deepEqual(getCustomerPurchaseSizes("outerwear", ["1", "2", "3", "4"]), ["1", "2", "3", "4"]);
  assert.deepEqual(getCustomerPurchaseSizes("outerwear", ["46", "48", "50", "52"]), ["46", "48", "50", "52"]);
  assert.deepEqual(getCustomerPurchaseSizes("bottoms", ["28", "29", "30", "31", "32"]), ["28", "29", "30", "31", "32"]);
  assert.deepEqual(getCustomerPurchaseSizes("accessories", ["One Size"]), ["One Size"]);
  assert.equal(normalizeSizeLabel("ONESIZE"), "One Size");
  assert.equal(normalizeSizeLabel("Free Size"), "One Size");
  assert.equal(normalizeSizeLabel("均码"), "One Size");
  assert.equal(resolveAvailableSizeMatch("48", ["46", "48", "50", "52"]), "48");
  assert.equal(resolveAvailableSizeMatch("M", ["46", "48", "50", "52"]), null);
  assert.equal(resolveAvailableSizeMatch("one size", ["One Size"]), "One Size");
  assert.deepEqual(getCustomerPurchaseSizes("tops", ["M", "L", "XL", "XXL"]), ["M", "L", "XL", "XXL"]);
});

test("V1.4 size chart glossary matches Taxonomy 2.0 categories (Tops / Bottoms / Sets / General)", () => {
  assert.equal(resolveSizeGlossaryGroup("outerwear", "jackets"), "tops");
  assert.equal(resolveSizeGlossaryGroup("tops", "shirts"), "tops");
  assert.equal(resolveSizeGlossaryGroup("bottoms", "shorts"), "bottoms");
  assert.equal(resolveSizeGlossaryGroup("bottoms", "jeans"), "bottoms");
  assert.equal(resolveSizeGlossaryGroup("co-ords-sets", "tracksuits"), "sets");
  assert.equal(resolveSizeGlossaryGroup("accessories", "caps"), "general");

  const tops = getSizeChartGlossary("tops", "jumpers");
  assert.equal(tops.sections.length, 1);
  assert.deepEqual(tops.sections[0].rows.map((r) => r.en), [
    "Size",
    "Garment Length",
    "Chest Measurement",
    "Shoulder Width",
    "Sleeve Length",
  ]);
  assert.equal(tops.toleranceNote, undefined);

  const bottoms = getSizeChartGlossary("bottoms", "jeans");
  assert.deepEqual(bottoms.sections[0].rows.map((r) => r.en), [
    "Size",
    "Waist Measurement",
    "Hip Measurement",
    "Trouser Length",
    "Leg Opening Width",
    "Rise",
  ]);

  const sets = getSizeChartGlossary("co-ords-sets", "matching-sets");
  assert.equal(sets.sections.length, 2);
  assert.equal(sets.sections[0].heading, "Top");
  assert.equal(sets.sections[1].heading, "Trousers");

  // V1.6.2 per-chart extracted glossary & tolerance note overrides generic fallback
  const chanelDynamic = getSizeChartGlossary("tops", "jumpers", [
    {
      mediaGroup: "size_chart",
      mediaType: "image",
      position: 0,
      url: "https://img.cnfans.co.uk/catalog/media/size-chart/test.jpg",
      meta: {
        glossaryRows: [
          { zh: "尺码", en: "Size" },
          { zh: "衣长", en: "Garment Length" },
          { zh: "胸围", en: "Chest Measurement" },
          { zh: "肩宽", en: "Shoulder Width" },
          { zh: "袖长", en: "Sleeve Length" },
          { zh: "成衣克重", en: "Garment Weight" },
        ],
        toleranceNote: "Please allow a 1–3 cm difference due to manual measurement.",
      },
    },
  ]);
  assert.deepEqual(chanelDynamic.sections[0].rows.map((r) => r.en), [
    "Size",
    "Garment Length",
    "Chest Measurement",
    "Shoulder Width",
    "Sleeve Length",
    "Garment Weight",
  ]);
  assert.equal(chanelDynamic.toleranceNote, "Please allow a 1–3 cm difference due to manual measurement.");

  // Chart without tolerance note must NOT emit 1–3 cm
  const lvNoTolerance = getSizeChartGlossary("tops", "sweatshirts", [
    {
      mediaGroup: "size_chart",
      mediaType: "image",
      position: 0,
      url: "https://img.cnfans.co.uk/catalog/media/size-chart/lv.webp",
      meta: {
        glossaryRows: [
          { zh: "尺码", en: "Size" },
          { zh: "衣长", en: "Garment Length" },
          { zh: "胸围", en: "Chest Measurement" },
          { zh: "成衣克重", en: "Garment Weight" },
        ],
        toleranceNote: "",
      },
    },
  ]);
  assert.equal(lvNoTolerance.toleranceNote, undefined);
});

test("V1.5 D1 migration 0029 applies cleanly on legacy schema and uses indexed plans with zero full scans", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_code TEXT UNIQUE NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT,
      description TEXT,
      category TEXT NOT NULL,
      subcategory TEXT,
      brand TEXT,
      price_gbp REAL NOT NULL,
      price_eur REAL,
      price_usd REAL,
      currency TEXT NOT NULL DEFAULT 'GBP',
      status TEXT NOT NULL DEFAULT 'active',
      sort_order INTEGER NOT NULL DEFAULT 0,
      source_url TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO products (product_code, slug, title, category, price_gbp)
    VALUES ('CF-LEGACY-1', 'legacy-hoodie', 'Legacy Black Hoodie', 'tops', 65);
  `);

  const migrationSql = readFileSync(
    new URL("../workers/catalog-api/migrations/0029_v1_4_product_multimedia_and_publish.sql", import.meta.url),
    "utf8",
  );
  db.exec(migrationSql);

  // Legacy product remains intact with empty additive defaults
  const legacy = db.prepare("SELECT product_code, specs_json, seo_description, collector_uid FROM products WHERE product_code = ?").get("CF-LEGACY-1");
  assert.equal(legacy.specs_json, "");
  assert.equal(legacy.seo_description, "");
  assert.equal(legacy.collector_uid, null);

  // Verify EXPLAIN QUERY PLAN uses covering/composite indexes with ZERO SCAN
  const presencePlan = db.prepare(`
    EXPLAIN QUERY PLAN
    SELECT DISTINCT media_group
    FROM product_media_assets
    WHERE product_code = ?
  `).all("CF-LEGACY-1").map((r) => r.detail).join(" | ");
  assert.match(presencePlan, /idx_product_media_assets_code_group_pos/);
  assert.doesNotMatch(presencePlan, /\bSCAN\b/);

  const mediaByGroupPlan = db.prepare(`
    EXPLAIN QUERY PLAN
    SELECT id, product_code, media_group, media_type, position, r2_key, url
    FROM product_media_assets
    WHERE product_code = ? AND media_group = ?
    ORDER BY position ASC, id ASC
  `).all("CF-LEGACY-1", "detail").map((r) => r.detail).join(" | ");
  assert.match(mediaByGroupPlan, /idx_product_media_assets_code_group_pos/);
  assert.doesNotMatch(mediaByGroupPlan, /TEMP B-TREE/);
  assert.doesNotMatch(mediaByGroupPlan, /\bSCAN\b/);

  const idemPlan = db.prepare(`
    EXPLAIN QUERY PLAN
    SELECT id, product_code, slug FROM products WHERE publish_idempotency_key = ?
  `).all("key-1").map((r) => r.detail).join(" | ");
  assert.match(idemPlan, /idx_products_publish_idempotency_key/);

  db.close();
});
