import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(currentDir, "..");

const productSizes = loadProjectTypeScript(path.join(rootDir, "lib/productSizes.ts"));
const jsonLdSource = fs.readFileSync(path.join(rootDir, "components/JsonLd.tsx"), "utf8");
const jsonLdTranspiled = ts.transpileModule(jsonLdSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
}).outputText;
const jsonLdModule = { exports: {} };
vm.runInNewContext(jsonLdTranspiled, { module: jsonLdModule, exports: jsonLdModule.exports, React: { createElement: () => null } });

function loadAdminAuthWithCookies(cookieMap = new Map()) {
  return loadProjectTypeScript(path.join(rootDir, "lib/adminAuth.ts"), {
    "node:crypto": crypto,
    "server-only": {},
    "next/headers": {
      async cookies() {
        return {
          get(name) {
            return cookieMap.has(name) ? { value: cookieMap.get(name) } : undefined;
          },
        };
      },
    },
    "next/navigation": {
      redirect(url) {
        throw new Error(`REDIRECT:${url}`);
      },
    },
    "@/lib/catalogApiBase": {
      getCatalogApiBase: () => "https://worker.test",
      isSafeMediaLibraryPreviewConfig: () => true,
    },
  });
}

test("AUD-002: productSizes normalizes real D1 sizes without fabricating M/L/XL/XXL", () => {
  assert.deepEqual(Array.from(productSizes.getCustomerPurchaseSizes("tops", ["M", "L", "XL", "2XL", "3XL"])), ["M", "L", "XL", "XXL", "3XL"]);
  assert.deepEqual(Array.from(productSizes.getCustomerPurchaseSizes("bottoms", ["28", "30", "32", "34", "36"])), ["28", "30", "32", "34", "36"]);
  assert.deepEqual(Array.from(productSizes.getCustomerPurchaseSizes("tops", ["XS", "S", "M", "L"])), ["XS", "S", "M", "L"]);
  assert.deepEqual(Array.from(productSizes.getCustomerPurchaseSizes("outerwear", [])), []);

  assert.equal(productSizes.resolveAvailableSizeMatch("XXL", ["M", "L", "XL", "2XL"]), "XXL");
  assert.equal(productSizes.resolveAvailableSizeMatch("2XL", ["M", "L", "XL", "XXL"]), "XXL");
  assert.equal(productSizes.resolveAvailableSizeMatch("XXXL", ["M", "L", "XL", "3XL"]), "3XL");
  assert.equal(productSizes.resolveAvailableSizeMatch("32", ["28", "30", "32", "34"]), "32");
  assert.equal(productSizes.resolveAvailableSizeMatch("XXL", ["S", "M", "L", "XL"]), null);
  assert.equal(productSizes.resolveAvailableSizeMatch("<script>", ["M", "L"]), null);
});

test("AUD-009: adminAuth issues expiring HMAC v2 tokens, rejects static v1 hashes and expired/revoked sessions", async () => {
  const prevPass = process.env.ADMIN_PASSWORD;
  const prevToken = process.env.ADMIN_TOKEN;
  const origFetch = globalThis.fetch;
  process.env.ADMIN_PASSWORD = "super-secret-password-v421";
  process.env.ADMIN_TOKEN = "super-secret-worker-token-v421";

  const revokedOnWorker = new Set();
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("/admin/sessions/revoke") && init?.method === "POST") {
      const parsed = JSON.parse(String(init.body));
      revokedOnWorker.add(parsed.jti);
      return new Response(JSON.stringify({ ok: true, revoked: true }), { status: 200 });
    }
    if (u.includes("/admin/sessions/revoked/")) {
      const jti = decodeURIComponent(u.split("/admin/sessions/revoked/")[1]);
      return new Response(JSON.stringify({ revoked: revokedOnWorker.has(jti) }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };

  try {
    const cookieMap = new Map();
    const adminAuth = loadAdminAuthWithCookies(cookieMap);
    const secret = process.env.ADMIN_PASSWORD;
    const now = Date.now();
    const token = adminAuth.createAdminSessionValue(secret, now, 3600);
    assert.ok(token.startsWith("v2."));

    // Valid token verifies
    const parsed = adminAuth.verifyAdminSessionToken(token, secret, now + 1000);
    assert.ok(parsed);

    // Expired token is strictly rejected
    assert.equal(adminAuth.verifyAdminSessionToken(token, secret, now + 3601 * 1000), null);

    // Tampered token is rejected (deterministic flip so trailing '0' signatures still change)
    const replacement = token.endsWith("0") ? "1" : "0";
    const tamperedToken = `${token.slice(0, -1)}${replacement}`;
    assert.notEqual(tamperedToken, token);
    assert.equal(adminAuth.verifyAdminSessionToken(tamperedToken, secret, now + 1000), null);

    // Legacy static hash cookie is rejected
    assert.equal(adminAuth.verifyAdminSessionToken("a".repeat(64), secret, now + 1000), null);

    // Authenticated before logout, immediately rejected after revokeAdminSessionToken
    cookieMap.set(adminAuth.ADMIN_SESSION_COOKIE, token);
    assert.equal(await adminAuth.isAdminAuthenticated(), true);
    await adminAuth.revokeAdminSessionToken(token);
    assert.equal(await adminAuth.isAdminAuthenticated(), false);
    assert.ok(revokedOnWorker.has(parsed.jti));
  } finally {
    globalThis.fetch = origFetch;
    if (prevPass === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prevPass;
    if (prevToken === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = prevToken;
  }
});

test("AUD-009: deterministic token tampering rejects signatures whose original last hex char is '0'", () => {
  const adminAuth = loadAdminAuthWithCookies(new Map());
  const secret = "super-secret-password-v421";
  const fixedNow = 1_760_000_000_000;
  const fixedJti = "00000000000000000000000000000001";
  const tokenEndingInZero = adminAuth.createAdminSessionValue(secret, fixedNow, 3600, fixedJti);

  assert.equal(tokenEndingInZero.endsWith("0"), true);
  assert.ok(adminAuth.verifyAdminSessionToken(tokenEndingInZero, secret, fixedNow + 1000));

  const replacement = tokenEndingInZero.endsWith("0") ? "1" : "0";
  const tamperedToken = `${tokenEndingInZero.slice(0, -1)}${replacement}`;
  assert.notEqual(tamperedToken, tokenEndingInZero);
  assert.equal(tamperedToken.endsWith("1"), true);
  assert.equal(adminAuth.verifyAdminSessionToken(tamperedToken, secret, fixedNow + 1000), null);
});

test("AUD-011: JsonLd escapes closing </script> tags and angle brackets while remaining valid JSON", () => {
  const payload = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: "Winter Jacket </script><script>alert(1)</script> & Coat",
  };
  const serialized = jsonLdModule.exports.serializeJsonLd(payload);
  assert.ok(!serialized.includes("</script>"));
  assert.ok(!serialized.includes("<"));
  assert.ok(!serialized.includes(">"));
  assert.deepEqual(JSON.parse(serialized), payload);
});

test("AUD-008 & AUD-033: MetaPixelEventLink sends X-Order-Access-Token and proxies reject path traversal segments", () => {
  const metaLinkSrc = fs.readFileSync(path.join(rootDir, "components/MetaPixelEventLink.tsx"), "utf8");
  assert.match(metaLinkSrc, /getOrderAccessTokenStorageKey/);
  assert.match(metaLinkSrc, /X-Order-Access-Token/);
  assert.match(metaLinkSrc, /if \(!accessToken\) return/);

  const adminProxy = fs.readFileSync(path.join(rootDir, "app/api/admin/[...path]/route.ts"), "utf8");
  const mediaProxy = fs.readFileSync(path.join(rootDir, "app/api/admin/media/[...path]/route.ts"), "utf8");
  const orderProxy = fs.readFileSync(path.join(rootDir, "app/api/orders/[orderNumber]/route.ts"), "utf8");
  assert.match(adminProxy, /segment === "\.\."/);
  assert.match(mediaProxy, /part === "\.\."/);
  assert.match(orderProxy, /orderNumber === "\.\."/);
});
