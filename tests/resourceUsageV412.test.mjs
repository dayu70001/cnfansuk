import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

function extractLinkTags(source) {
  return source.match(/<Link\b[\s\S]*?>/g) ?? [];
}

test("V4.1.2 Header disables automatic prefetch on desktop nav, brand, and unconditionally mounted mobile drawer", () => {
  const source = read("components/Header.tsx");
  const links = extractLinkTags(source);
  assert.ok(links.length >= 5, "Header renders expected navigation Link elements");
  for (const tag of links) {
    assert.match(tag, /\bprefetch=\{false\}/, `Header link must disable automatic prefetch: ${tag}`);
  }
  for (const route of [
    "/category/new-in",
    "/category/outerwear",
    "/category/tops",
    "/category/bottoms",
    "/category/co-ords-sets",
    "/delivery",
    "/returns",
    "/size-guide",
    "/track-order",
    "/contact",
  ]) {
    assert.ok(source.includes(`href: "${route}"`), `Header preserves crawlable link to ${route}`);
  }
});

test("V4.1.2 Footer and FooterNewsletter disable automatic prefetch on Terms, Privacy Policy, and Shop links", () => {
  const footer = read("components/Footer.tsx");
  const newsletter = read("components/FooterNewsletter.tsx");
  assert.match(footer, /<Link href="\/terms" prefetch=\{false\}>Terms &amp; Conditions<\/Link>/);
  assert.match(footer, /<Link href="\/privacy-policy" prefetch=\{false\}>Privacy Policy<\/Link>/);
  assert.match(footer, /<Link href="\/payment-security" prefetch=\{false\}>Payment &amp; Security<\/Link>/);
  assert.match(newsletter, /<Link href="\/privacy-policy" prefetch=\{false\}>Privacy Policy<\/Link>/);
});

test("V4.1.2 ProductCard, Homepage, Category, Subcategory, Catalog, and PDP disable listing/breadcrumb prefetch storms", () => {
  const files = [
    "components/ProductCard.tsx",
    "app/page.tsx",
    "app/category/[slug]/page.tsx",
    "app/category/[slug]/[subcategory]/page.tsx",
    "app/catalog/page.tsx",
    "app/product/[slug]/page.tsx",
  ];
  for (const file of files) {
    const source = read(file);
    const links = extractLinkTags(source);
    assert.ok(links.length > 0, `${file} retains internal Link navigation`);
    for (const tag of links) {
      assert.match(tag, /\bprefetch=\{false\}/, `${file} link must set prefetch={false}: ${tag}`);
    }
  }
});

test("V4.1.2 Guide modules and auxiliary policy pages disable unnecessary cross-link prefetching", () => {
  const files = [
    "components/GuideRelated.tsx",
    "components/GuideCta.tsx",
    "components/FirstPartyCatalogueSnapshot.tsx",
    "components/FindsGuidePage.tsx",
    "components/LongTailGuidePage.tsx",
    "components/GlobalFindsGuidePage.tsx",
    "app/delivery/page.tsx",
    "app/size-guide/page.tsx",
    "app/returns/page.tsx",
    "app/track-order/page.tsx",
    "app/privacy-policy/page.tsx",
    "app/terms/page.tsx",
    "app/payment-security/page.tsx",
    "app/about/page.tsx",
    "app/how-to-order/page.tsx",
    "app/customer-care/page.tsx",
  ];
  for (const file of files) {
    const source = read(file);
    const links = extractLinkTags(source);
    assert.ok(links.length > 0, `${file} retains internal Link elements`);
    for (const tag of links) {
      assert.match(tag, /\bprefetch=\{false\}/, `${file} link must disable automatic prefetch: ${tag}`);
    }
  }
});

test("V4.1.2 preserves selective high-intent prefetch (CartDrawer Checkout & /guides shop links) instead of blindly disabling everything", () => {
  const cartDrawer = read("components/CartDrawer.tsx");
  const productThumbLink = cartDrawer.match(/<Link href=\{`\/product\/\$\{item\.slug\}`\}[\s\S]*?>/)?.[0] ?? "";
  assert.match(productThumbLink, /\bprefetch=\{false\}/, "CartDrawer product thumbnail disables prefetch");

  const checkoutLink = cartDrawer.match(/<Link\b[^>]*?href="\/checkout\?startNew=1"[\s\S]*?onClick=/)?.[0] ?? "";
  assert.ok(checkoutLink.length > 0, "CartDrawer retains Checkout Link");
  assert.doesNotMatch(checkoutLink, /\bprefetch=\{false\}/, "CartDrawer Checkout button keeps default prefetch for instant checkout entry");

  const guidesIndex = read("app/guides/page.tsx");
  assert.match(guidesIndex, /<Link className="seo-inline-link" href="\/category\/outerwear">Outerwear<\/Link>/);
});

test("V4.1.2/V4.1.3 preserves no-store safety boundaries on sensitive/cart paths while enabling tagged storefront ISR", () => {
  const catalogApi = read("lib/catalogApi.ts");
  assert.match(catalogApi, /init\.cache = "no-store"/, "Explicit no-store support remains for cart sizes and sitemap snapshots");
  assert.match(catalogApi, /export const CATALOG_CACHE_TAG = "catalog"/, "Public catalog fetches use explicit cache tags");
  assert.match(read("app/page.tsx"), /export const revalidate = 300;/);
  assert.match(read("app/product/[slug]/page.tsx"), /export const revalidate = 600;/);
});
