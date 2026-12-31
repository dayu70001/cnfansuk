import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const supportData = loadProjectTypeScript(path.join(root, "lib/supportWidgetData.ts"));
const homeStyleGuides = loadProjectTypeScript(path.join(root, "lib/homeStyleGuides.ts"));
const phaseFour = loadProjectTypeScript(path.join(root, "lib/phaseFourGuides.ts"));

test("V5.1 Homepage spacing uses scoped 40px PC / 28px Mobile rhythm without double-stacked vertical paddings", () => {
  const css = read("components/HomepageV5.module.css");
  assert.match(css, /\.homeRoot :global\(#categories\)\s*\{\s*padding:\s*40px 0 0;/);
  assert.match(css, /\.homeRoot :global\(#new\)\s*\{\s*padding:\s*40px 0 0;/);
  assert.match(css, /\.editSection\s*\{\s*padding:\s*40px 0 0;/);
  assert.match(css, /\.guidesSection\s*\{\s*margin-top:\s*20px;\s*padding:\s*20px 0 0;/);
  assert.match(css, /\.feedbackSection\s*\{\s*margin-top:\s*20px;\s*padding:\s*20px 0 40px;/);
  assert.match(css, /\.sectionHead\s*\{[^}]*margin-bottom:\s*20px;/s);
  assert.match(css, /\.guidesGrid\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\);/);
  // Must not keep V5.0 special 3rd-card horizontal override
  assert.doesNotMatch(css, /guideCard:last-child:nth-child\(odd\)/);
  // Mobile breakpoints
  assert.match(css, /@media\s*\(max-width:\s*860px\)[\s\S]*?\.homeRoot :global\(#categories\)\s*\{\s*padding:\s*28px 0 0;/);
  assert.match(css, /@media\s*\(max-width:\s*860px\)[\s\S]*?\.sectionHead\s*\{\s*margin-bottom:\s*14px;/);
});

test("V5.1/V5.2.2 FloatingContact trigger and lazy-loaded support chat meet visual, copy, and zero-SDK constraints", () => {
  const triggerTsx = read("components/FloatingContact.tsx");
  const panelTsx = read("components/FloatingSupportPanel.tsx");
  const css = read("components/FloatingContact.module.css");

  assert.match(triggerTsx, /Chat with us/);
  assert.match(triggerTsx, /next\/dynamic/);
  assert.match(panelTsx, /CNFANS UK/);
  assert.match(panelTsx, /Customer Support/);
  assert.match(panelTsx, /How can we help you today\?/);
  assert.match(panelTsx, /Contact our team/);
  assert.match(panelTsx, /Follow our channels/);
  assert.match(panelTsx, /WhatsApp Channel ↗/);
  assert.match(panelTsx, /Telegram Channel ↗/);
  assert.match(panelTsx, /placeholder="Type your question…"/);
  assert.doesNotMatch(triggerTsx + panelTsx, /intercom|tawk|crisp|zendesk|openai|anthropic|deepseek|api_key|online now|typically replies|dangerouslySetInnerHTML/i);

  assert.match(css, /\.trigger\s*\{[^}]*height:\s*50px;[^}]*background:\s*#1b2027;/s);
  assert.match(css, /\.window\s*\{[^}]*width:\s*380px;[^}]*border-radius:\s*16px;/s);
  assert.match(css, /\.directBtn\s*\{[^}]*background:\s*#ffffff;/s);
  assert.match(css, /@media\s*\(max-width:\s*860px\)[\s\S]*?\.trigger\s*\{[^}]*height:\s*46px;/s);
  assert.match(css, /max-height:\s*min\(85dvh,\s*calc\(100dvh - 24px\)\);/);
});

test("V5.1 Quick help has 6 verified topics in exact order and local keyword matcher works without AI APIs", () => {
  const items = Array.from(supportData.QUICK_HELP_ITEMS);
  assert.deepEqual(
    items.map((item) => item.label),
    ["Size & Fit", "Delivery", "How to Order", "Payment", "Track Order", "Returns"],
  );

  // Verify every Quick help link points to a real existing route in app/
  for (const item of items) {
    assert.ok(item.answer.length > 30, `${item.id} has factual answer`);
    for (const link of item.links) {
      const routeFile = path.join(root, "app", link.href.replace(/^\/+/, ""), "page.tsx");
      assert.equal(fs.existsSync(routeFile), true, `Quick help link ${link.href} exists at ${routeFile}`);
    }
  }

  // Local keyword matcher tests
  assert.equal(supportData.matchLocalSupportQuestion("What size hoodie should I pick?")?.id, "size-fit");
  assert.equal(supportData.matchLocalSupportQuestion("How much is UK delivery and customs?")?.id, "delivery");
  assert.equal(supportData.matchLocalSupportQuestion("How to order from CNFans UK?")?.id, "how-to-order");
  assert.equal(supportData.matchLocalSupportQuestion("Can I pay by card or bank transfer?")?.id, "payment");
  assert.equal(supportData.matchLocalSupportQuestion("How do I track my parcel?")?.id, "track-order");
  assert.equal(supportData.matchLocalSupportQuestion("What is your returns and refund policy?")?.id, "returns");
  assert.equal(supportData.matchLocalSupportQuestion("random custom question xyz"), null);
  assert.equal(supportData.matchLocalSupportQuestion("xyzzy completely unrelated gibberish"), null);
});

test("V5.1 WhatsApp direct link prefills clean canonical production URL on PDP without localhost or private data", () => {
  const base = "https://api.whatsapp.com/send?phone=85251200580";
  assert.equal(supportData.buildSupportWhatsappHref(base, "/", null), base);
  assert.equal(supportData.buildSupportWhatsappHref(base, "/category/outerwear", "Outerwear"), base);

  const pdpLink = supportData.buildSupportWhatsappHref(
    base,
    "/product/dior-red-logo-embroidered-hoodie-cf-9b23f5f2?utm_source=test",
    "Dior Red Logo Embroidered Hoodie",
  );
  const parsed = new URL(pdpLink);
  assert.equal(parsed.origin, "https://api.whatsapp.com");
  assert.equal(parsed.searchParams.get("phone"), "85251200580");
  const text = parsed.searchParams.get("text") || "";
  assert.match(text, /Hi, I'm interested in this item:/);
  assert.match(text, /Dior Red Logo Embroidered Hoodie/);
  assert.match(text, /https:\/\/www\.cnfans\.co\.uk\/product\/dior-red-logo-embroidered-hoodie-cf-9b23f5f2/);
  assert.doesNotMatch(text, /127\.0\.0\.1|localhost|utm_source/i);
});

test("V5.1 Footer removes duplicate CONTACT US box while retaining Contact, Trustpilot, Channels and mobile accordions", () => {
  const footer = read("components/Footer.tsx");
  assert.doesNotMatch(footer, /foot-direct-contact|Contact us|personalWhatsappUrl|personalTelegramUrl/);
  assert.match(footer, /href: "\/contact", label: "Contact"/);
  assert.match(footer, /<FooterTrustpilotEntry \/>/);
  assert.match(footer, /WhatsApp Channel/);
  assert.match(footer, /Telegram Channel/);
  assert.match(footer, /Customer Feedback/);
  assert.equal((footer.match(/<FooterAccordionGroup\b/g) || []).length, 4);
});

test("V5.1 Style & Guides expands to 4 uniform articles including /how-to-measure-clothes in guides & sitemap", () => {
  const guides = Array.from(homeStyleGuides.HOME_STYLE_GUIDES);
  assert.equal(guides.length, 4);
  assert.deepEqual(
    guides.map((g) => g.href),
    [
      "/cnfans-puffer-jacket-sizing",
      "/cnfans-size-up-or-true-to-size",
      "/cnfans-hoodie-fabric-weight",
      "/how-to-measure-clothes",
    ],
  );
  assert.equal(guides[3].topic, "Measurement Guide");
  assert.equal(guides[3].title, "How to Measure Clothes for a Better Fit");

  const measureGuide = phaseFour.getPhaseFourGuide("/how-to-measure-clothes");
  assert.equal(measureGuide.h1, "How to Measure Clothes for a Better Fit");
  const fullText = JSON.stringify(measureGuide).toLowerCase();
  for (const term of ["pit-to-pit", "body length", "sleeve length", "waist width", "trouser length", "circumference"]) {
    assert.ok(fullText.includes(term), `Measurement guide covers ${term}`);
  }
  assert.equal(fs.existsSync(path.join(root, "app/how-to-measure-clothes/page.tsx")), true);
  assert.ok(
    Array.from(phaseFour.PHASE_FOUR_GUIDES).some((g) => g.path === "/how-to-measure-clothes"),
    "/how-to-measure-clothes is registered in PHASE_FOUR_GUIDES",
  );
  assert.match(read("lib/sitemap.ts"), /\.\.\.PHASE_FOUR_GUIDES\.map\(\(guide\) => guide\.path\)/);
});
