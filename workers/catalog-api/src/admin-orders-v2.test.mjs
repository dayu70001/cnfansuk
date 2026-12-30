import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { loadWorker } from "./test-support/loadWorker.mjs";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(currentDir, "../migrations");
const worker = loadWorker().default;

function createSqliteD1Adapter(db) {
  function prepare(sql) {
    let bound = [];
    const stmt = {
      bind(...values) {
        bound = values;
        return stmt;
      },
      async first(col) {
        const row = db.prepare(sql).get(...bound);
        if (!row) return null;
        return col ? row[col] : { ...row };
      },
      async all() {
        const rows = db.prepare(sql).all(...bound).map((r) => ({ ...r }));
        return { results: rows, meta: { duration: 0, rows_read: rows.length, rows_written: 0 } };
      },
      async run() {
        const info = db.prepare(sql).run(...bound);
        return { success: true, meta: { duration: 0, changes: Number(info.changes || 0), rows_written: Number(info.changes || 0) } };
      },
      _sql: sql,
      _getBound: () => bound,
    };
    return stmt;
  }
  return {
    prepare,
    async batch(stmts) {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const s of stmts) {
          const info = db.prepare(s._sql).run(...s._getBound());
          results.push({ success: true, meta: { changes: Number(info.changes || 0) } });
        }
        db.exec("COMMIT");
        return results;
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

function createFakeR2(initialObjects = {}) {
  const store = new Map(Object.entries(initialObjects));
  return {
    async get(key) {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        body: entry.bytes,
        httpMetadata: { contentType: entry.contentType },
      };
    },
    async put(key, bytes, opts = {}) {
      store.set(key, { bytes, contentType: opts.httpMetadata?.contentType || "application/octet-stream" });
    },
  };
}

function buildIsolatedEnv() {
  const db = new DatabaseSync(":memory:");
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    db.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
  }
  const pngHeader = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
  const productR2 = createFakeR2({
    "catalog/media/img/jacket-1.png": { bytes: pngHeader, contentType: "image/png" },
    "catalog/media/img/jacket-2.png": { bytes: pngHeader, contentType: "image/png" },
  });
  const privateR2 = createFakeR2({
    "private/order-qc-photo.png": { bytes: pngHeader, contentType: "image/png" },
  });
  const env = {
    DB: createSqliteD1Adapter(db),
    PRODUCT_IMAGES: productR2,
    MEDIA_PRIVATE: privateR2,
    ADMIN_TOKEN: "admin-v2-test-token",
    COLLECTOR_PUBLISH_TOKEN: "collector-only-test-token",
  };
  const ctx = { waitUntil() {} };
  return { db, env, ctx };
}

function seedFixtureData(db) {
  // Active product with non-standard real sizes (EU 46 / EU 48 / OS)
  db.prepare(`
    INSERT INTO products (product_code, slug, title, category, subcategory, brand, price_gbp, price_eur, price_usd, status)
    VALUES
      ('CNF-ACT-001', 'active-jacket', 'Active Tech Jacket', 'outerwear', 'jackets', 'TestBrand', 85, 95, 110, 'active'),
      ('CNF-ADD-002', 'extra-hoodie', 'Extra Heavy Hoodie', 'tops', 'hoodies', 'TestBrand', 60, 70, 80, 'active'),
      ('CNF-OLD-003', 'delisted-coat', 'Delisted Archive Coat', 'outerwear', 'jackets', 'ArchiveBrand', 140, 160, 180, 'inactive')
  `).run();

  db.prepare(`
    INSERT INTO product_options (product_code, option_name, option_value, position)
    VALUES
      ('CNF-ACT-001', 'size', 'S', 0),
      ('CNF-ACT-001', 'size', 'M', 1),
      ('CNF-ACT-001', 'size', 'L', 2),
      ('CNF-ADD-002', 'size', 'EU 46', 0),
      ('CNF-ADD-002', 'size', 'EU 48', 1)
  `).run();

  db.prepare(`
    INSERT INTO product_images (product_code, image_key, image_url, position, alt)
    VALUES
      ('CNF-ACT-001', 'catalog/media/img/jacket-1.png', 'https://img.cnfans.co.uk/catalog/media/img/jacket-1.png', 0, 'Front'),
      ('CNF-ACT-001', 'catalog/media/img/jacket-2.png', 'https://img.cnfans.co.uk/catalog/media/img/jacket-2.png', 1, 'Back')
  `).run();

  // Seed 4 anonymized orders spanning statuses & currencies
  db.prepare(`
    INSERT INTO orders (
      id, order_number, created_at, updated_at, customer_name, email, phone,
      country_code, country_name, address_line1, city, postcode,
      shipping_method_id, shipping_method_label, shipping_estimate, shipping_fee,
      subtotal, total, currency, payment_method, payment_fee, payment_fee_rate, final_total,
      status, transfer_submitted_at, whatsapp_clicked_at, payment_confirmed_at
    ) VALUES
      ('ord-1', 'CNF-TEST-1001', '2026-12-20 10:00:00', '2026-12-20 10:00:00', 'Test User A', 'usera@example.invalid', '+447700900001',
       'GB', 'United Kingdom', '10 Sample Street', 'London', 'SW1A 1AA',
       'gb-royal-mail-tracked', 'Royal Mail Tracked', '', 10,
       85, 95, 'GBP', 'GBP Bank Transfer', 0, 0, 95,
       'payment_submitted', '2026-12-20 10:05:00', NULL, NULL),
      ('ord-2', 'CNF-TEST-1002', '2026-12-21 11:00:00', '2026-12-21 11:00:00', 'Test User B', 'userb@example.invalid', '+447700900002',
       'GB', 'United Kingdom', '20 Sample Road', 'Manchester', 'M1 1AE',
       'gb-royal-mail-tracked', 'Royal Mail Tracked', '', 10,
       120, 130, 'GBP', 'GBP Bank Transfer', 0, 0, 130,
       'payment_confirmed', '2026-12-21 11:05:00', '2026-12-21 11:06:00', '2026-12-21 11:30:00'),
      ('ord-3', 'CNF-TEST-1003', '2026-12-22 12:00:00', '2026-12-22 12:00:00', 'Test User C', 'userc@example.invalid', '+491510000003',
       'DE', 'Germany', '30 Beispielweg', 'Berlin', '10115',
       'eu-dhl-standard', 'DHL', '', 10,
       95, 105, 'EUR', 'Bank Transfer', 0, 0, 105,
       'shipped', '2026-12-22 12:05:00', '2026-12-22 12:06:00', '2026-12-22 12:30:00'),
      ('ord-4', 'CNF-TEST-1004', '2026-12-23 13:00:00', '2026-12-23 13:00:00', 'Test User D', 'userd@example.invalid', '+12025550104',
       'US', 'United States', '40 Example Ave', 'New York', '10001',
       'us-usps-standard', 'USPS', '', 12,
       110, 122, 'USD', 'Bank Transfer', 0, 0, 122,
       'cancelled', NULL, NULL, NULL)
  `).run();

  db.prepare(`
    INSERT INTO order_items (order_id, product_code, title, slug, product_url, image_url, size, color, quantity, unit_price, line_total, currency)
    VALUES
      ('ord-1', 'CNF-ACT-001', 'Active Tech Jacket', 'active-jacket', 'https://www.cnfans.co.uk/product/active-jacket', 'https://img.cnfans.co.uk/catalog/media/img/jacket-1.png', 'M', 'Black', 1, 85, 85, 'GBP'),
      ('ord-2', 'CNF-OLD-003', 'Delisted Archive Coat (Original Title)', 'delisted-coat', 'https://www.cnfans.co.uk/product/delisted-coat', 'https://img.cnfans.co.uk/catalog/media/img/jacket-1.png', 'L', NULL, 1, 120, 120, 'GBP'),
      ('ord-3', 'CNF-ACT-001', 'Active Tech Jacket', 'active-jacket', 'https://www.cnfans.co.uk/product/active-jacket', 'https://img.cnfans.co.uk/catalog/media/img/jacket-1.png', 'L', NULL, 1, 95, 95, 'EUR'),
      ('ord-4', 'CNF-ACT-001', 'Active Tech Jacket', 'active-jacket', 'https://www.cnfans.co.uk/product/active-jacket', 'https://img.cnfans.co.uk/catalog/media/img/jacket-1.png', 'S', NULL, 1, 110, 110, 'USD')
  `).run();

  // CRM customer + default address linked to ord-1
  db.prepare(`
    INSERT INTO crm_customers (id, customer_code, name, email, phone, country_code, country_name)
    VALUES ('cust-1', 'CUS-TEST-001', 'Test User A', 'usera@example.invalid', '+447700900001', 'GB', 'United Kingdom')
  `).run();
  db.prepare(`
    INSERT INTO crm_customer_addresses (id, customer_id, label, recipient_name, phone, address_line1, city, postcode, country_code, country_name, is_default)
    VALUES ('addr-1', 'cust-1', '默认地址', 'Test User A', '+447700900001', '10 Sample Street', 'London', 'SW1A 1AA', 'GB', 'United Kingdom', 1)
  `).run();
  db.prepare(`
    INSERT INTO crm_order_links (order_number, customer_id, relationship_status)
    VALUES ('CNF-TEST-1001', 'cust-1', 'active')
  `).run();

  // Linked order media asset for ord-1
  db.prepare(`
    INSERT INTO media_assets (
      id, display_name, original_filename, media_type, original_mime_type, original_extension,
      category_id, original_key, original_bytes, client_sha256, visibility, upload_status
    ) VALUES (
      '11111111-1111-4111-8111-111111111111', '发货确认实拍', 'qc.png', 'image', 'image/png', 'png',
      'cat-packing', 'private/order-qc-photo.png', 1024,
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'private', 'ready'
    )
  `).run();
  db.prepare(`
    INSERT INTO media_asset_orders (asset_id, order_number, order_item_id, product_code, relationship_status)
    VALUES ('11111111-1111-4111-8111-111111111111', 'CNF-TEST-1001', 1, 'CNF-ACT-001', 'active')
  `).run();
}

function adminHeaders(env) {
  return { Authorization: `Bearer ${env.ADMIN_TOKEN}`, "Content-Type": "application/json" };
}

test("Admin V2 Orders List: server-side pagination, status mapping, search, and lightweight projection", async () => {
  const { db, env, ctx } = buildIsolatedEnv();
  seedFixtureData(db);

  // Page 1, limit 2
  const listRes = await worker.fetch(
    new Request("https://worker.test/admin/orders?page=1&limit=2", { headers: adminHeaders(env) }),
    env,
    ctx,
  );
  assert.equal(listRes.status, 200);
  assert.match(listRes.headers.get("Cache-Control") || "", /private,\s*no-store/);
  const data = await listRes.json();
  assert.equal(data.total, 4);
  assert.equal(data.pages, 2);
  assert.equal(data.orders.length, 2);
  assert.deepEqual(data.counts, {
    all: 4,
    pending_payment: 1,
    paid: 2,
    pending_shipment: 1,
    shipped: 1,
    completed: 0,
    cancelled: 1,
    payment_submitted: 1,
    whatsapp_not_clicked: 2,
  });

  // V2.1 simplified filter: status=paid includes historical payment_confirmed + shipped without mutating DB
  const paidFilterRes = await worker.fetch(
    new Request("https://worker.test/admin/orders?status=paid", { headers: adminHeaders(env) }),
    env,
    ctx,
  );
  const paidFilterData = await paidFilterRes.json();
  assert.equal(paidFilterData.total, 2);
  assert.deepEqual(
    paidFilterData.orders.map((o) => ({ no: o.order_number, simple: o.simple_status, raw: o.status, ws: o.whatsapp_clicked })),
    [
      { no: "CNF-TEST-1003", simple: "paid", raw: "shipped", ws: true },
      { no: "CNF-TEST-1002", simple: "paid", raw: "payment_confirmed", ws: true },
    ],
  );

  // Projection guard: list rows must NOT leak full street address or items array
  for (const row of data.orders) {
    assert.equal("items" in row, false);
    assert.equal("address_line1" in row, false);
    assert.equal("postcode" in row, false);
    assert.equal(typeof row.item_count, "number");
  }

  // Filter by pending_shipment
  const shipRes = await worker.fetch(
    new Request("https://worker.test/admin/orders?status=pending_shipment", { headers: adminHeaders(env) }),
    env,
    ctx,
  );
  const shipData = await shipRes.json();
  assert.equal(shipData.total, 1);
  assert.equal(shipData.orders[0].order_number, "CNF-TEST-1002");
  assert.equal(shipData.orders[0].payment_status, "payment_confirmed");
  assert.equal(shipData.orders[0].workflow_status, "pending_shipment");

  // Search by email
  const searchRes = await worker.fetch(
    new Request("https://worker.test/admin/orders?q=userc@example.invalid", { headers: adminHeaders(env) }),
    env,
    ctx,
  );
  const searchData = await searchRes.json();
  assert.equal(searchData.total, 1);
  assert.equal(searchData.orders[0].order_number, "CNF-TEST-1003");
  db.close();
});

test("Admin V2 Order Edit: items, catalog real sizes, discount, manual shipping, CRM isolation, concurrency & audit log", async () => {
  const { db, env, ctx } = buildIsolatedEnv();
  seedFixtureData(db);

  // Fetch initial detail
  const detailRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001", { headers: adminHeaders(env) }),
    env,
    ctx,
  );
  assert.equal(detailRes.status, 200);
  const { order: initial } = await detailRes.json();
  assert.equal(initial.items.length, 1);
  assert.equal(initial.linked_media.length, 1);

  // Reject invalid size when adding catalog product (only EU 46 / EU 48 exist, NOT XXL)
  const badSizeRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: initial.edit_version,
        expectedUpdatedAt: initial.updated_at,
        items: [
          { id: initial.items[0].id, product_code: "CNF-ACT-001", size: "L", quantity: 1, unit_price: 85 },
          { product_code: "CNF-ADD-002", size: "XXL", quantity: 1, unit_price: 60 },
        ],
      }),
    }),
    env,
    ctx,
  );
  assert.equal(badSizeRes.status, 400);
  assert.match((await badSizeRes.json()).error, /EU 46 \/ EU 48/);

  // Valid edit: change size M->L, qty 1->2, price 85->80, add CNF-ADD-002 (EU 48, qty 1, price 60),
  // apply discount 15, manual shipping 7.5, update address WITHOUT syncing CRM
  const editRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: initial.edit_version,
        expectedUpdatedAt: initial.updated_at,
        idempotencyKey: "idem-edit-1",
        customer: {
          customer_name: "Test User A Updated",
          email: "usera@example.invalid",
          phone: "+447700900001",
          country_code: "GB",
          address_line1: "99 New Order Street",
          city: "London",
          postcode: "EC1A 1BB",
        },
        items: [
          { id: initial.items[0].id, product_code: "CNF-ACT-001", size: "L", quantity: 2, unit_price: 80 },
          { product_code: "CNF-ADD-002", size: "EU 48", quantity: 1, unit_price: 60 },
        ],
        shippingMethodId: "gb-royal-mail-tracked",
        shippingFeeIsManual: true,
        manualShippingFee: 7.5,
        discount: 15,
        notes: "WhatsApp 确认加购",
        editReason: "客户换码并加购一件",
        syncCrmAddress: false,
      }),
    }),
    env,
    ctx,
  );
  assert.equal(editRes.status, 200);
  const { order: edited, crmAddressSynced } = await editRes.json();
  assert.equal(crmAddressSynced, false);
  // Server-authoritative math: subtotal = 2*80 + 1*60 = 220; discount = 15 -> eligibilitySubtotal = 205 (>= 180 GBP free shipping!)
  // quoted_shipping_fee = 0 (free shipping threshold preserved!), manual shipping = 7.5, total = 220 - 15 + 7.5 = 212.5
  assert.equal(edited.subtotal, 220);
  assert.equal(edited.discount, 15);
  assert.equal(edited.quoted_shipping_fee, 0);
  assert.equal(edited.shipping_fee_is_manual, true);
  assert.equal(edited.manual_shipping_fee, 7.5);
  assert.equal(edited.shipping_fee, 7.5);
  assert.equal(edited.final_total, 212.5);
  assert.equal(edited.currency, "GBP");
  assert.equal(edited.order_number, "CNF-TEST-1001");
  assert.equal(edited.created_at, "2026-12-20 10:00:00");
  assert.equal(edited.edit_version, 2);
  assert.equal(edited.items.length, 2);
  assert.equal(edited.change_events.length, 1);
  assert.equal(edited.change_events[0].before_total, 95);
  assert.equal(edited.change_events[0].after_total, 212.5);

  // CRM default address was NOT overwritten
  const crmAddr = db.prepare("SELECT address_line1 FROM crm_customer_addresses WHERE id = 'addr-1'").get();
  assert.equal(crmAddr.address_line1, "10 Sample Street");

  // Duplicate submission with same idempotencyKey returns deduplicated=true without mutating version
  const dupRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: initial.edit_version,
        expectedUpdatedAt: initial.updated_at,
        idempotencyKey: "idem-edit-1",
        items: [{ id: initial.items[0].id, product_code: "CNF-ACT-001", size: "L", quantity: 1, unit_price: 80 }],
      }),
    }),
    env,
    ctx,
  );
  assert.equal(dupRes.status, 200);
  const dupData = await dupRes.json();
  assert.equal(dupData.deduplicated, true);
  assert.equal(dupData.order.edit_version, 2);

  // Stale concurrent edit with old edit_version returns 409 ORDER_CONFLICT and does not touch items
  const conflictRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: 1,
        expectedUpdatedAt: initial.updated_at,
        items: [{ id: edited.items[0].id, product_code: "CNF-ACT-001", size: "S", quantity: 1, unit_price: 50 }],
      }),
    }),
    env,
    ctx,
  );
  assert.equal(conflictRes.status, 409);
  assert.equal((await conflictRes.json()).code, "ORDER_CONFLICT");

  // Explicit CRM address sync updates CRM default address ONLY when opted in
  const syncRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: edited.edit_version,
        expectedUpdatedAt: edited.updated_at,
        customer: {
          customer_name: "Test User A Updated",
          email: "usera@example.invalid",
          phone: "+447700900001",
          country_code: "GB",
          address_line1: "99 Synced Street",
          city: "London",
          postcode: "EC1A 1BB",
        },
        items: edited.items.map((i) => ({ id: i.id, product_code: i.product_code, size: i.size, quantity: i.quantity, unit_price: i.unit_price })),
        discount: 15,
        shippingFeeIsManual: true,
        manualShippingFee: 7.5,
        syncCrmAddress: true,
      }),
    }),
    env,
    ctx,
  );
  assert.equal(syncRes.status, 200);
  assert.equal((await syncRes.json()).crmAddressSynced, true);
  assert.equal(db.prepare("SELECT address_line1 FROM crm_customer_addresses WHERE id = 'addr-1'").get().address_line1, "99 Synced Street");
  db.close();
});

test("Admin V2 Paid Order Protection, Delisted Snapshot Preservation, Status Lock & Delete Protection", async () => {
  const { db, env, ctx } = buildIsolatedEnv();
  seedFixtureData(db);

  // ord-2 is paid (payment_confirmed) with a delisted product (CNF-OLD-003, snapshot price 120 vs current catalog price 140)
  const { order: paidOrder } = await (await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1002", { headers: adminHeaders(env) }),
    env,
    ctx,
  )).json();

  assert.equal(paidOrder.paid_amount, null); // Historical paid order does NOT fabricate paid_amount
  assert.equal(paidOrder.item_meta[String(paidOrder.items[0].id)].current_product_status, "inactive");

  // Edit quantity on paid delisted item -> keeps original title/snapshot price unless changed, keeps payment_confirmed!
  const editPaidRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1002", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: paidOrder.edit_version,
        expectedUpdatedAt: paidOrder.updated_at,
        items: [{ id: paidOrder.items[0].id, product_code: "CNF-OLD-003", size: "XL", quantity: 1, unit_price: 120 }],
        discount: 10,
      }),
    }),
    env,
    ctx,
  );
  assert.equal(editPaidRes.status, 200);
  const { order: updatedPaid } = await editPaidRes.json();
  assert.equal(updatedPaid.status, "payment_confirmed");
  assert.equal(updatedPaid.payment_confirmed_at, "2026-12-21 11:30:00");
  assert.equal(updatedPaid.paid_amount, null);
  assert.equal(updatedPaid.items[0].title, "Delisted Archive Coat (Original Title)");
  assert.equal(updatedPaid.items[0].unit_price, 120);
  assert.equal(updatedPaid.final_total, 120); // 120 - 10 + 10 shipping

  // Deleting a paid order is blocked (409)
  const delPaidRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1002", { method: "DELETE", headers: adminHeaders(env) }),
    env,
    ctx,
  );
  assert.equal(delPaidRes.status, 409);

  // Shipped order (ord-3) rejects core edit_order (409 ORDER_STATUS_LOCKED)
  const editShippedRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1003", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        items: [{ product_code: "CNF-ACT-001", size: "M", quantity: 1, unit_price: 50 }],
      }),
    }),
    env,
    ctx,
  );
  assert.equal(editShippedRes.status, 409);
  assert.equal((await editShippedRes.json()).code, "ORDER_STATUS_LOCKED");

  // Shipped order STILL allows update_notes_tracking
  const trackRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1003", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "update_notes_tracking",
        trackingCarrier: "DHL",
        trackingNumber: "DHL123456789",
        notes: "已签收跟进",
      }),
    }),
    env,
    ctx,
  );
  assert.equal(trackRes.status, 200);
  const { order: tracked } = await trackRes.json();
  assert.equal(tracked.tracking_number, "DHL123456789");

  // Unpaid cancelled order (ord-4) CAN be deleted
  const delUnpaidRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1004", { method: "DELETE", headers: adminHeaders(env) }),
    env,
    ctx,
  );
  assert.equal(delUnpaidRes.status, 200);
  db.close();
});

test("Admin V2 Lazy Gallery, SSRF-Proof Image Blob, Auth Isolation (COLLECTOR_PUBLISH_TOKEN rejected) & EXPLAIN QUERY PLAN", async () => {
  const { db, env, ctx } = buildIsolatedEnv();
  seedFixtureData(db);

  // 1. Lazy item gallery returns snapshot + product_images
  const galRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001/items/1/gallery", { headers: adminHeaders(env) }),
    env,
    ctx,
  );
  assert.equal(galRes.status, 200);
  const gal = await galRes.json();
  assert.equal(gal.images.length, 2);

  // 2. Controlled ID-only image-blob reads directly from R2 (zero external SSRF)
  const blobRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001/image-blob?source=order_item&itemId=1", { headers: adminHeaders(env) }),
    env,
    ctx,
  );
  assert.equal(blobRes.status, 200);
  assert.equal(blobRes.headers.get("Content-Type"), "image/png");
  assert.match(blobRes.headers.get("Cache-Control") || "", /private,\s*no-store/);

  // Order-linked private media image copy works for associated asset only
  const mediaBlobRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001/image-blob?source=order_media&assetId=11111111-1111-4111-8111-111111111111", { headers: adminHeaders(env) }),
    env,
    ctx,
  );
  assert.equal(mediaBlobRes.status, 200);

  // Cross-order media asset access is rejected (404)
  const wrongOrderMedia = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1002/image-blob?source=order_media&assetId=11111111-1111-4111-8111-111111111111", { headers: adminHeaders(env) }),
    env,
    ctx,
  );
  assert.equal(wrongOrderMedia.status, 404);

  // Arbitrary URL param is ignored / unsupported source returns 400
  const ssrfRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001/image-blob?source=url&url=http://169.254.169.254/latest/meta-data", { headers: adminHeaders(env) }),
    env,
    ctx,
  );
  assert.equal(ssrfRes.status, 400);

  // 3. Unauthenticated & COLLECTOR_PUBLISH_TOKEN cannot access or mutate orders or order media
  for (const headers of [{}, { Authorization: `Bearer ${env.COLLECTOR_PUBLISH_TOKEN}` }]) {
    const r1 = await worker.fetch(new Request("https://worker.test/admin/orders", { headers }), env, ctx);
    assert.equal(r1.status, 401);
    const r2 = await worker.fetch(new Request("https://worker.test/admin/orders/CNF-TEST-1001", {
      method: "PATCH",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "cancel_order" }),
    }), env, ctx);
    assert.equal(r2.status, 401);
    const r3 = await worker.fetch(new Request("https://worker.test/admin/orders/CNF-TEST-1001/image-blob?source=order_item&itemId=1", { headers }), env, ctx);
    assert.equal(r3.status, 401);
    const r4 = await worker.fetch(new Request("https://worker.test/admin/orders/CNF-TEST-1001/media", { headers }), env, ctx);
    assert.equal(r4.status, 401);
    const r5 = await worker.fetch(new Request("https://worker.test/admin/orders/CNF-TEST-1001/media/11111111-1111-4111-8111-111111111111", { method: "DELETE", headers }), env, ctx);
    assert.equal(r5.status, 401);
  }

  // 3b. V2.1 Lazy order media list & safe unlink (removes relation ONLY, never deletes media_assets or R2)
  const mediaListRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001/media", { headers: adminHeaders(env) }),
    env,
    ctx,
  );
  assert.equal(mediaListRes.status, 200);
  const mediaList = await mediaListRes.json();
  assert.equal(mediaList.media.length, 1);
  assert.match(mediaList.media[0].original_url, /\/api\/admin\/media\/private\/assets\/11111111/);

  const unlinkRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001/media/11111111-1111-4111-8111-111111111111", {
      method: "DELETE",
      headers: adminHeaders(env),
    }),
    env,
    ctx,
  );
  assert.equal(unlinkRes.status, 200);
  assert.equal((await unlinkRes.json()).unlinked, true);
  // Junction row removed, but underlying media_assets record & R2 object remain untouched!
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM media_asset_orders WHERE order_number = 'CNF-TEST-1001'").get().c, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM media_assets WHERE id = '11111111-1111-4111-8111-111111111111'").get().c, 1);
  assert.ok(await env.MEDIA_PRIVATE.get("private/order-qc-photo.png"));

  // 4. EXPLAIN QUERY PLAN verifies indexed lookups for list & audit events
  const listPlan = db.prepare("EXPLAIN QUERY PLAN SELECT id FROM orders ORDER BY created_at DESC LIMIT 50 OFFSET 0").all();
  assert.ok(listPlan.some((row) => String(row.detail || "").includes("idx_orders_created_at")), `Expected idx_orders_created_at in ${JSON.stringify(listPlan)}`);

  const auditPlan = db.prepare("EXPLAIN QUERY PLAN SELECT event_id FROM order_change_events WHERE order_number = ? ORDER BY created_at DESC").all("CNF-TEST-1001");
  assert.ok(auditPlan.some((row) => String(row.detail || "").includes("idx_order_change_events_order")), `Expected idx_order_change_events_order in ${JSON.stringify(auditPlan)}`);
  db.close();
});

test("Admin V2.2 Product Photos: same-SKU different-size isolation, item-ID stability across edits, cross-order rejection, idempotency & shared R2 safety", async () => {
  const { db, env, ctx } = buildIsolatedEnv();
  seedFixtureData(db);

  // Add a second item of the EXACT SAME SKU (CNF-ACT-001) in a DIFFERENT size (L vs M) on CNF-TEST-1001
  const itemMId = db.prepare("SELECT id FROM order_items WHERE order_id = 'ord-1' LIMIT 1").get().id;
  const insertL = db.prepare(`
    INSERT INTO order_items (order_id, product_code, title, slug, product_url, image_url, size, color, quantity, unit_price, line_total, currency)
    VALUES ('ord-1', 'CNF-ACT-001', 'Active Technical Jacket', 'active-technical-jacket', 'https://www.cnfans.co.uk/product/active-technical-jacket',
            'https://img.cnfans.co.uk/products/act-1.png', 'L', 'Black', 1, 85, 85, 'GBP')
  `).run();
  const itemLId = Number(insertL.lastInsertRowid);
  const otherOrderItemId = db.prepare("SELECT id FROM order_items WHERE order_id = 'ord-2' LIMIT 1").get().id;

  // Seed two ready product photos + one legacy order_item_id=0 photo in media_assets + R2
  const assetA = "22222222-2222-4222-8222-222222222221";
  const assetB = "22222222-2222-4222-8222-222222222222";
  const assetLegacy = "22222222-2222-4222-8222-222222222223";
  db.prepare(`
    INSERT INTO media_assets (id, display_name, original_filename, media_type, original_mime_type, original_extension, original_bytes, original_key, client_sha256, visibility, category_id, upload_status)
    VALUES
      (?, 'size-m-photo.png', 'size-m-photo.png', 'image', 'image/png', 'png', 1200, 'private/size-m-photo.png', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1', 'private', 'cat-product', 'ready'),
      (?, 'size-l-photo.png', 'size-l-photo.png', 'image', 'image/png', 'png', 1200, 'private/size-l-photo.png', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa2', 'private', 'cat-product', 'ready'),
      (?, 'legacy-order-photo.png', 'legacy-order-photo.png', 'image', 'image/png', 'png', 1200, 'private/legacy-order-photo.png', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa3', 'private', 'cat-product', 'ready')
  `).run(assetA, assetB, assetLegacy);
  db.prepare(`
    INSERT INTO media_asset_orders (asset_id, order_number, order_item_id, product_code, relationship_status)
    VALUES (?, 'CNF-TEST-1001', 0, '', 'active')
  `).run(assetLegacy);
  await env.MEDIA_PRIVATE.put("private/size-m-photo.png", new Uint8Array([137, 80, 78, 71]), { httpMetadata: { contentType: "image/png" } });
  await env.MEDIA_PRIVATE.put("private/size-l-photo.png", new Uint8Array([137, 80, 78, 71]), { httpMetadata: { contentType: "image/png" } });
  await env.MEDIA_PRIVATE.put("private/legacy-order-photo.png", new Uint8Array([137, 80, 78, 71]), { httpMetadata: { contentType: "image/png" } });

  // 1. Bind assetA strictly to itemMId (size M) and assetB strictly to itemLId (size L)
  const bindMRes = await worker.fetch(
    new Request("https://worker.test/admin/media-relations/bulk-apply", {
      method: "POST",
      headers: adminHeaders(env),
      body: JSON.stringify({
        assetIds: [assetA],
        mode: "append",
        orders: [{ orderNumber: "CNF-TEST-1001", orderItemId: itemMId, productCode: "CNF-ACT-001" }],
      }),
    }),
    env,
    ctx,
  );
  assert.equal(bindMRes.status, 200);

  const bindLRes = await worker.fetch(
    new Request("https://worker.test/admin/media-relations/bulk-apply", {
      method: "POST",
      headers: adminHeaders(env),
      body: JSON.stringify({
        assetIds: [assetB],
        mode: "append",
        orders: [{ orderNumber: "CNF-TEST-1001", orderItemId: itemLId, productCode: "CNF-ACT-001" }],
      }),
    }),
    env,
    ctx,
  );
  assert.equal(bindLRes.status, 200);

  // 2. Duplicate bulk-apply is idempotent (no duplicate links!)
  const dupBindRes = await worker.fetch(
    new Request("https://worker.test/admin/media-relations/bulk-apply", {
      method: "POST",
      headers: adminHeaders(env),
      body: JSON.stringify({
        assetIds: [assetA],
        mode: "append",
        orders: [{ orderNumber: "CNF-TEST-1001", orderItemId: itemMId, productCode: "CNF-ACT-001" }],
      }),
    }),
    env,
    ctx,
  );
  assert.equal(dupBindRes.status, 200);
  const linkCountM = db.prepare("SELECT COUNT(*) AS c FROM media_asset_orders WHERE order_number = 'CNF-TEST-1001' AND asset_id = ? AND order_item_id = ?").get(assetA, itemMId).c;
  assert.equal(linkCountM, 1);

  // 3. Server rejects binding an order_item_id that belongs to a DIFFERENT order (409)
  const crossOrderRes = await worker.fetch(
    new Request("https://worker.test/admin/media-relations/bulk-apply", {
      method: "POST",
      headers: adminHeaders(env),
      body: JSON.stringify({
        assetIds: [assetA],
        mode: "append",
        orders: [{ orderNumber: "CNF-TEST-1001", orderItemId: otherOrderItemId, productCode: "CNF-OLD-003" }],
      }),
    }),
    env,
    ctx,
  );
  assert.equal(crossOrderRes.status, 409);

  // 4. Verify listing separates itemMId, itemLId, and legacy order_item_id=0 without guessing or cross-contamination
  const listRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001/media", { headers: adminHeaders(env) }),
    env,
    ctx,
  );
  assert.equal(listRes.status, 200);
  const { media } = await listRes.json();
  const mPhotos = media.filter((m) => m.order_item_id === itemMId);
  const lPhotos = media.filter((m) => m.order_item_id === itemLId);
  const legacyPhotos = media.filter((m) => m.order_item_id === 0);
  const mIds = mPhotos.map((m) => m.asset_id);
  const lIds = lPhotos.map((m) => m.asset_id);
  const legacyIds = legacyPhotos.map((m) => m.asset_id);
  assert.ok(mIds.includes(assetA) && !mIds.includes(assetB), "Size M item must only contain assetA, not assetB");
  assert.deepEqual(lIds, [assetB]);
  assert.deepEqual(legacyIds, [assetLegacy]);

  // 5. Editing the order preserves existing order_items.id so item-level photo bindings remain intact!
  const beforeDetail = (await (await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001", { headers: adminHeaders(env) }),
    env,
    ctx,
  )).json()).order;
  const editOrderRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1001", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: beforeDetail.edit_version,
        expectedUpdatedAt: beforeDetail.updated_at,
        items: beforeDetail.items.map((it) => ({
          id: it.id,
          product_code: it.product_code,
          size: it.size,
          quantity: it.id === itemMId ? 2 : it.quantity,
          unit_price: it.unit_price,
        })),
      }),
    }),
    env,
    ctx,
  );
  assert.equal(editOrderRes.status, 200);
  const afterEdit = (await editOrderRes.json()).order;
  assert.ok(afterEdit.items.some((it) => it.id === itemMId), "order_item_id M must remain stable across edits");
  assert.ok(afterEdit.items.some((it) => it.id === itemLId), "order_item_id L must remain stable across edits");

  // 6. Also bind shared assetA to itemLId, then unlink ONLY from itemMId -> itemLId link & R2 file stay intact!
  await worker.fetch(
    new Request("https://worker.test/admin/media-relations/bulk-apply", {
      method: "POST",
      headers: adminHeaders(env),
      body: JSON.stringify({
        assetIds: [assetA],
        mode: "append",
        orders: [{ orderNumber: "CNF-TEST-1001", orderItemId: itemLId, productCode: "CNF-ACT-001" }],
      }),
    }),
    env,
    ctx,
  );
  const scopedUnlinkRes = await worker.fetch(
    new Request(`https://worker.test/admin/orders/CNF-TEST-1001/media/${assetA}?orderItemId=${itemMId}`, {
      method: "DELETE",
      headers: adminHeaders(env),
    }),
    env,
    ctx,
  );
  assert.equal(scopedUnlinkRes.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM media_asset_orders WHERE order_number = 'CNF-TEST-1001' AND asset_id = ? AND order_item_id = ?").get(assetA, itemMId).c, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM media_asset_orders WHERE order_number = 'CNF-TEST-1001' AND asset_id = ? AND order_item_id = ?").get(assetA, itemLId).c, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM media_assets WHERE id = ?").get(assetA).c, 1);
  assert.ok(await env.MEDIA_PRIVATE.get("private/size-m-photo.png"), "Shared R2 file must NEVER be deleted on unlink");
  db.close();
});

test("Admin V2.2.2 Payment Consistency (Tests 1-8), Incremental Confirm Payment Idempotency, Historical Shipping Preservation & Cross-Currency Block", async () => {
  const { db, env, ctx } = buildIsolatedEnv();
  seedFixtureData(db);

  // Seed USD partial-payment order ($114 + $12 shipping = $126, already paid $50 -> remaining $76)
  db.prepare(`
    INSERT INTO orders (
      id, order_number, created_at, updated_at, customer_name, email, phone,
      country_code, country_name, address_line1, city, county, postcode,
      shipping_method_id, shipping_method_label, shipping_estimate, shipping_fee, quoted_shipping_fee,
      subtotal, discount, total, currency, payment_method, payment_fee, payment_fee_rate, final_total, paid_amount, status
    ) VALUES (
      'ord-usd-1008', 'CNF-TEST-1008', '2026-12-28 12:00:00', '2026-12-28 12:00:00',
      'Maya Test', 'maya@example.invalid', '+12025550108',
      'US', 'United States', '742 Evergreen Terrace', 'Boston', 'MA', '02116',
      'us-usps-standard', 'USPS', '7-12 days', 12, 12,
      114, 0, 126, 'USD', 'USD Transfer', 0, 0, 126, 50, 'awaiting_payment'
    )
  `).run();
  const insItem = db.prepare(`
    INSERT INTO order_items (order_id, product_code, title, slug, product_url, image_url, size, color, quantity, unit_price, line_total, currency)
    VALUES ('ord-usd-1008', 'CNF-ACT-001', 'Active Technical Jacket', 'active-technical-jacket', 'https://www.cnfans.co.uk/product/active-technical-jacket',
            'https://img.cnfans.co.uk/products/act-1.png', 'M', null, 1, 114, 114, 'USD')
  `).run();
  const usdItemId = Number(insItem.lastInsertRowid);

  // Test 1: Verify Worker detail returns consistent paid_amount=50, remaining_balance=76, overpayment_amount=0
  let { order: o } = await (await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1008", { headers: adminHeaders(env) }),
    env, ctx,
  )).json();
  assert.equal(o.final_total, 126);
  assert.equal(o.paid_amount, 50);
  assert.equal(o.remaining_balance, 76);
  assert.equal(o.overpayment_amount, 0);

  // Cross-currency country switch (US USD -> GB GBP) MUST be blocked (400 CROSS_CURRENCY_COUNTRY_MISMATCH)
  const crossCurRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1008", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: o.edit_version,
        expectedUpdatedAt: o.updated_at,
        customer: { country_code: "GB", country_name: "United Kingdom" },
        items: [{ id: usdItemId, product_code: "CNF-ACT-001", size: "M", quantity: 1, unit_price: 114 }],
      }),
    }),
    env, ctx,
  );
  assert.equal(crossCurRes.status, 400);
  assert.equal((await crossCurRes.json()).code, "CROSS_CURRENCY_COUNTRY_MISMATCH");

  // Editing ONLY customer name/address text within same country preserves historical shipping fee untouched!
  db.prepare("UPDATE orders SET shipping_fee = 7, shipping_method_id = 'legacy-custom', total = 121, final_total = 121 WHERE id = 'ord-usd-1008'").run();
  o = (await (await worker.fetch(new Request("https://worker.test/admin/orders/CNF-TEST-1008", { headers: adminHeaders(env) }), env, ctx)).json()).order;
  const textOnlyRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1008", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: o.edit_version,
        expectedUpdatedAt: o.updated_at,
        customer: { customer_name: "Maya Updated Name" },
        items: [{ id: usdItemId, product_code: "CNF-ACT-001", size: "M", quantity: 1, unit_price: 114 }],
      }),
    }),
    env, ctx,
  );
  assert.equal(textOnlyRes.status, 200);
  const textOnlyOrder = (await textOnlyRes.json()).order;
  assert.equal(textOnlyOrder.shipping_fee, 7, "Text-only edit must NEVER overwrite historical shipping_fee");
  assert.equal(textOnlyOrder.final_total, 121);

  // Restore $12 USPS for Tests 2-7
  db.prepare("UPDATE orders SET shipping_fee = 12, quoted_shipping_fee = 12, shipping_method_id = 'us-usps-standard', total = 126, final_total = 126 WHERE id = 'ord-usd-1008'").run();
  o = (await (await worker.fetch(new Request("https://worker.test/admin/orders/CNF-TEST-1008", { headers: adminHeaders(env) }), env, ctx)).json()).order;

  // Test 2: price $114 -> $124 -> total $136, paid $50, remaining $86
  o = (await (await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1008", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: o.edit_version,
        expectedUpdatedAt: o.updated_at,
        items: [{ id: usdItemId, product_code: "CNF-ACT-001", size: "M", quantity: 1, unit_price: 124 }],
      }),
    }),
    env, ctx,
  )).json()).order;
  assert.equal(o.final_total, 136);
  assert.equal(o.paid_amount, 50);
  assert.equal(o.remaining_balance, 86);

  // Test 3: back to $114 + $10 discount -> total $116, paid $50, remaining $66
  o = (await (await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1008", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: o.edit_version,
        expectedUpdatedAt: o.updated_at,
        items: [{ id: usdItemId, product_code: "CNF-ACT-001", size: "M", quantity: 1, unit_price: 114 }],
        discount: 10,
      }),
    }),
    env, ctx,
  )).json()).order;
  assert.equal(o.final_total, 116);
  assert.equal(o.paid_amount, 50);
  assert.equal(o.remaining_balance, 66);

  // Reset discount to 0 ($126 total, $50 paid, $76 remaining) for Test 7 (incremental confirm payment!)
  o = (await (await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1008", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: o.edit_version,
        expectedUpdatedAt: o.updated_at,
        items: [{ id: usdItemId, product_code: "CNF-ACT-001", size: "M", quantity: 1, unit_price: 114 }],
        discount: 0,
      }),
    }),
    env, ctx,
  )).json()).order;
  assert.equal(o.remaining_balance, 76);

  // Test 7: Incremental confirm payment of $76 -> cumulative paid becomes EXACTLY $126 (NOT $176!), status paid
  const payPayload = {
    action: "confirm_payment",
    paymentIncrement: 76,
    idempotencyKey: "pay-1008-final-76",
    expectedEditVersion: o.edit_version,
    expectedUpdatedAt: o.updated_at,
  };
  const payRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1008", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify(payPayload),
    }),
    env, ctx,
  );
  assert.equal(payRes.status, 200);
  o = (await payRes.json()).order;
  assert.equal(o.paid_amount, 126);
  assert.equal(o.remaining_balance, 0);
  assert.equal(o.simple_status, "paid");

  // Duplicate retry with same idempotencyKey MUST NOT double-count ($126 stays $126!)
  const dupPayRes = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1008", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify(payPayload),
    }),
    env, ctx,
  );
  assert.equal(dupPayRes.status, 200);
  const dupPayData = await dupPayRes.json();
  assert.equal(dupPayData.deduplicated, true);
  assert.equal(dupPayData.order.paid_amount, 126);

  // Test 5: Paid $126 order edited down to $110 -> paid stays $126, remaining $0, overpayment $16!
  o = (await (await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1008", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: o.edit_version,
        expectedUpdatedAt: o.updated_at,
        items: [{ id: usdItemId, product_code: "CNF-ACT-001", size: "M", quantity: 1, unit_price: 98 }],
        discount: 0,
      }),
    }),
    env, ctx,
  )).json()).order;
  assert.equal(o.final_total, 110);
  assert.equal(o.paid_amount, 126);
  assert.equal(o.remaining_balance, 0);
  assert.equal(o.overpayment_amount, 16);

  // Test 6: Paid $126 order edited UP to $150 -> paid stays $126, remaining $24; settling remaining $24 works!
  o = (await (await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1008", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "edit_order",
        expectedEditVersion: o.edit_version,
        expectedUpdatedAt: o.updated_at,
        items: [{ id: usdItemId, product_code: "CNF-ACT-001", size: "M", quantity: 1, unit_price: 138 }],
        discount: 0,
      }),
    }),
    env, ctx,
  )).json()).order;
  assert.equal(o.final_total, 150);
  assert.equal(o.paid_amount, 126);
  assert.equal(o.remaining_balance, 24);
  assert.equal(o.overpayment_amount, 0);

  const settle24Res = await worker.fetch(
    new Request("https://worker.test/admin/orders/CNF-TEST-1008", {
      method: "PATCH",
      headers: adminHeaders(env),
      body: JSON.stringify({
        action: "confirm_payment",
        paymentIncrement: 24,
        idempotencyKey: "pay-1008-diff-24",
        expectedEditVersion: o.edit_version,
        expectedUpdatedAt: o.updated_at,
      }),
    }),
    env, ctx,
  );
  assert.equal(settle24Res.status, 200);
  o = (await settle24Res.json()).order;
  assert.equal(o.paid_amount, 150);
  assert.equal(o.remaining_balance, 0);
  db.close();
});
