import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { loadWorker } from "./test-support/loadWorker.mjs";

globalThis.caches ||= { default: { async match(){return undefined}, async put(){} } };
const loaded=loadWorker();const worker=loaded.default??loaded;
const taxonomy=JSON.parse(fs.readFileSync(new URL("../../../lib/cnfansProductTaxonomy.v2.json",import.meta.url),"utf8"));
const baseProduct={id:41,product_code:"CNF-CATEGORY-041",slug:"category-test-jacket",title:"Test zip jacket",subtitle:"Unchanged subtitle",description:"Unchanged description",category:"tops",subcategory:"sweaters",brand:"Test",price_gbp:49,price_eur:58,price_usd:67,status:"active",sort_order:4,source_url:"https://source.invalid/p",created_at:"2026-11-01 00:00:00",updated_at:"2026-12-01 12:00:00"};

function makeEnv({product={...baseProduct}}={}){
  const db=new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE products(id INTEGER PRIMARY KEY,product_code TEXT,slug TEXT,title TEXT,subtitle TEXT,description TEXT,category TEXT,subcategory TEXT,brand TEXT,price_gbp REAL,price_eur REAL,price_usd REAL,status TEXT,sort_order INTEGER,source_url TEXT,created_at TEXT,updated_at TEXT);
    INSERT INTO products VALUES(${product.id},'${product.product_code}','${product.slug}','${product.title}','${product.subtitle}','${product.description}','${product.category}','${product.subcategory}','${product.brand}',${product.price_gbp},${product.price_eur},${product.price_usd},'${product.status}',${product.sort_order},'${product.source_url}','${product.created_at}','${product.updated_at}');`);
  db.exec(fs.readFileSync(new URL("../tests/fixtures/product_category_change_events.sql",import.meta.url),"utf8"));
  const DB={
    prepare(sql){return {bind(...values){return {all(){const statement=db.prepare(sql);return {results:statement.all(...values),meta:{rows_read:1,rows_written:0}}},run(){const result=db.prepare(sql).run(...values);return {meta:{changes:Number(result.changes),rows_written:Number(result.changes)}}},_sql:sql,_values:values}}}},
    async batch(statements){db.exec("BEGIN IMMEDIATE");try{const results=statements.map(statement=>{const result=db.prepare(statement._sql).run(...statement._values);return {meta:{changes:Number(result.changes),rows_written:Number(result.changes)}}});db.exec("COMMIT");return results}catch(error){db.exec("ROLLBACK");throw error}}
  };
  return {db,env:{DB,ADMIN_TOKEN:"test-category-token"},product};
}
function adminRequest(path,init={},token="test-category-token"){
  return new Request(`https://worker.test${path}`,{...init,headers:{...(init.headers||{}),...(token?{Authorization:`Bearer ${token}`}:{})}});
}
function categoryBody(product=baseProduct,extra={}){
  return {productCode:product.product_code,expectedTitle:product.title,expectedSlug:product.slug,expectedUpdatedAt:product.updated_at,expectedCategory:product.category,expectedSubcategory:product.subcategory,category:"outerwear",subcategory:"jackets",taxonomyVersion:taxonomy.version,...extra};
}
const context={};

test("category API requires admin auth, current version, valid pair and exact product snapshot",async()=>{
  const {db,env,product}=makeEnv();
  const noAuth=await worker.fetch(adminRequest("/admin/products/by-id/41/category",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(categoryBody(product))},""),env,context);
  assert.equal(noAuth.status,401);
  const extra=await worker.fetch(adminRequest("/admin/products/by-id/41/category",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(categoryBody(product,{title:"Injected title"}))}),env,context);
  assert.equal(extra.status,400);
  const wrongVersion=await worker.fetch(adminRequest("/admin/products/by-id/41/category",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(categoryBody(product,{taxonomyVersion:"old"}))}),env,context);
  assert.equal(wrongVersion.status,409);
  const invalidPair=await worker.fetch(adminRequest("/admin/products/by-id/41/category",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(categoryBody(product,{subcategory:"tops.jumpers"}))}),env,context);
  assert.equal(invalidPair.status,400);
  const stale=await worker.fetch(adminRequest("/admin/products/by-id/41/category",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(categoryBody(product,{expectedCategory:"outerwear"}))}),env,context);
  assert.equal(stale.status,409);
  assert.equal(db.prepare("SELECT category FROM products WHERE id=41").get().category,"tops");
  db.close();
});

test("category update changes only classification fields, records an event, and rolls back conditionally",async()=>{
  const {db,env,product}=makeEnv();
  const response=await worker.fetch(adminRequest("/admin/products/by-id/41/category",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(categoryBody(product))}),env,context);
  assert.equal(response.status,200);
  const applied=await response.json();assert.equal(applied.changed,true);assert.ok(applied.eventId);
  const after=db.prepare("SELECT * FROM products WHERE id=41").get();
  assert.equal(after.category,"outerwear");assert.equal(after.subcategory,"jackets");
  for(const field of ["product_code","slug","title","subtitle","description","brand","price_gbp","price_eur","price_usd","status","source_url","created_at"])assert.equal(after[field],product[field],`${field} remains unchanged`);
  assert.equal(db.prepare("SELECT status FROM product_category_change_events WHERE event_id=?").get(applied.eventId).status,"applied");
  const same=await worker.fetch(adminRequest("/admin/products/by-id/41/category",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({...categoryBody({...product,...after}),category:"outerwear",subcategory:"jackets"})}),env,context);
  assert.equal((await same.json()).unchanged,true);
  const rollback=await worker.fetch(adminRequest("/admin/products/by-id/41/category/rollback",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({eventId:applied.eventId})}),env,context);
  assert.equal(rollback.status,200);assert.equal((await rollback.json()).rolledBack,true);
  const restored=db.prepare("SELECT category,subcategory,title,price_gbp FROM products WHERE id=41").get();
  assert.deepEqual({...restored},{category:"tops",subcategory:"sweaters",title:product.title,price_gbp:49});
  assert.equal(db.prepare("SELECT status FROM product_category_change_events WHERE event_id=?").get(applied.eventId).status,"rolled_back");
  db.close();
});

test("category API accepts every frozen Taxonomy 2.0.0 pair and records versioned events",async()=>{
  for(const parent of taxonomy.categories){
    for(const child of parent.subcategories){
      const {db,env,product}=makeEnv();
      const body=categoryBody(product,{category:parent.id,subcategory:child.slug});
      const response=await worker.fetch(adminRequest("/admin/products/by-id/41/category",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}),env,context);
      assert.equal(response.status,200,`${parent.id}/${child.slug}`);
      const result=await response.json();
      assert.equal(result.changed,true,`${parent.id}/${child.slug}`);
      const saved=db.prepare("SELECT category,subcategory FROM products WHERE id=41").get();
      assert.deepEqual({...saved},{category:parent.id,subcategory:child.slug});
      const event=db.prepare("SELECT taxonomy_version,status,new_category,new_subcategory FROM product_category_change_events WHERE event_id=?").get(result.eventId);
      assert.deepEqual({...event},{taxonomy_version:taxonomy.version,status:"applied",new_category:parent.id,new_subcategory:child.slug});
      db.close();
    }
  }
});

test("rollback refuses to overwrite a later product change",async()=>{
  const {db,env,product}=makeEnv();
  const response=await worker.fetch(adminRequest("/admin/products/by-id/41/category",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(categoryBody(product))}),env,context);
  const {eventId}=await response.json();
  db.prepare("UPDATE products SET title='Changed by another operator',updated_at='2026-12-02 00:00:00' WHERE id=41").run();
  const rollback=await worker.fetch(adminRequest("/admin/products/by-id/41/category/rollback",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({eventId})}),env,context);
  assert.equal(rollback.status,409);
  assert.equal(db.prepare("SELECT title,category FROM products WHERE id=41").get().title,"Changed by another operator");
  assert.equal(db.prepare("SELECT category FROM products WHERE id=41").get().category,"outerwear");
  db.close();
});
