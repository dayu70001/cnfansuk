import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(currentDir, "..");

test("AUD-023: next.config.ts defines permanent redirects for all 6 legacy categories and defaultSiteSettings uses canonical Taxonomy 2.0 URLs", () => {
  const nextConfig = fs.readFileSync(path.join(rootDir, "next.config.ts"), "utf8");
  const expectedRedirects = [
    ["/category/hoodies", "/category/tops/hoodies"],
    ["/category/tracksuits", "/category/co-ords-sets/tracksuits"],
    ["/category/t-shirts", "/category/tops/t-shirts"],
    ["/category/jackets", "/category/outerwear/jackets"],
    ["/category/jeans-trousers", "/category/bottoms"],
    ["/category/sets", "/category/co-ords-sets"],
  ];
  for (const [source, destination] of expectedRedirects) {
    assert.ok(nextConfig.includes(`source: "${source}"`), `Missing redirect source ${source}`);
    assert.ok(nextConfig.includes(`destination: "${destination}"`), `Missing redirect destination ${destination}`);
  }

  const siteSettingsTs = fs.readFileSync(path.join(rootDir, "lib/siteSettings.ts"), "utf8");
  const siteSettingsJson = fs.readFileSync(path.join(rootDir, "data/site-settings.json"), "utf8");
  for (const legacy of ["/category/hoodies", "/category/tracksuits", "/category/t-shirts", "/category/jackets", "/category/jeans-trousers", "/category/sets"]) {
    assert.ok(!siteSettingsTs.includes(`"${legacy}"`), `Legacy href ${legacy} still present in lib/siteSettings.ts`);
    assert.ok(!siteSettingsJson.includes(`"${legacy}"`), `Legacy href ${legacy} still present in data/site-settings.json`);
  }
});

test("AUD-024 & AUD-013: /catalog guards out-of-range pagination with notFound() and /sitemap.xml emits CDN cache headers", () => {
  const catalogPage = fs.readFileSync(path.join(rootDir, "app/catalog/page.tsx"), "utf8");
  assert.match(catalogPage, /if\s*\(\s*page\s*>\s*1\s*&&\s*\(\s*totalPages\s*===\s*0\s*\|\|\s*page\s*>\s*totalPages\s*\)\s*\)\s*\{?\s*notFound\(\)/);

  const sitemapRoute = fs.readFileSync(path.join(rootDir, "app/sitemap.xml/route.ts"), "utf8");
  assert.match(sitemapRoute, /"CDN-Cache-Control":\s*"public, s-maxage=300, stale-while-revalidate=3600"/);
  assert.match(sitemapRoute, /"Vercel-CDN-Cache-Control":\s*"public, s-maxage=300, stale-while-revalidate=3600"/);
});

test("AUD-022: CategoryFilterDrawer only closes on breakpoint crossing (not mobile keyboard resize), separates trigger refs, and sets inert", () => {
  const drawer = fs.readFileSync(path.join(rootDir, "components/CategoryFilterDrawer.tsx"), "utf8");
  assert.ok(!drawer.includes("if (window.innerWidth <= 860) closeDrawer(true)"), "Legacy unconditional <=860 close guard must be removed");
  assert.match(drawer, /const wasDesktop = window\.innerWidth > 860;/);
  assert.match(drawer, /if \(isDesktop !== wasDesktop\) closeDrawer\(true\);/);
  assert.match(drawer, /desktopTriggerRefs/);
  assert.match(drawer, /mobileTriggerRefs/);
  assert.match(drawer, /inert=\{!activeGroup \? true : undefined\}/);
  assert.match(drawer, /\}, \[activeId, closeDrawer, draftSelections, groups, router\]\);/);
});

test("AUD-026: MediaV3CaseEditor clears savedSlot on template remap, guards retrySinglePhoto, locks waiting slots, and disables tabs while busy", () => {
  const editor = fs.readFileSync(path.join(rootDir, "components/admin/media/MediaV3CaseEditor.tsx"), "utf8");
  assert.match(editor, /uploadState\?\.status === "waiting" \|\| uploadState\?\.status === "original" \|\| uploadState\?\.status === "preview"/);
  assert.match(editor, /savedSlot:\s*undefined/);
  assert.match(editor, /const retrySinglePhoto = useCallback\(async[\s\S]*?if \(running\.current\) return;/);
  assert.match(editor, /disabled=\{busy\}[\s\S]*?onClick=\{\(\) => handleSwitchTemplate\(tpl\.id\)\}/);

  const { remapSlotsForTemplate } = loadProjectTypeScript(path.join(rootDir, "lib/mediaProductTemplates.ts"));
  const remapped = remapSlotsForTemplate(
    { front: { id: "img-1", savedSlot: "front" }, back: { id: "img-2", savedSlot: "back" } },
    "bottoms",
    "sets",
  );
  assert.equal(remapped["bottom-front"]?.id, "img-1");
  assert.equal(remapped["bottom-back"]?.id, "img-2");
  assert.equal(remapped["top-front"], undefined);
});

test("AUD-028: package.json exposes test/typecheck scripts and CI workflow + D1 backup script exist", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
  assert.ok(pkg.scripts.test, "package.json must define scripts.test");
  assert.ok(pkg.scripts.typecheck, "package.json must define scripts.typecheck");
  assert.ok(fs.existsSync(path.join(rootDir, ".github/workflows/ci.yml")), "CI workflow must exist");
  assert.ok(fs.existsSync(path.join(rootDir, "scripts/backup-d1.sh")), "D1 backup helper script must exist");
});
