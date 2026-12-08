import assert from "node:assert/strict";
import test from "node:test";
import { hasQuickDraft, retainPhotoRoles } from "../lib/mediaQuickUpload.ts";

const empty = { photoCount: 0, setupCount: 0, fields: [], measurements: [] };

test("unmodified sessions may close without a discard prompt", () => {
  assert.equal(hasQuickDraft(empty), false);
  assert.equal(hasQuickDraft({ ...empty, fields: ["   "], measurements: [{ value: "", unit: "cm" }] }), false);
});

test("close protection includes every category of draft data and failed tasks", () => {
  for (const changed of [
    { photoCount: 1 }, { setupCount: 1 }, { fields: ["实际尺码"] }, { fields: ["只填了备注"] },
    { measurements: [{ value: "22.5", unit: "cm" }] }, { measurements: [{ value: "", unit: "inch" }] },
    { failedCount: 1 },
  ]) assert.equal(hasQuickDraft({ ...empty, ...changed }), true);
});

test("template changes retain compatible roles and return incompatible files to the same photo queue", () => {
  const file = new Blob(["photo"]);
  const photos = [{ id: "a", file, slot: "front" }, { id: "b", file, slot: "chest-width" }, { id: "c", file, slot: "" }];
  const changed = retainPhotoRoles(photos, new Set(["front", "waist-width"]));
  assert.equal(changed[0], photos[0]);
  assert.deepEqual(changed[1], { ...photos[1], slot: "" });
  assert.equal(changed[1].file, photos[1].file);
  assert.equal(changed[2], photos[2]);
  assert.equal(photos[1].slot, "chest-width");
});
