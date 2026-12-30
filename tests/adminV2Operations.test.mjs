import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadProjectTypeScript } from "../workers/catalog-api/src/test-support/loadWorker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("Admin V2 layout shell isolates storefront chrome and disables sidebar preloading", () => {
  const gate = read("components/StorefrontChromeGate.tsx");
  assert.match(gate, /pathname === "\/admin"/);
  assert.match(gate, /pathname\.startsWith\("\/admin\/"\)/);
  assert.match(gate, /pathname === "\/homepage-admin"/);

  const shell = read("components/admin/AdminV2Shell.tsx");
  for (const label of ["订单管理", "产品管理", "客户资料管理", "素材库", "首页设置", "退出登录"]) {
    assert.ok(shell.includes(label), `AdminV2Shell must contain nav item: ${label}`);
  }
  const links = shell.match(/<Link\b[\s\S]*?>/g) ?? [];
  assert.ok(links.length >= 2);
  for (const link of links) {
    assert.match(link, /\bprefetch=\{false\}/, `Admin sidebar link must disable auto-prefetch: ${link}`);
  }

  const adminLayout = read("app/admin/layout.tsx");
  assert.match(adminLayout, /export const dynamic = "force-dynamic";/);
  assert.match(adminLayout, /index:\s*false/);
  assert.match(adminLayout, /follow:\s*false/);
  assert.match(adminLayout, /<AdminV2Shell>/);

  const ga = read("components/GoogleAnalytics.tsx");
  assert.match(ga, /pathname === '\/admin'/);
  assert.match(ga, /pathname\.startsWith\('\/admin\/'\)/);
});

test("Admin V2 status mapping keeps payment status and workflow status independent", () => {
  const typesMod = loadProjectTypeScript(path.join(root, "lib/adminOrderTypes.ts"));

  // Cancelled paid order retains payment_confirmed status!
  assert.equal(
    typesMod.deriveAdminPaymentStatus({ status: "cancelled", payment_confirmed_at: "2026-12-20 10:00:00" }),
    "payment_confirmed",
  );
  assert.equal(
    typesMod.deriveAdminWorkflowStatus({ status: "cancelled", payment_confirmed_at: "2026-12-20 10:00:00" }),
    "cancelled",
  );
  assert.equal(
    typesMod.canDeleteAdminOrder({ status: "cancelled", payment_confirmed_at: "2026-12-20 10:00:00" }),
    false,
  );

  // Unpaid cancelled order can be deleted
  assert.equal(
    typesMod.deriveAdminPaymentStatus({ status: "cancelled", payment_confirmed_at: null }),
    "unpaid",
  );
  assert.equal(
    typesMod.canDeleteAdminOrder({ status: "cancelled", payment_confirmed_at: null }),
    true,
  );

  // Payment submitted retains submitted payment state while in pending_payment workflow
  assert.equal(
    typesMod.deriveAdminPaymentStatus({ status: "payment_submitted", transfer_submitted_at: "2026-12-20 10:05:00" }),
    "payment_submitted",
  );
  assert.equal(
    typesMod.deriveAdminWorkflowStatus({ status: "payment_submitted", payment_confirmed_at: null }),
    "pending_payment",
  );

  // Legacy processing status maps to pending_shipment and allows core edit
  assert.equal(typesMod.deriveAdminWorkflowStatus({ status: "processing" }), "pending_shipment");
  assert.equal(typesMod.canEditAdminOrderCore({ status: "processing" }), true);

  // Shipped / completed / cancelled lock core order edits
  assert.equal(typesMod.canEditAdminOrderCore({ status: "shipped" }), false);
  assert.equal(typesMod.canEditAdminOrderCore({ status: "completed" }), false);
  assert.equal(typesMod.canEditAdminOrderCore({ status: "cancelled" }), false);
});

test("Admin V2 clipboard image helper writes real PNG ClipboardItem without forced downloads", () => {
  const clipSource = read("lib/adminImageClipboard.ts");
  assert.match(clipSource, /new ClipboardItem\(\{ "image\/png":/);
  assert.match(clipSource, /navigator\.clipboard\.write/);
  assert.match(clipSource, /convertImageBlobToPng/);
  assert.match(clipSource, /window\.isSecureContext/);
});

test("Admin V2.1 simplified 3-state mapping, 4 tabs / 9 columns, single-page workspace & customer-facing 3-state labels", () => {
  const typesMod = loadProjectTypeScript(path.join(root, "lib/adminOrderTypes.ts"));
  assert.deepEqual({ ...typesMod.deriveAdminSimpleOrderStatus({ status: "pending", payment_confirmed_at: null }) }, { status: "pending_payment", mappingNote: null });
  assert.deepEqual({ ...typesMod.deriveAdminSimpleOrderStatus({ status: "payment_submitted", payment_confirmed_at: null }) }, { status: "pending_payment", mappingNote: null });
  assert.deepEqual({ ...typesMod.deriveAdminSimpleOrderStatus({ status: "shipped", payment_confirmed_at: "2026-12-20 10:00:00" }) }, { status: "paid", mappingNote: null });
  assert.deepEqual({ ...typesMod.deriveAdminSimpleOrderStatus({ status: "completed", payment_confirmed_at: null }) }, { status: "paid", mappingNote: null });
  assert.deepEqual({ ...typesMod.deriveAdminSimpleOrderStatus({ status: "cancelled", payment_confirmed_at: "2026-12-20 10:00:00" }) }, { status: "cancelled", mappingNote: null });
  const anomalous = typesMod.deriveAdminSimpleOrderStatus({ status: "unknown_legacy_state", payment_confirmed_at: null });
  assert.equal(anomalous.status, "pending_payment");
  assert.ok(anomalous.mappingNote && anomalous.mappingNote.includes("unknown_legacy_state"));

  // Customer-facing 3-state labels
  const orderStatusMod = loadProjectTypeScript(path.join(root, "lib/orderStatus.ts"));
  assert.equal(orderStatusMod.orderPaymentStageLabel("created", "en"), "Awaiting Payment");
  assert.equal(orderStatusMod.orderPaymentStageLabel("awaiting_payment", "en"), "Awaiting Payment");
  assert.equal(orderStatusMod.orderPaymentStageLabel("payment_submitted", "en"), "Awaiting Payment");
  assert.equal(orderStatusMod.orderPaymentStageLabel("payment_confirmed", "en"), "Paid");
  assert.equal(orderStatusMod.orderPaymentStageLabel("cancelled", "en"), "Cancelled");
  assert.equal(orderStatusMod.orderPaymentStageLabel("awaiting_payment", "zh"), "待付款");
  assert.equal(orderStatusMod.orderPaymentStageLabel("payment_confirmed", "zh"), "已付款");
  assert.equal(orderStatusMod.orderPaymentStageLabel("cancelled", "zh"), "已取消");

  // Simplified Order List: 4 tabs, WS点击 column, no shipping/delete controls
  const listSrc = read("components/admin/AdminOrderListV2.tsx");
  assert.match(listSrc, /全部订单/);
  assert.match(listSrc, /待付款/);
  assert.match(listSrc, /已付款/);
  assert.match(listSrc, /已取消/);
  assert.doesNotMatch(listSrc, /待发货|已发货|已完成|删除订单|btn-delete-order/);
  assert.match(listSrc, /<th scope="col">WS点击<\/th>/);

  // Single-page Order Workspace V2.2.3: Layer 1 sticky actions -> Layer 2 3-col info -> Layer 3 merged items & structured photos
  const detailSrc = read("components/admin/AdminOrderDetailV2.tsx");
  assert.match(detailSrc, /OrderCustomerManagerModal/);
  assert.match(detailSrc, /OrderStructuredMediaModal/);
  assert.match(detailSrc, /styles\.threeCol/);
  assert.match(detailSrc, /商品明细与实拍/);
  assert.match(detailSrc, /＋ 上传实拍/);
  assert.match(detailSrc, /再看 3 行/);
  assert.match(detailSrc, /收起至 3 行/);
  assert.ok(
    detailSrc.indexOf('data-testid="order-info-three-col"') < detailSrc.indexOf('data-testid="section-order-items"'),
    "Customer/Address/Amounts 3-col block must appear ABOVE the merged order items table",
  );
  assert.doesNotMatch(detailSrc, /OrderProductPhotosPanel/);
  assert.doesNotMatch(detailSrc, /btn-delete-order|btn-confirm-shipment|btn-complete-order|确认发货|完成订单|tracking_number|tracking_carrier/);
  assert.doesNotMatch(detailSrc, /上一页|下一页|第 \{pngPage\} \/ \{pngTotalPages\} 页/);

  // Admin V2.2 root-cause whitespace isolation (resets global storefront section padding inside Admin shell without editing globals.css)
  const shellCss = read("components/admin/AdminV2Shell.module.css");
  assert.match(shellCss, /\.layout section\s*\{[\s\S]*padding:\s*0/);
  assert.match(shellCss, /\.layout main\s*\{[\s\S]*min-height:\s*0/);

  // V2.2.3 Structured upload modal directly reuses shared MediaV3CaseEditor + Taxonomy 2.0 templates
  const structuredModalSrc = read("components/admin/OrderStructuredMediaModal.tsx");
  assert.match(structuredModalSrc, /MediaV3CaseEditor/);
  assert.match(structuredModalSrc, /① 选择商品/);
  assert.match(structuredModalSrc, /② 上传实拍/);
  assert.match(structuredModalSrc, /fit-cases-v3/);

  const caseEditorSrc = read("components/admin/media/MediaV3CaseEditor.tsx");
  assert.match(caseEditorSrc, /实际测量数据（cm）/);
  assert.match(caseEditorSrc, /保存实拍/);
  assert.match(caseEditorSrc, /保存并更换商品/);
  assert.match(caseEditorSrc, /更换商品/);
});
