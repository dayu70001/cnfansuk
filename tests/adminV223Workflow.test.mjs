import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(root, "workers/catalog-api/migrations");
const templates = loadProjectTypeScript(path.join(root, "lib/mediaProductTemplates.ts"));
const { handleMediaRequest } = loadProjectTypeScript(
  path.join(root, "workers/catalog-api/src/mediaLibrary.ts"),
  { "node:crypto": { createHash } },
);
const { handleMediaRelations } = loadProjectTypeScript(
  path.join(root, "workers/catalog-api/src/customerCrm.ts"),
  { "node:crypto": { createHash } },
);
const { readAdminOrderDetailV2 } = loadProjectTypeScript(
  path.join(root, "workers/catalog-api/src/adminOrdersV2.ts"),
);

const ADMIN = "test-v223-token";

function validJpeg(size, seed = 1) {
  const bytes = Buffer.alloc(size, seed & 0xff);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01], 0);
  bytes[size - 2] = 0xff;
  bytes[size - 1] = 0xd9;
  return bytes;
}

function makeTestEnv(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
    sql.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
  }

  // Seed top, bottom, set, and delisted products (plus we will create an order item for a deleted product missing from products!)
  sql.prepare(`
    INSERT INTO products (product_code, slug, title, category, subcategory, status, price_gbp) VALUES
      ('CNF-TOP-1', 'test-top', 'Technical Shell Jacket', 'outerwear', 'jackets', 'active', 88),
      ('CNF-BOT-1', 'test-bot', 'Relaxed Wide Trousers', 'bottoms', 'trousers', 'active', 74),
      ('CNF-SET-1', 'test-set', 'Fleece Tracksuit Set', 'co-ords-sets', 'tracksuits', 'active', 125)
  `).run();

  // Order with 2 identical product_code/size/color items at DIFFERENT prices + 1 set + 1 deleted historical product
  sql.prepare(`
    INSERT INTO orders (
      id, order_number, customer_name, email, phone, country_code, country_name,
      address_line1, city, postcode, shipping_method_id, shipping_method_label, shipping_estimate,
      shipping_fee, subtotal, total, currency, payment_method, payment_fee, payment_fee_rate, final_total, status
    ) VALUES (
      'ord-v223-1', 'CNF-261229-9001', 'Alex Demo', 'alex@example.invalid', '+447700900001', 'GB', 'United Kingdom',
      '10 Demo Rd', 'London', 'SW1A 1AA', 'royal-mail-tracked', 'Royal Mail Tracked', '5-9 days',
      0, 397, 397, 'GBP', 'bank_transfer', 0, 0, 397, 'awaiting_payment'
    )
  `).run();

  sql.prepare(`
    INSERT INTO order_items (id, order_id, product_code, title, slug, product_url, image_url, size, color, quantity, unit_price, line_total, currency) VALUES
      (101, 'ord-v223-1', 'CNF-TOP-1', 'Technical Shell Jacket', 'test-top', '/product/test-top', 'https://img.example.invalid/top.webp', 'M', 'Black', 1, 88, 88, 'GBP'),
      (102, 'ord-v223-1', 'CNF-TOP-1', 'Technical Shell Jacket', 'test-top', '/product/test-top', 'https://img.example.invalid/top.webp', 'M', 'Black', 1, 80, 80, 'GBP'),
      (103, 'ord-v223-1', 'CNF-SET-1', 'Fleece Tracksuit Set', 'test-set', '/product/test-set', 'https://img.example.invalid/set.webp', 'L', 'Grey', 1, 125, 125, 'GBP'),
      (104, 'ord-v223-1', 'CNF-GONE-OLD', 'Historical Deleted Coat', 'old-coat', '/product/old-coat', NULL, 'XL', 'Charcoal', 1, 104, 104, 'GBP')
  `).run();

  function stmt(query, params = []) {
    return {
      sql: query,
      params,
      bind(...next) { return stmt(query, next); },
      async first() { return sql.prepare(query).get(...params) ?? null; },
      async all() { return { results: sql.prepare(query).all(...params), success: true, meta: {} }; },
      async run() {
        const res = sql.prepare(query).run(...params);
        return { success: true, meta: { changes: Number(res.changes || 0), last_row_id: Number(res.lastInsertRowid || 0) } };
      },
    };
  }
  const DB = {
    prepare(q) { return stmt(q, []); },
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const out = [];
        for (const s of statements) {
          const isSelect = /^\s*(?:SELECT|WITH|PRAGMA)/i.test(s.sql) || /\bRETURNING\b/i.test(s.sql);
          if (isSelect) {
            const results = sql.prepare(s.sql).all(...s.params);
            out.push({ results, success: true, meta: { changes: results.length } });
          } else {
            const res = sql.prepare(s.sql).run(...s.params);
            out.push({ results: [], success: true, meta: { changes: Number(res.changes || 0) } });
          }
        }
        sql.exec("COMMIT");
        return out;
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
    },
  };

  const store = new Map();
  const MEDIA_PRIVATE = {
    store,
    async head(key) {
      const item = store.get(key);
      return item ? { key, size: item.bytes.byteLength, httpEtag: item.etag } : null;
    },
    async get(key) {
      const item = store.get(key);
      if (!item) return null;
      return {
        key, size: item.bytes.byteLength, httpEtag: item.etag,
        body: new Blob([item.bytes]).stream(),
        async arrayBuffer() { return item.bytes.buffer.slice(item.bytes.byteOffset, item.bytes.byteOffset + item.bytes.byteLength); },
      };
    },
    async put(key, body) {
      const buf = Buffer.from(body instanceof ArrayBuffer ? body : ArrayBuffer.isView(body) ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) : await new Response(body).arrayBuffer());
      const etag = `"${createHash("md5").update(buf).digest("hex")}"`;
      store.set(key, { bytes: buf, etag });
      return { key, size: buf.byteLength, httpEtag: etag };
    },
    async delete(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) store.delete(k);
    },
  };

  const env = { DB, MEDIA_PRIVATE, PRODUCT_IMAGES: MEDIA_PRIVATE, ADMIN_TOKEN: ADMIN, MEDIA_LOCAL_ORIGIN: "http://127.0.0.1:4121", MEDIA_PUBLIC_BASE_URL: "http://127.0.0.1:4121" };
  const helpers = {
    imageBaseUrl: "http://127.0.0.1:4121",
    storefrontBaseUrl: "http://127.0.0.1:4120",
    jsonResponse: (_req, body, status = 200) => new Response(JSON.stringify(body), { status }),
    d1All: (_e, _c, q, v = []) => DB.prepare(q).bind(...v).all(),
    d1First: (_e, _c, q, v = []) => DB.prepare(q).bind(...v).first(),
    d1Run: (_e, _c, q, v = []) => DB.prepare(q).bind(...v).run(),
    readBoundedJson: (req) => req.json(),
    savedOrderLastMileCarrier: () => "Royal Mail",
    nextTimestamp: () => new Date().toISOString(),
    getCurrencyPrice: (p) => p.price_gbp,
  };

  async function uploadPhoto(caseId, seed, filename, categoryId = "cat-product") {
    const bytes = validJpeg(2048, seed);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const initRes = await handleMediaRequest(
      new Request("http://127.0.0.1:4121/admin/media/uploads/batch", {
        method: "POST",
        headers: { Authorization: `Bearer ${ADMIN}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{
            batchId: caseId, clientRequestId: randomUUID(), originalFilename: filename,
            mimeType: "image/jpeg", size: bytes.byteLength, sha256,
            visibility: "private", categoryId, duplicatePolicy: "skip",
            displayNameBase: filename.replace(".jpg", ""), width: 800, height: 800,
          }],
        }),
      }),
      env,
      "/admin/media/uploads/batch",
    );
    const init = (await initRes.json()).items[0];
    assert.equal(init.ok, true);
    const putRes = await handleMediaRequest(
      new Request(`http://127.0.0.1:4121/admin/media/uploads/${init.uploadSessionId}/parts/0?complete=1`, {
        method: "PUT",
        headers: { Authorization: `Bearer ${ADMIN}`, "Content-Type": "application/octet-stream" },
        body: bytes,
      }),
      env,
      `/admin/media/uploads/${init.uploadSessionId}/parts/0`,
    );
    assert.equal(putRes.status, 200);
    return init.assetId;
  }

  return { sql, env, helpers, MEDIA_PRIVATE, uploadPhoto };
}

test("V2.2.3 numeric measurement definitions reuse UNIFIED_MEASUREMENTS keys and keep flat-width semantics distinct from circumference", () => {
  const topsSections = templates.getTemplateNumericMeasurementSections("tops");
  assert.equal(topsSections.length, 1);
  assert.deepEqual(
    Array.from(topsSections[0].fields, (f) => [f.measurementKey, f.kind]),
    [
      ["upper:chest-width", "flat-width"],
      ["upper:body-length", "length"],
      ["upper:sleeve-length", "length"],
      ["upper:shoulder-width", "flat-width"],
    ],
  );

  const bottomsSections = templates.getTemplateNumericMeasurementSections("bottoms");
  assert.equal(bottomsSections.length, 1);
  assert.deepEqual(
    Array.from(bottomsSections[0].fields, (f) => [f.measurementKey, f.kind]),
    [
      ["trousers:waist-width", "flat-width"],
      ["trousers:trouser-length", "length"],
      ["trousers:hip-width", "flat-width"],
      ["trousers:thigh-width", "flat-width"],
      ["trousers:hem-width", "flat-width"],
    ],
  );

  const setsSections = templates.getTemplateNumericMeasurementSections("sets");
  assert.equal(setsSections.length, 2);
  assert.equal(setsSections[0].fields.length, 4);
  assert.equal(setsSections[1].fields.length, 5);
  assert.equal(templates.getTemplateNumericMeasurementSections("generic").length, 0);
});

test("V2.2.3 isolates identical SKU/size/color items by order_item_id, supports deleted historical product, and unlinks cleanly without deleting R2", async (t) => {
  const ctx = makeTestEnv(t);
  const callRel = (pathname, init = {}) =>
    handleMediaRelations(
      new Request(`http://127.0.0.1:4121${pathname}`, { ...init, headers: { Authorization: `Bearer ${ADMIN}`, ...(init.headers || {}) } }),
      ctx.env,
      pathname,
    );

  // 1. Upload photos + measurements for line #1 (order_item_id=101, £88) ONLY — line #2 (order_item_id=102, same SKU/size/color, £80) must stay at 0!
  const case101 = randomUUID();
  const c1Res = await callRel("/admin/media-relations/fit-cases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId: case101, productCode: "CNF-TOP-1", orderNumber: "CNF-261229-9001", orderItemId: 101,
      actualMadeSize: "M", templateType: "tops",
    }),
  });
  assert.equal(c1Res.status, 201);
  const front101 = await ctx.uploadPhoto(case101, 11, "front-101.jpg", "cat-product");
  const chest101 = await ctx.uploadPhoto(case101, 12, "chest-101.jpg", "cat-sizing");

  const bulk101 = await callRel("/admin/media-relations/bulk-apply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      assetIds: [front101, chest101], mode: "append",
      products: [{ productCode: "CNF-TOP-1" }],
      orders: [{ orderNumber: "CNF-261229-9001", orderItemId: 101, productCode: "CNF-TOP-1", actualMadeSize: "M" }],
    }),
  });
  assert.equal(bulk101.status, 200);

  const patch101 = await callRel(`/admin/media-relations/fit-cases-v3/${case101}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      revision: "", operationId: randomUUID(), actualMadeSize: "M", templateType: "tops",
      photos: [{ id: front101, slot: "front" }, { id: chest101, slot: "chest-width" }],
      measurements: [
        { key: "upper:chest-width", label: "Flat Chest Width", kind: "flat-width", value: 58.5, unit: "cm" },
        { key: "upper:shoulder-width", label: "Shoulder Width", kind: "flat-width", value: 47, unit: "cm" },
      ],
      removeMeasurements: [],
    }),
  });
  assert.equal(patch101.status, 200);
  const rev101 = (await patch101.json()).revision;

  // 2. Historical deleted product (CNF-GONE-OLD, order_item_id=104, missing from products table) ALSO succeeds cleanly!
  const case104 = randomUUID();
  const c4Res = await callRel("/admin/media-relations/fit-cases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId: case104, productCode: "CNF-GONE-OLD", orderNumber: "CNF-261229-9001", orderItemId: 104,
      actualMadeSize: "XL", templateType: "tops",
    }),
  });
  assert.equal(c4Res.status, 201);
  const front104 = await ctx.uploadPhoto(case104, 44, "deleted-front.jpg", "cat-product");
  const bulk104 = await callRel("/admin/media-relations/bulk-apply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      assetIds: [front104], mode: "append", products: [],
      orders: [{ orderNumber: "CNF-261229-9001", orderItemId: 104, productCode: "CNF-GONE-OLD", actualMadeSize: "XL" }],
    }),
  });
  assert.equal(bulk104.status, 200);
  const patch104 = await callRel(`/admin/media-relations/fit-cases-v3/${case104}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      revision: "", operationId: randomUUID(), actualMadeSize: "XL", templateType: "tops",
      photos: [{ id: front104, slot: "front" }],
      measurements: [{ key: "upper:body-length", label: "Body Length", kind: "length", value: 74, unit: "cm" }],
      removeMeasurements: [],
    }),
  });
  assert.equal(patch104.status, 200);

  // 3. Verify readAdminOrderDetailV2 returns exact taxonomy & isolated per-order_item_id counts
  const detail = await readAdminOrderDetailV2(ctx.env, "CNF-261229-9001", ctx.helpers);
  assert.equal(detail.item_meta["101"].category, "outerwear");
  assert.equal(detail.item_meta["101"].photo_count, 2);
  assert.equal(detail.item_meta["101"].measurement_count, 2);
  // Same SKU/size/color item 102 stays 100% isolated at 0!
  assert.equal(detail.item_meta["102"].photo_count, 0);
  assert.equal(detail.item_meta["102"].measurement_count, 0);
  // Set item 103 reports co-ords-sets/tracksuits
  assert.equal(detail.item_meta["103"].category, "co-ords-sets");
  assert.equal(detail.item_meta["103"].subcategory, "tracksuits");
  // Deleted historical item 104 reports current_product_exists=false yet preserves 1 photo + 1 measurement!
  assert.equal(detail.item_meta["104"].current_product_exists, false);
  assert.equal(detail.item_meta["104"].photo_count, 1);
  assert.equal(detail.item_meta["104"].measurement_count, 1);

  // 4. Removing chest101 from case101 unlinks BOTH media_fit_case_assets AND media_asset_orders(101),
  //    while NEVER deleting media_assets or R2 object!
  const r2SizeBefore = ctx.MEDIA_PRIVATE.store.size;
  const unlinkPatch = await callRel(`/admin/media-relations/fit-cases-v3/${case101}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      revision: rev101, operationId: randomUUID(), actualMadeSize: "M", templateType: "tops",
      photos: [{ id: front101, slot: "front" }],
      measurements: [],
      removeMeasurements: [],
    }),
  });
  assert.equal(unlinkPatch.status, 200);
  const afterDetail = await readAdminOrderDetailV2(ctx.env, "CNF-261229-9001", ctx.helpers);
  assert.equal(afterDetail.item_meta["101"].photo_count, 1);
  const assetStillExists = ctx.sql.prepare("SELECT id, deleted_at FROM media_assets WHERE id=?").get(chest101);
  assert.ok(assetStillExists && assetStillExists.deleted_at === null, "Unlinking must NEVER delete media_assets");
  assert.equal(ctx.MEDIA_PRIVATE.store.size, r2SizeBefore, "Unlinking must NEVER delete R2 files");
});
