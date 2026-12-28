import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const compact = (value) => value.replace(/\s+/g, " ");

const businessPolicy = loadProjectTypeScript(path.join(root, "lib/businessPolicy.ts"));
const robotsModule = loadProjectTypeScript(path.join(root, "app/robots.ts"));
const sitemapSource = read("lib/sitemap.ts");
const staticPathsMatch = sitemapSource.match(/export const SITEMAP_STATIC_PATHS = \[([\s\S]*?)\] as const;/);
const staticPathsBody = staticPathsMatch ? staticPathsMatch[1] : "";

test("V4.1.1 Catalog page has independent metadata, Clothing Catalogue H1, pagination canonical, filter noindex, CollectionPage schema, and sitemap entry", () => {
  const catalog = read("app/catalog/page.tsx");
  assert.match(catalog, /export async function generateMetadata/);
  assert.match(catalog, /Clothing Catalogue \| \$\{SITE_NAME\}/);
  assert.match(catalog, /<h1>Clothing Catalogue<\/h1>/);
  assert.match(catalog, /Browse CNFans UK clothing by category, brand and style\. Explore jackets, hoodies, T-shirts, trousers and matching sets with delivery to the UK, Europe and the US\./);
  assert.match(catalog, /const baseCanonical = `\$\{SITE_URL\}\/catalog`/);
  assert.match(catalog, /!hasNonPaginationParams && page > 1 \? `\$\{baseCanonical\}\?page=\$\{page\}` : baseCanonical/);
  assert.match(catalog, /hasNonPaginationParams \? \{ robots: \{ index: false, follow: true \} \}/);
  assert.match(catalog, /"@type":\s*"CollectionPage"/);
  assert.match(catalog, /"@type":\s*"BreadcrumbList"/);
  assert.equal((staticPathsBody.match(/"\/catalog"/g) || []).length, 1, "/catalog appears once in SITEMAP_STATIC_PATHS");
});

test("V4.1.1 AI search crawler policy explicitly allows required search bots and preserves Google-Extended while protecting private paths", () => {
  const config = robotsModule.default();
  assert.equal(config.sitemap, "https://www.cnfans.co.uk/sitemap.xml");
  const rules = Array.isArray(config.rules) ? config.rules : [config.rules];
  const byAgent = new Map(rules.map((rule) => [rule.userAgent, rule]));

  const requiredAllowed = [
    "Googlebot",
    "Bingbot",
    "OAI-SearchBot",
    "ChatGPT-User",
    "PerplexityBot",
    "Claude-SearchBot",
    "Claude-User",
    "Google-Extended",
    "*",
  ];
  for (const agent of requiredAllowed) {
    const rule = byAgent.get(agent);
    assert.ok(rule, `robots.ts must include rule for ${agent}`);
    assert.equal(rule.allow, "/", `${agent} must be allowed on /`);
    for (const protectedPath of ["/api/", "/admin/", "/homepage-admin"]) {
      assert.ok(Array.isArray(rule.disallow) && rule.disallow.includes(protectedPath), `${agent} must disallow ${protectedPath}`);
    }
  }
});

test("V4.1.1 sitewide shipping and free-delivery policy stays unified and includes UK, Europe and US across core templates", () => {
  const bp = businessPolicy.BUSINESS_POLICY;
  assert.match(bp.deliveryHeroSummary, /29 confirmed destinations.*£10.*£180\+.*€10.*€200\+.*€15 DHL.*\$12.*\$250\+.*£35 \/ €40 \/ \$45/i);
  assert.match(bp.deliveryHeroSummary, /2–3 working days.*7–12 working days.*10–15 working days.*5–7 working days/i);
  assert.match(bp.productDeliverySummary, /2–3 working days.*29 UK, European and US destinations.*£10.*£180\+.*€10.*€200\+.*\$12.*\$250\+/i);
  assert.match(bp.pdpHelpSummary, /£10 \/ free £180\+.*€10 \/ free €200\+.*\$12 \/ free \$250\+/i);

  // Verify policy-bearing directory/PDP templates include US alongside UK and Europe delivery
  // (Homepage & default layout intentionally use the confirmed restored pre-V4.1.1 Meta Description)
  for (const file of [
    "app/customer-care/page.tsx",
    "app/product/[slug]/page.tsx",
    "components/ProductDetailClient.tsx",
    "app/guides/page.tsx",
    "lib/catalogTaxonomy.ts",
    "lib/categorySeoContent.ts",
  ]) {
    const source = read(file);
    assert.doesNotMatch(source, /UK (?:and|&|&amp;|\/) Europe(?:an)? delivery/i, `${file} must include US alongside UK and Europe delivery`);
  }

  // Verify PDP template uses dynamic BUSINESS_POLICY and includes factual seller in Offer schema
  const pdp = read("app/product/[slug]/page.tsx");
  assert.match(pdp, /BUSINESS_POLICY\.productDeliverySummary/);
  assert.match(pdp, /BUSINESS_POLICY\.pdpHelpSummary/);
  assert.match(pdp, /"@type":\s*"Organization"/);
  assert.doesNotMatch(pdp, /"(?:aggregateRating|reviewCount)"/i, "PDP must not fabricate ratings or reviews");
});

test("V4.1.1 UK customs page resolves cross-country contradiction and aligns with unified 29-destination VAT/duties policy", () => {
  const customs = compact(read("app/uk-customs-and-import-charges/page.tsx"));
  assert.doesNotMatch(customs, /does not make a promise about delivery arrangements in other countries/i);
  assert.match(customs, /BUSINESS_POLICY\.vatAndDutiesStatement/);
  assert.match(customs, /"@type":\s*"BreadcrumbList"/);
});

test("V4.1.1 three size pages remain separate with distinct positioning, cross-links and accurate structured data", () => {
  const quick = compact(read("app/size-guide/page.tsx"));
  const full = compact(read("app/cnfans-size-guide/page.tsx"));
  const tool = compact(read("app/size-recommender/page.tsx"));

  assert.match(quick, /href="\/cnfans-size-guide"/);
  assert.match(quick, /href="\/size-recommender"/);
  assert.match(quick, /"@type":\s*"BreadcrumbList"/);

  assert.match(full, /measure the chest across from armpit to armpit/i);
  assert.match(full, /href="\/size-guide"/);

  assert.match(tool, /"@type":\s*"WebApplication"/);
  assert.match(tool, /isAccessibleForFree:\s*true/);
  assert.doesNotMatch(tool, /buildGuidePageSchemas/, "Size Recommender breadcrumb must match visible Home > Size Recommender without Guides parent");
  assert.match(tool, /href="\/size-guide"/);
});

test("V4.1.1 core pages preserve independent entity positioning, Organization/WebSite schemas, and zero fabricated claims", () => {
  const home = read("app/page.tsx");
  assert.match(home, /Clean everyday clothing, sourced closer to production\./);
  assert.match(home, /SearchAction/);
  assert.match(home, /areaServed:\s*\["GB", "EU", "US"\]/);

  const about = read("app/about/page.tsx");
  assert.match(about, /mainEntity:/);
  assert.match(about, /independent clothing retailer, not CNFans\.com/);

  const care = read("app/customer-care/page.tsx");
  for (const href of ["/how-to-order", "/size-guide", "/cnfans-size-guide", "/size-recommender", "/delivery", "/uk-customs-and-import-charges", "/track-order", "/bank-transfer-payment-help", "/payment-security", "/returns", "/about"]) {
    assert.ok(care.includes(`href: "${href}"`), `Customer Care must link to ${href}`);
  }
});
