import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { loadProjectTypeScript } from "./test-support/loadWorker.mjs";

const nodeRequire = createRequire(import.meta.url);
const crm = loadProjectTypeScript(new URL("./customerCrm.ts", import.meta.url).pathname, {
  "node:crypto": nodeRequire("node:crypto"),
});
const folders = loadProjectTypeScript(new URL("./mediaFolders.ts", import.meta.url).pathname, {
  "node:crypto": nodeRequire("node:crypto"),
});

test("product media folders are resolved from stable product codes, not changing titles", async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      return { bind(...values) { return {
        async first() {
          calls.push({ sql, values });
          if (/SELECT product_code, title FROM products/.test(sql)) return { product_code: "CNF-STABLE-1", title: "Current product title" };
          if (/SELECT \* FROM media_folders WHERE business_key/.test(sql)) return { id: "stable-product-folder", name: "Old title · CNF-STABLE-1", business_key: "product:product-photos:CNF-STABLE-1" };
          return null;
        },
        async run() { calls.push({ sql, values }); return { meta: { changes: 0 } }; },
      }; } };
    },
  };
  const first = await folders.ensureUploadFolder({ DB: db }, { categoryKey: "product-photos", productCode: "CNF-STABLE-1", productTitle: "Old title" });
  const second = await folders.ensureUploadFolder({ DB: db }, { categoryKey: "product-photos", productCode: "CNF-STABLE-1", productTitle: "AI optimized new title" });
  assert.equal(first.id, "stable-product-folder");
  assert.equal(second.id, "stable-product-folder");
  assert.equal(calls.filter((call) => /INSERT OR IGNORE INTO media_folders/.test(call.sql)).length, 0);
});

test("media folder resolution rejects a folder from another category before creating records", async () => {
  let writes = 0;
  const db = {
    prepare(sql) { return { bind() { return {
      async first() { return /SELECT \* FROM media_folders/.test(sql) ? { id: "other-folder", category_key: "other", folder_type: "manual" } : null; },
      async run() { writes += 1; return { meta: { changes: 1 } }; },
    }; } }; },
  };
  await assert.rejects(
    folders.ensureUploadFolder({ DB: db }, { categoryKey: "product-photos", folderId: "other-folder" }),
    /文件夹与素材分类不一致/,
  );
  assert.equal(writes, 0);
});

test("folder picker query returns a recursive path limited to one fixed category", async () => {
  let sqlSeen = "";
  let bound = "";
  const db = {
    prepare(sql) { sqlSeen = sql; return { bind(value) { bound = value; return {
      async all() { return { results: [{ id: "folder-child", parent_id: "folder-root", category_key: "product-photos", folder_type: "manual", name: "Campaign", path: "商品实拍 / Campaign", depth: 1 }] }; },
    }; } }; },
  };
  const response = await folders.handleMediaFolderRequest(new Request("https://worker.test/admin/media/folders?treeCategory=product-photos"), { DB: db }, "/admin/media/folders");
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(bound, "folder-product-photos");
  assert.match(sqlSeen, /WITH RECURSIVE tree/);
  assert.equal(payload.folders[0].path, "商品实拍 / Campaign");
  assert.equal(payload.folders[0].category_key, "product-photos");
  assert.equal((await folders.handleMediaFolderRequest(new Request("https://worker.test/admin/media/folders?treeCategory=unknown"), { DB: db }, "/admin/media/folders")).status, 400);
});

test("a size case creates the product/actual-size/case folder path and preserves asset sequence", async () => {
  const captured = { run: [], batch: [], all: [] };
  const caseRecord = { id: "case-id", actual_made_size: "XL" };
  const caseFolder = { id: "folder-case", parent_id: "folder-size", category_key: "size-measurements", folder_type: "case", name: "实测案例001", product_code: "CNF-SIZE-1" };
  const db = {
    prepare(sql) {
      return { bind(...values) {
        return {
          sql, values,
          async first() {
            if (/SELECT product_code, title FROM products/.test(sql)) return { product_code: "CNF-SIZE-1", title: "Jacket" };
            if (/SELECT id FROM media_folders WHERE business_key/.test(sql)) return values[0].startsWith("product:")
              ? { id: "folder-product" } : { id: "folder-size" };
            if (/UPDATE media_folder_case_counters/.test(sql)) return { case_number: 1 };
            if (/SELECT \* FROM media_folders WHERE business_key=\? LIMIT 1/.test(sql)
              && captured.run.some((entry) => entry.values.includes(values[0]))) return caseFolder;
            if (/SELECT \* FROM media_fit_cases WHERE id=\?/.test(sql)) return caseRecord;
            return null;
          },
          async all() {
            if (/SELECT id,category_id,original_extension,sequence_number FROM media_assets/.test(sql)) {
              return { results: [{ id: "560c1e54-3647-4ea2-91d8-c2f7abc98765", category_id: "cat-sizing", original_extension: "webp", sequence_number: 7 }] };
            }
            if (/SELECT \* FROM media_fit_measurements WHERE case_id=\?/.test(sql)) return { results: [] };
            return { results: [] };
          },
          async run() { captured.run.push({ sql, values }); return { meta: { changes: 1 } }; },
        };
      } };
    },
    async batch(statements) { captured.batch.push(...statements.map((item) => ({ sql: item.sql, values: item.values }))); return []; },
  };
  const response = await crm.handleMediaRelations(new Request("https://worker.test/admin/media-relations/fit-cases", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ productCode: "CNF-SIZE-1", actualMadeSize: "XL", assetIds: ["560c1e54-3647-4ea2-91d8-c2f7abc98765"],
      measurements: [{ key: "chest", label: "平铺胸宽", value: 20, unit: "inch", kind: "flat-width" }] }),
  }), { DB: db }, "/admin/media-relations/fit-cases");
  assert.equal(response.status, 201);
  const payload = await response.json();
  assert.equal(payload.folder.name, "实测案例001");
  assert.equal(payload.caseNumber, 1);
  assert.ok(captured.run.some(({ sql, values }) => /VALUES\(\?, 'folder-size-measurements','size-measurements',\?,'product'/.test(sql)
    && values.includes("product:size-measurements:CNF-SIZE-1")));
  assert.ok(captured.run.some(({ sql, values }) => /VALUES\(\?,\?, 'size-measurements',\?,'scene'/.test(sql)
    && values.includes("size:CNF-SIZE-1:xl")));
  const move = captured.batch.find(({ sql }) => /UPDATE media_assets SET folder_id=\?,display_name_base/.test(sql));
  assert.ok(move, "ready sizing asset should move into its fit case folder");
  assert.equal(move.values[0], "folder-case");
  assert.match(move.values[1], /Jacket - XL - Case001 - 平铺胸宽/);
  assert.match(move.sql, /printf\('%03d',COALESCE\(sequence_number,0\)\)/);
  const measurement = captured.batch.find(({ sql }) => /INSERT INTO media_fit_measurements/.test(sql));
  assert.equal(measurement.values[4], 50.8);
});

test("a product feedback asset is filed under its scene/product/case hierarchy", async () => {
  const captured = { run: [], batch: [] };
  const assetId = "560c1e54-3647-4ea2-91d8-c2f7abc98765";
  const caseFolder = { id: "folder-feedback-case", parent_id: "folder-feedback-product", category_key: "customer-feedback", folder_type: "case", name: "反馈案例003" };
  const db = {
    prepare(sql) {
      return { bind(...values) {
        return {
          sql, values,
          async first() {
            if (/SELECT product_code, title FROM products/.test(sql)) return { product_code: "CNF-FEEDBACK-1", title: "Jacket" };
            if (/SELECT id FROM media_folders WHERE business_key/.test(sql)) return { id: "folder-feedback-product" };
            if (/UPDATE media_folder_case_counters/.test(sql)) return { case_number: 3 };
            if (/SELECT \* FROM media_folders WHERE id=\? LIMIT 1/.test(sql)) return caseFolder;
            if (/SELECT \* FROM media_feedback_cases WHERE id=\?/.test(sql)) return { id: values[0] };
            return null;
          },
          async all() {
            if (/SELECT id,category_id,original_extension,sequence_number FROM media_assets/.test(sql)) {
              return { results: [{ id: assetId, category_id: "cat-review", original_extension: "webp", sequence_number: 12 }] };
            }
            return { results: [] };
          },
          async run() { captured.run.push({ sql, values }); return { meta: { changes: 1 } }; },
        };
      } };
    },
    async batch(statements) { captured.batch.push(...statements.map((item) => ({ sql: item.sql, values: item.values }))); return []; },
  };
  const response = await crm.handleMediaRelations(new Request("https://worker.test/admin/media-relations/feedback-cases", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ feedbackType: "穿着体验", productCodes: ["CNF-FEEDBACK-1"], assetIds: [assetId] }),
  }), { DB: db }, "/admin/media-relations/feedback-cases");
  assert.equal(response.status, 201);
  const payload = await response.json();
  assert.equal(payload.folder.name, "反馈案例003");
  assert.equal(payload.caseNumber, 3);
  assert.ok(captured.run.some(({ values }) => /feedback-product:wear:CNF-FEEDBACK-1/.test(values.join(" "))
    && /folder-customer-feedback-wear/.test(values.join(" "))));
  const createCase = captured.run.find(({ sql }) => /INSERT INTO media_folders\(id,parent_id,category_key,business_key,folder_type,name,product_code,product_title_snapshot\)/.test(sql));
  assert.equal(createCase.values[1], "folder-feedback-product");
  assert.match(createCase.values[2], /^feedback-case:/);
  const move = captured.batch.find(({ sql }) => /UPDATE media_assets SET folder_id=\?,display_name_base/.test(sql));
  assert.ok(move, "ready feedback asset should move into the feedback case folder");
  assert.equal(move.values[0], "folder-feedback-case");
  assert.match(move.values[1], /Jacket - Case003/);
  assert.match(move.sql, /printf\('%03d',COALESCE\(sequence_number,0\)\)/);
});

test("fit case creation rejects malformed measurement units and requires an exact order item", async () => {
  let writes = 0;
  const env = { DB: { prepare() { return { bind() { return {
    async first() { return { product_code: "FIXTURE", title: "Fixture" }; },
    async run() { writes += 1; },
  }; } }; }, async batch() { writes += 1; } } };
  const path = "/admin/media-relations/fit-cases";
  const call = (data) => crm.handleMediaRelations(new Request("https://worker.test" + path, {
    method: "POST", body: JSON.stringify({ productCode: "FIXTURE", actualMadeSize: "3XL", ...data }),
  }), env, path);
  assert.equal((await call({ orderNumber: "FIXTURE-ORDER" })).status, 400);
  for (const measurements of [
    [{ label: "Chest", value: 18, unit: "mm" }],
    [{ label: "Chest", value: -1, unit: "inch" }],
    [{ label: "Chest", value: 42, unit: "cm", kind: "inferred" }],
    [{ label: "Chest", value: 42, unit: "cm" }, { label: "Chest", value: 17, unit: "inch" }],
  ]) assert.equal((await call({ measurements })).status, 400);
  assert.equal(writes, 0);
});
