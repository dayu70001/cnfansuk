import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { loadProjectTypeScript } from "./test-support/loadWorker.mjs";

const { handleMediaRequest, mediaConstants } = loadProjectTypeScript(
  new URL("./mediaLibrary.ts", import.meta.url).pathname,
  { "node:crypto": { createHash } },
);
const migrations = new URL("../migrations/", import.meta.url);
const ADMIN = "test-v303-token";

function validJpeg(size, seed = 1) {
  const bytes = Buffer.alloc(size, seed & 0xff);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01], 0);
  bytes[size - 2] = 0xff;
  bytes[size - 1] = 0xd9;
  return bytes;
}

function validWebp(size, seed = 2) {
  const bytes = Buffer.alloc(size, seed & 0xff);
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(size - 8, 4);
  bytes.write("WEBP", 8, "ascii");
  bytes.write("VP8 ", 12, "ascii");
  return bytes;
}

function makeR2Bucket(options = {}) {
  const store = new Map();
  const ops = { head: 0, get: 0, put: 0, delete: 0, createMultipart: 0, uploadPart: 0, completeMultipart: 0, abortMultipart: 0 };
  const active = { head: 0, get: 0, uploadPart: 0 };
  const peak = { head: 0, get: 0, uploadPart: 0 };
  const delay = () => (options.delayMs ? new Promise((r) => setTimeout(r, options.delayMs)) : Promise.resolve());
  let failPutRemaining = options.failPutCount || 0;
  let failGetKey = options.failGetKey || null;

  return {
    store,
    ops,
    peak,
    async head(key) {
      ops.head += 1;
      active.head += 1;
      peak.head = Math.max(peak.head, active.head);
      await delay();
      active.head -= 1;
      const item = store.get(key);
      return item ? { key, size: item.bytes.byteLength, httpEtag: item.etag, httpMetadata: item.httpMetadata } : null;
    },
    async get(key) {
      ops.get += 1;
      active.get += 1;
      peak.get = Math.max(peak.get, active.get);
      await delay();
      active.get -= 1;
      if (failGetKey && key.includes(failGetKey)) throw new Error("synthetic R2 GET failure");
      const item = store.get(key);
      if (!item) return null;
      return {
        key,
        size: item.bytes.byteLength,
        httpEtag: item.etag,
        httpMetadata: item.httpMetadata,
        body: new Blob([item.bytes]).stream(),
        async arrayBuffer() {
          return item.bytes.buffer.slice(item.bytes.byteOffset, item.bytes.byteOffset + item.bytes.byteLength);
        },
        writeHttpMetadata(headers) {
          if (item.httpMetadata?.contentType) headers.set("Content-Type", item.httpMetadata.contentType);
        },
      };
    },
    async put(key, body, putOpts = {}) {
      ops.put += 1;
      await delay();
      if (failPutRemaining > 0) {
        failPutRemaining -= 1;
        throw new Error("synthetic R2 PUT failure");
      }
      if (putOpts?.onlyIf?.etagDoesNotMatch === "*" && store.has(key)) return null;
      const buf = body instanceof ArrayBuffer
        ? Buffer.from(body)
        : ArrayBuffer.isView(body)
          ? Buffer.from(body.buffer, body.byteOffset, body.byteLength)
          : Buffer.from(await new Response(body).arrayBuffer());
      if (putOpts?.sha256) {
        const expected = typeof putOpts.sha256 === "string" ? putOpts.sha256.toLowerCase() : Buffer.from(putOpts.sha256).toString("hex");
        const actual = createHash("sha256").update(buf).digest("hex");
        assert.equal(actual, expected, "R2 put sha256 option must match payload bytes");
      }
      const etag = `"${createHash("md5").update(buf).digest("hex")}"`;
      store.set(key, { bytes: buf, etag, httpMetadata: putOpts?.httpMetadata || {} });
      return { key, size: buf.byteLength, httpEtag: etag };
    },
    async delete(keys) {
      ops.delete += 1;
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
    async createMultipartUpload(key, mpOpts = {}) {
      ops.createMultipart += 1;
      const parts = [];
      return {
        async uploadPart(partNumber, value) {
          ops.uploadPart += 1;
          active.uploadPart += 1;
          peak.uploadPart = Math.max(peak.uploadPart, active.uploadPart);
          await delay();
          active.uploadPart -= 1;
          parts.push({ partNumber, bytes: Buffer.from(value) });
          return { partNumber, etag: `part-${partNumber}` };
        },
        async complete(uploadedParts) {
          ops.completeMultipart += 1;
          // Verify caller passes parts in ascending partNumber order
          assert.deepEqual(uploadedParts.map((p) => p.partNumber), uploadedParts.map((_, i) => i + 1));
          const ordered = uploadedParts.map((u) => parts.find((p) => p.partNumber === u.partNumber).bytes);
          const full = Buffer.concat(ordered);
          const etag = `"${createHash("md5").update(full).digest("hex")}-${uploadedParts.length}"`;
          store.set(key, { bytes: full, etag, httpMetadata: mpOpts?.httpMetadata || {} });
          return { key, size: full.byteLength, httpEtag: etag };
        },
        async abort() {
          ops.abortMultipart += 1;
        },
      };
    },
  };
}

function makeEnv(t, r2Opts = {}) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const name of readdirSync(migrations).filter((n) => n.endsWith(".sql")).sort()) {
    sql.exec(readFileSync(new URL(name, migrations), "utf8"));
  }
  let failBatchMatch = null;
  let txChain = Promise.resolve();
  const DB = {
    prepare(query) {
      const stmt = sql.prepare(query);
      const wrap = (values) => ({
        sql: query,
        values,
        first: async () => stmt.get(...values) ?? null,
        all: async () => ({ results: stmt.all(...values) }),
        run: async () => {
          const r = stmt.run(...values);
          return { meta: { changes: Number(r.changes || 0) } };
        },
        runSync: () => {
          const r = stmt.run(...values);
          return { meta: { changes: Number(r.changes || 0) } };
        },
      });
      return {
        bind: (...values) => wrap(values),
        first: async () => stmt.get() ?? null,
        all: async () => ({ results: stmt.all() }),
        run: async () => ({ meta: { changes: Number(stmt.run().changes || 0) } }),
        runSync: () => ({ meta: { changes: Number(stmt.run().changes || 0) } }),
      };
    },
    async batch(statements) {
      const execute = async () => {
        if (failBatchMatch && statements.some((s) => failBatchMatch.test(s.sql || ""))) {
          failBatchMatch = null;
          throw new Error("synthetic D1 batch failure");
        }
        sql.exec("BEGIN");
        try {
          const results = [];
          for (const s of statements) results.push(s.runSync());
          sql.exec("COMMIT");
          return results;
        } catch (err) {
          sql.exec("ROLLBACK");
          throw err;
        }
      };
      const next = txChain.then(execute, execute);
      txChain = next.catch(() => {});
      return next;
    },
  };
  const MEDIA_PRIVATE = makeR2Bucket(r2Opts);
  const PRODUCT_IMAGES = makeR2Bucket(r2Opts);
  const env = { DB, ADMIN_TOKEN: ADMIN, MEDIA_PRIVATE, PRODUCT_IMAGES, MEDIA_LOCAL_ORIGIN: "http://127.0.0.1:4006", MEDIA_PUBLIC_BASE_URL: "http://127.0.0.1:8789" };
  return {
    sql,
    env,
    MEDIA_PRIVATE,
    PRODUCT_IMAGES,
    failNextBatchMatching(re) { failBatchMatch = re; },
    async call(pathname, init = {}) {
      const url = new URL(`http://127.0.0.1:8789${pathname}`);
      const headers = new Headers(init.headers || {});
      headers.set("Authorization", `Bearer ${ADMIN}`);
      return handleMediaRequest(new Request(url, { ...init, headers }), env, url.pathname);
    },
  };
}

test("small-file fast path (<= 4 MiB) skips temp chunks & multipart, cuts R2 ops to 1 HEAD + 1 PUT, and supports idempotent replay", async (t) => {
  const ctx = makeEnv(t);
  const file = validJpeg(64 * 1024, 7);
  const sha = createHash("sha256").update(file).digest("hex");
  const initRes = await ctx.call("/admin/media/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      batchId: randomUUID(),
      clientRequestId: randomUUID(),
      originalFilename: "feedback-01.jpg",
      mimeType: "image/jpeg",
      size: file.byteLength,
      sha256: sha,
      visibility: "private",
      categoryId: "cat-review",
      duplicatePolicy: "skip",
      displayNameBase: "feedback-01",
      width: 1200,
      height: 1600,
    }),
  });
  assert.equal(initRes.status, 201);
  const init = await initRes.json();
  assert.equal(init.chunks, 1);

  const putRes = await ctx.call(`/admin/media/uploads/${init.uploadSessionId}/parts/0?complete=1`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
  assert.equal(putRes.status, 200);
  const payload = await putRes.json();
  assert.equal(payload.completed, true);
  assert.equal(payload.asset.uploadStatus, "ready");
  assert.equal(payload.asset.visibility, "private");

  // Verify R2 op savings: 0 HEAD + 1 conditional PUT (etagDoesNotMatch), zero multipart, zero temp chunk GET/DELETE
  assert.deepEqual(ctx.MEDIA_PRIVATE.ops, {
    head: 0, get: 0, put: 1, delete: 0,
    createMultipart: 0, uploadPart: 0, completeMultipart: 0, abortMultipart: 0,
  });
  assert.deepEqual([...ctx.MEDIA_PRIVATE.store.keys()], [`originals/${init.assetId}/source.jpg`]);

  // Idempotent replay of the exact same PUT ?complete=1 returns 200 without rewriting R2
  const replayRes = await ctx.call(`/admin/media/uploads/${init.uploadSessionId}/parts/0?complete=1`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: file,
  });
  assert.equal(replayRes.status, 200);
  assert.equal((await replayRes.json()).completed, true);
  assert.equal(ctx.MEDIA_PRIVATE.ops.put, 1);
});

test("small-file fast path rejects forged SHA-256 (422) and corrupt signature (415) with zero R2 writes and releases hash claim", async (t) => {
  const ctx = makeEnv(t);
  const file = validJpeg(32 * 1024, 9);
  const forgedSha = "f".repeat(64);
  const init1 = await (await ctx.call("/admin/media/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      batchId: randomUUID(), clientRequestId: randomUUID(), originalFilename: "bad-sha.jpg",
      mimeType: "image/jpeg", size: file.byteLength, sha256: forgedSha,
      visibility: "private", categoryId: "cat-review", duplicatePolicy: "skip", displayNameBase: "bad-sha",
    }),
  })).json();
  const r1 = await ctx.call(`/admin/media/uploads/${init1.uploadSessionId}/parts/0?complete=1`, {
    method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file,
  });
  assert.equal(r1.status, 422);
  assert.equal(ctx.MEDIA_PRIVATE.ops.put, 0);
  const claims1 = ctx.sql.prepare("SELECT COUNT(*) AS n FROM media_content_hash_claims WHERE asset_id=?").get(init1.assetId).n;
  assert.equal(claims1, 0);

  const corrupt = Buffer.alloc(16 * 1024, 0x41);
  const corruptSha = createHash("sha256").update(corrupt).digest("hex");
  const init2 = await (await ctx.call("/admin/media/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      batchId: randomUUID(), clientRequestId: randomUUID(), originalFilename: "corrupt.jpg",
      mimeType: "image/jpeg", size: corrupt.byteLength, sha256: corruptSha,
      visibility: "private", categoryId: "cat-review", duplicatePolicy: "skip", displayNameBase: "corrupt",
    }),
  })).json();
  const r2 = await ctx.call(`/admin/media/uploads/${init2.uploadSessionId}/parts/0?complete=1`, {
    method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: corrupt,
  });
  assert.equal(r2.status, 415);
  assert.equal(ctx.MEDIA_PRIVATE.ops.put, 0);
  const row2 = ctx.sql.prepare("SELECT upload_status FROM media_assets WHERE id=?").get(init2.assetId);
  assert.equal(row2.upload_status, "failed");
});

test("small-file fast path recovers cleanly from transient R2 PUT 503 and D1 batch 503", async (t) => {
  const ctx = makeEnv(t, { failPutCount: 1 });
  const file = validJpeg(48 * 1024, 11);
  const sha = createHash("sha256").update(file).digest("hex");
  const init = await (await ctx.call("/admin/media/uploads", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      batchId: randomUUID(), clientRequestId: randomUUID(), originalFilename: "recover.jpg",
      mimeType: "image/jpeg", size: file.byteLength, sha256: sha,
      visibility: "private", categoryId: "cat-review", duplicatePolicy: "skip", displayNameBase: "recover",
    }),
  })).json();

  // Attempt 1: R2 PUT fails -> 503, session stays open
  const r1 = await ctx.call(`/admin/media/uploads/${init.uploadSessionId}/parts/0?complete=1`, {
    method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file,
  });
  assert.equal(r1.status, 503);

  // Attempt 2: R2 PUT succeeds, D1 batch fails -> 503, R2 object retained
  ctx.failNextBatchMatching(/UPDATE media_assets SET sha256 = \?/i);
  const r2 = await ctx.call(`/admin/media/uploads/${init.uploadSessionId}/parts/0?complete=1`, {
    method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file,
  });
  assert.equal(r2.status, 503);
  assert.equal(ctx.MEDIA_PRIVATE.store.has(`originals/${init.assetId}/source.jpg`), true);

  // Attempt 3: conditional PUT sees existing object without overwriting, verifies SHA-256 via HEAD+GET, and commits D1 -> 200 ready
  const etagBefore = ctx.MEDIA_PRIVATE.store.get(`originals/${init.assetId}/source.jpg`)?.etag;
  const r3 = await ctx.call(`/admin/media/uploads/${init.uploadSessionId}/parts/0?complete=1`, {
    method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file,
  });
  assert.equal(r3.status, 200);
  assert.equal((await r3.json()).completed, true);
  assert.equal(ctx.MEDIA_PRIVATE.store.get(`originals/${init.assetId}/source.jpg`)?.etag, etagBefore);
  assert.equal(ctx.MEDIA_PRIVATE.ops.head, 1);
  assert.equal(ctx.MEDIA_PRIVATE.ops.get, 1);
});

test("multi-chunk finishMultipart runs bounded concurrent HEAD/GET/uploadPart and aborts on R2 GET error", async (t) => {
  const ctx = makeEnv(t, { delayMs: 8 });
  const totalBytes = 17 * 1024 * 1024; // 5 chunks -> 3 multipart parts (8 MiB, 8 MiB, 1 MiB)
  const file = validJpeg(totalBytes, 21);
  const sha = createHash("sha256").update(file).digest("hex");
  const init = await (await ctx.call("/admin/media/uploads", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      batchId: randomUUID(), clientRequestId: randomUUID(), originalFilename: "big-17m.jpg",
      mimeType: "image/jpeg", size: totalBytes, sha256: sha,
      visibility: "private", categoryId: "cat-review", duplicatePolicy: "skip", displayNameBase: "big-17m",
    }),
  })).json();
  assert.equal(init.chunks, 5);

  // Upload all 5 chunks concurrently (chunkConcurrency = 2)
  for (let i = 0; i < 5; i += 2) {
    const batch = [i, i + 1].filter((idx) => idx < 5);
    await Promise.all(batch.map(async (idx) => {
      const part = file.subarray(idx * mediaConstants.chunkSize, Math.min(totalBytes, (idx + 1) * mediaConstants.chunkSize));
      const res = await ctx.call(`/admin/media/uploads/${init.uploadSessionId}/parts/${idx}`, {
        method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: part,
      });
      assert.equal(res.status, 200);
    }));
  }

  const completeRes = await ctx.call(`/admin/media/uploads/${init.uploadSessionId}/complete`, { method: "POST" });
  assert.equal(completeRes.status, 200);
  assert.ok(ctx.MEDIA_PRIVATE.peak.head >= 2 && ctx.MEDIA_PRIVATE.peak.head <= mediaConstants.multipartHeadConcurrency);
  assert.ok(ctx.MEDIA_PRIVATE.peak.get >= 2);
  assert.equal(ctx.MEDIA_PRIVATE.peak.uploadPart, mediaConstants.multipartPartConcurrency);
  assert.equal(ctx.MEDIA_PRIVATE.ops.completeMultipart, 1);
  assert.equal(ctx.MEDIA_PRIVATE.ops.abortMultipart, 0);
  // Temp chunks cleaned up; only final original object remains
  assert.deepEqual([...ctx.MEDIA_PRIVATE.store.keys()], [`originals/${init.assetId}/source.jpg`]);
  const storedSha = createHash("sha256").update(ctx.MEDIA_PRIVATE.store.get(`originals/${init.assetId}/source.jpg`).bytes).digest("hex");
  assert.equal(storedSha, sha);

  // Also test R2 GET failure aborts multipart cleanly
  const badCtx = makeEnv(t, { delayMs: 2, failGetKey: "chunks/0002" });
  const init2 = await (await badCtx.call("/admin/media/uploads", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      batchId: randomUUID(), clientRequestId: randomUUID(), originalFilename: "big-fail.jpg",
      mimeType: "image/jpeg", size: 9 * 1024 * 1024, sha256: createHash("sha256").update(validJpeg(9 * 1024 * 1024, 3)).digest("hex"),
      visibility: "private", categoryId: "cat-review", duplicatePolicy: "skip", displayNameBase: "big-fail",
    }),
  })).json();
  const big2 = validJpeg(9 * 1024 * 1024, 3);
  for (let idx = 0; idx < 3; idx += 1) {
    const part = big2.subarray(idx * mediaConstants.chunkSize, Math.min(big2.byteLength, (idx + 1) * mediaConstants.chunkSize));
    const res = await badCtx.call(`/admin/media/uploads/${init2.uploadSessionId}/parts/${idx}`, {
      method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: part,
    });
    assert.equal(res.status, 200);
  }
  const failedComplete = await badCtx.call(`/admin/media/uploads/${init2.uploadSessionId}/complete`, { method: "POST" });
  assert.equal(failedComplete.status, 503);
  assert.equal(badCtx.MEDIA_PRIVATE.ops.abortMultipart, 1);
});

test("D1 concurrency safety: concurrent same-SHA dedup, duplicate clientRequestId replay, and 20-file sequence integrity", async (t) => {
  const ctx = makeEnv(t);
  const sameFile = validJpeg(16 * 1024, 55);
  const sameSha = createHash("sha256").update(sameFile).digest("hex");
  const batchId = randomUUID();

  // 1. 6 concurrent requests with SAME SHA-256 and DIFFERENT clientRequestIds -> exactly 1 creates (201), 5 get 409 duplicate
  const dupResponses = await Promise.all(Array.from({ length: 6 }, (_, i) => ctx.call("/admin/media/uploads", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      batchId, clientRequestId: randomUUID(), originalFilename: `same-${i}.jpg`,
      mimeType: "image/jpeg", size: sameFile.byteLength, sha256: sameSha,
      visibility: "private", categoryId: "cat-review", duplicatePolicy: "skip", displayNameBase: `same-${i}`,
    }),
  })));
  const createdCount = dupResponses.filter((r) => r.status === 201).length;
  const conflictCount = dupResponses.filter((r) => r.status === 409).length;
  assert.equal(createdCount, 1);
  assert.equal(conflictCount, 5);

  // 2. 5 concurrent requests with SAME clientRequestId -> 1 creates (201), 4 replay (200) with identical assetId
  const reqId = randomUUID();
  const f2 = validJpeg(16 * 1024, 56);
  const sha2 = createHash("sha256").update(f2).digest("hex");
  const replayResponses = await Promise.all(Array.from({ length: 5 }, () => ctx.call("/admin/media/uploads", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      batchId, clientRequestId: reqId, originalFilename: "idempotent.jpg",
      mimeType: "image/jpeg", size: f2.byteLength, sha256: sha2,
      visibility: "private", categoryId: "cat-review", duplicatePolicy: "skip", displayNameBase: "idempotent",
    }),
  })));
  const replayPayloads = await Promise.all(replayResponses.map((r) => r.json()));
  const uniqueAssetIds = new Set(replayPayloads.map((p) => p.assetId));
  assert.equal(uniqueAssetIds.size, 1);

  // 3. 20 concurrent distinct uploads + concurrent private thumbnail/preview uploads -> contiguous unique sequences & 0 overwrites
  const batch2 = randomUUID();
  const uploads = await Promise.all(Array.from({ length: 20 }, async (_, i) => {
    const buf = validJpeg(20 * 1024, 100 + i);
    const sha = createHash("sha256").update(buf).digest("hex");
    const initRes = await ctx.call("/admin/media/uploads", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        batchId: batch2, clientRequestId: randomUUID(), originalFilename: `c-${i}.jpg`,
        mimeType: "image/jpeg", size: buf.byteLength, sha256: sha,
        visibility: "private", categoryId: "cat-packing", duplicatePolicy: "skip", displayNameBase: `c-${i}`,
      }),
    });
    assert.equal(initRes.status, 201);
    const init = await initRes.json();
    const putRes = await ctx.call(`/admin/media/uploads/${init.uploadSessionId}/parts/0?complete=1`, {
      method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: buf,
    });
    assert.equal(putRes.status, 200);
    const thumb = validWebp(2048, 10 + i);
    const prev = validWebp(8192, 40 + i);
    const [tRes, pRes] = await Promise.all([
      ctx.call(`/admin/media/private/assets/${init.assetId}/thumbnail`, { method: "PUT", headers: { "Content-Type": "image/webp" }, body: thumb }),
      ctx.call(`/admin/media/private/assets/${init.assetId}/preview`, { method: "PUT", headers: { "Content-Type": "image/webp" }, body: prev }),
    ]);
    assert.equal(tRes.status, 200);
    assert.equal(pRes.status, 200);
    return init.assetId;
  }));
  const seqs = ctx.sql.prepare("SELECT sequence_number FROM media_assets WHERE category_id='cat-packing' ORDER BY sequence_number ASC").all().map((r) => r.sequence_number);
  assert.deepEqual(seqs, Array.from({ length: 20 }, (_, i) => i + 1));
  assert.equal(ctx.MEDIA_PRIVATE.store.size, 60); // 20 originals + 20 thumbs + 20 previews, 0 temp chunks
  assert.equal(uploads.length, 20);
});

test("concurrent public derivative finalization (public + thumbnail) updates disjoint columns and promotes to ready once", async (t) => {
  const ctx = makeEnv(t, { delayMs: 5 });
  const file = validJpeg(32 * 1024, 77);
  const sha = createHash("sha256").update(file).digest("hex");
  const init = await (await ctx.call("/admin/media/uploads", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      batchId: randomUUID(), clientRequestId: randomUUID(), originalFilename: "pub.jpg",
      mimeType: "image/jpeg", size: file.byteLength, sha256: sha,
      visibility: "public", publicConsent: true, categoryId: "cat-production", duplicatePolicy: "skip", displayNameBase: "pub",
    }),
  })).json();
  const origRes = await ctx.call(`/admin/media/uploads/${init.uploadSessionId}/parts/0?complete=1`, {
    method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file,
  });
  assert.equal(origRes.status, 200);
  assert.equal((await origRes.json()).needsDerivatives, true);

  const pubWebp = validWebp(12 * 1024, 81);
  const thumbWebp = validWebp(4 * 1024, 82);
  const [dPub, dThumb] = await Promise.all([
    ctx.call(`/admin/media/assets/${init.assetId}/derivatives`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: "public", size: pubWebp.byteLength, width: 1600, height: 1200 }),
    }).then((r) => r.json()),
    ctx.call(`/admin/media/assets/${init.assetId}/derivatives`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: "thumbnail", size: thumbWebp.byteLength, width: 400, height: 300 }),
    }).then((r) => r.json()),
  ]);
  await Promise.all([
    ctx.call(`/admin/media/uploads/${dPub.uploadSessionId}/parts/0`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: pubWebp }),
    ctx.call(`/admin/media/uploads/${dThumb.uploadSessionId}/parts/0`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: thumbWebp }),
  ]);
  const [fPub, fThumb] = await Promise.all([
    ctx.call(`/admin/media/uploads/${dPub.uploadSessionId}/complete`, { method: "POST" }),
    ctx.call(`/admin/media/uploads/${dThumb.uploadSessionId}/complete`, { method: "POST" }),
  ]);
  assert.equal(fPub.status, 200);
  assert.equal(fThumb.status, 200);
  const row = ctx.sql.prepare("SELECT upload_status, public_key, thumbnail_key, public_bytes, thumbnail_bytes FROM media_assets WHERE id=?").get(init.assetId);
  assert.equal(row.upload_status, "ready");
  assert.equal(row.public_key, `assets/${init.assetId}.webp`);
  assert.equal(row.thumbnail_key, `assets/${init.assetId}-thumb.webp`);
  assert.equal(row.public_bytes, pubWebp.byteLength);
  assert.equal(row.thumbnail_bytes, thumbWebp.byteLength);
  assert.equal(ctx.PRODUCT_IMAGES.ops.createMultipart, 0);
});
