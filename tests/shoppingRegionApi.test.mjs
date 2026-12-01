import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const countrySource = fs.readFileSync(path.join(root, "lib/shoppingCountries.ts"), "utf8");
const countryModule = { exports: {} };
vm.runInNewContext(ts.transpile(countrySource, { module: ts.ModuleKind.CommonJS }), {
  module: countryModule,
  exports: countryModule.exports,
  require: (specifier) => {
    if (specifier === "./checkoutCountries") return {
      checkoutCountries: [],
      normaliseCountrySearch: (value) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/[^a-z0-9]/g, ""),
      searchCountries: () => [],
    };
    throw new Error(`Unexpected country dependency ${specifier}`);
  },
});

function loadRoute(environment) {
  const source = fs.readFileSync(path.join(root, "app/api/shopping-region/route.ts"), "utf8");
  const loaded = { exports: {} };
  vm.runInNewContext(ts.transpile(source, { module: ts.ModuleKind.CommonJS }), {
    module: loaded,
    exports: loaded.exports,
    URL,
    Response,
    process: { env: { NODE_ENV: environment } },
    require: (specifier) => {
      if (specifier === "next/server") return { NextResponse: { json: (body, init) => Response.json(body, init) } };
      if (specifier === "@/lib/shoppingCountries") return countryModule.exports;
      throw new Error(`Unexpected route dependency ${specifier}`);
    },
  });
  return loaded.exports;
}

test("shopping-region reads only Vercel's country header in production and returns no-store", async () => {
  const route = loadRoute("production");
  assert.equal(route.dynamic, "force-dynamic");
  assert.equal(route.revalidate, 0);
  const response = await route.GET(new Request("https://shop.example/api/shopping-region?mockCountry=US", {
    headers: { "x-vercel-ip-country": "FR", "x-country": "US", "x-forwarded-country": "US" },
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { countryCode: "FR" });
  assert.match(response.headers.get("cache-control"), /private, no-store/);
  assert.equal(response.headers.get("cdn-cache-control"), "no-store");
  assert.equal(response.headers.get("vercel-cdn-cache-control"), "no-store");
});

test("invalid and absent production country headers return a harmless null result", async () => {
  const route = loadRoute("production");
  for (const request of [
    new Request("https://shop.example/api/shopping-region"),
    new Request("https://shop.example/api/shopping-region", { headers: { "x-vercel-ip-country": "XK" } }),
  ]) {
    const response = await route.GET(request);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { countryCode: null });
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
});

test("development mock accepts a valid ISO country only outside production", async () => {
  const development = loadRoute("development");
  const valid = await development.GET(new Request("http://localhost/api/shopping-region?mockCountry=US"));
  assert.deepEqual(await valid.json(), { countryCode: "US" });
  const invalid = await development.GET(new Request("http://localhost/api/shopping-region?mockCountry=GBR"));
  assert.deepEqual(await invalid.json(), { countryCode: null });
  const production = loadRoute("production");
  const ignored = await production.GET(new Request("https://shop.example/api/shopping-region?mockCountry=US"));
  assert.deepEqual(await ignored.json(), { countryCode: null });
});
