import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { loadWorker } from "./test-support/loadWorker.mjs";

const edgeCache = new Map();
globalThis.caches = {
  default: {
    async match(req) {
      const key = typeof req === "string" ? req : req.url;
      return edgeCache.get(key)?.clone() || undefined;
    },
    async put(req, res) {
      const key = typeof req === "string" ? req : req.url;
      edgeCache.set(key, res.clone());
    },
  },
};

const loaded = loadWorker();
const worker = loaded.default ?? loaded;

const BASE_PRODUCT = {
  id: 5180,
  product_code: "CNF-TEST-5180",
  slug: "dior-casual-trousers-cnf-test-5180",
  title: "Dior 2026 Autumn/Winter New Casual Trousers",
  subtitle: "Old supplier subtitle",
  description: "- Classic logo design\n- Comfortable to wear",
  category: "bottoms",
  subcategory: "joggers",
  brand: "Dior",
  price_gbp: 68,
  price_eur: 79,
  price_usd: 88,
  status: "active",
  sort_order: 10,
  source_url: "https://source.invalid/item",
  created_at: "2026-12-20 13:31:27",
  updated_at: "2026-12-20 13:31:27",
};

const MIGRATION_SQL = fs.readFileSync(
  new URL("../migrations/0024_product_content_change_events.sql", import.meta.url),
  "utf8",
);

function makeEnv({ product = { ...BASE_PRODUCT }, failBatchAtIndex = -1 } = {}) {
  edgeCache.clear();
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE products (
      id INTEGER PRIMARY KEY,
      product_code TEXT NOT NULL,
      slug TEXT NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT,
      description TEXT,
      category TEXT,
      subcategory TEXT,
      brand TEXT,
      price_gbp REAL,
      price_eur REAL,
      price_usd REAL,
      currency TEXT DEFAULT 'GBP',
      status TEXT NOT NULL DEFAULT 'active',
      sort_order INTEGER DEFAULT 0,
      source_url TEXT,
      created_at TEXT,
      updated_at TEXT
    );
    CREATE TABLE product_images (
      id INTEGER PRIMARY KEY,
      product_code TEXT NOT NULL,
      image_key TEXT,
      image_url TEXT,
      position INTEGER,
      alt TEXT
    );
    CREATE TABLE product_options (
      id INTEGER PRIMARY KEY,
      product_code TEXT NOT NULL,
      option_name TEXT,
      option_value TEXT,
      position INTEGER
    );
  `);
  db.exec(MIGRATION_SQL);
  db.prepare(`
    INSERT INTO products (
      id, product_code, slug, title, subtitle, description, category, subcategory, brand,
      price_gbp, price_eur, price_usd, status, sort_order, source_url, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    product.id,
    product.product_code,
    product.slug,
    product.title,
    product.subtitle,
    product.description,
    product.category,
    product.subcategory,
    product.brand,
    product.price_gbp,
    product.price_eur,
    product.price_usd,
    product.status,
    product.sort_order,
    product.source_url,
    product.created_at,
    product.updated_at,
  );
  db.prepare("INSERT INTO product_images VALUES (1, ?, 'products/test/01.webp', 'https://img.cnfans.co.uk/products/test/01.webp', 1, ?)").run(
    product.product_code,
    product.title,
  );
  db.prepare("INSERT INTO product_options VALUES (1, ?, 'Size', 'M', 1)").run(product.product_code);

  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async all() {
              const rows = db.prepare(sql).all(...values);
              return { results: rows, meta: { rows_read: rows.length, rows_written: 0 } };
            },
            async run() {
              const res = db.prepare(sql).run(...values);
              return { meta: { changes: Number(res.changes), rows_written: Number(res.changes) } };
            },
            _sql: sql,
            _values: values,
          };
        },
      };
    },
    async batch(statements) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((stmt, idx) => {
          if (idx === failBatchAtIndex) throw new Error("Simulated atomic batch failure");
          const res = db.prepare(stmt._sql).run(...stmt._values);
          return { meta: { changes: Number(res.changes), rows_written: Number(res.changes) } };
        });
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };

  const waitUntilPromises = [];
  const ctx = {
    waitUntil(p) {
      waitUntilPromises.push(Promise.resolve(p).catch(() => {}));
    },
  };

  return { db, env: { DB, ADMIN_TOKEN: "test-secret-token" }, ctx, waitUntilPromises, product };
}

function adminReq(pathname, init = {}, token = "test-secret-token") {
  return new Request(`https://worker.test${pathname}`, {
    ...init,
    headers: {
      ...(init.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}

test("PATCH /admin/products/by-id/:id enforces admin auth and rejects every unauthorized field", async () => {
  const { db, env, ctx, product } = makeEnv();

  const noAuth = await worker.fetch(
    adminReq(`/admin/products/by-id/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productCode: product.product_code,
        expectedTitle: product.title,
        expectedUpdatedAt: product.updated_at,
        title: "Dior Black Drawstring Joggers",
        description: "- Elasticated waistband\n- Side pockets",
      }),
    }, ""),
    env,
    ctx,
  );
  assert.equal(noAuth.status, 401);

  const forbiddenSamples = {
    id: 9999,
    slug: "hacked-slug",
    brand: "Gucci",
    category: "tops",
    subcategory: "hoodies",
    price_gbp: 1,
    price_eur: 1,
    price_usd: 1,
    images: [],
    sizes: ["S"],
    options: [],
    status: "inactive",
    sort_order: 999,
    subtitle: "Tampered subtitle",
  };
  for (const [key, value] of Object.entries(forbiddenSamples)) {
    const res = await worker.fetch(
      adminReq(`/admin/products/by-id/${product.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productCode: product.product_code,
          expectedTitle: product.title,
          expectedUpdatedAt: product.updated_at,
          title: "Dior Black Drawstring Joggers",
          description: "- Elasticated waistband\n- Side pockets",
          [key]: value,
        }),
      }),
      env,
      ctx,
    );
    assert.equal(res.status, 400, `Forbidden field "${key}" must be rejected with 400`);
  }

  const unchanged = db.prepare("SELECT * FROM products WHERE id = ?").get(product.id);
  assert.equal(unchanged.title, product.title);
  assert.equal(unchanged.description, product.description);
  db.close();
});

test("PATCH atomically updates title and description, preserves all other fields, supports idempotency and rollback", async () => {
  const { db, env, ctx, product } = makeEnv();
  const nextTitle = "Dior Black Side-Stripe Drawstring Joggers";
  const nextDesc = "- Elasticated drawstring waistband\n- Contrasting side stripe detail\n- Two side zip pockets";
  const idempotencyKey = "tfv2-test-idempotency-5180";

  const res = await worker.fetch(
    adminReq(`/admin/products/by-id/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productCode: product.product_code,
        expectedTitle: product.title,
        expectedUpdatedAt: product.updated_at,
        expectedDescription: product.description,
        title: nextTitle,
        description: nextDesc,
        idempotencyKey,
      }),
    }),
    env,
    ctx,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.changed, true);
  assert.ok(body.eventId);
  assert.deepEqual(body.updatedFields, ["title", "description"]);
  assert.equal(body.product.title, nextTitle);
  assert.equal(body.product.description, nextDesc);

  // Verify ALL protected columns remain 100% untouched
  const after = db.prepare("SELECT * FROM products WHERE id = ?").get(product.id);
  assert.equal(after.title, nextTitle);
  assert.equal(after.description, nextDesc);
  assert.notEqual(after.updated_at, product.updated_at);
  for (const col of [
    "id",
    "product_code",
    "slug",
    "subtitle",
    "category",
    "subcategory",
    "brand",
    "price_gbp",
    "price_eur",
    "price_usd",
    "status",
    "sort_order",
    "source_url",
    "created_at",
  ]) {
    assert.equal(after[col], product[col], `Column ${col} must remain untouched`);
  }

  // Verify audit/rollback snapshot saved properly
  const eventRow = db.prepare("SELECT * FROM product_content_change_events WHERE event_id = ?").get(body.eventId);
  assert.equal(eventRow.status, "applied");
  assert.equal(eventRow.old_title, product.title);
  assert.equal(eventRow.old_description, product.description);
  assert.equal(eventRow.new_title, nextTitle);
  assert.equal(eventRow.new_description, nextDesc);
  assert.equal(eventRow.idempotency_key, idempotencyKey);

  // Idempotent retry with identical key + payload returns 200 without re-updating updated_at
  const replay = await worker.fetch(
    adminReq(`/admin/products/by-id/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productCode: product.product_code,
        expectedTitle: product.title,
        expectedUpdatedAt: product.updated_at,
        expectedDescription: product.description,
        title: nextTitle,
        description: nextDesc,
        idempotencyKey,
      }),
    }),
    env,
    ctx,
  );
  assert.equal(replay.status, 200);
  const replayBody = await replay.json();
  assert.equal(replayBody.idempotentReplay, true);
  assert.equal(replayBody.changed, false);
  assert.equal(replayBody.eventId, body.eventId);
  assert.equal(db.prepare("SELECT updated_at FROM products WHERE id = ?").get(product.id).updated_at, after.updated_at);

  // Reusing same idempotencyKey with different content is rejected with 409
  const badReplay = await worker.fetch(
    adminReq(`/admin/products/by-id/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productCode: product.product_code,
        expectedTitle: product.title,
        expectedUpdatedAt: product.updated_at,
        title: "Different Title",
        description: nextDesc,
        idempotencyKey,
      }),
    }),
    env,
    ctx,
  );
  assert.equal(badReplay.status, 409);

  // Conditional rollback restores BOTH old_title and old_description
  const rb = await worker.fetch(
    adminReq(`/admin/products/by-id/${product.id}/content/rollback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId: body.eventId }),
    }),
    env,
    ctx,
  );
  assert.equal(rb.status, 200);
  const rbBody = await rb.json();
  assert.equal(rbBody.rolledBack, true);
  assert.equal(rbBody.product.title, product.title);
  assert.equal(rbBody.product.description, product.description);
  assert.equal(db.prepare("SELECT status FROM product_content_change_events WHERE event_id = ?").get(body.eventId).status, "rolled_back");
  db.close();
});

test("legacy title-only PATCH remains backward compatible and preserves description untouched", async () => {
  const { db, env, ctx, product } = makeEnv();
  const res = await worker.fetch(
    adminReq(`/admin/products/by-id/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productCode: product.product_code,
        expectedTitle: product.title,
        expectedUpdatedAt: product.updated_at,
        title: "Dior Navy Casual Joggers",
      }),
    }),
    env,
    ctx,
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.product.title, "Dior Navy Casual Joggers");
  assert.equal(body.product.description, product.description);
  assert.deepEqual(body.updatedFields, ["title"]);
  db.close();
});

test("stale expectedDescription or failed atomic batch causes zero partial update", async () => {
  // 1. Stale expectedDescription -> 409
  const env1 = makeEnv();
  const staleDesc = await worker.fetch(
    adminReq(`/admin/products/by-id/${env1.product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productCode: env1.product.product_code,
        expectedTitle: env1.product.title,
        expectedUpdatedAt: env1.product.updated_at,
        expectedDescription: "Someone else already edited description",
        title: "Dior Black Joggers",
        description: "- New bullet one\n- New bullet two",
      }),
    }),
    env1.env,
    env1.ctx,
  );
  assert.equal(staleDesc.status, 409);
  assert.equal(env1.db.prepare("SELECT title FROM products WHERE id = ?").get(env1.product.id).title, env1.product.title);
  env1.db.close();

  // 2. Atomic batch failure -> rolls back cleanly, zero partial success
  const env2 = makeEnv({ failBatchAtIndex: 2 });
  const failed = await worker.fetch(
    adminReq(`/admin/products/by-id/${env2.product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productCode: env2.product.product_code,
        expectedTitle: env2.product.title,
        expectedUpdatedAt: env2.product.updated_at,
        expectedDescription: env2.product.description,
        title: "Dior Black Joggers",
        description: "- New bullet one\n- New bullet two",
      }),
    }),
    env2.env,
    env2.ctx,
  );
  assert.equal(failed.status, 500);
  const rowAfter = env2.db.prepare("SELECT title, description, updated_at FROM products WHERE id = ?").get(env2.product.id);
  assert.equal(rowAfter.title, env2.product.title);
  assert.equal(rowAfter.description, env2.product.description);
  assert.equal(rowAfter.updated_at, env2.product.updated_at);
  assert.equal(env2.db.prepare("SELECT COUNT(*) AS n FROM product_content_change_events").get().n, 0);
  env2.db.close();
});

test("public product lookup and catalog search immediately reflect updated title and description after cache version rolls", async () => {
  const { db, env, ctx, waitUntilPromises, product } = makeEnv();

  // Warm public edge cache BEFORE update
  const beforePdp = await worker.fetch(new Request(`https://worker.test/product/${product.slug}`), env, ctx);
  await Promise.all(waitUntilPromises);
  assert.equal(beforePdp.status, 200);
  assert.equal((await beforePdp.json()).product.title, product.title);

  const beforePdpHit = await worker.fetch(new Request(`https://worker.test/product/${product.slug}`), env, ctx);
  assert.equal(beforePdpHit.headers.get("x-cnfans-cache"), "HIT");

  // Perform atomic update
  const nextTitle = "Dior Charcoal Contrast-Stripe Track Joggers";
  const nextDesc = "- Contrast side stripe panel\n- Zipped welt pockets\n- Ribbed ankle cuffs";
  const patchRes = await worker.fetch(
    adminReq(`/admin/products/by-id/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productCode: product.product_code,
        expectedTitle: product.title,
        expectedUpdatedAt: product.updated_at,
        expectedDescription: product.description,
        title: nextTitle,
        description: nextDesc,
      }),
    }),
    env,
    ctx,
  );
  assert.equal(patchRes.status, 200);

  // Public PDP endpoint must automatically miss stale cache and return new title + description
  const afterPdp = await worker.fetch(new Request(`https://worker.test/product/${product.slug}`), env, ctx);
  assert.equal(afterPdp.status, 200);
  assert.equal(afterPdp.headers.get("x-cnfans-cache"), "MISS");
  const afterData = await afterPdp.json();
  assert.equal(afterData.product.title, nextTitle);
  assert.equal(afterData.product.description, nextDesc);
  assert.equal(afterData.product.slug, product.slug);

  // Public catalog search must match BOTH new title and new description
  const searchByTitle = await worker.fetch(new Request("https://worker.test/catalog?q=Contrast-Stripe"), env, ctx);
  assert.equal(searchByTitle.status, 200);
  assert.equal((await searchByTitle.json()).products.length, 1);

  const searchByDetails = await worker.fetch(new Request("https://worker.test/catalog?q=Ribbed+ankle+cuffs"), env, ctx);
  assert.equal(searchByDetails.status, 200);
  assert.equal((await searchByDetails.json()).products.length, 1);

  db.close();
});
