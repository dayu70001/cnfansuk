import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("V5.2.5 removes legacy mobile 3-line product title override and locks all product cards to 2-line ellipsis with fixed 2-line height", () => {
  const globals = read("app/globals.css");
  assert.doesNotMatch(
    globals,
    /\.product\s+\.pname\s*\{[^}]*-webkit-line-clamp:\s*3\s*;/,
    "Legacy mobile -webkit-line-clamp: 3 override on .product .pname must be removed",
  );
  assert.match(
    globals,
    /\.product\s+\.pname\s*\{[^}]*-webkit-line-clamp:\s*2;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*overflow-wrap:\s*anywhere;[^}]*min-height:\s*calc\(1\.35em \* 2\);[^}]*max-height:\s*calc\(1\.35em \* 2\);/,
  );

  const homeCss = read("components/HomepageV5.module.css");
  assert.match(
    homeCss,
    /\.newInGrid\s+:global\(\.product\s+\.meta\)\s*\{[\s\S]*?justify-content:\s*flex-start;/,
    "Homepage New In card meta aligns from top so prices align horizontally regardless of swatches",
  );
  assert.match(
    homeCss,
    /\.newInGrid\s+:global\(\.product\s+\.pname\)\s*\{[^}]*-webkit-line-clamp:\s*2;[^}]*overflow-wrap:\s*anywhere;[^}]*min-height:\s*2\.7em;[^}]*max-height:\s*2\.7em;/,
  );

  const recCss = read("components/ProductRecommendations.module.css");
  assert.match(
    recCss,
    /\.name\s*\{[\s\S]*?min-height:\s*2\.7em;[\s\S]*?max-height:\s*2\.7em;[\s\S]*?overflow-wrap:\s*anywhere;[\s\S]*?-webkit-line-clamp:\s*2;/,
  );

  // Full product title text must never be truncated in JS/HTML
  const card = read("components/ProductCard.tsx");
  const rec = read("components/ProductRecommendations.tsx");
  assert.doesNotMatch(card + rec, /product\.name\.slice|product\.name\.substring|item\.name\.slice|item\.name\.substring/);
});

test("V5.2.5 keeps mobile Customer Feedback Trustpilot entries on one horizontal row without altering Footer or PC copy", () => {
  const tp = read("components/TrustpilotReviewEntry.tsx");
  assert.match(tp, /feedback-trustpilot-link-desktop">Read our reviews on Trustpilot<\/span>/);
  assert.match(tp, /feedback-trustpilot-link-mobile"[^>]*>Read our reviews<\/span>/);
  assert.match(tp, /feedback-trustpilot-link-compact"[^>]*>Read reviews<\/span>/);
  // Footer branch remains completely untouched with full label
  assert.match(tp, /className="footer-trustpilot-link"[\s\S]*?Read our reviews on Trustpilot/);

  const homeCss = read("components/HomepageV5.module.css");
  assert.match(
    homeCss,
    /@media\s*\(max-width:\s*860px\)[\s\S]*?\.feedbackTrustpilotWrap\s*\{\s*width:\s*100%;\s*\}[\s\S]*?\.feedbackTrustpilotWrap\s+:global\(\.feedback-trustpilot\)\s*\{[\s\S]*?flex-wrap:\s*nowrap;[\s\S]*?justify-content:\s*space-between;/,
  );
  assert.match(homeCss, /@media\s*\(max-width:\s*350px\)[\s\S]*?feedback-trustpilot-link-compact/);
  assert.doesNotMatch(homeCss, /feedbackTrustpilotWrap[\s\S]{0,600}transform:\s*scale/);
});
