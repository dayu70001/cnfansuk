import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const flow = fs.readFileSync(path.join(root, "components/CheckoutFlow.tsx"), "utf8");
const shipping = fs.readFileSync(path.join(root, "lib/shipping.ts"), "utf8");
const css = fs.readFileSync(path.join(root, "app/globals.css"), "utf8");
const deliveryStep = flow.slice(flow.indexOf("function DeliveryStep("), flow.indexOf("function PaymentStep("));

test("delivery service descriptions use Standard delivery except for Express delivery", () => {
  assert.doesNotMatch(shipping, /serviceType: "Alternative delivery"|serviceType: "Priority delivery"/);
  assert.match(shipping, /serviceType: "Standard delivery", currency: "GBP", price: 10/);
  assert.match(shipping, /serviceType: "Standard delivery", currency: "EUR", price: 10/);
  assert.match(shipping, /serviceType: "Standard delivery", currency: "EUR", price: 15/);
  assert.match(shipping, /serviceType: "Standard delivery", currency: "USD", price: 12/);
  assert.match(shipping, /serviceType: "Express delivery", currency: "GBP", price: 35/);
  assert.match(shipping, /serviceType: "Express delivery", currency: "EUR", price: 40/);
  assert.match(shipping, /serviceType: "Express delivery", currency: "USD", price: 45/);
  assert.doesNotMatch(flow, /currencySymbols\[currency\]\}180/);
  assert.match(flow, /getFreeShippingThreshold\(currency\)/);
});

test("recommended label stays independent from customer selection and is green", () => {
  assert.match(deliveryStep, /option\.recommended\s*\?\s*<span className="ship-recommended">Recommended<\/span>/);
  assert.match(css, /\.ship-recommended\s*\{[^}]*color:\s*#16803c/s);
  assert.match(deliveryStep, /We&apos;ve recommended a delivery service based on your shipping address\./);
});

test("normal quote verification is silent while error recovery and submit safeguards remain", () => {
  assert.doesNotMatch(deliveryStep, /Selected delivery and total confirmed\./);
  assert.doesNotMatch(deliveryStep, /className="checkout-review"/);
  assert.doesNotMatch(deliveryStep, /Verifying delivery|Checking delivery|Validating delivery|Confirming delivery|Updating quote|Amounts are estimates|checkout-quote-status|quoteStatusText/);
  assert.match(deliveryStep, /className="checkout-quote-error" role="alert"/);
  assert.match(deliveryStep, /onRetryQuote/);
  assert.match(deliveryStep, /disabled=\{submitting \|\| !quoteReady\}/);
  assert.match(flow, /if \(submitLock\.current \|\| creatingOrder \|\| order \|\| !checkoutSessionId\) return/);
});

test("delivery policy copy is currency-aware and remains stable while a quote is refreshed", () => {
  assert.match(deliveryStep, /All prices are shown in \{currency\}\./);
  assert.match(deliveryStep, /Free standard delivery on orders of \{currencyThresholdLabel\(eligibilityCurrency\)\} or more\./);
  assert.match(deliveryStep, /Your order qualifies for free standard delivery\./);
  assert.match(deliveryStep, /const freeStandardDeliveryAvailable = hasFreeShipping\(eligibilitySubtotal, eligibilityCurrency\)/);
  assert.match(css, /\.checkout-free-standard-note\s*\{[^}]*color:\s*#16803c/s);
  assert.doesNotMatch(deliveryStep, /Checkout totals are shown in|Free standard delivery eligibility uses/);
  assert.match(flow, /All prices are shown in \{currency\}\./);
  assert.doesNotMatch(flow, /Order totals are shown in|Checkout totals are shown in|Free standard delivery eligibility uses/);
  assert.match(flow, /Free standard delivery on orders of \{currencyThresholdLabel\(eligibilityCurrency\)\} or more\./);
  assert.match(css, /\.checkout-country-panel\s*\{[\s\S]*?max-height:\s*min\(320px,/);
});
