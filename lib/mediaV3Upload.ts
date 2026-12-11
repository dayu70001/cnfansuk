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
  complete?: boolean;
};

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

export async function uploadMedia(draft: UploadDraft, batchId: string, categoryId: string, options: {
  displayName?: string; precise?: boolean; onProgress?: (done: number) => void;
} = {}) {
  if (draft.complete && draft.assetId) return draft.assetId;
  const file = draft.file;
  const mimeType = await actualMime(file);
  const image = mimeType.startsWith("image/");
  if (file.size > (image ? 20 : 50) * 1024 * 1024) throw new Error("图片上限 20 MB，视频上限 50 MB。");
  const bitmap = image ? await createImageBitmap(file, { imageOrientation: "from-image" }) : null;
  try {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
    const sha256 = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const init = await writeMedia<{ assetId: string; uploadSessionId: string; chunkSize: number; chunks: number; ready?: boolean }>(
      `${mediaApi}/uploads`, "POST", {
        batchId, clientRequestId: draft.requestId, originalFilename: file.name, mimeType, size: file.size, sha256,
        visibility: "private", categoryId, duplicatePolicy: "skip",
        displayNameBase: (options.displayName || file.name.replace(/\.[^.]+$/, "") || "素材").slice(0, 150),
        width: bitmap?.width ?? null, height: bitmap?.height ?? null,
      },
    );
    draft.assetId = init.assetId;
    if (!init.ready) {
      for (let i = 0; i < init.chunks; i++) {
        const part = file.slice(i * init.chunkSize, (i + 1) * init.chunkSize);
        await requestMedia(`${mediaApi}/uploads/${init.uploadSessionId}/parts/${i}`, {
          method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: part,
        });
        options.onProgress?.(Math.round((i + 1) / init.chunks * 75));
      }
      await writeMedia(`${mediaApi}/uploads/${init.uploadSessionId}/complete`, "POST");
    }
    if (bitmap) {
      for (const [kind, edge, quality] of [
        ["thumbnail",400,0.82], ["preview",options.precise ? 2600 : 1600,options.precise ? 0.94 : 0.88],
      ] as const) {
        const blob = await webp(bitmap, edge, quality);
        if (blob.type !== "image/webp") throw new Error("浏览器未生成有效 WebP。");
        await requestMedia(privateMedia(init.assetId, kind), {
          method: "PUT", headers: { "Content-Type": "image/webp" }, body: blob,
        });
      }
    }
    draft.complete = true;
    options.onProgress?.(100);
    return init.assetId;
  } finally {
    bitmap?.close();
  }
}
