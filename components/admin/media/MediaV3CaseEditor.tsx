"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { namingForQuickPhoto, type PhotoRole, type QuickProduct } from "@/lib/mediaQuickUpload";
import {
  describeSlot,
  formatCombinedSetSize,
  getProductMediaTemplate,
  parseInitialSetSizes,
  remapSlotsForTemplate,
  resolveProductMediaTemplate,
  TEMPLATE_LIST,
  type ProductMediaTemplateId,
  type TemplateSlot,
} from "@/lib/mediaProductTemplates";
import {
  createPreviewThumbnail,
  mediaCaseCategories,
  privateMedia,
  relationsApi,
  rotateImageFile,
  uploadCaseDrafts,
  uploadMedia,
  writeMedia,
  type BatchItem,
  type UploadDraft,
} from "@/lib/mediaV3Upload";
import { summarizeProgress } from "@/lib/mediaUploadQueue";
import { MediaV3Modal } from "./MediaV3Modal";
import styles from "./MediaV3.module.css";

export type CaseSummary = {
  id: string; product_code: string; product_title_snapshot: string; order_number: string;
  order_item_id: number | null; actual_made_size: string; category: string | null; subcategory?: string | null;
  media_template?: string | null; top_actual_size?: string | null; bottom_actual_size?: string | null;
  media_edit_token?: string; cover_id?: string | null;
  measured_at?: string | null; updated_at?: string; has_measurements?: number;
  product_photo_count?: number; measurement_photo_count?: number;
};
export type CaseDetail = {
  case: CaseSummary & { order_size_snapshot: string; media_edit_token: string };
  assets: { id: string; slot: string; display_name: string; tags?: string | null; category_id: string; visibility: string }[];
  measurements: { measurement_key: string; measurement_label: string; measurement_kind: string; value_cm: number; source_unit: string }[];
};
export type CaseSource = { product: QuickProduct; order?: { number: string; id: number; size: string } };
type Photo = { id?: string; draft?: UploadDraft; name: string; savedSlot?: string; applied?: boolean };
type ExtraPhoto = Photo & { key: string; role: PhotoRole };
type SlotUploadState = { status: BatchItem["status"]; percent: number; error?: string };

const supplemental: PhotoRole = { key: "supplemental", zh: "补充照片", en: "Additional View" };

export function FileControl({ label, multiple, video, disabled, onFiles, children }: {
  label: string; multiple?: boolean; video?: boolean; disabled?: boolean; onFiles: (files: File[]) => void; children?: ReactNode;
}) {
  return <label className={styles.drop} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
    event.preventDefault(); event.stopPropagation();
    if (!disabled && !event.currentTarget.closest("fieldset:disabled")) onFiles(Array.from(event.dataTransfer.files));
  }}>
    <input className={styles.file} type="file" aria-label={label} multiple={multiple} disabled={disabled}
      accept={video ? "image/jpeg,image/png,image/webp,video/mp4" : "image/jpeg,image/png,image/webp"}
      onChange={(event) => { onFiles(Array.from(event.target.files || [])); event.target.value = ""; }} />
    {children || label}
  </label>;
}

// Downscaled thumbnail preview (~320px WebP) so displaying 6-10 smartphone photos never decodes
// hundreds of megabytes of raw RGBA bitmaps on the main thread.
const LocalPhoto = memo(function LocalPhoto({ file, label }: { file: File; label: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let active = true;
    let url = "";
    void createPreviewThumbnail(file, 320).then((created) => {
      if (!active) {
        URL.revokeObjectURL(created);
        return;
      }
      url = created;
      setSrc(created);
    });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file]);
  if (!src) return <span className={styles.empty}>预览加载中…</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={label} decoding="async" />;
});

function newPhoto(file: File): Photo {
  return { draft: { file, requestId: crypto.randomUUID() }, name: file.name };
}

function loadCasePhotos(detail: CaseDetail | undefined, templateId: ProductMediaTemplateId) {
  const tpl = getProductMediaTemplate(templateId);
  const slots: Record<string, Photo> = {};
  const extras: ExtraPhoto[] = [];
  for (const asset of detail?.assets || []) {
    const tags = (asset.tags || "").split("|").filter(Boolean);
    const assetSlot = (asset.slot || "").trim();
    let matched: TemplateSlot | undefined;
    if (assetSlot) {
      matched = tpl.allSlots.find((s) => s.key === assetSlot || s.legacySlots?.includes(assetSlot));
    } else if (tags.length) {
      matched = tpl.allSlots.find((s) => s.legacyTags?.some((tag) => tags.includes(tag)));
    }
    const photo: Photo = {
      id: asset.id,
      name: asset.display_name,
      savedSlot: asset.slot || (asset.visibility === "public" ? "" : undefined),
    };
    if (matched && !slots[matched.key]) {
      slots[matched.key] = photo;
    } else if (assetSlot && assetSlot !== "supplemental" && assetSlot !== "supplemental-measurement" && !slots[assetSlot]) {
      // Preserve known non-supplemental slots from other templates without losing their slot key.
      slots[assetSlot] = photo;
    } else {
      extras.push({
        ...photo,
        key: asset.id,
        role: asset.category_id === "cat-sizing"
          ? { ...supplemental, key: "supplemental-measurement", kind: "other" }
          : supplemental,
      });
    }
  }
  return { slots, extras };
}

const PhotoBox = memo(function PhotoBox({ photo, label, uploadState, locked, replace, rotate, remove, retry }: {
  photo?: Photo;
  label: string;
  uploadState?: SlotUploadState;
  locked?: boolean;
  replace?: (file: File) => void;
  rotate?: () => void;
  remove: () => void;
  retry?: () => void;
}) {
  const accept = (files: File[]) => { if (files[0] && !locked) replace?.(files[0]); };
  const inFlight = uploadState?.status === "waiting" || uploadState?.status === "original" || uploadState?.status === "preview";
  const image = photo?.draft ? <LocalPhoto file={photo.draft.file} label={label} /> : photo?.id ? (
    // Use 400px thumbnail inside the compact slot card; clicking opens the HD preview.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={privateMedia(photo.id, "thumbnail")} alt={label} loading="lazy" decoding="async" />
  ) : null;

  return <div className={styles.photoBox} onDragOver={replace && !locked ? (event) => event.preventDefault() : undefined}
    onDrop={photo && replace && !locked ? (event) => {
      event.preventDefault();
      if (!event.currentTarget.closest("fieldset:disabled")) accept(Array.from(event.dataTransfer.files));
    } : undefined}>
    {!photo ? <FileControl label={`选择${label}照片`} disabled={locked} onFiles={accept}><b aria-hidden="true">＋</b><span>上传照片</span></FileControl> : <>
      {photo.id && !photo.draft ? <a className={styles.photoLink} href={privateMedia(photo.id, "preview")}
        target="_blank" rel="noreferrer" aria-label={`预览${label}`}>{image}</a> : image}
      {uploadState && <span className={`${styles.slotBadge} ${uploadState.status === "done" ? styles.slotBadgeDone : uploadState.status === "failed" ? styles.slotBadgeFail : ""}`}>
        {uploadState.status === "done" ? "已上传" : uploadState.status === "failed" ? "失败" : uploadState.status === "preview" ? "预览中" : uploadState.status === "original" ? `上传 ${uploadState.percent}%` : "排队中"}
      </span>}
      <div className={styles.photoActions}>
        {rotate && photo.draft && !inFlight && !locked && (
          <button type="button" aria-label={`旋转${label}照片`} title="顺时针旋转 90°" onClick={rotate}>↻</button>
        )}
        {replace && !inFlight && !locked && <FileControl label={`替换${label}照片`} onFiles={accept}>
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5m-4 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5" /></svg>
        </FileControl>}
        {!inFlight && !locked && <button type="button" aria-label={`移除${label}照片`} title="移除关联" onClick={remove}>×</button>}
      </div>
      {uploadState?.status === "failed" && retry && (
        <button type="button" className={styles.slotRetry} onClick={retry} style={{ position: "absolute", right: 4, bottom: 4 }}>重试</button>
      )}
    </>}
  </div>;
});

const SlotCard = memo(function SlotCard({
  role,
  photo,
  measurementValue,
  originalUnit,
  uploadState,
  onReplace,
  onRotate,
  onRemove,
  onRetry,
  onValueChange,
}: {
  role: TemplateSlot;
  photo?: Photo;
  measurementValue: string;
  originalUnit?: string;
  uploadState?: SlotUploadState;
  onReplace: (slotKey: string, file: File) => void;
  onRotate: (slotKey: string) => void;
  onRemove: (slotKey: string) => void;
  onRetry: (slotKey: string) => void;
  onValueChange: (measurementKey: string, value: string) => void;
}) {
  const mKey = role.measurementKey;
  const handleReplace = useCallback((file: File) => onReplace(role.key, file), [onReplace, role.key]);
  const handleRotate = useCallback(() => onRotate(role.key), [onRotate, role.key]);
  const handleRemove = useCallback(() => onRemove(role.key), [onRemove, role.key]);
  const handleRetry = useCallback(() => onRetry(role.key), [onRetry, role.key]);

  return <div className={styles.slot}>
    <strong>{role.zh}</strong>
    <PhotoBox
      photo={photo}
      label={role.zh}
      uploadState={uploadState}
      replace={handleReplace}
      rotate={photo?.draft ? handleRotate : undefined}
      remove={handleRemove}
      retry={uploadState?.status === "failed" ? handleRetry : undefined}
    />
    {mKey && <label className={styles.cm}>
      <input
        inputMode="decimal"
        aria-label={`${role.zh} cm`}
        placeholder="数值"
        value={measurementValue}
        onChange={(event) => onValueChange(mKey, event.target.value)}
      /> cm
    </label>}
    {mKey && originalUnit === "inch" && <small>原值为英寸</small>}
  </div>;
});

export function MediaV3CaseEditor({ source, detail, onSaved, onClose, onArchive, onNew, onExisting }: {
  source: CaseSource; detail?: CaseDetail; onSaved: (item: CaseSummary, categories: string[]) => void;
  onClose: () => void; onArchive: () => void; onNew?: () => void;
  onExisting?: { item: CaseSummary; open: () => void };
}) {
  const autoTemplate = useMemo(
    () => resolveProductMediaTemplate({ category: source.product.category, subcategory: source.product.subcategory }),
    [source.product.category, source.product.subcategory],
  );
  const initialTemplate = useMemo(
    () => resolveProductMediaTemplate({
      category: source.product.category,
      subcategory: source.product.subcategory,
      savedTemplate: detail?.case.media_template,
    }),
    [source.product.category, source.product.subcategory, detail?.case.media_template],
  );
  const initialSetSizes = useMemo(() => parseInitialSetSizes({
    topActualSize: detail?.case.top_actual_size,
    bottomActualSize: detail?.case.bottom_actual_size,
    actualMadeSize: detail?.case.actual_made_size,
    orderSize: source.order?.size,
  }), [detail?.case.top_actual_size, detail?.case.bottom_actual_size, detail?.case.actual_made_size, source.order?.size]);

  const [templateId, setTemplateId] = useState<ProductMediaTemplateId>(initialTemplate);
  const template = getProductMediaTemplate(templateId);

  const [baseline, setBaseline] = useState(() => detail?.measurements || []);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(
    (detail?.measurements || []).map((row) => [row.measurement_key, row.value_cm == null ? "" : String(Number(row.value_cm.toFixed(6)))])
  ));
  const [extraValues, setExtraValues] = useState<{ key: string; label: string; kind: string }[]>([]);
  const [pictures, setPictures] = useState(() => loadCasePhotos(detail, initialTemplate));
  const [size, setSize] = useState(detail?.case.actual_made_size || source.order?.size || "");
  const [topSize, setTopSize] = useState(initialSetSizes.topSize);
  const [bottomSize, setBottomSize] = useState(initialSetSizes.bottomSize);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [success, setSuccess] = useState("");
  const [archiving, setArchiving] = useState(false);
  const [canArchive, setCanArchive] = useState(Boolean(detail));
  const [uploadStates, setUploadStates] = useState<Record<string, SlotUploadState>>({});

  // Live refs so user edits made DURING active photo uploads are never lost on save.
  const latestRef = useRef({ templateId, size, topSize, bottomSize, values, extraValues, pictures, baseline });
  useEffect(() => {
    latestRef.current = { templateId, size, topSize, bottomSize, values, extraValues, pictures, baseline };
  });

  const signatureFor = useCallback((state: {
    templateId: ProductMediaTemplateId;
    size: string;
    topSize: string;
    bottomSize: string;
    values: Record<string, string>;
    extraValues: { key: string; label: string; kind: string }[];
    pictures: { slots: Record<string, Photo>; extras: ExtraPhoto[] };
  }) => JSON.stringify({
    templateId: state.templateId,
    size: state.size,
    topSize: state.topSize,
    bottomSize: state.bottomSize,
    values: state.values,
    extraValues: state.extraValues,
    slots: Object.entries(state.pictures.slots).map(([k, p]) => [k, p.id || p.draft?.requestId || p.name]),
    extras: state.pictures.extras.map((p) => [p.key, p.id || p.draft?.requestId || p.name]),
  }), []);

  const currentSignature = useMemo(
    () => signatureFor({ templateId, size, topSize, bottomSize, values, extraValues, pictures }),
    [signatureFor, templateId, size, topSize, bottomSize, values, extraValues, pictures],
  );
  const [savedDraft, setSavedDraft] = useState(currentSignature);
  const dirty = currentSignature !== savedDraft;

  const caseId = useRef(detail?.case.id || crypto.randomUUID());
  const revision = useRef(detail?.case.media_edit_token || "");
  const operation = useRef<{ signature: string; id: string } | null>(null);
  const created = useRef(Boolean(detail));
  const running = useRef(false);

  // Throttled progress publisher to prevent excessive full-modal re-renders while uploading.
  const progressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingProgress = useRef<{ banner: string; states: Record<string, SlotUploadState> } | null>(null);
  const flushProgress = useCallback(() => {
    if (progressTimer.current) {
      clearTimeout(progressTimer.current);
      progressTimer.current = null;
    }
    if (pendingProgress.current) {
      const { banner, states } = pendingProgress.current;
      pendingProgress.current = null;
      setProgress(banner);
      setUploadStates(states);
    }
  }, []);
  const publishProgress = useCallback((banner: string, states: Record<string, SlotUploadState>, immediate = false) => {
    pendingProgress.current = { banner, states };
    if (immediate) {
      flushProgress();
      return;
    }
    if (!progressTimer.current) {
      progressTimer.current = setTimeout(flushProgress, 50);
    }
  }, [flushProgress]);
  useEffect(() => () => { if (progressTimer.current) clearTimeout(progressTimer.current); }, []);

  // Non-destructive manual template switcher: remaps semantic equivalents and retains all other photos/values.
  // Clears stale savedSlot on any photo whose slot key changed so saving persists its remapped position.
  const handleSwitchTemplate = useCallback((nextId: ProductMediaTemplateId) => {
    if (nextId === templateId || busy || running.current) return;
    setPictures((current) => {
      const remapped = remapSlotsForTemplate(current.slots, templateId, nextId);
      const nextSlots: Record<string, Photo> = {};
      for (const [newKey, photo] of Object.entries(remapped)) {
        const moved = current.slots[newKey] !== photo;
        nextSlots[newKey] = moved ? { ...photo, savedSlot: undefined } : photo;
      }
      return { ...current, slots: nextSlots };
    });
    if (nextId === "sets") {
      const currentSingle = size.trim() || source.order?.size || "";
      if (!topSize.trim() && currentSingle) setTopSize(currentSingle);
      if (!bottomSize.trim() && currentSingle) setBottomSize(currentSingle);
    } else if (templateId === "sets" && !size.trim()) {
      const combined = formatCombinedSetSize(topSize, bottomSize);
      if (combined) setSize(combined);
    }
    setTemplateId(nextId);
  }, [busy, templateId, size, topSize, bottomSize, source.order?.size]);

  const handleReplaceSlot = useCallback((slotKey: string, file: File) => {
    setPictures((current) => ({
      ...current,
      slots: { ...current.slots, [slotKey]: newPhoto(file) },
    }));
    setUploadStates((prev) => {
      if (!prev[slotKey]) return prev;
      const next = { ...prev };
      delete next[slotKey];
      return next;
    });
  }, []);

  const handleRotateSlot = useCallback((slotKey: string) => {
    const currentPhoto = latestRef.current.pictures.slots[slotKey];
    if (!currentPhoto?.draft) return;
    void rotateImageFile(currentPhoto.draft.file).then((rotated) => {
      setPictures((current) => {
        if (current.slots[slotKey]?.draft?.requestId !== currentPhoto.draft?.requestId) return current;
        return { ...current, slots: { ...current.slots, [slotKey]: newPhoto(rotated) } };
      });
    }).catch((cause) => {
      setError(cause instanceof Error ? cause.message : "图片旋转失败。");
    });
  }, []);

  const handleRemoveSlot = useCallback((slotKey: string) => {
    setPictures((current) => {
      const slots = { ...current.slots };
      delete slots[slotKey];
      return { ...current, slots };
    });
    setUploadStates((prev) => {
      if (!prev[slotKey]) return prev;
      const next = { ...prev };
      delete next[slotKey];
      return next;
    });
  }, []);

  const handleValueChange = useCallback((measurementKey: string, nextValue: string) => {
    setValues((current) => ({ ...current, [measurementKey]: nextValue }));
  }, []);

  // Retry a SINGLE failed photo without touching or re-uploading any other photos.
  const retrySinglePhoto = useCallback(async (targetKey: string, isExtra = false) => {
    if (running.current) return;
    const cur = latestRef.current;
    const activeTpl = getProductMediaTemplate(cur.templateId);
    const photo = isExtra
      ? cur.pictures.extras.find((item) => item.key === targetKey)
      : cur.pictures.slots[targetKey];
    if (!photo?.draft || (photo.draft.complete && photo.id)) return;
    const role: PhotoRole = isExtra
      ? (photo as ExtraPhoto).role
      : activeTpl.allSlots.find((s) => s.key === targetKey) || { key: targetKey, ...describeSlot(targetKey) };
    const effectiveSize = activeTpl.splitSizes ? formatCombinedSetSize(cur.topSize, cur.bottomSize) : cur.size.trim();
    const stateKey = isExtra ? `extra:${targetKey}` : targetKey;
    running.current = true;
    setBusy(true);
    setError("");
    setUploadStates((prev) => ({ ...prev, [stateKey]: { status: "original", percent: photo.draft?.originalDone ? 75 : 0 } }));
    try {
      if (!created.current) {
        if (!effectiveSize) throw new Error("请先填写实际尺码后再重试上传。");
        await writeMedia(`${relationsApi}/fit-cases`, "POST", {
          requestId: caseId.current,
          productCode: source.product.product_code,
          orderNumber: source.order?.number || "",
          orderItemId: source.order?.id,
          actualMadeSize: effectiveSize,
          templateType: cur.templateId,
          topActualSize: activeTpl.splitSizes ? cur.topSize.trim() : "",
          bottomActualSize: activeTpl.splitSizes ? cur.bottomSize.trim() : "",
        });
        created.current = true;
      }
      const category = role.kind ? "cat-sizing" : "cat-product";
      const uploadedId = await uploadMedia(photo.draft, caseId.current, category, {
        precise: Boolean(role.kind),
        displayName: namingForQuickPhoto(source.product.title, effectiveSize, role, undefined, source.order?.number).base,
        onStage: (stage) => setUploadStates((prev) => ({ ...prev, [stateKey]: { ...prev[stateKey], status: stage } })),
        onProgress: (percent) => setUploadStates((prev) => ({ ...prev, [stateKey]: { ...prev[stateKey], percent } })),
      });
      setPictures((current) => isExtra
        ? { ...current, extras: current.extras.map((item) => item.key === targetKey ? { ...item, id: uploadedId } : item) }
        : { ...current, slots: current.slots[targetKey] ? { ...current.slots, [targetKey]: { ...current.slots[targetKey], id: uploadedId } } : current.slots });
      setUploadStates((prev) => ({ ...prev, [stateKey]: { status: "done", percent: 100 } }));
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "上传失败";
      setUploadStates((prev) => ({ ...prev, [stateKey]: { status: "failed", percent: photo.draft?.originalDone ? 75 : 0, error: msg } }));
      setError(`${role.zh} 重试失败：${msg}`);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [source.order, source.product.product_code, source.product.title]);

  const handleRetrySlot = useCallback((slotKey: string) => {
    void retrySinglePhoto(slotKey, false);
  }, [retrySinglePhoto]);

  const activeSlotKeys = useMemo(() => new Set(template.allSlots.map((s) => s.key)), [template]);
  const activeMeasureKeys = useMemo(
    () => new Set(template.measurementSlots.map((s) => s.measurementKey!).filter(Boolean)),
    [template],
  );

  // Photos belonging to another template that were preserved when switching templates.
  const preservedSlotEntries = useMemo(
    () => Object.entries(pictures.slots).filter(([key]) => !activeSlotKeys.has(key)),
    [pictures.slots, activeSlotKeys],
  );

  // Measurements outside the active template (custom measurements + historical/switched-template measurements).
  const extraFields = useMemo(() => {
    const knownPreservedLabels: Record<string, string> = {
      "upper:chest-width": "平铺胸宽（原模板保留）",
      "upper:body-length": "衣长（原模板保留）",
      "upper:sleeve-length": "袖长（原模板保留）",
      "trousers:waist-width": "平铺腰宽（原模板保留）",
      "trousers:trouser-length": "裤长（原模板保留）",
    };
    const seen = new Set<string>();
    const list: Array<{ key: string; label: string; kind: string; editableName: boolean; fromOtherTemplate: boolean }> = [];
    for (const row of baseline) {
      if (activeMeasureKeys.has(row.measurement_key)) continue;
      seen.add(row.measurement_key);
      list.push({
        key: row.measurement_key,
        label: row.measurement_label,
        kind: row.measurement_kind,
        editableName: false,
        fromOtherTemplate: Boolean(knownPreservedLabels[row.measurement_key]),
      });
    }
    // Also preserve unsaved typed values from a previously viewed template!
    for (const [mKey, val] of Object.entries(values)) {
      if (!val.trim() || activeMeasureKeys.has(mKey) || seen.has(mKey) || extraValues.some((e) => e.key === mKey)) continue;
      seen.add(mKey);
      list.push({
        key: mKey,
        label: knownPreservedLabels[mKey] || mKey,
        kind: mKey.includes("width") ? "flat-width" : mKey.includes("length") ? "length" : "other",
        editableName: false,
        fromOtherTemplate: true,
      });
    }
    for (const row of extraValues) {
      if (seen.has(row.key)) continue;
      seen.add(row.key);
      list.push({ key: row.key, label: row.label, kind: row.kind, editableName: true, fromOtherTemplate: false });
    }
    return list;
  }, [baseline, values, extraValues, activeMeasureKeys]);

  const preservedMeasurements = useMemo(() => extraFields.filter((f) => f.fromOtherTemplate), [extraFields]);
  const customMeasurements = useMemo(() => extraFields.filter((f) => !f.fromOtherTemplate), [extraFields]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (running.current) return;
    setError(""); setSuccess("");

    const snapshot = latestRef.current;
    const activeTpl = getProductMediaTemplate(snapshot.templateId);
    const effectiveSize = activeTpl.splitSizes
      ? formatCombinedSetSize(snapshot.topSize, snapshot.bottomSize)
      : snapshot.size.trim();
    if (!effectiveSize) {
      setError(activeTpl.splitSizes ? "请至少填写上衣或裤子的实际尺码。" : "请填写实际尺码。");
      return;
    }

    const collectEntries = (state: typeof latestRef.current) => {
      const tpl = getProductMediaTemplate(state.templateId);
      const list: Array<{ stateKey: string; slotKey: string; role: PhotoRole; photo: Photo }> = [];
      const seenSlots = new Set<string>();
      for (const slot of tpl.allSlots) {
        if (state.pictures.slots[slot.key]) {
          list.push({ stateKey: slot.key, slotKey: slot.key, role: slot, photo: state.pictures.slots[slot.key] });
          seenSlots.add(slot.key);
        }
      }
      // Keep any preserved photos from other templates so they are never silently dropped on save.
      for (const [slotKey, photo] of Object.entries(state.pictures.slots)) {
        if (seenSlots.has(slotKey)) continue;
        const desc = describeSlot(slotKey);
        list.push({ stateKey: slotKey, slotKey, role: { key: slotKey, ...desc }, photo });
      }
      for (const photo of state.pictures.extras) {
        list.push({ stateKey: `extra:${photo.key}`, slotKey: photo.role.key, role: photo.role, photo });
      }
      return list;
    };

    const collectMeasurementDelta = (state: typeof latestRef.current) => {
      const tpl = getProductMediaTemplate(state.templateId);
      const defsMap = new Map<string, { key: string; label: string; kind: string }>();
      for (const slot of tpl.measurementSlots) {
        if (slot.measurementKey && slot.kind) {
          defsMap.set(slot.measurementKey, { key: slot.measurementKey, label: slot.en, kind: slot.kind });
        }
      }
      for (const row of state.baseline) {
        if (!defsMap.has(row.measurement_key)) {
          defsMap.set(row.measurement_key, { key: row.measurement_key, label: row.measurement_label, kind: row.measurement_kind });
        }
      }
      for (const [mKey, val] of Object.entries(state.values)) {
        if (val.trim() && !defsMap.has(mKey) && !state.extraValues.some((e) => e.key === mKey)) {
          const fallbackLabel = mKey === "upper:chest-width" ? "Flat Chest Width"
            : mKey === "upper:body-length" ? "Body Length"
              : mKey === "upper:sleeve-length" ? "Sleeve Length"
                : mKey === "trousers:waist-width" ? "Flat Waist Width"
                  : mKey === "trousers:trouser-length" ? "Trouser Length"
                    : mKey;
          defsMap.set(mKey, {
            key: mKey,
            label: fallbackLabel,
            kind: mKey.includes("width") ? "flat-width" : mKey.includes("length") ? "length" : "other",
          });
        }
      }
      for (const row of state.extraValues) {
        if (!defsMap.has(row.key)) defsMap.set(row.key, row);
      }
      const changes: { key: string; label: string; kind: string; value: number; unit: "cm" }[] = [];
      const removed: string[] = [];
      for (const field of defsMap.values()) {
        const prev = state.baseline.find((row) => row.measurement_key === field.key);
        const input = (state.values[field.key] || "").trim();
        if (!input) {
          if (prev?.value_cm != null) removed.push(field.key);
          continue;
        }
        const value = Number(input);
        if (!/^\d+(?:\.\d+)?$/.test(input) || value < 0.01 || value > 1000 || !field.label.trim()) {
          return { error: `${field.label || "补充测量"}请输入 0.01–1000 的厘米数值和有效名称。` };
        }
        if (prev?.value_cm != null && Number(prev.value_cm.toFixed(6)) === value) continue;
        changes.push({
          ...field,
          label: prev?.measurement_label || field.label,
          kind: prev?.measurement_kind || field.kind,
          value,
          unit: "cm",
        });
      }
      return { changes, removed };
    };

    const preCheck = collectMeasurementDelta(snapshot);
    if ("error" in preCheck) { setError(preCheck.error!); return; }

    const initialEntries = collectEntries(snapshot);
    if (!created.current && !initialEntries.length && !preCheck.changes.length) {
      setError("请至少添加一张照片或一个实测数值。");
      return;
    }
    if (initialEntries.length > 60) { setError("单个案例最多保存 60 张照片。"); return; }
    if (detail?.assets.some((asset) => asset.visibility === "public" &&
      (effectiveSize !== detail.case.actual_made_size || !initialEntries.some(({ photo }) => photo.id === asset.id)))) {
      setError("修改实际尺码、移除或替换公开照片前，请先核对并撤销相关素材的公开状态。");
      return;
    }

    running.current = true; setBusy(true);
    try {
      if (!created.current) {
        await writeMedia(`${relationsApi}/fit-cases`, "POST", {
          requestId: caseId.current,
          productCode: source.product.product_code,
          orderNumber: source.order?.number || "",
          orderItemId: source.order?.id,
          actualMadeSize: effectiveSize,
          templateType: snapshot.templateId,
          topActualSize: activeTpl.splitSizes ? snapshot.topSize.trim() : "",
          bottomActualSize: activeTpl.splitSizes ? snapshot.bottomSize.trim() : "",
        });
        created.current = true;
      }

      const draftEntries = initialEntries.filter(({ photo }) => Boolean(photo.draft) && !(photo.draft?.complete && photo.id));
      if (draftEntries.length) {
        const stateMap: Record<string, SlotUploadState> = {};
        const outcomes = await uploadCaseDrafts(
          draftEntries.map(({ role, photo }) => ({
            draft: photo.draft!,
            categoryId: role.kind ? "cat-sizing" : "cat-product",
            precise: Boolean(role.kind),
            displayName: namingForQuickPhoto(source.product.title, effectiveSize, role, undefined, source.order?.number).base,
          })),
          caseId.current,
          {
            onUpdate: (items) => {
              const summary = summarizeProgress(items);
              const nextStates: Record<string, SlotUploadState> = { ...stateMap };
              items.forEach((item, idx) => {
                nextStates[draftEntries[idx].stateKey] = { status: item.status, percent: item.percent, error: item.error };
              });
              const terminal = summary.running === 0 && summary.waiting === 0;
              publishProgress(
                `上传图片：共 ${summary.total} · 已完成 ${summary.finished} · 处理中 ${summary.running} · 等待 ${summary.waiting} · 失败 ${summary.failed} · ${summary.percent}%`,
                nextStates,
                terminal,
              );
            },
          },
        );
        flushProgress();
        outcomes.forEach((res, idx) => {
          if (res.ok) draftEntries[idx].photo.id = res.assetId;
        });
        const failedList = outcomes.filter((r) => !r.ok);
        if (failedList.length) {
          const firstErr = !failedList[0].ok ? failedList[0].error : "请重试";
          throw new Error(`${failedList.length} 张照片上传失败（${firstErr}）；已完成照片已保留，可单独点击失败照片的“重试”按钮或再次点击保存续传。`);
        }
      }

      // Re-read the latest form state so any sizes/measurements typed WHILE photos were uploading are saved!
      const latest = latestRef.current;
      const latestTpl = getProductMediaTemplate(latest.templateId);
      const latestSize = latestTpl.splitSizes ? formatCombinedSetSize(latest.topSize, latest.bottomSize) : latest.size.trim();
      const finalDelta = collectMeasurementDelta(latest);
      if ("error" in finalDelta) throw new Error(finalDelta.error);

      const finalEntries = collectEntries(latest);
      const unapplied = finalEntries.filter(({ photo }) => photo.draft && photo.id && !photo.applied);
      if (unapplied.length) {
        setProgress(`批量关联业务关系（${unapplied.length} 张）…`);
        const assetIds = unapplied.map(({ photo }) => photo.id as string);
        const applyBody = {
          assetIds,
          mode: "append",
          products: [{ productCode: source.product.product_code }],
          orders: source.order ? [{
            orderNumber: source.order.number,
            orderItemId: source.order.id,
            productCode: source.product.product_code,
            actualMadeSize: latestSize || effectiveSize,
          }] : [],
        };
        const bulkRes = await writeMedia<{ ok: boolean; failed?: Array<{ assetId: string; error: string }> }>(
          `${relationsApi}/bulk-apply`,
          "POST",
          applyBody,
        );
        if (!bulkRes.ok && bulkRes.failed?.length) {
          throw new Error(`部分照片关联业务关系失败：${bulkRes.failed[0].error}`);
        }
        for (const { photo } of unapplied) photo.applied = true;
      }

      const uploadedEntries = finalEntries.filter(({ photo }) => Boolean(photo.id));
      const stillPendingNewPhotos = finalEntries.some(({ photo }) => Boolean(photo.draft) && !photo.id);
      const linked = uploadedEntries.map(({ slotKey, photo }) => ({ id: photo.id!, slot: photo.savedSlot ?? slotKey }));

      setProgress("保存案例…");
      const payload = {
        revision: revision.current,
        actualMadeSize: latestSize || effectiveSize,
        templateType: latest.templateId,
        topActualSize: latestTpl.splitSizes ? latest.topSize.trim() : "",
        bottomActualSize: latestTpl.splitSizes ? latest.bottomSize.trim() : "",
        photos: linked,
        measurements: finalDelta.changes,
        removeMeasurements: finalDelta.removed,
      };
      const signature = JSON.stringify(payload);
      if (operation.current?.signature !== signature) operation.current = { signature, id: crypto.randomUUID() };
      const result = await writeMedia<{ revision: string }>(
        `${relationsApi}/fit-cases-v3/${caseId.current}`,
        "PATCH",
        { ...payload, operationId: operation.current.id },
      );
      revision.current = result.revision;

      const nextBaseline = [
        ...latest.baseline.filter((m) => !finalDelta.removed.includes(m.measurement_key)
          && !finalDelta.changes.some((change) => change.key === m.measurement_key)),
        ...finalDelta.changes.map((change) => ({
          measurement_key: change.key,
          measurement_label: change.label,
          measurement_kind: change.kind,
          value_cm: change.value,
          source_unit: "cm",
        })),
      ];
      setBaseline(nextBaseline);

      // Clear draft flag ONLY for photos that were uploaded & saved (keep any newly added photos typed during save!).
      const savedIds = new Set(linked.map((l) => l.id));
      const nextPictures = {
        slots: Object.fromEntries(Object.entries(latest.pictures.slots).map(([key, photo]) => (
          photo.id && savedIds.has(photo.id)
            ? [key, { id: photo.id, name: photo.name, savedSlot: photo.savedSlot ?? key }]
            : [key, photo]
        ))),
        extras: latest.pictures.extras.map((photo) => {
          if (photo.id && savedIds.has(photo.id)) {
            const { draft, ...rest } = photo;
            void draft;
            return { ...rest, savedSlot: photo.savedSlot ?? photo.role.key };
          }
          return photo;
        }),
      };
      setPictures(nextPictures);
      setUploadStates({});
      setSavedDraft(signatureFor({
        templateId: latest.templateId,
        size: latest.size,
        topSize: latest.topSize,
        bottomSize: latest.bottomSize,
        values: latest.values,
        extraValues: latest.extraValues,
        pictures: nextPictures,
      }));
      setCanArchive(true);
      setSuccess(stillPendingNewPhotos
        ? "当前照片与数据已保存；上传期间新添加的照片尚未上传，请再次点击保存。"
        : "已保存，可继续填写实测数值或补充照片。");
      onSaved({
        id: caseId.current,
        product_code: source.product.product_code,
        product_title_snapshot: source.product.title,
        category: source.product.category,
        subcategory: source.product.subcategory,
        media_template: latest.templateId,
        top_actual_size: latestTpl.splitSizes ? latest.topSize.trim() : "",
        bottom_actual_size: latestTpl.splitSizes ? latest.bottomSize.trim() : "",
        order_number: source.order?.number || "",
        order_item_id: source.order?.id ?? null,
        actual_made_size: latestSize || effectiveSize,
        cover_id: uploadedEntries.find(({ role }) => !role.kind)?.photo.id,
        updated_at: new Date().toISOString(),
        measured_at: detail?.case.measured_at,
        has_measurements: Number(nextBaseline.some((row) => row.value_cm != null)),
        product_photo_count: uploadedEntries.filter(({ role }) => !role.kind).length,
        measurement_photo_count: uploadedEntries.filter(({ role }) => Boolean(role.kind)).length,
      }, [...uploadedEntries.map(({ role }) => role.kind ? "cat-sizing" : "cat-product"), ...(nextBaseline.length ? ["cat-sizing"] : [])]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败，请重试。");
    } finally {
      flushProgress();
      running.current = false; setBusy(false); setProgress("");
    }
  }

  async function archive() {
    running.current = true; setBusy(true); setError("");
    try {
      await writeMedia(`${relationsApi}/fit-cases-v3/${caseId.current}`, "PATCH",
        { archive: true, revision: revision.current, operationId: crypto.randomUUID() });
      onArchive();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "归档失败。"); }
    finally { running.current = false; setBusy(false); setArchiving(false); }
  }

  const failedSlotCount = Object.values(uploadStates).filter((s) => s.status === "failed").length;

  return <MediaV3Modal title="商品素材" wide busy={busy} dirty={dirty} onClose={onClose} onSubmit={archiving ? undefined : save} actions={<>
    {archiving ? <button type="button" disabled={busy} className={styles.primary} onClick={() => void archive()}>确认归档</button> :
      <button className={styles.primary} disabled={busy} type="submit">
        {busy ? "上传保存中…" : failedSlotCount > 0 ? `重试失败照片并保存（${failedSlotCount}）` : "保存"}
      </button>}
  </>}>
    <div className={styles.recordHeading}>
      <div>
        <strong>{source.product.title}</strong>
        <small>
          {source.product.product_code}
          {source.product.category ? ` · ${source.product.category}${source.product.subcategory ? ` / ${source.product.subcategory}` : ""}` : " · 未识别分类"}
          {source.order && ` · ${source.order.number} · 订单尺码 ${source.order.size || "—"}`}
        </small>
      </div>
      {onNew && <button type="button" disabled={busy || dirty || archiving} onClick={onNew}>新建案例</button>}
      {onExisting && !canArchive && <button type="button" disabled={busy || dirty} onClick={onExisting.open}>
        编辑已有记录 · {onExisting.item.actual_made_size || "未填尺码"} · {onExisting.item.order_number || "无订单"}
      </button>}
    </div>

    {/* Form inputs stay interactive even while photos are uploading (no fieldset disabled lock). */}
    <fieldset>
      <div className={styles.templateBar} aria-label="素材模板切换">
        <div>
          <strong>拍摄与测量模板</strong>
          <small>自动匹配：{getProductMediaTemplate(autoTemplate).labelZh}（可手动切换，不会删除已填数据）</small>
        </div>
        <div className={styles.templateTabs} role="group" aria-label="模板选择">
          {TEMPLATE_LIST.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              disabled={busy}
              aria-pressed={templateId === tpl.id}
              onClick={() => handleSwitchTemplate(tpl.id)}
            >
              {tpl.labelZh}
            </button>
          ))}
        </div>
      </div>

      {!template.splitSizes ? (
        <label className={styles.size}>
          实际尺码
          <input aria-label="实际尺码" value={size} maxLength={60} onChange={(event) => setSize(event.target.value)} />
        </label>
      ) : (
        <div className={styles.size} aria-label="套装分区域实际尺码">
          <label className={styles.size}>
            上衣实际尺码
            <input aria-label="上衣实际尺码" value={topSize} maxLength={30} placeholder={source.order?.size || "如 L"}
              onChange={(event) => setTopSize(event.target.value)} />
          </label>
          <label className={styles.size}>
            裤子实际尺码
            <input aria-label="裤子实际尺码" value={bottomSize} maxLength={30} placeholder={source.order?.size || "如 L"}
              onChange={(event) => setBottomSize(event.target.value)} />
          </label>
        </div>
      )}

      {template.sections.map((section) => {
        const photoGridClass = section.photoSlots.length === 2 ? styles.slotsTwo : styles.slots;
        const measureGridClass = section.measurementSlots.length === 2 ? styles.slotsTwo : styles.slots;
        return <div key={section.id} className={template.sections.length > 1 ? styles.regionBlock : undefined}>
          {template.sections.length > 1 && <div className={styles.regionHeader}>
            <h3>{section.titleZh}</h3>
            <small>{section.id === "upper" ? `上衣尺码：${topSize || "未填写"}` : `裤子尺码：${bottomSize || "未填写"}`}</small>
          </div>}
          <div>
            <h3>{template.sections.length > 1 ? `${section.titleZh} · ${mediaCaseCategories[0].label}` : mediaCaseCategories[0].label}</h3>
            <div className={photoGridClass}>
              {section.photoSlots.map((role) => (
                <SlotCard
                  key={role.key}
                  role={role}
                  photo={pictures.slots[role.key]}
                  measurementValue=""
                  uploadState={uploadStates[role.key]}
                  onReplace={handleReplaceSlot}
                  onRotate={handleRotateSlot}
                  onRemove={handleRemoveSlot}
                  onRetry={handleRetrySlot}
                  onValueChange={handleValueChange}
                />
              ))}
            </div>
          </div>
          {section.measurementSlots.length > 0 && <div>
            <h3>{template.sections.length > 1 ? `${section.titleZh} · ${mediaCaseCategories[1].label}` : mediaCaseCategories[1].label}</h3>
            <p className={styles.measureHint}>平铺胸宽 / 平铺腰宽为单面平铺实测（cm），非整圈胸围或腰围。</p>
            <div className={measureGridClass}>
              {section.measurementSlots.map((role) => (
                <SlotCard
                  key={role.key}
                  role={role}
                  photo={pictures.slots[role.key]}
                  measurementValue={role.measurementKey ? (values[role.measurementKey] || "") : ""}
                  originalUnit={role.measurementKey ? baseline.find((row) => row.measurement_key === role.measurementKey)?.source_unit : undefined}
                  uploadState={uploadStates[role.key]}
                  onReplace={handleReplaceSlot}
                  onRotate={handleRotateSlot}
                  onRemove={handleRemoveSlot}
                  onRetry={handleRetrySlot}
                  onValueChange={handleValueChange}
                />
              ))}
            </div>
          </div>}
        </div>;
      })}

      {(preservedSlotEntries.length > 0 || preservedMeasurements.length > 0) && (
        <div className={styles.preservedBox} role="region" aria-label="切换模板保留的资料">
          <strong>已保留的其他模板照片与测量（切换模板未删除）</strong>
          {preservedSlotEntries.length > 0 && <div className={styles.grid}>
            {preservedSlotEntries.map(([slotKey, photo]) => {
              const desc = describeSlot(slotKey);
              return <div className={styles.tile} key={slotKey}>
                <PhotoBox
                  photo={photo}
                  label={desc.zh}
                  uploadState={uploadStates[slotKey]}
                  replace={(file) => handleReplaceSlot(slotKey, file)}
                  rotate={photo.draft ? () => handleRotateSlot(slotKey) : undefined}
                  remove={() => handleRemoveSlot(slotKey)}
                  retry={uploadStates[slotKey]?.status === "failed" ? () => handleRetrySlot(slotKey) : undefined}
                />
                <small>{desc.zh} · {photo.name}</small>
              </div>;
            })}
          </div>}
          {preservedMeasurements.map((row) => (
            <label className={styles.row} key={row.key}>
              <span>{row.label}</span>
              <span className={styles.cm}>
                <input aria-label={`${row.label} cm`} inputMode="decimal" value={values[row.key] || ""}
                  onChange={(event) => handleValueChange(row.key, event.target.value)} /> cm
              </span>
            </label>
          ))}
        </div>
      )}

      <details open={templateId === "generic" || pictures.extras.length > 0 || customMeasurements.length > 0}>
        <summary>
          {templateId === "generic" ? "补充照片与自定义测量" : "补充照片与测量"}
          {pictures.extras.length || customMeasurements.length
            ? `（${pictures.extras.length} 张照片 / ${customMeasurements.length} 项测量）`
            : ""}
        </summary>
        <div className={styles.grid}>{pictures.extras.map((photo) => {
          const stateKey = `extra:${photo.key}`;
          return <div className={styles.tile} key={photo.key}>
            <PhotoBox
              photo={photo}
              label={photo.name}
              uploadState={uploadStates[stateKey]}
              rotate={photo.draft ? () => {
                void rotateImageFile(photo.draft!.file).then((rotated) => {
                  setPictures((current) => ({
                    ...current,
                    extras: current.extras.map((item) => item.key === photo.key ? { ...newPhoto(rotated), key: item.key, role: item.role } : item),
                  }));
                }).catch((cause) => setError(cause instanceof Error ? cause.message : "图片旋转失败。"));
              } : undefined}
              remove={() => setPictures((current) => ({ ...current, extras: current.extras.filter((item) => item.key !== photo.key) }))}
              retry={uploadStates[stateKey]?.status === "failed" ? () => void retrySinglePhoto(photo.key, true) : undefined}
            />
            <small>{photo.name}</small>
          </div>;
        })}</div>
        <FileControl label="添加补充照片" multiple onFiles={(files) => setPictures((current) => ({
          ...current, extras: [...current.extras, ...files.map((file) => ({ ...newPhoto(file), key: crypto.randomUUID(), role: supplemental }))],
        }))} />
        {customMeasurements.map((row) => <label className={styles.row} key={row.key}>
          {!row.editableName ? row.label :
            <input aria-label="补充测量名称" placeholder="测量名称（如肩宽、裤脚宽）" value={row.label} maxLength={80} onChange={(event) =>
              setExtraValues((current) => current.map((item) => item.key === row.key ? { ...item, label: event.target.value } : item))} />}
          <span className={styles.cm}>
            <input aria-label={`${row.label || "补充测量"} cm`} inputMode="decimal" value={values[row.key] || ""}
              onChange={(event) => handleValueChange(row.key, event.target.value)} /> cm
          </span>
        </label>)}
        <button type="button" onClick={() => setExtraValues((current) => [...current, { key: `extra:${crypto.randomUUID()}`, label: "", kind: "other" }])}>
          添加自定义测量
        </button>
      </details>
    </fieldset>
    {(error || success || progress) && <p role={error ? "alert" : "status"} className={error ? styles.error : undefined}>{error || progress || success}</p>}
    {canArchive && <details className={styles.manage}>
      <summary>案例管理</summary><div className={styles.archive}>
        {archiving ? <><p>归档此案例？原照片和其他引用会保留。</p>
          <button type="button" disabled={busy} onClick={() => setArchiving(false)}>不归档</button></> :
          <button type="button" disabled={busy || dirty} onClick={() => setArchiving(true)}>归档案例</button>}
      </div>
    </details>}
  </MediaV3Modal>;
}
