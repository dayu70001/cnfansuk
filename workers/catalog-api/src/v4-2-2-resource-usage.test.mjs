import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { loadWorker } from "./test-support/loadWorker.mjs";

const sharedEdgeStore = new Map();
globalThis.caches = {
  default: {
    async match(req) {
      const key = typeof req === "string" ? req : req.url;
      const hit = sharedEdgeStore.get(key);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      const key = typeof req === "string" ? req : req.url;
      sharedEdgeStore.set(key, res.clone());
    },
  },
};

const workerModule = loadWorker();
const worker = workerModule.default ?? workerModule;
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(currentDir, "../migrations");

function createCountingSqliteD1(db) {
  const queryLog = [];
  function runStmt(sql, params) {
    queryLog.push({ sql, params });
    const stmt = db.prepare(sql);
    const trimmed = sql.trim().toUpperCase();
    const returnsRows = trimmed.startsWith("SELECT")
      || trimmed.startsWith("WITH")
      || trimmed.startsWith("PRAGMA")
      || /\bRETURNING\b/i.test(sql);
    if (returnsRows) {
      const results = stmt.all(...params);
      return { results, meta: { rows_read: results.length, rows_written: 0, changes: 0 } };
    }
    const info = stmt.run(...params);
    return { results: [], meta: { rows_read: 0, rows_written: Number(info.changes || 0), changes: Number(info.changes || 0) } };
  }

  return {
    queryLog,
    DB: {
      prepare(sql) {
        return {
          _sql: sql,
          _params: [],
          bind(...values) {
            return {
              _sql: sql,
              _params: values,
              async all() { return runStmt(sql, values); },
              async first() { return runStmt(sql, values).results[0] ?? null; },
              async run() { return runStmt(sql, values); },
            };
          },
          async all() { return runStmt(sql, []); },
          async first() { return runStmt(sql, []).results[0] ?? null; },
          async run() { return runStmt(sql, []); },
        };
      },
      async batch(statements) {
        db.exec("BEGIN");
        try {
          const out = statements.map((s) => runStmt(s._sql, s._params || []));
          db.exec("COMMIT");
          return out;
        } catch (err) {
          db.exec("ROLLBACK");
          throw err;
        }
      },
    },
  };
}

function buildFullEnv() {
  const db = new DatabaseSync(":memory:");
  for (const f of fs.readdirSync(migrationsDir).filter((x) => x.endsWith(".sql")).sort()) {
    db.exec(fs.readFileSync(path.join(migrationsDir, f), "utf8"));
  }
  const { DB, queryLog } = createCountingSqliteD1(db);
  const r2 = new Map();
  sharedEdgeStore.clear();
  const edgeStore = sharedEdgeStore;
  const pendingPromises = [];
  return {
    db,
    queryLog,
    r2,
    edgeStore,
    env: {
      DB,
      ADMIN_TOKEN: "v422-admin-token",
      PRODUCT_IMAGES: {
        async get(key) {
          const item = r2.get(key);
          if (!item) return null;
          return { etag: item.etag, size: Buffer.byteLength(item.body, "utf8"), async text() { return item.body; } };
        },
        async put(key, body) {
          const etag = `etag-${Date.now()}-${Math.random()}`;
          r2.set(key, { body: String(body), etag });
          return { etag };
        },
      },
    },
    ctx: {
      waitUntil(p) { pendingPromises.push(Promise.resolve(p)); },
      async flush() { await Promise.all(pendingPromises.splice(0)); },
    },
  };
}

test("AUD-012: Sitemap proactively refreshes at >20h idle and rejects expired >24h edge-cached snapshots", async () => {
  const { db, env, ctx, edgeStore } = buildFullEnv();
  try {
    db.prepare(`
      INSERT INTO products (product_code, slug, title, brand, category, subcategory, price_gbp, status, updated_at)
      VALUES ('CNF-SM-1', 'sm-jacket-1', 'SM Jacket 1', 'Brand', 'outerwear', 'jackets', 80, 'active', '2026-12-20 10:00:00.000')
    `).run();

    const manifest = "a".repeat(64);
    const res1 = await worker.fetch(new Request(`https://worker.test/sitemap-snapshot?manifest=${manifest}`), env, ctx);
    await ctx.flush();
    assert.equal(res1.status, 200);
    const snap1 = await res1.json();
    assert.equal(snap1.delivery, "fresh");

    // 21 hours later (still clean, no product edits): Cron proactively rebuilds before 24h expiry!
    const nowPlus21h = Date.parse(snap1.generatedAt) + 21 * 3600 * 1000;
    const cronResult = await workerModule.maybeRefreshDirtySitemapSnapshot(env, nowPlus21h);
    assert.equal(cronResult.status, "rebuilt");

    // Inject an expired (25h old) snapshot directly into edge cache and verify handleSitemapSnapshot refuses it
    for (const [k, resp] of edgeStore.entries()) {
      const oldPayload = await resp.clone().json();
      oldPayload.generatedAt = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
      edgeStore.set(k, Response.json(oldPayload));
    }
    const res2 = await worker.fetch(new Request(`https://worker.test/sitemap-snapshot?manifest=${manifest}`), env, ctx);
    assert.equal(res2.status, 200);
    const snap2 = await res2.json();
    assert.ok(Date.now() - Date.parse(snap2.generatedAt) < 60_000, "Expired edge cache must NOT be served");
  } finally {
    db.close();
  }
});

test("AUD-019 & migration 0028: publicMediaQuery executes 1 single batched SQL query (no N+1) and client_sha256 uses index", async () => {
  const { db, env, ctx, queryLog } = buildFullEnv();
  try {
    db.prepare(`
      INSERT INTO products (product_code, slug, title, brand, category, subcategory, price_gbp, status, updated_at)
      VALUES ('CNF-PUB-1', 'pub-1', 'Pub 1', 'Brand', 'tops', 'hoodies', 50, 'active', '2026-12-20 10:00:00.000')
    `).run();
    db.prepare(`INSERT OR IGNORE INTO media_categories (id, name, sort_order) VALUES ('cat-product', '商品实拍', 1)`).run();
    db.prepare(`INSERT OR IGNORE INTO media_categories (id, name, sort_order) VALUES ('cat-review', '客户评价', 2)`).run();
    for (let i = 1; i <= 15; i++) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      const hex = String(i).padStart(64, "0");
      db.prepare(`
        INSERT INTO media_assets (
          id, display_name, original_filename, original_extension, original_mime_type, media_type,
          category_id, visibility, upload_status, original_key, public_key, thumbnail_key,
          sha256, client_sha256, original_bytes, is_archived
        ) VALUES (?, ?, 'a.jpg', 'jpg', 'image/jpeg', 'image', 'cat-product', 'public', 'ready', ?, ?, ?, ?, ?, 1024, 0)
      `).run(id, `Photo ${i}`, `orig/${id}.jpg`, `assets/${id}.webp`, `assets/${id}-thumb.webp`, hex, hex);
    }
    // Add an unapproved customer feedback asset that MUST be excluded
    const unapprovedId = "00000000-0000-4000-8000-000000000099";
    const hex99 = "9".repeat(64);
    db.prepare(`
      INSERT INTO media_assets (
        id, display_name, original_filename, original_extension, original_mime_type, media_type,
        category_id, visibility, upload_status, original_key, public_key, thumbnail_key,
        sha256, client_sha256, original_bytes, is_archived
      ) VALUES (?, 'Private chat', 'c.jpg', 'jpg', 'image/jpeg', 'image', 'cat-review', 'public', 'ready', ?, ?, ?, ?, ?, 1024, 0)
    `).run(unapprovedId, `orig/${unapprovedId}.jpg`, `assets/${unapprovedId}.webp`, `assets/${unapprovedId}-thumb.webp`, hex99, hex99);

    queryLog.length = 0;
    const res = await worker.fetch(new Request("https://worker.test/media/public-query"), env, ctx);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("Cache-Control") || "", /s-maxage=60/);
    const body = await res.json();
    assert.equal(body.assets.length, 15, "Must return 15 approved product photos and exclude unapproved feedback");
    assert.equal(queryLog.length, 1, `Expected 1 single SQL query, got ${queryLog.length}`);

    // Verify migration 0028 index is used for client_sha256 dedup
    const plan = db.prepare("EXPLAIN QUERY PLAN SELECT id FROM media_assets WHERE client_sha256 = ? AND deleted_at IS NULL")
      .all("0".repeat(63) + "1")
      .map((r) => r.detail)
      .join(" | ");
    assert.match(plan, /idx_media_assets_client_sha256/);
  } finally {
    db.close();
  }
});

test("AUD-020: admin duplicate groups use versioned Edge Cache (0 full scans on warm hit) and PK lookup for items", async () => {
  const { db, env, ctx, queryLog } = buildFullEnv();
  try {
    for (let i = 1; i <= 4; i++) {
      db.prepare(`
        INSERT INTO products (product_code, slug, title, brand, category, subcategory, price_gbp, status, updated_at)
        VALUES (?, ?, ?, 'Brand', 'tops', 'hoodies', 50, 'active', '2026-12-20 10:00:00.000')
      `).run(`CNF-DUP-${i}`, `dup-${i}`, i <= 2 ? "Shared Hoodie Title" : `Unique Hoodie ${i}`);
    }

    const headers = { Authorization: `Bearer ${env.ADMIN_TOKEN}` };
    const r1 = await worker.fetch(new Request("https://worker.test/admin/products/duplicates?page=1&limit=10", { headers }), env, ctx);
    await ctx.flush();
    assert.equal(r1.status, 200);
    const b1 = await r1.json();
    assert.equal(b1.duplicateGroupCount, 1);
    assert.equal(b1.totalProducts, 4);

    // Second request (pagination/search) should hit versioned Edge Cache without re-scanning all products
    queryLog.length = 0;
    const r2 = await worker.fetch(new Request("https://worker.test/admin/products/duplicates?page=1&limit=10&q=shared", { headers }), env, ctx);
    assert.equal(r2.status, 200);
    const b2 = await r2.json();
    assert.equal(b2.filteredGroupCount, 1);
    assert.ok(!queryLog.some((q) => /SELECT id, product_code, title FROM products/i.test(q.sql)), "Warm cache must avoid full scan");

    // Expanding a duplicate group fetches only the 2 member rows via WHERE id IN (...)
    queryLog.length = 0;
    const r3 = await worker.fetch(new Request("https://worker.test/admin/products/duplicate-items?key=shared%20hoodie%20title", { headers }), env, ctx);
    assert.equal(r3.status, 200);
    const b3 = await r3.json();
    assert.equal(b3.products.length, 2);
    assert.ok(queryLog.some((q) => /WHERE id IN \(/i.test(q.sql)), "Duplicate items must fetch by PK IN (...)");
    assert.ok(!queryLog.some((q) => /SELECT id, product_code, title FROM products/i.test(q.sql)));
  } finally {
    db.close();
  }
});

test("AUD-021: catalogCacheKey separates offset and shared Edge Cache re-applies caller-specific CORS headers", async () => {
  const { db, env, ctx } = buildFullEnv();
  try {
    for (let i = 1; i <= 5; i++) {
      db.prepare(`
        INSERT INTO products (product_code, slug, title, brand, category, subcategory, price_gbp, status, created_at, updated_at)
        VALUES (?, ?, ?, 'Brand', 'tops', 't-shirts', ?, 'active', ?, ?)
      `).run(`CNF-OFF-${i}`, `off-${i}`, `Tee ${i}`, 20 + i, `2026-12-20 10:00:0${i}.000`, `2026-12-20 10:00:0${i}.000`);
    }

    // Warm cache with SSR request (no Origin header)
    const ssrRes = await worker.fetch(new Request("https://worker.test/catalog?limit=2&offset=0"), env, ctx);
    await ctx.flush();
    assert.equal(ssrRes.status, 200);
    const ssrBody = await ssrRes.json();
    assert.equal(ssrBody.items.length, 2);

    // Browser request with Origin: https://www.cnfans.co.uk hits cache AND gets its own ACAO header!
    const browserHit = await worker.fetch(new Request("https://worker.test/catalog?limit=2&offset=0", {
      headers: { Origin: "https://www.cnfans.co.uk" },
    }), env, ctx);
    assert.equal(browserHit.status, 200);
    assert.equal(browserHit.headers.get("x-cnfans-cache"), "HIT");
    assert.equal(browserHit.headers.get("Access-Control-Allow-Origin"), "https://www.cnfans.co.uk");

    // Different offset=2 must NOT collide with offset=0!
    const offset2Res = await worker.fetch(new Request("https://worker.test/catalog?limit=2&offset=2", {
      headers: { Origin: "https://cnfans.co.uk" },
    }), env, ctx);
    await ctx.flush();
    assert.equal(offset2Res.status, 200);
    assert.equal(offset2Res.headers.get("x-cnfans-cache"), "MISS");
    assert.equal(offset2Res.headers.get("Access-Control-Allow-Origin"), "https://cnfans.co.uk");
    const offset2Body = await offset2Res.json();
    assert.notEqual(offset2Body.items[0].product_code, ssrBody.items[0].product_code);
  } finally {
    db.close();
  }
});
