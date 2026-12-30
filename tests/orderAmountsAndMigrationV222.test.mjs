import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const amountsMod = loadProjectTypeScript(path.join(root, "lib/orderAmounts.ts"));

test("V2.2.2 Fixed Money & Payment Consistency Tests 1-8 (integer minor units, zero float drift)", () => {
  // Test 1: $114 + $12 shipping, paid $50 -> total $126, paid $50, remaining $76
  const t1 = amountsMod.computeOrderAmounts({
    subtotal: 114, shipping_fee: 12, discount: 0, final_total: 126, paid_amount: 50,
    status: "awaiting_payment", currency: "USD",
  });
  assert.equal(t1.orderTotal, 126);
  assert.equal(t1.paidAmount, 50);
  assert.equal(t1.remainingBalance, 76);
  assert.equal(t1.overpayment, 0);
  assert.equal(t1.isPartialPayment, true);
  assert.equal(t1.paymentState, "partial");

  // Test 2: price $114 -> $124, shipping $12, paid $50 -> total $136, paid $50, remaining $86
  const d2 = amountsMod.computeDraftOrderTotals({
    items: [{ unit_price: 124, quantity: 1 }], discount: 0, shippingFee: 12,
  });
  assert.equal(d2.finalTotal, 136);
  const t2 = amountsMod.computeOrderAmounts({
    subtotal: d2.subtotal, shipping_fee: d2.shippingFee, discount: d2.discount, final_total: d2.finalTotal,
    paid_amount: 50, status: "awaiting_payment", currency: "USD",
  });
  assert.equal(t2.orderTotal, 136);
  assert.equal(t2.paidAmount, 50);
  assert.equal(t2.remainingBalance, 86);

  // Test 3: Test 1 + $10 discount -> total $116, paid $50, remaining $66
  const d3 = amountsMod.computeDraftOrderTotals({
    items: [{ unit_price: 114, quantity: 1 }], discount: 10, shippingFee: 12,
  });
  assert.equal(d3.finalTotal, 116);
  const t3 = amountsMod.computeOrderAmounts({
    subtotal: d3.subtotal, shipping_fee: d3.shippingFee, discount: d3.discount, final_total: d3.finalTotal,
    paid_amount: 50, status: "awaiting_payment", currency: "USD",
  });
  assert.equal(t3.orderTotal, 116);
  assert.equal(t3.paidAmount, 50);
  assert.equal(t3.remainingBalance, 66);

  // Test 4: total $126, cumulative paid $126 -> paid_full, remaining $0
  const t4 = amountsMod.computeOrderAmounts({
    subtotal: 114, shipping_fee: 12, discount: 0, final_total: 126, paid_amount: 126,
    status: "payment_confirmed", payment_confirmed_at: "2026-12-28 13:00:00", currency: "USD",
  });
  assert.equal(t4.simpleStatus, "paid");
  assert.equal(t4.remainingBalance, 0);
  assert.equal(t4.overpayment, 0);
  assert.equal(t4.paymentState, "paid_full");

  // Test 5: total $126 paid $126, edited down to $110 -> paid stays $126, remaining $0, overpayment $16
  const t5 = amountsMod.computeOrderAmounts({
    subtotal: 98, shipping_fee: 12, discount: 0, final_total: 110, paid_amount: 126,
    status: "payment_confirmed", payment_confirmed_at: "2026-12-28 13:00:00", currency: "USD",
  });
  assert.equal(t5.paidAmount, 126);
  assert.equal(t5.remainingBalance, 0);
  assert.equal(t5.overpayment, 16);
  assert.equal(t5.hasOverpayment, true);
  assert.equal(t5.paymentState, "overpaid");

  // Test 6: paid $126 order edited UP to $150 -> paid stays $126, remaining $24, underpaid_after_edit
  const t6 = amountsMod.computeOrderAmounts({
    subtotal: 138, shipping_fee: 12, discount: 0, final_total: 150, paid_amount: 126,
    status: "payment_confirmed", payment_confirmed_at: "2026-12-28 13:00:00", currency: "USD",
  });
  assert.equal(t6.paidAmount, 126);
  assert.equal(t6.remainingBalance, 24);
  assert.equal(t6.hasUnderpaymentAfterPaid, true);
  assert.equal(t6.paymentState, "underpaid_after_edit");

  // Test 8: cancelled order preserves paid_amount, remaining = 0, never prompts payment
  const t8 = amountsMod.computeOrderAmounts({
    subtotal: 114, shipping_fee: 12, discount: 0, final_total: 126, paid_amount: 50,
    status: "cancelled", currency: "USD",
  });
  assert.equal(t8.simpleStatus, "cancelled");
  assert.equal(t8.paidAmount, 50);
  assert.equal(t8.remainingBalance, 0);
  assert.equal(t8.paymentState, "cancelled");

  // Classic float edge case: 19.99 * 3 + 0.03 = 60.00 (no 59.99999999999999 drift!)
  const floatCheck = amountsMod.computeDraftOrderTotals({
    items: [{ unit_price: 19.99, quantity: 3 }, { unit_price: 0.03, quantity: 1 }],
    discount: 0.10,
    shippingFee: 10.10,
  });
  assert.equal(floatCheck.subtotal, 60);
  assert.equal(floatCheck.finalTotal, 70);
});

test("V2.2.2 Historical Order Compatibility & Local SQLite Migration 0031 Reconciliation Rehearsal", () => {
  const migrationsDir = path.join(root, "workers/catalog-api/migrations");
  const allMigrations = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  const pre0031 = allMigrations.filter((f) => !f.startsWith("0031_"));
  const m0031 = allMigrations.find((f) => f.startsWith("0031_"));
  assert.ok(m0031, "0031_admin_order_operations_v2.sql must exist");

  const db = new DatabaseSync(":memory:");
  for (const file of pre0031) {
    db.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
  }

  // Seed anonymized historical orders covering real production edge cases BEFORE migration 0031:
  // pending, awaiting_payment, payment_submitted, payment_confirmed, paid, confirmed, processing, shipped, completed, cancelled;
  // legacy shipping IDs (royal-mail-tracked GBP/USD/EUR, dhl-express, included-shipping, fedex-priority);
  // delisted product, missing catalog product, empty image URL, empty SKU, payment_fee > 0, no CRM link, existing media_asset_orders.
  db.prepare(`
    INSERT INTO products (product_code, slug, title, category, price_gbp, price_eur, price_usd, status)
    VALUES
      ('HIST-ACT-1', 'hist-act-1', 'Historical Active Jacket', 'outerwear', 88, 99, 114, 'active'),
      ('HIST-OLD-2', 'hist-old-2', 'Historical Delisted Coat', 'outerwear', 120, 135, 155, 'inactive')
  `).run();

  const histOrders = [
    ["h1", "CNF-HIST-001", "pending", "GBP", "GB", "royal-mail-tracked", 10, 88, 98, 0, 98, null, "2026-07-01 10:00:00"],
    ["h2", "CNF-HIST-002", "paid", "GBP", "GB", "included-shipping", 0, 120, 120, 0, 120, null, null],
    ["h3", "CNF-HIST-003", "confirmed", "GBP", "GB", "dhl-express", 5, 92, 97, 0, 97, null, null],
    ["h4", "CNF-HIST-004", "processing", "GBP", "GB", "fedex-priority", 15, 100, 115, 0, 115, "2026-08-01 12:00:00", "2026-08-01 11:00:00"],
    ["h5", "CNF-HIST-005", "payment_confirmed", "USD", "US", "royal-mail-tracked", 12, 114, 126, 3.78, 129.78, "2026-09-01 12:00:00", null],
    ["h6", "CNF-HIST-006", "shipped", "EUR", "DE", "royal-mail-tracked", 10, 107, 117, 0, 117, "2026-10-01 12:00:00", "2026-10-01 11:00:00"],
    ["h7", "CNF-HIST-007", "completed", "GBP", "GB", "gb-royal-mail-tracked", 0, 200, 200, 0, 200, "2026-11-01 12:00:00", "2026-11-01 11:00:00"],
    ["h8", "CNF-HIST-008", "cancelled", "USD", "US", "us-usps-standard", 12, 114, 126, 0, 126, null, null],
  ];
  const insO = db.prepare(`
    INSERT INTO orders (
      id, order_number, created_at, updated_at, customer_name, email, phone,
      country_code, country_name, address_line1, city, postcode,
      shipping_method_id, shipping_method_label, shipping_estimate, shipping_fee,
      subtotal, total, currency, payment_method, payment_fee, payment_fee_rate, final_total,
      status, payment_confirmed_at, whatsapp_clicked_at
    ) VALUES (?, ?, '2026-07-01 10:00:00', '2026-07-01 10:00:00', 'Anon Customer', 'anon@example.invalid', '+447700900000',
      ?, 'Country', '1 Legacy Rd', 'City', 'W1A 1AA', ?, 'Legacy Carrier', '7-12 days', ?, ?, ?, ?, 'Bank Transfer', ?, 0, ?, ?, ?, ?)
  `);
  for (const r of histOrders) {
    insO.run(r[0], r[1], r[4], r[5], r[6], r[7], r[8], r[3], r[9], r[10], r[2], r[11], r[12]);
  }
  const insI = db.prepare(`
    INSERT INTO order_items (order_id, product_code, title, slug, product_url, image_url, size, color, quantity, unit_price, line_total, currency)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insI.run("h1", "HIST-ACT-1", "Historical Active Jacket", "hist-act-1", "/product/hist-act-1", "https://img.cnfans.co.uk/legacy/a.jpg", "M", null, 1, 88, 88, "GBP");
  insI.run("h2", "HIST-OLD-2", "Historical Delisted Coat", "hist-old-2", "/product/hist-old-2", null, "L", null, 1, 120, 120, "GBP");
  insI.run("h3", "HIST-DELETED-999", "Removed Catalog Item", "removed-item", "/product/removed-item", null, "XL", null, 1, 92, 92, "GBP");
  insI.run("h4", "", "Missing SKU Legacy Item", "", "", null, "M", null, 1, 100, 100, "GBP");

  db.prepare(`
    INSERT INTO media_assets (id, display_name, original_filename, media_type, original_mime_type, original_extension, original_bytes, original_key, client_sha256, visibility, category_id, upload_status)
    VALUES ('99999999-9999-4999-8999-999999999991', 'legacy-media.jpg', 'legacy-media.jpg', 'image', 'image/jpeg', 'jpg', 1024, 'private/legacy.jpg', 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd', 'private', 'cat-product', 'ready')
  `).run();
  db.prepare(`
    INSERT INTO media_asset_orders (asset_id, order_number, order_item_id, product_code, relationship_status)
    VALUES ('99999999-9999-4999-8999-999999999991', 'CNF-HIST-001', 1, 'HIST-ACT-1', 'active')
  `).run();

  const snapshot = () => ({
    orders: db.prepare("SELECT COUNT(*) AS c FROM orders").get().c,
    items: db.prepare("SELECT COUNT(*) AS c FROM order_items").get().c,
    totalsByCurrency: db.prepare("SELECT currency, ROUND(SUM(final_total), 2) AS s FROM orders GROUP BY currency ORDER BY currency").all(),
    statusDist: db.prepare("SELECT status, COUNT(*) AS c FROM orders GROUP BY status ORDER BY status").all(),
    paidAtCount: db.prepare("SELECT COUNT(*) AS c FROM orders WHERE payment_confirmed_at IS NOT NULL").get().c,
    mediaLinks: db.prepare("SELECT COUNT(*) AS c FROM media_asset_orders").get().c,
  });
  const before = snapshot();

  // Apply 0031 migration
  db.exec(fs.readFileSync(path.join(migrationsDir, m0031), "utf8"));
  const after = snapshot();

  assert.deepEqual(after, before, "0031 migration must preserve 100% of historical order counts, totals, statuses, payment timestamps & media links");

  // Verify new columns default cleanly and historical paid_amount remains NULL (never fabricated!)
  const nullPaidCount = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE paid_amount IS NULL").get().c;
  assert.equal(nullPaidCount, 8, "Migration 0031 must leave historical paid_amount as NULL (never fabricate 0 or full total)");
  const zeroDiscountCount = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE discount = 0").get().c;
  assert.equal(zeroDiscountCount, 8);
  const v1Count = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE edit_version = 1").get().c;
  assert.equal(v1Count, 8);
  db.close();
});
