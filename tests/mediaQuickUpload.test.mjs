import assert from "node:assert/strict";
import test from "node:test";
import { detailRoles, initialGarment, measureRoles, namingForQuickPhoto, photoRoles, quickMeasurement, quickUploadHref, reversibleRoles } from "../lib/mediaQuickUpload.ts";

test("photo templates use fixed English roles and preserve the distinction between inside and reversible B", () => {
  assert.deepEqual(photoRoles.upper.map(({ en }) => en), ["Front View", "Back View", "Inside View"]);
  assert.deepEqual(photoRoles.trousers.map(({ en }) => en), ["Front View", "Back View"]);
  assert.deepEqual(reversibleRoles.map(({ en }) => en), [
    "Side A - Front View", "Side A - Back View", "Side B - Front View", "Side B - Back View",
  ]);
  assert.equal(detailRoles.find(({ key }) => key === "custom").en, "Additional View");
  assert.equal(initialGarment("bottoms"), "trousers");
});

test("English naming preserves template role and case number while keeping order number out of metadata", () => {
  const title = "Fixture / Coat ORD-TEST-123";
  const name = namingForQuickPhoto(title, "3XL", measureRoles.upper[0], "实测案例007", "ORD-TEST-123");
  assert.equal(name.base, "Fixture - Coat - 3XL - Case007 - Flat Chest Width");
  assert.equal(name.alt, "Fixture - Coat - Flat Chest Width - Size 3XL");
  assert.equal(namingForQuickPhoto("Coat", "", photoRoles.upper[0]).base, "Coat - Front View");
  assert.doesNotMatch(name.base + name.alt, /ORD-TEST|\.webp/);
});

test("measurement preparation retains original units and keeps component and measurement kind separate", () => {
  assert.equal(quickMeasurement("upper", measureRoles.upper[0], { value: "", unit: "inch" }), null);
  const draft = { value: "22.5", unit: "inch" };
  assert.deepEqual(quickMeasurement("upper", measureRoles.upper[0], draft), {
    key: "upper:chest-width", label: "Flat Chest Width", kind: "flat-width", value: 22.5, unit: "inch",
  });
  const trouser = quickMeasurement("trousers", measureRoles.trousers[1], draft);
  assert.equal(trouser.label, "Trouser Length");
  assert.equal(trouser.key, "trousers:trouser-length");
  assert.throws(() => quickMeasurement("upper", measureRoles.upper[0], { value: "-1", unit: "cm" }), /0.01/);
});

test("the admin shortcut retains the exact stable identity and escapes the order number", () => {
  const href = new URL(quickUploadHref("TEST #A", "ORD/01", 218), "http://localhost");
  assert.equal(href.pathname, "/admin/media");
  assert.deepEqual(Object.fromEntries(href.searchParams), { quick: "1", product: "TEST #A", order: "ORD/01", item: "218" });
  assert.equal(new URL(quickUploadHref("TEST"), "http://localhost").searchParams.has("order"), false);
});
