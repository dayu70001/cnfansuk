import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const queue = await import(path.join(root, "lib/mediaUploadQueue.ts"));

test("createLimiter enforces strict concurrency bound and releases slots on failure", async () => {
  const limit = queue.createLimiter(3);
  let active = 0;
  let peak = 0;
  const tasks = Array.from({ length: 12 }, (_, i) => limit(async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 8));
    active -= 1;
    if (i === 4) throw new Error("synthetic failure");
    return i;
  }));
  const settled = await Promise.allSettled(tasks);
  assert.equal(peak, 3);
  assert.equal(active, 0);
  assert.equal(settled.filter((s) => s.status === "fulfilled").length, 11);
  assert.equal(settled.filter((s) => s.status === "rejected").length, 1);
});

test("runPool bounds concurrency, preserves result order, and isolates single-item failure", async () => {
  let active = 0;
  let peak = 0;
  const items = Array.from({ length: 15 }, (_, i) => i);
  const results = await queue.runPool(items, async (item) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, (item % 3) * 5 + 2));
    active -= 1;
    if (item === 3 || item === 9) throw new Error(`fail-${item}`);
    return item * 10;
  }, 4);
  assert.equal(peak, 4);
  assert.equal(results.length, 15);
  assert.deepEqual(results.map((r) => r.index), items);
  assert.equal(results[3].ok, false);
  assert.equal(results[9].ok, false);
  assert.equal(results[14].ok, true);
  assert.equal(results[14].value, 140);
});

test("createOrderedExecutor runs critical step in ordinal order even on out-of-order arrivals and errors", async () => {
  const ordered = queue.createOrderedExecutor();
  const executionOrder = [];
  const arrivals = [
    { ordinal: 2, delay: 0, fail: false },
    { ordinal: 1, delay: 10, fail: true },
    { ordinal: 0, delay: 20, fail: false },
    { ordinal: 3, delay: 2, fail: false },
  ];
  const outcomes = await Promise.allSettled(arrivals.map(async ({ ordinal, delay, fail }) => {
    await new Promise((r) => setTimeout(r, delay));
    return ordered(ordinal, async () => {
      executionOrder.push(ordinal);
      if (fail) throw new Error(`ordinal-${ordinal}-failed`);
      return ordinal;
    });
  }));
  assert.deepEqual(executionOrder, [0, 1, 2, 3]);
  assert.equal(outcomes[1].status, "rejected");
  assert.equal(outcomes[0].status, "fulfilled");
  assert.equal(outcomes[3].status, "fulfilled");
});

test("withRetry retries transient failures and immediately stops on permanent HTTP statuses", async () => {
  let transientAttempts = 0;
  const ok = await queue.withRetry(async () => {
    transientAttempts += 1;
    if (transientAttempts < 3) throw Object.assign(new Error("503"), { status: 503 });
    return "recovered";
  }, 2, 1);
  assert.equal(ok, "recovered");
  assert.equal(transientAttempts, 3);

  for (const status of [400, 401, 403, 404, 409, 413, 415, 422]) {
    let attempts = 0;
    await assert.rejects(
      () => queue.withRetry(async () => {
        attempts += 1;
        throw Object.assign(new Error(`http-${status}`), { status });
      }, 2, 1),
      new RegExp(`http-${status}`),
    );
    assert.equal(attempts, 1, `status ${status} must not be retried`);
  }
});

test("summarizeProgress reports exact counts across all upload states", () => {
  const summary = queue.summarizeProgress([
    { status: "done", percent: 100 },
    { status: "done", percent: 100 },
    { status: "original", percent: 50 },
    { status: "preview", percent: 80 },
    { status: "waiting", percent: 0 },
    { status: "failed", percent: 75 },
  ]);
  assert.deepEqual(summary, {
    total: 6,
    finished: 2,
    failed: 1,
    running: 2,
    waiting: 1,
    original: 1,
    preview: 1,
    percent: 68,
  });
});

test("V3.0.3 frontend upload pipeline preserves image specs, fast-path fallback, single-refresh and CaseEditor safety", () => {
  const uploadSrc = fs.readFileSync(path.join(root, "lib/mediaV3Upload.ts"), "utf8");
  const mediaV3Src = fs.readFileSync(path.join(root, "components/admin/media/MediaV3.tsx"), "utf8");
  const caseEditorSrc = fs.readFileSync(path.join(root, "components/admin/media/MediaV3CaseEditor.tsx"), "utf8");

  // Image specs preserved without quality reduction
  assert.match(uploadSrc, /\["thumbnail",\s*400,\s*0\.82/);
  assert.match(uploadSrc, /\["preview",\s*options\.precise \? 2600 : 1600,\s*options\.precise \? 0\.94 : 0\.88/);
  // Small-file fast path with backward-compatible fallback to /complete
  assert.match(uploadSrc, /parts\/0\?complete=1/);
  assert.match(uploadSrc, /if \(!putResult\?\.completed\)/);
  // Per-variant resume tracking
  assert.match(uploadSrc, /thumbnailDone\?: boolean/);
  assert.match(uploadSrc, /previewDone\?: boolean/);
  // SimpleUpload refreshes once after batch finishes, and keeps item states on single-file removal
  assert.match(mediaV3Src, /const result = await uploadBatch\(/);
  assert.match(mediaV3Src, /if \(failed\) setError\([\s\S]*else onDone\(\)/);
  assert.match(mediaV3Src, /setItems\(\(current\) => current\.filter\(\(_, idx\) => idx !== i\)\)/);
  // CaseEditor separates concurrent file transfer from ordered /apply and atomic PATCH
  assert.match(caseEditorSrc, /await runPool\(draftEntries,/);
  assert.match(caseEditorSrc, /createOrderedExecutor\(\)/);
  assert.match(caseEditorSrc, /for \(const \[index, \{ role, photo \}\] of entries\.entries\(\)\)/);
  assert.match(caseEditorSrc, /relationsApi\}\/fit-cases-v3\/\$\{caseId\.current\}/);
  // Preserves V3.0.2 public photo guard
  assert.match(caseEditorSrc, /修改实际尺码、移除或替换公开照片前/);
});
