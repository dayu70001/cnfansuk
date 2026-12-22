import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(currentDir, "..");

function loadAdminAuthInstance(cookieMap = new Map()) {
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

test("AUD-009: admin session revocation fails closed on Worker 5xx/timeout/invalid JSON and enforces cross-instance logout", async () => {
  const prevPass = process.env.ADMIN_PASSWORD;
  const prevToken = process.env.ADMIN_TOKEN;
  const origFetch = globalThis.fetch;
  process.env.ADMIN_PASSWORD = "v424-admin-password-secret";
  process.env.ADMIN_TOKEN = "v424-worker-token-secret";

  const remoteRevoked = new Set();
  let mode = "normal";
  let fetchCalls = 0;

  globalThis.fetch = async (url, init) => {
    fetchCalls += 1;
    const u = String(url);
    if (mode === "timeout") {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    }
    if (mode === "503") {
      return new Response(JSON.stringify({ error: "session_revocation_unavailable" }), { status: 503 });
    }
    if (mode === "bad_json") {
      return new Response("not-json", { status: 200 });
    }
    if (u.includes("/admin/sessions/revoke") && init?.method === "POST") {
      if (mode === "revoke_fail") {
        return new Response(JSON.stringify({ ok: false }), { status: 503 });
      }
      const parsed = JSON.parse(String(init.body));
      remoteRevoked.add(parsed.jti);
      return new Response(JSON.stringify({ ok: true, revoked: true }), { status: 200 });
    }
    if (u.includes("/admin/sessions/revoked/")) {
      const jti = decodeURIComponent(u.split("/admin/sessions/revoked/")[1]);
      return new Response(JSON.stringify({ revoked: remoteRevoked.has(jti) }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };

  try {
    // Two independent serverless instances (separate in-memory localRevokedJtis maps)
    const cookiesA = new Map();
    const cookiesB = new Map();
    const instanceA = loadAdminAuthInstance(cookiesA);
    const instanceB = loadAdminAuthInstance(cookiesB);

    const token = instanceA.createAdminSessionValue(process.env.ADMIN_PASSWORD, Date.now(), 3600);
    cookiesA.set(instanceA.ADMIN_SESSION_COOKIE, token);
    cookiesB.set(instanceB.ADMIN_SESSION_COOKIE, token);

    // 1. Normal active session passes on both instances
    assert.deepEqual({ ...(await instanceA.getAdminSessionStatus()) }, { authenticated: true, reason: "ok" });
    assert.deepEqual({ ...(await instanceB.getAdminSessionStatus()) }, { authenticated: true, reason: "ok" });

    // 2. Worker 503 fails CLOSED (never treated as active)
    mode = "503";
    assert.deepEqual({ ...(await instanceB.getAdminSessionStatus()) }, { authenticated: false, reason: "service_unavailable" });
    assert.equal(await instanceB.isAdminAuthenticated(), false);

    // 3. Worker network timeout fails CLOSED with single request (no infinite retry)
    mode = "timeout";
    fetchCalls = 0;
    assert.deepEqual({ ...(await instanceB.getAdminSessionStatus()) }, { authenticated: false, reason: "service_unavailable" });
    assert.equal(fetchCalls, 1);

    // 4. Malformed JSON fails CLOSED
    mode = "bad_json";
    assert.deepEqual({ ...(await instanceB.getAdminSessionStatus()) }, { authenticated: false, reason: "service_unavailable" });

    // 5. Logout when remote revocation fails still revokes locally and reports remoteRevoked=false
    mode = "revoke_fail";
    const token2 = instanceA.createAdminSessionValue(process.env.ADMIN_PASSWORD, Date.now(), 3600);
    cookiesA.set(instanceA.ADMIN_SESSION_COOKIE, token2);
    const failedRevoke = await instanceA.revokeAdminSessionToken(token2);
    assert.deepEqual({ ...failedRevoke }, { localRevoked: true, remoteRevoked: false });
    assert.deepEqual({ ...(await instanceA.getAdminSessionStatus()) }, { authenticated: false, reason: "revoked" });

    // 6. Normal logout on instance A revokes across instance B
    mode = "normal";
    cookiesA.set(instanceA.ADMIN_SESSION_COOKIE, token);
    const okRevoke = await instanceA.revokeAdminSessionToken(token);
    assert.deepEqual({ ...okRevoke }, { localRevoked: true, remoteRevoked: true });
    assert.deepEqual({ ...(await instanceB.getAdminSessionStatus()) }, { authenticated: false, reason: "revoked" });
    assert.equal(await instanceB.isAdminAuthenticated(), false);
  } finally {
    globalThis.fetch = origFetch;
    if (prevPass === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prevPass;
    if (prevToken === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = prevToken;
  }

  // Worker D1 error branch must return 503 (never { revoked: false } 200)
  const workerSrc = fs.readFileSync(path.join(rootDir, "workers/catalog-api/src/index.ts"), "utf8");
  assert.match(workerSrc, /async function handleAdminSessionRevokedCheck[\s\S]*?session_revocation_unavailable[\s\S]*?503/);
});

test("AUD-035: /api/address/uk-postcode enforces browser origin/content-type, distributed rate limits, and preserves manual fallback", async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevKey = process.env.IDEAL_POSTCODES_API_KEY;
  const prevToken = process.env.ADMIN_TOKEN;
  const origFetch = globalThis.fetch;

  process.env.NODE_ENV = "production";
  process.env.IDEAL_POSTCODES_API_KEY = "ak_secret_test_key_never_leak";
  process.env.ADMIN_TOKEN = "worker-admin-token";

  let idealCalls = 0;
  let rateLimitMode = "allow";
  let idealMode = "ok";

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/admin/auth/rate-limit")) {
      if (rateLimitMode === "limit") {
        return new Response(JSON.stringify({ allowed: false, retryAfterSeconds: 42 }), { status: 429 });
      }
      return new Response(JSON.stringify({ allowed: true, retryAfterSeconds: 0 }), { status: 200 });
    }
    if (u.includes("api.ideal-postcodes.co.uk")) {
      idealCalls += 1;
      if (idealMode === "4040") {
        return new Response(JSON.stringify({ code: 4040, message: "Postcode not found" }), { status: 404 });
      }
      if (idealMode === "timeout") {
        throw new DOMException("Timed out", "TimeoutError");
      }
      return new Response(JSON.stringify({
        code: 2000,
        page: 0,
        limit: 100,
        total: 1,
        result: [{
          id: "paf_1",
          line_1: "10 Downing Street",
          line_2: "",
          line_3: "",
          post_town: "London",
          postcode: "SW1A 2AA",
          country_iso_2: "GB",
          county: "Greater London",
        }],
      }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };

  try {
    const ukPostcodeHelpers = await import("../lib/ukPostcodeLookup.mjs");
    const routeModule = loadProjectTypeScript(path.join(rootDir, "app/api/address/uk-postcode/route.ts"), {
      "node:net": await import("node:net"),
      "next/server": {
        NextResponse: {
          json(body, init) {
            return new Response(JSON.stringify(body), {
              status: init?.status ?? 200,
              headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
            });
          },
        },
      },
      "@/lib/adminAuth": { getAdminWorkerToken: () => process.env.ADMIN_TOKEN || "" },
      "@/lib/catalogApiBase": { getCatalogApiBase: () => "https://worker.test" },
      "@/lib/ukPostcodeLookup.mjs": ukPostcodeHelpers,
    });

    const makeReq = (headers, body = { postcode: "SW1A 2AA", page: 0 }) => new Request("https://www.cnfans.co.uk/api/address/uk-postcode", {
      method: "POST",
      headers: { host: "www.cnfans.co.uk", ...headers },
      body: JSON.stringify(body),
    });

    // 1. Bare bot request without Origin/Referer/Sec-Fetch-Site is blocked in production
    const bareBot = await routeModule.POST(makeReq({ "content-type": "application/json", "x-forwarded-for": "198.51.100.1" }));
    assert.equal(bareBot.status, 403);
    assert.equal(idealCalls, 0);

    // 2. Cross-origin or non-JSON requests are blocked
    const crossOrigin = await routeModule.POST(makeReq({
      "content-type": "application/json",
      origin: "https://evil.example",
      "sec-fetch-site": "cross-site",
      "x-forwarded-for": "198.51.100.2",
    }));
    assert.equal(crossOrigin.status, 403);

    const textPlain = await routeModule.POST(makeReq({
      "content-type": "text/plain",
      origin: "https://www.cnfans.co.uk",
      "x-forwarded-for": "198.51.100.3",
    }));
    assert.equal(textPlain.status, 403);

    // 3. Valid Desktop/Android Chrome & iOS Safari requests succeed without leaking API key
    const validChrome = await routeModule.POST(makeReq({
      "content-type": "application/json",
      origin: "https://www.cnfans.co.uk",
      "sec-fetch-site": "same-origin",
      "x-forwarded-for": "198.51.100.10",
    }));
    assert.equal(validChrome.status, 200);
    const chromeText = await validChrome.text();
    assert.ok(!chromeText.includes("ak_secret_test_key_never_leak"));
    assert.equal(JSON.parse(chromeText).result[0].postcode, "SW1A 2AA");

    // Privacy proxy stripping Origin/Sec-Fetch-Site but sending same-origin Referer still works
    const refererOnly = await routeModule.POST(makeReq({
      "content-type": "application/json",
      referer: "https://www.cnfans.co.uk/checkout",
      "x-forwarded-for": "198.51.100.11",
    }));
    assert.equal(refererOnly.status, 200);

    // 4. Invalid postcode returns 400; missing postcode returns 404; upstream timeout returns 502 with manual entry guidance
    const invalidPostcode = await routeModule.POST(makeReq({
      "content-type": "application/json",
      origin: "https://www.cnfans.co.uk",
      "x-forwarded-for": "198.51.100.12",
    }, { postcode: "SW1A<script>" }));
    assert.equal(invalidPostcode.status, 400);

    idealMode = "4040";
    const notFoundResp = await routeModule.POST(makeReq({
      "content-type": "application/json",
      origin: "https://www.cnfans.co.uk",
      "x-forwarded-for": "198.51.100.13",
    }, { postcode: "ZZ99 9ZZ" }));
    assert.equal(notFoundResp.status, 404);
    assert.match(await notFoundResp.text(), /enter your address manually/i);

    idealMode = "timeout";
    const timeoutResp = await routeModule.POST(makeReq({
      "content-type": "application/json",
      origin: "https://www.cnfans.co.uk",
      "x-forwarded-for": "198.51.100.14",
    }));
    assert.equal(timeoutResp.status, 502);
    assert.match(await timeoutResp.text(), /enter your address manually/i);

    // 5. Distributed Worker rate limit returns 429 and prevents upstream paid API call
    idealMode = "ok";
    rateLimitMode = "limit";
    const beforeCalls = idealCalls;
    const limitedResp = await routeModule.POST(makeReq({
      "content-type": "application/json",
      origin: "https://www.cnfans.co.uk",
      "x-forwarded-for": "198.51.100.15",
    }));
    assert.equal(limitedResp.status, 429);
    assert.equal(limitedResp.headers.get("retry-after"), "42");
    assert.equal(idealCalls, beforeCalls);
  } finally {
    globalThis.fetch = origFetch;
    process.env.NODE_ENV = prevEnv;
    if (prevKey === undefined) delete process.env.IDEAL_POSTCODES_API_KEY;
    else process.env.IDEAL_POSTCODES_API_KEY = prevKey;
    if (prevToken === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = prevToken;
  }
});

test("AUD-037: Homepage ISR /index hydration fix, CartProvider microtask/retry fix, WhatsApp cooldown guard, and Meta Pixel dev/admin guard", () => {
  const announce = fs.readFileSync(path.join(rootDir, "components/AnnouncementBar.tsx"), "utf8");
  assert.match(announce, /pathname === "\/" \|\| pathname === "\/index"/);

  const newsletter = fs.readFileSync(path.join(rootDir, "components/FooterNewsletter.tsx"), "utf8");
  assert.doesNotMatch(newsletter, /id="footer-newsletter-consent-copy">\s*<p>/);

  const cart = fs.readFileSync(path.join(rootDir, "components/CartProvider.tsx"), "utf8");
  assert.match(cart, /Promise\.resolve\(\)\.then\(\(\) => \{/);
  assert.match(cart, /\.catch\(\(\) => \{\s*sizeLookupRequests\.current\.delete\(key\);/);

  const popup = fs.readFileSync(path.join(rootDir, "components/WhatsAppChannelPopup.tsx"), "utf8");
  assert.match(popup, /if \(isChannelPopupCoolingDown\(readOutcome\(\)\)\)/);
  assert.match(popup, /if \(sessionShownRef\.current\) \{\s*if \(timer !== null\) \{\s*window\.clearInterval\(timer\);/);

  const pixel = fs.readFileSync(path.join(rootDir, "components/FacebookPixel.tsx"), "utf8");
  assert.match(pixel, /process\.env\.NODE_ENV !== "production"/);
  assert.match(pixel, /pathname\.startsWith\("\/admin\/"\)/);
  assert.match(pixel, /if \(excluded\) return null;/);
});

test("AUD-039: Paginated CollectionPage JSON-LD, /customer-care links, Stripe processing noindex, and mixed-case PDP 308 redirect", () => {
  const catPage = fs.readFileSync(path.join(rootDir, "app/category/[slug]/page.tsx"), "utf8");
  assert.match(catPage, /const collectionPageUrl = !hasActiveFilters && page > 1 \? `\$\{categoryCanonical\}\?page=\$\{page\}` : categoryCanonical;/);

  const subcatPage = fs.readFileSync(path.join(rootDir, "app/category/[slug]/[subcategory]/page.tsx"), "utf8");
  assert.match(subcatPage, /const collectionPageUrl = !hasActiveFilters && page > 1 \? `\$\{categoryCanonical\}\?page=\$\{page\}` : categoryCanonical;/);

  const footer = fs.readFileSync(path.join(rootDir, "components/Footer.tsx"), "utf8");
  assert.match(footer, /href: "\/customer-care", label: "Customer Care"/);

  const sitemap = fs.readFileSync(path.join(rootDir, "lib/sitemap.ts"), "utf8");
  assert.match(sitemap, /"\/customer-care"/);

  const stripeProc = fs.readFileSync(path.join(rootDir, "app/payments/stripe/processing/page.tsx"), "utf8");
  assert.match(stripeProc, /robots:\s*\{\s*index:\s*false,\s*follow:\s*false\s*\}/);

  const productPage = fs.readFileSync(path.join(rootDir, "app/product/[slug]/page.tsx"), "utf8");
  assert.match(productPage, /permanentRedirect\(`\/product\/\$\{encodeURIComponent\(product\.slug\)\}`\)/);
  assert.match(productPage, /if \(!product\) \{\s*notFound\(\);\s*\}\s*if \(product\.slug && slug !== product\.slug\)/);
});
