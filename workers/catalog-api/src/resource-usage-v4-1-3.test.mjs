import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { loadWorker } from "./test-support/loadWorker.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "../../..");
const require = createRequire(import.meta.url);

// Provide an isolated in-memory Worker Edge Cache
const edgeCacheStore = new Map();
globalThis.caches = {
  default: {
    async match(request) {
      const key = typeof request === "string" ? request : request.url;
      return edgeCacheStore.get(key)?.clone() || undefined;
    },
    async put(request, response) {
      const key = typeof request === "string" ? request : request.url;
      edgeCacheStore.set(key, response.clone());
    },
  },
};

const workerModule = loadWorker({ "node:crypto": require("node:crypto") });
const worker = workerModule.default ?? workerModule;
const { maybeRefreshDirtySitemapSnapshot } = workerModule;
const MANIFEST_HASH = "c".repeat(64);
const ADMIN_TOKEN = "v413-test-admin-token";

function createSqliteD1Harness(productCount = 500) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_code TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      subtitle TEXT,
      description TEXT,
      category TEXT NOT NULL,
      subcategory TEXT,
      price_gbp REAL NOT NULL,
      compare_at_price_gbp REAL,
      currency TEXT NOT NULL DEFAULT 'GBP',
      status TEXT NOT NULL DEFAULT 'draft',
      sort_order INTEGER NOT NULL DEFAULT 0,
      source_url TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      price_eur REAL,
      price_usd REAL,
      brand TEXT DEFAULT ''
    );
    CREATE TABLE product_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_code TEXT NOT NULL,
      image_key TEXT NOT NULL,
      image_url TEXT,
      position INTEGER NOT NULL DEFAULT 1,
      alt TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE product_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_code TEXT NOT NULL,
      option_name TEXT NOT NULL,
      option_value TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX idx_products_status ON products(status);
    CREATE INDEX idx_products_status_updated_at ON products(status, updated_at);
    CREATE INDEX idx_products_status_updated_id ON products(status, updated_at DESC, id DESC);
    CREATE INDEX idx_products_status_created_id ON products(status, created_at DESC, id DESC);
    CREATE INDEX idx_products_status_category_created_id ON products(status, category, created_at DESC, id DESC);
    CREATE INDEX idx_products_status_subcategory_created_id ON products(status, subcategory, created_at DESC, id DESC);
    CREATE INDEX idx_product_images_code_position_id ON product_images(product_code, position, id);
    CREATE INDEX idx_product_options_code_position_id ON product_options(product_code, position, id);
  `);
  sqlite.exec(fs.readFileSync(path.join(projectRoot, "workers/catalog-api/migrations/0024_product_content_change_events.sql"), "utf8"));
  sqlite.exec(fs.readFileSync(path.join(projectRoot, "workers/catalog-api/migrations/0025_v4_1_3_resource_usage_optimization.sql"), "utf8"));
  sqlite.exec(fs.readFileSync(path.join(projectRoot, "workers/catalog-api/migrations/0026_drop_shadowing_stats_index.sql"), "utf8"));

  const insertProd = sqlite.prepare(`
    INSERT INTO products (
      product_code, slug, title, subtitle, description, category, subcategory, brand,
      price_gbp, price_eur, price_usd, status, sort_order, source_url, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertImg = sqlite.prepare(`
    INSERT INTO product_images (product_code, image_key, image_url, position, alt)
    VALUES (?, ?, ?, 1, ?)
  `);
  const insertOpt = sqlite.prepare(`
    INSERT INTO product_options (product_code, option_name, option_value, position)
    VALUES (?, 'Size', 'M', 1)
  `);

  const categories = [
    ["outerwear", "jackets"],
    ["tops", "hoodies"],
    ["bottoms", "jeans"],
    ["co-ords-sets", "tracksuits"],
  ];
  const brands = ["Moncler", "Prada", "Gucci", "Dior", "Stone Island", "Burberry"];

  sqlite.exec("BEGIN");
  for (let i = 1; i <= productCount; i += 1) {
    const code = `CNF-V413TEST0001-${String(i).padStart(3, "0")}`;
    const [cat, sub] = categories[i % categories.length];
    const brand = brands[i % brands.length];
    const status = i <= productCount - 20 ? "active" : "inactive";
    const ts = `2026-12-20 10:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`;
    insertProd.run(
      code,
      `${brand.toLowerCase().replace(/\s+/g, "-")}-item-${i}`,
      `${brand} Everyday ${sub} #${i}`,
      "Clean subtitle",
      `- Tailored ${sub} detail`,
      cat,
      sub,
      brand,
      65 + (i % 80),
      75 + (i % 80),
      85 + (i % 80),
      status,
      i,
      `https://source.test/item/${i}`,
      ts,
      ts,
    );
    insertImg.run(code, `products/${code}/1.webp`, `https://img.cnfans.co.uk/products/${code}/1.webp`, `Item ${i}`);
    insertOpt.run(code);
  }
  sqlite.exec("COMMIT");

  const stats = {
    sqlCalls: [],
    sitemapFullQueries: 0,
    dirtyMarkWrites: 0,
    r2Gets: 0,
    r2Puts: 0,
    r2Objects: new Map(),
    waitUntilPromises: [],
  };

  function makePrepared(sql, values = []) {
    const stmt = {
      sql,
      values,
      bind(...args) {
        return makePrepared(sql, args);
      },
      async all() {
        const isSitemapFull = /FROM \(SELECT COUNT\(\*\) AS active_count FROM products/i.test(sql);
        if (isSitemapFull) stats.sitemapFullQueries += 1;
        stats.sqlCalls.push({ kind: "all", sql: sql.replace(/\s+/g, " ").trim(), values });
        const rows = sqlite.prepare(sql).all(...values);
        return { results: rows, meta: { rows_read: rows.length || 1, rows_written: 0, duration: 0.2 } };
      },
      async run() {
        if (/sitemap_refresh_state/i.test(sql) && /catalog_dirty_version \+ 1/i.test(sql)) {
          stats.dirtyMarkWrites += 1;
        }
        stats.sqlCalls.push({ kind: "run", sql: sql.replace(/\s+/g, " ").trim(), values });
        const info = sqlite.prepare(sql).run(...values);
        return { meta: { changes: Number(info.changes || 0), rows_read: 1, rows_written: Number(info.changes || 0), duration: 0.2 } };
      },
    };
    return stmt;
  }

  const DB = {
    prepare(sql) {
      return makePrepared(sql, []);
    },
    async batch(statements) {
      const out = [];
      sqlite.exec("BEGIN");
      try {
        for (const st of statements) {
          out.push(await st.run());
        }
        sqlite.exec("COMMIT");
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
      return out;
    },
  };

  const PRODUCT_IMAGES = {
    async get(key) {
      stats.r2Gets += 1;
      const stored = stats.r2Objects.get(key);
      if (!stored) return null;
      return {
        etag: stored.etag,
        size: Buffer.byteLength(stored.value),
        async text() { return stored.value; },
      };
    },
    async put(key, value, options = {}) {
      stats.r2Puts += 1;
      const current = stats.r2Objects.get(key);
      const cond = options.onlyIf || {};
      if (cond.etagMatches && current?.etag !== cond.etagMatches) return null;
      if (cond.etagDoesNotMatch === "*" && current) return null;
      const etag = `etag-${stats.r2Puts}`;
      stats.r2Objects.set(key, { value: String(value), etag });
      return { etag };
    },
  };

  const ctx = {
    waitUntil(promise) {
      stats.waitUntilPromises.push(Promise.resolve(promise));
    },
    async flush() {
      const pending = stats.waitUntilPromises.splice(0);
      await Promise.all(pending);
    },
  };

  return { sqlite, env: { DB, PRODUCT_IMAGES, ADMIN_TOKEN }, stats, ctx };
}

function adminReq(pathname, init = {}) {
  return new Request(`https://worker.test${pathname}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${ADMIN_TOKEN}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers || {}),
    },
  });
}

test("V4.1.3 P0: 100 consecutive product updates coalesce into 1 Sitemap full rebuild (>98% reduction) and preserve consistency", async () => {
  edgeCacheStore.clear();
  const { sqlite, env, stats, ctx } = createSqliteD1Harness(300);
  try {
    // 1. Seed initial Sitemap snapshot (1 build)
    const initRes = await worker.fetch(new Request(`https://worker.test/sitemap-snapshot?manifest=${MANIFEST_HASH}`), env, ctx);
    await ctx.flush();
    assert.equal(initRes.status, 200);
    const initPayload = await initRes.json();
    assert.equal(initPayload.delivery, "fresh");
    assert.equal(initPayload.totalCount, 280);
    assert.equal(stats.sitemapFullQueries, 1);

    // 2. Repeated /sitemap-snapshot read when clean hits Edge Cache: 0 full D1 scans, 0 R2 gets!
    const r2GetsBeforeCleanRead = stats.r2Gets;
    const cleanRes = await worker.fetch(new Request(`https://worker.test/sitemap-snapshot?manifest=${MANIFEST_HASH}`), env, ctx);
    await ctx.flush();
    assert.equal(cleanRes.status, 200);
    assert.equal((await cleanRes.json()).delivery, "cached");
    assert.equal(stats.sitemapFullQueries, 1, "Clean sitemap read must NOT run full-catalog D1 query");
    assert.equal(stats.r2Gets, r2GetsBeforeCleanRead, "Clean sitemap read must hit Worker Edge Cache with 0 R2 reads");

    // 3. Execute 100 consecutive product updates (98 content edits + 1 soft-delete + 1 restore)
    stats.sitemapFullQueries = 0;
    stats.r2Gets = 0;
    stats.r2Puts = 0;
    stats.dirtyMarkWrites = 0;

    for (let i = 1; i <= 98; i += 1) {
      const row = sqlite.prepare("SELECT * FROM products WHERE id = ?").get(i);
      const res = await worker.fetch(
        adminReq(`/admin/products/by-id/${i}`, {
          method: "PATCH",
          body: JSON.stringify({
            productCode: row.product_code,
            expectedTitle: row.title,
            expectedUpdatedAt: row.updated_at,
            expectedDescription: row.description,
            title: `${row.title} Updated`,
            description: `${row.description}\n- Verified V4.1.3`,
            idempotencyKey: `v413-batch-${i}`,
          }),
        }),
        env,
        ctx,
      );
      assert.equal(res.status, 200, `Update ${i} failed`);
    }

    // Soft-delete item 99
    const row99 = sqlite.prepare("SELECT * FROM products WHERE id = 99").get();
    const del99 = await worker.fetch(
      adminReq("/admin/products/by-id/99", {
        method: "DELETE",
        body: JSON.stringify({
          productCode: row99.product_code,
          expectedTitle: row99.title,
          expectedUpdatedAt: row99.updated_at,
        }),
      }),
      env,
      ctx,
    );
    assert.equal(del99.status, 200);

    // Restore inactive item 290
    const row290 = sqlite.prepare("SELECT * FROM products WHERE id = 290").get();
    const res290 = await worker.fetch(
      adminReq("/admin/products/by-id/290/restore", {
        method: "POST",
        body: JSON.stringify({
          productCode: row290.product_code,
          expectedTitle: row290.title,
          expectedUpdatedAt: row290.updated_at,
        }),
      }),
      env,
      ctx,
    );
    assert.equal(res290.status, 200);
    await ctx.flush();

    assert.equal(stats.dirtyMarkWrites, 100, "All 100 writes recorded lightweight 1-row dirty marks");
    assert.equal(stats.sitemapFullQueries, 0, "ZERO full-catalog Sitemap D1 queries during 100 consecutive writes!");
    assert.equal(stats.r2Puts, 0, "ZERO R2 PUTs during 100 consecutive writes!");

    // 4. Coalesced scheduled flush inside quiet window (<30s) waits; after quiet window (>=30s) rebuilds ONCE!
    const coalescing = await maybeRefreshDirtySitemapSnapshot(env, Date.now() + 5_000);
    assert.equal(coalescing.status, "coalescing");
    assert.equal(stats.sitemapFullQueries, 0);

    const rebuilt = await maybeRefreshDirtySitemapSnapshot(env, Date.now() + 35_000);
    assert.equal(rebuilt.status, "rebuilt");
    assert.equal(stats.sitemapFullQueries, 1, "100 writes coalesced into EXACTLY 1 full Sitemap rebuild!");
    assert.equal(stats.r2Puts, 1, "100 writes coalesced into EXACTLY 1 R2 snapshot write!");

    // Verify final Sitemap reflects soft-delete of 99 and restore of 290
    const afterRes = await worker.fetch(new Request(`https://worker.test/sitemap-snapshot?manifest=${MANIFEST_HASH}`), env, ctx);
    const afterPayload = await afterRes.json();
    assert.equal(afterPayload.delivery, "cached");
    assert.equal(afterPayload.totalCount, 280);
    assert.ok(!afterPayload.products.some((p) => p.id === 99), "Soft-deleted item 99 removed from Sitemap");
    assert.ok(afterPayload.products.some((p) => p.id === 290), "Restored item 290 included in Sitemap");

    // 5. Direct-D1 insert (bypassing Worker write routes, e.g. collector 5071) ALSO triggers coalesced refresh!
    const directInsertStamp = new Date(Date.now() + 60_000).toISOString().replace("T", " ").slice(0, 19);
    sqlite.prepare(`
      INSERT INTO products (product_code, slug, title, category, subcategory, brand, price_gbp, status, updated_at)
      VALUES ('CNF-V413DIRECT-999', 'direct-d1-item-999', 'Direct D1 Item', 'tops', 'hoodies', 'Prada', 99, 'active', ?)
    `).run(directInsertStamp);
    const directRes = await worker.fetch(new Request(`https://worker.test/sitemap-snapshot?manifest=${MANIFEST_HASH}`), env, ctx);
    const directPayload = await directRes.json();
    assert.equal(directPayload.delivery, "fresh");
    assert.equal(directPayload.totalCount, 281);
    assert.ok(directPayload.products.some((p) => p.slug === "direct-d1-item-999"));
  } finally {
    sqlite.close();
  }
});

test("V4.1.3 P0: Admin single-product lookup uses PK/UNIQUE index with 0 COUNT(*) while fuzzy search keeps full semantics", async () => {
  const { sqlite, env, stats } = createSqliteD1Harness(200);
  try {
    // 1. Direct GET /admin/products/by-id/:id
    stats.sqlCalls.length = 0;
    const byId = await worker.fetch(adminReq("/admin/products/by-id/42"), env, {});
    assert.equal(byId.status, 200);
    const byIdData = await byId.json();
    assert.equal(byIdData.product.id, 42);
    assert.equal(byIdData.product.images.length, 1);
    assert.equal(byIdData.product.options.length, 1);
    assert.ok(!stats.sqlCalls.some((c) => /COUNT\(\*\)/i.test(c.sql)), "by-id must NOT execute COUNT(*)");
    assert.ok(!stats.sqlCalls.some((c) => /LIKE/i.test(c.sql)), "by-id must NOT execute LIKE full scan");

    // 2. Direct GET /admin/products/by-code/:code
    stats.sqlCalls.length = 0;
    const byCode = await worker.fetch(adminReq("/admin/products/by-code/CNF-V413TEST0001-042"), env, {});
    assert.equal(byCode.status, 200);
    assert.equal((await byCode.json()).product.id, 42);
    assert.ok(!stats.sqlCalls.some((c) => /COUNT\(\*\)|LIKE/i.test(c.sql)));

    // 3. Auto-fast-path on GET /admin/products?status=all&q=CNF-V413TEST0001-042
    stats.sqlCalls.length = 0;
    const exactCodeSearch = await worker.fetch(adminReq("/admin/products?status=all&q=CNF-V413TEST0001-042&limit=50"), env, {});
    assert.equal(exactCodeSearch.status, 200);
    const exactData = await exactCodeSearch.json();
    assert.equal(exactData.total, 1);
    assert.equal(exactData.products[0].id, 42);
    assert.ok(!stats.sqlCalls.some((c) => /COUNT\(\*\)|LIKE/i.test(c.sql)), "Complete SKU search must use exact UNIQUE index with 0 COUNT(*)");

    // 4. Fuzzy human search still works identically
    stats.sqlCalls.length = 0;
    const fuzzy = await worker.fetch(adminReq("/admin/products?status=active&q=Moncler&limit=10"), env, {});
    assert.equal(fuzzy.status, 200);
    const fuzzyData = await fuzzy.json();
    assert.ok(fuzzyData.total > 10);
    assert.equal(fuzzyData.products.length, 10);

    // 5. EXPLAIN QUERY PLAN checks for V4.1.3 indexes (ensuring NO index shadowing on hot listing queries!)
    const planAdminAll = sqlite.prepare("EXPLAIN QUERY PLAN SELECT * FROM products ORDER BY updated_at DESC, id DESC LIMIT 24 OFFSET 0").all().map((r) => r.detail).join(" | ");
    assert.match(planAdminAll, /idx_products_updated_id/i, `Expected idx_products_updated_id, got: ${planAdminAll}`);
    assert.doesNotMatch(planAdminAll, /TEMP B-TREE/i);

    const planAdminActive = sqlite.prepare("EXPLAIN QUERY PLAN SELECT * FROM products WHERE status = 'active' ORDER BY updated_at DESC, id DESC LIMIT 24 OFFSET 0").all().map((r) => r.detail).join(" | ");
    assert.match(planAdminActive, /idx_products_status_updated_(id|at)/i, `Expected status+updated index, got: ${planAdminActive}`);
    assert.doesNotMatch(planAdminActive, /TEMP B-TREE/i);

    const planCatalogL1 = sqlite.prepare("EXPLAIN QUERY PLAN SELECT * FROM products WHERE status = 'active' AND category IN ('outerwear') ORDER BY created_at DESC, id DESC LIMIT 20 OFFSET 0").all().map((r) => r.detail).join(" | ");
    assert.match(planCatalogL1, /idx_products_status_category_created_id/i, `Expected idx_products_status_category_created_id, got: ${planCatalogL1}`);
    assert.doesNotMatch(planCatalogL1, /TEMP B-TREE/i);
  } finally {
    sqlite.close();
  }
});

test("V4.1.3 P1: catalogDataVersion executes 1 UNION ALL query and cachedCatalog reuses it without double-fetching", async () => {
  edgeCacheStore.clear();
  const { sqlite, env, stats, ctx } = createSqliteD1Harness(100);
  try {
    stats.sqlCalls.length = 0;
    const res = await worker.fetch(new Request("https://worker.test/catalog?category=outerwear&page=1&limit=20"), env, ctx);
    await ctx.flush();
    assert.equal(res.status, 200);
    const versionQueries = stats.sqlCalls.filter((c) => /UNION ALL/i.test(c.sql) && /ORDER BY updated_at DESC/i.test(c.sql));
    assert.equal(versionQueries.length, 1, "Must call catalogDataVersion ONCE per /catalog request (not twice via getCatalogStats)");
  } finally {
    sqlite.close();
  }
});
