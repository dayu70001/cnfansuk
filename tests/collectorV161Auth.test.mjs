import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import * as productDuplicates from "../lib/productDuplicates.ts";
import * as productSizes from "../lib/productSizes.ts";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadTsCjs(absPath, overrides = {}) {
  const compiled = ts.transpileModule(readFileSync(absPath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const mod = { exports: {} };
  const dir = path.dirname(absPath);
  const localRequire = (id) => {
    if (Object.hasOwn(overrides, id)) return overrides[id];
    if (id.startsWith(".")) return require(path.resolve(dir, id));
    return require(id);
  };
  new Function("require", "module", "exports", compiled)(localRequire, mod, mod.exports);
  return mod.exports;
}

const catalogTaxonomy = loadTsCjs(path.join(rootDir, "lib", "catalogTaxonomy.ts"));
const { handleCollectorPublishRoutes } = loadTsCjs(
  path.join(rootDir, "workers", "catalog-api", "src", "collectorPublish.ts"),
  {
    "../../../lib/catalogTaxonomy": catalogTaxonomy,
    "../../../lib/productDuplicates": productDuplicates,
    "../../../lib/productSizes": productSizes,
  },
);

test("V1.6.1 Worker index.ts enforces least-privilege scope: COLLECTOR_PUBLISH_TOKEN limited strictly to /admin/collector/*", () => {
  const workerSrc = readFileSync(path.join(rootDir, "workers", "catalog-api", "src", "index.ts"), "utf8");
  assert.match(workerSrc, /COLLECTOR_PUBLISH_TOKEN\?:\s*string/);
  assert.match(workerSrc, /async function verifyCollectorPublishToken\(/);
  assert.match(workerSrc, /if\s*\(pathname\.startsWith\("\/admin\/collector\/"\)\)/);

  // Confirm /admin/collector/ gate executes BEFORE general /admin/ gate and returns immediately (never falls through)
  const collectorIdx = workerSrc.indexOf('if (pathname.startsWith("/admin/collector/"))');
  const generalAdminIdx = workerSrc.indexOf('if (pathname.startsWith("/admin/") && !(await verifyAdmin(request, env)))');
  assert.ok(collectorIdx > 0 && generalAdminIdx > collectorIdx, "Scoped /admin/collector/ handler must precede general /admin/ gate");

  // Confirm general /admin/ gate still requires verifyAdmin (ADMIN_TOKEN) only
  const adminGateSnippet = workerSrc.slice(generalAdminIdx, generalAdminIdx + 180);
  assert.doesNotMatch(adminGateSnippet, /verifyCollectorPublishToken/);
});

test("V1.6.1 /admin/collector/health verifies D1 schema + R2 binding readability and reports authScope", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_code TEXT UNIQUE NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      price_gbp REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'active'
    );
  `);
  db.exec(readFileSync(
    path.join(rootDir, "workers", "catalog-api", "migrations", "0029_v1_4_product_multimedia_and_publish.sql"),
    "utf8",
  ));
  db.prepare("INSERT INTO products (product_code, slug, title, category, price_gbp) VALUES ('CF-1', 'cf-1', 'Item', 'tops', 50)").run();

  const wrapD1 = {
    prepare(sql) {
      const bound = (params) => ({
        bind: (...args) => bound(args),
        async first() {
          const r = db.prepare(sql).get(...params);
          return r === undefined ? null : r;
        },
        async all() {
          return { results: db.prepare(sql).all(...params) };
        },
      });
      return bound([]);
    },
  };

  let headProbed = false;
  const okR2 = {
    async head() {
      headProbed = true;
      return null;
    },
  };

  const jsonResponse = (_req, body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  const res = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/health", { method: "GET" }),
    { DB: wrapD1, PRODUCT_IMAGES: okR2 },
    {},
    "/admin/collector/health",
    { imageBaseUrl: "https://img.cnfans.co.uk", jsonResponse, authScope: "collector_publish", onProductPublished: () => {} },
  );
  assert.equal(res.status, 200);
  assert.equal(headProbed, true);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.schemaReady, true);
  assert.equal(body.r2Ready, true);
  assert.equal(body.authScope, "collector_publish");
  assert.equal(body.activeProducts, 1);

  // R2 failure causes fail-closed 503
  const failRes = await handleCollectorPublishRoutes(
    new Request("https://api.test/admin/collector/health", { method: "GET" }),
    { DB: wrapD1, PRODUCT_IMAGES: { async head() { throw new Error("R2 down"); } } },
    {},
    "/admin/collector/health",
    { imageBaseUrl: "https://img.cnfans.co.uk", jsonResponse, authScope: "collector_publish", onProductPublished: () => {} },
  );
  assert.equal(failRes.status, 503);
  assert.equal((await failRes.json()).r2Ready, false);
  db.close();
});

test("V1.6.1 /api/admin/collector-revalidate accepts COLLECTOR_PUBLISH_TOKEN or ADMIN_TOKEN, supports dryRun & rejects unauthorized", async () => {
  const revalidatedPaths = [];
  const revalidatedTags = [];
  const prevCollector = process.env.COLLECTOR_PUBLISH_TOKEN;
  const prevAdmin = process.env.ADMIN_TOKEN;
  process.env.COLLECTOR_PUBLISH_TOKEN = "cnf_pub_test_collector_secret_123456";
  process.env.ADMIN_TOKEN = "existing_admin_secret_987654";

  try {
    const route = loadTsCjs(path.join(rootDir, "app", "api", "admin", "collector-revalidate", "route.ts"), {
      "next/server": {
        NextResponse: {
          json: (data, init) => new Response(JSON.stringify(data), {
            status: init?.status ?? 200,
            headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
          }),
        },
      },
      "next/cache": {
        revalidatePath: (p) => revalidatedPaths.push(p),
        revalidateTag: (t) => revalidatedTags.push(t),
      },
      "@/lib/adminAuth": {
        getAdminWorkerToken: () => process.env.ADMIN_TOKEN || "",
        safeEqualText: (a, b) => a === b,
      },
      "@/lib/catalogApi": {
        CATALOG_CACHE_TAG: "catalog",
        CATALOG_FILTERS_CACHE_TAG: "catalog-filters",
        productCacheTag: (slug) => `product:${slug}`,
      },
    });

    // 1. Missing token -> 401
    const noAuth = await route.POST(new Request("https://www.cnfans.co.uk/api/admin/collector-revalidate", {
      method: "POST",
      body: JSON.stringify({ dryRun: true }),
    }));
    assert.equal(noAuth.status, 401);

    // 2. Wrong token -> 401
    const badAuth = await route.POST(new Request("https://www.cnfans.co.uk/api/admin/collector-revalidate", {
      method: "POST",
      headers: { Authorization: "Bearer wrong-token" },
      body: JSON.stringify({ dryRun: true }),
    }));
    assert.equal(badAuth.status, 401);

    // 3. Valid COLLECTOR_PUBLISH_TOKEN with dryRun: true -> 200, zero cache purges
    const dryRes = await route.POST(new Request("https://www.cnfans.co.uk/api/admin/collector-revalidate", {
      method: "POST",
      headers: { Authorization: "Bearer cnf_pub_test_collector_secret_123456" },
      body: JSON.stringify({ dryRun: true }),
    }));
    assert.equal(dryRes.status, 200);
    const dryJson = await dryRes.json();
    assert.equal(dryJson.ok, true);
    assert.equal(dryJson.dryRun, true);
    assert.equal(dryJson.authScope, "collector_publish");
    assert.equal(revalidatedPaths.length, 0);

    // 4. Valid COLLECTOR_PUBLISH_TOKEN with single product slug -> 200 & targeted paths only
    const realRes = await route.POST(new Request("https://www.cnfans.co.uk/api/admin/collector-revalidate", {
      method: "POST",
      headers: { Authorization: "Bearer cnf_pub_test_collector_secret_123456" },
      body: JSON.stringify({ slug: "prada-denim-jacket-cf-1234", category: "outerwear", subcategory: "jackets" }),
    }));
    assert.equal(realRes.status, 200);
    const realJson = await realRes.json();
    assert.equal(realJson.ok, true);
    assert.ok(revalidatedPaths.includes("/product/prada-denim-jacket-cf-1234"));
    assert.ok(revalidatedTags.includes("product:prada-denim-jacket-cf-1234"));

    // 5. Existing ADMIN_TOKEN remains backward-compatible
    const adminRes = await route.POST(new Request("https://www.cnfans.co.uk/api/admin/collector-revalidate", {
      method: "POST",
      headers: { Authorization: "Bearer existing_admin_secret_987654" },
      body: JSON.stringify({ dryRun: true }),
    }));
    assert.equal(adminRes.status, 200);
    assert.equal((await adminRes.json()).authScope, "admin");
  } finally {
    if (prevCollector === undefined) delete process.env.COLLECTOR_PUBLISH_TOKEN;
    else process.env.COLLECTOR_PUBLISH_TOKEN = prevCollector;
    if (prevAdmin === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = prevAdmin;
  }
});
