import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { loadWorker } from "./test-support/loadWorker.mjs";

const workerModule = loadWorker();
const worker = workerModule.default ?? workerModule;
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(currentDir, "../migrations");

function createSqliteD1(db) {
  function runStmt(sql, params) {
    const stmt = db.prepare(sql);
    const trimmed = sql.trim().toUpperCase();
    const returnsRows = trimmed.startsWith("SELECT")
      || trimmed.startsWith("WITH")
      || trimmed.startsWith("PRAGMA")
      || trimmed.startsWith("EXPLAIN")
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
  return {
    db,
    env: {
      DB: createSqliteD1(db),
      ADMIN_TOKEN: "test-admin-secret",
      PRODUCT_IMAGES: {
        async get() { return null; },
        async put() { return null; },
        async head() { return null; },
        async delete() {},
      },
      MEDIA_PRIVATE: {
        async get() { return null; },
        async put() { return null; },
        async head() { return null; },
        async delete() {},
      },
    },
  };
}

const ADMIN_HEADERS = {
  Authorization: "Bearer test-admin-secret",
  "Content-Type": "application/json",
};

test("AUD-025: CRM linkOrder, fromOrder(existingCustomerId), privacyErase, wearerRoute, partial PATCH & optimistic lock", async () => {
  const { db, env } = buildIsolatedEnv();

  // Seed one real order
  db.prepare(`
    INSERT INTO orders (
      id, order_number, checkout_session_id, customer_name, email, phone, whatsapp,
      country_code, country_name, address_line1, city, postcode,
      shipping_method_id, shipping_method_label, shipping_estimate, shipping_fee,
      subtotal, total, currency, payment_method, payment_fee, payment_fee_rate, final_total, status
    ) VALUES (
      'ord-8801', 'CNF-261222-8801', 'sess-8801', 'Alice Smith', 'alice@example.com', '+447700900123', '+447700900123',
      'GB', 'United Kingdom', '10 Downing St', 'London', 'SW1A 2AA',
      'gb-royal-mail-tracked', 'Royal Mail Tracked', '7-12 business days', 10,
      120, 130, 'GBP', 'Bank Transfer', 0, 0, 130, 'pending'
    )
  `).run();

  // Create customer via API
  const createResp = await worker.fetch(new Request("https://api.test/admin/customers", {
    method: "POST",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({ name: "Alice Smith", email: "alice@example.com", countryCode: "GB", countryName: "United Kingdom" }),
  }), env);
  assert.equal(createResp.status, 201);
  const created = await createResp.json();
  const customerId = created.customer.id;
  assert.ok(customerId);

  // 1) fromOrder with existingCustomerId must NOT crash on missing order.id and must return { customer }
  const fromOrderResp = await worker.fetch(new Request("https://api.test/admin/customers/from-order", {
    method: "POST",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({ orderNumber: "CNF-261222-8801", existingCustomerId: customerId }),
  }), env);
  assert.equal(fromOrderResp.status, 200);
  const fromOrderJson = await fromOrderResp.json();
  assert.equal(fromOrderJson.ok, true);
  assert.equal(fromOrderJson.customer?.id, customerId);

  const linkRow = db.prepare("SELECT order_number, order_snapshot_json FROM crm_order_links WHERE customer_id = ?").get(customerId);
  assert.equal(linkRow.order_number, "CNF-261222-8801");
  const snapshot = JSON.parse(linkRow.order_snapshot_json);
  assert.equal(snapshot.order?.id, "ord-8801", "order_snapshot_json.order.id must be populated");

  // 2) Add wearer + size profile and ensure GET wearers does NOT overwrite wearer.id with profile.id
  const wearerPost = await worker.fetch(new Request(`https://api.test/admin/customers/${customerId}/wearers`, {
    method: "POST",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({ label: "Self", relationship: "self" }),
  }), env);
  assert.equal(wearerPost.status, 201);
  const wearerCreated = await wearerPost.json();
  const profilePost = await worker.fetch(new Request(`https://api.test/admin/customers/${customerId}/wearers/${wearerCreated.wearer.id}/size-profiles`, {
    method: "POST",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({ heightCm: 178, weightKg: 72, fitPreference: "正常" }),
  }), env);
  assert.equal(profilePost.status, 201);
  const profileCreated = await profilePost.json();
  const wearerListResp = await worker.fetch(new Request(`https://api.test/admin/customers/${customerId}/wearers`, {
    headers: { Authorization: "Bearer test-admin-secret" },
  }), env);
  assert.equal(wearerListResp.status, 200);
  const wearerList = await wearerListResp.json();
  assert.equal(wearerList.wearers[0].id, wearerCreated.wearer.id, "wearer.id must not be overwritten by profile.id");
  assert.equal(wearerList.wearers[0].profile_id, profileCreated.profile.id, "profile_id should be aliased separately");

  // 3) Partial PATCH on communication & address must preserve omitted fields
  const addrPost = await worker.fetch(new Request(`https://api.test/admin/customers/${customerId}/addresses`, {
    method: "POST",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({
      label: "Home",
      recipientName: "Alice Smith",
      phone: "+447700900123",
      addressLine1: "10 Downing St",
      city: "London",
      postcode: "SW1A 2AA",
      countryCode: "GB",
      countryName: "United Kingdom",
      note: "Leave at porch",
    }),
  }), env);
  assert.equal(addrPost.status, 201);
  const addrCreated = await addrPost.json();
  const addrPatch = await worker.fetch(new Request(`https://api.test/admin/customers/${customerId}/addresses/${addrCreated.address.id}`, {
    method: "PATCH",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({ label: "Office" }),
  }), env);
  assert.equal(addrPatch.status, 200);
  const addrAfter = db.prepare("SELECT label, recipient_name, address_line1, city, postcode FROM crm_customer_addresses WHERE id = ?").get(addrCreated.address.id);
  assert.equal(addrAfter.label, "Office");
  assert.equal(addrAfter.recipient_name, "Alice Smith");
  assert.equal(addrAfter.address_line1, "10 Downing St");
  assert.equal(addrAfter.city, "London");
  assert.equal(addrAfter.postcode, "SW1A 2AA");

  const commPost = await worker.fetch(new Request(`https://api.test/admin/customers/${customerId}/communications`, {
    method: "POST",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({ kind: "尺码沟通", body: "Confirmed size L", orderNumber: "CNF-261222-8801", productCode: "CNF-TEST-001" }),
  }), env);
  assert.equal(commPost.status, 201);
  const commCreated = await commPost.json();
  const commPatch = await worker.fetch(new Request(`https://api.test/admin/customers/${customerId}/communications/${commCreated.communication.id}`, {
    method: "PATCH",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({ body: "Confirmed size L and sleeve length" }),
  }), env);
  assert.equal(commPatch.status, 200);
  const commAfter = db.prepare("SELECT kind, body, order_number, product_code FROM crm_communications WHERE id = ?").get(commCreated.communication.id);
  assert.equal(commAfter.kind, "尺码沟通");
  assert.equal(commAfter.body, "Confirmed size L and sleeve length");
  assert.equal(commAfter.order_number, "CNF-261222-8801");
  assert.equal(commAfter.product_code, "CNF-TEST-001");

  // 4) Optimistic locking on updateCustomer
  const staleUpdate = await worker.fetch(new Request(`https://api.test/admin/customers/${customerId}`, {
    method: "PATCH",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({ name: "Alice Stale", expectedUpdatedAt: "1999-01-01 00:00:00" }),
  }), env);
  assert.equal(staleUpdate.status, 409);

  // 5) privacyErase must delete crm_manual_transactions as well
  db.prepare(`
    INSERT INTO crm_manual_transactions (id, customer_id, source, external_reference, description, occurred_at)
    VALUES ('mtx-1', ?, 'whatsapp', 'WA-991', 'Manual WhatsApp order PII', '2026-12-20')
  `).run(customerId);
  const eraseResp = await worker.fetch(new Request(`https://api.test/admin/customers/${customerId}/privacy-delete`, {
    method: "POST",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({ confirm: true, customerCode: created.customer.customer_code }),
  }), env);
  assert.equal(eraseResp.status, 200);
  const remainingTx = db.prepare("SELECT COUNT(*) AS c FROM crm_manual_transactions WHERE customer_id = ?").get(customerId);
  assert.equal(Number(remainingTx.c), 0, "privacyErase must delete crm_manual_transactions");
});

test("AUD-026: Media asset updateFlatAsset & updateAsset enforce optional expectedUpdatedAt optimistic locking", async () => {
  const { db, env } = buildIsolatedEnv();
  const assetId = "11111111-1111-4111-8111-111111111111";
  const folderId = "folder-product-photos";
  db.prepare(`
    INSERT OR IGNORE INTO media_folders (id, parent_id, category_key, business_key, folder_type, name)
    VALUES (?, NULL, 'product-photos', 'product-photos-root-test', 'product', 'Test Folder')
  `).run(folderId);
  db.prepare(`
    INSERT INTO media_assets (
      id, display_name, display_name_base, original_filename, original_extension,
      media_type, original_mime_type, category_id, folder_id,
      original_key, original_bytes, client_sha256, visibility, upload_status, updated_at
    ) VALUES (
      ?, 'Jacket Front', 'Jacket Front', 'front.jpg', 'jpg',
      'image', 'image/jpeg', 'cat-product', ?,
      'originals/11111111-1111-4111-8111-111111111111/front.jpg', 1024, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      'private', 'ready', '2026-12-22 10:00:00'
    )
  `).run(assetId, folderId);

  // Stale flatEdit returns 409
  const staleFlat = await worker.fetch(new Request(`https://api.test/admin/media/assets/${assetId}`, {
    method: "PATCH",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({ flatEdit: true, displayName: "Stale Name", expectedUpdatedAt: "2026-12-22 09:00:00" }),
  }), env);
  assert.equal(staleFlat.status, 409);

  // Stale full edit returns 409
  const staleFull = await worker.fetch(new Request(`https://api.test/admin/media/assets/${assetId}`, {
    method: "PATCH",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({
      displayName: "Stale Full Name",
      categoryId: "cat-product",
      folderId,
      tags: [],
      references: [],
      expectedUpdatedAt: "2026-12-22 09:00:00",
    }),
  }), env);
  assert.equal(staleFull.status, 409);

  // Matching expectedUpdatedAt succeeds with 200
  const freshFlat = await worker.fetch(new Request(`https://api.test/admin/media/assets/${assetId}`, {
    method: "PATCH",
    headers: ADMIN_HEADERS,
    body: JSON.stringify({ flatEdit: true, displayName: "Updated Jacket Front", expectedUpdatedAt: "2026-12-22 10:00:00" }),
  }), env);
  assert.equal(freshFlat.status, 200);
});

test("AUD-028 / AUD-020: EXPLAIN QUERY PLAN regression guards on hot D1 product & media queries", () => {
  const { db } = buildIsolatedEnv();

  const mediaPlan = db.prepare(`
    EXPLAIN QUERY PLAN
    SELECT id FROM media_assets
    WHERE client_sha256 = 'abc' AND upload_status IN ('processing', 'ready') AND deleted_at IS NULL
    LIMIT 10
  `).all();
  const mediaDetail = mediaPlan.map((r) => String(r.detail || "")).join(" | ");
  assert.match(mediaDetail, /idx_media_assets_client_sha256/, `Expected client_sha256 index, got: ${mediaDetail}`);
  assert.doesNotMatch(mediaDetail, /SCAN media_assets/, `Unexpected full table scan on media_assets: ${mediaDetail}`);

  const catalogPlan = db.prepare(`
    EXPLAIN QUERY PLAN
    SELECT id, updated_at FROM products
    WHERE status = 'active'
    ORDER BY updated_at DESC, id DESC
    LIMIT 1
  `).all();
  const catalogDetail = catalogPlan.map((r) => String(r.detail || "")).join(" | ");
  assert.match(catalogDetail, /idx_products_status_updated_at/, `Expected status/updated_at index, got: ${catalogDetail}`);
  assert.doesNotMatch(catalogDetail, /USE TEMP B-TREE/, `Unexpected TEMP B-TREE on catalog version query: ${catalogDetail}`);
});
