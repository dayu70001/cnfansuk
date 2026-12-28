import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const compact = (value) => value.replace(/\s+/g, " ");

const RESTORED_HOME_DESCRIPTION =
  "Shop everyday apparel from CNFans UK, including hoodies, jackets, trousers, tops and matching sets. Source-direct clothing with UK and Europe delivery support.";

test("Homepage SEO copy restoration guard: locks exact H1, brand eyebrow, intro, Meta Description, Title and Edit copy", () => {
  const home = compact(read("app/page.tsx"));
  const layout = compact(read("app/layout.tsx"));

  // Exact restored homepage copy
  assert.ok(home.includes('<span className="eyebrow">CNFANS UK Apparel</span>'), "Homepage brand eyebrow must match restored copy");
  assert.ok(home.includes("<h1>Clean everyday clothing, sourced closer to production.</h1>"), "Homepage H1 must match restored copy");
  assert.ok(
    home.includes(
      '<p className="hero-sub">CNFANS UK brings together hoodies, jackets, trousers and matching sets through a simpler route from production to customer.</p>',
    ),
    "Homepage hero intro must match restored copy",
  );
  assert.ok(home.includes(RESTORED_HOME_DESCRIPTION), "Homepage Meta Description must match restored copy");
  assert.ok(home.includes("`${SITE_NAME} | Everyday Apparel, Hoodies, Jackets & Sets`"), "Homepage SEO Title must remain unchanged");
  assert.ok(home.includes('<span className="eyebrow">The edit</span>'), "Homepage below-the-fold eyebrow must match restored copy");
  assert.ok(home.includes("<h3>Built for the week, made to repeat.</h3>"), "Homepage below-the-fold heading must match restored copy");
  assert.ok(
    home.includes(
      "<p>Clean layers, relaxed fits and everyday pieces designed to move through workdays, weekends and travel.</p>",
    ),
    "Homepage below-the-fold body copy must match restored copy",
  );

  // Restored sitewide default Meta Description in root layout
  assert.ok(layout.includes(RESTORED_HOME_DESCRIPTION), "Root layout default Meta Description must match restored copy");

  // Protected technical optimizations & analytics must remain intact
  assert.match(home, /export const revalidate = 300;/, "V4.1.3 homepage ISR revalidate=300 must be preserved");
  assert.match(home, /"@type":\s*"Organization"/, "Organization JSON-LD must be preserved");
  assert.match(home, /"@type":\s*"WebSite"/, "WebSite JSON-LD must be preserved");
  assert.match(home, /prefetch=\{false\}/, "V4.1.2 targeted prefetch={false} must be preserved on homepage");
  assert.match(layout, /<GoogleAnalytics \/>/, "GA4 must remain wired in root layout");
  assert.match(layout, /<FacebookPixel \/>/, "Meta Pixel must remain wired in root layout");
  assert.match(layout, /<StorefrontChromeGate>/, "V1.5 standalone media StorefrontChromeGate must remain wired");
});

test("Restored P1 SEO pages match pre-V4.1.1 copy while preserving current 29-country shipping & VAT/duties policy", () => {
  const about = compact(read("app/about/page.tsx"));
  assert.ok(
    about.includes(
      "Meet CNFANS UK, an independent clothing retailer with its own clothing factory, retail from one item, wholesale, custom requests and international delivery.",
    ),
  );
  assert.ok(about.includes("CNFANS UK is an independent clothing retailer serving customers across the UK, Europe and the US."));

  const delivery = compact(read("app/delivery/page.tsx"));
  assert.ok(delivery.includes("<h1>Delivery</h1>"));
  assert.ok(
    delivery.includes(
      "Check CNFANS UK delivery services, country-specific shipping rates for the UK, Europe and the US, transit estimates, free-delivery eligibility and included VAT & customs duties.",
    ),
  );
  assert.ok(delivery.includes("BUSINESS_POLICY.vatAndDutiesStatement"));

  const howToOrder = compact(read("app/how-to-order/page.tsx"));
  assert.ok(
    howToOrder.includes(
      "Five clear steps from browsing the catalogue to choosing delivery, confirming via WhatsApp and tracking your parcel.",
    ),
  );

  const paymentHelp = compact(read("app/bank-transfer-payment-help/page.tsx"));
  assert.ok(
    paymentHelp.includes(
      "Find out what happens after placing a CNFans UK order, how to contact us on WhatsApp and how to ask about an existing order safely.",
    ),
  );

  const paymentSecurity = compact(read("app/payment-security/page.tsx"));
  assert.ok(
    paymentSecurity.includes(
      "Current CNFans UK order and payment information, including WhatsApp confirmation and ways to protect your details.",
    ),
  );
  assert.ok(paymentSecurity.includes("<h2>Order review</h2>"));

  const alt = compact(read("app/cnfans-alternative/page.tsx"));
  assert.ok(
    alt.includes(
      "Shop clothing directly from our factory and manufacturing network without using a separate purchasing agent.",
    ),
  );

  const customs = compact(read("app/uk-customs-and-import-charges/page.tsx"));
  assert.ok(
    customs.includes(
      "For UK orders, CNFANS UK uses a dedicated delivery arrangement. Under our current delivery process, customers are not asked to pay additional customs or import charges when their order is delivered.",
    ),
  );
  // Real current 29-destination VAT/duties policy must NOT regress to old UK-only contradiction
  assert.ok(customs.includes("BUSINESS_POLICY.vatAndDutiesStatement"));

  const sizeGuide = compact(read("app/cnfans-size-guide/page.tsx"));
  assert.ok(sizeGuide.includes("Getting the size right is the best way to love what you order."));

  const recommender = compact(read("app/size-recommender/page.tsx"));
  assert.ok(
    recommender.includes(
      "Use height, weight, chest measurement and preferred fit to get an approximate M, L, XL or XXL CNFans clothing size recommendation.",
    ),
  );
});

test("AGENTS.md permanently codifies SEO content change authorization guard", () => {
  const agents = read("AGENTS.md");
  assert.ok(
    agents.includes("未经用户明确授权，不得修改已经上线的 SEO 内容、首页 H1、Meta Description、商品 URL、分类路径、Canonical、收录规则、结构化数据及 SEO 指南。"),
  );
});
