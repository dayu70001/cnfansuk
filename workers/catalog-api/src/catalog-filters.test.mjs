import assert from "node:assert/strict";
import test from "node:test";
import { loadWorker } from "./test-support/loadWorker.mjs";

globalThis.caches ||= { default: { async match() { return undefined; }, async put() {} } };
const loaded = loadWorker();
const worker = loaded.default ?? loaded;

function makeEnv() {
  const products = [
    { id: 1, category: "tops", subcategory: "sweaters", brand: "Test", status: "active", updated_at: "2026-12-02T10:00:00Z" },
    { id: 2, category: "co-ords-sets", subcategory: "shorts-sets", brand: "Test", status: "active", updated_at: "2026-12-02T09:00:00Z" },
    { id: 3, category: "tops", subcategory: "jumpers", brand: "Test", status: "active", updated_at: "2026-12-02T08:00:00Z" },
    { id: 4, category: "tops", subcategory: "knitwear", brand: "Test", status: "inactive", updated_at: "2026-12-02T07:00:00Z" },
  ];
  const DB = {
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async all() {
              if (/SELECT id, updated_at\s+FROM products\s+WHERE status = \?/i.test(sql)) {
                const row = products.filter((product) => product.status === values[0])
                  .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id)[0];
                return { results: row ? [{ id: row.id, updated_at: row.updated_at }] : [], meta: { rows_read: 1, rows_written: 0 } };
              }
              if (/SELECT category, subcategory, brand, COUNT\(\*\) AS count/i.test(sql)) {
                const counts = new Map();
                for (const product of products.filter((item) => item.status === values[0])) {
                  const key = [product.category, product.subcategory, product.brand].join("\0");
                  counts.set(key, (counts.get(key) || 0) + 1);
                }
                const results = Array.from(counts, ([key, count]) => {
                  const [category, subcategory, brand] = key.split("\0");
                  return { category, subcategory, brand, count };
                });
                return { results, meta: { rows_read: products.length, rows_written: 0 } };
              }
              throw new Error(`Unexpected filter query: ${sql}`);
            },
          };
        },
      };
    },
  };
  return { DB };
}

test("public filters expose active legacy category counts without making legacy pairs assignable", async () => {
  const response = await worker.fetch(new Request("https://worker.test/filters"), makeEnv(), { waitUntil() {} });
  assert.equal(response.status, 200);
  const filters = await response.json();
  const countFor = (category, subcategory) => filters.counts.subcategories.find((row) =>
    row.category === category && row.subcategory === subcategory,
  )?.count;

  assert.equal(countFor("tops", "sweaters"), 1);
  assert.equal(countFor("co-ords-sets", "shorts-sets"), 1);
  assert.equal(countFor("tops", "jumpers"), 1);
  assert.equal(countFor("tops", "knitwear"), undefined);
});
