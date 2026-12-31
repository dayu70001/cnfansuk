import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("V1.8 Unified PC PDP layout uses 1240px max container, 1.1:1 grid, aligned breadcrumb, and zero 540px/collector divergence", () => {
  const css = read("app/globals.css");

  // Breadcrumb and desktop PDP share exact same container width formula
  assert.match(css, /\.pdp-seo-breadcrumb\s*\{[\s\S]*?width:\s*min\(1240px,\s*calc\(100%\s*-\s*40px\)\);/);
  assert.match(
    css,
    /@media\s*\(min-width:\s*861px\)\s*\{[\s\S]*?\.pdp,\s*\.pdp\.wrap\s*\{[\s\S]*?width:\s*min\(1240px,\s*calc\(100%\s*-\s*40px\)\);[\s\S]*?max-width:\s*1240px;[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1\.1fr\)\s+minmax\(0,\s*1fr\);[\s\S]*?column-gap:\s*clamp\(32px,\s*4vw,\s*56px\);[\s\S]*?align-items:\s*start;/,
  );

  // Gallery & info columns fill their full tracks with no 540px or 560px artificial caps
  assert.doesNotMatch(css, /\.pdp-gallery\s*\{[^}]*540px/, "Legacy 540px gallery cap must be removed");
  assert.doesNotMatch(css, /\.pdp:has\(\.pdp-collector-minimal\)/, "Divergent collector-only PC layout override must be removed");
  assert.match(css, /\.pdp-gallery\s*\{[\s\S]*?width:\s*100%;[\s\S]*?max-width:\s*none;/);
  assert.match(css, /\.pdp-info\s*\{[\s\S]*?width:\s*100%;[\s\S]*?max-width:\s*none;/);

  // Mobile PDP layout breakpoint preserved
  assert.match(css, /@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*?\.pdp\s*\{[\s\S]*?display:\s*block;/);
});

test("V1.8 Construction Details uses 2-column centered photo grid with videos below, while Details & On-Model stay 3-column", () => {
  const css = read("app/globals.css");
  const mediaClient = read("components/ProductMediaPageClient.tsx");

  // Only construction passes columns={2}
  const detailsIdx = mediaClient.indexOf('(mediaType === "details" || mediaType === "on-model")');
  const constructionIdx = mediaClient.indexOf('mediaType === "construction"');
  const detailsBlock = mediaClient.slice(detailsIdx, constructionIdx);
  const constructionBlock = mediaClient.slice(constructionIdx, constructionIdx + 900);
  assert.doesNotMatch(detailsBlock, /columns=\{2\}/, "Details & On-Model must remain 3-column");
  assert.match(constructionBlock, /<PhotoGrid[\s\S]*?columns=\{2\}/);

  // Construction renders all images first, then all videos separately
  assert.ok(constructionBlock.indexOf("<PhotoGrid") > 0 && constructionBlock.indexOf("<VideoGrid") > constructionBlock.indexOf("<PhotoGrid"));

  // Base grid stays 3-col flex centered; .is-two-col overrides to 2-col on PC & mobile
  assert.match(css, /\.pdp-v15-photo-grid\s*\{[\s\S]*?display:\s*flex;[\s\S]*?flex-wrap:\s*wrap;[\s\S]*?justify-content:\s*center;/);
  assert.match(css, /\.pdp-v15-photo-tile\s*\{[\s\S]*?flex:\s*0\s+0\s+calc\(\(100%\s*-\s*20px\)\s*\/\s*3\);/);
  assert.match(css, /\.pdp-v15-photo-grid\.is-two-col\s+\.pdp-v15-photo-tile\s*\{[\s\S]*?flex:\s*0\s+0\s+calc\(\(100%\s*-\s*10px\)\s*\/\s*2\);/);
  assert.match(css, /@media\s*\(max-width:\s*860px\)\s*\{[\s\S]*?\.pdp-v15-photo-grid\.is-two-col\s+\.pdp-v15-photo-tile\s*\{[\s\S]*?flex:\s*0\s+0\s+calc\(\(100%\s*-\s*6px\)\s*\/\s*2\);/);
});

test("V1.8/V5.2 Main PDP and standalone media lightboxes use unified semi-transparent rgba(0,0,0,0.50) overlay without parent opacity dimming", () => {
  const css = read("app/globals.css");
  const mediaClient = read("components/ProductMediaPageClient.tsx");
  const detailClient = read("components/ProductDetailClient.tsx");

  assert.match(mediaClient, /className="pdp-lightbox pdp-media-lightbox"/);
  assert.doesNotMatch(detailClient, /pdp-media-lightbox/, "Main PDP lightbox keeps its own class");

  // Main PDP lightbox and standalone media lightbox both use semi-transparent rgba(0,0,0,0.50) without parent opacity dimming
  const mainLightboxRule = css.match(/\.pdp-lightbox\s*\{[^}]*\}/)?.[0] || "";
  assert.match(mainLightboxRule, /background:\s*rgba\(0,\s*0,\s*0,\s*0\.50?\);/);
  assert.doesNotMatch(mainLightboxRule, /\bopacity\s*:/, "Must not dim main PDP dialog via opacity");
  assert.match(css, /\.pdp-lightbox::backdrop\s*\{[\s\S]*?background:\s*transparent;/);

  const mediaLightboxRule = css.match(/\.pdp-lightbox\.pdp-media-lightbox\s*\{[^}]*\}/)?.[0] || "";
  assert.match(mediaLightboxRule, /background:\s*rgba\(0,\s*0,\s*0,\s*0\.50?\);/);
  assert.doesNotMatch(mediaLightboxRule, /\bopacity\s*:/, "Must not dim media dialog via opacity");
  assert.match(css, /\.pdp-lightbox\.pdp-media-lightbox::backdrop\s*\{[\s\S]*?background:\s*transparent;/);
  assert.match(css, /\.pdp-lightbox\.pdp-media-lightbox\s+\.pdp-lightbox-topbar,\s*\.pdp-lightbox\.pdp-media-lightbox\s+\.pdp-lightbox-footer\s*\{[\s\S]*?background:\s*transparent;/);
  assert.match(css, /\.pdp-lightbox\.pdp-media-lightbox\s+\.pdp-lightbox-stage img\s*\{[\s\S]*?object-fit:\s*contain;/);
});

test("V1.8 Strict on-demand media loading invariants: zero prefetch, lazy thumbnails, click-only video mount & teardown", () => {
  const detailClient = read("components/ProductDetailClient.tsx");
  const mediaClient = read("components/ProductMediaPageClient.tsx");
  const mediaPage = read("app/product/[slug]/media/[mediaType]/page.tsx");

  // Every media entry link disables prefetch and zero router.prefetch exists
  assert.match(detailClient, /href=\{entry\.href\}\s*prefetch=\{false\}/);
  assert.doesNotMatch(detailClient, /router\.prefetch/);
  assert.doesNotMatch(mediaClient, /router\.prefetch/);

  // Video element mounts ONLY when clicked (isPlaying === true) and tears down on switch/unmount/pagehide
  assert.match(mediaClient, /\{isPlaying \? \(\s*<div className="pdp-v15-video-player-wrap">\s*<video/);
  assert.match(mediaClient, /function teardownVideoElement/);
  assert.match(mediaClient, /vid\.removeAttribute\("src"\)/);
  assert.match(mediaClient, /window\.addEventListener\("pagehide",\s*handlePageHide\)/);

  // Subpage fetches ONLY the requested single media group
  assert.match(mediaPage, /fetchProductMediaSection\(slug,\s*mediaType\)/);

  // Photo grid & video posters use lazy loading; lightbox uses full photo URL on demand
  assert.match(mediaClient, /src=\{photo\.thumbUrl \|\| photo\.url\}[\s\S]*?loading="lazy"/);
  assert.match(mediaClient, /src=\{vid\.posterUrl\}[\s\S]*?loading="lazy"/);
  assert.match(mediaClient, /src=\{activePhoto\.url\}/);
});
