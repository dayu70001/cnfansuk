import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imageRoute = fs.readFileSync(path.join(root, "app/api/admin/orders/[orderNumber]/confirmation-image/route.tsx"), "utf8");
const workerSource = fs.readFileSync(path.join(root, "workers/catalog-api/src/index.ts"), "utf8");
const confirmationModel = loadProjectTypeScript(path.join(root, "lib/orderConfirmationModel.ts"));

test("order confirmation image uses A3 3-column grid, A2 product table/summary/footer, local Inter fonts & single-image stitching", () => {
  for (const fontFile of [
    "inter-latin-400-normal.woff",
    "inter-latin-500-normal.woff",
    "inter-latin-600-normal.woff",
    "inter-latin-700-normal.woff",
  ]) {
    const full = path.join(root, "assets", "fonts", fontFile);
    assert.ok(fs.existsSync(full), `Bundled font missing: ${fontFile}`);
    assert.ok(fs.statSync(full).size > 10_000, `Bundled font unexpectedly small: ${fontFile}`);
  }
  assert.match(imageRoute, /loadBundledConfirmationFonts/);
  assert.match(imageRoute, /COLOR_BG\s*=\s*"#FFFFFF"/);
  assert.match(imageRoute, /COLOR_INK\s*=\s*"#111111"/);
  assert.match(imageRoute, /COLOR_MUTED\s*=\s*"#555555"/);
  assert.match(imageRoute, /COLOR_RULE_LIGHT\s*=\s*"#DDDDDD"/);
  assert.match(imageRoute, /COLOR_RULE_STRONG\s*=\s*"#222222"/);
  assert.match(imageRoute, /CNFANS UK/);
  assert.match(imageRoute, /cnfans\.co\.uk/);
  assert.match(imageRoute, /ORDER CONFIRMATION/);
  assert.match(imageRoute, /ORDER NUMBER/);
  assert.match(imageRoute, /ORDER DATE/);
  assert.match(imageRoute, /PAYMENT STATUS/);
  assert.match(imageRoute, /CUSTOMER DETAILS/);
  assert.match(imageRoute, /DELIVERY ADDRESS/);
  assert.match(imageRoute, /SHIPPING METHOD/);
  assert.match(imageRoute, /PRODUCT/);
  assert.match(imageRoute, /UNIT PRICE/);
  assert.match(imageRoute, /AMOUNT/);
  assert.match(imageRoute, /Thank you for your order\./);
  assert.match(imageRoute, /objectFit:\s*"contain"/);
  assert.match(imageRoute, /trimBottomMarginExactly/);
  assert.match(imageRoute, /renderSingleCompleteLongPng/);
  assert.match(imageRoute, /X-Confirmation-Width/);
  assert.match(imageRoute, /X-Confirmation-Height/);
  assert.match(imageRoute, /private, no-store, max-age=0/);
  assert.doesNotMatch(imageRoute, /Page \$\{model\.page\} of|X-Confirmation-Total-Pages|TAX INVOICE|VAT INVOICE/);
  // Must NOT re-introduce React Fragment shorthand inside Satori renderers
  assert.doesNotMatch(imageRoute, /<>|<\/>/);
});

test("order confirmation model covers all V2.2.3 payment states (A-G), GBP/EUR/USD & single complete long image (10, 20 & 30 items)", () => {
  // Case A: Single-item unpaid GBP order -> Total to pay only (no duplicate Order total)
  const pendingGbp = confirmationModel.buildOrderConfirmationModel({
    order_number: "CNF-261225-2002",
    created_at: "2026-12-25 12:00:00",
    customer_name: "Sample Customer 2",
    recipient_name: "Sample Customer 2",
    email: "sample2@example.invalid",
    phone: "+447700910002",
    address_line1: "2 Example Close",
    address_line2: null,
    city: "Bristol",
    county: "Avon",
    postcode: "BS1 4TR",
    country_name: "United Kingdom",
    shipping_method_label: "Royal Mail Tracked",
    shipping_fee: 10,
    subtotal: 88,
    discount: 0,
    final_total: 98,
    paid_amount: null,
    status: "awaiting_payment",
    currency: "GBP",
    items: [
      {
        product_code: "CNF-DEMO-101",
        title: "Alpine Technical Shell Jacket",
        size: "M",
        color: null,
        quantity: 1,
        unit_price: 88,
        line_total: 88,
      },
    ],
  });
  assert.equal(pendingGbp.width, 1080);
  assert.equal(pendingGbp.totalPages, 1);
  assert.equal(pendingGbp.statusLabel, "Awaiting payment");
  assert.equal(pendingGbp.dateFormatted, "25 Dec 2026");
  // A3 Section 7: Customer Details strictly ordered Name -> Phone -> Email
  assert.deepEqual([...pendingGbp.customerLines], ["Sample Customer 2", "+447700910002", "sample2@example.invalid"]);
  assert.deepEqual([...pendingGbp.addressLines], ["2 Example Close", "Bristol, Avon", "BS1 4TR", "United Kingdom"]);
  assert.equal(pendingGbp.shippingMethodLine, "Royal Mail Tracked");
  assert.equal(pendingGbp.footerSummaryLabel, "GBP / 1 item");
  assert.deepEqual(
    Array.from(pendingGbp.summaryRows, (r) => [r.label, r.value, r.emphasis]),
    [
      ["Subtotal", "£88.00", "normal"],
      ["Shipping", "£10.00", "normal"],
      ["Total to pay", "£98.00", "hero"],
    ],
  );

  // Case B: Full paid EUR order with qty > 1, discount, free shipping, different recipient
  const paidEur = confirmationModel.buildOrderConfirmationModel({
    order_number: "CNF-261228-EUR1",
    created_at: "2026-12-28 09:30:00",
    customer_name: "Lukas Weber",
    recipient_name: "Anna Weber",
    email: "lukas@example.invalid",
    phone: "+491510000103",
    address_line1: "Friedrichstrasse 88",
    address_line2: "Apt 4B",
    city: "Berlin",
    county: "Berlin",
    postcode: "10117",
    country_name: "Germany",
    shipping_method_label: "DHL",
    shipping_fee: 0,
    subtotal: 239,
    discount: 15,
    final_total: 224,
    paid_amount: 224,
    status: "payment_confirmed",
    payment_confirmed_at: "2026-12-28 10:00:00",
    currency: "EUR",
    items: [
      { product_code: "CNF-DEMO-102", title: "Heavyweight Boxy Fleece Hoodie", size: "2 (L-XL)", quantity: 2, unit_price: 70, line_total: 140 },
      { product_code: "CNF-DEMO-101", title: "Alpine Technical Shell Jacket with Extended Storm Hood", size: "L", quantity: 1, unit_price: 99, line_total: 99 },
    ],
  });
  assert.equal(paidEur.statusLabel, "Paid");
  assert.equal(paidEur.addressLines[0], "Anna Weber");
  assert.equal(paidEur.items[0].unitBreakdown, "2 × €70.00");
  assert.deepEqual(
    Array.from(paidEur.summaryRows, (r) => [r.label, r.value, r.emphasis]),
    [
      ["Subtotal", "€239.00", "normal"],
      ["Shipping", "Free", "normal"],
      ["Discount", "−€15.00", "normal"],
      ["Order total", "€224.00", "normal"],
      ["Amount paid", "€224.00", "hero"],
    ],
  );

  // Case C: Partial payment USD order -> Order total + Amount paid + Balance to pay (hero)
  const partialUsd = confirmationModel.buildOrderConfirmationModel({
    order_number: "CNF-261228-1008",
    created_at: "2026-12-28 12:10:00",
    customer_name: "Maya Carter",
    address_line1: "742 Evergreen Terrace",
    city: "Boston",
    county: "MA",
    postcode: "02116",
    country_name: "United States",
    shipping_fee: 12,
    subtotal: 114,
    discount: 0,
    final_total: 126,
    paid_amount: 50,
    status: "awaiting_payment",
    currency: "USD",
    items: [{ product_code: "CNF-DEMO-101", title: "Alpine Technical Shell Jacket", size: "M", quantity: 1, unit_price: 114, line_total: 114 }],
  });
  assert.deepEqual(
    Array.from(partialUsd.summaryRows, (r) => [r.label, r.value, r.emphasis]),
    [
      ["Subtotal", "$114.00", "normal"],
      ["Shipping", "$12.00", "normal"],
      ["Order total", "$126.00", "normal"],
      ["Amount paid", "$50.00", "normal"],
      ["Balance to pay", "$76.00", "hero"],
    ],
  );

  // Case D: Cancelled order -> Cancelled + Order total (never pay prompt)
  const cancelledOrder = confirmationModel.buildOrderConfirmationModel({
    order_number: "CNF-261226-1005",
    created_at: "2026-12-26 11:00:00",
    customer_name: "Ethan Brooks",
    address_line1: "350 Fifth Ave",
    city: "New York",
    postcode: "10118",
    country_name: "United States",
    shipping_fee: 12,
    subtotal: 114,
    final_total: 126,
    paid_amount: 50,
    status: "cancelled",
    currency: "USD",
    items: [{ product_code: "CNF-DEMO-101", title: "Alpine Technical Shell Jacket", size: "XL", quantity: 1, unit_price: 114, line_total: 114 }],
  });
  assert.equal(cancelledOrder.statusLabel, "Cancelled");
  assert.ok(!cancelledOrder.summaryRows.some((r) => r.label === "Total to pay" || r.label === "Balance to pay"));
  assert.deepEqual(
    Array.from(cancelledOrder.summaryRows, (r) => [r.label, r.value]),
    [
      ["Subtotal", "$114.00"],
      ["Shipping", "$12.00"],
      ["Order total", "$126.00"],
      ["Amount paid", "$50.00"],
    ],
  );

  // Case E: Overpaid order (paid $126, edited down to $110 -> Overpayment $16)
  const overpaidOrder = confirmationModel.buildOrderConfirmationModel({
    order_number: "CNF-261228-OVER",
    created_at: "2026-12-28 12:10:00",
    customer_name: "Maya Carter",
    address_line1: "742 Evergreen Terrace",
    city: "Boston",
    postcode: "02116",
    country_name: "United States",
    shipping_fee: 12,
    subtotal: 98,
    final_total: 110,
    paid_amount: 126,
    status: "payment_confirmed",
    payment_confirmed_at: "2026-12-28 12:20:00",
    currency: "USD",
    items: [{ product_code: "CNF-DEMO-101", title: "Alpine Technical Shell Jacket", size: "M", quantity: 1, unit_price: 98, line_total: 98 }],
  });
  assert.deepEqual(
    Array.from(overpaidOrder.summaryRows, (r) => [r.label, r.value, r.emphasis]),
    [
      ["Subtotal", "$98.00", "normal"],
      ["Shipping", "$12.00", "normal"],
      ["Order total", "$110.00", "normal"],
      ["Amount paid", "$126.00", "normal"],
      ["Overpayment", "$16.00", "hero"],
    ],
  );

  // Historical paid order with null paid_amount NEVER fabricates paid_amount
  const historicalPaid = confirmationModel.buildOrderConfirmationModel({
    order_number: "CNF-261228-HIST",
    created_at: "2026-12-28 09:15:00",
    customer_name: "Hannah Clark",
    address_line1: "12 King Street",
    city: "Manchester",
    postcode: "M2 6AG",
    country_name: "United Kingdom",
    shipping_fee: 10,
    subtotal: 128,
    final_total: 138,
    paid_amount: null,
    status: "payment_confirmed",
    payment_confirmed_at: "2026-12-28 09:25:00",
    currency: "GBP",
    items: [{ product_code: "CNF-DEMO-OLD", title: "Archive Wool Coat", size: "M", quantity: 1, unit_price: 128, line_total: 128 }],
  });
  assert.ok(!historicalPaid.summaryRows.some((r) => r.key === "amount_paid"));

  // V2.2.3 Single complete long PNG: 10, 20 & 30 items NEVER paginate and include ALL items + summary on 1 image
  const makeItems = (n) => Array.from({ length: n }, (_, i) => ({
    product_code: `CNF-ITEM-${i + 1}`,
    title: `Garment Item ${i + 1}`,
    size: i % 2 === 0 ? "M" : "L",
    color: i % 3 === 0 ? "Black" : "Navy",
    quantity: i === 0 ? 2 : 1,
    unit_price: 50,
    line_total: i === 0 ? 100 : 50,
  }));

  for (const lineCount of [10, 20, 30]) {
    const expectedUnits = lineCount + 1;
    const expectedSub = expectedUnits * 50;
    const singleModel = confirmationModel.buildOrderConfirmationModel({
      order_number: `CNF-LONG-${lineCount}`,
      created_at: "2026-12-28 10:00:00",
      customer_name: "Bulk Buyer",
      address_line1: "1 High St",
      city: "London",
      postcode: "W1A 1AA",
      country_name: "United Kingdom",
      shipping_fee: 0,
      subtotal: expectedSub,
      final_total: expectedSub,
      status: "awaiting_payment",
      currency: "GBP",
      items: makeItems(lineCount),
    });
    assert.equal(singleModel.totalPages, 1);
    assert.equal(singleModel.items.length, lineCount);
    assert.equal(singleModel.totalQuantity, expectedUnits);
    assert.equal(singleModel.itemsCountLabel, `${expectedUnits} items`);
    assert.ok(!singleModel.itemsCountLabel.includes("Lines "));
    assert.ok(!singleModel.itemsCountLabel.includes("Page "));
    assert.ok(singleModel.summaryRows.length >= 3);
    assert.equal(singleModel.items[lineCount - 1].productCode, `CNF-ITEM-${lineCount}`);
  }
});

test("receipt API keeps the persisted creation time instead of fabricating one in the UI", () => {
  assert.match(workerSource, /SELECT created_at FROM orders WHERE id = \? LIMIT 1/);
  assert.match(workerSource, /created_at: createdAt/);
  assert.match(workerSource, /createdAt: order\.created_at \|\| undefined/);
});

test("L1/L2/L3 hardening: stitch safe inset, bounded sharp cache & total fetch budget, and strict SSRF image allowlist", async () => {
  const imageSecurity = loadProjectTypeScript(path.join(root, "lib/confirmationImageSecurity.ts"));

  // L1: safe top inset prevents Satori y=0 borderTop clipping while keeping exact uniform row spacing
  assert.match(imageRoute, /STRIP_TOP_SAFE_INSET\s*=\s*4/);
  assert.match(imageRoute, /ITEM_ROW_PAD_Y\s*-\s*STRIP_TOP_SAFE_INSET/);

  // L2: bounded sharp cache, overall fetch budget, and do NOT shorten Vercel Pro Fluid Compute 300s default to 60s
  assert.match(imageRoute, /sharp\.cache\(/);
  assert.match(imageRoute, /TOTAL_IMAGE_FETCH_BUDGET_MS/);
  assert.doesNotMatch(imageRoute, /export\s+const\s+maxDuration\s*=\s*60\b/);

  // L3: Production URL validation
  const prodEnv = { NODE_ENV: "production", VERCEL_ENV: "production", CATALOG_API_BASE: "https://cnfansuk-catalog-api.dayu70001.workers.dev" };
  assert.equal(imageSecurity.validateConfirmationImageUrl("https://img.cnfans.co.uk/products/CNF-1/1.webp", prodEnv).allowed, true);
  assert.equal(imageSecurity.validateConfirmationImageUrl("https://www.cnfans.co.uk/og.png", prodEnv).allowed, true);

  // Reject non-HTTPS, non-allowlisted, private/loopback/metadata, credentials, non-standard ports, odd protocols
  for (const blocked of [
    "http://img.cnfans.co.uk/products/1.jpg",
    "https://evil.example.com/a.png",
    "http://127.0.0.1:4141/r2-cdn/test.jpg",
    "http://localhost:4141/test.jpg",
    "https://127.0.0.1/test.jpg",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.1/secret.png",
    "https://172.16.0.1/secret.png",
    "https://192.168.1.1/secret.png",
    "https://[::1]/secret.png",
    "https://2130706433/secret.png",
    "https://user:pass@img.cnfans.co.uk/a.png",
    "https://img.cnfans.co.uk:8443/a.png",
    "file:///etc/passwd",
    "data:image/png;base64,AAAA",
    "javascript:alert(1)",
  ]) {
    const res = imageSecurity.validateConfirmationImageUrl(blocked, prodEnv);
    assert.equal(res.allowed, false, `Expected production allowlist to reject: ${blocked}`);
  }

  // Local isolated adapter allows ONLY exact configured loopback CATALOG_API_BASE and NEVER works on VERCEL_ENV=production
  const qaEnv = { NODE_ENV: "production", CNFANS_LOCAL_QA_PREVIEW: "1", CATALOG_API_BASE: "http://127.0.0.1:4141" };
  assert.equal(imageSecurity.validateConfirmationImageUrl("http://127.0.0.1:4141/r2-cdn/item.jpg", qaEnv).allowed, true);
  assert.equal(imageSecurity.validateConfirmationImageUrl("http://127.0.0.1:4130/other.jpg", qaEnv).allowed, false);
  assert.equal(imageSecurity.validateConfirmationImageUrl("http://169.254.169.254/latest", qaEnv).allowed, false);
  assert.equal(
    imageSecurity.validateConfirmationImageUrl("http://127.0.0.1:4141/r2-cdn/item.jpg", { ...qaEnv, VERCEL_ENV: "production" }).allowed,
    false,
  );

  // Content-Type allowlist rejects SVG/HTML/binary while accepting raster formats
  assert.equal(imageSecurity.isAllowedImageContentType("image/jpeg"), true);
  assert.equal(imageSecurity.isAllowedImageContentType("image/png; charset=binary"), true);
  assert.equal(imageSecurity.isAllowedImageContentType("image/webp"), true);
  assert.equal(imageSecurity.isAllowedImageContentType("image/svg+xml"), false);
  assert.equal(imageSecurity.isAllowedImageContentType("text/html"), false);
  assert.equal(imageSecurity.isAllowedImageContentType("application/octet-stream"), false);

  // Redirect re-validation & zero-credential fetch verification
  let seenHeaders = null;
  let seenCredentials = null;
  const redirectBlocked = await imageSecurity.fetchValidatedImageBytes(
    "https://img.cnfans.co.uk/redirect-to-internal.jpg",
    {
      env: prodEnv,
      fetchImpl: async (url, init) => {
        seenHeaders = init?.headers;
        seenCredentials = init?.credentials;
        if (String(url).includes("redirect-to-internal")) {
          return new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/latest/meta-data" } });
        }
        throw new Error("Should never follow redirect to private host");
      },
    },
  );
  assert.equal(redirectBlocked, null);
  assert.equal(seenCredentials, "omit");
  assert.equal(seenHeaders?.Authorization, undefined);
  assert.equal(seenHeaders?.Cookie, undefined);

  // Oversized body (> maxBytes) returns null safely
  const oversized = await imageSecurity.fetchValidatedImageBytes(
    "https://img.cnfans.co.uk/huge.png",
    {
      env: prodEnv,
      maxBytes: 64,
      fetchImpl: async () => new Response(new Uint8Array(128), { status: 200, headers: { "Content-Type": "image/png" } }),
    },
  );
  assert.equal(oversized, null);
});

test("A3 V2.2.4 layout grid geometry, UK/EU/US/CA address formats, long email/name protection, and footer pluralization", () => {
  // Exact A3 3-column grid: 56 + 350 + 34 + 320 + 34 + 230 = 1024 (margin 56 right => 1080)
  const g = confirmationModel.CONFIRMATION_A3_GRID;
  assert.equal(g.col1X, 56);
  assert.equal(g.col1Width, 350);
  assert.equal(g.col2X, 440);
  assert.equal(g.col2Width, 320);
  assert.equal(g.col3X, 794);
  assert.equal(g.col3Width, 230);
  assert.equal(g.col1Width + g.gap + g.col2Width + g.gap + g.col3Width, confirmationModel.CONFIRMATION_CONTENT_WIDTH);
  assert.equal(confirmationModel.CONFIRMATION_MARGIN_X * 2 + confirmationModel.CONFIRMATION_CONTENT_WIDTH, 1080);

  // Table columns exact sum = 968px
  const tc = confirmationModel.CONFIRMATION_TABLE_COLS;
  assert.equal(tc.productWidth + tc.sizeWidth + tc.qtyWidth + tc.unitPriceWidth + tc.amountWidth, 968);

  // UK without separate county -> "Bristol BS1 4TR"
  const ukSimple = confirmationModel.buildOrderConfirmationModel({
    order_number: "CNF-261229-1023",
    created_at: "2026-12-29 10:00:00",
    customer_name: "James Ellis",
    phone: "+44 7700 900 246",
    email: "james.ellis@example.com",
    country_code: "GB",
    country_name: "United Kingdom",
    address_line1: "24 Example Lane",
    city: "Bristol",
    postcode: "BS1 4TR",
    shipping_method_label: "Royal Mail Tracked",
    shipping_fee: 10,
    subtotal: 163,
    discount: 5,
    final_total: 168,
    status: "awaiting_payment",
    currency: "GBP",
    items: [
      { product_code: "CF-9B23F5F2", title: "Dior Red Logo Embroidered Hoodie", color: "Navy", size: "L", quantity: 2, unit_price: 57, line_total: 114 },
      { product_code: "CF-D1535C10", title: "Fendi Pocket Leather Tab Embossed Logo Knit", color: "Black", size: "M", quantity: 1, unit_price: 49, line_total: 49 },
    ],
  });
  assert.deepEqual([...ukSimple.customerLines], ["James Ellis", "+44 7700 900 246", "james.ellis@example.com"]);
  assert.deepEqual([...ukSimple.addressLines], ["24 Example Lane", "Bristol BS1 4TR", "United Kingdom"]);
  assert.equal(ukSimple.shippingMethodLine, "Royal Mail Tracked");
  assert.equal(ukSimple.items[0].subInfoLine, "Navy / CF-9B23F5F2");
  assert.equal(ukSimple.items[0].size, "L");
  assert.equal(ukSimple.footerSummaryLabel, "GBP / 3 items");
  // Shipping summary label must NOT repeat shipping carrier
  assert.equal(ukSimple.summaryRows.find((r) => r.key === "shipping")?.label, "Shipping");

  // Germany EU address -> "10117 Berlin"
  const deOrder = confirmationModel.buildOrderConfirmationModel({
    order_number: "CNF-DE-01",
    created_at: "2026-12-29 10:00:00",
    customer_name: "Jürgen Müller-Schröder",
    email: "juergen@example.invalid",
    country_code: "DE",
    country_name: "Germany",
    address_line1: "Friedrichstraße 88",
    city: "Berlin",
    county: "Berlin",
    postcode: "10117",
    shipping_method_label: "DHL",
    shipping_fee: 10,
    subtotal: 95,
    final_total: 105,
    currency: "EUR",
    items: [{ product_code: "CF-DE-1", title: "Heavy Jacket", size: "L", quantity: 1, unit_price: 95, line_total: 95 }],
  });
  assert.deepEqual([...deOrder.addressLines], ["Friedrichstraße 88", "10117 Berlin", "Germany"]);
  assert.equal(deOrder.footerSummaryLabel, "EUR / 1 item");

  // US address with apartment & state -> "Boston, MA 02116" + different recipient + ultra-long email
  const usOrder = confirmationModel.buildOrderConfirmationModel({
    order_number: "CNF-US-01",
    created_at: "2026-12-29 10:00:00",
    customer_name: "Christopher Alexander Montgomery-Henderson",
    recipient_name: "Elizabeth Montgomery-Henderson",
    phone: "+1 617 555 0199",
    email: "christopher.alexander.montgomery.henderson@international-logistics-europe.example.invalid",
    country_code: "US",
    country_name: "United States",
    address_line1: "742 Evergreen Terrace North Building",
    address_line2: "Apartment 14B, Floor 6",
    city: "Boston",
    county: "MA",
    postcode: "02116",
    shipping_method_label: "FedEx International Priority Express Door-to-Door",
    shipping_fee: 45,
    subtotal: 120,
    final_total: 165,
    currency: "USD",
    items: [{ product_code: "CF-US-1", title: "Shell Jacket", size: "XL", quantity: 2, unit_price: 60, line_total: 120 }],
  });
  assert.deepEqual([...usOrder.addressLines], [
    "Elizabeth Montgomery-Henderson",
    "742 Evergreen Terrace North Building",
    "Apartment 14B, Floor 6",
    "Boston, MA 02116",
    "United States",
  ]);
  assert.equal(usOrder.footerSummaryLabel, "USD / 2 items");
  assert.ok(usOrder.estimatedHeaderHeight >= 550, "Long multi-line header must allocate generous dynamic height");

  // Missing optional fields never produce undefined/null
  const sparseOrder = confirmationModel.buildOrderConfirmationModel({
    order_number: "CNF-SPARSE-01",
    customer_name: "Alex Smith",
    email: "undefined",
    phone: null,
    address_line1: "10 High St",
    city: "London",
    postcode: "SW1A 1AA",
    country_code: "GB",
    country_name: "United Kingdom",
    shipping_method_label: null,
    subtotal: 50,
    shipping_fee: 10,
    final_total: 60,
    currency: "GBP",
    items: [{ product_code: "CF-SP-1", title: "Legacy Item", size: "M", quantity: 1, unit_price: 50, line_total: 50 }],
  });
  assert.deepEqual([...sparseOrder.customerLines], ["Alex Smith"]);
  assert.equal(sparseOrder.shippingMethodLine, null);
});
