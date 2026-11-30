import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const selector = fs.readFileSync(path.join(root, "components/CheckoutCountrySelector.tsx"), "utf8");
const flow = fs.readFileSync(path.join(root, "components/CheckoutFlow.tsx"), "utf8");
const css = fs.readFileSync(path.join(root, "app/globals.css"), "utf8");
const deliveryStep = flow.slice(flow.indexOf("function DeliveryStep("), flow.indexOf("function PaymentStep("));
const quoteEffect = flow.slice(
  flow.indexOf('useEffect(() => {\n    if (!hydrated || !cartRestored || !currencyReady || step !== "delivery"'),
  flow.indexOf("useEffect(() => {\n    if (!hydrated || !checkoutSessionId"),
);
const carrierSelectHandler = flow.slice(
  flow.indexOf("onSelect={(methodId) => {"),
  flow.indexOf("onBack={() => {", flow.indexOf("onSelect={(methodId) => {")),
);

test("country scrolling is list-local and only keyboard navigation adjusts scroll position", () => {
  assert.doesNotMatch(selector, /scrollIntoView|onMouseMove=/);
  assert.match(selector, /keyboardScrollPendingRef\.current = true/);
  assert.match(selector, /if \(!open \|\| !activeOptionId \|\| !keyboardScrollPendingRef\.current\) return/);
  assert.match(selector, /listbox\.scrollTop -= visibleTop - optionRect\.top/);
  assert.match(selector, /listbox\.scrollTop \+= optionRect\.bottom - visibleBottom/);
  assert.match(selector, /listboxRef\.current\.scrollTop = 0/);
  assert.match(selector, /focus\(\{ preventScroll: true \}\)/);
  assert.match(css, /\.checkout-country-options\s*\{[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior-y:\s*contain;[^}]*touch-action:\s*pan-y;/s);
  assert.match(css, /\.checkout-country-option:hover\s*\{/);
});

test("carrier selection preserves the existing mounted checkout and quote fallback", () => {
  assert.match(deliveryStep, /key=\{option\.id\}/);
  assert.match(flow, /<DeliveryStep\s+key=\{shipping\.countryCode\}/);
  assert.match(carrierSelectHandler, /setShippingMethodId\(methodId\);\s*setQuoteState\(null\);/);
  assert.doesNotMatch(carrierSelectHandler, /setLastConfirmedPricingQuote\(null\)|scrollCheckoutToTop|router\.|window\./);
  assert.match(flow, /const lastQuoteForCurrentCart = lastConfirmedPricingQuote\?\.scopeKey === quoteScopeKey\s*\? lastConfirmedPricingQuote\.quote/);
  assert.match(flow, /const subtotal = activeQuote\?\.subtotal \?\? lastQuoteForCurrentCart\?\.subtotal \?\? localSubtotal/);
  assert.match(flow, /const summaryLineTotals = order[\s\S]*?activeQuote \?\? lastQuoteForCurrentCart/);
});

test("normal quote refresh is silent, failures remain visible, and stale quotes cannot be submitted", () => {
  assert.doesNotMatch(deliveryStep, /Verifying delivery|Checking delivery|Validating delivery|Confirming delivery|Updating quote|Selected delivery and total confirmed|checkout-quote-status/);
  assert.match(deliveryStep, /\{quoteError \? \(/);
  assert.match(deliveryStep, /className="checkout-quote-error" role="alert"/);
  assert.match(deliveryStep, /canRetryQuote \? <button[^>]*onClick=\{onRetryQuote\}>Try again/);
  assert.match(quoteEffect, /const controller = new AbortController\(\)/);
  assert.match(quoteEffect, /if \(!active \|\| controller\.signal\.aborted\) return/);
  assert.match(quoteEffect, /controller\.abort\(\)/);
  assert.match(quoteEffect, /result\.quote\.shippingMethodId !== shippingMethodId/);
  assert.match(deliveryStep, /disabled=\{submitting \|\| !quoteReady\}/);
  const submitOrder = flow.slice(flow.indexOf("async function confirmOrder()"), flow.indexOf("function goToCompleted("));
  assert.match(submitOrder, /if \(!quoteReady \|\| !activeQuote\) return/);
  assert.match(submitOrder, /expectedQuote: activeQuote/);
});
