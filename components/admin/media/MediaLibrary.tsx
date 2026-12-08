"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import styles from "./MediaLibrary.module.css";
import { MediaBulkRelations, MediaRelationsPanel } from "./MediaRelationsPanel";
import { QuickProductUpload, type QuickSource } from "./QuickProductUpload";
import { namingForQuickPhoto, type QuickBatch } from "@/lib/mediaQuickUpload";

type Category = { id: string; name: string; sort_order?: number; is_system?: number; asset_count?: number };
type UploadProduct = {
  product_code: string; title: string; slug: string; status: string; image_url: string | null;
};
type FitCaseOption = { id: string; name: string; measured_at: string; actual_color: string };

type MediaFolder = { id: string; parent_id: string | null; category_key: string; business_key: string | null; folder_type: "root" | "product" | "case" | "scene" | "manual" | "unfiled"; name: string; product_code?: string; product_title_snapshot?: string; asset_count?: number; image_count?: number; video_count?: number; folder_count?: number };
type MoveFolderOption = MediaFolder & { path: string; depth: number };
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
  folderId: string | null;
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
  altText?: string;
  actualShippedSize?: string;
  fitCase?: { id: string };
  displayNameBase: string;
  displayNameEdited?: boolean;
  contentLabel?: string;
  folderId?: string;
  productCode?: string;
  productTitle?: string;
  orderNumber?: string;
  orderItemId?: number;
  duplicatePolicy: "reuse" | "independent" | "skip";
  previewUrl: string;
  sha256?: string;
  duplicateMatches?: Array<{ id: string; display_name: string; upload_status: string }>;
  resolvedFolder?: MediaFolder;
  actualSize?: string;
  status: "待确认" | "排队中" | "处理中" | "上传中" | "生成公开版本" | "已完成" | "重复文件" | "失败" | "已取消";
  progress: number;
  error: string;
  assetId?: string;
  originalSessionId?: string;
};
type ApiError = Error & { status?: number; data?: Record<string, unknown> };

function folderFromDuplicate(value: Record<string, unknown> | undefined): MediaFolder | undefined {
  if (!value || typeof value.resolved_folder_id !== "string" || typeof value.category_key !== "string"
    || typeof value.folder_type !== "string" || typeof value.folder_name !== "string") return undefined;
  return {
    id: value.resolved_folder_id,
    parent_id: typeof value.folder_parent_id === "string" ? value.folder_parent_id : null,
    category_key: value.category_key,
    business_key: null,
    folder_type: value.folder_type as MediaFolder["folder_type"],
    name: value.folder_name,
    product_code: typeof value.product_code === "string" ? value.product_code : "",
    product_title_snapshot: typeof value.product_title_snapshot === "string" ? value.product_title_snapshot : "",
  };
}

const API = "/api/admin/media";
const CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const UPLOAD_CATEGORIES = [
  { id: "cat-product", name: "商品实拍" }, { id: "cat-sizing", name: "尺码实测" },
  { id: "cat-review", name: "客户反馈" }, { id: "cat-production", name: "工厂与生产" },
  { id: "cat-packing", name: "包装与物流" }, { id: "cat-campaign", name: "品牌与网站素材" },
  { id: "cat-other", name: "其他素材" },
];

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

async function uploadMime(file: File) {
  if (!/\.(?:jpe?g|png|webp)$/i.test(file.name)) {
    return /\.mp4$/i.test(file.name) && fileMime(file) === "video/mp4" ? "video/mp4" : null;
  }
  const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const matches = (signature: number[], offset = 0) => signature.every((byte, index) => header[offset + index] === byte);
  if (matches([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (matches([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) && matches([0x49, 0x48, 0x44, 0x52], 12)) return "image/png";
  if (matches([0x52, 0x49, 0x46, 0x46]) && matches([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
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

export function MediaLibrary({ initialQuickSource }: { initialQuickSource?: QuickSource }) {
  const [quickSource, setQuickSource] = useState<QuickSource | null>(initialQuickSource || null);
  const [quickSession, setQuickSession] = useState(0);
  const [latestQuick, setLatestQuick] = useState<{ id: string; order?: string } | null>(null);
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
  const [uploadDialogOpen, setUploadDialogOpen] = useState(false);
  const [duplicatePolicy, setDuplicatePolicy] = useState<"reuse" | "independent" | "skip">("reuse");
  const [folders, setFolders] = useState<MediaFolder[]>([]);
  const [activeFolder, setActiveFolder] = useState<MediaFolder | null>(null);
  const [folderAncestors, setFolderAncestors] = useState<MediaFolder[]>([]);
  const [folderSearch, setFolderSearch] = useState("");
  const [recycleBin, setRecycleBin] = useState(false);
  const [uploadCategory, setUploadCategory] = useState("cat-other");
  const [uploadVisibility, setUploadVisibility] = useState<"private" | "public">("private");
  const [publicConsent, setPublicConsent] = useState(false);
  const [uploadTags, setUploadTags] = useState("");
  const [uploadProductLink, setUploadProductLink] = useState("");
  const [uploadOrderNumber, setUploadOrderNumber] = useState("");
  const [uploadOrderItemId, setUploadOrderItemId] = useState("");
  const [uploadOrderItems, setUploadOrderItems] = useState<Array<{ id: number; product_code: string; title: string; size: string; color: string | null }>>([]);
  const [uploadActualSize, setUploadActualSize] = useState("");
  const [measurementLabel, setMeasurementLabel] = useState("");
  const [measurementValue, setMeasurementValue] = useState("");
  const [measurementUnit, setMeasurementUnit] = useState<"cm" | "inch">("cm");
  const [uploadProducts, setUploadProducts] = useState<UploadProduct[]>([]);
  const [uploadProduct, setUploadProduct] = useState<UploadProduct | null>(null);
  const [fitCaseOptions, setFitCaseOptions] = useState<FitCaseOption[]>([]);
  const [fitCaseId, setFitCaseId] = useState("");
  const [measurementKind, setMeasurementKind] = useState("other");
  const [actualColor, setActualColor] = useState("");
  const [actualShippedSize, setActualShippedSize] = useState("");
  const [measuredAt, setMeasuredAt] = useState("");
  const [uploadFolders, setUploadFolders] = useState<MediaFolder[]>([]);

  const [notice, setNotice] = useState("");
  const [bulkCopyFallback, setBulkCopyFallback] = useState("");
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [categoryManagerOpen, setCategoryManagerOpen] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [editingCategoryId, setEditingCategoryId] = useState("");
  const [bulkTags, setBulkTags] = useState("");
  const [bulkCategoryId, setBulkCategoryId] = useState("");
  const [moveDialog, setMoveDialog] = useState<{ kind: "folder"; folder: MediaFolder } | { kind: "assets"; assetIds: string[] } | null>(null);
  const [moveFolders, setMoveFolders] = useState<MoveFolderOption[]>([]);
  const [moveTargetId, setMoveTargetId] = useState("");
  const [moveError, setMoveError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const jobsRef = useRef<Job[]>([]);
  const canceledRef = useRef(new Set<string>());
  const pageSize = 24;
  const categoryKeyForId = (categoryId: string) => ({
    "cat-product": "product-photos", "cat-sizing": "size-measurements", "cat-review": "customer-feedback",
    "cat-factory": "factory-production", "cat-production": "factory-production", "cat-packing": "packaging-shipping",
    "cat-delivery": "packaging-shipping", "cat-campaign": "brand-website", "cat-other": "other",
  } as Record<string, string>)[categoryId] || "other";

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
        archived: String(archivedFilter), deleted: String(recycleBin), q: query, status: "ready" });
      if (activeFolder && activeFolder.folder_type !== "root") params.set("folderId", activeFolder.id);
      if (categoryFilter) params.set("categoryId", categoryFilter);
      if (typeFilter) params.set("type", typeFilter);
      if (visibilityFilter) params.set("visibility", visibilityFilter);
      if (!recycleBin && (activeFolder?.folder_type === "root" || !activeFolder)) { setAssets([]); setTotal(0); return; }
      const data = await mediaRequest<{ assets: Asset[]; total: number }>(`assets?${params.toString()}`);
      setAssets(data.assets);
      setTotal(data.total);
      setSelectedIds([]);
      setLoadError("");
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "素材列表读取失败。");
    }
  }, [pageSize, page, sort, direction, archivedFilter, query, categoryFilter, typeFilter, visibilityFilter, activeFolder, recycleBin]);

  async function loadFolders(parentId?: string | null, queryValue = "") {
    const params = new URLSearchParams();
    if (parentId) params.set("parentId", parentId);
    if (queryValue.trim()) params.set("q", queryValue.trim());
    const result = await mediaRequest<{ folders: MediaFolder[]; ancestors: MediaFolder[] }>(`folders?${params.toString()}`);
    setFolders(result.folders);
    if (parentId) setFolderAncestors(result.ancestors);
    else setFolderAncestors([]);
  }

  async function openFolder(folder: MediaFolder | null) {
    setActiveFolder(folder);
    if (folder) {
      const categoryId = ({ "product-photos": "cat-product", "size-measurements": "cat-sizing", "customer-feedback": "cat-review",
        "factory-production": "cat-production", "packaging-shipping": "cat-packing", "brand-website": "cat-campaign", other: "cat-other" } as Record<string, string>)[folder.category_key];
      if (categoryId) setUploadCategory(categoryId);
      if (categoryId === "cat-sizing" || categoryId === "cat-review") setUploadVisibility("private");
    }
    setPage(0); setRecycleBin(false); setSelectedIds([]);
    await loadFolders(folder?.id || null);
  }

  function refresh() {
    void Promise.all([loadOverviewAndCategories(), loadAssets(), loadFolders(activeFolder?.id || null)]);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void loadOverviewAndCategories(); }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOverviewAndCategories]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void loadFolders(null).catch((cause) => setLoadError(cause instanceof Error ? cause.message : "文件夹列表读取失败。")); }, 0);
    return () => window.clearTimeout(timer);
  }, []);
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

  async function applyUploadAssociations(assetId: string, job: Job) {
    const products: Array<{ productCode: string }> = [];
    const orders: Array<{ orderNumber: string; orderItemId: number; productCode?: string; actualMadeSize?: string; actualShippedSize?: string }> = [];
    if (job.productCode) products.push({ productCode: job.productCode });
    if (job.orderNumber && job.orderItemId) {
      orders.push({ orderNumber: job.orderNumber, orderItemId: job.orderItemId,
        ...(job.altText ? { productCode: job.productCode, actualMadeSize: job.actualSize, actualShippedSize: job.actualShippedSize } : {}) });
    } else if (job.orderNumber) {
      const response = await fetch(`/api/admin/media-relations/orders/${encodeURIComponent(job.orderNumber)}`, { cache: "no-store", credentials: "same-origin" });
      const data = await response.json().catch(() => ({})) as { items?: Array<{ id: number }> };
      if (!response.ok) throw new Error("素材已上传，但预设订单号查询失败；请在素材详情中补充关联。");
      const selectedId = Number(job.orderItemId || (data.items?.length === 1 ? data.items[0].id : 0));
      if ((data.items?.length || 0) > 1 && selectedId === 0) throw new Error("素材已上传，但此订单含多件商品；请选择对应订单明细后在素材详情关联。");
      if (selectedId && !data.items?.some((item) => item.id === selectedId)) throw new Error("素材已上传，但所选订单明细无效；请在素材详情中补充关联。");
      orders.push({ orderNumber: job.orderNumber, orderItemId: selectedId });
    }
    if (!products.length && !orders.length) return;
    const response = await fetch(`/api/admin/media-relations/assets/${encodeURIComponent(assetId)}/apply`, { method: "POST", cache: "no-store", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: "append", products, orders }) });
    const data = await response.json().catch(() => ({})) as { error?: string };
    if (!response.ok) throw new Error(`素材已上传，但预设关联失败：${data.error || "请在素材详情中重试"}`);
    if (job.fitCase) await saveQuickCase({
      productCode: job.productCode, orderNumber: job.orderNumber || "", orderItemId: job.orderItemId,
      actualMadeSize: job.actualSize, assetIds: [assetId], quickRetry: true,
    }, job.fitCase.id);
  }

  async function saveQuickCase(input: Record<string, unknown>, caseId?: string) {
    const response = await fetch(`/api/admin/media-relations/fit-cases${caseId ? "/" + encodeURIComponent(caseId) : ""}`, {
      method: caseId ? "PATCH" : "POST", cache: "no-store", credentials: "same-origin",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
    });
    const result = await response.json().catch(() => ({})) as { error?: string; folder?: MediaFolder; case?: { id: string } };
    if (!response.ok) throw new Error(result.error || "实测案例保存失败，请重试。");
    return result;
  }

  async function startQuickUpload(batch: QuickBatch) {
    const needsCase = batch.measurements.length > 0 || batch.files.some((file) => file.role.kind);
    const order = batch.order;
    const item = order?.item;
    let fit: { id: string; folder: MediaFolder } | undefined;
    if (needsCase) {
      if (!batch.actualSize) throw new Error("创建实测案例需要填写实际制作尺码。");
      const result = await saveQuickCase({
        productCode: batch.product.product_code, orderNumber: order?.number || "", orderItemId: item?.id,
        actualMadeSize: batch.actualSize, actualShippedSize: batch.shippedSize, color: batch.actualColor,
        measuredAt: batch.measuredDate, notes: batch.notes, measurements: batch.measurements,
        confirmMeasurements: !batch.fitCaseId && batch.confirmMeasurements, ...(!batch.fitCaseId ? { requestId: batch.id } : { quickRetry: true }),
      }, batch.fitCaseId);
      const id = batch.fitCaseId || result.case?.id;
      if (!result.folder || !id) throw new Error("无法确定尺码实测归档的案例，请重试。");
      fit = { id, folder: result.folder };
    }
    const tagTemplate = batch.garment === "upper" ? "上衣" : "裤子";
    const prepared: Job[] = batch.files.map(({ id, file, role, customNote }) => {
      const target = role.kind ? fit : undefined;
      const name = namingForQuickPhoto(batch.product.title, batch.actualSize, role, target?.folder.name, order?.number);
      return {
        id, file, batchId: batch.id, categoryId: role.kind ? "cat-sizing" : "cat-product",
        visibility: "private", publicConsent: false, duplicatePolicy: batch.independent ? "independent" : "skip",
        productCode: batch.product.product_code, productTitle: batch.product.title, orderNumber: order?.number, orderItemId: item?.id,
        actualSize: batch.actualSize, actualShippedSize: batch.shippedSize, displayNameBase: name.base, altText: name.alt,
        note: [customNote, batch.notes.trim()].filter(Boolean).join("\n"),
        tags: [...new Set([tagTemplate, role.zh, ...(batch.actualSize ? ["尺码 " + batch.actualSize.slice(0, 35)] : []), ...parseTags(batch.tags)])].slice(0, 20),
        folderId: target?.folder.id, resolvedFolder: target?.folder, fitCase: target ? { id: target.id } : undefined,
        previewUrl: "", status: "排队中", progress: 0, error: "",
      };
    });
    setLatestQuick({ id: batch.id, order: order?.number });
    setBusy(true);
    replaceJobs([...jobsRef.current, ...prepared]);
    try {
      await Promise.all([
        runUploadJobs(prepared.filter((job) => !job.fitCase), 1),
        runUploadJobs(prepared.filter((job) => Boolean(job.fitCase)), 1),
      ]);
    } finally {
      setBusy(false);
      await Promise.allSettled([loadOverviewAndCategories(), loadAssets(), loadFolders(activeFolder?.id || null)]);
    }
  }

  async function runUploadJobs(prepared: Job[], concurrency: number) {
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(concurrency, prepared.length) }, async () => {
      while (cursor < prepared.length) {
        const current = prepared[cursor++];
        if (!canceledRef.current.has(current.id)) await uploadJob(current.id);
      }
    }));
  }

  async function lookupUploadOrder() {
    setUploadOrderItems([]); setUploadOrderItemId("");
    if (!uploadOrderNumber.trim()) return;
    try {
      const response = await fetch(`/api/admin/media-relations/orders/${encodeURIComponent(uploadOrderNumber.trim())}`, { cache: "no-store", credentials: "same-origin" });
      const data = await response.json().catch(() => ({})) as { items?: Array<{ id: number; product_code: string; title: string; size: string; color: string | null }>; error?: string };
      if (!response.ok) throw new Error(data.error || "订单查询失败。");
      setUploadOrderItems(data.items || []);
      if (data.items?.length === 1) setUploadOrderItemId(String(data.items[0].id));
      setNotice(data.items?.length ? `订单包含${data.items.length}条商品明细，请选择关联对象。` : "订单没有商品明细。");
    } catch (error) { setNotice(error instanceof Error ? error.message : "订单查询失败。"); }
  }

  async function uploadJob(jobId: string) {
    const job = jobsRef.current.find((candidate) => candidate.id === jobId);
    if (!job || canceledRef.current.has(jobId)) return;
    const metadata = job;
    updateJob(jobId, { status: "处理中", progress: 0, error: "" });
    try {
      const file = job.file;
      const mimeType = await uploadMime(file);
      if (!mimeType) throw new Error("文件格式不受支持。请上传 JPG、JPEG、PNG、WebP 或 MP4；WebM 和 HEIC 暂不支持。");
      const mediaType = mimeType.startsWith("image/") ? "image" : "video";
      if (file.size < 1 || file.size > (mediaType === "image" ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES)) {
        throw new Error(mediaType === "image" ? "图片不能超过20MB。" : "视频不能超过50MB。");
      }
      if (metadata.visibility === "public" && !metadata.publicConsent) throw new Error("公开素材前，请确认素材可公开且不含个人信息。");
      const sha256 = job.sha256 || await digestFile(file);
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
        let init: { assetId: string; uploadSessionId: string; chunkSize: number; chunks: number; folder?: MediaFolder; reusedRequest?: boolean; ready?: boolean };
        try {
          init = await mediaRequest("uploads", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              batchId: metadata.batchId, originalFilename: file.name, mimeType, size: file.size, sha256,
              visibility: metadata.visibility, publicConsent: metadata.publicConsent,
              categoryId: metadata.categoryId, categoryKey: categoryKeyForId(metadata.categoryId), folderId: metadata.folderId,
              productCode: metadata.productCode, productTitle: metadata.productTitle, orderNumber: metadata.orderNumber,
              orderItemId: metadata.orderItemId, duplicatePolicy: metadata.duplicatePolicy, clientRequestId: job.id,
              displayNameBase: metadata.displayNameBase, tags: metadata.tags, note: metadata.note, altText: metadata.altText || "",
              width, height, durationMs: videoResult?.durationMs || null,
            }),
          });
        } catch (cause) {
          const failure = cause as ApiError;
          if (failure.status === 409 && failure.data?.duplicate === true) {
            const existingAsset = failure.data.existing as { id?: string; display_name?: unknown; folder_id?: string } & Record<string, unknown> | undefined;
            const reused = metadata.duplicatePolicy === "reuse" && Boolean(existingAsset?.id);
            if (reused && existingAsset?.id) await applyUploadAssociations(existingAsset.id, job);
            const resolvedFolder = folderFromDuplicate(existingAsset);
            updateJob(jobId, { status: "重复文件", progress: 100, error: typeof existingAsset?.display_name === "string"
              ? `${reused ? "已复用并追加关联：" : "已跳过："}${existingAsset.display_name}` : "该文件内容已存在。",
              ...(reused && existingAsset?.id ? { assetId: existingAsset.id, folderId: existingAsset.folder_id || resolvedFolder?.id, resolvedFolder } : {}) });
            return;
          }
          throw cause;
        }
        assetId = init.assetId;
        originalSessionId = init.uploadSessionId;
        updateJob(jobId, { assetId, originalSessionId, folderId: init.folder?.id || metadata.folderId, resolvedFolder: init.folder });
      }

      const existing = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(assetId)}`).catch(() => null);
      if (existing?.asset.uploadStatus === "ready") {
        const asset = existing.asset;
        if (!job.resolvedFolder && asset.folderId) {
          const folder = (asset as AssetDetail & { folder?: MediaFolder }).folder;
          if (folder) updateJob(jobId, { resolvedFolder: folder });
        }
        if (metadata.visibility === "public" && mediaType === "video" && videoResult?.poster && !asset.hasThumbnail) {
          updateJob(jobId, { status: "生成公开版本" });
          await uploadDerivative(assetId, "thumbnail", videoResult.poster.blob, videoResult.poster.width, videoResult.poster.height,
            (sent) => updateJob(jobId, { progress: Math.min(99, Math.round((sent / Math.max(videoResult.poster?.blob.size || 1, 1)) * 100)) }));
        }
        await applyUploadAssociations(assetId, job);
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
            const existingAsset = failure.data.existing as { id?: string; display_name?: unknown; folder_id?: string } & Record<string, unknown> | undefined;
            const reused = metadata.duplicatePolicy === "reuse" && Boolean(existingAsset?.id);
            if (reused && existingAsset?.id) await applyUploadAssociations(existingAsset.id, job);
            const resolvedFolder = folderFromDuplicate(existingAsset);
            updateJob(jobId, { status: "重复文件", progress: 100, error: typeof existingAsset?.display_name === "string"
              ? `${reused ? "已复用并追加关联：" : "已跳过："}${existingAsset.display_name}` : "该文件内容已存在。",
              ...(reused && existingAsset?.id ? { assetId: existingAsset.id, folderId: existingAsset.folder_id || resolvedFolder?.id, resolvedFolder } : {}) });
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
      await applyUploadAssociations(assetId, job);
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
    const batchId = crypto.randomUUID();
    const categoryId = uploadCategory || "cat-other";
    const newJobs: Job[] = files.map((file) => ({
      id: crypto.randomUUID(), file, batchId, categoryId, visibility: uploadVisibility, publicConsent,
      tags: parseTags(uploadTags), note: "", displayNameBase: file.name.replace(/\.[^.]+$/, ""),
      folderId: activeFolder && activeFolder.folder_type !== "root" ? activeFolder.id : undefined,
      productCode: activeFolder?.folder_type === "product" ? activeFolder.product_code : undefined,
      productTitle: activeFolder?.folder_type === "product" ? activeFolder.product_title_snapshot : undefined,
      orderNumber: uploadOrderNumber.trim() || undefined,
      orderItemId: Number(uploadOrderItemId) || undefined,
      duplicatePolicy, actualSize: uploadActualSize.trim() || undefined,
      previewUrl: URL.createObjectURL(file), status: "待确认", progress: 0, error: "",
    }));
    replaceJobs([...jobsRef.current, ...newJobs]);
    setUploadDialogOpen(true);
    await Promise.all(newJobs.map(async (job) => {
      try {
        const sha256 = await digestFile(job.file);
        const duplicates = await mediaRequest<{ duplicates: Array<{ id: string; display_name: string; upload_status: string }> }>(`duplicates?sha256=${encodeURIComponent(sha256)}`);
        updateJob(job.id, { sha256, duplicateMatches: duplicates.duplicates });
      } catch {
        updateJob(job.id, { error: "重复检测暂时不可用；确认后仍会由服务端再次检查。" });
      }
    }));
  }

  function updateStagedJob(id: string, patch: Partial<Job>) {
    updateJob(id, patch);
  }

  function moveStagedJob(id: string, direction: -1 | 1) {
    const staged = jobsRef.current.filter((job) => job.status === "待确认");
    const index = staged.findIndex((job) => job.id === id);
    const nextIndex = index + direction;
    if (index < 0 || nextIndex < 0 || nextIndex >= staged.length) return;
    const reordered = [...staged];
    [reordered[index], reordered[nextIndex]] = [reordered[nextIndex], reordered[index]];
    const pendingIds = new Set(reordered.map((job) => job.id));
    let cursor = 0;
    replaceJobs(jobsRef.current.map((job) => pendingIds.has(job.id) ? reordered[cursor++] : job));
  }

  function removeStagedJob(id: string) {
    const job = jobsRef.current.find((item) => item.id === id);
    if (job?.previewUrl) URL.revokeObjectURL(job.previewUrl);
    replaceJobs(jobsRef.current.filter((item) => item.id !== id));
  }

  function cancelUploadDialog() {
    const staged = jobsRef.current.filter((job) => job.status === "待确认");
    staged.forEach((job) => { URL.revokeObjectURL(job.previewUrl); canceledRef.current.add(job.id); });
    replaceJobs(jobsRef.current.filter((job) => job.status !== "待确认"));
    setUploadDialogOpen(false);
    setNotice("已取消上传；待确认文件只在此页面内暂存，未创建素材记录或上传对象。");
  }

  async function searchUploadProducts() {
    setNotice("");
    try {
      const response = await fetch(`/api/admin/media-relations/products?q=${encodeURIComponent(uploadProductLink.trim())}`, { cache: "no-store" });
      const result = await response.json() as { products?: UploadProduct[]; error?: string };
      if (!response.ok) throw new Error(result.error || "商品查询失败。");
      setUploadProducts(result.products || []);
      setUploadProduct(result.products?.length === 1 ? result.products[0] : null);
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "商品查询失败。"); }
  }

  async function findUploadFitCases() {
    const orderProduct = uploadOrderItems.find(({ id }) => id === Number(uploadOrderItemId));
    const productCode = orderProduct?.product_code || uploadProduct?.product_code || activeFolder?.product_code;
    if (!productCode || !uploadActualSize.trim()) { setNotice("请先确认商品及实际制作尺码。"); return; }
    try {
      const params = new URLSearchParams({ productCode, actualSize: uploadActualSize.trim() });
      const response = await fetch(`/api/admin/media-relations/fit-cases?${params}`, { cache: "no-store" });
      const result = await response.json() as { cases?: FitCaseOption[]; error?: string };
      if (!response.ok) throw new Error(result.error || "案例读取失败。");
      setFitCaseOptions(result.cases || []);
      setFitCaseId("");
      if (!result.cases?.length) setNotice("该商品和尺码没有可追加的案例。");
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "案例读取失败。"); }
  }

  async function confirmUpload() {
    const staged = jobsRef.current.filter((job) => job.status === "待确认");
    if (!staged.length) { setUploadDialogOpen(false); return; }
    if (uploadVisibility === "public" && !publicConsent) { setNotice("公开素材前，请确认公开权限并确认素材已脱敏。"); return; }
    setBusy(true); setNotice("");
    let uploadStarted = false;
    const caseFolders: MediaFolder[] = [];
    try {
      let resolvedProduct: { product_code: string; title: string } | null = uploadProduct;
      if (uploadProductLink.trim() && !resolvedProduct) {
        const response = await fetch(`/api/admin/media-relations/products?q=${encodeURIComponent(uploadProductLink.trim())}`, { cache: "no-store", credentials: "same-origin" });
        const data = await response.json().catch(() => ({})) as { products?: Array<{ product_code: string; title: string }>; error?: string };
        if (!response.ok || data.products?.length !== 1) throw new Error(data.error || "商品链接未匹配到唯一商品，请检查链接或商品编号。");
        resolvedProduct = data.products[0];
      }
      if (uploadOrderNumber.trim() && !uploadOrderItems.length) throw new Error("请先查询订单商品。");
      if (uploadOrderNumber.trim() && uploadOrderItems.length > 1 && !Number(uploadOrderItemId) && staged.some((job) => !job.orderItemId)) throw new Error("订单含多个商品，请先选择本批文件对应的具体订单明细。");
      if (uploadOrderNumber.trim() && uploadOrderItems.length === 1 && !Number(uploadOrderItemId)) setUploadOrderItemId(String(uploadOrderItems[0].id));
      const orderItem = uploadOrderItems.find((item) => item.id === Number(uploadOrderItemId)) || (uploadOrderItems.length === 1 ? uploadOrderItems[0] : null);
      const isSizing = categoryKeyForId(uploadCategory) === "size-measurements";
      const hasMeasurement = Boolean(measurementLabel.trim() || measurementValue.trim());
      if (isSizing && hasMeasurement && (!measurementLabel.trim() || !Number.isFinite(Number(measurementValue))
        || Number(measurementValue) <= 0 || Number(measurementValue) > 1000)) {
        throw new Error("实测部位和数值需要一起填写，也可以先上传照片以后补录。");
      }
      const prepared = staged.map((job) => {
        const jobOrderItem = uploadOrderItems.find((item) => item.id === job.orderItemId) || orderItem;
        const productCode = job.productCode || jobOrderItem?.product_code || resolvedProduct?.product_code || activeFolder?.product_code;
        const productTitle = job.productTitle || jobOrderItem?.title || resolvedProduct?.title || activeFolder?.product_title_snapshot;
        if (productCode && jobOrderItem?.product_code && productCode !== jobOrderItem.product_code) throw new Error(`“${job.file.name}”指定的商品与订单明细商品不一致。`);
        const selectedFolderId = activeFolder && activeFolder.folder_type !== "root"
          && activeFolder.category_key === categoryKeyForId(uploadCategory || job.categoryId)
          && (!activeFolder.product_code || !productCode || activeFolder.product_code === productCode) ? activeFolder.id : undefined;
        const stagedFolderId = job.folderId && activeFolder?.category_key === categoryKeyForId(uploadCategory || job.categoryId)
          && (!activeFolder?.product_code || !productCode || activeFolder.product_code === productCode)
          ? job.folderId : undefined;
        return { ...job, categoryId: uploadCategory || job.categoryId, visibility: uploadVisibility,
          publicConsent, tags: parseTags(uploadTags), duplicatePolicy, productCode, productTitle,
          displayNameBase: !job.displayNameEdited && productTitle ? [productTitle, job.contentLabel?.trim()].filter(Boolean).join(" - ") : job.displayNameBase,
          orderNumber: uploadOrderNumber.trim() || job.orderNumber, orderItemId: jobOrderItem?.id,
          actualSize: uploadActualSize.trim() || undefined,
          folderId: selectedFolderId || stagedFolderId,
          status: "排队中" as const, error: "" };
      });
      if (categoryKeyForId(uploadCategory) === "other" && prepared.some((job) => !job.folderId)) {
        throw new Error("其他素材请先进入或创建一个具体业务文件夹，再确认上传；不会堆入根目录或待整理目录。");
      }
      if (isSizing && (!uploadActualSize.trim() || prepared.some((job) => !job.productCode))) {
        throw new Error("创建实测案例需要选择商品并填写实际制作尺码。");
      }
      if (fitCaseId && new Set(prepared.map((job) => JSON.stringify([job.productCode,job.orderNumber,job.orderItemId]))).size > 1) {
        throw new Error("一次只能向同一件商品和订单明细的案例追加文件。");
      }
      replaceJobs(jobsRef.current.map((job) => prepared.find((item) => item.id === job.id) || job));
      setUploadDialogOpen(false);
      uploadStarted = true;
      await runUploadJobs(prepared, 3);
      const completed = jobsRef.current.filter((job) => prepared.some((item) => item.id === job.id)
        && (job.status === "已完成" || (job.status === "重复文件" && job.duplicatePolicy === "reuse")) && job.assetId);
      if (categoryKeyForId(uploadCategory) === "size-measurements" && uploadActualSize.trim() && completed.length) {
        const byProductAndOrderItem = new Map<string, Job[]>();
        for (const job of completed) if (job.productCode) {
          const key = `${job.productCode}\u0000${job.orderNumber || ""}\u0000${job.orderItemId || ""}`;
          byProductAndOrderItem.set(key, [...(byProductAndOrderItem.get(key) || []), job]);
        }
        for (const rows of byProductAndOrderItem.values()) {
          const productCode = rows[0].productCode!;
          const measurements = measurementLabel.trim() && measurementValue.trim()
            ? [{ label: measurementLabel.trim(), value: Number(measurementValue), unit: measurementUnit, kind: measurementKind }]
            : [];
          const response = await fetch(`/api/admin/media-relations/fit-cases${fitCaseId ? "/" + encodeURIComponent(fitCaseId) : ""}`, {
            method: fitCaseId ? "PATCH" : "POST", cache: "no-store", credentials: "same-origin",
            headers: { "Content-Type": "application/json" }, body: JSON.stringify({
              productCode, orderNumber: rows[0].orderNumber || "", orderItemId: rows[0].orderItemId,
              actualMadeSize: uploadActualSize.trim(), actualShippedSize, color: actualColor, measuredAt,
              notes: rows[0].note, measurements, assetIds: [...new Set(rows.map((job) => job.assetId).filter(Boolean))],
            }),
          });
          const result = await response.json().catch(() => ({})) as { error?: string; folder?: MediaFolder | null };
          if (!response.ok) throw new Error(result.error || "实测案例保存失败，素材已保留并可从关系面板补录。");
          if (result.folder?.id) caseFolders.push(result.folder);
        }
      }
      const folders = caseFolders.length ? caseFolders : completed.flatMap((job) => job.resolvedFolder ? [job.resolvedFolder] : []);
      const distinctFolders = [...new Map(folders.map((folder) => [folder.id, folder])).values()];
      setUploadFolders(distinctFolders);
      if (distinctFolders.length === 1) await openFolder(distinctFolders[0]);
      await Promise.all([loadOverviewAndCategories(), loadAssets(), loadFolders(activeFolder?.id || null)]);
    } catch (cause) {
      setNotice(uploadStarted
        ? `${cause instanceof Error ? cause.message : "上传后的案例记录失败。"} 已完成的素材保留，可在关系面板继续补录。`
        : `${cause instanceof Error ? cause.message : "上传设置校验失败。"} 文件仍在待确认窗口，没有开始上传。`);
      if (!uploadStarted) setUploadDialogOpen(true);
    } finally {
      if (uploadStarted) staged.forEach((job) => URL.revokeObjectURL(job.previewUrl));
      setBusy(false);
    }
  }

  function cancelQueued(job: Job) {
    if (job.status !== "排队中") return;
    canceledRef.current.add(job.id);
    updateJob(job.id, { status: "已取消", error: "已取消尚未开始的任务。" });
  }

  async function retryJob(job: Job) {
    if (jobsRef.current.find((candidate) => candidate.id === job.id)?.status !== "失败") return;
    canceledRef.current.delete(job.id);
    updateJob(job.id, { status: "处理中", error: "" });
    try {
      if (job.assetId) {
        const path = `assets/${encodeURIComponent(job.assetId)}`;
        const { asset } = await mediaRequest<{ asset: AssetDetail }>(path);
        if (asset.uploadStatus !== "ready" && asset.uploadStatus !== "processing") {
          const result = await mediaRequest<{ uploadSessionId: string }>(`${path}/retry-upload`, { method: "POST" });
          updateJob(job.id, { originalSessionId: result.uploadSessionId });
        }
      }
      await uploadJob(job.id);
      await Promise.allSettled([loadOverviewAndCategories(), loadAssets(), loadFolders(activeFolder?.id || null)]);
    } catch (cause) {
      updateJob(job.id, { status: "失败", error: cause instanceof Error ? cause.message : "失败文件重试启动失败。" });
    }
  }

  async function createFolder() {
    if (!activeFolder) { setNotice("先进入一个一级分类，再创建业务文件夹。"); return; }
    const name = window.prompt("新建业务文件夹名称");
    if (!name?.trim()) return;
    setBusy(true);
    try {
      await mediaRequest("folders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ parentId: activeFolder.id, name: name.trim() }) });
      await loadFolders(activeFolder.id); setNotice("文件夹已创建。");
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "文件夹创建失败。"); }
    finally { setBusy(false); }
  }

  async function renameFolder(folder: MediaFolder) {
    const name = window.prompt("修改文件夹显示名称；稳定文件夹ID保持不变。", folder.name);
    if (!name?.trim() || name.trim() === folder.name) return;
    try {
      await mediaRequest(`folders/${encodeURIComponent(folder.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim() }) });
      await loadFolders(activeFolder?.id || null); setNotice("文件夹名称已更新。");
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "重命名失败。"); }
  }

  async function openMoveDialog(target: { kind: "folder"; folder: MediaFolder } | { kind: "assets"; assetIds: string[] }) {
    const categoryKey = target.kind === "folder" ? target.folder.category_key : activeFolder?.category_key;
    if (!categoryKey) { setNotice("请先进入一个业务文件夹，再选择要移动的素材。"); return; }
    setBusy(true); setMoveError("");
    try {
      const data = await mediaRequest<{ folders: MoveFolderOption[] }>(`folders?treeCategory=${encodeURIComponent(categoryKey)}`);
      let options = data.folders;
      let initialTarget = "";
      if (target.kind === "folder") {
        const source = options.find((item) => item.id === target.folder.id);
        if (!source) throw new Error("未找到当前文件夹，刷新后重试。");
        options = options.filter((item) => item.id === source.parent_id || (item.id !== source.id && !item.path.startsWith(`${source.path} / `)));
        initialTarget = source.parent_id || "";
      } else {
        options = options.filter((item) => item.folder_type !== "root" && item.folder_type !== "unfiled");
        initialTarget = activeFolder?.id || "";
      }
      setMoveFolders(options);
      setMoveTargetId(initialTarget);
      setMoveDialog(target);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "读取目标文件夹失败。");
    } finally { setBusy(false); }
  }

  function closeMoveDialog() {
    setMoveDialog(null); setMoveFolders([]); setMoveTargetId(""); setMoveError("");
  }

  async function confirmMove() {
    if (!moveDialog || !moveTargetId) { setMoveError("请选择目标文件夹。"); return; }
    const destination = moveFolders.find((item) => item.id === moveTargetId);
    if (!destination) { setMoveError("目标文件夹已不存在，请重新打开选择器。"); return; }
    if (moveDialog.kind === "folder") {
      setBusy(true); setMoveError("");
      try {
        await mediaRequest(`folders/${encodeURIComponent(moveDialog.folder.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ parentId: destination.id }) });
        setNotice(`文件夹已移动到：${destination.path}`);
        closeMoveDialog();
        await loadFolders(activeFolder?.id || null);
      } catch (cause) { setMoveError(cause instanceof Error ? cause.message : "文件夹移动失败。"); }
      finally { setBusy(false); }
      return;
    }

    if (destination.id === activeFolder?.id) { setNotice("素材已经位于所选文件夹。"); closeMoveDialog(); return; }
    const confirmProductChange = Boolean(destination.product_code && window.confirm(`目标目录属于商品 ${destination.product_code}。确认移动所选素材？若素材当前关联其他商品，系统会同步更新该商品关联。`));
    if (destination.product_code && !confirmProductChange) return;
    setBusy(true); setMoveError("");
    try {
      const results = await Promise.allSettled(moveDialog.assetIds.map(async (assetId) => {
        const current = await mediaRequest<{ asset: AssetDetail }>(`assets/${encodeURIComponent(assetId)}`);
        const asset = current.asset;
        await mediaRequest(`assets/${encodeURIComponent(assetId)}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ folderId: destination.id, displayName: asset.displayName, categoryId: asset.categoryId,
            tags: asset.tags, note: asset.note, altText: asset.altText, visibility: asset.visibility, references: asset.references,
            confirmProductChange }),
        });
        return asset.displayName;
      }));
      const moved = results.filter((result): result is PromiseFulfilledResult<string> => result.status === "fulfilled");
      const failed = results.flatMap((result, index) => result.status === "rejected"
        ? [`${moveDialog.assetIds[index]}：${result.reason instanceof Error ? result.reason.message : "移动失败"}`] : []);
      setSelectedIds([]);
      setNotice(`已移动 ${moved.length} 件素材${failed.length ? `；${failed.length} 件失败：${failed.join("；")}` : "。"}`);
      if (failed.length) setMoveError(failed.join("\n")); else closeMoveDialog();
      await Promise.all([loadAssets(), loadOverviewAndCategories()]);
    } catch (cause) { setMoveError(cause instanceof Error ? cause.message : "素材移动失败。"); }
    finally { setBusy(false); }
  }

  async function deleteFolder(folder: MediaFolder) {
    if (!window.confirm(`删除空文件夹“${folder.name}”？含素材或子文件夹时会被阻止。`)) return;
    try {
      await mediaRequest(`folders/${encodeURIComponent(folder.id)}`, { method: "DELETE" });
      await loadFolders(activeFolder?.id || null); setNotice("文件夹已删除。");
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "文件夹删除失败。"); }
  }

  async function addSelectedTags() {
    const tags = parseTags(bulkTags);
    if (!selectedIds.length || !tags.length) return;
    setBusy(true);
    try {
      const result = await mediaRequest<{ added: number }>("bulk-tags", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: selectedIds, tags }),
      });
      setBulkTags("");
      setNotice(`已新增 ${result.added} 个标签关联。`);
      await loadAssets();
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : "标签保存失败。"); }
    finally { setBusy(false); }
  }

  async function recycleSelected() {
    if (!selectedIds.length || !window.confirm(`将 ${selectedIds.length} 件素材移入回收站？底层文件会保留。`)) return;
    setBusy(true);
    try {
      const results = await Promise.allSettled(selectedIds.map((id) => mediaRequest(`assets/${encodeURIComponent(id)}/recycle`, { method: "POST" })));
      const failed = results.filter((result) => result.status === "rejected").length;
      setNotice(failed ? `已移入回收站 ${results.length - failed} 件，${failed} 件失败。` : `已移入回收站 ${results.length} 件。`);
      setSelectedIds([]); await loadAssets(); await loadOverviewAndCategories();
    } finally { setBusy(false); }
  }

  async function recycleSingleAsset(assetId: string) {
    try {
      await mediaRequest(`assets/${encodeURIComponent(assetId)}/recycle`, { method: "POST" });
      setNotice("素材已移入回收站，公开文件已撤下。");
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "回收操作未完成，请重试。");
    } finally {
      await Promise.all([loadAssets(), loadOverviewAndCategories()]);
    }
  }

  async function restoreAsset(assetId: string) {
    try { await mediaRequest(`assets/${encodeURIComponent(assetId)}/restore-from-recycle`, { method: "POST" }); await loadAssets(); setNotice("素材已恢复，原编号保持不变。"); }
    catch (cause) { setNotice(cause instanceof Error ? cause.message : "恢复失败。"); }
  }

  async function permanentlyDeleteAsset(assetId: string) {
    if (!window.confirm("永久删除此素材及其私有/公开文件？仅在没有任何页面、商品、订单、客户或案例引用时允许；此操作不可撤销。")) return;
    try { await mediaRequest(`assets/${encodeURIComponent(assetId)}`, { method: "DELETE" }); await loadAssets(); setNotice("素材及对象已删除，历史序号不会重新使用。"); }
    catch (cause) { setNotice(cause instanceof Error ? cause.message : "永久删除失败；请先解除显示的引用关系。"); }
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
  const quickJobs = latestQuick ? jobs.filter((job) => job.batchId === latestQuick.id) : [];
  const completedQuick = quickJobs.filter((job) => job.status === "已完成");
  const quickPhotosFolder = completedQuick.find((job) => job.categoryId === "cat-product")?.resolvedFolder;
  const quickFitFolder = completedQuick.find((job) => job.categoryId === "cat-sizing")?.resolvedFolder;

  return (
    <section className={styles.shell}>
      <header className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>管理后台 · 媒体管理</p>
          <h1>素材库</h1>
          <p>集中管理网站图片与视频。原始文件始终保存在受保护的私有存储中。</p>
        </div>
        <div className={styles.headingActions}>
          <button className={styles.primaryButton} type="button" onClick={() => setQuickSource({})} disabled={busy || hasUploadWork}>商品素材快速上传</button>
          <Link className={styles.secondaryButton} href="/admin">返回管理后台</Link>
          <button className={styles.secondaryButton} type="button" onClick={refresh} disabled={busy || hasUploadWork}>刷新数据</button>
        </div>
      </header>

      {quickSource && <QuickProductUpload key={quickSession} source={quickSource} onClose={() => setQuickSource(null)} onSubmit={startQuickUpload}
        progress={latestQuick ? { id: latestQuick.id, active: busy || hasUploadWork, canViewPhotos: Boolean(quickPhotosFolder),
          canViewFit: Boolean(quickFitFolder), items: quickJobs } : undefined}
        onRetry={(id) => { const job = jobsRef.current.find((row) => row.id === id); if (job) void retryJob(job); }}
        onView={(kind) => {
          const folder = kind === "fit" ? quickFitFolder : quickPhotosFolder;
          if (folder) { setQuickSource(null); void openFolder(folder); }
        }}
        onNext={(order) => { setQuickSession((current) => current + 1); setQuickSource(order ? { order } : {}); }}
      />}
      {!quickSource && latestQuick && !hasUploadWork && !busy && quickJobs.length > 0 && <section className={styles.uploadPanel} aria-label="快速上传结果">
        <div className={styles.sectionHeader}><div><h2>快速上传结果</h2>
          <p>已保存 {completedQuick.length} 张 · 跳过重复 {quickJobs.filter((job) => job.status === "重复文件").length} 张 ·
            失败 {quickJobs.filter((job) => job.status === "失败").length} 张</p>
        </div></div>
        <div className={styles.headingActions}>
          {quickPhotosFolder && <button className={styles.secondaryButton} type="button" onClick={() => void openFolder(quickPhotosFolder)}>查看商品实拍</button>}
          {quickFitFolder && <button className={styles.secondaryButton} type="button" onClick={() => void openFolder(quickFitFolder)}>查看尺码实测案例</button>}
          {latestQuick.order && <button className={styles.secondaryButton} type="button" onClick={() => setQuickSource({ order: latestQuick.order })}>继续上传同一订单</button>}
          <button className={styles.secondaryButton} type="button" onClick={() => setQuickSource({})}>继续上传下一件商品</button>
        </div>
      </section>}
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
        <p className={styles.privacyNotice}>拖入或选择文件后会先打开配置窗口。确认前文件只留在当前浏览器页面内，不创建素材记录、不写入R2；关闭窗口即可取消。</p>
        <p className={styles.privacyNotice}>客户聊天、物流面单、个人照片及含姓名、地址、电话或订单信息的素材请保持私有。删除EXIF不代表画面中的个人信息已脱敏。</p>
        {uploadFolders.length > 0 && <div className={styles.queueHeader}>
          <strong>本批上传目录</strong>
          {uploadFolders.map((folder) => <button key={folder.id} type="button" onClick={() => void openFolder(folder)}>{folder.name}</button>)}
        </div>}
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

      {uploadDialogOpen && <div className={styles.modalBackdrop} onMouseDown={(event) => { if (event.target === event.currentTarget) cancelUploadDialog(); }}>
        <div className={`${styles.categoryModal} ${styles.uploadModal}`} role="dialog" aria-modal="true" aria-labelledby="upload-dialog-title">
          <div className={styles.panelHeader}><div><p className={styles.eyebrow}>上传前配置</p><h2 id="upload-dialog-title">确认 {jobs.filter((job) => job.status === "待确认").length} 个文件</h2></div><button type="button" onClick={cancelUploadDialog} aria-label="取消上传">×</button></div>
          <div className={styles.uploadOptions}>
            <label>素材分类<select value={uploadCategory} onChange={(event) => {
              setUploadCategory(event.target.value); setFitCaseId(""); setFitCaseOptions([]);
              if (["cat-sizing", "cat-review"].includes(event.target.value)) setUploadVisibility("private");
            }}>{UPLOAD_CATEGORIES.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
            <label>保存状态<select value={uploadVisibility} onChange={(event) => setUploadVisibility(event.target.value as "private" | "public")}><option value="private">私有（默认）</option><option value="public" disabled={["cat-sizing", "cat-review"].includes(uploadCategory)}>公开（需人工确认）</option></select></label>
            <label>重复文件处理<select value={duplicatePolicy} onChange={(event) => setDuplicatePolicy(event.target.value as "reuse" | "independent" | "skip")}><option value="reuse">复用已有素材并追加关联</option><option value="independent">保留独立素材记录</option><option value="skip">跳过重复文件</option></select></label>
            <label>批量标签<input value={uploadTags} onChange={(event) => setUploadTags(event.target.value)} placeholder="逗号分隔，可留空" /></label>
            <label>商品链接 / 编号 / 名称<input value={uploadProductLink} onChange={(event) => {
              setUploadProductLink(event.target.value); setUploadProduct(null); setUploadProducts([]); setFitCaseId(""); setFitCaseOptions([]);
            }} placeholder="CNFANS 商品链接、路径、编号或名称" /></label>
            <button type="button" onClick={() => void searchUploadProducts()} disabled={!uploadProductLink.trim() || busy}>查询商品</button>
            {uploadProducts.length > 1 && <label>选择商品<select value={uploadProduct?.product_code || ""} onChange={(event) => {
              setUploadProduct(uploadProducts.find(({ product_code }) => product_code === event.target.value) || null);
              setFitCaseId(""); setFitCaseOptions([]);
            }}><option value="">请选择</option>{uploadProducts.map((item) => <option value={item.product_code} key={item.product_code}>{item.title} · {item.product_code}</option>)}</select></label>}
            {uploadProduct && <div>
              {uploadProduct.image_url && <img src={uploadProduct.image_url} alt="" width={64} height={64} />}
              <strong>{uploadProduct.title}</strong><p>{uploadProduct.product_code} · {uploadProduct.status}</p>
              <a href={`/product/${encodeURIComponent(uploadProduct.slug)}`} target="_blank" rel="noreferrer">查看商品</a>
            </div>}
            <label>订单号<input value={uploadOrderNumber} onChange={(event) => { setUploadOrderNumber(event.target.value); setUploadOrderItems([]); setUploadOrderItemId(""); setFitCaseId(""); setFitCaseOptions([]); }} placeholder="可留空" /></label>
            <button type="button" onClick={() => void lookupUploadOrder()} disabled={!uploadOrderNumber.trim() || busy}>查询订单商品</button>
            {uploadOrderItems.length > 0 && <label>订单商品<select value={uploadOrderItemId} onChange={(event) => { setUploadOrderItemId(event.target.value); setFitCaseId(""); setFitCaseOptions([]); }}><option value="0">请选择具体商品</option>{uploadOrderItems.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.product_code} · {item.color || "颜色未记录"} · 原订单尺码 {item.size}</option>)}</select></label>}
            {categoryKeyForId(uploadCategory) === "size-measurements" && <>
              <label>实际制作尺码<input value={uploadActualSize} onChange={(event) => {
                setUploadActualSize(event.target.value); setFitCaseId(""); setFitCaseOptions([]);
              }} placeholder="如 S、3XL、数字尺码" /></label>
              <label>实际发货尺码<input value={actualShippedSize} onChange={(event) => setActualShippedSize(event.target.value)} /></label>
              <label>实际颜色<input value={actualColor} onChange={(event) => setActualColor(event.target.value)} /></label>
              <label>测量日期<input type="date" value={measuredAt} onChange={(event) => setMeasuredAt(event.target.value)} /></label>
              <button type="button" onClick={() => void findUploadFitCases()}>查找同尺码案例</button>
              <label>实测案例<select value={fitCaseId} onChange={(event) => setFitCaseId(event.target.value)}>
                <option value="">创建下一组案例</option>{fitCaseOptions.map((item) =>
                  <option key={item.id} value={item.id}>{item.name} · {item.measured_at?.slice(0, 10)} {item.actual_color}</option>)}
              </select></label>
              <label>测量口径<select value={measurementKind} onChange={(event) => setMeasurementKind(event.target.value)}>
                <option value="other">其他</option><option value="flat-width">平铺宽度</option>
                <option value="circumference">完整围度</option><option value="length">长度</option>
              </select></label>
              <label>实测部位名称<input value={measurementLabel} onChange={(event) => setMeasurementLabel(event.target.value)} placeholder="如 Chest Width；未知可留空" /></label>
              <label>实测数值<input type="number" min="0" max="1000" step="any" value={measurementValue} onChange={(event) => setMeasurementValue(event.target.value)} /></label>
              <label>单位<select value={measurementUnit} onChange={(event) => setMeasurementUnit(event.target.value as "cm" | "inch")}><option value="cm">cm</option><option value="inch">inch</option></select></label>
            </>}
            {notice && <p role="status">{notice}</p>}
            <label className={styles.consentRow}><input type="checkbox" checked={publicConsent} onChange={(event) => setPublicConsent(event.target.checked)} />我确认选择公开的素材已获得授权且已完成必要脱敏；客户反馈公开还需单独关联授权记录</label>
          </div>
          <p className={styles.privacyNotice}>文件位置：{activeFolder ? `${folderAncestors.map((item) => item.name).join(" / ")} / ${activeFolder.name}` : UPLOAD_CATEGORIES.find((item) => item.id === uploadCategory)?.name || "待整理"}。商品文件夹按商品编号复用；服务端在确认后分配连续编号。客户聊天、地址、面单和个人照片默认保持私有。</p>
          <div className={styles.stagedFiles}>{jobs.filter((job) => job.status === "待确认").map((job, index, pending) => <article className={styles.stagedFile} key={job.id}>
            {fileMime(job.file).startsWith("image/") ? <img src={job.previewUrl} alt="待上传预览" /> : <video src={job.previewUrl} controls muted preload="metadata" />}
            <div className={styles.stagedFields}><strong>{job.file.name} · {formatBytes(job.file.size)}</strong>
              <label>素材显示名称<input value={job.displayNameBase} onChange={(event) => updateStagedJob(job.id, { displayNameBase: event.target.value, displayNameEdited: true })} /></label>
              {categoryKeyForId(uploadCategory) === "product-photos" && <label>画面内容标签
                <input value={job.contentLabel || ""} onChange={(event) => updateStagedJob(job.id, { contentLabel: event.target.value })}
                  placeholder="例如正面、背面、面料细节、上身展示" />
              </label>}
              <small>确认后将由服务端生成连续编号及原文件格式后缀。</small>
              {uploadOrderItems.length > 1 && <label>本文件对应的订单商品<select value={job.orderItemId || 0} onChange={(event) => {
                const selectedId = Number(event.target.value) || undefined;
                const selectedItem = uploadOrderItems.find((item) => item.id === selectedId);
                updateStagedJob(job.id, { orderItemId: selectedId, productCode: selectedItem?.product_code || undefined, productTitle: selectedItem?.title || undefined });
              }}><option value="0">使用批次默认商品</option>{uploadOrderItems.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.product_code} · 原订单尺码 {item.size}</option>)}</select></label>}
              <label>本文件商品编号（可覆盖批量商品）<input value={job.productCode || ""} onChange={(event) => updateStagedJob(job.id, { productCode: event.target.value.trim() || undefined })} placeholder="自动使用上方商品或订单明细" /></label>
              <label>说明<textarea rows={2} value={job.note} onChange={(event) => updateStagedJob(job.id, { note: event.target.value })} /></label>
              {job.duplicateMatches?.length ? <small>内容哈希匹配：{job.duplicateMatches.map((item) => `${item.display_name}（${item.upload_status}）`).join("；")}</small> : job.sha256 ? <small>内容哈希检查：未发现完全相同文件。</small> : null}
              {job.error && <small role="status">{job.error}</small>}
            </div>
            <div className={styles.stagedActions}><button type="button" disabled={index === 0} onClick={() => moveStagedJob(job.id, -1)}>上移</button><button type="button" disabled={index === pending.length - 1} onClick={() => moveStagedJob(job.id, 1)}>下移</button><button type="button" onClick={() => removeStagedJob(job.id)}>移除</button></div>
          </article>)}</div>
          <div className={styles.modalActions}><button type="button" disabled={busy} onClick={cancelUploadDialog}>取消，不上传</button><button type="button" className={styles.primaryButton} disabled={busy || !jobs.some((job) => job.status === "待确认")} onClick={() => void confirmUpload()}>{busy ? "正在检查配置…" : "确认并开始上传"}</button></div>
        </div>
      </div>}

      <section className={styles.library} aria-labelledby="media-list-title">
        <div className={styles.sectionHeader}>
          <div><h2 id="media-list-title">{recycleBin ? "素材回收站" : activeFolder ? activeFolder.name : "素材文件夹"}</h2><p>{recycleBin ? `${total} 件已删除素材` : activeFolder ? `${total} 件素材 · 第 ${page + 1} / ${pageCount} 页` : "选择业务分类后进入文件夹查看素材"}</p></div>
          <div className={styles.sectionActions}><button type="button" className={styles.secondaryButton} onClick={() => { setRecycleBin(!recycleBin); setPage(0); }}> {recycleBin ? "返回文件夹" : "回收站"}</button><button type="button" className={styles.secondaryButton} onClick={() => setCategoryManagerOpen(true)}>管理分类</button></div>
        </div>
        {!recycleBin && <div className={styles.folderNavigation}>
          <div className={styles.breadcrumbs}><button type="button" onClick={() => void openFolder(null)}>素材库首页</button>{folderAncestors.map((item) => <span key={item.id}><b>›</b><button type="button" onClick={() => void openFolder(item)}>{item.name}</button></span>)}</div>
          {activeFolder && <div className={styles.folderTools}><button type="button" onClick={createFolder}>新建文件夹</button><input aria-label="搜索文件夹" placeholder="搜索当前分类文件夹" value={folderSearch} onChange={(event) => setFolderSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void loadFolders(activeFolder.id, folderSearch); } }} /><button type="button" onClick={() => void loadFolders(activeFolder.id, folderSearch)}>搜索</button><button type="button" onClick={() => { setFolderSearch(""); void loadFolders(activeFolder.id); }}>清除搜索</button></div>}
          <div className={styles.folderGrid}>{folders.map((folder) => <article className={styles.folderCard} key={folder.id}>
            <button type="button" className={styles.folderOpen} onClick={() => void openFolder(folder)}><strong>📁 {folder.name}</strong><span>{folder.folder_type === "root" ? `${folder.folder_count || 0} 个文件夹` : `${folder.asset_count || 0} 件素材`}</span><small>{folder.image_count || 0} 张图片 · {folder.video_count || 0} 个视频</small></button>
            {folder.folder_type !== "root" && !["unfiled"].includes(folder.folder_type) && <div className={styles.folderActions}><button type="button" onClick={() => void renameFolder(folder)}>重命名</button>{!folder.business_key?.startsWith("product:") && <button type="button" onClick={() => void openMoveDialog({ kind: "folder", folder })}>移动</button>}<button type="button" onClick={() => void deleteFolder(folder)}>删除空目录</button></div>}
          </article>)}</div>
        </div>}
        {(recycleBin || (activeFolder && activeFolder.folder_type !== "root")) && <>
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
          <input aria-label="为所选素材追加标签" value={bulkTags} onChange={(event) => setBulkTags(event.target.value)} placeholder="输入标签，逗号分隔" />
          <button type="button" disabled={busy || recycleBin || !bulkTags.trim()} onClick={() => void addSelectedTags()}>追加标签</button>
          <select value={bulkCategoryId} onChange={(event) => setBulkCategoryId(event.target.value)} aria-label="批量移动到分类">
            <option value="">选择批量分类</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
          <button type="button" disabled={!bulkCategoryId || busy} onClick={() => void bulkApply("category")}>应用分类</button>
          <button type="button" disabled={busy || recycleBin} onClick={() => void openMoveDialog({ kind: "assets", assetIds: selectedIds })}>移动到文件夹</button>
          <button type="button" disabled={busy || recycleBin} onClick={() => void recycleSelected()}>移入回收站</button>
          {archivedFilter ? <button type="button" disabled={busy} onClick={() => void bulkApply("restore")}>批量恢复</button>
            : <button type="button" disabled={busy} onClick={() => void bulkApply("archive")}>批量归档</button>}
          <button type="button" onClick={() => setSelectedIds([])}>取消选择</button>
          <MediaBulkRelations assetIds={selectedIds} />
        </div>}

        {assets.length === 0 ? <div className={styles.empty}>{overview === null ? "正在读取素材目录…" : "没有符合条件的素材。"}</div> :
          <div className={styles.grid}>{assets.map((asset) => <article className={styles.assetCard} key={asset.id}>
            <label className={styles.selectBox}><input type="checkbox" checked={selectedIds.includes(asset.id)} onChange={(event) => setSelectedIds((old) => event.target.checked ? [...old, asset.id] : old.filter((id) => id !== asset.id))} /><span className={styles.srOnly}>选择{asset.display_name}</span></label>
            <button className={styles.previewButton} type="button" onClick={() => openPreview(asset.id)} aria-label={`预览${asset.display_name}`}>
              {asset.media_type === "image" ? <img src={asset.thumbnail_url || (asset.visibility === "private" ? `${API}/private/assets/${encodeURIComponent(asset.id)}/thumbnail` : "")} alt={asset.alt_text_en || asset.display_name} loading="lazy" /> : asset.thumbnail_url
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
              {!recycleBin && <button type="button" onClick={() => void openMoveDialog({ kind: "assets", assetIds: [asset.id] })}>移动</button>}
              {recycleBin ? <>
                <button type="button" onClick={() => void restoreAsset(asset.id)}>恢复</button>
                {asset.visibility === "public" && <button type="button" onClick={() => void recycleSingleAsset(asset.id)}>重试撤下公开文件</button>}
                <button type="button" onClick={() => void permanentlyDeleteAsset(asset.id)}>永久删除</button>
              </> : <button type="button" onClick={() => void recycleSingleAsset(asset.id)}>移入回收站</button>}
            </div>
          </article>)}</div>}

        <nav className={styles.pagination} aria-label="素材分页">
          <button type="button" disabled={page <= 0} onClick={() => setPage((value) => Math.max(0, value - 1))}>上一页</button>
          <span>第 {page + 1} / {pageCount} 页</span>
          <button type="button" disabled={(page + 1) * pageSize >= total} onClick={() => setPage((value) => value + 1)}>下一页</button>
        </nav>
        </>}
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
            <MediaRelationsPanel assetId={selectedAsset.id} />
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

      {moveDialog && <div className={styles.modalBackdrop} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) closeMoveDialog(); }}>
        <div className={styles.categoryModal} role="dialog" aria-modal="true" aria-labelledby="move-dialog-title">
          <div className={styles.panelHeader}><div><p className={styles.eyebrow}>文件夹管理</p><h2 id="move-dialog-title">{moveDialog.kind === "folder" ? `移动文件夹：${moveDialog.folder.name}` : `移动 ${moveDialog.assetIds.length} 件素材`}</h2></div><button type="button" disabled={busy} onClick={closeMoveDialog} aria-label="关闭移动窗口">×</button></div>
          <label>目标文件夹<select value={moveTargetId} onChange={(event) => setMoveTargetId(event.target.value)}>
            <option value="">请选择目标目录</option>{moveFolders.map((folder) => <option key={folder.id} value={folder.id}>{folder.path}</option>)}
          </select></label>
          {moveDialog.kind === "assets" && <p className={styles.privacyNotice}>只显示当前业务分类内的可用目录。跨商品移动时会再次确认是否同步修改商品关联；稳定素材ID及R2对象地址保持不变。</p>}
          {moveError && <p className={styles.privacyNotice} role="alert">{moveError}</p>}
          <div className={styles.modalActions}><button type="button" disabled={busy} onClick={closeMoveDialog}>取消</button><button type="button" className={styles.primaryButton} disabled={busy || !moveTargetId} onClick={() => void confirmMove()}>{busy ? "正在移动…" : "确认移动"}</button></div>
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
