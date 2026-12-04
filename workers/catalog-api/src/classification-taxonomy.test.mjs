import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadProjectTypeScript } from "./test-support/loadWorker.mjs";

const modulePath = path.join(path.dirname(fileURLToPath(import.meta.url)), "classification.ts");
const classification = loadProjectTypeScript(modulePath);
const taxonomy = loadProjectTypeScript(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../lib/catalogTaxonomy.ts"));
const taxonomyDefinition = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../lib/cnfansProductTaxonomy.v2.json"), "utf8"));

test("Worker title rules use the shared frozen taxonomy and keep ambiguous legacy terms out", () => {
  const cases = [
    ["Men's bomber jacket", "outerwear", "bomber-jackets"],
    ["Padded gilet", "outerwear", "gilets"],
    ["Light windbreaker", "outerwear", "windbreakers"],
    ["Cotton overshirt", "outerwear", "overshirts"],
    ["Polo shirt", "tops", "polo-shirts"],
    ["Crewneck sweatshirt", "tops", "sweatshirts"],
    ["Knitted jumper", "tops", "jumpers"],
    ["Cargo trousers", "bottoms", "cargo-trousers"],
    ["Tracksuit set", "co-ords-sets", "tracksuits"],
  ];
  for (const [title, category, subcategory] of cases) {
    const result = classification.classifyByTitleRules(title);
    assert.equal(result?.category, category, title);
    assert.equal(result?.subcategory, subcategory, title);
  }
  assert.equal(classification.classifyByTitleRules("Sweater"), null);
  assert.equal(classification.classifyByTitleRules("Tracksuit jacket"), null);
  assert.equal(classification.classifyByTitleRules("Shorts set"), null);
});

test("Worker output validation rejects legacy labels and accepts only canonical parent-child pairs", () => {
  assert.equal(taxonomy.isValidCatalogClassification("tops", "jumpers"), true);
  assert.equal(taxonomy.isValidCatalogClassification("tops", "sweaters"), false);
  assert.equal(taxonomy.isValidCatalogClassification("co-ords-sets", "trouser-sets"), false);
  assert.equal(taxonomy.isValidCatalogClassification("co-ords-sets", "shorts-sets"), false);
  const children = taxonomyDefinition.categories.flatMap((parent) => parent.subcategories);
  assert.equal(children.length, 25);
  for (const parent of taxonomyDefinition.categories) {
    for (const child of parent.subcategories) {
      assert.equal(taxonomy.isValidCatalogClassification(parent.id, child.slug), true, `${parent.id}/${child.slug}`);
    }
  }
});
