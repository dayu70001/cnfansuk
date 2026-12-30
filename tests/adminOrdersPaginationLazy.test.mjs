import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import nodeCrypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const rootDir = path.resolve(import.meta.dirname, "..");

function readSource(relPath) {
  return fs.readFileSync(path.join(rootDir, relPath), "utf8");
}

test("Admin orders list enforces PAGE_LIMIT = 10, server-side pagination, no skipCounts, AbortController, and prefetch={false}", () => {
  const src = readSource("components/admin/AdminOrderListV2.tsx");
  assert.match(src, /const PAGE_LIMIT = 10;/, "PAGE_LIMIT must be 10");
  assert.doesNotMatch(src, /skipCounts/, "Must not send skipCounts so existing V2.2.4 Worker stays compatible without changes");
  assert.match(src, /new AbortController\(\)/, "Must abort stale requests");
  assert.match(src, /if \(nextStatus === status && page === 1\) return;/);
  assert.match(src, /if \(trimmed === appliedQuery && page === 1\) return;/);
  assert.match(src, /if \(!searchInput && !appliedQuery && page === 1\) return;/);
  assert.match(src, /if \(safePage === page\) return;/);

  for (const rel of [
    "components/admin/AdminV2Shell.tsx",
    "components/admin/AdminOrderListV2.tsx",
    "components/admin/AdminOrderDetailV2.tsx",
  ]) {
    const fileSrc = readSource(rel);
    const links = fileSrc.match(/<Link\b[\s\S]*?>/g) || [];
    assert.ok(links.length > 0);
    for (const tag of links) {
      assert.match(tag, /prefetch=\{false\}/, `${rel} must keep prefetch={false} on all Links`);
    }
  }
});

test("AdminOrderDetailV2 lazy-loads heavy modals on demand and keeps 3-row item folding", () => {
  const src = readSource("components/admin/AdminOrderDetailV2.tsx");
  assert.match(src, /dynamic\(\s*\(\) => import\("@\/components\/admin\/OrderEditModal"\)/);
  assert.match(src, /dynamic\(\s*\(\) => import\("@\/components\/admin\/OrderStructuredMediaModal"\)/);
  assert.match(src, /dynamic\(\s*\(\) => import\("@\/components\/admin\/OrderCustomerManagerModal"\)/);
  assert.match(src, /dynamic\(\s*\(\) => import\("@\/components\/admin\/OrderImageLightbox"\)/);
  assert.match(src, /useState\(3\)/, "Default collapsed row count must remain 3");
  assert.match(src, /new AbortController\(\)/);
});

test("Unmodified V2.2.4 Worker serves exact 10-order server pages with projected list fields only", async () => {
  const db = new DatabaseSync(":memory:");
  const migrationsDir = path.join(rootDir, "workers/catalog-api/migrations");
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  assert.equal(files[files.length - 1], "0031_admin_order_operations_v2.sql", "No 0032 migration should be added");
  for (const file of files) {
    db.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
  }

  for (let i = 1; i <= 25; i += 1) {
    const id = `ord-${i}`;
    const num = `CNF-261230-${String(1000 + i)}`;
    const ts = new Date(Date.parse("2026-12-30T10:00:00Z") - i * 60_000).toISOString();
    db.prepare(`
      INSERT INTO orders (
        id, order_number, created_at, updated_at, customer_name, email, phone,
        country_code, country_name, address_line1, city, postcode,
        shipping_method_id, shipping_method_label, shipping_estimate, shipping_fee, subtotal, total,
        currency, payment_method, final_total, status
      ) VALUES (?, ?, ?, ?, ?, ?, '+447700900000', 'GB', 'United Kingdom', '1 Secret Lane', 'London', 'SW1A 1AA',
        'standard', 'Royal Mail', '5-8 days', 10, 100, 110, 'GBP', 'bank_transfer', 110, 'awaiting_payment')
    `).run(id, num, ts, ts, `Customer ${i}`, `c${i}@example.test`);
    db.prepare(`
      INSERT INTO order_items (order_id, product_code, title, slug, product_url, image_url, size, color, quantity, unit_price, line_total, currency, created_at)
      VALUES (?, 'CNF-90001', 'Hoodie', 'hoodie', 'https://www.cnfans.co.uk/product/hoodie', 'https://cdn.cnfans.co.uk/h.jpg', 'L', 'Black', 1, 100, 100, 'GBP', ?)
    `).run(id, ts);
  }

  if (!globalThis.caches) {
    globalThis.caches = { default: { async match() { return undefined; }, async put() {}, async delete() { return false; } } };
  }
  const worker = loadProjectTypeScript(path.join(rootDir, "workers/catalog-api/src/index.ts"), { "node:crypto": nodeCrypto }).default;
  const d1 = {
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...v) { bound = v; return stmt; },
        async first(col) { const r = db.prepare(sql).get(...bound); return r ? (col ? r[col] : { ...r }) : null; },
        async all() { return { results: db.prepare(sql).all(...bound).map((r) => ({ ...r })), meta: { duration: 0, rows_read: 0, rows_written: 0 } }; },
        async run() { const info = db.prepare(sql).run(...bound); return { success: true, meta: { changes: Number(info.changes ?? 0) } }; },
      };
      return stmt;
    },
    async batch(stmts) { const out = []; for (const s of stmts) out.push(await s.run()); return out; },
  };
  const env = { DB: d1, ADMIN_TOKEN: "t", ENVIRONMENT: "test" };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const fetchPage = async (page) => {
    const res = await worker.fetch(new Request(`http://127.0.0.1/admin/orders?page=${page}&limit=10`, { headers: { Authorization: "Bearer t" } }), env, ctx);
    assert.equal(res.status, 200);
    return res.json();
  };

  const p1 = await fetchPage(1);
  const p2 = await fetchPage(2);
  const p3 = await fetchPage(3);
  assert.equal(p1.orders.length, 10);
  assert.equal(p2.orders.length, 10);
  assert.equal(p3.orders.length, 5);
  assert.equal(p1.total, 25);
  assert.equal(p1.pages, 3);
  // Projected list row must NOT carry items, images, or full street address
  assert.equal(p1.orders[0].items, undefined);
  assert.equal(p1.orders[0].address_line1, undefined);
  assert.equal(p1.orders[0].linked_media, undefined);

  db.close();
});
