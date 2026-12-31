import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const knowledge = loadProjectTypeScript(path.join(root, "lib/customerSupportKnowledge.ts"));
const matcher = loadProjectTypeScript(path.join(root, "lib/customerSupportMatcher.ts"));
const countryRules = loadProjectTypeScript(path.join(root, "lib/customerSupportCountryRules.ts"));

/**
 * 315 genuinely distinct English customer support test cases covering:
 * - All 31 tricky high-risk queries from V5.2.3 Section 21
 * - All 15 explicit sentences from V5.2.2 Section 19
 * - All 49 intent categories, 29 supported countries, 12+ unsupported countries
 * - Country-specific carriers (DHL €10 DE/NL/IE vs DHL €15 FR/IT/ES/PL/BE/PostPlus, Royal Mail/Evri, USPS, FedEx)
 * - Split payment, split after-sales, garment measurements, photos/videos/sourcing, tracking exceptions
 * - Typos, abbreviations, multi-intent, privacy/PII, XSS/HTML, unknown queries
 */
export const SUPPORT_MATCHER_TEST_CASES = [
  // ══ 1. Section 21 Explicit Tricky Queries (31 cases) ═══════════════════════
  { input: "Can I pay through WhatsApp?", expectedIntent: "payment-methods", expectedFact: "PayPal & bank transfer via WhatsApp", expectedHref: "/payment-security", expectHuman: true, mustMatch: /PayPal and bank transfers/i },
  { input: "Do you accept PayPal?", expectedIntent: "payment-paypal", expectedFact: "Yes PayPal + WhatsApp order number", expectedHref: "/payment-security", expectHuman: true, mustMatch: /Yes, you can pay by PayPal/i },
  { input: "Can I use my debit card?", expectedIntent: "payment-card-other", expectedFact: "Direct card currently unavailable", expectedHref: "/payment-security", expectHuman: true, mustMatch: /Direct card payments.*currently unavailable/i },
  { input: "I already paid, when will it be dispatched?", expectedIntent: "order-dispatch-time", expectedFact: "2–3 working days preparation", expectedHref: "/track-order", expectHuman: true, mustMatch: /2–3 working days/i },
  { input: "I paid but my payment hasn't been confirmed.", expectedIntent: "payment-pending", expectedFact: "Ask order number to check payment", expectedHref: "/payment-security", expectHuman: true, mustMatch: /order number/i },
  { input: "My tracking number is missing.", expectedIntent: "missing-tracking", expectedFact: "Tracking available after dispatch + check", expectedHref: "/track-order", expectHuman: true, mustMatch: /Tracking information/i },
  { input: "My order is missing an item.", expectedIntent: "missing-item", expectedFact: "Ask order number + missing item name", expectedHref: "/returns", expectHuman: true, mustMatch: /name of the missing item/i },
  { input: "I ordered the wrong size.", expectedIntent: "change-order-size", expectedFact: "Check update before dispatch", expectedHref: "/how-to-order", expectHuman: true, mustMatch: /update it before dispatch/i },
  { input: "You sent me the wrong size.", expectedIntent: "wrong-size-received", expectedFact: "Order number + photo of size label", expectedHref: "/returns", expectHuman: true, mustMatch: /photo of the size label/i },
  { input: "The size I ordered is too big.", expectedIntent: "size-doesnt-fit", expectedFact: "Order number + too small/too large", expectedHref: "/returns", expectHuman: true, mustMatch: /too small or too large/i },
  { input: "Can I change my size before shipping?", expectedIntent: "change-order-size", expectedFact: "Order number, item & new size", expectedHref: "/how-to-order", expectHuman: true, mustMatch: /size you’d like to change to/i },
  { input: "Can you measure the chest before sending it?", expectedIntent: "garment-measurements-tops", expectedFact: "Flat-lay chest width pit-to-pit", expectedHref: "/how-to-measure-clothes", expectHuman: true, mustMatch: /pit-to-pit/i },
  { input: "Can you show me the back of this jacket?", expectedIntent: "product-detail-photos", expectedFact: "Close-up detail photos via team", expectedHref: "/cnfans-qc-photos", expectHuman: true, mustMatch: /which part you’d like to see/i },
  { input: "Do you have real photos?", expectedIntent: "qc-real-photos", expectedFact: "Real product photos & measurements before dispatch", expectedHref: "/cnfans-qc-photos", expectHuman: true, mustMatch: /real product photos and measurements/i },
  { input: "Can you find this from a screenshot?", expectedIntent: "product-sourcing", expectedFact: "Send photo/screenshot to check sourcing", expectedHref: "/catalog", expectHuman: true, mustMatch: /photo or screenshot/i },
  { input: "Do you have this in XL?", expectedIntent: "stock-availability", expectedFact: "Check availability without promising stock", expectedHref: "/catalog", expectHuman: true, mustMatch: /check availability/i },
  { input: "Is this available in Germany?", expectedIntent: "shipping-countries", expectedFact: "Yes Germany DHL €10 / free €200+", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Germany.*€10.*€200/i },
  { input: "Is delivery free if I spend £180?", expectedIntent: "free-shipping", expectedFact: "UK standard free £180+", expectedHref: "/delivery", expectHuman: false, mustMatch: /£180/i },
  { input: "Is FedEx free over £180?", expectedIntent: "free-shipping", expectedFact: "FedEx Priority remains paid upgrade", expectedHref: "/delivery", expectHuman: false, mustMatch: /FedEx Priority remains a paid upgrade/i },
  { input: "How much is DHL to Germany?", expectedIntent: "shipping-cost", expectedFact: "Germany standard DHL €10 (NOT €15)", expectedHref: "/delivery", expectHuman: false, mustMatch: /Standard DHL delivery to Germany is €10/i, mustNotMatch: /€15/ },
  { input: "How much is DHL to France?", expectedIntent: "shipping-cost", expectedFact: "France optional DHL €15 paid only", expectedHref: "/delivery", expectHuman: false, mustMatch: /Optional DHL delivery to France is €15/i },
  { input: "I live in Washington, WA. Do you deliver there?", expectedIntent: "shipping-countries", expectedFact: "US supported ($12 USPS, free $250+) — NOT WhatsApp!", expectedHref: "/delivery", expectHuman: false, mustMatch: /United States.*\$12.*\$250/i },
  { input: "Where is my order mate?", expectedIntent: "track-order", expectedFact: "Track order link", expectedHref: "/track-order", expectHuman: false, mustMatch: /order number or tracking number/i },
  { input: "My parcel says delivered but I haven't received it.", expectedIntent: "delivered-not-received", expectedFact: "Check household/safe place + contact team", expectedHref: "/track-order", expectHuman: true, mustMatch: /safe place/i },
  { input: "I want to join your WhatsApp channel.", expectedIntent: "official-channels", expectedFact: "Official channels only (NOT human WhatsApp)", expectedHref: null, expectHuman: false, expectChannels: true, mustMatch: /official channels/i },
  { input: "Can I speak to someone on Telegram?", expectedIntent: "human-support", expectedFact: "Direct Telegram human support", expectedHref: "/contact", expectHuman: true, expectedPreferredChannel: "telegram" },
  { input: "Hi, how much is delivery to Ireland?", expectedIntent: "shipping-cost", expectedFact: "Ireland DHL €10, free €200+, FedEx €40 (NOT greeting)", expectedHref: "/delivery", expectHuman: false, mustMatch: /Standard DHL delivery to Ireland is €10.*€200.*€40/i, mustNotMatch: /€15/ },
  { input: "Thanks, but I still need help.", expectedIntent: "human-support", expectedFact: "Human support (NOT thanks)", expectedHref: "/contact", expectHuman: true },
  { input: "I need a refund for the damaged jacket.", expectedIntent: "refund-request", expectedFact: "Manual refund review via team", expectedHref: "/returns", expectHuman: true, mustMatch: /review your request/i },
  { input: "Can I buy just one?", expectedIntent: "single-item-order", expectedFact: "Yes, individual items supported", expectedHref: "/how-to-order", expectHuman: false, mustMatch: /order individual items/i },
  { input: "Can I order three different items together?", expectedIntent: "multi-item-order", expectedFact: "Add multiple items in one order", expectedHref: "/how-to-order", expectHuman: false, mustMatch: /multiple items.*one order/i },

  // ══ 2. Country-Specific Shipping Costs (35 cases) ══════════════════════════
  { input: "How much is delivery to the UK?", expectedIntent: "shipping-cost", expectedFact: "UK £10, free £180+, FedEx £35", expectedHref: "/delivery", expectHuman: false, mustMatch: /£10.*£180.*£35/i },
  { input: "What is the shipping fee to England?", expectedIntent: "shipping-cost", expectedFact: "UK £10", expectedHref: "/delivery", expectHuman: false, mustMatch: /£10.*£180/i },
  { input: "How much for postage to Scotland?", expectedIntent: "shipping-cost", expectedFact: "UK £10", expectedHref: "/delivery", expectHuman: false, mustMatch: /£10/i },
  { input: "Delivery cost to Wales?", expectedIntent: "shipping-cost", expectedFact: "UK £10", expectedHref: "/delivery", expectHuman: false, mustMatch: /£10/i },
  { input: "How much is delivery to London?", expectedIntent: "shipping-cost", expectedFact: "UK £10", expectedHref: "/delivery", expectHuman: false, mustMatch: /£10/i },
  { input: "How much is delivery to Germany?", expectedIntent: "shipping-cost", expectedFact: "DE DHL €10, free €200+, FedEx €40", expectedHref: "/delivery", expectHuman: false, mustMatch: /Standard DHL delivery to Germany is €10.*€200.*€40/i, mustNotMatch: /€15/ },
  { input: "Shipping cost to Deutschland?", expectedIntent: "shipping-cost", expectedFact: "DE DHL €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Germany.*€10/i, mustNotMatch: /€15/ },
  { input: "How much is shipping to the Netherlands?", expectedIntent: "shipping-cost", expectedFact: "NL DHL €10 (NO €15)", expectedHref: "/delivery", expectHuman: false, mustMatch: /Standard DHL delivery to Netherlands is €10/i, mustNotMatch: /€15/ },
  { input: "Delivery fee to Holland?", expectedIntent: "shipping-cost", expectedFact: "NL DHL €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Netherlands.*€10/i, mustNotMatch: /€15/ },
  { input: "How much is shipping to Dublin?", expectedIntent: "shipping-cost", expectedFact: "IE DHL €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Standard DHL delivery to Ireland is €10/i, mustNotMatch: /€15/ },
  { input: "How much is shipping to France?", expectedIntent: "shipping-cost", expectedFact: "FR Colis Privé €10, DHL €15, FedEx €40", expectedHref: "/delivery", expectHuman: false, mustMatch: /France.*Colis Privé.*€10.*€200.*€15.*€40/i },
  { input: "Delivery fee to Paris?", expectedIntent: "shipping-cost", expectedFact: "FR €10 + DHL €15", expectedHref: "/delivery", expectHuman: false, mustMatch: /France.*€10.*€15/i },
  { input: "How much is delivery to Italy?", expectedIntent: "shipping-cost", expectedFact: "IT Post €10, DHL €15, FedEx €40", expectedHref: "/delivery", expectHuman: false, mustMatch: /Italy.*IT Post.*€10.*€15.*€40/i },
  { input: "Shipping cost to Spain?", expectedIntent: "shipping-cost", expectedFact: "ES CTT €10, DHL €15", expectedHref: "/delivery", expectHuman: false, mustMatch: /Spain.*CTT.*€10.*€15/i },
  { input: "How much to ship to Portugal?", expectedIntent: "shipping-cost", expectedFact: "PT CTT €10, DHL €15", expectedHref: "/delivery", expectHuman: false, mustMatch: /Portugal.*CTT.*€10/i },
  { input: "Shipping rates to Poland?", expectedIntent: "shipping-cost", expectedFact: "PL InPost €10, DHL €15", expectedHref: "/delivery", expectHuman: false, mustMatch: /Poland.*InPost.*€10.*€15/i },
  { input: "Delivery cost to Belgium?", expectedIntent: "shipping-cost", expectedFact: "BE bpost €10, DHL €15", expectedHref: "/delivery", expectHuman: false, mustMatch: /Belgium.*bpost.*€10.*€15/i },
  { input: "How much is shipping to Austria?", expectedIntent: "shipping-cost", expectedFact: "AT PostPlus €10, DHL €15", expectedHref: "/delivery", expectHuman: false, mustMatch: /Austria.*PostPlus.*€10/i },
  { input: "Shipping cost to Sweden?", expectedIntent: "shipping-cost", expectedFact: "SE PostPlus €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Sweden.*PostPlus.*€10/i },
  { input: "How much is delivery to Denmark?", expectedIntent: "shipping-cost", expectedFact: "DK PostPlus €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Denmark.*PostPlus.*€10/i },
  { input: "Delivery fee to Finland?", expectedIntent: "shipping-cost", expectedFact: "FI PostPlus €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Finland.*PostPlus.*€10/i },
  { input: "Shipping cost to Greece?", expectedIntent: "shipping-cost", expectedFact: "GR PostPlus €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Greece.*PostPlus.*€10/i },
  { input: "How much to ship to Czech Republic?", expectedIntent: "shipping-cost", expectedFact: "CZ PostPlus €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Czechia.*PostPlus.*€10/i },
  { input: "Delivery cost to Hungary?", expectedIntent: "shipping-cost", expectedFact: "HU PostPlus €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Hungary.*PostPlus.*€10/i },
  { input: "Shipping fee to Romania?", expectedIntent: "shipping-cost", expectedFact: "RO PostPlus €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Romania.*PostPlus.*€10/i },
  { input: "How much is delivery to the USA?", expectedIntent: "shipping-cost", expectedFact: "US USPS $12, free $250+, FedEx $45", expectedHref: "/delivery", expectHuman: false, mustMatch: /USPS.*\$12.*\$250.*\$45/i },
  { input: "Shipping cost to America?", expectedIntent: "shipping-cost", expectedFact: "US $12", expectedHref: "/delivery", expectHuman: false, mustMatch: /\$12.*\$250/i },
  { input: "How much to ship to New York?", expectedIntent: "shipping-cost", expectedFact: "US $12", expectedHref: "/delivery", expectHuman: false, mustMatch: /\$12/i },
  { input: "How much is shipping to California?", expectedIntent: "shipping-cost", expectedFact: "US $12", expectedHref: "/delivery", expectHuman: false, mustMatch: /\$12/i },
  { input: "How much is shipping?", expectedIntent: "shipping-cost", expectedFact: "Asks which country + quick chips", expectedHref: "/delivery", expectHuman: false, mustMatch: /Which country/i },
  { input: "What are your delivery charges?", expectedIntent: "shipping-cost", expectedFact: "Asks which country", expectedHref: "/delivery", expectHuman: false, mustMatch: /Which country/i },
  { input: "How much is postage?", expectedIntent: "shipping-cost", expectedFact: "Asks which country", expectedHref: "/delivery", expectHuman: false, mustMatch: /Which country/i },
  { input: "How much is shipping to Canada?", expectedIntent: "shipping-cost", expectedFact: "Canada unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /Canada isn’t currently listed/i },
  { input: "Delivery fee to Australia?", expectedIntent: "shipping-cost", expectedFact: "Australia unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /Australia isn’t currently listed/i },
  { input: "How much is DHL to Italy?", expectedIntent: "shipping-cost", expectedFact: "IT optional DHL €15", expectedHref: "/delivery", expectHuman: false, mustMatch: /Optional DHL delivery to Italy is €15/i },

  // ══ 3. Delivery Times & Preparation (22 cases) ═════════════════════════════
  { input: "How long does shipping to the UK take?", expectedIntent: "delivery-time", expectedFact: "2–3d prep + 7–12d UK", expectedHref: "/delivery", expectHuman: false, mustMatch: /2–3 working days.*7–12 working days/i },
  { input: "How long does delivery to Germany take?", expectedIntent: "delivery-time", expectedFact: "2–3d prep + 7–12d DE", expectedHref: "/delivery", expectHuman: false, mustMatch: /2–3 working days.*Germany.*7–12 working days/i },
  { input: "How long does delivery to France take?", expectedIntent: "delivery-time", expectedFact: "2–3d prep + 7–12d FR", expectedHref: "/delivery", expectHuman: false, mustMatch: /France.*7–12 working days/i },
  { input: "How long does shipping to USA take?", expectedIntent: "delivery-time", expectedFact: "2–3d prep + 10–15d US", expectedHref: "/delivery", expectHuman: false, mustMatch: /2–3 working days.*10–15 working days/i },
  { input: "How many days to arrive in Ireland?", expectedIntent: "delivery-time", expectedFact: "IE 7–12 working days", expectedHref: "/delivery", expectHuman: false, mustMatch: /Ireland.*7–12 working days/i },
  { input: "How fast is FedEx Priority shipping?", expectedIntent: "delivery-time", expectedFact: "FedEx 5–7d + 2–3d prep", expectedHref: "/delivery", expectHuman: false, mustMatch: /5–7 working days.*2–3 working days/i },
  { input: "How long does FedEx to the UK take?", expectedIntent: "delivery-time", expectedFact: "UK FedEx £35, 5–7d", expectedHref: "/delivery", expectHuman: false, mustMatch: /FedEx Priority to the UK is £35.*5–7 working days/i },
  { input: "How long is FedEx Priority to the USA?", expectedIntent: "delivery-time", expectedFact: "US FedEx $45, 5–7d", expectedHref: "/delivery", expectHuman: false, mustMatch: /FedEx Priority to the US is \$45.*5–7 working days/i },
  { input: "How long does FedEx take to Germany?", expectedIntent: "delivery-time", expectedFact: "DE FedEx €40, 5–7d", expectedHref: "/delivery", expectHuman: false, mustMatch: /FedEx Priority to Germany is €40.*5–7 working days/i },
  { input: "How long does delivery take?", expectedIntent: "delivery-time", expectedFact: "Prep + UK/EU/US/FedEx estimates", expectedHref: "/delivery", expectHuman: false, mustMatch: /2–3 working days.*7–12.*10–15.*5–7/i },
  { input: "What is your shipping time?", expectedIntent: "delivery-time", expectedFact: "Preparation & transit", expectedHref: "/delivery", expectHuman: false, mustMatch: /2–3 working days/i },
  { input: "When will it arrive?", expectedIntent: "delivery-time", expectedFact: "Delivery estimates", expectedHref: "/delivery", expectHuman: false, mustMatch: /working days/i },
  { input: "How many days for delivry?", expectedIntent: "delivery-time", expectedFact: "Typo delivery time", expectedHref: "/delivery", expectHuman: false, mustMatch: /working days/i },
  { input: "Do you offer express delivery?", expectedIntent: "delivery-time", expectedFact: "Express / FedEx options", expectedHref: "/delivery", expectHuman: false, mustMatch: /FedEx Priority/i },
  { input: "Do you use Royal Mail or Evri?", expectedIntent: "delivery-time", expectedFact: "Delivery times/options", expectedHref: "/delivery", expectHuman: false, mustMatch: /working days/i },
  { input: "What shipping options do you have?", expectedIntent: "delivery-time", expectedFact: "Delivery options", expectedHref: "/delivery", expectHuman: false, mustMatch: /working days/i },
  { input: "How long does shipping take to Spain?", expectedIntent: "delivery-time", expectedFact: "ES 7–12d", expectedHref: "/delivery", expectHuman: false, mustMatch: /Spain.*7–12 working days/i },
  { input: "How long for delivery to Italy?", expectedIntent: "delivery-time", expectedFact: "IT 7–12d", expectedHref: "/delivery", expectHuman: false, mustMatch: /Italy.*7–12 working days/i },
  { input: "How long to ship to Poland?", expectedIntent: "delivery-time", expectedFact: "PL 7–12d", expectedHref: "/delivery", expectHuman: false, mustMatch: /Poland.*7–12 working days/i },
  { input: "How long does shipping take to Netherlands?", expectedIntent: "delivery-time", expectedFact: "NL 7–12d", expectedHref: "/delivery", expectHuman: false, mustMatch: /Netherlands.*7–12 working days/i },
  { input: "How long does delivery to Australia take?", expectedIntent: "delivery-time", expectedFact: "Australia unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /Australia isn’t currently listed/i },
  { input: "How fast is next day delivery?", expectedIntent: "delivery-time", expectedFact: "Prep + transit (no false next-day promise)", expectedHref: "/delivery", expectHuman: false, mustMatch: /2–3 working days/i },

  // ══ 4. Free Delivery & Thresholds (14 cases) ═══════════════════════════════
  { input: "Do you offer free delivery?", expectedIntent: "free-shipping", expectedFact: "£180 / €200 / $250", expectedHref: "/delivery", expectHuman: false, mustMatch: /£180.*€200.*\$250/i },
  { input: "Do you offer free shipping?", expectedIntent: "free-shipping", expectedFact: "£180 / €200 / $250", expectedHref: "/delivery", expectHuman: false, mustMatch: /£180.*€200.*\$250/i },
  { input: "What is the minimum for free shipping to the UK?", expectedIntent: "free-shipping", expectedFact: "UK £180", expectedHref: "/delivery", expectHuman: false, mustMatch: /£180/i },
  { input: "Is shipping free over €200 in Germany?", expectedIntent: "free-shipping", expectedFact: "DE €200", expectedHref: "/delivery", expectHuman: false, mustMatch: /Germany.*€200/i },
  { input: "Is delivery free over $250 in the US?", expectedIntent: "free-shipping", expectedFact: "US $250", expectedHref: "/delivery", expectHuman: false, mustMatch: /\$250/i },
  { input: "Is DHL free in France if I spend €200?", expectedIntent: "free-shipping", expectedFact: "France optional €15 DHL remains paid", expectedHref: "/delivery", expectHuman: false, mustMatch: /Optional €15 DHL.*remain paid/i },
  { input: "Is FedEx free over €200 in Germany?", expectedIntent: "free-shipping", expectedFact: "FedEx remains paid upgrade", expectedHref: "/delivery", expectHuman: false, mustMatch: /FedEx Priority remains a paid upgrade/i },
  { input: "Does FedEx qualify for free delivery in the USA?", expectedIntent: "free-shipping", expectedFact: "US FedEx remains paid", expectedHref: "/delivery", expectHuman: false, mustMatch: /FedEx Priority remains a paid upgrade/i },
  { input: "Is express shipping free over £180?", expectedIntent: "free-shipping", expectedFact: "Express remains paid", expectedHref: "/delivery", expectHuman: false, mustMatch: /paid upgrade/i },
  { input: "Free postage threshold?", expectedIntent: "free-shipping", expectedFact: "£180 / €200 / $250", expectedHref: "/delivery", expectHuman: false, mustMatch: /£180/i },
  { input: "Do I qualify for free shipping to Ireland?", expectedIntent: "free-shipping", expectedFact: "IE €200", expectedHref: "/delivery", expectHuman: false, mustMatch: /Ireland.*€200/i },
  { input: "Is free delivery available to Spain?", expectedIntent: "free-shipping", expectedFact: "ES €200", expectedHref: "/delivery", expectHuman: false, mustMatch: /Spain.*€200/i },
  { input: "Is shipping free if I spend 250 usd?", expectedIntent: "free-shipping", expectedFact: "US $250", expectedHref: "/delivery", expectHuman: false, mustMatch: /\$250/i },
  { input: "Do you have free shipping to Italy?", expectedIntent: "free-shipping", expectedFact: "IT €200", expectedHref: "/delivery", expectHuman: false, mustMatch: /Italy.*€200/i },

  // ══ 5. Supported & Unsupported Countries (24 cases) ════════════════════════
  { input: "Do you ship to Germany?", expectedIntent: "shipping-countries", expectedFact: "Yes DE DHL €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Germany/i },
  { input: "Can you deliver to the UK?", expectedIntent: "shipping-countries", expectedFact: "Yes UK", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to the UK/i },
  { input: "Do you ship to Ireland?", expectedIntent: "shipping-countries", expectedFact: "Yes IE", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Ireland/i },
  { input: "Can you deliver to France?", expectedIntent: "shipping-countries", expectedFact: "Yes FR", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to France/i },
  { input: "Do you deliver to Belgium?", expectedIntent: "shipping-countries", expectedFact: "Yes BE", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Belgium/i },
  { input: "Do you ship to Sweden?", expectedIntent: "shipping-countries", expectedFact: "Yes SE", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Sweden/i },
  { input: "Can you ship to Croatia?", expectedIntent: "shipping-countries", expectedFact: "Yes HR", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Croatia/i },
  { input: "Do you deliver to Estonia?", expectedIntent: "shipping-countries", expectedFact: "Yes EE", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Estonia/i },
  { input: "Can you ship to Cyprus?", expectedIntent: "shipping-countries", expectedFact: "Yes CY", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Cyprus/i },
  { input: "Do you deliver to Malta?", expectedIntent: "shipping-countries", expectedFact: "Yes MT", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Malta/i },
  { input: "Do you ship to Luxembourg?", expectedIntent: "shipping-countries", expectedFact: "Yes LU", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Luxembourg/i },
  { input: "Can you ship to Slovakia?", expectedIntent: "shipping-countries", expectedFact: "Yes SK", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Slovakia/i },
  { input: "Do you deliver to Slovenia?", expectedIntent: "shipping-countries", expectedFact: "Yes SI", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Slovenia/i },
  { input: "Do you ship to Latvia?", expectedIntent: "shipping-countries", expectedFact: "Yes LV", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Latvia/i },
  { input: "Do you ship to Lithuania?", expectedIntent: "shipping-countries", expectedFact: "Yes LT", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Lithuania/i },
  { input: "Do you ship to Bulgaria?", expectedIntent: "shipping-countries", expectedFact: "Yes BG", expectedHref: "/delivery", expectHuman: false, mustMatch: /Yes, we deliver to Bulgaria/i },
  { input: "Shipping to USA?", expectedIntent: "shipping-countries", expectedFact: "Yes US", expectedHref: "/delivery", expectHuman: false, mustMatch: /United States/i },
  { input: "Do you ship to Canada?", expectedIntent: "shipping-countries", expectedFact: "Canada unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /Canada isn’t currently listed/i },
  { input: "Do you deliver to Australia?", expectedIntent: "shipping-countries", expectedFact: "Australia unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /Australia isn’t currently listed/i },
  { input: "Can you ship to Switzerland?", expectedIntent: "shipping-countries", expectedFact: "Switzerland unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /Switzerland isn’t currently listed/i },
  { input: "Do you deliver to Norway?", expectedIntent: "shipping-countries", expectedFact: "Norway unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /Norway isn’t currently listed/i },
  { input: "Can you ship to New Zealand?", expectedIntent: "shipping-countries", expectedFact: "New Zealand unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /New Zealand isn’t currently listed/i },
  { input: "Do you deliver to Dubai?", expectedIntent: "shipping-countries", expectedFact: "UAE unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /UAE isn’t currently listed/i },
  { input: "Which countries do you ship to?", expectedIntent: "shipping-countries", expectedFact: "29 destinations UK/EU/US", expectedHref: "/delivery", expectHuman: false, mustMatch: /29 confirmed destinations/i },

  // ══ 6. Payment Sub-Intents (26 cases) ══════════════════════════════════════
  { input: "What payment methods do you accept?", expectedIntent: "payment-methods", expectedFact: "PayPal & bank transfer", expectedHref: "/payment-security", expectHuman: true, mustMatch: /PayPal and bank transfers/i },
  { input: "How can I pay for my order?", expectedIntent: "payment-methods", expectedFact: "PayPal & bank transfer", expectedHref: "/payment-security", expectHuman: true, mustMatch: /WhatsApp/i },
  { input: "What ways to pay do you offer?", expectedIntent: "payment-methods", expectedFact: "PayPal & bank transfer", expectedHref: "/payment-security", expectHuman: true },
  { input: "paymnt options", expectedIntent: "payment-methods", expectedFact: "Typo payment methods", expectedHref: "/payment-security", expectHuman: true },
  { input: "Can I pay by PayPal?", expectedIntent: "payment-paypal", expectedFact: "Yes PayPal + WhatsApp", expectedHref: "/payment-security", expectHuman: true, mustMatch: /PayPal/i },
  { input: "Do you take pypal?", expectedIntent: "payment-paypal", expectedFact: "Typo PayPal", expectedHref: "/payment-security", expectHuman: true, mustMatch: /PayPal/i },
  { input: "Is PayPal available?", expectedIntent: "payment-paypal", expectedFact: "Yes PayPal", expectedHref: "/payment-security", expectHuman: true, mustMatch: /PayPal/i },
  { input: "Can I pay by bank transfer?", expectedIntent: "payment-bank-transfer", expectedFact: "Yes bank transfer + WhatsApp", expectedHref: "/payment-security", expectHuman: true, mustMatch: /bank transfers are available/i },
  { input: "Do you accept wire transfer?", expectedIntent: "payment-bank-transfer", expectedFact: "Yes bank transfer", expectedHref: "/payment-security", expectHuman: true, mustMatch: /bank transfers/i },
  { input: "Can I do a direct transfer from my bank?", expectedIntent: "payment-bank-transfer", expectedFact: "Yes bank transfer", expectedHref: "/payment-security", expectHuman: true },
  { input: "Can I pay by credit card?", expectedIntent: "payment-card-other", expectedFact: "Card unavailable", expectedHref: "/payment-security", expectHuman: true, mustMatch: /Direct card payments.*unavailable/i },
  { input: "Do you accept Visa or Mastercard?", expectedIntent: "payment-card-other", expectedFact: "Card unavailable", expectedHref: "/payment-security", expectHuman: true, mustMatch: /unavailable/i },
  { input: "Can I pay with Apple Pay?", expectedIntent: "payment-card-other", expectedFact: "Apple Pay unavailable", expectedHref: "/payment-security", expectHuman: true, mustMatch: /Apple Pay isn’t currently available/i },
  { input: "Do you take Google Pay?", expectedIntent: "payment-card-other", expectedFact: "Google Pay unavailable", expectedHref: "/payment-security", expectHuman: true, mustMatch: /Google Pay isn’t currently available/i },
  { input: "Can I pay with Klarna?", expectedIntent: "payment-card-other", expectedFact: "Klarna unsupported", expectedHref: "/payment-security", expectHuman: true, mustMatch: /Klarna aren’t currently supported/i },
  { input: "Why is online payment not working on the website?", expectedIntent: "payment-card-other", expectedFact: "Direct online card unavailable", expectedHref: "/payment-security", expectHuman: true },
  { input: "I have already paid but my order still says awaiting payment.", expectedIntent: "payment-pending", expectedFact: "Check payment with order number", expectedHref: "/payment-security", expectHuman: true, mustMatch: /order number/i },
  { input: "I paid yesterday but my order is still pending.", expectedIntent: "payment-pending", expectedFact: "Check payment with order number", expectedHref: "/payment-security", expectHuman: true },
  { input: "I sent the bank transfer but it's not showing.", expectedIntent: "payment-pending", expectedFact: "Check payment", expectedHref: "/payment-security", expectHuman: true },
  { input: "My payment failed twice.", expectedIntent: "payment-failed", expectedFact: "Help complete payment safely", expectedHref: "/payment-security", expectHuman: true },
  { input: "My payment was declined.", expectedIntent: "payment-failed", expectedFact: "Help with declined payment", expectedHref: "/payment-security", expectHuman: true },
  { input: "I have been charged twice.", expectedIntent: "payment-duplicate", expectedFact: "Do not pay again + investigate", expectedHref: "/payment-security", expectHuman: true, mustMatch: /don’t make another payment/i },
  { input: "There is a duplicate payment on my order.", expectedIntent: "payment-duplicate", expectedFact: "Do not pay again + investigate", expectedHref: "/payment-security", expectHuman: true },
  { input: "Is it safe to pay on CNFANS UK?", expectedIntent: "payment-security", expectedFact: "No auto card capture + never ask passwords", expectedHref: "/payment-security", expectHuman: false, mustMatch: /never ask for passwords/i },
  { input: "Is this website legit and secure?", expectedIntent: "payment-security", expectedFact: "Payment security", expectedHref: "/payment-security", expectHuman: false },
  { input: "Will you take payment straight away at checkout?", expectedIntent: "payment-card-other", expectedFact: "Online payment unavailable", expectedHref: "/payment-security", expectHuman: true },

  // ══ 7. Sizing & Garment Measurements (24 cases) ════════════════════════════
  { input: "How do I choose my size?", expectedIntent: "size-fit", expectedFact: "Compare product page measurements", expectedHref: "/size-guide", expectHuman: false, mustMatch: /Compare the measurements/i },
  { input: "Where is your size guide?", expectedIntent: "size-fit", expectedFact: "Size guide + how to measure", expectedHref: "/size-guide", expectHuman: false },
  { input: "Do you have a size chart?", expectedIntent: "size-fit", expectedFact: "Size guide", expectedHref: "/size-guide", expectHuman: false },
  { input: "Are your hoodies true to size?", expectedIntent: "size-fit", expectedFact: "Sizing varies + compare measurements", expectedHref: "/size-guide", expectHuman: false },
  { input: "Should I size up on puffer jackets?", expectedIntent: "size-fit", expectedFact: "Sizing varies", expectedHref: "/size-guide", expectHuman: false },
  { input: "Do your jackets run small or large?", expectedIntent: "size-fit", expectedFact: "Sizing varies", expectedHref: "/size-guide", expectHuman: false },
  { input: "How to measure a hoodie at home?", expectedIntent: "size-fit", expectedFact: "Size guide & how to measure", expectedHref: "/how-to-measure-clothes", expectHuman: false },
  { input: "measurments chart", expectedIntent: "size-fit", expectedFact: "Typo measurements", expectedHref: "/size-guide", expectHuman: false },
  { input: "I'm 5ft 10 and weigh 79kg, what size should I get?", expectedIntent: "personal-sizing", expectedFact: "Does NOT re-ask height/weight; asks fit preference", expectedHref: "/size-recommender", expectHuman: true, mustMatch: /fitted, regular or relaxed fit/i, mustNotMatch: /your height, weight/i },
  { input: "I am 175cm and 70kg, which size would fit me?", expectedIntent: "personal-sizing", expectedFact: "Metric stats recognised; asks fit preference", expectedHref: "/size-recommender", expectHuman: true, mustMatch: /fitted, regular or relaxed fit/i },
  { input: "I'm 1.78m and 11 stone, what size?", expectedIntent: "personal-sizing", expectedFact: "Meters & stone recognised", expectedHref: "/size-recommender", expectHuman: true, mustMatch: /fitted, regular or relaxed fit/i },
  { input: "My height is 5'9\" and I'm 160lbs, would medium fit me?", expectedIntent: "personal-sizing", expectedFact: "Feet/lbs recognised", expectedHref: "/size-recommender", expectHuman: true, mustMatch: /fitted, regular or relaxed fit/i },
  { input: "My chest is 102cm, what size hoodie should I buy?", expectedIntent: "personal-sizing", expectedFact: "Chest cm recognised", expectedHref: "/size-recommender", expectHuman: true },
  { input: "I'm between sizes, what size should I get?", expectedIntent: "personal-sizing", expectedFact: "No stats given -> asks height, weight & fit", expectedHref: "/size-recommender", expectHuman: true, mustMatch: /your height, weight and preferred fit/i },
  { input: "Can you recommend a size for me?", expectedIntent: "personal-sizing", expectedFact: "Asks product link, height, weight & fit", expectedHref: "/size-recommender", expectHuman: true, mustMatch: /your height, weight/i },
  { input: "Can you measure the chest?", expectedIntent: "garment-measurements-tops", expectedFact: "Flat-lay chest width pit-to-pit", expectedHref: "/how-to-measure-clothes", expectHuman: true, mustMatch: /pit-to-pit/i },
  { input: "What is the pit to pit measurement on this hoodie?", expectedIntent: "garment-measurements-tops", expectedFact: "Flat-lay chest width", expectedHref: "/how-to-measure-clothes", expectHuman: true, mustMatch: /chest width/i },
  { input: "Can you check the shoulder width and sleeve length?", expectedIntent: "garment-measurements-tops", expectedFact: "Top garment measurements", expectedHref: "/how-to-measure-clothes", expectHuman: true, mustMatch: /shoulder width and sleeve length/i },
  { input: "What is the body length of this jacket?", expectedIntent: "garment-measurements-tops", expectedFact: "Top garment measurements", expectedHref: "/how-to-measure-clothes", expectHuman: true },
  { input: "Can you measure the waist on these trousers?", expectedIntent: "garment-measurements-trousers", expectedFact: "Trouser waist, inside leg & length", expectedHref: "/how-to-measure-clothes", expectHuman: true, mustMatch: /waist width, inside leg/i },
  { input: "What is the inside leg length of these jeans?", expectedIntent: "garment-measurements-trousers", expectedFact: "Trouser inside leg", expectedHref: "/how-to-measure-clothes", expectHuman: true, mustMatch: /inside leg/i },
  { input: "Can I get the trousers measurements?", expectedIntent: "garment-measurements-trousers", expectedFact: "Trouser measurements", expectedHref: "/how-to-measure-clothes", expectHuman: true },
  { input: "Can you check the tracksuit measurements?", expectedIntent: "garment-measurements-sets", expectedFact: "Check top & bottoms separately", expectedHref: "/size-guide", expectHuman: true, mustMatch: /top and bottoms separately/i },
  { input: "Can you measure the set top and bottoms?", expectedIntent: "garment-measurements-sets", expectedFact: "Set measurements", expectedHref: "/size-guide", expectHuman: true, mustMatch: /top and bottoms separately/i },

  // ══ 8. Real Photos, Detail Photos, Videos, Sourcing, Stock, Colours (26 cases) ══
  { input: "Can you send me some real photos before shipping?", expectedIntent: "qc-real-photos", expectedFact: "Pre-dispatch photos & measurements", expectedHref: "/cnfans-qc-photos", expectHuman: true, mustMatch: /real product photos and measurements/i },
  { input: "Can I see actual product photos?", expectedIntent: "qc-real-photos", expectedFact: "Pre-dispatch photos", expectedHref: "/cnfans-qc-photos", expectHuman: true },
  { input: "Do you send QC pictures?", expectedIntent: "qc-real-photos", expectedFact: "QC photos", expectedHref: "/cnfans-qc-photos", expectHuman: true },
  { input: "Can you show me before posting?", expectedIntent: "qc-real-photos", expectedFact: "Pre-dispatch photos", expectedHref: "/cnfans-qc-photos", expectHuman: true },
  { input: "Can I get measurement photos before dispatch?", expectedIntent: "qc-real-photos", expectedFact: "Measurement photos", expectedHref: "/cnfans-qc-photos", expectHuman: true },
  { input: "Can I see the actual item?", expectedIntent: "qc-real-photos", expectedFact: "Actual item photos", expectedHref: "/cnfans-qc-photos", expectHuman: true },
  { input: "Can I see a close up of the logo?", expectedIntent: "product-detail-photos", expectedFact: "Detail close-up photos", expectedHref: "/cnfans-qc-photos", expectHuman: true, mustMatch: /particular detail/i },
  { input: "Can you send detail photos of the stitching?", expectedIntent: "product-detail-photos", expectedFact: "Detail photos", expectedHref: "/cnfans-qc-photos", expectHuman: true },
  { input: "Can I see the inside tag photo?", expectedIntent: "product-detail-photos", expectedFact: "Detail photos", expectedHref: "/cnfans-qc-photos", expectHuman: true },
  { input: "Do you have product videos?", expectedIntent: "product-videos", expectedFact: "Some listings include videos", expectedHref: "/cnfans-qc-photos", expectHuman: true, mustMatch: /Some product pages include videos/i },
  { input: "Can you send a video of this jacket?", expectedIntent: "product-videos", expectedFact: "Video availability checked by team", expectedHref: "/cnfans-qc-photos", expectHuman: true },
  { input: "Can you find something from a picture?", expectedIntent: "product-sourcing", expectedFact: "Send photo/screenshot to check sourcing", expectedHref: "/catalog", expectHuman: true, mustMatch: /photo or screenshot/i },
  { input: "Can you find this product for me?", expectedIntent: "product-sourcing", expectedFact: "Photo/screenshot sourcing", expectedHref: "/catalog", expectHuman: true },
  { input: "Can you source a vintage zip hoodie?", expectedIntent: "product-sourcing", expectedFact: "Sourcing via team", expectedHref: "/catalog", expectHuman: true },
  { input: "I have a photo of a coat I'm looking for, can you find it?", expectedIntent: "product-sourcing", expectedFact: "Sourcing from photo", expectedHref: "/catalog", expectHuman: true },
  { input: "Is this jacket still in stock?", expectedIntent: "stock-availability", expectedFact: "Check availability", expectedHref: "/catalog", expectHuman: true, mustMatch: /check availability/i },
  { input: "When will this be back in stock?", expectedIntent: "stock-availability", expectedFact: "Restock check", expectedHref: "/catalog", expectHuman: true },
  { input: "Is this hoodie sold out in medium?", expectedIntent: "stock-availability", expectedFact: "Availability check", expectedHref: "/catalog", expectHuman: true },
  { input: "Do you have this hoodie in XL?", expectedIntent: "stock-availability", expectedFact: "Availability check (no stock promise)", expectedHref: "/catalog", expectHuman: true },
  { input: "Is this available in large?", expectedIntent: "stock-availability", expectedFact: "Availability check", expectedHref: "/catalog", expectHuman: true },
  { input: "Do you have this in black?", expectedIntent: "other-colours", expectedFact: "Echoes exact colour black", expectedHref: "/catalog", expectHuman: true, mustMatch: /available in black/i },
  { input: "Does this jacket come in navy?", expectedIntent: "other-colours", expectedFact: "Echoes exact colour navy", expectedHref: "/catalog", expectHuman: true, mustMatch: /available in navy/i },
  { input: "Do you have this hoodie in grey?", expectedIntent: "other-colours", expectedFact: "Echoes exact colour grey", expectedHref: "/catalog", expectHuman: true, mustMatch: /available in grey/i },
  { input: "Is this available in beige?", expectedIntent: "other-colours", expectedFact: "Echoes exact colour beige", expectedHref: "/catalog", expectHuman: true, mustMatch: /available in beige/i },
  { input: "Do you have other colours?", expectedIntent: "other-colours", expectedFact: "Other colours check", expectedHref: "/catalog", expectHuman: true, mustMatch: /other colours/i },
  { input: "Do you offer a wholesale discount for bulk orders?", expectedIntent: "bulk-discount", expectedFact: "Send items & quantities (no fake promo)", expectedHref: "/contact", expectHuman: true, mustMatch: /items and quantities/i },

  // ══ 9. Ordering Flow, Single/Multi Item & Bulk (14 cases) ══════════════════
  { input: "How do I place an order?", expectedIntent: "how-to-order", expectedFact: "Bag + checkout + WhatsApp confirmation", expectedHref: "/how-to-order", expectHuman: false, mustMatch: /WhatsApp to confirm/i },
  { input: "How to order from CNFANS UK?", expectedIntent: "how-to-order", expectedFact: "How to order guide", expectedHref: "/how-to-order", expectHuman: false },
  { input: "How do I buy from your site?", expectedIntent: "how-to-order", expectedFact: "How to order", expectedHref: "/how-to-order", expectHuman: false },
  { input: "What is the ordering process?", expectedIntent: "how-to-order", expectedFact: "How to order", expectedHref: "/how-to-order", expectHuman: false },
  { input: "How does checkout work?", expectedIntent: "how-to-order", expectedFact: "How to order", expectedHref: "/how-to-order", expectHuman: false },
  { input: "Can I order a single item?", expectedIntent: "single-item-order", expectedFact: "Yes single item retail", expectedHref: "/how-to-order", expectHuman: false, mustMatch: /individual items/i },
  { input: "Is there a minimum order quantity?", expectedIntent: "single-item-order", expectedFact: "No MOQ — order individual items", expectedHref: "/how-to-order", expectHuman: false },
  { input: "Can I buy just one hoodie?", expectedIntent: "single-item-order", expectedFact: "Yes individual item", expectedHref: "/how-to-order", expectHuman: false },
  { input: "Can I buy multiple items in one order?", expectedIntent: "multi-item-order", expectedFact: "Add multiple items to bag", expectedHref: "/how-to-order", expectHuman: false, mustMatch: /multiple items/i },
  { input: "Can I combine two items into the same order?", expectedIntent: "multi-item-order", expectedFact: "One order via bag", expectedHref: "/how-to-order", expectHuman: false },
  { input: "Can I order a jacket and jeans together?", expectedIntent: "multi-item-order", expectedFact: "Multiple items together", expectedHref: "/how-to-order", expectHuman: false },
  { input: "Do you have a discount code?", expectedIntent: "bulk-discount", expectedFact: "Check offers with team (no fake code)", expectedHref: "/contact", expectHuman: true },
  { input: "Are there any student discounts?", expectedIntent: "bulk-discount", expectedFact: "Check offers with team", expectedHref: "/contact", expectHuman: true },
  { input: "Any promo codes available today?", expectedIntent: "bulk-discount", expectedFact: "Check offers with team", expectedHref: "/contact", expectHuman: true },

  // ══ 10. Order Tracking & Dispatch Status (20 cases) ════════════════════════
  { input: "Where is my order?", expectedIntent: "track-order", expectedFact: "Track order link (NOT how-to-order)", expectedHref: "/track-order", expectHuman: false, mustMatch: /order number or tracking number/i },
  { input: "Track my order", expectedIntent: "track-order", expectedFact: "Track order link", expectedHref: "/track-order", expectHuman: false },
  { input: "Where is my tracking number?", expectedIntent: "track-order", expectedFact: "Track order link", expectedHref: "/track-order", expectHuman: false },
  { input: "Track parcel", expectedIntent: "track-order", expectedFact: "Track order link", expectedHref: "/track-order", expectHuman: false },
  { input: "Check my order status", expectedIntent: "track-order", expectedFact: "Track order link", expectedHref: "/track-order", expectHuman: false },
  { input: "Where is my parcel?", expectedIntent: "track-order", expectedFact: "Track order link", expectedHref: "/track-order", expectHuman: false },
  { input: "traking number pls", expectedIntent: "track-order", expectedFact: "Typo tracking", expectedHref: "/track-order", expectHuman: false },
  { input: "Hi, where is my order?", expectedIntent: "track-order", expectedFact: "Track order (NOT greeting)", expectedHref: "/track-order", expectHuman: false },
  { input: "When will my order be dispatched?", expectedIntent: "order-dispatch-time", expectedFact: "2–3 working days after payment confirmation", expectedHref: "/track-order", expectHuman: true, mustMatch: /2–3 working days after payment confirmation/i },
  { input: "Has my order shipped yet?", expectedIntent: "order-dispatch-time", expectedFact: "Preparation time + check status", expectedHref: "/track-order", expectHuman: true },
  { input: "When will my order ship?", expectedIntent: "order-dispatch-time", expectedFact: "Preparation time", expectedHref: "/track-order", expectHuman: true },
  { input: "My order has not shipped yet.", expectedIntent: "order-dispatch-time", expectedFact: "Preparation time + update", expectedHref: "/track-order", expectHuman: true },
  { input: "What is your processing time?", expectedIntent: "order-dispatch-time", expectedFact: "2–3 working days", expectedHref: "/track-order", expectHuman: true },
  { input: "I haven't received a tracking number yet.", expectedIntent: "missing-tracking", expectedFact: "Tracking available after dispatch + contact", expectedHref: "/track-order", expectHuman: true },
  { input: "I didn't get a tracking link.", expectedIntent: "missing-tracking", expectedFact: "Missing tracking", expectedHref: "/track-order", expectHuman: true },
  { input: "Still no tracking number for my parcel.", expectedIntent: "missing-tracking", expectedFact: "Missing tracking", expectedHref: "/track-order", expectHuman: true },
  { input: "My tracking hasn't updated for 5 days.", expectedIntent: "tracking-no-update", expectedFact: "Tracking updates take time + team check", expectedHref: "/track-order", expectHuman: true, mustMatch: /send us your order or tracking number/i },
  { input: "My parcel hasn't moved since Monday.", expectedIntent: "tracking-no-update", expectedFact: "Tracking stuck + team check", expectedHref: "/track-order", expectHuman: true },
  { input: "I haven't received my order yet.", expectedIntent: "tracking-no-update", expectedFact: "Order not arrived + team check", expectedHref: "/track-order", expectHuman: true },
  { input: "My parcel is marked delivered but I can't find it.", expectedIntent: "delivered-not-received", expectedFact: "Check address/safe place + investigate", expectedHref: "/track-order", expectHuman: true, mustMatch: /safe place/i },

  // ══ 11. Split After-Sales & Order Changes (32 cases) ═══════════════════════
  { input: "I received the wrong jacket.", expectedIntent: "wrong-item", expectedFact: "Order number + clear photo of item", expectedHref: "/returns", expectHuman: true, mustMatch: /clear photo of the item/i },
  { input: "You sent me the wrong hoodie.", expectedIntent: "wrong-item", expectedFact: "Wrong item", expectedHref: "/returns", expectHuman: true },
  { input: "I got the wrong colour.", expectedIntent: "wrong-item", expectedFact: "Wrong item", expectedHref: "/returns", expectHuman: true },
  { input: "This is not what I ordered.", expectedIntent: "wrong-item", expectedFact: "Wrong item", expectedHref: "/returns", expectHuman: true },
  { input: "I received the wrong size.", expectedIntent: "wrong-size-received", expectedFact: "Order number + size label photo", expectedHref: "/returns", expectHuman: true, mustMatch: /size label/i },
  { input: "My hoodie arrived in the wrong size.", expectedIntent: "wrong-size-received", expectedFact: "Wrong size received", expectedHref: "/returns", expectHuman: true },
  { input: "The trousers I got are too small.", expectedIntent: "size-doesnt-fit", expectedFact: "Fit not right + too small/too large", expectedHref: "/returns", expectHuman: true, mustMatch: /too small or too large/i },
  { input: "My jacket doesn't fit me.", expectedIntent: "size-doesnt-fit", expectedFact: "Fit not right", expectedHref: "/returns", expectHuman: true },
  { input: "The fit wasn't right, can I swap for another size?", expectedIntent: "size-doesnt-fit", expectedFact: "Review fit options", expectedHref: "/returns", expectHuman: true },
  { input: "My jacket arrived damaged.", expectedIntent: "damaged-item", expectedFact: "Order number + photos of affected area", expectedHref: "/returns", expectHuman: true, mustMatch: /clear photos of the affected area/i },
  { input: "The zip is broken on my puffer.", expectedIntent: "damaged-item", expectedFact: "Damaged item", expectedHref: "/returns", expectHuman: true },
  { input: "There is a ripped seam on my trousers.", expectedIntent: "damaged-item", expectedFact: "Damaged item", expectedHref: "/returns", expectHuman: true },
  { input: "My hoodie arrived stained.", expectedIntent: "damaged-item", expectedFact: "Damaged item", expectedHref: "/returns", expectHuman: true },
  { input: "The item is faulty.", expectedIntent: "damaged-item", expectedFact: "Damaged item", expectedHref: "/returns", expectHuman: true },
  { input: "There is a missing item from my order.", expectedIntent: "missing-item", expectedFact: "Order number + missing item name", expectedHref: "/returns", expectHuman: true, mustMatch: /name of the missing item/i },
  { input: "One item is missing from my parcel.", expectedIntent: "missing-item", expectedFact: "Missing item", expectedHref: "/returns", expectHuman: true },
  { input: "I only received one of the two items I bought.", expectedIntent: "missing-item", expectedFact: "Missing item", expectedHref: "/returns", expectHuman: true },
  { input: "Can I get a refund?", expectedIntent: "refund-request", expectedFact: "Order number + brief explanation", expectedHref: "/returns", expectHuman: true, mustMatch: /review your request/i },
  { input: "I want my money back.", expectedIntent: "refund-request", expectedFact: "Refund review via team", expectedHref: "/returns", expectHuman: true },
  { input: "Can I request a refund for my order?", expectedIntent: "refund-request", expectedFact: "Refund review", expectedHref: "/returns", expectHuman: true },
  { input: "What is your returns policy?", expectedIntent: "returns-exchanges", expectedFact: "14 days, unworn, contact first", expectedHref: "/returns", expectHuman: false, mustMatch: /14 days/i },
  { input: "Can I return an item if I change my mind?", expectedIntent: "returns-exchanges", expectedFact: "14-day change of mind", expectedHref: "/returns", expectHuman: false, mustMatch: /14 days/i },
  { input: "What is your exchange policy?", expectedIntent: "returns-exchanges", expectedFact: "Returns policy", expectedHref: "/returns", expectHuman: false },
  { input: "retrun policy pls", expectedIntent: "returns-exchanges", expectedFact: "Typo returns", expectedHref: "/returns", expectHuman: false },
  { input: "I want to return my hoodie.", expectedIntent: "returns-exchanges", expectedFact: "Returns policy + human buttons", expectedHref: "/returns", expectHuman: true },
  { input: "Can I change my address after ordering?", expectedIntent: "change-address", expectedFact: "Order number + updated address ASAP", expectedHref: "/how-to-order", expectHuman: true, mustMatch: /address you’d like to update/i },
  { input: "I entered the wrong address at checkout.", expectedIntent: "change-address", expectedFact: "Change address", expectedHref: "/how-to-order", expectHuman: true },
  { input: "I made a postcode typo.", expectedIntent: "change-address", expectedFact: "Change address", expectedHref: "/how-to-order", expectHuman: true },
  { input: "Can I change my delivery address?", expectedIntent: "change-address", expectedFact: "Change address", expectedHref: "/how-to-order", expectHuman: true },
  { input: "I selected the wrong size on my order.", expectedIntent: "change-order-size", expectedFact: "Update size before dispatch", expectedHref: "/how-to-order", expectHuman: true },
  { input: "Can I cancel my order?", expectedIntent: "cancel-order", expectedFact: "Order number ASAP to check status", expectedHref: "/how-to-order", expectHuman: true, mustMatch: /whether cancellation is still possible/i },
  { input: "Please cancle my oder", expectedIntent: "cancel-order", expectedFact: "Typo cancel order", expectedHref: "/how-to-order", expectHuman: true },

  // ══ 12. Customs, Currency, Official Channels, Human Support & Politeness (36 cases) ══
  { input: "Will I pay customs in the UK?", expectedIntent: "customs-duties", expectedFact: "UK customs link /uk-customs-and-import-charges", expectedHref: "/uk-customs-and-import-charges", expectHuman: false, mustMatch: /VAT and customs duties are included/i },
  { input: "Are there any import duties on UK delivery?", expectedIntent: "customs-duties", expectedFact: "UK customs link", expectedHref: "/uk-customs-and-import-charges", expectHuman: false },
  { input: "Will I pay customs in Germany?", expectedIntent: "customs-duties", expectedFact: "EU customs links /delivery (NOT UK-only page!)", expectedHref: "/delivery", expectHuman: false, mustMatch: /Germany/i },
  { input: "Are import taxes included for France?", expectedIntent: "customs-duties", expectedFact: "EU customs links /delivery", expectedHref: "/delivery", expectHuman: false, mustMatch: /France/i },
  { input: "Will I pay import duty in the USA?", expectedIntent: "customs-duties", expectedFact: "US customs links /delivery", expectedHref: "/delivery", expectHuman: false, mustMatch: /United States/i },
  { input: "Will there be customs charges to Canada?", expectedIntent: "customs-duties", expectedFact: "Canada unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /Canada/i },
  { input: "I received a text asking me to pay a customs fee.", expectedIntent: "customs-notice", expectedFact: "Do not pay before checking + contact team", expectedHref: "/uk-customs-and-import-charges", expectHuman: true, mustMatch: /Don’t pay an unexpected request/i },
  { input: "The courier sent a customs invoice.", expectedIntent: "customs-notice", expectedFact: "Check customs notice", expectedHref: "/uk-customs-and-import-charges", expectHuman: true },
  { input: "How do I change currency?", expectedIntent: "currency-country", expectedFact: "Top selector GBP/EUR/USD", expectedHref: "/delivery", expectHuman: false, mustMatch: /GBP, EUR or USD/i },
  { input: "Can I see prices in euros?", expectedIntent: "currency-country", expectedFact: "GBP/EUR/USD", expectedHref: "/delivery", expectHuman: false, mustMatch: /EUR/i },
  { input: "Can I view prices in dollars?", expectedIntent: "currency-country", expectedFact: "GBP/EUR/USD", expectedHref: "/delivery", expectHuman: false, mustMatch: /USD/i },
  { input: "Where is the country selection?", expectedIntent: "currency-country", expectedFact: "Top selector", expectedHref: "/delivery", expectHuman: false },
  { input: "What currency do you charge in?", expectedIntent: "currency-country", expectedFact: "GBP/EUR/USD", expectedHref: "/delivery", expectHuman: false },
  { input: "How do I join your Telegram channel?", expectedIntent: "official-channels", expectedFact: "Official channels only", expectedHref: null, expectHuman: false, expectChannels: true },
  { input: "Do you have a new arrivals channel?", expectedIntent: "official-channels", expectedFact: "Official channels", expectedHref: null, expectHuman: false, expectChannels: true },
  { input: "Where can I follow your updates?", expectedIntent: "official-channels", expectedFact: "Official channels", expectedHref: null, expectHuman: false, expectChannels: true },
  { input: "Send me your WhatsApp channel link.", expectedIntent: "official-channels", expectedFact: "Official channels (NOT human)", expectedHref: null, expectHuman: false, expectChannels: true },
  { input: "I want to speak to someone.", expectedIntent: "human-support", expectedFact: "Direct WhatsApp & Telegram", expectedHref: "/contact", expectHuman: true },
  { input: "Can I speak to a real person?", expectedIntent: "human-support", expectedFact: "Direct human support", expectedHref: "/contact", expectHuman: true },
  { input: "Can I talk to a human about a refund?", expectedIntent: "human-support", expectedFact: "Human support highest priority", expectedHref: "/contact", expectHuman: true },
  { input: "What is your WhatsApp number?", expectedIntent: "human-support", expectedFact: "WhatsApp prioritised", expectedHref: "/contact", expectHuman: true, expectedPreferredChannel: "whatsapp" },
  { input: "Can I message you on WhatsApp?", expectedIntent: "human-support", expectedFact: "WhatsApp prioritised", expectedHref: "/contact", expectHuman: true, expectedPreferredChannel: "whatsapp" },
  { input: "What is your Telegram username?", expectedIntent: "human-support", expectedFact: "Telegram prioritised", expectedHref: "/contact", expectHuman: true, expectedPreferredChannel: "telegram" },
  { input: "Customer service please", expectedIntent: "human-support", expectedFact: "Human support", expectedHref: "/contact", expectHuman: true },
  { input: "SPEAK TO AN AGENT!!!", expectedIntent: "human-support", expectedFact: "Uppercase human support", expectedHref: "/contact", expectHuman: true },
  { input: "WhatsApp", expectedIntent: "human-support", expectedFact: "Direct WhatsApp", expectedHref: "/contact", expectHuman: true, expectedPreferredChannel: "whatsapp" },
  { input: "Telegram", expectedIntent: "human-support", expectedFact: "Direct Telegram", expectedHref: "/contact", expectHuman: true, expectedPreferredChannel: "telegram" },
  { input: "Hi", expectedIntent: "greeting", expectedFact: "Natural greeting", expectedHref: null, expectHuman: false },
  { input: "Good morning!", expectedIntent: "greeting", expectedFact: "Natural greeting", expectedHref: null, expectHuman: false },
  { input: "Hello there", expectedIntent: "greeting", expectedFact: "Natural greeting", expectedHref: null, expectHuman: false },
  { input: "Thanks!", expectedIntent: "thanks", expectedFact: "Natural thanks", expectedHref: null, expectHuman: false },
  { input: "Cheers, appreciate it", expectedIntent: "thanks", expectedFact: "Natural thanks", expectedHref: null, expectHuman: false },
  { input: "Thank you so much", expectedIntent: "thanks", expectedFact: "Natural thanks", expectedHref: null, expectHuman: false },
  { input: "Thanks, but I still haven't received my order.", expectedIntent: "tracking-no-update", expectedFact: "Non-delivery overrides thanks", expectedHref: "/track-order", expectHuman: true },
  { input: "How long does delivery take and what is your returns policy?", expectedIntent: "delivery-time", expectedSecondary: "returns-exchanges", expectedFact: "Multi-intent delivery + returns", expectedHref: "/delivery", expectHuman: false },
  { input: "How much is delivery to the UK and do you have a size guide?", expectedIntent: "shipping-cost", expectedSecondary: "size-fit", expectedFact: "Multi-intent UK cost + size guide", expectedHref: "/delivery", expectHuman: false, mustMatch: /£10/i },

  // ══ 13. Additional Natural Variations & Unknown / XSS / Edge Cases (21 cases) ══
  { input: "What is the weather in Manchester today?", expectedIntent: "fallback", expectedFact: "Natural fallback + human", expectedHref: null, expectHuman: true },
  { input: "Can you sponsor my football team?", expectedIntent: "fallback", expectedFact: "Natural fallback + human", expectedHref: null, expectHuman: true },
  { input: "Do you have a physical shop in Birmingham?", expectedIntent: "fallback", expectedFact: "Natural fallback + human", expectedHref: null, expectHuman: true },
  { input: "Are you hiring part-time staff?", expectedIntent: "fallback", expectedFact: "Natural fallback + human", expectedHref: null, expectHuman: true },
  { input: "Can I collaborate as an influencer?", expectedIntent: "fallback", expectedFact: "Natural fallback + human", expectedHref: null, expectHuman: true },
  { input: "What fabric softener should I buy?", expectedIntent: "fallback", expectedFact: "Natural fallback + human", expectedHref: null, expectHuman: true },
  { input: "Do you sell gift wrap or gift boxes?", expectedIntent: "fallback", expectedFact: "Natural fallback + human", expectedHref: null, expectHuman: true },
  { input: "Can I pick up my parcel from your warehouse?", expectedIntent: "fallback", expectedFact: "Natural fallback + human", expectedHref: null, expectHuman: true },
  { input: "My cat walked across my keyboard xkcd", expectedIntent: "fallback", expectedFact: "Natural fallback + human", expectedHref: null, expectHuman: true },
  { input: "asdfghjkl qwerty", expectedIntent: "fallback", expectedFact: "Natural fallback + human", expectedHref: null, expectHuman: true },
  { input: "   ", expectedIntent: "fallback", expectedFact: "Whitespace fallback", expectedHref: null, expectHuman: true },
  { input: "???!!!***", expectedIntent: "fallback", expectedFact: "Symbols fallback", expectedHref: null, expectHuman: true },
  { input: "<script>alert('xss')</script>", expectedIntent: "fallback", expectedFact: "Safe fallback, no script execution", expectedHref: null, expectHuman: true },
  { input: "<img src=x onerror=alert(1)>", expectedIntent: "fallback", expectedFact: "Safe fallback, no HTML injection", expectedHref: null, expectHuman: true },
  { input: "shiping to germny cost?", expectedIntent: "shipping-cost", expectedFact: "Typos shiping + germny -> DE €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Germany.*€10/i },
  { input: "how much is delivry to irland?", expectedIntent: "shipping-cost", expectedFact: "Typos delivry + irland -> IE €10", expectedHref: "/delivery", expectHuman: false, mustMatch: /Ireland.*€10/i },
  { input: "delivry time to frnce?", expectedIntent: "delivery-time", expectedFact: "Typos delivry + frnce -> FR 7–12d", expectedHref: "/delivery", expectHuman: false, mustMatch: /France.*7–12 working days/i },
  { input: "Can you ship to Japan?", expectedIntent: "shipping-countries", expectedFact: "Japan unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /Japan isn’t currently listed/i },
  { input: "Do you deliver to Singapore?", expectedIntent: "shipping-countries", expectedFact: "Singapore unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /Singapore isn’t currently listed/i },
  { input: "Do you offer worldwide shipping?", expectedIntent: "shipping-countries", expectedFact: "29 destinations (never claims worldwide)", expectedHref: "/delivery", expectHuman: false, mustMatch: /29 confirmed destinations/i },
  { input: "Do you deliver to Zurich?", expectedIntent: "shipping-countries", expectedFact: "Switzerland unsupported + human", expectedHref: "/delivery", expectHuman: true, mustMatch: /Switzerland isn’t currently listed/i },
];

/**
 * 12 Multi-Turn Contextual Conversation Scenarios (including all 6 required by Section 17)
 */
export const MULTI_TURN_SCENARIOS = [
  {
    id: "MT-01",
    name: "Unspecified shipping cost -> Germany follow-up",
    turns: [
      { input: "How much is shipping?", expectedIntent: "shipping-cost", mustMatch: /Which country/i },
      { input: "Germany", expectedIntent: "shipping-cost", mustMatch: /Standard DHL delivery to Germany is €10.*€200.*€40/i, mustNotMatch: /€15/ },
    ],
  },
  {
    id: "MT-02",
    name: "Ireland availability -> 'How much?' inherits Ireland",
    turns: [
      { input: "Do you ship to Ireland?", expectedIntent: "shipping-countries", mustMatch: /Yes, we deliver to Ireland/i },
      { input: "How much?", expectedIntent: "shipping-cost", mustMatch: /Standard DHL delivery to Ireland is €10/i, mustNotMatch: /€15/ },
    ],
  },
  {
    id: "MT-03",
    name: "UK delivery time -> 'What about FedEx?' inherits UK",
    turns: [
      { input: "How long does shipping take to the UK?", expectedIntent: "delivery-time", mustMatch: /Standard UK delivery.*7–12 working days/i },
      { input: "What about FedEx?", expectedIntent: "delivery-time", mustMatch: /FedEx Priority to the UK is £35.*5–7 working days/i },
    ],
  },
  {
    id: "MT-04",
    name: "Germany shipping cost -> 'And France?' switches country cleanly",
    turns: [
      { input: "How much is delivery to Germany?", expectedIntent: "shipping-cost", mustMatch: /Standard DHL delivery to Germany is €10/i },
      { input: "And France?", expectedIntent: "shipping-cost", mustMatch: /France.*Colis Privé.*€10.*€15.*€40/i },
    ],
  },
  {
    id: "MT-05",
    name: "PayPal -> 'What about bank transfer?' switches payment topic",
    turns: [
      { input: "Can I pay by PayPal?", expectedIntent: "payment-paypal", mustMatch: /PayPal/i },
      { input: "What about bank transfer?", expectedIntent: "payment-bank-transfer", mustMatch: /bank transfers are available/i },
    ],
  },
  {
    id: "MT-06",
    name: "Wrong size received -> 'Can I get a refund?' stays in after-sales handoff",
    turns: [
      { input: "I received the wrong size.", expectedIntent: "wrong-size-received", mustMatch: /size label/i },
      { input: "Can I get a refund?", expectedIntent: "refund-request", mustMatch: /review your request/i },
    ],
  },
  {
    id: "MT-07",
    name: "Unspecified shipping -> Europe chip -> France follow-up",
    turns: [
      { input: "How much is shipping?", expectedIntent: "shipping-cost", mustMatch: /Which country/i },
      { input: "Europe", expectedIntent: "shipping-cost", mustMatch: /27 European Union countries/i },
      { input: "France", expectedIntent: "shipping-cost", mustMatch: /France.*Colis Privé.*€10.*€15/i },
    ],
  },
  {
    id: "MT-08",
    name: "Germany cost -> France cost -> 'What about DHL?' inherits France (€15)",
    turns: [
      { input: "How much is delivery to Germany?", expectedIntent: "shipping-cost", mustMatch: /Germany.*€10/i },
      { input: "And France?", expectedIntent: "shipping-cost", mustMatch: /France.*€10/i },
      { input: "What about DHL?", expectedIntent: "shipping-cost", mustMatch: /Optional DHL delivery to France is €15/i },
    ],
  },
  {
    id: "MT-09",
    name: "Old country context does NOT lock fresh generic shipping question",
    turns: [
      { input: "How much is delivery to Germany?", expectedIntent: "shipping-cost", mustMatch: /Germany/i },
      { input: "What is your returns policy?", expectedIntent: "returns-exchanges", mustMatch: /14 days/i },
      { input: "How much is shipping?", expectedIntent: "shipping-cost", mustMatch: /Which country/i, mustNotMatch: /Germany/i },
    ],
  },
  {
    id: "MT-10",
    name: "Consecutive unknown questions simplify wording without looping",
    turns: [
      { input: "purple banana telescope", expectedIntent: "fallback", mustMatch: /I’m not quite sure/i },
      { input: "quantum toaster widget", expectedIntent: "fallback", mustMatch: /Our team can help you with that directly/i },
      { input: "flying carpet delivery", expectedIntent: "fallback", mustMatch: /Please tap WhatsApp or Telegram/i },
    ],
  },
  {
    id: "MT-11",
    name: "USA cost -> 'How long?' inherits USA (10–15 working days)",
    turns: [
      { input: "How much is delivery to the USA?", expectedIntent: "shipping-cost", mustMatch: /\$12/i },
      { input: "How long?", expectedIntent: "delivery-time", mustMatch: /Standard US delivery.*10–15 working days/i },
    ],
  },
  {
    id: "MT-12",
    name: "Unsupported country follow-up after asking shipping cost",
    turns: [
      { input: "How much is shipping?", expectedIntent: "shipping-cost", mustMatch: /Which country/i },
      { input: "Canada", expectedIntent: "shipping-cost", mustMatch: /Canada isn’t currently listed/i },
    ],
  },
];

const FORBIDDEN_ROBOTIC_PHRASES = /automatically promise|cannot be approved automatically|cannot be confirmed automatically|need to be checked directly|unknown intent|no match found|api failed|please try again/i;

test(`V5.2.3 Matcher passes all ${SUPPORT_MATCHER_TEST_CASES.length} distinct customer queries (>= 300 required)`, () => {
  assert.ok(
    SUPPORT_MATCHER_TEST_CASES.length >= 300,
    `Expected >= 300 distinct queries, got ${SUPPORT_MATCHER_TEST_CASES.length}`,
  );
  // Ensure inputs are distinct (not duplicate clones)
  const uniqueNormalized = new Set(SUPPORT_MATCHER_TEST_CASES.map((c) => c.input.trim().toLowerCase()));
  assert.equal(uniqueNormalized.size, SUPPORT_MATCHER_TEST_CASES.length, "All test inputs must be unique");

  for (const tc of SUPPORT_MATCHER_TEST_CASES) {
    const res = matcher.matchCustomerSupportMessage(tc.input);
    assert.equal(
      res.intentId,
      tc.expectedIntent,
      `Input "${tc.input}" expected "${tc.expectedIntent}" but got "${res.intentId}" (reply: ${res.reply})`,
    );
    assert.equal(
      res.needsHuman,
      tc.expectHuman,
      `Input "${tc.input}" expected needsHuman=${tc.expectHuman} but got ${res.needsHuman}`,
    );
    if (tc.expectChannels) {
      assert.equal(res.showChannels, true, `Input "${tc.input}" expected showChannels=true`);
    }
    if (tc.expectedHref) {
      assert.ok(
        Array.from(res.links).some((l) => l.href === tc.expectedHref),
        `Input "${tc.input}" expected link "${tc.expectedHref}" in ${JSON.stringify(res.links)}`,
      );
    }
    if (tc.expectedSecondary) {
      assert.equal(res.secondaryIntentId, tc.expectedSecondary);
    }
    if (tc.expectedPreferredChannel) {
      assert.equal(res.preferredChannel, tc.expectedPreferredChannel);
    }
    if (tc.mustMatch) {
      assert.match(res.reply, tc.mustMatch, `Input "${tc.input}" reply "${res.reply}" failed ${tc.mustMatch}`);
    }
    if (tc.mustNotMatch) {
      assert.doesNotMatch(res.reply, tc.mustNotMatch, `Input "${tc.input}" reply "${res.reply}" matched forbidden ${tc.mustNotMatch}`);
    }
    assert.doesNotMatch(res.reply, FORBIDDEN_ROBOTIC_PHRASES, `Robotic phrase in reply for "${tc.input}": ${res.reply}`);
  }
});

test("V5.2.3 Multi-turn conversation scenarios resolve country, carrier, payment, and after-sales context cleanly", () => {
  for (const scenario of MULTI_TURN_SCENARIOS) {
    let ctx = matcher.createInitialSupportContext();
    for (const turn of scenario.turns) {
      const res = matcher.matchCustomerSupportMessage(turn.input, { context: ctx });
      assert.equal(
        res.intentId,
        turn.expectedIntent,
        `[${scenario.id}] "${turn.input}" expected ${turn.expectedIntent}, got ${res.intentId} (reply: ${res.reply})`,
      );
      if (turn.mustMatch) {
        assert.match(res.reply, turn.mustMatch, `[${scenario.id}] "${turn.input}" reply "${res.reply}" did not match ${turn.mustMatch}`);
      }
      if (turn.mustNotMatch) {
        assert.doesNotMatch(res.reply, turn.mustNotMatch, `[${scenario.id}] "${turn.input}" reply "${res.reply}" matched forbidden ${turn.mustNotMatch}`);
      }
      ctx = res.nextContext;
    }
  }
});

test("V5.2.3 All 29 supported countries build accurate carrier/rate replies directly from lib/shipping.ts", () => {
  const profiles = Array.from(countryRules.getAllCountryShippingProfiles());
  assert.equal(profiles.length, 29, "Must cover all 29 confirmed checkout countries");

  for (const p of profiles) {
    const costReply = countryRules.buildCountryCostReply(p.code);
    if (p.code === "DE" || p.code === "NL" || p.code === "IE") {
      assert.match(costReply, /Standard DHL delivery.*€10.*€200.*€40/);
      assert.doesNotMatch(costReply, /€15/);
    } else if (p.code === "GB") {
      assert.match(costReply, /£10.*£180.*£35/);
    } else if (p.code === "US") {
      assert.match(costReply, /USPS.*\$12.*\$250.*\$45/);
    } else {
      assert.match(costReply, /€10.*€200.*€15.*€40/);
    }
  }
});

test("V5.2.3 All knowledge base routes exist in app/ (zero 404 routes) and count >= 45 intents", () => {
  const rules = Array.from(knowledge.SUPPORT_KNOWLEDGE_BASE);
  assert.ok(rules.length >= 45, `Expected >= 45 structured intent rules, got ${rules.length}`);
  for (const rule of rules) {
    assert.doesNotMatch(rule.reply, FORBIDDEN_ROBOTIC_PHRASES, `Rule ${rule.id} has robotic wording`);
    for (const link of Array.from(rule.links)) {
      const routePath = path.join(root, "app", link.href.replace(/^\/+/, ""), "page.tsx");
      assert.equal(fs.existsSync(routePath), true, `Knowledge base route ${link.href} missing (${routePath})`);
    }
  }
});

test("V5.2.3 Privacy guard scrubs PII, body stats, order numbers, and sensitive handoffs from WhatsApp prefill", () => {
  const waBase = "https://api.whatsapp.com/send?phone=85251200580";
  const tgBase = "https://t.me/cnfansgb";

  // 1. Safe unresolved question on PDP keeps canonical URL & clean question
  const pdpHref = matcher.buildSafeSupportWhatsappHref(
    waBase,
    "/product/dior-hoodie-cf-123?utm_source=fb",
    "Dior Hoodie",
    "Do you have this in black?",
  );
  const pdpText = new URL(pdpHref).searchParams.get("text") || "";
  assert.match(pdpText, /Do you have this in black\?/);
  assert.match(pdpText, /https:\/\/www\.cnfans\.co\.uk\/product\/dior-hoodie-cf-123/);
  assert.doesNotMatch(pdpText, /utm_source|127\.0\.0\.1|localhost/i);

  // 2. PII + body measurements + order numbers MUST be detected and never prefilled
  const sensitiveSamples = [
    "My email is john.doe@example.com",
    "Call me on +44 7700 900123",
    "Deliver to SW1A 1AA London",
    "Card 4532 1234 5678 9012",
    "My password is secret123",
    "I'm 5ft 10 and weigh 79kg",
    "I am 175cm and 72kg",
    "My order number is CF-984210",
  ];
  for (const sample of sensitiveSamples) {
    assert.equal(matcher.containsSensitiveSupportData(sample), true, `Must flag sensitive: ${sample}`);
    const scrubbedHref = matcher.buildSafeSupportWhatsappHref(waBase, "/", null, sample);
    const scrubbedText = new URL(scrubbedHref).searchParams.get("text") || "";
    assert.doesNotMatch(scrubbedText, /john\.doe|7700|SW1A|4532|secret123|79kg|175cm|CF-984210/i);
  }

  // 3. Explicit sensitiveHandoff uses generic safe greeting
  const genericHref = matcher.buildSafeSupportWhatsappHref(waBase, "/", null, "I paid twice", true);
  assert.match(new URL(genericHref).searchParams.get("text") || "", /Hi, I need some help with an enquiry/);

  // 4. Telegram safe link rejects share links and preserves direct personal URL
  assert.equal(matcher.buildSafeSupportTelegramHref(tgBase), tgBase);
  assert.equal(matcher.buildSafeSupportTelegramHref("https://t.me/share/url?url=test"), "");
});
