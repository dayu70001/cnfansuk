"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import styles from "./MediaLibrary.module.css";

type Category = { id: string; name: string; sort_order?: number; is_system?: number; asset_count?: number };
type Reference = { pageName: string; pageUrl: string };
type Asset = {
  id: string;
  display_name: string;
  original_filename: string;
  media_type: "image" | "video";
  original_mime_type: string;
  original_bytes: number;
  public_bytes: number;
  thumbnail_bytes: number;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  category_id: string | null;
  category_name?: string;
  note_zh: string;
  alt_text_en: string;
  visibility: "private" | "public";
  upload_status: "uploading" | "processing" | "ready" | "failed";
  is_archived: number;
  failed_reason?: string;
  public_url: string | null;
  thumbnail_url: string | null;
  tags: string[];
  references: Reference[];
};
type AssetDetail = Omit<Asset, "display_name" | "original_filename" | "media_type" | "original_mime_type" | "original_bytes" | "public_bytes" | "thumbnail_bytes" | "duration_ms" | "category_id" | "category_name" | "note_zh" | "alt_text_en" | "visibility" | "upload_status" | "is_archived" | "public_url" | "thumbnail_url" | "tags" | "references"> & {
  displayName: string;
  originalFilename: string;
  mediaType: "image" | "video";
  originalMimeType: string;
  originalBytes: number;
  durationMs: number | null;
  publicBytes: number;
  thumbnailBytes: number;
  categoryId: string | null;
  categoryName: string;
  note: string;
  altText: string;
  visibility: "private" | "public";
  uploadStatus: "uploading" | "processing" | "ready" | "failed";
  archived: boolean;
  publicUrl: string | null;
  thumbnailUrl: string | null;
  hasPublicFile: boolean;
  hasThumbnail: boolean;
  tags: string[];
  references: Reference[];
};
type Overview = { total: number; images: number; videos: number; public: number; private: number; storageBytes: number };
type Job = {
  id: string;
  file: File;
  batchId: string;
  categoryId: string;
  visibility: "private" | "public";
  publicConsent: boolean;
  tags: string[];
  note: string;
  status: "排队中" | "处理中" | "上传中" | "生成公开版本" | "已完成" | "重复文件" | "失败" | "已取消";
  progress: number;
  error: string;
  assetId?: string;
  originalSessionId?: string;
};
type ApiError = Error & { status?: number; data?: Record<string, unknown> };

const API = "/api/admin/media";
const CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp", "video/mp4"]);

async function mediaRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API}/${path}`, { ...init, cache: "no-store", credentials: "same-origin" });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) {
    const failure = new Error(typeof data.error === "string" ? data.error : `请求失败（${response.status}）`) as ApiError;
    failure.status = response.status;
    failure.data = data;
    throw failure;
  }
  return data as T;
}

function privateOriginalUrl(assetId: string) {
  return `${API}/private/assets/${encodeURIComponent(assetId)}/original`;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function parseTags(value: string) {
  return [...new Set(value.split(/[\n,，、]/).map((tag) => tag.trim()).filter(Boolean))].slice(0, 20);
}

function fileMime(file: File) {
  if (file.type) return file.type.toLowerCase();
  const extension = file.name.toLowerCase().split(".").pop();
  if (extension === "jpg" || extension === "jpeg") return "image/jpeg";
  if (extension === "png") return "image/png";
  if (extension === "webp") return "image/webp";
  if (extension === "mp4") return "video/mp4";
  return "application/octet-stream";
}

function canvasBlob(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("浏览器无法生成WebP图片。")), "image/webp", quality);
  });
}

function createCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("当前浏览器不支持图片处理。");
  return { canvas, context };
}

async function processImage(source: Blob) {
  if (!("createImageBitmap" in window)) throw new Error("当前浏览器缺少图片解码能力，无法安全处理图片。");
  const bitmap = await createImageBitmap(source, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const full = createCanvas(width, height);
    full.context.drawImage(bitmap, 0, 0, width, height);
    const fullBlob = await canvasBlob(full.canvas, 0.88);

    const thumbScale = Math.min(1, 400 / Math.max(bitmap.width, bitmap.height));
    const thumbWidth = Math.max(1, Math.round(bitmap.width * thumbScale));
    const thumbHeight = Math.max(1, Math.round(bitmap.height * thumbScale));
    const thumb = createCanvas(thumbWidth, thumbHeight);
    thumb.context.drawImage(bitmap, 0, 0, thumbWidth, thumbHeight);
    const thumbBlob = await canvasBlob(thumb.canvas, 0.88);
    if (fullBlob.type !== "image/webp" || thumbBlob.type !== "image/webp") throw new Error("浏览器未能生成有效WebP文件。");
    return { fullBlob, thumbBlob, width, height, thumbWidth, thumbHeight, originalWidth: bitmap.width, originalHeight: bitmap.height };
  } finally {
    bitmap.close();
  }
}

async function imageDimensions(source: Blob) {
  if (!("createImageBitmap" in window)) throw new Error("当前浏览器缺少图片解码能力，无法读取图片尺寸。");
  const bitmap = await createImageBitmap(source, { imageOrientation: "from-image" });
  try { return { width: bitmap.width, height: bitmap.height }; }
  finally { bitmap.close(); }
}

async function inspectVideo(file: File, makePoster: boolean) {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.preload = "metadata";
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("浏览器无法读取该视频，请检查文件是否有效。"));
    });
    const durationMs = Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : null;
    let poster: { blob: Blob; width: number; height: number } | null = null;
    if (makePoster && video.videoWidth > 0 && video.videoHeight > 0) {
      try {
        video.currentTime = Math.min(0.2, video.duration > 0 ? video.duration / 10 : 0);
        await new Promise<void>((resolve, reject) => {
          video.onseeked = () => resolve();
          video.onerror = () => reject(new Error("无法读取视频预览帧。"));
        });
        const scale = Math.min(1, 400 / Math.max(video.videoWidth, video.videoHeight));
        const width = Math.max(1, Math.round(video.videoWidth * scale));
        const height = Math.max(1, Math.round(video.videoHeight * scale));
        const frame = createCanvas(width, height);
        frame.context.drawImage(video, 0, 0, width, height);
        poster = { blob: await canvasBlob(frame.canvas, 0.88), width, height };
      } catch {
        poster = null;
      }
    }
    return { durationMs, width: video.videoWidth || null, height: video.videoHeight || null, poster };
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

async function digestFile(file: File) {
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sendParts(sessionId: string, blob: Blob, onProgress: (sent: number) => void) {
  const chunks = Math.ceil(blob.size / CHUNK_BYTES);
  for (let index = 0; index < chunks; index += 1) {
    const part = blob.slice(index * CHUNK_BYTES, Math.min(blob.size, (index + 1) * CHUNK_BYTES));
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch(`${API}/uploads/${encodeURIComponent(sessionId)}/parts/${index}`, {
          method: "PUT", credentials: "same-origin", cache: "no-store",
          headers: { "Content-Type": "application/octet-stream" }, body: part,
        });
        const data = await response.json().catch(() => ({})) as Record<string, unknown>;
        if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : `分片上传失败（${response.status}）`);
        lastError = null;
        break;
      } catch (cause) {
        lastError = cause instanceof Error ? cause : new Error("网络上传失败。");
      }
    }
    if (lastError) throw lastError;
    onProgress(part.size);
  }
}

async function makeUploadSession(assetId: string, target: "public" | "thumbnail", blob: Blob, width: number, height: number) {
  return mediaRequest<{ uploadSessionId: string; chunkSize: number; chunks: number; completed?: boolean }>(
    `assets/${encodeURIComponent(assetId)}/derivatives`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target, size: blob.size, width, height }) },
  );
}

export function MediaLibrary() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [searchText, setSearchText] = useState("");
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [visibilityFilter, setVisibilityFilter] = useState("");
  const [archivedFilter, setArchivedFilter] = useState(false);
  const [sort, setSort] = useState<"created_at" | "size">("created_at");
  const [direction, setDirection] = useState<"desc" | "asc">("desc");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedAsset, setSelectedAsset] = useState<AssetDetail | null>(null);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [uploadCategory, setUploadCategory] = useState("cat-other");
  const [uploadVisibility, setUploadVisibility] = useState<"private" | "public">("private");
  const [publicConsent, setPublicConsent] = useState(false);
  const [uploadTags, setUploadTags] = useState("");
  const [notice, setNotice] = useState("");
  const [bulkCopyFallback, setBulkCopyFallback] = useState("");
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [categoryManagerOpen, setCategoryManagerOpen] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [editingCategoryId, setEditingCategoryId] = useState("");
  const [bulkCategoryId, setBulkCategoryId] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const jobsRef = useRef<Job[]>([]);
  const canceledRef = useRef(new Set<string>());
  const pageSize = 24;

  function replaceJobs(next: Job[]) {
    jobsRef.current = next;
    setJobs(next);
  }

  function updateJob(id: string, patch: Partial<Job>) {
    replaceJobs(jobsRef.current.map((job) => job.id === id ? { ...job, ...patch } : job));
  }

  const loadOverviewAndCategories = useCallback(async () => {
    try {
      const [summary, categoryData] = await Promise.all([
        mediaRequest<Overview>("overview"),
        mediaRequest<{ categories: Category[] }>("categories"),
      ]);
      setOverview(summary);
      setCategories(categoryData.categories);
      setLoadError("");
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "素材统计读取失败。");
    }
  }, []);

  const loadAssets = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: String(pageSize), offset: String(page * pageSize), sort, direction,
        archived: String(archivedFilter), q: query, status: "ready" });
      if (categoryFilter) params.set("categoryId", categoryFilter);
      if (typeFilter) params.set("type", typeFilter);
      if (visibilityFilter) params.set("visibility", visibilityFilter);
      const data = await mediaRequest<{ assets: Asset[]; total: number }>(`assets?${params.toString()}`);
      setAssets(data.assets);
      setTotal(data.total);
      setSelectedIds([]);
      setLoadError("");
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "素材列表读取失败。");
    }
  }, [pageSize, page, sort, direction, archivedFilter, query, categoryFilter, typeFilter, visibilityFilter]);

  function refresh() {
    void Promise.all([loadOverviewAndCategories(), loadAssets()]);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadOverviewAndCategories(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOverviewAndCategories]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void loadAssets(); }, 180);
    return () => window.clearTimeout(timer);
  }, [loadAssets]);
  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(searchText.trim()); setPage(0); }, 250);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  async function uploadDerivative(assetId: string, target: "public" | "thumbnail", blob: Blob, width: number, height: number, onProgress: (sent: number) => void) {
    const session = await makeUploadSession(assetId, target, blob, width, height);
    if (session.completed) return;
    await sendParts(session.uploadSessionId, blob, onProgress);
    await mediaRequest(`uploads/${encodeURIComponent(session.uploadSessionId)}/complete`, { method: "POST" });
  }

  async function uploadJob(jobId: string, batchMetadata?: { categoryId: string; visibility: "private" | "public"; publicConsent: boolean; tags: string[]; batchId: string }) {
    const job = jobsRef.current.find((candidate) => candidate.id === jobId);
    if (!job || canceledRef.current.has(jobId)) return;
    const metadata = batchMetadata || job;
    updateJob(jobId, { status: "处理中", progress: 0, error: "" });
    try {
      const file = job.file;
      const mimeType = fileMime(file);
      if (!ACCEPTED.has(mimeType)) throw new Error("文件格式不受支持。请上传 JPG、JPEG、PNG、WebP 或 MP4；WebM 和 HEIC 暂不支持。");
      const mediaType = mimeType.startsWith("image/") ? "image" : "video";
      if (file.size < 1 || file.size > (mediaType === "image" ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES)) {
        throw new Error(mediaType === "image" ? "图片不能超过20MB。" : "视频不能超过50MB。");
      }
      if (metadata.visibility === "public" && !metadata.publicConsent) throw new Error("公开素材前，请确认素材可公开且不含个人信息。");
      const sha256 = await digestFile(file);
      let imageResult: Awaited<ReturnType<typeof processImage>> | null = null;
      let videoResult: Awaited<ReturnType<typeof inspectVideo>> | null = null;
      if (mediaType === "image" && metadata.visibility === "public") imageResult = await processImage(file);
      const privateImageDimensions = mediaType === "image" && metadata.visibility === "private" ? await imageDimensions(file) : null;
      if (mediaType === "video") videoResult = await inspectVideo(file, metadata.visibility === "public");
      const width = imageResult?.originalWidth || privateImageDimensions?.width || videoResult?.width || null;
      const height = imageResult?.originalHeight || privateImageDimensions?.height || videoResult?.height || null;

      let assetId = job.assetId;
      let originalSessionId = job.originalSessionId;
      if (!assetId || !originalSessionId) {
        let init: { assetId: string; uploadSessionId: string; chunkSize: number; chunks: number };
        try {
          init = await mediaRequest("uploads", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              batchId: metadata.batchId, originalFilename: file.name, mimeType, size: file.size, sha256,
              visibility: metadata.visibility, publicConsent: metadata.publicConsent,
              categoryId: metadata.categoryId, tags: metadata.tags, note: "", altText: "",
              width, height, durationMs: videoResult?.durationMs || null,
            }),
          });
        } catch (cause) {
          const failure = cause as ApiError;
          if (failure.status === 409 && failure.data?.duplicate === true) {
            const existingAsset = failure.data.existing as { display_name?: unknown } | undefined;
            updateJob(jobId, { status: "重复文件", progress: 100, error: typeof existingAsset?.display_name === "string"
              ? `内容与已有素材“${existingAsset.display_name}”一致。` : "该文件内容已存在。" });
            return;
          }
          throw cause;
        }
        assetId = init.assetId;
        originalSessionId = init.uploadSessionId;
        updateJob(jobId, { assetId, originalSessionId });
      }

      const existing = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(assetId)}`).catch(() => null);
      if (existing?.asset.uploadStatus === "ready") {
        const asset = existing.asset;
        if (metadata.visibility === "public" && mediaType === "video" && videoResult?.poster && !asset.hasThumbnail) {
          updateJob(jobId, { status: "生成公开版本" });
          await uploadDerivative(assetId, "thumbnail", videoResult.poster.blob, videoResult.poster.width, videoResult.poster.height,
            (sent) => updateJob(jobId, { progress: Math.min(99, Math.round((sent / Math.max(videoResult.poster?.blob.size || 1, 1)) * 100)) }));
        }
        updateJob(jobId, { status: "已完成", progress: 100, error: "" });
        return;
      }

      if (existing?.asset.uploadStatus !== "processing") {
        updateJob(jobId, { status: "上传中" });
        await sendParts(originalSessionId, file, (sent) => {
          const current = jobsRef.current.find((candidate) => candidate.id === jobId);
          updateJob(jobId, { progress: Math.min(95, (current?.progress || 0) + Math.round(sent / file.size * 60)) });
        });
        try {
          await mediaRequest(`uploads/${encodeURIComponent(originalSessionId)}/complete`, { method: "POST" });
        } catch (cause) {
          const failure = cause as ApiError;
          if (failure.status === 409 && failure.data?.duplicate === true) {
            updateJob(jobId, { status: "重复文件", progress: 100, error: typeof (failure.data.existing as { display_name?: unknown })?.display_name === "string"
              ? `内容与已有素材“${(failure.data.existing as { display_name: string }).display_name}”一致。`
              : "该文件内容已存在。" });
            return;
          }
          throw cause;
        }
      }

      const ready = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(assetId)}`);
      if (ready.asset.visibility === "public" && ready.asset.mediaType === "video" && ready.asset.uploadStatus === "processing") {
        await mediaRequest(`assets/${encodeURIComponent(assetId)}/retry-public`, { method: "POST" });
      }
      if (ready.asset.visibility === "public" && ready.asset.mediaType === "image") {
        if (!imageResult) {
          const response = await fetch(privateOriginalUrl(assetId), { credentials: "same-origin", cache: "no-store" });
          if (!response.ok) throw new Error("已上传原图，但读取私有原图用于生成公开版本失败。");
          imageResult = await processImage(await response.blob());
        }
        updateJob(jobId, { status: "生成公开版本", progress: Math.max(75, jobsRef.current.find((candidate) => candidate.id === jobId)?.progress || 0) });
        if (!ready.asset.hasPublicFile) await uploadDerivative(assetId, "public", imageResult.fullBlob, imageResult.width, imageResult.height, () => undefined);
        const beforeThumb = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(assetId)}`);
        if (!beforeThumb.asset.hasThumbnail) await uploadDerivative(assetId, "thumbnail", imageResult.thumbBlob,
          imageResult.thumbWidth, imageResult.thumbHeight, () => undefined);
      } else if (ready.asset.visibility === "public" && ready.asset.mediaType === "video" && videoResult?.poster && !ready.asset.hasThumbnail) {
        updateJob(jobId, { status: "生成公开版本", progress: 90 });
        await uploadDerivative(assetId, "thumbnail", videoResult.poster.blob, videoResult.poster.width, videoResult.poster.height, () => undefined);
      }
      updateJob(jobId, { status: "已完成", progress: 100, error: "" });
      setNotice(`“${file.name}”已安全上传。公开地址只在公开文件处理完成后生成。`);
    } catch (cause) {
      const failure = cause as ApiError;
      updateJob(jobId, { status: "失败", error: failure.message || "上传失败，请重试。" });
    }
  }

  async function queueFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (!files.length) return;
    if (files.length > 100) { setNotice("单批最多选择100个文件，请分批上传。"); return; }
    if (uploadVisibility === "public" && !publicConsent) { setNotice("选择公开前，请勾选公开权限确认。"); return; }
    const batchId = crypto.randomUUID();
    const metadata = { categoryId: uploadCategory || "cat-other", visibility: uploadVisibility, publicConsent,
      tags: parseTags(uploadTags), batchId };
    const newJobs: Job[] = files.map((file) => ({ id: crypto.randomUUID(), file, batchId, categoryId: metadata.categoryId,
      visibility: metadata.visibility, publicConsent: metadata.publicConsent, tags: metadata.tags, note: "",
      status: "排队中", progress: 0, error: "" }));
    replaceJobs([...jobsRef.current, ...newJobs]);
    let cursor = 0;
    const runners = Array.from({ length: Math.min(3, newJobs.length) }, async () => {
      while (cursor < newJobs.length) {
        const current = newJobs[cursor++];
        if (canceledRef.current.has(current.id)) continue;
        await uploadJob(current.id, metadata);
      }
    });
    await Promise.all(runners);
    await loadOverviewAndCategories();
    await loadAssets();
  }

  function cancelQueued(job: Job) {
    if (job.status !== "排队中") return;
    canceledRef.current.add(job.id);
    updateJob(job.id, { status: "已取消", error: "已取消尚未开始的任务。" });
  }

  function retryJob(job: Job) {
    if (job.status !== "失败") return;
    canceledRef.current.delete(job.id);
    void uploadJob(job.id);
  }

  async function openDetails(assetId: string) {
    setBusy(true);
    try {
      const data = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(assetId)}`);
      setSelectedAsset(data.asset);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "素材详情读取失败。");
    } finally { setBusy(false); }
  }

  async function saveDetails() {
    if (!selectedAsset) return;
    setBusy(true);
    try {
      const data = await mediaRequest<{ asset: AssetDetail; notice?: string }>(`assets/${encodeURIComponent(selectedAsset.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ displayName: selectedAsset.displayName, categoryId: selectedAsset.categoryId,
          tags: selectedAsset.tags, note: selectedAsset.note, altText: selectedAsset.altText,
          visibility: selectedAsset.visibility, references: selectedAsset.references }),
      });
      setSelectedAsset(data.asset);
      setNotice(data.notice || "素材信息已保存；素材地址保持不变。");
      await Promise.all([loadAssets(), loadOverviewAndCategories()]);
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "保存失败。"); }
    finally { setBusy(false); }
  }

  async function toggleVisibility(asset: AssetDetail) {
    setBusy(true);
    try {
      if (asset.visibility === "public") {
        if (!window.confirm("确认撤销公开？公开对象会从素材存储移除，但浏览器/CDN缓存及已下载副本无法立即收回。")) return;
        const data = await mediaRequest<{ asset: AssetDetail; notice?: string }>(`assets/${encodeURIComponent(asset.id)}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ displayName: asset.displayName, categoryId: asset.categoryId,
            tags: asset.tags, note: asset.note, altText: asset.altText, references: asset.references, visibility: "private" }),
        });
        setSelectedAsset(data.asset);
        setNotice(data.notice || "已撤销公开，并移除素材库公开对象。");
      } else {
        if (!window.confirm("确认公开此素材？请确认画面中没有姓名、地址、电话、聊天记录、订单信息或其他个人资料。公开后任何人都可能访问并下载。")) return;
        const data = await mediaRequest<{ asset: AssetDetail; needsDerivatives?: boolean; alreadyPublic?: boolean }>(
          `assets/${encodeURIComponent(asset.id)}/prepare-public`,
          { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ publicConsent: true }) },
        );
        let nextAsset = data.asset;
        if (asset.mediaType === "image" && data.needsDerivatives) {
          const response = await fetch(privateOriginalUrl(asset.id), { credentials: "same-origin", cache: "no-store" });
          if (!response.ok) throw new Error("已进入公开处理，但无法读取私有原图。");
          const converted = await processImage(await response.blob());
          await uploadDerivative(asset.id, "public", converted.fullBlob, converted.width, converted.height, () => undefined);
          const afterFull = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(asset.id)}`);
          if (!afterFull.asset.hasThumbnail) await uploadDerivative(asset.id, "thumbnail", converted.thumbBlob,
            converted.thumbWidth, converted.thumbHeight, () => undefined);
          const finalData = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(asset.id)}`);
          nextAsset = finalData.asset;
        } else if (asset.mediaType === "video" && !data.asset.hasThumbnail) {
          const response = await fetch(privateOriginalUrl(asset.id), { credentials: "same-origin", cache: "no-store" });
          if (!response.ok) throw new Error("已公开视频，但读取私有原文件生成预览图失败。");
          const source = await response.blob();
          const videoFile = new File([source], asset.originalFilename, { type: asset.originalMimeType });
          const videoData = await inspectVideo(videoFile, true);
          if (videoData.poster) {
            await uploadDerivative(asset.id, "thumbnail", videoData.poster.blob, videoData.poster.width, videoData.poster.height, () => undefined);
            const finalData = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(asset.id)}`);
            nextAsset = finalData.asset;
          }
        }
        setSelectedAsset(nextAsset);
        setNotice("公开版本已处理并可访问；原始文件仍保留在私有存储中。");
      }
      await Promise.all([loadAssets(), loadOverviewAndCategories()]);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "公开状态更新失败。");
      if (asset.visibility === "private") {
        await mediaRequest(`assets/${encodeURIComponent(asset.id)}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ displayName: asset.displayName, categoryId: asset.categoryId,
            tags: asset.tags, note: asset.note, altText: asset.altText, references: asset.references, visibility: "private" }),
        }).catch(() => undefined);
        await openDetails(asset.id);
      } else {
        await openDetails(asset.id);
        await Promise.all([loadAssets(), loadOverviewAndCategories()]);
      }
    } finally { setBusy(false); }
  }

  async function setArchived(asset: AssetDetail, archived: boolean) {
    setBusy(true);
    try {
      await mediaRequest(`assets/${encodeURIComponent(asset.id)}/${archived ? "archive" : "restore"}`, { method: "POST" });
      setSelectedAsset({ ...asset, archived });
      setNotice(archived ? "已归档；原公开地址仍然有效。" : "已恢复素材。原公开地址保持不变。");
      await Promise.all([loadAssets(), loadOverviewAndCategories()]);
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "操作失败。"); }
    finally { setBusy(false); }
  }

  async function copyText(value: string, success: string) {
    try { await navigator.clipboard.writeText(value); setNotice(success); }
    catch { setNotice("浏览器未允许复制，请检查剪贴板权限。"); }
  }

  async function copySelected(markdown: boolean) {
    const chosen = assets.filter((asset) => selectedIds.includes(asset.id) && asset.public_url);
    if (!chosen.length) { setNotice("所选素材中没有已公开且可复制的地址。"); return; }
    const content = chosen.map((asset) => markdown
      ? `![${asset.alt_text_en || asset.display_name}](${asset.public_url})`
      : asset.public_url).join("\n");
    await copyText(content, `已复制${chosen.length}条${markdown ? "Markdown引用" : "公开地址"}，每条独立一行。`);
  }

  async function publishImageAsset(assetId: string) {
    const current = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(assetId)}`);
    let asset = current.asset;
    if (asset.mediaType !== "image") throw new Error(`“${asset.displayName}”不是图片，未进行公开。`);
    if (asset.visibility === "public" && asset.uploadStatus === "ready" && asset.publicUrl) return asset.publicUrl;
    if (asset.uploadStatus !== "ready") throw new Error(`“${asset.displayName}”尚未完成上传，未进行公开。`);

    const prepared = await mediaRequest<{ asset: AssetDetail; needsDerivatives?: boolean }>(
      `assets/${encodeURIComponent(asset.id)}/prepare-public`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ publicConsent: true }) },
    );
    asset = prepared.asset;
    if (prepared.needsDerivatives) {
      const response = await fetch(privateOriginalUrl(asset.id), { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error(`“${asset.displayName}”已进入公开处理，但无法读取私有原图。`);
      const converted = await processImage(await response.blob());
      if (!asset.hasPublicFile) await uploadDerivative(asset.id, "public", converted.fullBlob, converted.width, converted.height, () => undefined);
      const afterFull = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(asset.id)}`);
      if (!afterFull.asset.hasThumbnail) await uploadDerivative(asset.id, "thumbnail", converted.thumbBlob,
        converted.thumbWidth, converted.thumbHeight, () => undefined);
    }
    const finalData = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(asset.id)}`);
    if (finalData.asset.visibility !== "public" || finalData.asset.uploadStatus !== "ready" || !finalData.asset.publicUrl) {
      throw new Error(`“${asset.displayName}”的公开版本尚未就绪。`);
    }
    return finalData.asset.publicUrl;
  }

  async function publishSelectedImagesAndCopy() {
    const chosen = assets.filter((asset) => selectedIds.includes(asset.id));
    if (!chosen.length) return;
    if (chosen.some((asset) => asset.media_type !== "image")) {
      setNotice("批量公开仅支持图片；请取消选择视频后重试。没有素材被公开。");
      return;
    }
    if (!window.confirm(`将逐张公开所选 ${chosen.length} 张图片，并在完成后复制全部公开地址。公开后任何人都可能访问和下载；请先确认素材不含个人信息。`)) return;
    setBusy(true);
    setBulkCopyFallback("");
    const urls: string[] = [];
    const failures: string[] = [];
    try {
      for (const asset of chosen) {
        try {
          urls.push(await publishImageAsset(asset.id));
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : "公开处理失败。";
          failures.push(`${asset.display_name}：${message}`);
          // A partially prepared image must remain private if its public derivatives fail.
          try {
            const current = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(asset.id)}`);
            if (current.asset.visibility === "public") {
              await mediaRequest(`assets/${encodeURIComponent(asset.id)}`, {
                method: "PATCH", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  displayName: current.asset.displayName,
                  categoryId: current.asset.categoryId,
                  tags: current.asset.tags,
                  references: current.asset.references,
                  note: current.asset.note,
                  altText: current.asset.altText,
                  visibility: "private",
                }),
              });
              const restored = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(asset.id)}`);
              if (restored.asset.visibility !== "private" || restored.asset.publicUrl) {
                throw new Error("撤销状态未确认");
              }
            }
          } catch {
            failures.push(`${asset.display_name}：自动撤销未确认，请在列表中检查公开状态并重试。`);
          }
        }
      }
      if (urls.length) {
        const content = urls.join("\n");
        try {
          await navigator.clipboard.writeText(content);
          setNotice(`已公开并复制 ${urls.length} 张图片的地址。${failures.length ? `另有 ${failures.length} 张失败，详情：${failures.join("；")}` : ""}`);
        } catch {
          setBulkCopyFallback(content);
          setNotice(`已公开 ${urls.length} 张图片，但浏览器未允许自动复制。请使用下方按钮复制地址。${failures.length ? `另有 ${failures.length} 张失败：${failures.join("；")}` : ""}`);
        }
      } else {
        setNotice(`没有图片成功公开。${failures.join("；") || "请重试。"}`);
      }
      await Promise.all([loadAssets(), loadOverviewAndCategories()]);
    } finally {
      setBusy(false);
    }
  }

  async function bulkApply(action: "category" | "archive" | "restore") {
    if (!selectedIds.length) return;
    setBusy(true);
    try {
      const endpoint = action === "category" ? "bulk-category" : action === "archive" ? "bulk-archive" : "bulk-restore";
      const data = await mediaRequest<{ changed: number }>(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedIds, categoryId: bulkCategoryId || null }),
      });
      setNotice(`已完成批量操作，影响 ${data.changed} 件素材。`);
      await Promise.all([loadAssets(), loadOverviewAndCategories()]);
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "批量操作失败。"); }
    finally { setBusy(false); }
  }

  async function saveCategory() {
    const name = categoryName.trim();
    if (!name) { setNotice("请填写分类名称。"); return; }
    setBusy(true);
    try {
      const path = editingCategoryId ? `categories/${encodeURIComponent(editingCategoryId)}` : "categories";
      await mediaRequest(path, { method: editingCategoryId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      setCategoryName(""); setEditingCategoryId("");
      await loadOverviewAndCategories();
      setNotice("分类已保存；不会移动或重命名任何 R2 文件。");
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "分类保存失败。"); }
    finally { setBusy(false); }
  }

  function startCategoryEdit(category: Category) {
    setEditingCategoryId(category.id);
    setCategoryName(category.name);
  }

  function openPreview(assetId: string) {
    const index = assets.findIndex((asset) => asset.id === assetId);
    if (index >= 0) setPreviewIndex(index);
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const previewAsset = previewIndex === null ? null : assets[previewIndex] || null;
  const hasUploadWork = jobs.some((job) => ["排队中", "处理中", "上传中", "生成公开版本"].includes(job.status));

  return (
    <section className={styles.shell}>
      <header className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>管理后台 · 媒体管理</p>
          <h1>素材库</h1>
          <p>集中管理网站图片与视频。原始文件始终保存在受保护的私有存储中。</p>
        </div>
        <div className={styles.headingActions}>
          <Link className={styles.secondaryButton} href="/admin">返回管理后台</Link>
          <button className={styles.secondaryButton} type="button" onClick={refresh} disabled={busy || hasUploadWork}>刷新数据</button>
        </div>
      </header>

      {loadError && <p className={styles.errorBanner} role="alert">{loadError}</p>}
      {notice && <div className={styles.notice} role="status"><span>{notice}</span><button type="button" onClick={() => setNotice("")} aria-label="关闭提示">×</button></div>}
      {bulkCopyFallback && <div className={styles.copyFallback} role="status"><span>本批公开地址已准备好。</span><button type="button" onClick={() => void copyText(bulkCopyFallback, "已复制本批全部公开地址。")}>复制本批全部地址</button></div>}

      <div className={styles.stats} aria-live="polite">
        <Stat label="素材总数" value={overview?.total} />
        <Stat label="图片" value={overview?.images} />
        <Stat label="视频" value={overview?.videos} />
        <Stat label="已公开" value={overview?.public} />
        <Stat label="私有素材" value={overview?.private} />
        <Stat label="存储用量" value={overview ? formatBytes(overview.storageBytes) : undefined} />
      </div>

      <section className={styles.uploadPanel} aria-labelledby="media-upload-title">
        <div className={styles.sectionHeader}>
          <div><h2 id="media-upload-title">批量上传</h2><p>单批最多100个文件，默认并发3个；上传失败可重试。</p></div>
          <button type="button" className={styles.primaryButton} onClick={() => fileInput.current?.click()} disabled={busy}>选择文件</button>
          <input ref={fileInput} className={styles.hiddenInput} type="file" multiple accept=".jpg,.jpeg,.png,.webp,.mp4" onChange={(event) => {
            if (event.target.files) void queueFiles(event.target.files);
            event.currentTarget.value = "";
          }} />
        </div>
        <div className={styles.dropZone} onDragOver={(event) => { event.preventDefault(); event.currentTarget.dataset.dragging = "true"; }}
          onDragLeave={(event) => { delete event.currentTarget.dataset.dragging; }}
          onDrop={(event) => { event.preventDefault(); delete event.currentTarget.dataset.dragging; void queueFiles(event.dataTransfer.files); }}>
          <strong>将图片或视频拖到这里</strong>
          <span>图片：JPG / JPEG / PNG / WebP，最大20MB；视频：MP4，最大50MB。WebM 和 HEIC 暂不支持。</span>
          <span>图片在浏览器端自动纠正方向、缩放到最长边1600px、转WebP并生成400px缩略图；公开原图不会携带EXIF。</span>
        </div>
        <div className={styles.uploadOptions}>
          <label>批量分类<select value={uploadCategory} onChange={(event) => setUploadCategory(event.target.value)}>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <label>初始状态<select value={uploadVisibility} onChange={(event) => setUploadVisibility(event.target.value as "private" | "public")}>
            <option value="private">私有（默认）</option><option value="public">公开（需确认权限）</option>
          </select></label>
          <label>批量标签<input value={uploadTags} onChange={(event) => setUploadTags(event.target.value)} placeholder="用逗号分隔多个标签" /></label>
          <label className={styles.consentRow}><input type="checkbox" checked={publicConsent} onChange={(event) => setPublicConsent(event.target.checked)} />我已确认选择公开时，素材可公开展示且不含个人信息</label>
        </div>
        <p className={styles.privacyNotice}>客户聊天、物流面单、个人照片及含姓名、地址、电话或订单信息的素材请保持私有。删除EXIF不代表画面中的个人信息已脱敏。</p>
        {jobs.length > 0 && <div className={styles.queue}>
          <div className={styles.queueHeader}><h3>上传任务</h3><button type="button" onClick={() => replaceJobs(jobsRef.current.filter((job) => !["已完成", "重复文件", "已取消"].includes(job.status)))} disabled={hasUploadWork}>清除已完成任务</button></div>
          {jobs.map((job) => <div className={styles.job} key={job.id}>
            <div className={styles.jobFile}><strong>{job.file.name}</strong><span>{formatBytes(job.file.size)} · {job.status}</span>{job.error && <small>{job.error}</small>}</div>
            <progress max={100} value={job.progress} aria-label={`${job.file.name}上传进度`} />
            {job.status === "排队中" && <button type="button" onClick={() => cancelQueued(job)}>取消</button>}
            {job.status === "失败" && <button type="button" onClick={() => retryJob(job)}>重试</button>}
          </div>)}
        </div>}
      </section>

      <section className={styles.library} aria-labelledby="media-list-title">
        <div className={styles.sectionHeader}>
          <div><h2 id="media-list-title">素材列表</h2><p>{total} 件 · 第 {page + 1} / {pageCount} 页</p></div>
          <button type="button" className={styles.secondaryButton} onClick={() => setCategoryManagerOpen(true)}>管理分类</button>
        </div>
        <div className={styles.filters}>
          <label className={styles.searchLabel}>搜索<input type="search" placeholder="名称、标签、分类或素材ID" value={searchText} onChange={(event) => setSearchText(event.target.value)} /></label>
          <label>分类<select value={categoryFilter} onChange={(event) => { setCategoryFilter(event.target.value); setPage(0); }}><option value="">全部分类</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
          <label>类型<select value={typeFilter} onChange={(event) => { setTypeFilter(event.target.value); setPage(0); }}><option value="">全部类型</option><option value="image">图片</option><option value="video">视频</option></select></label>
          <label>公开状态<select value={visibilityFilter} onChange={(event) => { setVisibilityFilter(event.target.value); setPage(0); }}><option value="">全部状态</option><option value="public">公开</option><option value="private">私有</option></select></label>
          <label>排序<select value={sort} onChange={(event) => setSort(event.target.value as "created_at" | "size")}><option value="created_at">上传时间</option><option value="size">原始大小</option></select></label>
          <label>顺序<select value={direction} onChange={(event) => setDirection(event.target.value as "desc" | "asc")}><option value="desc">从新到旧 / 大到小</option><option value="asc">从旧到新 / 小到大</option></select></label>
          <label className={styles.archiveFilter}><input type="checkbox" checked={archivedFilter} onChange={(event) => { setArchivedFilter(event.target.checked); setPage(0); }} />只看已归档</label>
        </div>

        {selectedIds.length > 0 && <div className={styles.bulkBar}>
          <strong>已选 {selectedIds.length} 件</strong>
          <button type="button" disabled={busy} onClick={() => void publishSelectedImagesAndCopy()}>批量公开并复制全部图片地址</button>
          <button type="button" onClick={() => void copySelected(false)}>复制公开地址</button>
          <button type="button" onClick={() => void copySelected(true)}>复制Markdown引用</button>
          <select value={bulkCategoryId} onChange={(event) => setBulkCategoryId(event.target.value)} aria-label="批量移动到分类">
            <option value="">选择批量分类</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
          <button type="button" disabled={!bulkCategoryId || busy} onClick={() => void bulkApply("category")}>应用分类</button>
          {archivedFilter ? <button type="button" disabled={busy} onClick={() => void bulkApply("restore")}>批量恢复</button>
            : <button type="button" disabled={busy} onClick={() => void bulkApply("archive")}>批量归档</button>}
          <button type="button" onClick={() => setSelectedIds([])}>取消选择</button>
        </div>}

        {assets.length === 0 ? <div className={styles.empty}>{overview === null ? "正在读取素材目录…" : "没有符合条件的素材。"}</div> :
          <div className={styles.grid}>{assets.map((asset) => <article className={styles.assetCard} key={asset.id}>
            <label className={styles.selectBox}><input type="checkbox" checked={selectedIds.includes(asset.id)} onChange={(event) => setSelectedIds((old) => event.target.checked ? [...old, asset.id] : old.filter((id) => id !== asset.id))} /><span className={styles.srOnly}>选择{asset.display_name}</span></label>
            <button className={styles.previewButton} type="button" onClick={() => openPreview(asset.id)} aria-label={`预览${asset.display_name}`}>
              {asset.media_type === "image" ? <img src={asset.thumbnail_url || (asset.visibility === "private" ? privateOriginalUrl(asset.id) : "")} alt={asset.alt_text_en || asset.display_name} loading="lazy" /> : asset.thumbnail_url
                ? <img src={asset.thumbnail_url} alt={asset.display_name} loading="lazy" /> : <span className={styles.videoPlaceholder}>▶ 视频预览</span>}
              {asset.media_type === "video" && <span className={styles.playBadge}>▶</span>}
            </button>
            <div className={styles.assetInfo}>
              <h3 title={asset.display_name}>{asset.display_name}</h3>
              <p>{asset.category_name || "未分类"} · {asset.media_type === "image" ? "图片" : "视频"} · {asset.visibility === "public" ? "公开" : "私有"}</p>
              <p>{formatBytes(asset.original_bytes)}{asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ""}</p>
            </div>
            <div className={styles.cardActions}>
              <button type="button" onClick={() => void copyText(asset.public_url || "", asset.public_url ? "已复制素材公开地址。" : "私有素材没有公开地址。")} disabled={!asset.public_url}>复制地址</button>
              <button type="button" onClick={() => void openDetails(asset.id)}>详情 / 编辑</button>
            </div>
          </article>)}</div>}

        <nav className={styles.pagination} aria-label="素材分页">
          <button type="button" disabled={page <= 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>上一页</button>
          <span>第 {page + 1} / {pageCount} 页</span>
          <button type="button" disabled={(page + 1) * pageSize >= total} onClick={() => setPage((value) => value + 1)}>下一页</button>
        </nav>
      </section>

      {selectedAsset && <div className={styles.panelBackdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedAsset(null); }}>
        <aside className={styles.detailPanel} role="dialog" aria-modal="true" aria-labelledby="media-detail-title">
          <div className={styles.panelHeader}><div><p className={styles.eyebrow}>素材详情</p><h2 id="media-detail-title">{selectedAsset.displayName}</h2></div><button type="button" onClick={() => setSelectedAsset(null)} aria-label="关闭详情">×</button></div>
          <div className={styles.detailPreview}>
            {selectedAsset.mediaType === "image" ? <img src={selectedAsset.publicUrl || privateOriginalUrl(selectedAsset.id)} alt={selectedAsset.altText || selectedAsset.displayName} />
              : <video src={selectedAsset.publicUrl || privateOriginalUrl(selectedAsset.id)} controls playsInline preload="metadata" poster={selectedAsset.thumbnailUrl || undefined} />}
          </div>
          <div className={styles.detailFields}>
            <label>素材名称<input value={selectedAsset.displayName} onChange={(event) => setSelectedAsset({ ...selectedAsset, displayName: event.target.value })} /></label>
            <label>分类<select value={selectedAsset.categoryId || ""} onChange={(event) => setSelectedAsset({ ...selectedAsset, categoryId: event.target.value || null })}><option value="">未分类</option>{categories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}</select></label>
            <label>标签<input value={selectedAsset.tags.join(", ")} onChange={(event) => setSelectedAsset({ ...selectedAsset, tags: parseTags(event.target.value) })} placeholder="多个标签用逗号分隔" /></label>
            <label>中文备注<textarea rows={3} value={selectedAsset.note} onChange={(event) => setSelectedAsset({ ...selectedAsset, note: event.target.value })} /></label>
            <label>英文 SEO Alt Text<input value={selectedAsset.altText} onChange={(event) => setSelectedAsset({ ...selectedAsset, altText: event.target.value })} /></label>
            <div className={styles.referencesEditor}>
              <div className={styles.inlineHeading}><strong>已知引用页面</strong><button type="button" onClick={() => setSelectedAsset({ ...selectedAsset, references: [...selectedAsset.references, { pageName: "", pageUrl: "" }] })}>添加页面</button></div>
              {selectedAsset.references.map((reference, index) => <div className={styles.referenceRow} key={`${selectedAsset.id}-ref-${index}`}>
                <input aria-label="页面名称" placeholder="页面名称" value={reference.pageName} onChange={(event) => setSelectedAsset({ ...selectedAsset, references: selectedAsset.references.map((item, row) => row === index ? { ...item, pageName: event.target.value } : item) })} />
                <input aria-label="页面地址" placeholder="https://…" value={reference.pageUrl} onChange={(event) => setSelectedAsset({ ...selectedAsset, references: selectedAsset.references.map((item, row) => row === index ? { ...item, pageUrl: event.target.value } : item) })} />
                <button type="button" aria-label="删除引用页面" onClick={() => setSelectedAsset({ ...selectedAsset, references: selectedAsset.references.filter((_, row) => row !== index) })}>×</button>
              </div>)}
              <small>仅记录管理员已知的页面，不能自动发现所有站内或站外引用。</small>
            </div>
            <div className={styles.assetFacts}>
              <span>素材ID：<code>{selectedAsset.id}</code></span><span>原始文件：{selectedAsset.originalFilename}</span>
              <span>原始大小：{formatBytes(selectedAsset.originalBytes)}</span>
              {selectedAsset.width && selectedAsset.height && <span>尺寸：{selectedAsset.width}×{selectedAsset.height}</span>}
              {selectedAsset.durationMs !== null && <span>时长：{(selectedAsset.durationMs / 1000).toFixed(1)}秒</span>}
              <span>状态：{selectedAsset.archived ? "已归档" : "正常"} · {selectedAsset.visibility === "public" ? "公开" : "私有"}</span>
            </div>
            {selectedAsset.visibility === "public" && selectedAsset.publicUrl && <div className={styles.publicUrlBox}><strong>稳定公开地址</strong><code>{selectedAsset.publicUrl}</code><button type="button" onClick={() => void copyText(selectedAsset.publicUrl || "", "已复制公开地址。")}>复制地址</button><button type="button" onClick={() => void copyText(`![${selectedAsset.altText || selectedAsset.displayName}](${selectedAsset.publicUrl})`, "已复制Markdown图片引用。")}>复制Markdown引用</button></div>}
          </div>
          <div className={styles.panelActions}>
            <button type="button" className={styles.primaryButton} disabled={busy} onClick={() => void saveDetails()}>保存信息</button>
            <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void toggleVisibility(selectedAsset)}>{selectedAsset.visibility === "public" ? "撤销公开" : "确认公开素材"}</button>
            <button type="button" className={styles.secondaryButton} disabled={busy} onClick={() => void setArchived(selectedAsset, !selectedAsset.archived)}>{selectedAsset.archived ? "恢复素材" : "归档素材"}</button>
            <p>归档不会删除文件或改变公开地址。撤销公开会删除公开对象；短期缓存和第三方已下载副本无法追回。</p>
          </div>
        </aside>
      </div>}

      {previewAsset && <div className={styles.previewBackdrop} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreviewIndex(null); }}>
        <div className={styles.previewDialog} role="dialog" aria-modal="true" aria-label="素材大图预览">
          <button className={styles.previewClose} type="button" onClick={() => setPreviewIndex(null)} aria-label="关闭预览">×</button>
          <button className={styles.previewPrev} type="button" disabled={previewIndex === 0} onClick={() => setPreviewIndex((index) => index === null ? null : Math.max(0, index - 1))}>上一件</button>
          <div className={styles.previewMedia}>
            {previewAsset.media_type === "image" ? <img src={previewAsset.public_url || privateOriginalUrl(previewAsset.id)} alt={previewAsset.alt_text_en || previewAsset.display_name} />
              : <video src={previewAsset.public_url || privateOriginalUrl(previewAsset.id)} controls playsInline preload="metadata" poster={previewAsset.thumbnail_url || undefined} />}
            <div><strong>{previewAsset.display_name}</strong><span>{previewAsset.width && previewAsset.height ? `${previewAsset.width}×${previewAsset.height} · ` : ""}{formatBytes(previewAsset.original_bytes)}</span></div>
          </div>
          <button className={styles.previewNext} type="button" disabled={previewIndex === assets.length - 1} onClick={() => setPreviewIndex((index) => index === null ? null : Math.min(assets.length - 1, index + 1))}>下一件</button>
        </div>
      </div>}

      {categoryManagerOpen && <div className={styles.modalBackdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) setCategoryManagerOpen(false); }}>
        <div className={styles.categoryModal} role="dialog" aria-modal="true" aria-labelledby="category-manager-title">
          <div className={styles.panelHeader}><div><p className={styles.eyebrow}>素材分类</p><h2 id="category-manager-title">分类管理</h2></div><button type="button" onClick={() => setCategoryManagerOpen(false)} aria-label="关闭分类管理">×</button></div>
          <div className={styles.categoryRows}>{categories.map((category) => <div key={category.id}><span>{category.name} <small>{category.asset_count || 0}件</small></span><button type="button" onClick={() => startCategoryEdit(category)}>改名</button></div>)}</div>
          <label>{editingCategoryId ? "编辑分类名称" : "新增分类名称"}<input value={categoryName} maxLength={40} onChange={(event) => setCategoryName(event.target.value)} placeholder="输入中文分类名称" /></label>
          <div className={styles.modalActions}><button type="button" className={styles.primaryButton} disabled={busy} onClick={() => void saveCategory()}>{editingCategoryId ? "保存名称" : "新增分类"}</button>
            {editingCategoryId && <button type="button" onClick={() => { setEditingCategoryId(""); setCategoryName(""); }}>取消编辑</button>}
          </div>
          <p className={styles.privacyNotice}>分类仅写入D1元数据，不会移动对象或改变素材地址。V1不提供永久删除分类。</p>
        </div>
      </div>}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number | string | undefined }) {
  return <article className={styles.stat}><span>{label}</span><strong>{value === undefined ? "读取中" : value}</strong></article>;
}
