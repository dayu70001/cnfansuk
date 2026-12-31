import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("V5.2.2 PC Homepage Hero removes 16px top padding root cause without negative margins or global section edits", () => {
  const heroCss = read("components/HomepageV5.module.css");
  assert.match(heroCss, /\.heroSection\s*\{\s*padding:\s*0;\s*background:\s*var\(--v5-bg\);\s*\}/);
  assert.match(heroCss, /\.heroSplit\s*\{[^}]*border:\s*1px solid var\(--v5-line\);\s*border-top:\s*0;/s);
  assert.doesNotMatch(heroCss, /\.heroSection\s*\{[^}]*margin-top:\s*-/s);
  // Hero -> Shop by category rhythm preserved (40px PC / 28px Mobile)
  assert.match(heroCss, /\.homeRoot :global\(#categories\)\s*\{\s*padding:\s*40px 0 0;/);
  assert.match(heroCss, /@media\s*\(max-width:\s*860px\)[\s\S]*?\.homeRoot :global\(#categories\)\s*\{\s*padding:\s*28px 0 0;/);
});

test("V5.2.2 FloatingContact lazy-loads FloatingSupportPanel and preserves avoidance & exclusions", () => {
  const trigger = read("components/FloatingContact.tsx");
  // Dynamic import so closed state ships zero knowledge-base JS
  assert.match(trigger, /import dynamic from "next\/dynamic"/);
  assert.match(trigger, /import\("\.\/FloatingSupportPanel"\)/);
  assert.doesNotMatch(trigger, /customerSupportKnowledge|customerSupportMatcher/);
  // Preserves avoidance + excluded paths
  assert.match(trigger, /computeFloatingTriggerZone/);
  assert.match(trigger, /rectsOverlapWithMargin/);
  assert.match(trigger, /"\/checkout"/);
  assert.match(trigger, /"\/admin"/);
  assert.match(trigger, /"\/order-success"/);
});

test("V5.2.2 FloatingSupportPanel implements conversational chat, safe rendering, session persistence, IME guard and prefetch=false", () => {
  const panel = read("components/FloatingSupportPanel.tsx");
  const css = read("components/FloatingContact.module.css");

  // 6 quick questions rendered from QUICK_QUESTION_ITEMS
  assert.match(panel, /QUICK_QUESTION_ITEMS/);
  // Conversational bubbles + collapse initial state
  assert.match(panel, /data-chat-mode=\{inConversation \? "conversation" : "initial"\}/);
  assert.match(panel, /data-chat-msg="user"/);
  assert.match(panel, /data-chat-msg="assistant"/);
  // Utility controls during conversation
  assert.match(panel, /Quick questions/);
  assert.match(panel, /Contact us/);
  assert.match(panel, /Clear chat/);
  // IME guard + Shift+Enter + max 500 chars
  assert.match(panel, /onCompositionStart/);
  assert.match(panel, /isComposing/);
  assert.match(panel, /MAX_INPUT_CHARS = 500/);
  assert.match(panel, /MAX_MESSAGES = 30/);
  // Safe rendering & zero external API/SDK calls
  assert.doesNotMatch(panel, /dangerouslySetInnerHTML|fetch\(|WebSocket|setInterval|openai|deepseek|anthropic/i);
  // All Next.js Links inside chat disable prefetch
  const linkMatches = panel.match(/<Link\b[\s\S]*?>/g) || [];
  assert.ok(linkMatches.length >= 1, "Expected at least one <Link> inside FloatingSupportPanel");
  for (const tag of linkMatches) {
    assert.match(tag, /prefetch=\{false\}/, `Chat link must disable prefetch: ${tag}`);
  }
  // Mobile font-size >= 16px prevents iOS auto-zoom
  assert.match(css, /@media\s*\(max-width:\s*860px\)[\s\S]*?\.composerInput\s*\{[^}]*font-size:\s*16px;/s);
  // VisualViewport handling for mobile virtual keyboard
  assert.match(panel, /window\.visualViewport/);
});
