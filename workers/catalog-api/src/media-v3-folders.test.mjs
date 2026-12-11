import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { loadProjectTypeScript } from "./test-support/loadWorker.mjs";

const { handleMediaRelations } = loadProjectTypeScript(new URL("./customerCrm.ts", import.meta.url).pathname);
const root = "/admin/media-relations/fit-cases-v3";
const migrations = new URL("../migrations/", import.meta.url);

function fixture(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  for (const name of readdirSync(migrations).filter((name) => name.endsWith(".sql")).sort()) {
    sql.exec(readFileSync(new URL(name, migrations), "utf8"));
  }
  const DB = {
    prepare(query) {
      const statement = sql.prepare(query);
      return { bind(...values) { return {
        first: async () => statement.get(...values),
        all: async () => ({ results: statement.all(...values) }),
        run: async () => ({ meta: statement.run(...values) }),
      }; } };
    },
    async batch(statements) {
      sql.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sql.exec("COMMIT");
        return results;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  };
  function addCase(code, order, size, itemId) {
    const id = randomUUID();
    sql.prepare(`INSERT INTO media_fit_cases(id,product_code,product_title_snapshot,order_number,order_item_id,actual_made_size)
      VALUES (?,?,'Same title',?,?,?)`).run(id, code, order, itemId, size);
    return id;
  }
  function addPhoto(category, visibility = "private") {
    const id = randomUUID();
    sql.prepare(`INSERT INTO media_assets(id,display_name,original_filename,media_type,original_mime_type,original_extension,
      original_key,original_bytes,client_sha256,category_id,visibility,upload_status)
      VALUES (?,'Test','test.jpg','image','image/jpeg','jpg',?,100,?, ?,?,'ready')`).run(id, `originals/${id}/source.jpg`, "a".repeat(64), category, visibility);
    return id;
  }
  function request(suffix, payload) {
    const url = new URL(`https://worker.test${root}${suffix}`);
    return handleMediaRelations(new Request(url, payload && { method: "PATCH", body: JSON.stringify(payload) }), { DB }, url.pathname);
  }
  return { sql, addCase, addPhoto, request };
}

test("product folders paginate by stable code; cases, standalone links and old batch photos remain accessible", async (t) => {
  const { sql, addCase, addPhoto, request } = fixture(t);
  const first = addCase("CNF-A", "CNF-260101-1001", "XL", 1);
  const second = addCase("CNF-A", "CNF-260101-1002", "XXL", 2);
  const third = addCase("CNF-B", "CNF-260101-1002", "XL", 3);
  for (const id of [first,second,third]) {
    sql.prepare("INSERT INTO media_fit_case_assets (case_id,asset_id) VALUES (?,?)").run(id,addPhoto("cat-product"));
  }
  const oldPhoto = addPhoto("cat-product");
  sql.prepare(`INSERT INTO media_upload_sessions(id,batch_id,asset_id,target,expected_bytes,expected_chunks,mime_type)
    VALUES (?,?,?,'original',100,1,'image/jpeg')`).run(randomUUID(),first,oldPhoto);
  const standalone = addPhoto("cat-product");
  sql.prepare(`INSERT INTO media_asset_orders(asset_id,order_number,order_item_id,product_code)
    VALUES (?,'CNF-260101-1003',4,'CNF-C')`).run(standalone);
  addPhoto("cat-product");
  sql.prepare(`INSERT INTO media_fit_measurements(id,case_id,measurement_key,value_cm) VALUES (?,?,'upper:chest-width',53)`).run(randomUUID(),second);
  const measurementOnly = addCase("CNF-D", "", "L", null);
  sql.prepare(`INSERT INTO media_fit_measurements(id,case_id,measurement_key,value_cm) VALUES (?,?,'upper:length',70)`).run(randomUUID(),measurementOnly);

  const folders = "?view=folders&categoryId=cat-product";
  const page1 = await (await request(`${folders}&limit=2`)).json();
  const page2 = await (await request(`${folders}&limit=2&offset=2`)).json();
  assert.deepEqual([...page1.folders,...page2.folders].map((row) => row.product_code),["CNF-A","CNF-B","CNF-C","CNF-D"]);
  assert.equal(page1.unfiled,true);
  assert.equal(page2.unfiled,false);
  assert.equal(page1.more,true);
  assert.equal(page2.more,false);
  assert.deepEqual((await (await request(`${folders}&q=CNF-260101-1003`)).json()).folders.map((row) => row.product_code),["CNF-C"]);
  const records = await (await request("?productCode=CNF-A&categoryId=cat-product")).json();
  assert.deepEqual(new Set(records.cases.map((row) => row.id)),new Set([first,second]));
  assert.equal(records.cases.find((row) => row.id === first).product_photo_count, 2);
  assert.equal(records.cases.find((row) => row.id === second).measurement_photo_count, 0);
  const exact = await (await request("?productCode=CNF-A&orderNumber=CNF-260101-1002&orderItemId=2")).json();
  assert.deepEqual(exact.cases.map((row) => row.id),[second]);
  const sizing = await (await request("?productCode=CNF-A&categoryId=cat-sizing")).json();
  assert.deepEqual(sizing.cases.map((row) => row.id),[second]);
  assert.equal(sizing.cases[0].has_measurements,1);
  const mergedMeasurementOnly = await (await request("?productCode=CNF-D&categoryId=cat-product")).json();
  assert.deepEqual(mergedMeasurementOnly.cases.map((row) => row.id),[measurementOnly]);
  assert.ok((await (await request(`/${first}`)).json()).assets.some((row) => row.id === oldPhoto));
});

test("numeric-only edits preserve published photo links and confirmation; public size and link edits are blocked", async (t) => {
  const { sql, addCase, addPhoto, request } = fixture(t);
  const id = addCase("CNF-A","CNF-260101-1001","XL",1);
  const photo = addPhoto("cat-sizing","public");
  sql.prepare("UPDATE media_fit_cases SET measurements_confirmed=1 WHERE id=?").run(id);
  sql.prepare("INSERT INTO media_fit_case_assets(case_id,asset_id,media_slot) VALUES (?,?,'chest-width')").run(id,photo);
  sql.prepare(`INSERT INTO media_fit_measurements(id,case_id,measurement_key,measurement_label,value_cm,source_value,source_unit)
    VALUES (?,?,'historic','Historic width',40.64,16,'inch')`).run(randomUUID(),id);
  const payload = { operationId:randomUUID(),revision:"",actualMadeSize:"XL",photos:[{id:photo,slot:"chest-width"}],
    measurements:[{key:"upper:chest-width",label:"Chest Width",kind:"flat-width",value:54.5,unit:"cm"}] };
  assert.equal((await request(`/${id}`,payload)).status,200);
  assert.equal((await request(`/${id}`,payload)).status,200);
  const saved = await (await request(`/${id}`)).json();
  assert.equal(saved.case.measurements_confirmed,1);
  assert.equal(saved.assets[0].visibility,"public");
  assert.equal(saved.assets[0].id,photo);
  assert.equal(saved.measurements.find((row) => row.measurement_key === "historic").source_value,16);
  for (const update of [{ actualMadeSize:"XXL" },{ photos:[] },{ photos:[{id:photo,slot:"front"}] },{ archive:true }]) {
    assert.equal((await request(`/${id}`,{ ...payload, ...update, revision:payload.operationId, operationId:randomUUID() })).status,409);
  }
});
