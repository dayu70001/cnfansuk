import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { loadProjectTypeScript, loadWorker } from "./test-support/loadWorker.mjs";

const workerModule = loadWorker();
const worker = workerModule.default ?? workerModule;
const mediaModule = loadProjectTypeScript(new URL("./mediaLibrary.ts", import.meta.url).pathname, { "node:crypto": { createHash } });
const ADMIN = "media-local-test-token";
const ASSET_ID = "5a7a8c8e-6e0c-4c2d-9d6f-c35ad877e3a1";

function request(path, init = {}, authorized = true) {
  return new Request(`https://worker.test${path}`, {
    ...init,
    headers: { ...(init.headers || {}), ...(authorized ? { Authorization: `Bearer ${ADMIN}` } : {}) },
  });
}

function makeEnv() {
  const state = { privateGets: [], publicGets: [], writes: 0, tags: [], references: [] };
  const asset = {
    id: ASSET_ID,
    folder_id: "folder-test-product",
    sequence_scope_id: "folder-test-product",
    display_name: "测试商品实拍",
    original_filename: "synthetic-test.png",
    media_type: "image",
    original_mime_type: "image/png",
    original_extension: "png",
    category_id: "cat-product",
    category_name: "商品实拍",
    original_key: `originals/${ASSET_ID}/source.png`,
    public_key: null,
    thumbnail_key: null,
    original_bytes: 64,
    public_bytes: 0,
    thumbnail_bytes: 0,
    width: 40,
    height: 60,
    duration_ms: null,
    sha256: "a".repeat(64),
    note_zh: "隔离测试",
    alt_text_en: "Synthetic test asset",
    visibility: "private",
    upload_status: "ready",
    is_archived: 0,
    failed_reason: "",
    created_at: "2026-11-28 00:00:00",
    updated_at: "2026-11-28 00:00:00",
    archived_at: null,
  };
  state.asset = asset;
  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              if (/SELECT \* FROM media_assets WHERE id = \?/i.test(sql)) return { ...asset };
              if (/SELECT \* FROM media_folders WHERE id=\? LIMIT 1/i.test(sql)) return { id: values[0], category_key: "product-photos", folder_type: "product", product_code: "" };
              if (/SELECT id FROM media_categories WHERE id = \?/i.test(sql)) return { id: values[0] };
              if (/SELECT name FROM media_categories WHERE id = \?/i.test(sql)) return { name: "商品实拍" };
              if (/SELECT COUNT\(\*\) AS total FROM media_assets/i.test(sql)) return { total: 1 };
              if (/SELECT COUNT\(\*\) AS total,?/i.test(sql)) return { total: 1, images: 1, videos: 0, public_count: 0, private_count: 1, storage_bytes: 64 };
              return null;
            },
            async all() {
              if (/SELECT a\.\*, c\.name AS category_name FROM media_assets/i.test(sql)) return { results: [{ ...asset }] };
              if (/SELECT t\.name FROM media_asset_tags/i.test(sql)) return { results: state.tags.map((name) => ({ name })) };
              if (/SELECT page_name, page_url FROM media_asset_references/i.test(sql)) return { results: state.references.map((reference) => ({ page_name: reference.pageName, page_url: reference.pageUrl })) };
              if (/SELECT at\.asset_id, t\.name/i.test(sql)) return { results: state.tags.map((name) => ({ asset_id: ASSET_ID, name })) };
              if (/SELECT asset_id, page_name, page_url/i.test(sql)) return { results: state.references.map((reference) => ({ asset_id: ASSET_ID, page_name: reference.pageName, page_url: reference.pageUrl })) };
              return { results: [] };
            },
            async run() {
              if (/UPDATE media_assets SET display_name/i.test(sql)) {
                assert.equal(values.length, (sql.match(/\?/g) || []).length, "metadata update bindings must match SQL placeholders");
              }
              state.writes += 1;
              return { meta: { changes: 1 } };
            },
            sql,
            values,
          };
        },
      };
    },
    async batch(statements) {
      state.writes += statements.length;
      for (const statement of statements) {
        const sql = statement.sql || "";
        const values = statement.values || [];
        if (/DELETE FROM media_asset_tags/i.test(sql)) state.tags = [];
        if (/DELETE FROM media_asset_references/i.test(sql)) state.references = [];
        if (/INSERT OR IGNORE INTO media_asset_tags/i.test(sql)) state.tags.push(values[1]);
        if (/INSERT OR IGNORE INTO media_asset_references/i.test(sql)) state.references.push({ pageName: values[2], pageUrl: values[3] });
      }
      return [];
    },
  };
  const privateObject = {
    size: 64,
    httpEtag: "private-etag",
    body: new Blob(["private-original"]).stream(),
    writeHttpMetadata(headers) { headers.set("Content-Type", "image/png"); },
  };
  const MEDIA_PRIVATE = {
    async get(key, options) { state.privateGets.push({ key, options }); return privateObject; },
    async head() { return { size: 64 }; },
    async put() { return { size: 64 }; },
    async delete() {},
    async createMultipartUpload() { throw new Error("not used by this test"); },
  };
  const PRODUCT_IMAGES = {
    async get(key) { state.publicGets.push(key); return null; },
    async put() { state.writes += 1; return { size: 64 }; },
    async delete() { state.writes += 1; },
    async createMultipartUpload() { throw new Error("not used by this test"); },
  };
  return {
    state,
    env: {
      DB, ADMIN_TOKEN: ADMIN, MEDIA_PRIVATE, PRODUCT_IMAGES,
      MEDIA_PUBLIC_BASE_URL: "http://127.0.0.1:8789",
      MEDIA_LOCAL_ORIGIN: "http://127.0.0.1:4100",
    },
  };
}

test("admin media endpoints reject missing or incorrect Worker authorization before touching storage", async () => {
  const { env, state } = makeEnv();
  const missing = await worker.fetch(request("/admin/media/overview", {}, false), env, {});
  const incorrect = await worker.fetch(request("/admin/media/overview", { headers: { Authorization: "Bearer wrong" } }, false), env, {});
  assert.equal(missing.status, 401);
  assert.equal(incorrect.status, 401);
  assert.deepEqual(state.privateGets, []);
  assert.deepEqual(state.publicGets, []);
});

test("production public media URLs always use the approved img.cnfans.co.uk origin", async () => {
  const { env, state } = makeEnv();
  state.asset.visibility = "public";
  state.asset.public_key = `assets/${ASSET_ID}.webp`;
  state.asset.thumbnail_key = `assets/${ASSET_ID}-thumb.webp`;
  state.asset.upload_status = "ready";
  // Even if the local marker is accidentally present, a remote origin cannot
  // replace the fixed production media hostname.
  env.MEDIA_PUBLIC_BASE_URL = "https://unapproved.example";

  const response = await worker.fetch(request(`/admin/media/assets/${ASSET_ID}`), env, {});
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.asset.publicUrl, `https://img.cnfans.co.uk/assets/${ASSET_ID}.webp`);
  assert.equal(payload.asset.thumbnailUrl, `https://img.cnfans.co.uk/assets/${ASSET_ID}-thumb.webp`);
});

test("only the explicit staging Worker hostname may provide staging asset URLs", async () => {
  const { env, state } = makeEnv();
  state.asset.visibility = "public";
  state.asset.public_key = `assets/${ASSET_ID}.webp`;
  state.asset.thumbnail_key = `assets/${ASSET_ID}-thumb.webp`;
  env.MEDIA_STAGING = "true";
  env.MEDIA_PUBLIC_BASE_URL = "https://cnfansuk-media-staging.dayu70001.workers.dev";
  let response = await worker.fetch(request(`/admin/media/assets/${ASSET_ID}`), env, {});
  let payload = await response.json();
  assert.equal(payload.asset.publicUrl, `${env.MEDIA_PUBLIC_BASE_URL}/assets/${ASSET_ID}.webp`);

  env.MEDIA_PUBLIC_BASE_URL = "https://attacker.example";
  response = await worker.fetch(request(`/admin/media/assets/${ASSET_ID}`), env, {});
  payload = await response.json();
  assert.equal(payload.asset.publicUrl, `https://img.cnfans.co.uk/assets/${ASSET_ID}.webp`);
});

test("media public route cannot address products or system snapshot object paths", async () => {
  const { env, state } = makeEnv();
  const productPath = await worker.fetch(new Request("https://worker.test/assets/products/CNF-TEST/01.webp"), env, {});
  const systemPath = await worker.fetch(new Request("https://worker.test/assets/__cnfans/system/sitemap/catalog-snapshot-v1.json"), env, {});
  assert.equal(productPath.status, 404);
  assert.equal(systemPath.status, 404);
  assert.deepEqual(state.publicGets, []);
});

test("WebM is rejected by upload creation and the public asset route", async () => {
  const { env, state } = makeEnv();
  const upload = await worker.fetch(request("/admin/media/uploads", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ originalFilename: "clip.webm", mimeType: "video/webm", size: 1024,
      sha256: "a".repeat(64), visibility: "private", publicConsent: false,
      batchId: "8c3a9f80-28bb-4d5c-83a8-fd147716ac62" }),
  }), env, {});
  assert.equal(upload.status, 415);
  assert.match((await upload.json()).error, /WebM 和 HEIC 暂不支持/);
  const publicResponse = await worker.fetch(new Request(`https://worker.test/assets/${ASSET_ID}.webm`), env, {});
  assert.equal(publicResponse.status, 404);
  assert.equal(state.writes, 0);
  assert.deepEqual(state.publicGets, []);
});

test("private original preview is authenticated, no-store, and never returns its key in catalog JSON", async () => {
  const { env, state } = makeEnv();
  const privateResponse = await worker.fetch(request(`/admin/media/private/assets/${ASSET_ID}/original`), env, {});
  assert.equal(privateResponse.status, 200);
  assert.match(privateResponse.headers.get("Cache-Control"), /no-store/);
  assert.equal(await privateResponse.text(), "private-original");
  assert.equal(state.privateGets[0].key, `originals/${ASSET_ID}/source.png`);

  const listResponse = await worker.fetch(request("/admin/media/assets?limit=24&offset=0"), env, {});
  assert.equal(listResponse.status, 200);
  const serialized = await listResponse.text();
  assert.equal(serialized.includes("original_key"), false);
  assert.equal(serialized.includes("sha256"), false);
  assert.match(serialized, /测试商品实拍/);
});

test("private-original route is not exposed anonymously", async () => {
  const { env, state } = makeEnv();
  const response = await worker.fetch(request(`/admin/media/private/assets/${ASSET_ID}/original`, {}, false), env, {});
  assert.equal(response.status, 401);
  assert.deepEqual(state.privateGets, []);
});

test("confirmed uploads allocate names and sequence scope from the stable product folder", async (t) => {
  const captured = { batches: [], runs: [] };
  const DB = {
    prepare(sql) {
      return { bind(...values) { return {
        sql, values,
        async first() {
          if (/SELECT id FROM media_categories/.test(sql)) return { id: values[0] };
          if (/SELECT a\.\*, s\.id AS session_id/.test(sql)) return null;
          if (/SELECT product_code, title FROM products/.test(sql)) return { product_code: "CNF-SIZE-1", title: "Jacket" };
          if (/SELECT \* FROM media_folders WHERE business_key/.test(sql)) return { id: "folder-product", product_code: "CNF-SIZE-1", category_key: "product-photos", folder_type: "product", name: "Jacket · CNF-SIZE-1" };
          if (/COUNT\(DISTINCT asset_id\)/.test(sql)) return { count: 0 };
          if (/SELECT folder_id,scope_folder_id,sequence_number,asset_id FROM media_folder_sequence_allocations/.test(sql)) return null;
          if (/WITH RECURSIVE ancestors/.test(sql)) return { id: "folder-product" };
          if (/UPDATE media_folder_sequence_counters/.test(sql)) return { sequence_number: 8 };
          return null;
        },
        async all() { return { results: [] }; },
        async run() { captured.runs.push({ sql, values }); return { meta: { changes: 1 } }; },
      }; } };
    },
    async batch(statements) { captured.batches.push(...statements.map((item) => ({ sql: item.sql, values: item.values }))); return []; },
  };
  const createUpload = (originalFilename, mimeType) => worker.fetch(request("/admin/media/uploads", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ batchId: "8c3a9f80-28bb-4d5c-83a8-fd147716ac62", clientRequestId: "a9a73d8e-88c1-4b02-b34f-7f76bd1cb7f5",
      originalFilename, mimeType, size: 64, sha256: "a".repeat(64), visibility: "private", publicConsent: false,
      categoryId: "cat-product", categoryKey: "product-photos", productCode: "CNF-SIZE-1", productTitle: "Jacket",
      displayNameBase: "Jacket", duplicatePolicy: "independent" }),
  }), { DB, ADMIN_TOKEN: ADMIN }, {});
  for (const [filename, mime, extension] of [
    ["photo.png", "image/png", "png"], ["photo.png", "image/jpeg", "jpg"],
    ["photo.jpeg", "image/jpeg", "jpeg"], ["photo.jpg", "image/webp", "webp"],
  ]) {
    await t.test(`${filename} declared as ${mime}`, async () => {
      captured.batches.length = 0;
      captured.runs.length = 0;
      const response = await createUpload(filename, mime);
      assert.equal(response.status, 201);
      const payload = await response.json();
      assert.equal(typeof payload.assetId, "string");
      assert.equal(payload.folder.id, "folder-product");
      const insert = captured.batches.find(({ sql }) => /INSERT INTO media_assets/.test(sql));
      assert.ok(insert);
      assert.equal(insert.values[1], `Jacket - 008.${extension}`);
      assert.equal(insert.values[5], "folder-product");
      assert.equal(insert.values[6], "folder-product", "sequence scope remains the product folder even if the file later moves into a case folder");
      assert.deepEqual(insert.values.slice(7, 11), [filename, "image", mime, extension]);
      assert.equal(insert.values[12], `originals/${payload.assetId}/source.${extension}`);
      assert.equal((insert.sql.match(/\?/g) || []).length, insert.values.length);
      assert.ok(captured.runs.some(({ sql, values }) => /INSERT INTO media_folder_sequence_allocations/.test(sql)
        && values.includes("folder-product")));
    });
  }
  for (const [filename, mime] of [["photo.mp4", "image/jpeg"], ["photo.png", "video/mp4"], ["photo.heic", "image/jpeg"]]) {
    assert.equal((await createUpload(filename, mime)).status, 415);
  }
});

test("saving asset metadata returns a complete detail payload with persisted tags and references", async () => {
  const { env } = makeEnv();
  const response = await worker.fetch(request(`/admin/media/assets/${ASSET_ID}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      displayName: "测试商品实拍更新",
      categoryId: "cat-product",
      tags: ["工厂", "实拍"],
      note: "已确认素材内容",
      altText: "A synthetic product photo",
      visibility: "private",
      references: [{ pageName: "本地验收页", pageUrl: "https://www.cnfans.co.uk/about" }],
    }),
  }), env, {});
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.asset.tags, ["工厂", "实拍"]);
  assert.deepEqual(payload.asset.references, [{ pageName: "本地验收页", pageUrl: "https://www.cnfans.co.uk/about" }]);
  assert.equal(payload.asset.categoryName, "商品实拍");
});

function makeFinalizeEnv(expectedBytes, options = {}) {
  const chunkSize = 4 * 1024 * 1024;
  const expectedChunks = Math.ceil(expectedBytes / chunkSize);
  const session = {
    id: "8c3a9f80-28bb-4d5c-83a8-fd147716ac62",
    batch_id: "8c3a9f80-28bb-4d5c-83a8-fd147716ac62",
    asset_id: ASSET_ID,
    target: "original",
    expected_bytes: expectedBytes,
    expected_chunks: expectedChunks,
    mime_type: "video/mp4",
    width: null,
    height: null,
    status: "open",
    last_error: "",
    created_at: new Date().toISOString().slice(0, 19).replace("T", " "),
  };
  const originalBytes = options.fileBytes ? Buffer.from(options.fileBytes) : Buffer.alloc(expectedBytes);
  assert.equal(originalBytes.byteLength, expectedBytes);
  if (!options.fileBytes) originalBytes.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x00, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x00, 0x00]);
  const actualHash = createHash("sha256").update(originalBytes).digest("hex");
  const asset = {
    id: ASSET_ID,
    display_name: "Multipart boundary fixture",
    original_filename: "fixture.mp4",
    media_type: "video",
    original_mime_type: "video/mp4",
    original_extension: "mp4",
    category_id: "cat-product",
    category_name: "商品实拍",
    original_key: `originals/${ASSET_ID}/source.mp4`,
    public_key: null,
    thumbnail_key: null,
    original_bytes: expectedBytes,
    public_bytes: 0,
    thumbnail_bytes: 0,
    width: null,
    height: null,
    duration_ms: null,
    client_sha256: options.clientSha256 || actualHash,
    sha256: null,
    note_zh: "隔离边界测试",
    alt_text_en: "Synthetic multipart fixture",
    visibility: "private",
    upload_status: "uploading",
    is_archived: 0,
    failed_reason: "",
    created_at: "2026-11-28 00:00:00",
    updated_at: "2026-11-28 00:00:00",
    archived_at: null,
  };
  const state = { partSizes: [], deletedChunks: [], databaseWrites: 0, originalBytes: null, failBatchOnce: Boolean(options.failBatchOnce), asset, session };
  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              if (/SELECT \* FROM media_upload_sessions/i.test(sql)) return session;
              if (/SELECT \* FROM media_assets WHERE id/i.test(sql)) return asset;
              if (/SELECT a\.id,a\.display_name,a\.upload_status,a\.folder_id,a\.sequence_number/i.test(sql)) return options.duplicate || null;
              if (/SELECT status FROM media_upload_sessions/i.test(sql)) return { status: session.status };
              return null;
            },
            async run() {
              state.databaseWrites += 1;
              if (/UPDATE media_assets SET upload_status = 'ready'/i.test(sql)) asset.upload_status = "ready";
              return { meta: { changes: 1 } };
            },
            sql,
            values,
          };
        },
      };
    },
    async batch(statements) {
      state.databaseWrites += statements.length;
      if (state.failBatchOnce && statements.some((statement) => /UPDATE media_assets SET sha256 = \?/i.test(statement.sql || ""))) {
        state.failBatchOnce = false;
        throw new Error("synthetic D1 failure");
      }
      if (options.duplicate && statements.some((statement) => /UPDATE media_assets SET sha256 = \?/i.test(statement.sql || ""))) {
        throw new Error("UNIQUE constraint failed: media_assets.sha256");
      }
      for (const statement of statements) {
        const sql = statement.sql || "";
        const values = statement.values || [];
        if (/UPDATE media_assets SET sha256 = \?/i.test(sql)) {
          asset.sha256 = values[0];
          asset.upload_status = asset.visibility === "private" ? "ready" : "processing";
        }
        if (/UPDATE media_assets SET upload_status = 'failed'/i.test(sql)) {
          asset.upload_status = "failed";
          asset.failed_reason = values[0] || "failed";
        }
        if (/UPDATE media_upload_sessions SET status = 'failed'/i.test(sql)) session.status = "failed";
        if (/UPDATE media_upload_sessions SET status = 'complete'/i.test(sql)) session.status = "complete";
      }
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
  const MEDIA_PRIVATE = {
    async head(key) {
      if (key === asset.original_key) return state.originalBytes ? { size: state.originalBytes.byteLength } : null;
      const index = Number(key.match(/(\d+)$/)?.[1]);
      if (!Number.isInteger(index) || index < 0 || index >= expectedChunks) return null;
      return { size: index === expectedChunks - 1 ? expectedBytes - chunkSize * index : chunkSize };
    },
    async get(key) {
      if (key === asset.original_key) return { size: state.originalBytes.byteLength, body: new Blob([state.originalBytes]).stream() };
      const index = Number(key.match(/(\d+)$/)?.[1]);
      const size = index === expectedChunks - 1 ? expectedBytes - chunkSize * index : chunkSize;
      const slice = originalBytes.subarray(index * chunkSize, index * chunkSize + size);
      return { size, async arrayBuffer() { return slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength); } };
    },
    async delete(keys) { state.deletedChunks.push(...keys); },
    async createMultipartUpload(key) {
      const uploadedParts = [];
      return {
        async uploadPart(partNumber, value) {
          state.partSizes[partNumber - 1] = value.byteLength;
          uploadedParts[partNumber - 1] = Buffer.from(value);
          return { partNumber, etag: `part-${partNumber}` };
        },
        async complete() {
          state.originalBytes = Buffer.concat(uploadedParts);
          assert.equal(state.originalBytes.byteLength, expectedBytes);
          assert.match(key, /^originals\//);
          return { size: expectedBytes };
        },
        async abort() {},
      };
    },
  };
  return { state, env: { DB, ADMIN_TOKEN: ADMIN, MEDIA_PRIVATE, PRODUCT_IMAGES: MEDIA_PRIVATE } };
}

for (const { label, bytes, expectedParts } of [
  { label: "a single final part below 5 MiB", bytes: 4 * 1024 * 1024 + 512 * 1024, expectedParts: [4 * 1024 * 1024 + 512 * 1024] },
  { label: "the exact 5 MiB minimum", bytes: 5 * 1024 * 1024, expectedParts: [5 * 1024 * 1024] },
  { label: "uniform 8 MiB non-final parts and a smaller final part", bytes: 17 * 1024 * 1024, expectedParts: [8 * 1024 * 1024, 8 * 1024 * 1024, 1024 * 1024] },
]) {
  test(`multipart R2 upload is valid at ${label}`, async () => {
    const { env, state } = makeFinalizeEnv(bytes);
    const response = await worker.fetch(request(`/admin/media/uploads/8c3a9f80-28bb-4d5c-83a8-fd147716ac62/complete`, { method: "POST" }), env, {});
    assert.equal(response.status, 200);
    assert.deepEqual(state.partSizes, expectedParts);
    assert.ok(state.partSizes.slice(0, -1).every((partSize) => partSize >= 5 * 1024 * 1024));
    assert.equal(state.deletedChunks.length, Math.ceil(bytes / (4 * 1024 * 1024)));
  });
}

test("server computes and stores the authoritative SHA-256 from the completed private object", async () => {
  const bytes = 128 * 1024;
  const { env, state } = makeFinalizeEnv(bytes);
  const response = await worker.fetch(request("/admin/media/uploads/8c3a9f80-28bb-4d5c-83a8-fd147716ac62/complete", { method: "POST" }), env, {});
  assert.equal(response.status, 200);
  assert.equal(state.originalBytes.byteLength, bytes);
  assert.equal(state.deletedChunks.length, 1);
  assert.equal(state.asset.sha256, createHash("sha256").update(state.originalBytes).digest("hex"));
  assert.equal(state.asset.client_sha256, state.asset.sha256);
  assert.equal(JSON.parse(await response.text()).asset.uploadStatus, "ready");
});

test("forged but well-formed client SHA-256 is rejected and private original is retained", async () => {
  const { env, state } = makeFinalizeEnv(128 * 1024, { clientSha256: "0".repeat(64) });
  const response = await worker.fetch(request("/admin/media/uploads/8c3a9f80-28bb-4d5c-83a8-fd147716ac62/complete", { method: "POST" }), env, {});
  assert.equal(response.status, 422);
  assert.equal(state.originalBytes.byteLength, 128 * 1024);
  assert.deepEqual(state.deletedChunks, []);
  assert.equal(state.session.status, "failed");
  assert.equal(state.asset.upload_status, "failed");
  assert.equal(state.asset.sha256, null);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store, max-age=0");
});

test("content bytes, not the filename or MIME declaration, determine the accepted media type", async () => {
  const fakePng = Buffer.alloc(128 * 1024);
  fakePng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const { env, state } = makeFinalizeEnv(fakePng.byteLength, { fileBytes: fakePng });
  const response = await worker.fetch(request("/admin/media/uploads/8c3a9f80-28bb-4d5c-83a8-fd147716ac62/complete", { method: "POST" }), env, {});
  assert.equal(response.status, 415);
  assert.equal(state.originalBytes.byteLength, fakePng.byteLength);
  assert.deepEqual(state.deletedChunks, []);
});

test("a D1 failure after R2 completion can be retried by streaming the existing object without rebuilding parts", async () => {
  const { env, state } = makeFinalizeEnv(128 * 1024, { failBatchOnce: true });
  const path = "/admin/media/uploads/8c3a9f80-28bb-4d5c-83a8-fd147716ac62/complete";
  const first = await worker.fetch(request(path, { method: "POST" }), env, {});
  assert.equal(first.status, 503);
  assert.equal(state.originalBytes.byteLength, 128 * 1024);
  assert.equal(state.deletedChunks.length, 0);
  const firstPartSizes = [...state.partSizes];
  const retried = await worker.fetch(request(path, { method: "POST" }), env, {});
  assert.equal(retried.status, 200);
  assert.deepEqual(state.partSizes, firstPartSizes);
  assert.equal(state.deletedChunks.length, 1);
});

test("unique-index duplicate conflict fails only the new asset and preserves its private original", async () => {
  const { env, state } = makeFinalizeEnv(128 * 1024, { duplicate: { id: "existing-asset", display_name: "既有素材" } });
  const response = await worker.fetch(request("/admin/media/uploads/8c3a9f80-28bb-4d5c-83a8-fd147716ac62/complete", { method: "POST" }), env, {});
  assert.equal(response.status, 409);
  assert.equal(state.originalBytes.byteLength, 128 * 1024);
  assert.deepEqual(state.deletedChunks, []);
  assert.equal(state.session.status, "failed");
  assert.equal(state.asset.upload_status, "failed");
  assert.equal(state.asset.sha256, null);
});

function makeRevokeEnv(options = {}) {
  const publicKey = `assets/${ASSET_ID}.webp`;
  const thumbKey = `assets/${ASSET_ID}-thumb.webp`;
  const asset = {
    id: ASSET_ID, folder_id: "folder-test-other", sequence_scope_id: "folder-test-other", display_name: "公开测试图片", original_filename: "photo.png", media_type: "image",
    original_mime_type: "image/png", original_extension: "png", category_id: null,
    original_key: `originals/${ASSET_ID}/source.png`, public_key: publicKey, thumbnail_key: thumbKey,
    original_bytes: 100, public_bytes: 50, thumbnail_bytes: 20, width: 20, height: 30, duration_ms: null,
    client_sha256: "a".repeat(64), sha256: "a".repeat(64), note_zh: "", alt_text_en: "",
    visibility: "public", upload_status: "ready", is_archived: 0, failed_reason: "",
    created_at: "2026-11-28 00:00:00", updated_at: "2026-11-28 00:00:00", archived_at: null,
  };
  const state = { asset, objects: new Set([publicKey, thumbKey]), deletes: [] };
  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async first() {
              if (/SELECT \* FROM media_assets WHERE id/i.test(sql)) return { ...asset };
              if (/SELECT \* FROM media_folders WHERE id=\? LIMIT 1/i.test(sql)) return { id: values[0], category_key: "other", folder_type: "manual", product_code: "" };
              if (/SELECT t\.name FROM media_asset_tags/i.test(sql)) return null;
              return null;
            },
            async all() {
              if (/SELECT t\.name FROM media_asset_tags/i.test(sql)) return { results: [] };
              if (/SELECT page_name, page_url FROM media_asset_references/i.test(sql)) return { results: [] };
              return { results: [] };
            },
            async run() {
              if (/SET upload_status = 'processing', failed_reason = '撤销公开待完成'/i.test(sql)) {
                asset.upload_status = "processing";
                asset.failed_reason = "撤销公开待完成";
                return { meta: { changes: 1 } };
              }
              if (/SET display_name = \?/i.test(sql)) {
                if (options.failDatabaseFinalize) throw new Error("synthetic D1 write failure");
                asset.display_name = values[0];
                asset.folder_id = values[2];
                asset.category_id = values[3];
                asset.note_zh = values[4];
                asset.alt_text_en = values[5];
                asset.visibility = values[6];
                asset.public_key = null;
                asset.thumbnail_key = null;
                asset.public_bytes = 0;
                asset.thumbnail_bytes = 0;
                asset.upload_status = "ready";
                asset.failed_reason = "";
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
    async batch() { return []; },
  };
  const PRODUCT_IMAGES = {
    async delete(keys) {
      state.deletes.push([...keys]);
      for (const key of keys) {
        state.objects.delete(key);
        if (options.failPartialDelete && key === publicKey) throw new Error("synthetic partial R2 delete failure");
      }
    },
    async head(key) { return state.objects.has(key) ? { size: key === publicKey ? 50 : 20 } : null; },
    async get() { return null; },
  };
  const MEDIA_PRIVATE = { async head() { return null; }, async get() { return null; } };
  return { state, env: {
    DB, ADMIN_TOKEN: ADMIN, MEDIA_PRIVATE, PRODUCT_IMAGES,
    MEDIA_STAGING: options.production ? "false" : "true",
    MEDIA_PUBLIC_BASE_URL: options.production ? undefined : "https://cnfansuk-media-staging.dayu70001.workers.dev",
    ...(options.production ? {
      CLOUDFLARE_ZONE_ID: "a".repeat(32),
      CLOUDFLARE_CACHE_PURGE_TOKEN: "synthetic-cache-purge-token",
    } : {}),
  } };
}

function revokeRequest() {
  return request(`/admin/media/assets/${ASSET_ID}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ displayName: "公开测试图片", categoryId: null, visibility: "private" }),
  });
}

test("staging revoke deletes and verifies both exact source keys without calling the production CDN purge API", async (t) => {
  const { env, state } = makeRevokeEnv();
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Staging must not call the production purge API"); });
  const response = await worker.fetch(revokeRequest(), env, {});
  assert.equal(response.status, 200);
  assert.deepEqual([...state.objects], []);
  assert.equal(state.asset.visibility, "private");
  assert.equal(state.asset.upload_status, "ready");
  assert.deepEqual(state.deletes, [[`assets/${ASSET_ID}.webp`, `assets/${ASSET_ID}-thumb.webp`]]);
  const payload = await response.json();
  assert.equal(payload.asset.publicUrl, null);
  assert.match(payload.notice, /未执行生产自定义域名的 CDN 清理/);
});

test("production revoke purges only the asset and thumbnail URLs using the server-side token", async (t) => {
  const { env, state } = makeRevokeEnv({ production: true });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    calls.push({ url: String(input), init });
    return Response.json({ success: true, errors: [], messages: [] });
  });
  const response = await worker.fetch(revokeRequest(), env, {});
  assert.equal(response.status, 200);
  assert.equal(state.asset.visibility, "private");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `https://api.cloudflare.com/client/v4/zones/${"a".repeat(32)}/purge_cache`);
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer synthetic-cache-purge-token");
  assert.deepEqual(JSON.parse(calls[0].init.body).files, [
    `https://img.cnfans.co.uk/assets/${ASSET_ID}.webp`,
    `https://img.cnfans.co.uk/assets/${ASSET_ID}-thumb.webp`,
  ]);
  const payload = await response.json();
  assert.match(payload.notice, /Cloudflare 已确认清理这两个素材专属公开 URL/);
});

test("production revoke fails closed when exact-URL CDN purge is unavailable", async (t) => {
  const { env, state } = makeRevokeEnv({ production: true });
  env.CLOUDFLARE_CACHE_PURGE_TOKEN = "";
  t.mock.method(globalThis, "fetch", async () => { throw new Error("must not call without a configured token"); });
  const response = await worker.fetch(revokeRequest(), env, {});
  assert.equal(response.status, 503);
  assert.equal(state.asset.visibility, "public");
  assert.equal(state.asset.upload_status, "processing");
  assert.equal(state.asset.public_key, `assets/${ASSET_ID}.webp`);
  assert.deepEqual([...state.objects], []);
  assert.match((await response.json()).error, /CDN缓存清理未确认/);
});

test("production revoke does not mark private when Cloudflare rejects the cache purge", async (t) => {
  const { env, state } = makeRevokeEnv({ production: true });
  t.mock.method(globalThis, "fetch", async () => Response.json({ success: false, errors: [{ code: 1234 }] }, { status: 403 }));
  const response = await worker.fetch(revokeRequest(), env, {});
  assert.equal(response.status, 503);
  assert.equal(state.asset.visibility, "public");
  assert.equal(state.asset.upload_status, "processing");
  assert.deepEqual([...state.objects], []);
});

test("partial public-object deletion returns 503 and keeps a truthful retryable public-processing state", async () => {
  const { env, state } = makeRevokeEnv({ failPartialDelete: true });
  const response = await worker.fetch(revokeRequest(), env, {});
  assert.equal(response.status, 503);
  assert.equal(state.asset.visibility, "public");
  assert.equal(state.asset.upload_status, "processing");
  assert.equal(state.asset.public_key, `assets/${ASSET_ID}.webp`);
  assert.equal(state.objects.has(`assets/${ASSET_ID}-thumb.webp`), true);
  assert.equal((await response.json()).error.includes("未能完成"), true);
});

test("D1 failure after source deletion does not report revocation complete or expose an application URL", async () => {
  const { env, state } = makeRevokeEnv({ failDatabaseFinalize: true });
  const response = await worker.fetch(revokeRequest(), env, {});
  assert.equal(response.status, 503);
  assert.equal(state.asset.visibility, "public");
  assert.equal(state.asset.upload_status, "processing");
  assert.deepEqual([...state.objects], []);
  const detail = await worker.fetch(request(`/admin/media/assets/${ASSET_ID}`), env, {});
  const payload = await detail.json();
  assert.equal(payload.asset.publicUrl, null);
  assert.equal(payload.asset.uploadStatus, "processing");
});

function makeExpiryEnv(session, asset) {
  const state = { privateDeletes: [], publicDeletes: [], sqlWrites: [] };
  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async all() {
              if (/WHERE s\.status = 'open'/i.test(sql)) return { results: [{ ...session }] };
              return { results: [] };
            },
            async first() { return /SELECT \* FROM media_assets WHERE id/i.test(sql) ? { ...asset } : null; },
            async run() { state.sqlWrites.push({ sql, values }); return { meta: { changes: 1 } }; },
            sql,
            values,
          };
        },
      };
    },
    async batch(statements) { state.sqlWrites.push(...statements.map((statement) => ({ sql: statement.sql, values: statement.values }))); },
  };
  const MEDIA_PRIVATE = {
    async delete(keys) { state.privateDeletes.push(keys); },
  };
  const PRODUCT_IMAGES = {
    async delete(keys) { state.publicDeletes.push(keys); },
    async head() { return null; },
  };
  return { state, env: { DB, MEDIA_PRIVATE, PRODUCT_IMAGES, ADMIN_TOKEN: ADMIN } };
}

function staleSession(target = "original") {
  return {
    id: "8c3a9f80-28bb-4d5c-83a8-fd147716ac62", batch_id: "8c3a9f80-28bb-4d5c-83a8-fd147716ac62",
    asset_id: ASSET_ID, target, expected_bytes: 4, expected_chunks: 1,
    mime_type: target === "original" ? "image/png" : "image/webp", width: 1, height: 1,
    status: "open", last_error: "", created_at: "2026-11-26 00:00:00",
  };
}

test("expired original upload sessions clean private chunks and fail only the incomplete asset", async () => {
  const asset = { id: ASSET_ID, original_extension: "png", upload_status: "uploading", visibility: "private" };
  const { env, state } = makeExpiryEnv(staleSession(), asset);
  const expired = await mediaModule.cleanupExpiredMediaUploads(env, Date.parse("2026-11-28T00:00:00Z"));
  assert.equal(expired, 1);
  assert.equal(JSON.stringify(state.privateDeletes), JSON.stringify([["uploads/8c3a9f80-28bb-4d5c-83a8-fd147716ac62/chunks/0000"]]));
  assert.ok(state.sqlWrites.some((entry) => /upload_status = 'failed'/.test(entry.sql)));
  assert.ok(state.sqlWrites.some((entry) => /status = 'failed', last_error = 'expired'/.test(entry.sql)));
  assert.deepEqual(state.publicDeletes, []);
});

test("expired derivative sessions remove only generated public keys and restore the asset to private", async () => {
  const asset = { id: ASSET_ID, original_extension: "png", media_type: "image", upload_status: "processing", visibility: "public" };
  const { env, state } = makeExpiryEnv(staleSession("thumbnail"), asset);
  const expired = await mediaModule.cleanupExpiredMediaUploads(env, Date.parse("2026-11-28T00:00:00Z"));
  assert.equal(expired, 1);
  assert.equal(JSON.stringify(state.publicDeletes), JSON.stringify([[`assets/${ASSET_ID}.webp`, `assets/${ASSET_ID}-thumb.webp`]]));
  assert.ok(state.sqlWrites.some((entry) => /visibility = 'private', upload_status = 'ready'/.test(entry.sql)));
  assert.ok(state.sqlWrites.some((entry) => /status = 'failed', last_error = 'expired'/.test(entry.sql)));
});

test("recent upload sessions remain open and do not trigger object deletion", async () => {
  const asset = { id: ASSET_ID, original_extension: "png", upload_status: "uploading", visibility: "private" };
  const session = { ...staleSession(), created_at: "2026-11-27 12:00:00" };
  const { env, state } = makeExpiryEnv(session, asset);
  const expired = await mediaModule.cleanupExpiredMediaUploads(env, Date.parse("2026-11-28T00:00:00Z"));
  assert.equal(expired, 0);
  assert.deepEqual(state.privateDeletes, []);
  assert.deepEqual(state.publicDeletes, []);
  assert.deepEqual(state.sqlWrites, []);
});
