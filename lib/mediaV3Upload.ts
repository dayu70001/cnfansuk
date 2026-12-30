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
  readonly status: number;
  readonly payload?: Record<string, unknown>;
  constructor(message: string, status: number, payload?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

export async function requestMedia<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...init });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const failure = result as { error?: string; duplicate?: boolean; [key: string]: unknown };
    throw new MediaError(
      failure.error || (failure.duplicate ? "该文件已存在，请保留现有素材或选择其他文件。" : `请求失败（HTTP ${response.status}）`),
      response.status,
      failure,
    );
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
  disableBatchInit?: boolean;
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

/**
 * Generates a lightweight downscaled Object URL for admin modal thumbnails so
 * showing 6-10 full-resolution smartphone photos never decodes hundreds of MB of RGBA bitmaps.
 */
export async function createPreviewThumbnail(file: File, maxEdge = 320): Promise<string> {
  if (typeof createImageBitmap === "function") {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      const blob = await webp(bitmap, maxEdge, 0.76);
      return URL.createObjectURL(blob);
    } catch {
      // Fall back to direct object URL when browser cannot decode into OffscreenCanvas.
    } finally {
      bitmap?.close();
    }
  }
  return URL.createObjectURL(file);
}

/**
 * Rotates an image file 90 degrees clockwise in-browser, preserving original resolution and MIME type.
 */
export async function rotateImageFile(file: File): Promise<File> {
  const mime = await actualMime(file);
  if (!mime.startsWith("image/")) throw new Error("仅支持旋转图片文件。");
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const width = bitmap.height;
    const height = bitmap.width;
    let blob: Blob;
    const outputType = mime === "image/png" ? "image/png" : mime === "image/webp" ? "image/webp" : "image/jpeg";
    const quality = outputType === "image/png" ? undefined : 0.94;
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("浏览器无法旋转图片。");
      ctx.translate(width, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(bitmap, 0, 0);
      blob = await canvas.convertToBlob({ type: outputType, quality });
    } else {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("浏览器无法旋转图片。");
      ctx.translate(width, 0);
      ctx.rotate(Math.PI / 2);
      ctx.drawImage(bitmap, 0, 0);
      blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((out) => {
        if (out) resolve(out);
        else reject(new Error("图片旋转编码失败。"));
      }, outputType, quality));
    }
    return new File([blob], file.name, { type: outputType, lastModified: Date.now() });
  } finally {
    bitmap.close();
  }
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
    disableBatchInit: Boolean(override.disableBatchInit),
  };
}

function sendMedia<T = unknown>(url: string, init?: RequestInit, limiter: <R>(task: () => Promise<R>) => Promise<R> = requestSlots) {
  return limiter(() => withRetry(() => requestMedia<T>(url, init), mediaQueueConfig.retryAttempts));
}

export type UploadStage = "original" | "preview";

type SessionInitResult = {
  assetId: string;
  uploadSessionId: string;
  chunkSize: number;
  chunks: number;
  ready?: boolean;
};

type PreparedFile = {
  mimeType: string;
  image: boolean;
  sha256: string;
  bitmap: ImageBitmap | null;
  width: number | null;
  height: number | null;
};

async function prepareFile(draft: UploadDraft, runtime: QueueRuntime): Promise<PreparedFile> {
  const file = draft.file;
  const mimeType = await timed("sniff", file.name, () => actualMime(file));
  const image = mimeType.startsWith("image/");
  if (file.size > (image ? 20 : 50) * 1024 * 1024) throw new Error("图片上限 20 MB，视频上限 50 MB。");
  const needOriginal = !(draft.originalDone && draft.assetId);
  const needVariants = image && !(draft.thumbnailDone && draft.previewDone);
  let bitmap: ImageBitmap | null = null;
  const sha256 = await runtime.prepareSlots(async () => {
    const decodeTask = image && (needOriginal || needVariants)
      ? timed("decode", file.name, () => createImageBitmap(file, { imageOrientation: "from-image" }))
      : Promise.resolve(null);
    const hashTask = needOriginal
      ? timed("sha256", file.name, async () => {
          const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
          return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
        })
      : Promise.resolve("");
    const [decoded, hash] = await Promise.all([decodeTask, hashTask]);
    bitmap = decoded;
    return hash;
  });
  const decoded = bitmap as ImageBitmap | null;
  return {
    mimeType,
    image,
    sha256,
    bitmap: decoded,
    width: decoded?.width ?? null,
    height: decoded?.height ?? null,
  };
}

function buildInitBody(
  draft: UploadDraft,
  batchId: string,
  categoryId: string,
  prep: PreparedFile,
  displayName?: string,
  context?: { productCode?: string; productTitle?: string; orderNumber?: string; orderItemId?: number },
) {
  return {
    batchId,
    clientRequestId: draft.requestId,
    originalFilename: draft.file.name,
    mimeType: prep.mimeType,
    size: draft.file.size,
    sha256: prep.sha256,
    visibility: "private",
    categoryId,
    duplicatePolicy: "skip",
    displayNameBase: (displayName || draft.file.name.replace(/\.[^.]+$/, "") || "素材").slice(0, 150),
    width: prep.width,
    height: prep.height,
    ...(context?.productCode ? { productCode: context.productCode } : {}),
    ...(context?.productTitle ? { productTitle: context.productTitle } : {}),
    ...(context?.orderNumber ? { orderNumber: context.orderNumber } : {}),
    ...(context?.orderItemId ? { orderItemId: context.orderItemId } : {}),
  };
}

async function finishPreparedUpload(
  draft: UploadDraft,
  prep: PreparedFile,
  init: SessionInitResult | null,
  options: {
    precise?: boolean;
    onProgress?: (done: number) => void;
    onStage?: (stage: UploadStage) => void;
    runtime: QueueRuntime;
  },
): Promise<string> {
  const { runtime } = options;
  const file = draft.file;
  let bitmap = prep.bitmap;
  try {
    const needOriginal = !(draft.originalDone && draft.assetId);
    const needVariants = prep.image && !(draft.thumbnailDone && draft.previewDone);
    const variantDefs = [
      ["thumbnail", 400, 0.82, "thumbnailDone"],
      ["preview", options.precise ? 2600 : 1600, options.precise ? 0.94 : 0.88, "previewDone"],
    ] as const;

    // Pipeline WebP variant encoding in parallel with the original upload so CPU work
    // overlaps network latency and the decoded ImageBitmap is released as early as possible.
    let encodedPromises: Map<"thumbnail" | "preview", Promise<Blob>> | null = null;
    const startVariantEncoding = () => {
      if (!bitmap || !needVariants || encodedPromises) return;
      const source = bitmap;
      encodedPromises = new Map();
      const pendingEncodes: Promise<unknown>[] = [];
      for (const [kind, edge, quality, doneKey] of variantDefs) {
        if (draft[doneKey]) continue;
        const p = runtime.prepareSlots(() => timed(`${kind}-encode`, file.name, () => webp(source, edge, quality), { edge, quality }))
          .then((blob) => {
            if (blob.type !== "image/webp") throw new Error("浏览器未生成有效 WebP。");
            return blob;
          });
        // Prevent unhandled rejection if original upload throws before variants are awaited.
        p.catch(() => {});
        encodedPromises.set(kind, p);
        pendingEncodes.push(p);
      }
      void Promise.allSettled(pendingEncodes).then(() => {
        if (bitmap === source) {
          source.close();
          bitmap = null;
        }
      });
    };

    if (needOriginal) {
      if (!init) throw new Error("上传任务初始化缺失。");
      options.onStage?.("original");
      draft.assetId = init.assetId;
      // Start encoding WebP variants immediately while the original bytes are uploading!
      startVariantEncoding();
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
    } else if (needVariants) {
      startVariantEncoding();
    }

    const assetId = draft.assetId as string;
    if (needVariants && encodedPromises) {
      options.onStage?.("preview");
      let stored = variantDefs.filter(([, , , key]) => draft[key]).length;
      if (stored > 0) options.onProgress?.(75 + Math.round(stored / variantDefs.length * 25));
      await Promise.all(variantDefs.map(async ([kind, , , doneKey]) => {
        if (draft[doneKey]) return;
        const blobPromise = encodedPromises!.get(kind);
        if (!blobPromise) return;
        const blob = await blobPromise;
        await timed(`${kind}-upload`, file.name, () => sendMedia(privateMedia(assetId, kind), {
          method: "PUT", headers: { "Content-Type": "image/webp" }, body: blob,
        }, runtime.requestSlots), { bytes: blob.size });
        draft[doneKey] = true;
        stored += 1;
        options.onProgress?.(75 + Math.round(stored / variantDefs.length * 25));
      }));
    }
    draft.complete = true;
    options.onProgress?.(100);
    return assetId;
  } finally {
    bitmap?.close();
    bitmap = null;
  }
}

export async function uploadMedia(draft: UploadDraft, batchId: string, categoryId: string, options: {
  displayName?: string; precise?: boolean; onProgress?: (done: number) => void;
  onStage?: (stage: UploadStage) => void;
  /** Serialises session creation so folder sequence numbers follow the selection order. */
  ordered?: <T>(task: () => Promise<T>) => Promise<T>;
  runtime?: QueueRuntime;
} = {}) {
  if (draft.complete && draft.assetId) return draft.assetId;
  const runtime = options.runtime || resolveRuntime();
  const prep = await prepareFile(draft, runtime);
  let init: SessionInitResult | null = null;
  const needOriginal = !(draft.originalDone && draft.assetId);
  try {
    if (needOriginal) {
      options.onStage?.("original");
      const create = () => timed("session", draft.file.name, () => sendMedia<SessionInitResult>(
        `${mediaApi}/uploads`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(buildInitBody(draft, batchId, categoryId, prep, options.displayName)) },
        runtime.requestSlots,
      ));
      init = await (options.ordered ? options.ordered(create) : create());
    }
  } catch (cause) {
    prep.bitmap?.close();
    throw cause;
  }
  return finishPreparedUpload(draft, prep, init, {
    precise: options.precise,
    onProgress: options.onProgress,
    onStage: options.onStage,
    runtime,
  });
}

export type BatchItemStatus = "waiting" | "original" | "preview" | "done" | "failed";
export type BatchItem = { status: BatchItemStatus; percent: number; error?: string };

export type CaseDraftEntry = {
  draft: UploadDraft;
  categoryId: string;
  precise?: boolean;
  displayName?: string;
  productCode?: string;
  productTitle?: string;
  orderNumber?: string;
  orderItemId?: number;
  reuseExistingOnDuplicate?: boolean;
};

type BatchInitApiItem =
  | { ok: true; status: number; assetId: string; uploadSessionId: string; chunkSize: number; chunks: number; ready?: boolean }
  | { ok: false; status: number; error?: string; duplicate?: boolean; existing?: { id?: string; upload_status?: string } };

const BATCH_INIT_WAVE_SIZE = 12;

async function runWavePipelinedUploads(
  entries: readonly CaseDraftEntry[],
  batchId: string,
  runtime: QueueRuntime,
  callbacks: {
    onStage?: (index: number, stage: UploadStage) => void;
    onProgress?: (index: number, percent: number) => void;
    onDone?: (index: number, assetId: string) => void;
    onFail?: (index: number, message: string) => void;
  },
): Promise<Array<{ ok: true; assetId: string } | { ok: false; error: string }>> {
  const outcomes: Array<{ ok: true; assetId: string } | { ok: false; error: string }> = new Array(entries.length);
  const pendingIndices: number[] = [];

  for (let i = 0; i < entries.length; i += 1) {
    const { draft } = entries[i];
    if (draft.complete && draft.assetId) {
      outcomes[i] = { ok: true, assetId: draft.assetId };
      callbacks.onDone?.(i, draft.assetId);
    } else {
      pendingIndices.push(i);
    }
  }
  if (!pendingIndices.length) return outcomes;

  // Resumes (originalDone) go first, preserving relative order within each group.
  const orderedIndices = [
    ...pendingIndices.filter((i) => entries[i].draft.originalDone && entries[i].draft.assetId),
    ...pendingIndices.filter((i) => !(entries[i].draft.originalDone && entries[i].draft.assetId)),
  ];

  // Sliding-window work queue fed continuously by wave-pipelined batch session init!
  type QueuedWork = { index: number; prep: PreparedFile; init: SessionInitResult | null };
  const readyQueue: QueuedWork[] = [];
  let producerDone = false;
  let batchInitSupported = !runtime.disableBatchInit;
  const consumerWaiters: Array<() => void> = [];
  let notifyProducer: (() => void) | null = null;
  const fallbackOrderedByCategory = new Map<string, { next: number; run: ReturnType<typeof createOrderedExecutor> }>();

  const wakeConsumers = (all = false) => {
    if (all) {
      while (consumerWaiters.length) consumerWaiters.shift()?.();
      return;
    }
    const fn = consumerWaiters.shift();
    fn?.();
  };
  const wakeProducer = () => {
    const fn = notifyProducer;
    notifyProducer = null;
    fn?.();
  };

  const enqueue = (work: QueuedWork) => {
    readyQueue.push(work);
    wakeConsumers(false);
  };

  const getFallbackOrder = (categoryId: string) => {
    let group = fallbackOrderedByCategory.get(categoryId);
    if (!group) {
      group = { next: 0, run: createOrderedExecutor() };
      fallbackOrderedByCategory.set(categoryId, group);
    }
    const position = group.next;
    group.next += 1;
    return { position, run: group.run };
  };

  const producer = (async () => {
    try {
      for (let cursor = 0; cursor < orderedIndices.length; cursor += BATCH_INIT_WAVE_SIZE) {
        // Bounded backpressure keeps decoded bitmaps small even for 100-image uploads.
        while (readyQueue.length >= runtime.fileConcurrency * 2) {
          await new Promise<void>((resolve) => { notifyProducer = resolve; });
        }
        const wave = orderedIndices.slice(cursor, cursor + BATCH_INIT_WAVE_SIZE);

        // Prepare (sniff + decode + sha256) all items in this wave concurrently (bounded by prepareSlots).
        const prepped = await Promise.all(wave.map(async (index) => {
          const entry = entries[index];
          try {
            const prep = await prepareFile(entry.draft, runtime);
            return { index, entry, prep, error: null as string | null };
          } catch (cause) {
            return { index, entry, prep: null as PreparedFile | null, error: cause instanceof Error ? cause.message : "上传失败，请重试。" };
          }
        }));

        const needInit: Array<{ index: number; entry: CaseDraftEntry; prep: PreparedFile }> = [];
        for (const item of prepped) {
          if (item.error || !item.prep) {
            outcomes[item.index] = { ok: false, error: item.error || "图片读取失败。" };
            callbacks.onFail?.(item.index, item.error || "图片读取失败。");
            continue;
          }
          if (item.entry.draft.originalDone && item.entry.draft.assetId) {
            enqueue({ index: item.index, prep: item.prep, init: null });
          } else {
            needInit.push({ index: item.index, entry: item.entry, prep: item.prep });
          }
        }

        if (!needInit.length) continue;

        let batchResponse: { items?: BatchInitApiItem[] } | null = null;
        if (batchInitSupported && needInit.length > 1) {
          try {
            batchResponse = await timed("session-batch", `wave-${cursor}`, () => sendMedia<{ items?: BatchInitApiItem[] }>(
              `${mediaApi}/uploads/batch`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  items: needInit.map(({ entry, prep }) => buildInitBody(entry.draft, batchId, entry.categoryId, prep, entry.displayName, entry)),
                }),
              },
              runtime.requestSlots,
            ), { count: needInit.length });
          } catch (cause) {
            const status = (cause as { status?: number } | null)?.status;
            if (status === 404 || status === 405) {
              batchInitSupported = false;
            } else {
              // Fall back per item so one bad wave request never kills the whole batch.
              batchResponse = null;
            }
          }
        }

        if (batchResponse && Array.isArray(batchResponse.items) && batchResponse.items.length === needInit.length) {
          for (let i = 0; i < needInit.length; i += 1) {
            const item = needInit[i];
            const res = batchResponse.items[i];
            if (res && res.ok) {
              enqueue({
                index: item.index,
                prep: item.prep,
                init: {
                  assetId: res.assetId,
                  uploadSessionId: res.uploadSessionId,
                  chunkSize: res.chunkSize,
                  chunks: res.chunks,
                  ready: res.ready,
                },
              });
            } else {
              item.prep.bitmap?.close();
              const existingId = typeof res?.existing?.id === "string" ? res.existing.id : "";
              const existingReady = res?.existing?.upload_status === "ready";
              if (item.entry.reuseExistingOnDuplicate && res?.duplicate && existingId && existingReady) {
                item.entry.draft.assetId = existingId;
                item.entry.draft.originalDone = true;
                item.entry.draft.thumbnailDone = true;
                item.entry.draft.previewDone = true;
                item.entry.draft.complete = true;
                outcomes[item.index] = { ok: true, assetId: existingId };
                callbacks.onDone?.(item.index, existingId);
              } else {
                const msg = res?.error || (res?.duplicate ? "该文件已存在，请保留现有素材或选择其他文件。" : "创建上传任务失败，请重试。");
                outcomes[item.index] = { ok: false, error: msg };
                callbacks.onFail?.(item.index, msg);
              }
            }
          }
        } else {
          // Single-item or backward-compatible older-Worker fallback: serialize POST /uploads per category.
          for (const item of needInit) {
            const { position, run } = getFallbackOrder(item.entry.categoryId);
            try {
              const init = await run(position, () => timed("session", item.entry.draft.file.name, () => sendMedia<SessionInitResult>(
                `${mediaApi}/uploads`,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(buildInitBody(item.entry.draft, batchId, item.entry.categoryId, item.prep, item.entry.displayName, item.entry)),
                },
                runtime.requestSlots,
              )));
              enqueue({ index: item.index, prep: item.prep, init });
            } catch (cause) {
              item.prep.bitmap?.close();
              const payload = cause instanceof MediaError ? cause.payload : undefined;
              const existing = payload?.existing as { id?: string; upload_status?: string } | undefined;
              if (item.entry.reuseExistingOnDuplicate && payload?.duplicate === true && typeof existing?.id === "string" && existing.upload_status === "ready") {
                item.entry.draft.assetId = existing.id;
                item.entry.draft.originalDone = true;
                item.entry.draft.thumbnailDone = true;
                item.entry.draft.previewDone = true;
                item.entry.draft.complete = true;
                outcomes[item.index] = { ok: true, assetId: existing.id };
                callbacks.onDone?.(item.index, existing.id);
              } else {
                const msg = cause instanceof Error ? cause.message : "上传失败，请重试。";
                outcomes[item.index] = { ok: false, error: msg };
                callbacks.onFail?.(item.index, msg);
              }
            }
          }
        }
      }
    } finally {
      producerDone = true;
      wakeConsumers(true);
    }
  })();

  const workerCount = Math.max(1, Math.min(runtime.fileConcurrency, orderedIndices.length));
  const consumers = Array.from({ length: workerCount }, async () => {
    while (true) {
      const next = readyQueue.shift();
      if (!next) {
        if (producerDone) break;
        await new Promise<void>((resolve) => { consumerWaiters.push(resolve); });
        continue;
      }
      wakeProducer();
      const entry = entries[next.index];
      try {
        const assetId = await finishPreparedUpload(entry.draft, next.prep, next.init, {
          precise: entry.precise,
          onStage: (stage) => callbacks.onStage?.(next.index, stage),
          onProgress: (percent) => callbacks.onProgress?.(next.index, percent),
          runtime,
        });
        outcomes[next.index] = { ok: true, assetId };
        callbacks.onDone?.(next.index, assetId);
      } catch (cause) {
        const msg = cause instanceof Error ? cause.message : "上传失败，请重试。";
        outcomes[next.index] = { ok: false, error: msg };
        callbacks.onFail?.(next.index, msg);
      }
    }
  });

  await Promise.all([producer, ...consumers]);
  return outcomes;
}

/**
 * Uploads CaseEditor drafts with wave-pipelined batch session init and true sliding-window concurrency.
 * Already completed drafts are never re-uploaded; failed items never block healthy ones.
 */
export async function uploadCaseDrafts(
  entries: readonly CaseDraftEntry[],
  batchId: string,
  options: {
    onUpdate?: (items: BatchItem[]) => void;
    runtime?: QueueRuntime;
  } = {},
) {
  const runtime = options.runtime || resolveRuntime();
  const items: BatchItem[] = entries.map(({ draft }) => draft.complete
    ? { status: "done", percent: 100 }
    : { status: "waiting", percent: draft.originalDone ? 75 : 0 });
  const emit = () => options.onUpdate?.(items.map((item) => ({ ...item })));
  const set = (index: number, patch: Partial<BatchItem>) => { Object.assign(items[index], patch); emit(); };
  emit();

  return runWavePipelinedUploads(entries, batchId, runtime, {
    onStage: (index, stage) => set(index, { status: stage }),
    onProgress: (index, percent) => set(index, { percent }),
    onDone: (index) => set(index, { status: "done", percent: 100, error: undefined }),
    onFail: (index, error) => set(index, { status: "failed", error }),
  });
}

/**
 * Uploads drafts with bounded file-level concurrency and wave-pipelined batch session init.
 * Failed files never stop the batch, finished files are skipped on a re-run, and files whose
 * original is stored but whose preview is missing are scheduled first.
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
  emit();

  await runWavePipelinedUploads(
    drafts.map((draft) => ({ draft, categoryId, precise: options.precise(draft) })),
    batchId,
    runtime,
    {
      onStage: (index, stage) => set(index, { status: stage }),
      onProgress: (index, percent) => set(index, { percent }),
      onDone: (index) => set(index, { status: "done", percent: 100, error: undefined }),
      onFail: (index, error) => set(index, { status: "failed", error }),
    },
  );
  return items;
}
