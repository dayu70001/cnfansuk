import { createLimiter, createOrderedExecutor, mediaQueueConfig, runPool, withRetry } from "./mediaUploadQueue";

export const mediaApi = "/api/admin/media";
export const relationsApi = "/api/admin/media-relations";
export type MediaCategory = { id: string; label: string; cases?: boolean };
export const mediaCategories: MediaCategory[] = [
  { id: "cat-product", label: "商品实拍", cases: true },
  { id: "cat-review", label: "客户反馈" },
  { id: "cat-packing", label: "包装物流" },
  { id: "cat-production", label: "工厂素材" },
  { id: "cat-other", label: "其他素材" },
];

// 商品尺寸仍然是独立的存储分类，但在 V3 中和商品实拍共用一个入口。
export const mediaCaseCategories: MediaCategory[] = [
  mediaCategories[0],
  { id: "cat-sizing", label: "商品尺寸", cases: true },
];
export const mediaManagementCategories: MediaCategory[] = [
  ...mediaCaseCategories,
  ...mediaCategories.slice(1),
];

export class MediaError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function requestMedia<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...init });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const failure = result as { error?: string; duplicate?: boolean };
    throw new MediaError(failure.error || (failure.duplicate ? "该文件已存在，请保留现有素材或选择其他文件。" : `请求失败（HTTP ${response.status}）`), response.status);
  }
  return result as T;
}

export function writeMedia<T>(url: string, method: string, data?: unknown) {
  return requestMedia<T>(url, { method, ...(data === undefined ? {} : {
    body: JSON.stringify(data), headers: { "Content-Type": "application/json" },
  }) });
}

export function privateMedia(id: string, variant: "preview" | "thumbnail" | "original") {
  return `${mediaApi}/private/assets/${encodeURIComponent(id)}/${variant}`;
}

export type UploadDraft = {
  file: File;
  requestId: string;
  assetId?: string;
  /** Original bytes are stored and verified; previews may still be missing. */
  originalDone?: boolean;
  /** Private thumbnail WebP is stored. */
  thumbnailDone?: boolean;
  /** Private high-resolution preview WebP is stored. */
  previewDone?: boolean;
  complete?: boolean;
};

export type QueueRuntime = {
  fileConcurrency: number;
  prepareConcurrency: number;
  chunkConcurrency: number;
  requestConcurrency: number;
  requestSlots: <T>(task: () => Promise<T>) => Promise<T>;
  prepareSlots: <T>(task: () => Promise<T>) => Promise<T>;
  disableFastPath?: boolean;
};

export type MediaPerfEvent = { stage: string; ms: number; file: string; detail?: Record<string, unknown> };
type PerfSink = (event: MediaPerfEvent) => void;

// Opt-in diagnostics: set window.__MEDIA_UPLOAD_PERF__ to measure each upload stage.
function perfSink(): PerfSink | undefined {
  return typeof window === "undefined" ? undefined : (window as unknown as { __MEDIA_UPLOAD_PERF__?: PerfSink }).__MEDIA_UPLOAD_PERF__;
}

async function timed<T>(stage: string, file: string, run: () => Promise<T>, detail?: Record<string, unknown>): Promise<T> {
  const sink = perfSink();
  const started = sink ? performance.now() : 0;
  try { return await run(); }
  finally { sink?.({ stage, ms: performance.now() - started, file, detail }); }
}

async function actualMime(file: File) {
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const word = (at: number) => String.fromCharCode(...b.subarray(at, at + 4));
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return "image/jpeg";
  if (b[0] === 137 && word(1).startsWith("PNG")) return "image/png";
  if (word(0) === "RIFF" && word(8) === "WEBP") return "image/webp";
  if (word(4) === "ftyp") return "video/mp4";
  throw new Error("请选择 JPEG、PNG、WebP 或 MP4 文件。");
}

async function webp(bitmap: ImageBitmap, edge: number, quality: number) {
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器无法处理图片。");
    context.drawImage(bitmap, 0, 0, width, height);
    return canvas.convertToBlob({ type: "image/webp", quality });
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("浏览器无法处理图片。");
  context.drawImage(bitmap, 0, 0, width, height);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error("图片编码失败。"));
  }, "image/webp", quality));
}

const requestSlots = createLimiter(mediaQueueConfig.requestConcurrency);
const prepareSlots = createLimiter(mediaQueueConfig.prepareConcurrency);

function clamp(value: unknown, fallback: number, max: number) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.min(max, Math.floor(n)) : fallback;
}

function resolveRuntime(): QueueRuntime {
  const override = typeof window === "undefined"
    ? undefined
    : (window as unknown as { __MEDIA_QUEUE_OVERRIDE__?: Partial<QueueRuntime> }).__MEDIA_QUEUE_OVERRIDE__;
  if (!override) {
    return {
      fileConcurrency: mediaQueueConfig.fileConcurrency,
      prepareConcurrency: mediaQueueConfig.prepareConcurrency,
      chunkConcurrency: mediaQueueConfig.chunkConcurrency,
      requestConcurrency: mediaQueueConfig.requestConcurrency,
      requestSlots,
      prepareSlots,
    };
  }
  const requestConcurrency = clamp(override.requestConcurrency, mediaQueueConfig.requestConcurrency, 16);
  const prepareConcurrency = clamp(override.prepareConcurrency, mediaQueueConfig.prepareConcurrency, 8);
  return {
    fileConcurrency: clamp(override.fileConcurrency, mediaQueueConfig.fileConcurrency, 8),
    prepareConcurrency,
    chunkConcurrency: clamp(override.chunkConcurrency, mediaQueueConfig.chunkConcurrency, 4),
    requestConcurrency,
    requestSlots: createLimiter(requestConcurrency),
    prepareSlots: createLimiter(prepareConcurrency),
    disableFastPath: Boolean(override.disableFastPath),
  };
}

function sendMedia<T = unknown>(url: string, init?: RequestInit, limiter: <R>(task: () => Promise<R>) => Promise<R> = requestSlots) {
  return limiter(() => withRetry(() => requestMedia<T>(url, init), mediaQueueConfig.retryAttempts));
}

export type UploadStage = "original" | "preview";

export async function uploadMedia(draft: UploadDraft, batchId: string, categoryId: string, options: {
  displayName?: string; precise?: boolean; onProgress?: (done: number) => void;
  onStage?: (stage: UploadStage) => void;
  /** Serialises session creation so folder sequence numbers follow the selection order. */
  ordered?: <T>(task: () => Promise<T>) => Promise<T>;
  runtime?: QueueRuntime;
} = {}) {
  if (draft.complete && draft.assetId) return draft.assetId;
  const runtime = options.runtime || resolveRuntime();
  const file = draft.file;
  const mimeType = await timed("sniff", file.name, () => actualMime(file));
  const image = mimeType.startsWith("image/");
  if (file.size > (image ? 20 : 50) * 1024 * 1024) throw new Error("图片上限 20 MB，视频上限 50 MB。");
  let bitmap: ImageBitmap | null = null;
  try {
    const needOriginal = !(draft.originalDone && draft.assetId);
    const needVariants = image && !(draft.thumbnailDone && draft.previewDone);
    const sha256 = await runtime.prepareSlots(async () => {
      if (image && (needOriginal || needVariants)) {
        bitmap = await timed("decode", file.name, () => createImageBitmap(file, { imageOrientation: "from-image" }));
      }
      if (!needOriginal) return "";
      const hash = await timed("sha256", file.name, async () => new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())));
      return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
    });
    if (needOriginal) {
      options.onStage?.("original");
      const decoded = bitmap as ImageBitmap | null;
      const create = () => timed("session", file.name, () => sendMedia<{ assetId: string; uploadSessionId: string; chunkSize: number; chunks: number; ready?: boolean }>(
        `${mediaApi}/uploads`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
          batchId, clientRequestId: draft.requestId, originalFilename: file.name, mimeType, size: file.size, sha256,
          visibility: "private", categoryId, duplicatePolicy: "skip",
          displayNameBase: (options.displayName || file.name.replace(/\.[^.]+$/, "") || "素材").slice(0, 150),
          width: decoded?.width ?? null, height: decoded?.height ?? null,
        }) }, runtime.requestSlots,
      ));
      const init = await (options.ordered ? options.ordered(create) : create());
      draft.assetId = init.assetId;
      if (!init.ready) {
        if (init.chunks === 1 && !runtime.disableFastPath) {
          const putResult = await timed("chunk-direct", file.name, () => sendMedia<{ ok?: boolean; completed?: boolean }>(
            `${mediaApi}/uploads/${init.uploadSessionId}/parts/0?complete=1`,
            { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file },
            runtime.requestSlots,
          ), { index: 0, bytes: file.size, fastPath: true });
          options.onProgress?.(70);
          if (!putResult?.completed) {
            await timed("complete", file.name, () => sendMedia(
              `${mediaApi}/uploads/${init.uploadSessionId}/complete`, { method: "POST" }, runtime.requestSlots,
            ));
          }
        } else {
          let sent = 0;
          const indexes = Array.from({ length: init.chunks }, (_, i) => i);
          const outcome = await runPool(indexes, async (i) => {
            const part = file.slice(i * init.chunkSize, (i + 1) * init.chunkSize);
            await timed("chunk", file.name, () => sendMedia(`${mediaApi}/uploads/${init.uploadSessionId}/parts/${i}`, {
              method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: part,
            }, runtime.requestSlots), { index: i, bytes: part.size });
            sent += 1;
            options.onProgress?.(Math.round(sent / init.chunks * 70));
          }, runtime.chunkConcurrency);
          const failed = outcome.find((item) => !item.ok);
          if (failed && !failed.ok) throw failed.error;
          await timed("complete", file.name, () => sendMedia(
            `${mediaApi}/uploads/${init.uploadSessionId}/complete`, { method: "POST" }, runtime.requestSlots,
          ));
        }
      }
      draft.originalDone = true;
      options.onProgress?.(75);
    }
    const assetId = draft.assetId as string;
    const source = bitmap as ImageBitmap | null;
    if (source && needVariants) {
      options.onStage?.("preview");
      const sizes = [
        ["thumbnail", 400, 0.82, "thumbnailDone"],
        ["preview", options.precise ? 2600 : 1600, options.precise ? 0.94 : 0.88, "previewDone"],
      ] as const;
      let stored = sizes.filter(([, , , key]) => draft[key]).length;
      if (stored > 0) options.onProgress?.(75 + Math.round(stored / sizes.length * 25));
      await Promise.all(sizes.map(async ([kind, edge, quality, doneKey]) => {
        if (draft[doneKey]) return;
        const blob = await runtime.prepareSlots(() => timed(`${kind}-encode`, file.name, () => webp(source, edge, quality), { edge, quality }));
        if (blob.type !== "image/webp") throw new Error("浏览器未生成有效 WebP。");
        await timed(`${kind}-upload`, file.name, () => sendMedia(privateMedia(assetId, kind), {
          method: "PUT", headers: { "Content-Type": "image/webp" }, body: blob,
        }, runtime.requestSlots), { bytes: blob.size });
        draft[doneKey] = true;
        stored += 1;
        options.onProgress?.(75 + Math.round(stored / sizes.length * 25));
      }));
    }
    draft.complete = true;
    options.onProgress?.(100);
    return assetId;
  } finally {
    (bitmap as ImageBitmap | null)?.close();
  }
}

export type BatchItemStatus = "waiting" | "original" | "preview" | "done" | "failed";
export type BatchItem = { status: BatchItemStatus; percent: number; error?: string };

/**
 * Uploads drafts with bounded file-level concurrency. Failed files never stop the
 * batch, finished files are skipped on a re-run, and files whose original is stored
 * but whose preview is missing are scheduled first.
 */
export async function uploadBatch(drafts: UploadDraft[], batchId: string, categoryId: string, options: {
  precise: (draft: UploadDraft) => boolean;
  onUpdate: (items: BatchItem[]) => void;
}) {
  const runtime = resolveRuntime();
  const items: BatchItem[] = drafts.map((draft) => draft.complete
    ? { status: "done", percent: 100 } : { status: "waiting", percent: draft.originalDone ? 75 : 0 });
  const emit = () => options.onUpdate(items.map((item) => ({ ...item })));
  const set = (index: number, patch: Partial<BatchItem>) => { Object.assign(items[index], patch); emit(); };
  const order = drafts.map((_, index) => index).sort((a, b) => Number(!!drafts[b].originalDone) - Number(!!drafts[a].originalDone));
  const ordered = createOrderedExecutor();
  emit();
  await runPool(order, async (index, position) => {
    const draft = drafts[index];
    const noop = () => ordered(position, async () => undefined);
    if (draft.complete) { await noop(); return; }
    if (draft.originalDone) void noop();
    try {
      await uploadMedia(draft, batchId, categoryId, {
        precise: options.precise(draft),
        ordered: (task) => ordered(position, task),
        onStage: (stage) => set(index, { status: stage }),
        onProgress: (percent) => set(index, { percent }),
        runtime,
      });
      set(index, { status: "done", percent: 100, error: undefined });
    } catch (cause) {
      set(index, { status: "failed", error: cause instanceof Error ? cause.message : "上传失败，请重试。" });
    } finally {
      await noop();
    }
  }, runtime.fileConcurrency);
  return items;
}
