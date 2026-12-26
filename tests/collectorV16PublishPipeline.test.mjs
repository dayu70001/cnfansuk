import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as productDuplicates from "../lib/productDuplicates.ts";
import * as productSizes from "../lib/productSizes.ts";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadTsCjs(absPath, overrides = {}) {
  const compiled = ts.transpileModule(readFileSync(absPath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  const dir = path.dirname(absPath);
  const localRequire = (id) => {
    if (Object.hasOwn(overrides, id)) return overrides[id];
    if (id.startsWith(".")) return require(path.resolve(dir, id));
    return require(id);
  };
  new Function("require", "module", "exports", compiled)(localRequire, mod, mod.exports);
  return mod.exports;
}

const catalogTaxonomy = loadTsCjs(path.join(rootDir, "lib", "catalogTaxonomy.ts"));
const {
  handleCollectorPublishRoutes,
  mediaAssetsForProductByGroup,
  mediaPresenceForProduct,
} = loadTsCjs(path.join(rootDir, "workers", "catalog-api", "src", "collectorPublish.ts"), {
  "../../../lib/catalogTaxonomy": catalogTaxonomy,
  "../../../lib/productDuplicates": productDuplicates,
  "../../../lib/productSizes": productSizes,
});

function createInMemoryD1(sqliteDb, { failBatch = false } = {}) {
  const wrapStmt = (sql, params = []) => ({
    sql,
    params,
    bind(...args) {
      return wrapStmt(sql, args);
    },
    async first() {
      const row = sqliteDb.prepare(sql).get(...params);
      return row === undefined ? null : row;
    },
    async all() {
      const results = sqliteDb.prepare(sql).all(...params);
      return { results };
    },
    async run() {
      return sqliteDb.prepare(sql).run(...params);
    },
  });

  return {
    prepare(sql) {
      return wrapStmt(sql);
    },
    async batch(statements) {
      if (failBatch) {
        throw new Error("Simulated D1 atomic batch failure");
      }
      sqliteDb.exec("BEGIN");
      try {
        const out = [];
        for (const stmt of statements) {
          out.push(sqliteDb.prepare(stmt.sql).run(...stmt.params));
        }
        sqliteDb.exec("COMMIT");
        return out;
      } catch (err) {
        sqliteDb.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

function createInMemoryR2() {
  const store = new Map();
  return {
    store,
    async head(key) {
      const entry = store.get(key);
      return entry ? { key, size: entry.buf.byteLength } : null;
    },
    async put(key, buf) {
      const b = Buffer.from(buf);
      store.set(key, { buf: b });
      return { key, size: b.byteLength };
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

function buildMigratedDb() {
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
      brand TEXT DEFAULT '',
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
    CREATE TABLE product_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_code TEXT NOT NULL,
      image_key TEXT NOT NULL,
      image_url TEXT,
      position INTEGER NOT NULL DEFAULT 0,
      alt TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE product_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_code TEXT NOT NULL,
      option_name TEXT NOT NULL,
      option_value TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO products (product_code, slug, title, description, category, subcategory, brand, price_gbp, price_eur, price_usd, status)
    VALUES ('CNF-HIST-001', 'historical-dior-joggers-cnf-hist-001', 'Dior Grey Monogram-Print Drawstring Joggers', 'Historical product.', 'bottoms', 'joggers', 'Dior', 45, 52, 60, 'active');
  `);
  const sql0029 = readFileSync(
    new URL("../workers/catalog-api/migrations/0029_v1_4_product_multimedia_and_publish.sql", import.meta.url),
    "utf8",
  );
  const sql0030 = readFileSync(
    new URL("../workers/catalog-api/migrations/0030_v1_6_2_media_asset_meta.sql", import.meta.url),
    "utf8",
  );
  db.exec(sql0029);
  db.exec(sql0030);
  return db;
}

const jsonResponse = (_req, body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("V1.6 Collector publish pipeline: health, preflight duplicate/SKU guard, R2 SHA-256 upload, atomic publish, idempotent retry & failure rollback", async () => {
  const sqlite = buildMigratedDb();
  const r2 = createInMemoryR2();
  let publishedCallbacks = 0;

  const env = { DB: createInMemoryD1(sqlite), PRODUCT_IMAGES: r2 };
  const deps = {
    imageBaseUrl: "https://img.cnfans.co.uk",
    jsonResponse,
    onProductPublished: () => { publishedCallbacks++; },
  };

  // 1. Health check confirms schema 0029 ready & active historical product count = 1
  const healthRes = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/health", { method: "GET" }),
    env,
    {},
    "/admin/collector/health",
    deps,
  );
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.schemaReady, true);
  assert.equal(health.activeProducts, 1);

  // 2. Historical product has all-false mediaPresence and empty group assets
  const histPresence = await mediaPresenceForProduct(env.DB, "CNF-HIST-001");
  assert.deepEqual(histPresence, {
    size_chart: false,
    detail: false,
    model: false,
    product_video: false,
    manufacturing: false,
  });
  assert.deepEqual(await mediaAssetsForProductByGroup(env.DB, "CNF-HIST-001", "detail"), []);

  // 3. Preflight catches duplicate title against active historical product
  const dupPreflightRes = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/preflight", {
      method: "POST",
      body: JSON.stringify({
        idempotencyKey: "uid-dup-test",
        title: "Dior Grey Monogram-Print Drawstring Joggers",
        categoryL1: "bottoms",
        categoryL2: "joggers",
      }),
    }),
    env,
    {},
    "/admin/collector/preflight",
    deps,
  );
  const dupPreflight = await dupPreflightRes.json();
  assert.equal(dupPreflight.ok, false);
  assert.equal(dupPreflight.duplicateTitles.length, 1);
  assert.equal(dupPreflight.duplicateTitles[0].productCode, "CNF-HIST-001");

  // 4. Upload image & video blobs with SHA-256 verification and mismatch rejection
  const imgBytes = Buffer.from("webp-image-binary-payload-v16");
  const imgSha = createHash("sha256").update(imgBytes).digest("hex");
  const badShaRes = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/media/upload", {
      method: "PUT",
      headers: {
        "Content-Type": "image/webp",
        "X-Media-Sha256": "0".repeat(64),
        "X-Media-Kind": "img",
        "X-Media-Ext": "webp",
      },
      body: imgBytes,
    }),
    env,
    {},
    "/admin/collector/media/upload",
    deps,
  );
  assert.equal(badShaRes.status, 422);

  const upImgRes = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/media/upload", {
      method: "PUT",
      headers: {
        "Content-Type": "image/webp",
        "X-Media-Sha256": imgSha,
        "X-Media-Kind": "img",
        "X-Media-Ext": "webp",
      },
      body: imgBytes,
    }),
    env,
    {},
    "/admin/collector/media/upload",
    deps,
  );
  assert.equal(upImgRes.status, 201);
  const upImg = await upImgRes.json();
  assert.equal(upImg.url, `https://img.cnfans.co.uk/catalog/media/img/${imgSha}.webp`);

  // Repeat upload deduplicates cleanly (200, deduplicated=true)
  const upImgDup = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/media/upload", {
      method: "PUT",
      headers: {
        "Content-Type": "image/webp",
        "X-Media-Sha256": imgSha,
        "X-Media-Kind": "img",
        "X-Media-Ext": "webp",
      },
      body: imgBytes,
    }),
    env,
    {},
    "/admin/collector/media/upload",
    deps,
  );
  assert.equal(upImgDup.status, 200);
  assert.equal((await upImgDup.json()).deduplicated, true);

  // 5. Missing R2 key rejected 422 BEFORE writing D1 (zero partial public product!)
  const missingR2Res = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/publish", {
      method: "POST",
      body: JSON.stringify({
        idempotencyKey: "uid-missing-r2",
        title: "Unique Prada Khaki Stone-Washed Jacket",
        description: "Stone-washed denim jacket.",
        categoryL1: "outerwear",
        categoryL2: "jackets",
        priceGbp: 55,
        priceEur: 62,
        priceUsd: 73,
        sizes: ["46", "48", "50", "52"],
        mainImages: [{ r2Key: "catalog/media/img/" + "a".repeat(64) + ".webp" }],
        mediaAssets: [],
      }),
    }),
    env,
    {},
    "/admin/collector/publish",
    deps,
  );
  assert.equal(missingR2Res.status, 422);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM products").get().n, 1);

  // 6. D1 atomic failure rolls back orphan R2 blobs & leaves 0 partial public product!
  const orphanBytes = Buffer.from("orphan-blob-should-be-cleaned");
  const orphanSha = createHash("sha256").update(orphanBytes).digest("hex");
  const orphanKey = `catalog/media/img/${orphanSha}.webp`;
  await r2.put(orphanKey, orphanBytes);
  const failingEnv = { DB: createInMemoryD1(sqlite, { failBatch: true }), PRODUCT_IMAGES: r2 };
  const failPubRes = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/publish", {
      method: "POST",
      body: JSON.stringify({
        idempotencyKey: "uid-fail-batch",
        title: "Rollback Guard Test Jacket",
        description: "Must not leave partial product.",
        categoryL1: "outerwear",
        categoryL2: "jackets",
        priceGbp: 55,
        priceEur: 62,
        priceUsd: 73,
        sizes: ["46", "48"],
        mainImages: [{ r2Key: orphanKey }],
        mediaAssets: [],
        uploadedKeys: [orphanKey],
      }),
    }),
    failingEnv,
    {},
    "/admin/collector/publish",
    deps,
  );
  assert.equal(failPubRes.status, 500);
  assert.equal(await r2.head(orphanKey), null, "Newly uploaded orphan R2 blob must be cleaned on D1 failure");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM products").get().n, 1);
  assert.equal(publishedCallbacks, 0);

  // 7. Clean publish succeeds atomically, fires coalesced onProductPublished once, and strips Available Sizes
  const payload = {
    idempotencyKey: "uid-prada-v16-001",
    collectorUid: "uid-prada-v16-001",
    title: "Prada Khaki Stone-Washed Denim Jacket with Triangle Logo",
    description: "Structured khaki stone-washed denim jacket.",
    seoDescription: "Prada khaki denim jacket in sizes 46 to 52.",
    brand: "Prada",
    categoryL1: "outerwear",
    categoryL2: "jackets",
    priceGbp: 55,
    priceEur: 62,
    priceUsd: 73,
    sizes: ["46", "48", "50", "52"],
    specs: { Material: "Heavy cotton denim", "Available Sizes": "46/48/50/52" },
    mainImages: [{ r2Key: upImg.key, url: upImg.url }],
    mediaAssets: [{ category: "detail", mediaType: "image", position: 0, r2Key: upImg.key, url: upImg.url, sha256: imgSha }],
    uploadedKeys: [upImg.key],
  };
  const pubRes1 = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/publish", { method: "POST", body: JSON.stringify(payload) }),
    env,
    {},
    "/admin/collector/publish",
    deps,
  );
  assert.equal(pubRes1.status, 201);
  const pub1 = await pubRes1.json();
  assert.equal(pub1.idempotentHit, false);
  assert.equal(publishedCallbacks, 1);

  // Verify stored product row uses space-separated D1 timestamp format & sanitized specs
  const stored = sqlite.prepare("SELECT * FROM products WHERE product_code = ?").get(pub1.productCode);
  assert.match(stored.updated_at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/);
  assert.deepEqual(JSON.parse(stored.specs_json), { Material: "Heavy cotton denim" });
  const newPresence = await mediaPresenceForProduct(env.DB, pub1.productCode);
  assert.equal(newPresence.detail, true);
  assert.equal(newPresence.manufacturing, false);

  // 8. Idempotent retry returns 200 idempotentHit=true without creating duplicate row or re-triggering sitemap
  const pubRes2 = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/publish", { method: "POST", body: JSON.stringify(payload) }),
    env,
    {},
    "/admin/collector/publish",
    deps,
  );
  assert.equal(pubRes2.status, 200);
  const pub2 = await pubRes2.json();
  assert.equal(pub2.idempotentHit, true);
  assert.equal(pub2.productCode, pub1.productCode);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM products").get().n, 2);
  assert.equal(publishedCallbacks, 1);

  // 9. Duplicate title from a DIFFERENT collector item is blocked with 409 Conflict
  const dupTitleRes = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/publish", {
      method: "POST",
      body: JSON.stringify({ ...payload, idempotencyKey: "uid-different-item", collectorUid: "uid-different-item" }),
    }),
    env,
    {},
    "/admin/collector/publish",
    deps,
  );
  assert.equal(dupTitleRes.status, 409);
  assert.equal((await dupTitleRes.json()).code, "DUPLICATE_TITLE_CONFLICT");

  // 10. V1.6.2 In-place collector product update preserves id, slug, productCode, prices, sizes, category & created_at,
  //     updates title/multi-paragraph description/specs/mediaAssets+meta, and blocks historical products (403)
  const patchHist = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/products/CNF-HIST-001", {
      method: "PATCH",
      body: JSON.stringify({ title: "Should Be Blocked", description: "Blocked" }),
    }),
    env,
    {},
    "/admin/collector/products/CNF-HIST-001",
    deps,
  );
  assert.equal(patchHist.status, 403);
  assert.equal((await patchHist.json()).code, "HISTORICAL_PRODUCT_PROTECTED");

  const patchOk = await handleCollectorPublishRoutes(
    new Request(`https://api.test/admin/collector/products/${pub1.productCode}`, {
      method: "PATCH",
      body: JSON.stringify({
        collectorUid: payload.collectorUid,
        title: "Prada Triangle Logo Denim Jacket",
        description: "First clean paragraph.\n\nSecond clean paragraph.",
        seoDescription: "Prada triangle logo denim jacket.",
        specs: { Material: "Stone-washed heavy denim", Colour: "Khaki", Fit: "Regular" },
        mediaAssets: [
          {
            category: "size_chart",
            mediaType: "image",
            position: 0,
            r2Key: upImg.key,
            url: upImg.url,
            sha256: imgSha,
            width: 1080,
            height: 1440,
            meta: {
              glossaryRows: [{ zh: "尺码", en: "Size" }, { zh: "胸围", en: "Chest Measurement" }],
              toleranceNote: "Please allow a 1–3 cm difference due to manual measurement.",
            },
          },
        ],
      }),
    }),
    env,
    {},
    `/admin/collector/products/${pub1.productCode}`,
    deps,
  );
  assert.equal(patchOk.status, 200);
  const patchedBody = await patchOk.json();
  assert.equal(patchedBody.updatedInPlace, true);
  assert.equal(patchedBody.slug, pub1.slug, "Slug MUST remain unchanged after title repair!");
  assert.equal(patchedBody.productCode, pub1.productCode);

  const afterPatch = sqlite.prepare("SELECT * FROM products WHERE product_code = ?").get(pub1.productCode);
  assert.equal(afterPatch.id, stored.id);
  assert.equal(afterPatch.slug, stored.slug);
  assert.equal(afterPatch.price_gbp, stored.price_gbp);
  assert.equal(afterPatch.created_at, stored.created_at);
  assert.equal(afterPatch.title, "Prada Triangle Logo Denim Jacket");
  assert.equal(afterPatch.description, "First clean paragraph.\n\nSecond clean paragraph.");
  const chartRow = sqlite.prepare("SELECT meta_json FROM product_media_assets WHERE product_code = ? AND media_group = 'size_chart'").get(pub1.productCode);
  const parsedChartMeta = JSON.parse(chartRow.meta_json);
  assert.equal(parsedChartMeta.toleranceNote, "Please allow a 1–3 cm difference due to manual measurement.");

  // Historical product remains 100% untouched!
  const histAfter = sqlite.prepare("SELECT * FROM products WHERE product_code = 'CNF-HIST-001'").get();
  assert.equal(histAfter.title, "Dior Grey Monogram-Print Drawstring Joggers");
  assert.equal(histAfter.price_gbp, 45);
  sqlite.close();
});
