import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const media = fs.readFileSync(path.join(root, "components/admin/media/MediaLibrary.tsx"), "utf8");
const customer = fs.readFileSync(path.join(root, "components/admin/CustomerCRM.tsx"), "utf8");
const crmWorker = fs.readFileSync(path.join(root, "workers/catalog-api/src/customerCrm.ts"), "utf8");
const foldersWorker = fs.readFileSync(path.join(root, "workers/catalog-api/src/mediaFolders.ts"), "utf8");

test("media files remain staged locally until the user confirms upload", () => {
  const queue = media.slice(media.indexOf("async function queueFiles"), media.indexOf("function updateStagedJob"));
  assert.match(queue, /status: "待确认"/);
  assert.match(queue, /setUploadDialogOpen\(true\)/);
  assert.match(queue, /mediaRequest<\{ duplicates:/);
  assert.doesNotMatch(queue, /mediaRequest\("uploads"/);
  const cancel = media.slice(media.indexOf("function cancelUploadDialog"), media.indexOf("async function confirmUpload"));
  assert.match(cancel, /URL\.revokeObjectURL/);
  assert.match(cancel, /未创建素材记录或上传对象/);
  const confirmation = media.slice(media.indexOf("async function confirmUpload"), media.indexOf("function cancelQueued"));
  assert.match(confirmation, /setUploadDialogOpen\(false\)[\s\S]*await runUploadJobs\(prepared, 3\)/);
  const runner = media.slice(media.indexOf("async function runUploadJobs"), media.indexOf("async function lookupUploadOrder"));
  assert.match(runner, /await Promise\.all/);
  assert.match(runner, /await uploadJob\(current.id\)/);
});

test("manual creation and order import share the complete customer intake form", () => {
  assert.equal((customer.match(/<CustomerIntakeFields\b/g) || []).length, 2);
  assert.match(customer, /JSON\.stringify\(intakeFromForm\(event\.currentTarget\)\)/);
  assert.match(customer, /\.\.\.intakeFromForm\(form\), orderNumber: importPreview\.order\.order_number/);
  assert.match(customer, /原订单尺码只读/);
  assert.match(customer, /不与上方已有档案合并/);
  for (const field of ["heightCm", "weightKg", "bodyChestCm", "upperPitToPitCm", "trouserWaistFlatCm", "trouserInseamCm", "actualMeasurements"]) {
    assert.ok(customer.includes(field), `intake payload should retain ${field}`);
  }
  assert.doesNotMatch(customer, /潜在客户|未确认购买|销售线索|营销跟进/);
});

test("order and manual fit records retain product measurement parts and normalized snapshots", () => {
  for (const field of ["chest_width_cm", "length_cm", "shoulder_cm", "sleeve_cm", "waist_width_cm", "hip_width_cm", "outseam_cm", "inseam_cm", "thigh_width_cm", "rise_cm", "hem_width_cm"]) {
    assert.ok(customer.includes(field), `customer intake should include ${field}`);
    assert.ok(crmWorker.includes(field), `Worker should validate/store ${field}`);
  }
  assert.match(customer, /raw\.itemMeasureUnit === "inch" \? 2\.54 : 1/);
  assert.match(crmWorker, /wearer_size_snapshot_json,actual_measurements_json,order_item_snapshot_json/);
});

test("media folder names use persistent folder counters and case archive hierarchy", () => {
  assert.match(foldersWorker, /product:\$\{categoryKey\}:\$\{productCode\}/);
  assert.match(crmWorker, /product:size-measurements:\$\{productCode\}/);
  assert.match(crmWorker, /size:\$\{productCode\}:\$\{normalizedSize\}/);
  assert.match(crmWorker, /实测案例\$\{String\(caseNumber\)\.padStart\(3, "0"\)\}/);
  assert.match(crmWorker, /display_name=\? \|\| ' - ' \|\| printf\('%03d'/);
});

test("folder and asset moves use a same-category folder picker with explicit product confirmation", () => {
  assert.match(media, /folders\?treeCategory=/);
  assert.match(media, /移动到文件夹/);
  assert.match(media, /确认移动所选素材/);
  assert.match(media, /confirmProductChange/);
  assert.doesNotMatch(media, /输入目标上级文件夹ID/);
  assert.match(foldersWorker, /WITH RECURSIVE tree\(id,parent_id,category_key/);
});
