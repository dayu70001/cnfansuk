import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const component = fs.readFileSync(path.join(root, "components/AnnouncementBar.tsx"), "utf8");
const layout = fs.readFileSync(path.join(root, "app/layout.tsx"), "utf8");
const css = fs.readFileSync(path.join(root, "app/globals.css"), "utf8");
const settings = JSON.parse(fs.readFileSync(path.join(root, "data/site-settings.json"), "utf8"));

// Updated for CNFANS V5.0 authorized announcement bar specification (Section 6):
// - Removes top-bar WhatsApp Channel promotion (channel URL remains intact in site-settings & Footer Follow).
// - Uses unified "DISCOVER THE LATEST STYLES" across homepage, category, and PDP routes.
// - Preserves ISR `/index` route-scope check and configurable `announcementText` override prop.
test("V5.0 announcement bar displays unified DISCOVER THE LATEST STYLES across routes without channel promo", () => {
  assert.match(component, /DISCOVER THE LATEST STYLES/);
  assert.match(component, /const isHomepage = pathname === "\/" \|\| pathname === "\/index"/);
  assert.match(component, /announcementText\?: string/);
  assert.doesNotMatch(component, /Join WhatsApp Channel|Join Channel|WhatsApp|Telegram/i);
  assert.match(layout, /<AnnouncementBar channelUrl=\{links\.whatsappChannelUrl\} \/>/);
});

test("WhatsApp Channel URL remains configured in site-settings for Footer Follow", () => {
  assert.equal(settings.links.whatsappChannelUrl, "https://whatsapp.com/channel/0029Vb7eg1jDZ4LU1XMbt630");
  assert.equal(settings.links.telegramChannelUrl, "https://t.me/cnfansu");
});

test("V5.0 announcement bar keeps compact dark charcoal bar across desktop and mobile", () => {
  assert.match(css, /\.announce\s*\{[^}]*min-height:\s*34px;[^}]*background:\s*#1b2027;[^}]*color:\s*#ffffff;/s);
  assert.match(css, /@media\s*\(max-width:\s*860px\)\s*\{\s*\.announce\s*\{[^}]*min-height:\s*30px;/s);
});
