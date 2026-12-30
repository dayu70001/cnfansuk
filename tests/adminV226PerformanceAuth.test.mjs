import assert from "node:assert/strict";
import nodeCrypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(rootDir, "workers/catalog-api/migrations");

function createSqliteD1(db) {
  function bindValues(values) {
    return values.map((v) => (v === undefined ? null : v));
  }
  return {
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...values) {
          bound = bindValues(values);
          return stmt;
        },
        async first(col) {
          const row = db.prepare(sql).get(...bound);
          if (!row) return null;
          return col ? row[col] ?? null : row;
        },
        async all() {
          const results = db.prepare(sql).all(...bound);
          return { results, success: true, meta: {} };
        },
        async run() {
          const info = db.prepare(sql).run(...bound);
          return { success: true, meta: { changes: Number(info.changes || 0), last_row_id: Number(info.lastInsertRowid || 0) } };
        },
      };
      return stmt;
    },
    async batch(statements) {
      const results = [];
      for (const s of statements) results.push(await s.run());
      return results;
    },
  };
}

function readSource(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), "utf8");
}

function createMigratedSqlite() {
  const db = new DatabaseSync(":memory:");
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    db.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
  }
  return { db, d1: createSqliteD1(db) };
}

function loadAdminAuthWithCookies(cookieMap) {
  return loadProjectTypeScript(path.join(rootDir, "lib/adminAuth.ts"), {
    "server-only": {},
    "node:crypto": nodeCrypto,
    "next/headers": {
      cookies: async () => ({
        get: (name) => (cookieMap.has(name) ? { value: cookieMap.get(name) } : undefined),
      }),
    },
    "next/navigation": {
      redirect: (target) => {
        const err = new Error(`REDIRECT:${target}`);
        err.redirectTarget = target;
        throw err;
      },
    },
  });
}

test("V2.2.6 combined Worker session check: active, revoked read/write, D1 fail-closed, and untrusted jti rejection", async () => {
  const { db, d1 } = createMigratedSqlite();
  try {
    db.prepare(`
      INSERT INTO orders (
        id, order_number, customer_name, email, whatsapp, phone,
        country_code, country_name, address_line1, city, postcode,
        shipping_method_id, shipping_method_label, shipping_estimate, shipping_fee,
        subtotal, discount, total, currency, payment_method, payment_fee, payment_fee_rate,
        final_total, status, created_at, updated_at
      ) VALUES (
        'ord-v226-1', 'CNF-261230-2261', 'Alice Test', 'alice@example.com', '+447700900111', '+447700900111',
        'GB', 'United Kingdom', '10 Test St', 'London', 'SW1A 1AA',
        'royal-mail', 'Royal Mail Tracked', '5-8 days', 10,
        100, 0, 110, 'GBP', 'bank_transfer', 0, 0,
        110, 'pending', '2026-12-30 10:00:00', '2026-12-30 10:00:00'
      )
    `).run();

    const worker = loadProjectTypeScript(
      path.join(rootDir, "workers/catalog-api/src/index.ts"),
      { "node:crypto": nodeCrypto },
    ).default;
    const env = { DB: d1, ADMIN_TOKEN: "worker-secret-v226" };
    const ctx = { waitUntil: () => {} };

    // 1. Untrusted browser passing X-Admin-Session-Jti WITHOUT valid ADMIN_TOKEN must be rejected 401
    const spoofedRes = await worker.fetch(
      new Request("https://api.test/admin/orders?page=1&limit=10", {
        headers: { "X-Admin-Session-Jti": "validformatjti1234567890" },
      }),
      env,
      ctx,
    );
    assert.equal(spoofedRes.status, 401);

    // 2. Trusted server with active jti: returns 200 + X-Admin-Session-Verified: 1 in ONE single request
    const activeRes = await worker.fetch(
      new Request("https://api.test/admin/orders?page=1&limit=10", {
        headers: {
          Authorization: "Bearer worker-secret-v226",
          "X-Admin-Session-Jti": "activejti1234567890abcdef",
        },
      }),
      env,
      ctx,
    );
    assert.equal(activeRes.status, 200);
    assert.equal(activeRes.headers.get("X-Admin-Session-Verified"), "1");
    const activeJson = await activeRes.json();
    assert.equal(activeJson.orders.length, 1);

    // 3. Revoke a jti and verify BOTH read GET and write PATCH are rejected 401 without data leakage or mutation
    const revokedJti = "revokedjti1234567890abcdef";
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    db.prepare("INSERT INTO admin_revoked_sessions (jti, expires_at) VALUES (?, ?)").run(revokedJti, futureExp);

    const revokedReadRes = await worker.fetch(
      new Request("https://api.test/admin/orders/CNF-261230-2261", {
        headers: {
          Authorization: "Bearer worker-secret-v226",
          "X-Admin-Session-Jti": revokedJti,
        },
      }),
      env,
      ctx,
    );
    assert.equal(revokedReadRes.status, 401);
    assert.equal(revokedReadRes.headers.get("X-Admin-Session-Status"), "revoked");
    const revokedBody = await revokedReadRes.json();
    assert.equal(revokedBody.order, undefined);

    const revokedWriteRes = await worker.fetch(
      new Request("https://api.test/admin/orders/CNF-261230-2261/status", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer worker-secret-v226",
          "X-Admin-Session-Jti": revokedJti,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "cancelled" }),
      }),
      env,
      ctx,
    );
    assert.equal(revokedWriteRes.status, 401);
    assert.equal(revokedWriteRes.headers.get("X-Admin-Session-Status"), "revoked");
    const rowAfterRevokedWrite = db.prepare("SELECT status FROM orders WHERE order_number = ?").get("CNF-261230-2261");
    assert.equal(rowAfterRevokedWrite.status, "pending", "revoked session must never mutate D1");

    // 4. D1 failure during revocation check must fail closed with 503 + X-Admin-Session-Status: unavailable
    const brokenD1 = {
      prepare: () => ({
        bind: () => ({
          first: async () => { throw new Error("D1 unavailable"); },
          all: async () => { throw new Error("D1 unavailable"); },
          run: async () => { throw new Error("D1 unavailable"); },
        }),
      }),
    };
    const unavailableRes = await worker.fetch(
      new Request("https://api.test/admin/orders?page=1&limit=10", {
        headers: {
          Authorization: "Bearer worker-secret-v226",
          "X-Admin-Session-Jti": "activejti1234567890abcdef",
        },
      }),
      { DB: brokenD1, ADMIN_TOKEN: "worker-secret-v226" },
      ctx,
    );
    assert.equal(unavailableRes.status, 503);
    assert.equal(unavailableRes.headers.get("X-Admin-Session-Status"), "unavailable");

    // 5. Legacy caller (valid ADMIN_TOKEN without X-Admin-Session-Jti) remains compatible
    const legacyRes = await worker.fetch(
      new Request("https://api.test/admin/orders?page=1&limit=10", {
        headers: { Authorization: "Bearer worker-secret-v226" },
      }),
      env,
      ctx,
    );
    assert.equal(legacyRes.status, 200);
    assert.equal(legacyRes.headers.get("X-Admin-Session-Verified"), null);
  } finally {
    db.close();
  }
});

test("V2.2.6 fetchAdminWorkerWithSession performs 1 combined request (0 separate auth calls) and fails closed on revocation or fallback", async () => {
  const prevSecret = process.env.ADMIN_PASSWORD;
  const prevToken = process.env.ADMIN_TOKEN;
  const prevBase = process.env.CATALOG_API_BASE;
  const originalFetch = globalThis.fetch;

  process.env.ADMIN_PASSWORD = "v226-test-login-secret";
  process.env.ADMIN_TOKEN = "v226-test-worker-token";
  process.env.CATALOG_API_BASE = "http://worker.test";

  const cookieMap = new Map();
  const adminAuth = loadAdminAuthWithCookies(cookieMap);
  const token = adminAuth.createAdminSessionValue(process.env.ADMIN_PASSWORD, Date.now(), 3600);
  cookieMap.set(adminAuth.ADMIN_SESSION_COOKIE, token);

  const calls = [];
  try {
    // Case A: Worker supports combined auth (X-Admin-Session-Verified: 1) -> EXACTLY 1 HTTP call
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), headers: Object.fromEntries(new Headers(init?.headers).entries()) });
      return new Response(JSON.stringify({ orders: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json", "X-Admin-Session-Verified": "1" },
      });
    };
    const okRes = await adminAuth.fetchAdminWorkerWithSession("/admin/orders?page=1&limit=10");
    assert.equal(okRes.authStatus.authenticated, true);
    assert.equal(okRes.response?.status, 200);
    assert.equal(calls.length, 1, "combined auth must issue exactly 1 Worker HTTP request");
    assert.match(calls[0].url, /\/admin\/orders\?page=1&limit=10$/);
    assert.ok(calls[0].headers["x-admin-session-jti"], "must send server-verified jti header");

    // Case B: Older Worker without X-Admin-Session-Verified falls back to explicit revocation check and fails closed
    calls.length = 0;
    globalThis.fetch = async (url) => {
      const u = String(url);
      calls.push({ url: u });
      if (u.includes("/admin/sessions/revoked/")) {
        return Response.json({ revoked: true });
      }
      return Response.json({ orders: [{ id: "should-never-leak" }] });
    };
    const fallbackRevoked = await adminAuth.fetchAdminWorkerWithSession("/admin/orders?page=1&limit=10");
    assert.equal(fallbackRevoked.authStatus.authenticated, false);
    assert.equal(fallbackRevoked.authStatus.reason, "revoked");
    assert.equal(fallbackRevoked.response, null);
    assert.equal(calls.length, 2, "rolling-deploy fallback must verify revocation before returning data");

    // Case C: Locally cached revocation blocks immediately without hitting Worker
    calls.length = 0;
    const blockedLocally = await adminAuth.fetchAdminWorkerWithSession("/admin/orders?page=1&limit=10");
    assert.equal(blockedLocally.authStatus.authenticated, false);
    assert.equal(blockedLocally.authStatus.reason, "revoked");
    assert.equal(calls.length, 0);

    // Case D: Concurrent identical getAdminSessionStatus() calls single-flight deduplicate to 1 Worker call
    const freshToken = adminAuth.createAdminSessionValue(process.env.ADMIN_PASSWORD, Date.now(), 3600);
    cookieMap.set(adminAuth.ADMIN_SESSION_COOKIE, freshToken);
    let revocationCalls = 0;
    globalThis.fetch = async (url) => {
      if (String(url).includes("/admin/sessions/revoked/")) {
        revocationCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return Response.json({ revoked: false });
      }
      return Response.json({});
    };
    const [s1, s2, s3] = await Promise.all([
      adminAuth.getAdminSessionStatus(),
      adminAuth.getAdminSessionStatus(),
      adminAuth.getAdminSessionStatus(),
    ]);
    assert.equal(s1.authenticated, true);
    assert.equal(s2.authenticated, true);
    assert.equal(s3.authenticated, true);
    assert.equal(revocationCalls, 1, "concurrent checks for same jti must deduplicate to 1 remote call");
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env.ADMIN_PASSWORD; else process.env.ADMIN_PASSWORD = prevSecret;
    if (prevToken === undefined) delete process.env.ADMIN_TOKEN; else process.env.ADMIN_TOKEN = prevToken;
    if (prevBase === undefined) delete process.env.CATALOG_API_BASE; else process.env.CATALOG_API_BASE = prevBase;
  }
});

test("V2.2.6 readAdminOrderDetailV2 runs in 2 dependency waves with 0 dead gallery_count queries", async () => {
  const { db, d1 } = createMigratedSqlite();
  try {
    db.prepare(`
      INSERT INTO products (product_code, slug, title, category, subcategory, brand, price_gbp, status)
      VALUES ('CNF-LIVE-1', 'live-hoodie', 'Live Hoodie', 'tops', 'hoodies', 'BrandA', 80, 'active')
    `).run();
    db.prepare(`
      INSERT INTO orders (
        id, order_number, customer_name, email, whatsapp, phone,
        country_code, country_name, address_line1, city, postcode,
        shipping_method_id, shipping_method_label, shipping_estimate, shipping_fee,
        subtotal, discount, total, currency, payment_method, payment_fee, payment_fee_rate,
        final_total, status, created_at, updated_at
      ) VALUES (
        'ord-wave-1', 'CNF-261230-WAVE', 'Bob Wave', 'bob@example.com', '+447700900222', '+447700900222',
        'GB', 'United Kingdom', '22 Wave Rd', 'Bristol', 'BS1 4TR',
        'royal-mail', 'Royal Mail Tracked', '5-8 days', 10,
        160, 0, 170, 'GBP', 'bank_transfer', 0, 0,
        170, 'pending', '2026-12-30 10:00:00', '2026-12-30 10:00:00'
      )
    `).run();
    db.prepare(`
      INSERT INTO order_items (order_id, product_code, title, slug, product_url, image_url, size, color, quantity, unit_price, line_total, currency)
      VALUES
        ('ord-wave-1', 'CNF-LIVE-1', 'Live Hoodie', 'live-hoodie', 'https://www.cnfans.co.uk/product/live-hoodie', 'https://img.test/live.jpg', 'L', 'Black', 1, 80, 80, 'GBP'),
        ('ord-wave-1', 'CNF-DELETED-9', 'Historical Deleted Tee', 'deleted-tee', 'https://www.cnfans.co.uk/product/deleted-tee', NULL, 'M', 'White', 1, 80, 80, 'GBP')
    `).run();

    const { readAdminOrderDetailV2 } = loadProjectTypeScript(
      path.join(rootDir, "workers/catalog-api/src/adminOrdersV2.ts"),
    );

    const executedLabels = [];
    const executedSql = [];
    let currentWave = 0;
    let inFlight = 0;
    const helpers = {
      imageBaseUrl: "https://images.cnfans.co.uk",
      storefrontBaseUrl: "https://www.cnfans.co.uk",
      jsonResponse: (_req, data, status = 200) => Response.json(data, { status }),
      d1All: async (env, meta, sql, values = []) => {
        if (inFlight === 0) currentWave += 1;
        inFlight += 1;
        executedLabels.push(meta.label);
        executedSql.push(sql);
        try {
          await new Promise((r) => setTimeout(r, 15));
          return await env.DB.prepare(sql).bind(...values).all();
        } finally {
          inFlight -= 1;
        }
      },
      d1First: async (env, meta, sql, values = []) => {
        if (inFlight === 0) currentWave += 1;
        inFlight += 1;
        executedLabels.push(meta.label);
        executedSql.push(sql);
        try {
          await new Promise((r) => setTimeout(r, 15));
          return await env.DB.prepare(sql).bind(...values).first();
        } finally {
          inFlight -= 1;
        }
      },
      d1Run: async (env, _meta, sql, values = []) => env.DB.prepare(sql).bind(...values).run(),
      readBoundedJson: async (req) => req.json(),
      savedOrderLastMileCarrier: () => "",
      nextTimestamp: () => "2026-12-30 10:00:01",
      getCurrencyPrice: () => 80,
    };

    const detail = await readAdminOrderDetailV2({ DB: d1 }, "CNF-261230-WAVE", helpers);
    assert.ok(detail);
    assert.equal(detail.items.length, 2);
    assert.equal(currentWave, 2, `expected exactly 2 D1 dependency waves, got ${currentWave} (${executedLabels.join(", ")})`);
    assert.equal(
      executedSql.some((s) => /FROM\s+product_images\b|FROM\s+product_media_assets\b/i.test(s)),
      false,
      "dead gallery_count queries on product_images / product_media_assets must be removed",
    );

    const liveItem = detail.items.find((i) => i.product_code === "CNF-LIVE-1");
    const deletedItem = detail.items.find((i) => i.product_code === "CNF-DELETED-9");
    assert.equal(detail.item_meta[String(liveItem.id)].current_product_exists, true);
    assert.equal(detail.item_meta[String(liveItem.id)].category, "tops");
    assert.equal(detail.item_meta[String(liveItem.id)].subcategory, "hoodies");
    assert.equal(detail.item_meta[String(deletedItem.id)].current_product_exists, false);
    assert.equal(detail.item_meta[String(deletedItem.id)].current_product_status, null);
  } finally {
    db.close();
  }
});

test("V2.2.6 SSR order pages, CartProvider admin isolation, and 0032 index plans", () => {
  const ordersPage = readSource("app/admin/orders/page.tsx");
  const detailPage = readSource("app/admin/orders/[orderNumber]/page.tsx");
  const listClient = readSource("components/admin/AdminOrderListV2.tsx");
  const detailClient = readSource("components/admin/AdminOrderDetailV2.tsx");
  const cartProvider = readSource("components/CartProvider.tsx");
  const rootLayout = readSource("app/layout.tsx");

  assert.match(ordersPage, /loadInitialAdminOrders/);
  assert.match(detailPage, /loadInitialAdminOrderDetail/);
  assert.match(listClient, /consumedSsrKeyRef/);
  assert.match(detailClient, /consumedSsrOrderRef/);
  assert.match(cartProvider, /isAdminIsolatedRoute/);
  assert.doesNotMatch(rootLayout, /\bheaders\s*\(|\bcookies\s*\(/, "RootLayout must stay ISR-compatible without headers()/cookies()");

  const { db } = createMigratedSqlite();
  try {
    const p1 = db.prepare("EXPLAIN QUERY PLAN SELECT id FROM orders ORDER BY created_at DESC, id DESC LIMIT 10").all();
    const p2 = db.prepare("EXPLAIN QUERY PLAN SELECT id FROM orders WHERE status = 'cancelled' ORDER BY created_at DESC, id DESC LIMIT 10").all();
    const p3 = db.prepare("EXPLAIN QUERY PLAN SELECT id FROM media_assets WHERE deleted_at IS NULL AND is_archived = 0 AND upload_status = 'ready' ORDER BY created_at DESC, id ASC LIMIT 24").all();
    for (const [label, plan] of [["orders_all", p1], ["orders_status", p2], ["media_assets", p3]]) {
      const text = plan.map((r) => r.detail).join(" | ");
      assert.equal(/USE TEMP B-TREE/i.test(text), false, `${label} should not use temp B-tree: ${text}`);
    }
  } finally {
    db.close();
  }
});
