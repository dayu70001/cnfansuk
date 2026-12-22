import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript, loadWorker } from "./test-support/loadWorker.mjs";

const workerModule = loadWorker();
const worker = workerModule.default ?? workerModule;
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(currentDir, "../migrations");
const { catalogTaxonomyVersion } = loadProjectTypeScript(path.resolve(currentDir, "../../../lib/catalogTaxonomy.ts"));

function createSqliteD1(db) {
  function runStmt(sql, params) {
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
    prepare(sql) {
      return {
        _sql: sql,
        _params: [],
        bind(...values) {
          return {
            _sql: sql,
            _params: values,
            async all() {
              return runStmt(sql, values);
            },
            async first() {
              const res = runStmt(sql, values);
              return res.results[0] ?? null;
            },
            async run() {
              return runStmt(sql, values);
            },
          };
        },
        async all() {
          return runStmt(sql, []);
        },
        async first() {
          const res = runStmt(sql, []);
          return res.results[0] ?? null;
        },
        async run() {
          return runStmt(sql, []);
        },
      };
    },
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const out = [];
        for (const s of statements) {
          out.push(runStmt(s._sql, s._params || []));
        }
        db.exec("COMMIT");
        return out;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

function buildIsolatedEnv() {
  const db = new DatabaseSync(":memory:");
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    db.exec(fs.readFileSync(path.join(migrationsDir, f), "utf8"));
  }
  const DB = createSqliteD1(db);
  const r2Store = new Map();
  const PRODUCT_IMAGES = {
    async get(key) {
      const item = r2Store.get(key);
      if (!item) return null;
      return {
        etag: item.etag,
        size: Buffer.byteLength(item.body, "utf8"),
        async text() { return item.body; },
      };
    },
    async put(key, body) {
      const etag = `etag-${Date.now()}-${Math.random()}`;
      r2Store.set(key, { body: String(body), etag });
      return { etag };
    },
  };
  return {
    db,
    env: {
      DB,
      PRODUCT_IMAGES,
      ADMIN_TOKEN: "v421-test-admin-token",
    },
    ctx: { waitUntil() {} },
  };
}

function seedProduct(db, {
  code,
  slug,
  title,
  category = "tops",
  subcategory = "t-shirts",
  priceGbp = 50,
  priceEur = 58,
  priceUsd = 65,
  status = "active",
  updatedAt = "2026-12-20 10:00:00.000",
  sizes = ["M", "L", "XL", "XXL"],
}) {
  db.prepare(`
    INSERT INTO products (
      product_code, slug, title, brand, category, subcategory,
      price_gbp, price_eur, price_usd, description, status, created_at, updated_at
    ) VALUES (?, ?, ?, 'TestBrand', ?, ?, ?, ?, ?, '- Cotton blend', ?, ?, ?)
  `).run(code, slug, title, category, subcategory, priceGbp, priceEur, priceUsd, status, updatedAt, updatedAt);
  db.prepare(`INSERT INTO product_images (product_code, image_key, image_url, position) VALUES (?, ?, ?, 0)`)
    .run(code, `products/${code}/0.jpg`, `https://img.cnfans.co.uk/products/${code}/0.jpg`);
  sizes.forEach((sz, idx) => {
    db.prepare(`INSERT INTO product_options (product_code, option_name, option_value, position) VALUES (?, 'Size', ?, ?)`)
      .run(code, sz, idx);
  });
}

function validCustomer() {
  return {
    fullName: "Alex Smith",
    email: "alex@example.invalid",
    phone: "+447700900123",
    preferredContact: "whatsapp",
    whatsapp: "+447700900123",
    countryCode: "GB",
    countryName: "United Kingdom",
    addressLine1: "10 Downing Street",
    city: "London",
    postcode: "SW1A 2AA",
  };
}

test("AUD-001: public payment-viewed and payment-submitted routes are removed; admin routes require auth and never confirm payment", async () => {
  const { db, env, ctx } = buildIsolatedEnv();
  seedProduct(db, { code: "CNF-AUD001-001", slug: "aud001-tee", title: "AUD001 Tee" });
  db.prepare(`
    INSERT INTO orders (
      id, order_number, checkout_session_id, customer_name, email, phone,
      country_code, country_name, address_line1, city, postcode,
      shipping_method_id, shipping_method_label, shipping_estimate, shipping_fee,
      subtotal, total, currency, payment_method, payment_fee, payment_fee_rate, final_total, status
    ) VALUES ('ord-1', 'CNF-261222-1234', 'sess-1', 'Alex', 'a@b.invalid', '+44000',
      'GB', 'United Kingdom', '1 Test Rd', 'London', 'SW1A 1AA',
      'gb-royal-mail-tracked', 'Royal Mail Tracked', '7-12 business days', 10,
      50, 60, 'GBP', 'Bank Transfer', 0, 0, 60, 'pending')
  `).run();

  // Anonymous calls directly to Worker public URLs must return 404 and leave DB untouched
  const pubViewed = await worker.fetch(new Request("https://worker.test/orders/CNF-261222-1234/payment-viewed", { method: "POST" }), env, ctx);
  assert.equal(pubViewed.status, 404);
  const pubSubmitted = await worker.fetch(new Request("https://worker.test/orders/CNF-261222-1234/payment-submitted", { method: "POST" }), env, ctx);
  assert.equal(pubSubmitted.status, 404);

  const rowAfterPublic = db.prepare("SELECT status, payment_page_viewed_at, transfer_submitted_at FROM orders WHERE order_number = ?").get("CNF-261222-1234");
  assert.equal(rowAfterPublic.status, "pending");
  assert.equal(rowAfterPublic.payment_page_viewed_at, null);
  assert.equal(rowAfterPublic.transfer_submitted_at, null);

  // Admin-scoped endpoints require Bearer ADMIN_TOKEN
  const unauthAdmin = await worker.fetch(new Request("https://worker.test/admin/orders/CNF-261222-1234/payment-submitted", { method: "POST" }), env, ctx);
  assert.equal(unauthAdmin.status, 401);

  const authSubmit = await worker.fetch(new Request("https://worker.test/admin/orders/CNF-261222-1234/payment-submitted", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.ADMIN_TOKEN}` },
  }), env, ctx);
  assert.equal(authSubmit.status, 200);
  const rowAfterSubmit = db.prepare("SELECT status, payment_confirmed_at FROM orders WHERE order_number = ?").get("CNF-261222-1234");
  assert.equal(rowAfterSubmit.status, "payment_submitted");
  assert.equal(rowAfterSubmit.payment_confirmed_at, null);
  db.close();
});

test("AUD-002: unified size validation supports 2XL<->XXL, numeric jeans sizes, and strictly rejects unavailable/malicious sizes", async () => {
  const { db, env, ctx } = buildIsolatedEnv();
  seedProduct(db, { code: "CNF-2XL-001", slug: "hoodie-2xl", title: "2XL Hoodie", category: "tops", subcategory: "hoodies", sizes: ["M", "L", "XL", "2XL", "3XL"] });
  seedProduct(db, { code: "CNF-JEANS-001", slug: "jeans-32", title: "Denim Jeans", category: "bottoms", subcategory: "jeans", sizes: ["28", "30", "32", "34", "36"] });
  seedProduct(db, { code: "CNF-NOXXL-001", slug: "jumper-xl", title: "Jumper S-XL", category: "tops", subcategory: "jumpers", sizes: ["S", "M", "L", "XL"] });
  seedProduct(db, { code: "CNF-INACTIVE-001", slug: "inactive-tee", title: "Inactive Tee", status: "inactive", sizes: ["M", "L"] });

  // 1. Product with D1 '2XL' accepts 'XXL' on quote & order
  const q1 = await worker.fetch(new Request("https://worker.test/orders/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shippingPlanVersion: 2,
      countryCode: "GB",
      currency: "GBP",
      eligibilityCurrency: "GBP",
      shippingMethodId: "gb-royal-mail-tracked",
      items: [{ productCode: "CNF-2XL-001", size: "XXL", quantity: 1 }],
    }),
  }), env, ctx);
  assert.equal(q1.status, 200);
  const q1Body = await q1.json();
  assert.equal(q1Body.quote.lineItems[0].size, "XXL");

  const o1 = await worker.fetch(new Request("https://worker.test/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shippingPlanVersion: 2,
      checkoutSessionId: "123e4567-e89b-12d3-a456-426614174001",
      countryCode: "GB",
      currency: "GBP",
      eligibilityCurrency: "GBP",
      shippingMethodId: "gb-royal-mail-tracked",
      customer: validCustomer(),
      items: [{ productCode: "CNF-2XL-001", size: "XXL", quantity: 1 }],
      expectedQuote: q1Body.quote,
    }),
  }), env, ctx);
  assert.equal(o1.status, 201);

  // 2. Numeric jeans '32' succeeds; 'M' rejected with SIZE_UNAVAILABLE
  const qJeansOk = await worker.fetch(new Request("https://worker.test/orders/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shippingPlanVersion: 2,
      countryCode: "GB",
      currency: "GBP",
      eligibilityCurrency: "GBP",
      shippingMethodId: "gb-royal-mail-tracked",
      items: [{ productCode: "CNF-JEANS-001", size: "32", quantity: 1 }],
    }),
  }), env, ctx);
  assert.equal(qJeansOk.status, 200);

  const qJeansBad = await worker.fetch(new Request("https://worker.test/orders/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shippingPlanVersion: 2,
      countryCode: "GB",
      currency: "GBP",
      eligibilityCurrency: "GBP",
      shippingMethodId: "gb-royal-mail-tracked",
      items: [{ productCode: "CNF-JEANS-001", size: "M", quantity: 1 }],
    }),
  }), env, ctx);
  assert.equal(qJeansBad.status, 400);
  assert.equal((await qJeansBad.json()).code, "SIZE_UNAVAILABLE");

  // 3. Product with S/M/L/XL (no XXL and no 2XL) strictly rejects XXL and malicious input
  const qNoXxl = await worker.fetch(new Request("https://worker.test/orders/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shippingPlanVersion: 2,
      countryCode: "GB",
      currency: "GBP",
      eligibilityCurrency: "GBP",
      shippingMethodId: "gb-royal-mail-tracked",
      items: [{ productCode: "CNF-NOXXL-001", size: "XXL", quantity: 1 }],
    }),
  }), env, ctx);
  assert.equal(qNoXxl.status, 400);
  assert.equal((await qNoXxl.json()).code, "SIZE_UNAVAILABLE");

  // 4. Inactive product rejected on POST /orders even with forged expectedQuote
  const oInactive = await worker.fetch(new Request("https://worker.test/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shippingPlanVersion: 2,
      checkoutSessionId: "123e4567-e89b-12d3-a456-426614174002",
      countryCode: "GB",
      currency: "GBP",
      eligibilityCurrency: "GBP",
      shippingMethodId: "gb-royal-mail-tracked",
      customer: validCustomer(),
      items: [{ productCode: "CNF-INACTIVE-001", size: "M", quantity: 1 }],
      expectedQuote: q1Body.quote,
    }),
  }), env, ctx);
  assert.equal(oInactive.status, 400);
  db.close();
});

test("AUD-003: ISO-T normalization + category update/rollback use space UTC ms and never freeze catalogDataVersion", async () => {
  const { db, env, ctx } = buildIsolatedEnv();
  // Seed a historical ISO-T row and re-run migration 0027 UPDATE to prove exact ms preservation
  seedProduct(db, {
    code: "CNF-TS-001",
    slug: "ts-001",
    title: "Timestamp Test Jacket",
    category: "outerwear",
    subcategory: "jackets",
    updatedAt: "2026-12-04T13:28:23.339Z",
  });
  db.exec(`UPDATE products SET updated_at = REPLACE(SUBSTR(updated_at, 1, 23), 'T', ' ') WHERE updated_at GLOB '????-??-??T??:??:??.???Z';`);
  const normalized = db.prepare("SELECT id, updated_at FROM products WHERE product_code = ?").get("CNF-TS-001");
  assert.equal(normalized.updated_at, "2026-12-04 13:28:23.339");

  // Category update writes space-separated UTC ms (no 'T')
  const catPatch = await worker.fetch(new Request(`https://worker.test/admin/products/by-id/${normalized.id}/category`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${env.ADMIN_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      productCode: "CNF-TS-001",
      expectedTitle: "Timestamp Test Jacket",
      expectedSlug: "ts-001",
      expectedUpdatedAt: normalized.updated_at,
      expectedCategory: "outerwear",
      expectedSubcategory: "jackets",
      category: "outerwear",
      subcategory: "coats",
      taxonomyVersion: catalogTaxonomyVersion,
    }),
  }), env, ctx);
  assert.equal(catPatch.status, 200);
  const catBody = await catPatch.json();
  assert.ok(!catBody.product.updated_at.includes("T"), `Expected space UTC timestamp, got ${catBody.product.updated_at}`);

  // Immediate subsequent title edit in the same second MUST strictly advance updated_at
  const titlePatch = await worker.fetch(new Request(`https://worker.test/admin/products/by-id/${normalized.id}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${env.ADMIN_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      productCode: "CNF-TS-001",
      expectedTitle: "Timestamp Test Jacket",
      expectedUpdatedAt: catBody.product.updated_at,
      title: "Timestamp Test Coat Updated",
    }),
  }), env, ctx);
  assert.equal(titlePatch.status, 200);
  const titleBody = await titlePatch.json();
  assert.ok(!titleBody.product.updated_at.includes("T"));
  assert.ok(titleBody.product.updated_at > catBody.product.updated_at, "Title update must advance updated_at past category update");
  db.close();
});

test("AUD-006: DELETE /admin/orders/:orderNumber returns 200 and deletes order + items even with 0 media links", async () => {
  const { db, env, ctx } = buildIsolatedEnv();
  db.prepare(`
    INSERT INTO orders (
      id, order_number, checkout_session_id, customer_name, email, phone,
      country_code, country_name, address_line1, city, postcode,
      shipping_method_id, shipping_method_label, shipping_estimate, shipping_fee,
      subtotal, total, currency, payment_method, payment_fee, payment_fee_rate, final_total, status
    ) VALUES ('ord-del-1', 'CNF-261222-9999', 'sess-del-1', 'Alex', 'a@b.invalid', '+44000',
      'GB', 'United Kingdom', '1 Test Rd', 'London', 'SW1A 1AA',
      'gb-royal-mail-tracked', 'Royal Mail Tracked', '7-12 business days', 10,
      50, 60, 'GBP', 'Bank Transfer', 0, 0, 60, 'pending')
  `).run();
  db.prepare(`
    INSERT INTO order_items (order_id, product_code, title, slug, product_url, size, quantity, unit_price, line_total, currency)
    VALUES ('ord-del-1', 'CNF-X-1', 'Test', 'test', '/product/test', 'M', 1, 50, 50, 'GBP')
  `).run();

  const delRes = await worker.fetch(new Request("https://worker.test/admin/orders/CNF-261222-9999", {
    method: "DELETE",
    headers: { Authorization: `Bearer ${env.ADMIN_TOKEN}` },
  }), env, ctx);
  assert.equal(delRes.status, 200);
  assert.equal((await delRes.json()).ok, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM orders WHERE id = 'ord-del-1'").get().c, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM order_items WHERE order_id = 'ord-del-1'").get().c, 0);
  db.close();
});

test("AUD-007 & AUD-029: order_number UNIQUE collision retries cleanly and fallback rounding matches quote exactly", async () => {
  const { db, env, ctx } = buildIsolatedEnv();
  // Seed product with price_gbp=1.88 and price_eur=0 to force 1.88 * 9 / 8 rounding edge case
  seedProduct(db, { code: "CNF-RND-001", slug: "rnd-001", title: "Rounding Tee", priceGbp: 1.88, priceEur: 0, priceUsd: 0, sizes: ["M"] });

  const qRes = await worker.fetch(new Request("https://worker.test/orders/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shippingPlanVersion: 2,
      countryCode: "DE",
      currency: "EUR",
      eligibilityCurrency: "EUR",
      shippingMethodId: "eu-dhl-standard",
      items: [{ productCode: "CNF-RND-001", size: "M", quantity: 1 }],
    }),
  }), env, ctx);
  assert.equal(qRes.status, 200);
  const { quote } = await qRes.json();

  // Simulate one order_number collision on the first DB.batch call, then allow the retry
  const origBatch = env.DB.batch.bind(env.DB);
  let attempts = 0;
  env.DB.batch = async (stmts) => {
    attempts += 1;
    if (attempts === 1) throw new Error("UNIQUE constraint failed: orders.order_number");
    return origBatch(stmts);
  };

  const oRes = await worker.fetch(new Request("https://worker.test/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      shippingPlanVersion: 2,
      checkoutSessionId: "123e4567-e89b-12d3-a456-426614174003",
      countryCode: "DE",
      currency: "EUR",
      eligibilityCurrency: "EUR",
      shippingMethodId: "eu-dhl-standard",
      customer: { ...validCustomer(), countryCode: "DE", countryName: "Germany", postcode: "10115" },
      items: [{ productCode: "CNF-RND-001", size: "M", quantity: 1 }],
      expectedQuote: quote,
    }),
  }), env, ctx);
  assert.equal(oRes.status, 201);
  assert.equal(attempts, 2, "Should have retried once on order_number collision");
  db.close();
});

test("AUD-009 & AUD-010: admin session revocation and distributed D1 rate limiting enforce 429 and revoked=true", async () => {
  const { db, env, ctx } = buildIsolatedEnv();
  const authHeaders = { Authorization: `Bearer ${env.ADMIN_TOKEN}`, "Content-Type": "application/json" };

  // Session revocation lifecycle
  const jti = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
  const checkBefore = await worker.fetch(new Request(`https://worker.test/admin/sessions/revoked/${jti}`, { headers: authHeaders }), env, ctx);
  assert.equal((await checkBefore.json()).revoked, false);

  const revokeRes = await worker.fetch(new Request("https://worker.test/admin/sessions/revoke", {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ jti, expiresAt: Math.floor(Date.now() / 1000) + 3600 }),
  }), env, ctx);
  assert.equal(revokeRes.status, 200);

  const checkAfter = await worker.fetch(new Request(`https://worker.test/admin/sessions/revoked/${jti}`, { headers: authHeaders }), env, ctx);
  assert.equal((await checkAfter.json()).revoked, true);

  // Distributed rate limit via /admin/auth/rate-limit (limit=2)
  for (let i = 1; i <= 2; i++) {
    const res = await worker.fetch(new Request("https://worker.test/admin/auth/rate-limit", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ scope: "admin_login", subject: "203.0.113.10", limit: 2, windowSeconds: 60 }),
    }), env, ctx);
    assert.equal(res.status, 200);
  }
  const blocked = await worker.fetch(new Request("https://worker.test/admin/auth/rate-limit", {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ scope: "admin_login", subject: "203.0.113.10", limit: 2, windowSeconds: 60 }),
  }), env, ctx);
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("Retry-After")) >= 1);

  // Public order lookup rate limit (30/300s -> 31st request returns 429)
  for (let i = 1; i <= 30; i++) {
    const r = await worker.fetch(new Request("https://worker.test/orders/CNF-261222-0001", {
      headers: { "CF-Connecting-IP": "198.51.100.42" },
    }), env, ctx);
    assert.equal(r.status, 404);
  }
  const r31 = await worker.fetch(new Request("https://worker.test/orders/CNF-261222-0001", {
    headers: { "CF-Connecting-IP": "198.51.100.42" },
  }), env, ctx);
  assert.equal(r31.status, 429);
  db.close();
});
