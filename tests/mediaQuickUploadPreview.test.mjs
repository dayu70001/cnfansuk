import assert from "node:assert/strict";
import test from "node:test";
import { quickPhotosBySlot, retainPhotoRoles } from "../lib/mediaQuickUpload.ts";

test("reclassification changes one slot while the previews and upload share the original file", () => {
  const photo = { id: "a", file: new Blob(["photo"]), preview: "blob:a", slot: "front" };
  const other = { id: "b", file: new Blob(["other"]), preview: "blob:b", slot: "back" };
  const original = quickPhotosBySlot([photo, other]);
  assert.deepEqual(original.get("front"), [photo]);
  const moved = { ...photo, slot: "back" };
  const updated = quickPhotosBySlot([moved, other]);
  assert.equal(updated.has("front"), false);
  assert.deepEqual(updated.get("back"), [moved, other]);
  assert.equal(updated.get("back")[0].file, photo.file);
  assert.equal(updated.get("back")[0].preview, photo.preview);
});

test("a duplicate view of the same stable photo id cannot become a second upload", () => {
  const photo = { id: "a", slot: "sleeve-length", preview: "blob:a" };
  const unassigned = retainPhotoRoles([photo], new Set(["front"]))[0];
  const snapshots = [photo, { ...photo }, { ...photo, slot: "front" }, { id: "b", slot: "front" }];
  const photos = quickPhotosBySlot(snapshots);
  assert.equal([...photos.values()].flat().length, 2);
  assert.equal(photos.get("sleeve-length")[0], photo);
  assert.equal(quickPhotosBySlot([unassigned]).get("")[0].id, photo.id);
});
