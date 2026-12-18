import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { loadProjectTypeScript } from "./test-support/loadWorker.mjs";

const { handleMediaRequest, cleanupExpiredMediaUploads } = loadProjectTypeScript(
  new URL("./mediaLibrary.ts", import.meta.url).pathname,
  { "node:crypto": { createHash } },
);
const { handleMediaRelations } = loadProjectTypeScript(
  new URL("./customerCrm.ts", import.meta.url).pathname,
  { "node:crypto": { createHash } },
);

const migrations = new URL("../migrations/", import.meta.url);
const ADMIN = "test-v31-token";

function validJpeg(size, seed = 1) {
  const bytes = Buffer.alloc(size, seed & 0xff);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01], 0);
  bytes[size - 2] = 0xff;
  bytes[size - 1] = 0xd9;
  return bytes;
}

function makeEnv(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const file of readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
    sql.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  sql.prepare(`INSERT INTO products (product_code, slug, title, category, subcategory, status, price_gbp)
    VALUES ('CNF-SET-001', 'test-set', 'Test Tracksuit Set', 'co-ords-sets', 'tracksuits', 'active', 99)`).run();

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
  const ops = { head: 0, get: 0, put: 0, delete: 0, deleteKeysTotal: 0 };
  const MEDIA_PRIVATE = {
    store,
    ops,
    async head(key) {
      ops.head += 1;
      const item = store.get(key);
      return item ? { key, size: item.bytes.byteLength, httpEtag: item.etag } : null;
    },
    async get(key) {
      ops.get += 1;
      const item = store.get(key);
      if (!item) return null;
      return {
        key, size: item.bytes.byteLength, httpEtag: item.etag,
        body: new Blob([item.bytes]).stream(),
        async arrayBuffer() { return item.bytes.buffer.slice(item.bytes.byteOffset, item.bytes.byteOffset + item.bytes.byteLength); },
      };
    },
    async put(key, body, opts = {}) {
      ops.put += 1;
      if (opts?.onlyIf?.etagDoesNotMatch === "*" && store.has(key)) return null;
      const buf = Buffer.from(body instanceof ArrayBuffer ? body : ArrayBuffer.isView(body) ? body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) : await new Response(body).arrayBuffer());
      const etag = `"${createHash("md5").update(buf).digest("hex")}"`;
      store.set(key, { bytes: buf, etag });
      return { key, size: buf.byteLength, httpEtag: etag };
    },
    async delete(keys) {
      ops.delete += 1;
      const list = Array.isArray(keys) ? keys : [keys];
      ops.deleteKeysTotal += list.length;
      for (const k of list) store.delete(k);
    },
  };

  const env = { DB, MEDIA_PRIVATE, PRODUCT_IMAGES: MEDIA_PRIVATE, ADMIN_TOKEN: ADMIN, MEDIA_LOCAL_ORIGIN: "http://127.0.0.1:4006", MEDIA_PUBLIC_BASE_URL: "http://127.0.0.1:8789" };
  return {
    sql, env, MEDIA_PRIVATE,
    callMedia(pathname, init = {}) {
      const url = new URL(`http://127.0.0.1:8789${pathname}`);
      return handleMediaRequest(new Request(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${ADMIN}` } }), env, url.pathname);
    },
    callRelations(pathname, init = {}) {
      const url = new URL(`http://127.0.0.1:8789${pathname}`);
      return handleMediaRelations(new Request(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${ADMIN}` } }), env, url.pathname);
    },
  };
}

test("cleanupExpiredMediaUploads batches R2 deletes for aged terminal sessions and marks chunks_cleaned_at so subsequent runs do 0 deletes", async (t) => {
  const ctx = makeEnv(t);
  const folder = ctx.sql.prepare("SELECT id FROM media_folders WHERE business_key='unfiled:customer-feedback'").get();
  for (let i = 0; i < 45; i += 1) {
    const assetId = randomUUID();
    const sessionId = randomUUID();
    const sha = createHash("sha256").update(`aged-v31-${i}`).digest("hex");
    ctx.sql.prepare(`INSERT INTO media_assets (
      id, display_name, display_name_base, sequence_number, upload_request_id, folder_id, sequence_scope_id,
      original_filename, media_type, original_mime_type, original_extension, category_id, original_key,
      original_bytes, client_sha256, sha256, visibility, upload_status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'image', 'image/jpeg', 'jpg', 'cat-review', ?, 512, ?, ?, 'private', 'ready',
      datetime('now', '-48 hours'), datetime('now', '-48 hours'))`)
      .run(assetId, `Aged ${i}.jpg`, `Aged ${i}`, i + 1, randomUUID(), folder.id, folder.id, `aged-${i}.jpg`,
        `originals/${assetId}/source.jpg`, sha, sha);
    ctx.sql.prepare(`INSERT INTO media_upload_sessions (
      id, batch_id, asset_id, target, expected_bytes, expected_chunks, mime_type, status, created_at
    ) VALUES (?, ?, ?, 'original', 512, 1, 'image/jpeg', 'complete', datetime('now', '-48 hours'))`)
      .run(sessionId, randomUUID(), assetId);
  }

  // First cleanup deletes all 45 keys in 1 single batched R2 delete call and marks chunks_cleaned_at
  const firstRun = await cleanupExpiredMediaUploads(ctx.env, Date.now(), 50);
  assert.equal(firstRun, 45);
  assert.equal(ctx.MEDIA_PRIVATE.ops.delete, 1);
  assert.equal(ctx.MEDIA_PRIVATE.ops.deleteKeysTotal, 45);

  // Second cleanup finds 0 uncleaned sessions -> 0 R2 deletes!
  const secondRun = await cleanupExpiredMediaUploads(ctx.env, Date.now(), 50);
  assert.equal(secondRun, 0);
  assert.equal(ctx.MEDIA_PRIVATE.ops.delete, 1);
});

test("POST /admin/media/uploads/batch allocates consecutive sequence numbers, isolates duplicates, and supports replay", async (t) => {
  const ctx = makeEnv(t);
  const batchId = randomUUID();
  const files = Array.from({ length: 6 }, (_, i) => {
    const bytes = validJpeg(4096, i + 10);
    return {
      bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      requestId: randomUUID(),
      name: `photo-${i + 1}.jpg`,
    };
  });
  // Make item #4 a duplicate of item #1 to test per-item isolation
  const payload = {
    items: [
      ...files.slice(0, 3),
      { ...files[0], requestId: randomUUID(), name: "dup.jpg" },
      ...files.slice(3),
    ].map((f) => ({
      batchId,
      clientRequestId: f.requestId,
      originalFilename: f.name,
      mimeType: "image/jpeg",
      size: f.bytes.byteLength,
      sha256: f.sha256,
      visibility: "private",
      categoryId: "cat-product",
      duplicatePolicy: "skip",
      displayNameBase: f.name.replace(".jpg", ""),
      width: 800,
      height: 800,
    })),
  };

  const res = await ctx.callMedia("/admin/media/uploads/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.items.length, 7);
  assert.equal(data.items[3].ok, false);
  assert.equal(data.items[3].duplicate, true);
  assert.equal(data.items.filter((i) => i.ok).length, 6);

  // Verify exact consecutive sequences 1..6 in DB
  const seqs = ctx.sql.prepare("SELECT sequence_number FROM media_assets ORDER BY sequence_number ASC").all().map((r) => r.sequence_number);
  assert.equal(JSON.stringify(seqs), JSON.stringify([1, 2, 3, 4, 5, 6]));

  // Replay exact same requestId returns existing session without creating duplicates
  const replay = await ctx.callMedia("/admin/media/uploads/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: [payload.items[0]] }),
  });
  const replayData = await replay.json();
  assert.equal(replayData.items[0].ok, true);
  assert.equal(replayData.items[0].reusedRequest, true);
  assert.equal(replayData.items[0].assetId, data.items[0].assetId);
});

test("Sets case persists templateType, separate top/bottom sizes, subcategory lookup, bulk-apply, and preserves historical custom measurements", async (t) => {
  const ctx = makeEnv(t);
  const caseId = randomUUID();
  const createRes = await ctx.callRelations("/admin/media-relations/fit-cases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId: caseId,
      productCode: "CNF-SET-001",
      orderNumber: "",
      actualMadeSize: "上衣 L / 裤子 XL",
      templateType: "sets",
      topActualSize: "L",
      bottomActualSize: "XL",
    }),
  });
  assert.equal(createRes.status, 201);

  // Upload 2 photos via batch init + fast path
  const f1 = validJpeg(4096, 31);
  const f2 = validJpeg(4096, 32);
  const initRes = await ctx.callMedia("/admin/media/uploads/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      items: [
        {
          batchId: caseId, clientRequestId: randomUUID(), originalFilename: "top.jpg",
          mimeType: "image/jpeg", size: f1.byteLength, sha256: createHash("sha256").update(f1).digest("hex"),
          visibility: "private", categoryId: "cat-product", duplicatePolicy: "skip", displayNameBase: "Top Front", width: 800, height: 800,
        },
        {
          batchId: caseId, clientRequestId: randomUUID(), originalFilename: "waist.jpg",
          mimeType: "image/jpeg", size: f2.byteLength, sha256: createHash("sha256").update(f2).digest("hex"),
          visibility: "private", categoryId: "cat-sizing", duplicatePolicy: "skip", displayNameBase: "Flat Waist Width", width: 800, height: 800,
        },
      ],
    }),
  });
  const initItems = (await initRes.json()).items;
  for (const [idx, bytes] of [[0, f1], [1, f2]]) {
    const put = await ctx.callMedia(`/admin/media/uploads/${initItems[idx].uploadSessionId}/parts/0?complete=1`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: bytes,
    });
    assert.equal(put.status, 200);
  }

  // Bulk-apply in ONE call
  const bulkRes = await ctx.callRelations("/admin/media-relations/bulk-apply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      assetIds: [initItems[0].assetId, initItems[1].assetId],
      mode: "append",
      products: [{ productCode: "CNF-SET-001" }],
      orders: [],
    }),
  });
  assert.equal(bulkRes.status, 200);
  const bulkData = await bulkRes.json();
  assert.equal(bulkData.ok, true);
  assert.equal(bulkData.succeeded, 2);

  // PATCH fit-cases-v3 with set slots, separate sizes, unified measurements + legacy custom measurement
  const patchRes = await ctx.callRelations(`/admin/media-relations/fit-cases-v3/${caseId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      revision: "",
      operationId: randomUUID(),
      actualMadeSize: "上衣 L / 裤子 XL",
      templateType: "sets",
      topActualSize: "L",
      bottomActualSize: "XL",
      photos: [
        { id: initItems[0].assetId, slot: "top-front" },
        { id: initItems[1].assetId, slot: "bottom-waist-width" },
      ],
      measurements: [
        { key: "upper:chest-width", label: "Flat Chest Width", kind: "flat-width", value: 58, unit: "cm" },
        { key: "trousers:waist-width", label: "Flat Waist Width", kind: "flat-width", value: 42, unit: "cm" },
        { key: "extra:legacy-note", label: "裤宽", kind: "other", value: 41, unit: "cm" },
      ],
      removeMeasurements: [],
    }),
  });
  assert.equal(patchRes.status, 200);

  const detailRes = await ctx.callRelations(`/admin/media-relations/fit-cases-v3/${caseId}`, { method: "GET" });
  assert.equal(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.equal(detail.case.category, "co-ords-sets");
  assert.equal(detail.case.subcategory, "tracksuits");
  assert.equal(detail.case.media_template, "sets");
  assert.equal(detail.case.top_actual_size, "L");
  assert.equal(detail.case.bottom_actual_size, "XL");
  assert.equal(detail.measurements.length, 3);
  assert.ok(detail.measurements.some((m) => m.measurement_key === "extra:legacy-note" && m.measurement_label === "裤宽"));
});
