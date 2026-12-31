import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const homeNewIn = loadProjectTypeScript(path.join(root, "lib/homeNewIn.ts"));
const homeStyleGuides = loadProjectTypeScript(path.join(root, "lib/homeStyleGuides.ts"));

test("V5.0 Homepage preserves exact SEO copy, metadata, JSON-LD, ISR revalidate=300 and targeted prefetch={false}", () => {
  const home = read("app/page.tsx");
  assert.match(home, /export const revalidate = 300;/);
  assert.ok(home.includes('<span className="eyebrow">CNFANS UK Apparel</span>'));
  assert.ok(home.includes("<h1>Clean everyday clothing, sourced closer to production.</h1>"));
  assert.ok(
    home.includes(
      '<p className="hero-sub">CNFANS UK brings together hoodies, jackets, trousers and matching sets through a simpler route from production to customer.</p>',
    ),
  );
  assert.ok(home.includes("OUTERWEAR · TOPS · BOTTOMS · CO-ORDS &amp; SETS"));
  assert.ok(home.includes('<span className="eyebrow">The edit</span>'));
  assert.ok(home.includes("<h3>Built for the week, made to repeat.</h3>"));
  assert.ok(
    home.includes("<p>Clean layers, relaxed fits and everyday pieces designed to move through workdays, weekends and travel.</p>"),
  );
  assert.match(home, /"@type":\s*"Organization"/);
  assert.match(home, /"@type":\s*"WebSite"/);
  assert.doesNotMatch(home, /home-support|Best Sellers|Trending Now|Featured Products/i);
});

test("V5.0 Homepage keeps 4 L1 categories and 8 L2 subcategories in exact required order", () => {
  const home = read("app/page.tsx");
  const l1Order = ["Outerwear", "Tops", "Bottoms", "Co-ords & Sets"];
  const positions = l1Order.map((title) => home.indexOf(`title: "${title}"`));
  assert.ok(positions.every((pos) => pos > 0), "All 4 L1 categories exist");
  for (let i = 1; i < positions.length; i += 1) {
    assert.ok(positions[i] > positions[i - 1], `Category ${l1Order[i]} follows ${l1Order[i - 1]}`);
  }
  for (const href of [
    "/category/outerwear/jackets",
    "/category/outerwear/puffers",
    "/category/tops/t-shirts",
    "/category/tops/hoodies",
    "/category/bottoms/jeans",
    "/category/bottoms/trousers",
    "/category/co-ords-sets/tracksuits",
    "/category/co-ords-sets/casual-co-ords",
  ]) {
    assert.ok(home.includes(`href: "${href}"`), `Preserves subcategory ${href}`);
  }
});

test("V5.0 New In selector returns exactly 6 unique sellable products in deterministic order", () => {
  const mockProducts = [
    { id: "CF-1", slug: "p1", name: "Item 1", newIn: true, status: "active" },
    { id: "CF-2", slug: "p2", name: "Item 2 (draft)", newIn: true, status: "draft" },
    { id: "CF-1", slug: "p1-dup", name: "Duplicate Item 1", newIn: true, status: "active" },
    { id: "CF-3", slug: "p3", name: "Item 3", newIn: true, status: "active" },
    { id: "CF-4", slug: "p4", name: "Item 4", newIn: true, status: "active" },
    { id: "CF-5", slug: "p5", name: "Item 5 (archived)", newIn: true, status: "archived" },
    { id: "CF-6", slug: "p6", name: "Item 6", newIn: true, status: "active" },
    { id: "CF-7", slug: "p7", name: "Item 7", newIn: true, status: "active" },
    { id: "CF-8", slug: "p8", name: "Item 8", newIn: true, status: "active" },
    { id: "CF-9", slug: "p9", name: "Item 9", newIn: true, status: "active" },
  ];

  const firstRun = Array.from(homeNewIn.selectHomeNewInProducts(mockProducts, 6));
  const secondRun = Array.from(homeNewIn.selectHomeNewInProducts(mockProducts, 6));
  assert.deepEqual(
    firstRun.map((p) => p.id),
    ["CF-1", "CF-3", "CF-4", "CF-6", "CF-7", "CF-8"],
  );
  assert.deepEqual(
    firstRun.map((p) => p.id),
    secondRun.map((p) => p.id),
    "New In ordering is completely deterministic",
  );
  assert.equal(firstRun.length, 6);

  const home = read("app/page.tsx");
  assert.match(home, /selectHomeNewInProducts\(catalogProducts \?\? \[\], 6\)/);
  assert.match(home, /fetchCatalogProducts\(\{ limit: 10 \}\)/);
});

test("V5.0/V5.1 Style & Guides uses real published /guides routes, existing on-site images, and supports independent toggle", () => {
  assert.equal(homeStyleGuides.HOME_STYLE_GUIDES.length, 4);
  assert.equal(homeStyleGuides.isHomeStyleGuidesEnabled({}), true);
  assert.equal(homeStyleGuides.isHomeStyleGuidesEnabled({ NEXT_PUBLIC_HOME_STYLE_GUIDES_ENABLED: "false" }), false);
  assert.equal(homeStyleGuides.isHomeStyleGuidesEnabled({ NEXT_PUBLIC_HOME_STYLE_GUIDES_ENABLED: "0" }), false);
  assert.equal(homeStyleGuides.isHomeStyleGuidesEnabled({ NEXT_PUBLIC_HOME_STYLE_GUIDES_ENABLED: "true" }), true);

  const guidesPage = read("app/guides/page.tsx");
  const phaseFour = read("lib/phaseFourGuides.ts");
  for (const item of homeStyleGuides.HOME_STYLE_GUIDES) {
    assert.ok(
      guidesPage.includes(item.href) || phaseFour.includes(`path: "${item.href}"`),
      `Guide route ${item.href} exists in /guides or PHASE_FOUR_GUIDES`,
    );
    assert.ok(
      item.image.startsWith("/guides/") && item.image.endsWith(".webp"),
      `Guide image ${item.image} uses optimized local WebP asset in /guides/`,
    );
    assert.equal(fs.existsSync(path.join(root, "public", item.image.replace(/^\/+/, ""))), true, `Asset exists: ${item.image}`);
  }
});

test("V5.0 Customer Feedback renders max 4 preview items on homepage (2 on mobile) and lazy-loads full gallery without sitemap drift", () => {
  const carousel = read("components/CustomerFeedbackCarousel.tsx");
  assert.match(carousel, /const previewItems = items\.slice\(0, 4\)/);
  assert.match(carousel, /feedbackCardDesktopOnly/);
  assert.match(carousel, /loading="lazy"/);
  assert.match(carousel, /href="\/customer-feedback"[\s\S]*?prefetch=\{false\}/);
  assert.match(carousel, /View all customer feedback/);
  assert.match(carousel, /<TrustpilotReviewEntry placement="feedback" showWidget=\{false\} \/>/);

  const gallery = read("components/CustomerFeedbackGalleryClient.tsx");
  assert.match(gallery, /loading=\{index < 4 \? "eager" : "lazy"\}/);
  assert.match(gallery, /role="dialog"/);
  assert.match(gallery, /event\.key === "Escape"/);
  assert.match(gallery, /event\.key === "ArrowLeft"/);
  assert.match(gallery, /event\.key === "ArrowRight"/);
  assert.match(gallery, /onTouchStart/);

  const galleryPage = read("app/customer-feedback/page.tsx");
  assert.match(galleryPage, /robots:\s*\{\s*index:\s*false,\s*follow:\s*true\s*\}/);

  const sitemap = read("lib/sitemap.ts");
  assert.doesNotMatch(sitemap, /\/customer-feedback/, "Preview route must not alter production sitemap");
});

test("V5.0/V5.1/V5.2.2 Personal customer service is strictly separated from public channels across FloatingContact and Footer", () => {
  const floating = read("components/FloatingContact.tsx");
  const panel = read("components/FloatingSupportPanel.tsx");
  assert.match(floating, /Chat with us/);
  assert.match(panel, /Contact our team/);
  assert.match(panel, /Follow our channels/);
  assert.match(panel, /href=\{defaultWhatsappUrl\}/);
  assert.match(panel, /href=\{safeTelegramUrl\}/);
  assert.match(panel, /href=\{whatsappChannelUrl\}/);
  assert.match(panel, /href=\{telegramChannelUrl\}/);
  assert.match(panel, /data-contact-channel="whatsapp_personal"/);
  assert.match(panel, /data-contact-channel="telegram_personal"/);
  assert.match(panel, /data-contact-channel="whatsapp_channel"/);
  assert.match(panel, /data-contact-channel="telegram_channel"/);
  for (const excluded of ["/checkout", "/order-success", "/payments", "/admin", "/homepage-admin", "/login"]) {
    assert.ok(floating.includes(`"${excluded}"`), `FloatingContact excludes ${excluded}`);
  }
  assert.match(floating, /feedback-lightbox-open/);
  assert.match(floating, /cart-open/);
  assert.match(floating, /mobile-menu-open/);

  const footer = read("components/Footer.tsx");
  assert.doesNotMatch(footer, /foot-direct-contact|Contact us/);
  assert.match(footer, /label:\s*"WhatsApp Channel"/);
  assert.match(footer, /label:\s*"Telegram Channel"/);
  assert.match(footer, /href:\s*"\/customer-feedback",\s*label:\s*"Customer Feedback"/);
});

test("V5.0 Mobile Footer uses 4 independently collapsible accordion groups defaulting closed while preserving SSR links", () => {
  const accordion = read("components/FooterAccordionGroup.tsx");
  assert.match(accordion, /useState\(false\)/);
  assert.match(accordion, /aria-expanded=\{open\}/);
  assert.match(accordion, /open \? "−" : "\+"/);
  // Links must always be mounted in SSR HTML (never conditionally omitted when closed)
  assert.doesNotMatch(accordion, /\{open\s*\?\s*children/);

  const footer = read("components/Footer.tsx");
  assert.equal((footer.match(/<FooterAccordionGroup\b/g) || []).length, 4);
});

test("V5.0 Trustpilot preserves Review us + Read our reviews without fabricated scores or duplicate scripts", () => {
  const tp = read("components/TrustpilotReviewEntry.tsx");
  assert.match(tp, /Review us on Trustpilot/);
  assert.match(tp, /Read our reviews on Trustpilot/);
  assert.doesNotMatch(tp, /AggregateRating|TrustScore|4\.0|4\.1|5 stars/i);
});

test("V5.0 Homepage does not preload standalone product media routes or videos", () => {
  const home = read("app/page.tsx");
  const card = read("components/ProductCard.tsx");
  assert.doesNotMatch(home, /\/media\/|\.mp4|<video/i);
  assert.doesNotMatch(card, /\/media\/|\.mp4|<video/i);
});
