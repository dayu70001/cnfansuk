import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const templates = await import(path.join(root, "lib/mediaProductTemplates.ts"));
const taxonomy = JSON.parse(fs.readFileSync(path.join(root, "lib/cnfansProductTaxonomy.v2.json"), "utf8"));

test("Taxonomy 2.0 categories and subcategories auto-match the exact V3.1 product media templates", () => {
  for (const cat of taxonomy.categories) {
    const expected = cat.id === "bottoms" ? "bottoms" : cat.id === "co-ords-sets" ? "sets" : "tops";
    assert.equal(templates.resolveProductMediaTemplate({ category: cat.id, subcategory: null }), expected);
    for (const sub of cat.subcategories) {
      assert.equal(
        templates.resolveProductMediaTemplate({ category: cat.id, subcategory: sub.slug }),
        expected,
        `${cat.id}/${sub.slug} should resolve to ${expected}`,
      );
      // Subcategory-only fallback when category is absent
      assert.equal(
        templates.resolveProductMediaTemplate({ category: null, subcategory: sub.slug }),
        expected,
        `missing category with subcategory ${sub.slug} should resolve to ${expected}`,
      );
    }
  }
  // Unknown / missing / non-garment categories NEVER force into Tops
  for (const unknown of [
    { category: null, subcategory: null },
    { category: "", subcategory: "" },
    { category: "shoes", subcategory: "sneakers" },
    { category: "accessories", subcategory: "bags" },
    { category: "unknown-category", subcategory: null },
  ]) {
    assert.equal(templates.resolveProductMediaTemplate(unknown), "generic");
  }
  // Saved explicit template takes precedence
  assert.equal(
    templates.resolveProductMediaTemplate({ category: "tops", subcategory: "t-shirts", savedTemplate: "sets" }),
    "sets",
  );
});

test("Tops (6 slots), Bottoms (4 slots), Sets (10 split slots), and Generic templates match exact V3.1 spec", () => {
  const tops = templates.getProductMediaTemplate("tops");
  assert.equal(tops.allSlots.length, 6);
  assert.deepEqual(tops.sections[0].photoSlots.map((s) => s.zh), ["正面", "背面", "内部"]);
  assert.deepEqual(tops.sections[0].measurementSlots.map((s) => [s.zh, s.en, s.kind, s.measurementKey]), [
    ["平铺胸宽", "Flat Chest Width", "flat-width", "upper:chest-width"],
    ["衣长", "Body Length", "length", "upper:body-length"],
    ["袖长", "Sleeve Length", "length", "upper:sleeve-length"],
  ]);

  const bottoms = templates.getProductMediaTemplate("bottoms");
  assert.equal(bottoms.allSlots.length, 4);
  assert.deepEqual(bottoms.sections[0].photoSlots.map((s) => s.zh), ["正面", "背面"]);
  assert.deepEqual(bottoms.sections[0].measurementSlots.map((s) => [s.zh, s.en, s.kind, s.measurementKey]), [
    ["平铺腰宽", "Flat Waist Width", "flat-width", "trousers:waist-width"],
    ["裤长", "Trouser Length", "length", "trousers:trouser-length"],
  ]);
  // Bottoms must NOT show tops-only slots
  const bottomKeys = new Set(bottoms.allSlots.map((s) => s.key));
  for (const forbidden of ["inside", "chest-width", "body-length", "sleeve-length", "hem-width"]) {
    assert.equal(bottomKeys.has(forbidden), false, `bottoms must not contain ${forbidden}`);
  }

  const sets = templates.getProductMediaTemplate("sets");
  assert.equal(sets.splitSizes, true);
  assert.equal(sets.sections.length, 2);
  assert.equal(sets.sections[0].photoSlots.length + sets.sections[0].measurementSlots.length, 6);
  assert.equal(sets.sections[1].photoSlots.length + sets.sections[1].measurementSlots.length, 4);
  assert.equal(sets.allSlots.length, 10);
  // Flat widths are explicitly flat-width, never circumference
  for (const slot of sets.measurementSlots) {
    assert.notEqual(slot.kind, "circumference");
  }
  assert.equal(sets.measurementSlots.find((s) => s.key === "top-chest-width")?.en, "Flat Chest Width");
  assert.equal(sets.measurementSlots.find((s) => s.key === "bottom-waist-width")?.en, "Flat Waist Width");

  const generic = templates.getProductMediaTemplate("generic");
  assert.equal(generic.measurementSlots.length, 0);
  assert.ok(generic.sections[0].photoSlots.length >= 2);
});

test("switching templates never silently deletes filled photos or collides occupied slots", () => {
  const topPhotos = {
    front: { name: "top-front.jpg" },
    back: { name: "top-back.jpg" },
    inside: { name: "top-inside.jpg" },
    "chest-width": { name: "chest.jpg" },
  };
  const toBottoms = templates.remapSlotsForTemplate(topPhotos, "tops", "bottoms");
  // All 4 photos preserved (front & back mapped, inside & chest-width preserved intact)
  assert.equal(Object.keys(toBottoms).length, 4);
  assert.equal(toBottoms.inside.name, "top-inside.jpg");
  assert.equal(toBottoms["chest-width"].name, "chest.jpg");

  const toSets = templates.remapSlotsForTemplate(topPhotos, "tops", "sets");
  assert.equal(toSets["top-front"].name, "top-front.jpg");
  assert.equal(toSets["top-inside"].name, "top-inside.jpg");
  assert.equal(toSets["top-chest-width"].name, "chest.jpg");

  const bottomPhotos = { front: { name: "pant-front.jpg" }, "waist-width": { name: "waist.jpg" } };
  const bottomToSets = templates.remapSlotsForTemplate(bottomPhotos, "bottoms", "sets");
  assert.equal(bottomToSets["bottom-front"].name, "pant-front.jpg");
  assert.equal(bottomToSets["bottom-waist-width"].name, "waist.jpg");

  // Sets with BOTH top-front and bottom-front switched to tops must retain BOTH without overwriting
  const setPhotos = { "top-front": { name: "tf.jpg" }, "bottom-front": { name: "bf.jpg" } };
  const setToTops = templates.remapSlotsForTemplate(setPhotos, "sets", "tops");
  assert.equal(Object.keys(setToTops).length, 2);
  assert.equal(setToTops.front.name, "tf.jpg");
  assert.equal(setToTops["bottom-front"].name, "bf.jpg");
});

test("sets separate top/bottom sizes default to order size and format cleanly", () => {
  assert.equal(templates.formatCombinedSetSize("XL", "XL"), "XL");
  assert.equal(templates.formatCombinedSetSize("L", "XL"), "上衣 L / 裤子 XL");
  assert.deepEqual(templates.parseInitialSetSizes({ orderSize: "M" }), { topSize: "M", bottomSize: "M" });
  assert.deepEqual(
    templates.parseInitialSetSizes({ actualMadeSize: "上衣 L / 裤子 XL", orderSize: "M" }),
    { topSize: "L", bottomSize: "XL" },
  );
  assert.deepEqual(
    templates.parseInitialSetSizes({ topActualSize: "XXL", bottomActualSize: "XL", actualMadeSize: "XL" }),
    { topSize: "XXL", bottomSize: "XL" },
  );
});

test("CaseEditor UI keeps form interactive during upload, downscales previews, and supports rotation & single-photo retry", () => {
  const editorSrc = fs.readFileSync(path.join(root, "components/admin/media/MediaV3CaseEditor.tsx"), "utf8");
  assert.doesNotMatch(editorSrc, /<fieldset\s+disabled=\{busy\}>/);
  assert.match(editorSrc, /createPreviewThumbnail/);
  assert.match(editorSrc, /rotateImageFile/);
  assert.match(editorSrc, /retrySinglePhoto/);
  assert.match(editorSrc, /privateMedia\(photo\.id,\s*"thumbnail"\)/);
});
