import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("V5.2.4 ProductRecommendations uses native SSR anchor tags so hover never triggers Next.js RSC prefetch", () => {
  const source = read("components/ProductRecommendations.tsx");
  assert.doesNotMatch(source, /import\s+Link\s+from\s+"next\/link"/);
  assert.doesNotMatch(source, /<Link\b|router\.prefetch|onMouseEnter|onPointerEnter/);
  assert.match(source, /<a\s+href=\{`\/product\/\$\{item\.slug\}`\}[\s\S]*?className=\{styles\.shot\}/);
  assert.match(source, /<a\s+href=\{`\/product\/\$\{item\.slug\}`\}[\s\S]*?className=\{styles\.name\}/);
  assert.match(source, /IntersectionObserver/);
});

test("V5.2.4 /catalog and subcategory metadata mark style filter params as noindex, follow with base canonical", () => {
  const catalog = read("app/catalog/page.tsx");
  assert.match(catalog, /style\?:\s*string;/);
  assert.match(catalog, /cleanParam\(query\.style\)/);
  assert.match(catalog, /hasNonPaginationParams\s*\?\s*\{\s*robots:\s*\{\s*index:\s*false,\s*follow:\s*true\s*\}\s*\}/);

  const subcat = read("app/category/[slug]/[subcategory]/page.tsx");
  assert.match(subcat, /style\?:\s*string;/);
  assert.match(subcat, /cleanParam\(query\.style\)/);
});

test("V5.2.4 public payment pages align with support chat: PayPal & bank transfers via WhatsApp, no direct online payment", () => {
  for (const file of [
    "app/payment-security/page.tsx",
    "app/bank-transfer-payment-help/page.tsx",
    "app/how-to-order/page.tsx",
  ]) {
    const content = read(file);
    assert.match(content, /PayPal and bank transfers/i, `${file} should state PayPal and bank transfers`);
    assert.match(content, /WhatsApp/i, `${file} should state WhatsApp order confirmation`);
    assert.match(content, /temporarily unavailable/i, `${file} should state online payment is temporarily unavailable`);
    assert.doesNotMatch(content, /Stripe|PayPal Invoice|bank transfer instructions/i, `${file} must not claim unsupported or banned copy`);
  }
});

test("V5.2.4 Homepage defines public og:image & reserves Hero/Edit aspect-ratio space to prevent PC CLS", () => {
  const home = read("app/page.tsx");
  assert.match(home, /HOME_OG_IMAGE_URL\s*=\s*defaultSiteSettings\.homepage\.homeHeroImage\.imageUrl/);
  assert.match(home, /openGraph:[\s\S]*?images:\s*\[[\s\S]*?url:\s*HOME_OG_IMAGE_URL/);
  assert.match(home, /twitter:[\s\S]*?images:\s*\[HOME_OG_IMAGE_URL\]/);
  assert.match(home, /width=\{640\}[\s\S]*?height=\{853\}[\s\S]*?loading="lazy"/);
  assert.doesNotMatch(home, /localhost|127\.0\.0\.1/);

  const css = read("components/HomepageV5.module.css");
  assert.match(css, /\.heroMedia\s*\{[\s\S]*?aspect-ratio:\s*5\s*\/\s*4;/);
  assert.match(css, /\.heroImg\s*\{[\s\S]*?position:\s*absolute;\s*inset:\s*0;/);
  assert.match(css, /\.editMedia\s*\{[\s\S]*?aspect-ratio:\s*69\s*\/\s*49;/);
  assert.match(css, /\.editImg\s*\{[\s\S]*?position:\s*absolute;\s*inset:\s*0;/);
});

test("V5.2.4 preserves Admin V2.2.6 layout, auth, SSR orders, and 0032 migration untouched", () => {
  const adminLayout = read("app/admin/layout.tsx");
  assert.match(adminLayout, /AdminV2Shell/);
  assert.match(adminLayout, /export const dynamic = "force-dynamic";/);
  assert.match(adminLayout, /noimageindex:\s*true/);
  assert.match(adminLayout, /data-admin-root="true"/);
  assert.equal(fs.existsSync(path.join(root, "workers/catalog-api/migrations/0032_admin_v2_2_6_performance_indexes.sql")), true);
});
