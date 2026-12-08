"use client";

import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  detailRoles, extraMeasureRoles, hasQuickDraft, initialGarment, measureRoles, photoRoles, quickMeasurement, quickPhotosBySlot, retainPhotoRoles, reversibleRoles,
  type DraftMeasurement, type Garment, type PhotoRole, type QuickBatch, type QuickFile, type QuickOrderItem, type QuickProduct,
} from "@/lib/mediaQuickUpload";
import styles from "./QuickProductUpload.module.css";

export type QuickSource = { product?: string; order?: string; item?: number };
type Pending = { id: string; file: File; slot: string; preview: string };
export type QuickProgress = { id: string; active: boolean; canViewPhotos: boolean; canViewFit: boolean;
  items: { id: string; status: string; error: string; progress: number }[] };
type Confirmation = { title: string; message: string; action: string; accept: () => void };
type Extra = { id: string; role: PhotoRole; description: string };
type CaseOption = {
  id: string; name: string; measured_at: string; actual_made_size: string; photo_count: number;
  order_number: string; order_item_id: number | null;
};
type OrderDetails = { number: string; items: QuickOrderItem[] };
const orderUrl = (value: string) => `orders/${encodeURIComponent(value)}`;
const imageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const maxPhotoSize = 20 * 1024 * 1024;
const emptyMeasure = { value: "", unit: "cm" } as const;

async function relation<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/admin/media-relations/${path}`, { signal, credentials: "same-origin", cache: "no-store" });
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "查询失败，请重试。");
  return data;
}

function productFromItem(item: QuickOrderItem): QuickProduct {
  return {
    product_code: item.product_code, title: item.current_title || item.title, slug: item.current_slug || item.slug,
    image_url: item.image_url, status: item.product_status || "historical", category: item.category, subcategory: item.subcategory, color: item.color,
  };
}

function categoryName(cap: string | null) {
  const names: Record<string, string> = { outerwear: "外套", tops: "上衣", bottoms: "裤装", shoes: "鞋履", accessories: "配饰" };
  return cap ? names[cap] || cap : "分类未记录";
}

function localDay() {
  const now = new Date();
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
}

function FileDrop({ label, add, children }: { label: string; add: (list: File[]) => void; children?: ReactNode }) {
  const drop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer.files.length) add(Array.from(event.dataTransfer.files));
  };
  return <div className={styles.drop} onDragOver={(event) => event.preventDefault()} onDrop={drop}>
    <label className={styles.filePicker}><span>选取或拖入照片</span>
      <input aria-label={label} type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" multiple
        onChange={(event) => { add(Array.from(event.target.files || [])); event.currentTarget.value = ""; }} />
    </label>
    {children}
  </div>;
}

function ProductThumbnail({ url }: { url?: string | null }) {
  return url ? <img className={styles.productImage} src={url} alt="" loading="lazy" /> : <span className={styles.productPlaceholder}>无图</span>;
}

export function QuickProductUpload({ source, onClose, onSubmit, progress, onRetry, onView, onNext }: {
  source: QuickSource; onClose: () => void; onSubmit: (batch: QuickBatch) => Promise<void>;
  progress?: QuickProgress; onRetry: (id: string) => void; onView: (kind: "photos" | "fit") => void;
  onNext: (orderNumber?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [sessionBatchId, setSessionBatchId] = useState("");
  const initialSource = useRef(source);
  const submitted = useRef(false);
  const previews = useRef(new Map<string, string>());
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [mode, setMode] = useState<"product" | "order">(source.order ? "order" : "product");
  const [input, setInput] = useState(source.order || source.product || "");
  const [products, setProducts] = useState<QuickProduct[]>([]);
  const [order, setOrder] = useState<OrderDetails | null>(null);
  const [orderResult, setOrderResult] = useState<OrderDetails | null>(null);
  const [item, setItem] = useState<QuickOrderItem | null>(null);
  const [product, setProduct] = useState<QuickProduct | null>(null);
  const [size, setSize] = useState("");
  const [garment, setGarment] = useState<Garment>("upper");
  const [reversible, setReversible] = useState(false);
  const [pending, setPending] = useState<Pending[]>([]);
  const [extras, setExtras] = useState<Extra[]>([]);
  const [extraMeasures, setExtraMeasures] = useState<Extra[]>([]);
  const [measures, setMeasures] = useState<Record<string, DraftMeasurement>>({});
  const [cases, setCases] = useState<CaseOption[]>([]);
  const [caseId, setCaseId] = useState("");
  const [casesPending, setCasesPending] = useState(false);
  const [caseLookupFailed, setCaseLookupFailed] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [closeBlocked, setCloseBlocked] = useState(false);
  const [actualColor, setActualColor] = useState("");
  const [shippedSize, setShippedSize] = useState("");
  const [initialDate] = useState(localDay);
  const [date, setDate] = useState(initialDate);
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState("");
  const [independent, setIndependent] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    first.current?.focus();
    const urls = previews.current;
    return () => {
      element?.close();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
      request.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!confirmation) return;
    const element = confirmDialog.current;
    element?.showModal();
    return () => element?.close();
  }, [confirmation]);

  useEffect(() => {
    const source = initialSource.current;
    if (!source.order && !source.product) return;
    const controller = new AbortController();
    const load = async () => {
      setLookupBusy(true);
      try {
        if (source.order) {
          const data = await relation<{ order: { order_number: string }; items: QuickOrderItem[] }>(orderUrl(source.order), controller.signal);
          if (controller.signal.aborted) return;
          const result = { number: data.order.order_number, items: data.items };
          setOrderResult(result);
          const chosen = source.item ? data.items.find((row) => row.id === source.item
            && (!source.product || row.product_code === source.product)) : data.items.length === 1 ? data.items[0] : undefined;
          if (chosen) {
            setOrder(result); setItem(chosen); setProduct(productFromItem(chosen)); setSize(chosen.size || ""); setGarment(initialGarment(chosen.category));
          } else if (source.item) setError("快捷入口对应的订单明细已变化，请重新选择。");
        } else {
          const data = await relation<{ products: QuickProduct[] }>(`products?q=${encodeURIComponent(source.product || "")}`, controller.signal);
          if (controller.signal.aborted) return;
          const chosen = data.products.find((row) => row.product_code === source.product);
          if (!chosen) throw new Error("该商品已无法查询，请重新选择。");
          setProducts(data.products); setProduct(chosen); setGarment(initialGarment(chosen.category));
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "无法读取关联信息。");
      } finally { if (!controller.signal.aborted) setLookupBusy(false); }
    };
    const timer = window.setTimeout(() => void load(), 0);
    request.current = controller;
    return () => { clearTimeout(timer); controller.abort(); };
  }, []);

  const code = product?.product_code;
  const actualSize = size.trim();
  useEffect(() => {
    if (!code || !actualSize) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setCasesPending(true);
      try {
        const query = new URLSearchParams({ productCode: code, actualSize });
        const result = await relation<{ cases: CaseOption[] }>(`fit-cases?${query}`, controller.signal);
        if (!controller.signal.aborted) setCases(result.cases);
      } catch {
        if (!controller.signal.aborted) setCaseLookupFailed(true);
      } finally {
        if (!controller.signal.aborted) setCasesPending(false);
      }
    }, 260);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [code, actualSize]);

  const resetCases = () => { setCaseId(""); setCases([]); setCasesPending(false); setCaseLookupFailed(false); };
  const activeProgress = progress?.id === sessionBatchId ? progress : undefined;
  const failed = activeProgress?.items.filter((job) => job.status === "失败") || [];
  const uploadActive = submitting || Boolean(activeProgress?.active);
  const locked = uploadActive || Boolean(activeProgress);
  const dirty = activeProgress ? failed.length > 0 : hasQuickDraft({
    photoCount: pending.length,
    setupCount: extras.length + extraMeasures.length + Number(reversible) + Number(independent)
      + Number(Boolean(caseId)) + Number(garment !== initialGarment(product?.category)),
    fields: [size === (item?.size || "") ? "" : size || "已清空尺码", actualColor, shippedSize, notes, tags, date === initialDate ? "" : "已改变日期"],
    measurements: Object.values(measures),
  });

  useEffect(() => {
    if (!dirty && !uploadActive) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, uploadActive]);

  function removePhoto(id: string) {
    const url = previews.current.get(id);
    if (url) URL.revokeObjectURL(url);
    previews.current.delete(id);
    setPending((rows) => rows.filter((row) => row.id !== id));
  }

  function selectProduct(p: QuickProduct, selection?: { item: QuickOrderItem; order: OrderDetails }) {
    if (product?.product_code === p.product_code && order?.number === selection?.order.number && item?.id === selection?.item.id) return;
    const apply = () => {
      request.current?.abort();
      setLookupBusy(false);
      for (const url of previews.current.values()) URL.revokeObjectURL(url);
      previews.current.clear();
      setPending([]); setMeasures({}); setExtras([]); setExtraMeasures([]); setReversible(false);
      setActualColor(""); setShippedSize(""); setDate(initialDate); setNotes(""); setTags(""); setIndependent(false);
      setSessionBatchId("");
      resetCases(); setError("");
      setOrder(selection?.order || null); setItem(selection?.item || null);
      setProduct(p); setSize(selection?.item.size || ""); setGarment(initialGarment(p.category));
    };
    if (dirty) {
      setConfirmation({ title: "确定切换关联商品？", message: "切换后将清空本次未保存的资料，原来的照片不会关联到新商品。",
        action: "放弃草稿并切换", accept: apply });
    } else apply();
  }

  const switchMode = (next: typeof mode) => {
    if (mode === next) return;
    request.current?.abort();
    setMode(next); setInput(""); setProducts([]); setOrderResult(null); setError(""); setLookupBusy(false);
  };

  const lookup = async () => {
    if (!input.trim() || locked) return;
    request.current?.abort();
    setError("");
    const controller = new AbortController();
    request.current = controller;
    setLookupBusy(true);
    try {
      if (mode === "order") {
        const data = await relation<{ order: { order_number: string }; items: QuickOrderItem[] }>(orderUrl(input.trim()), controller.signal);
        if (controller.signal.aborted) return;
        const result = { number: data.order.order_number, items: data.items };
        setOrderResult(result);
        if (result.items.length === 1 && !dirty && !product) {
          const choice = result.items[0];
          selectProduct(productFromItem(choice), { order: result, item: choice });
        } else if (!result.items.length) setError("此订单没有商品明细。");
      } else {
        const response = await relation<{ products: QuickProduct[] }>(`products?q=${encodeURIComponent(input.trim())}`, controller.signal);
        if (controller.signal.aborted) return;
        setProducts(response.products);
        if (!response.products.length) setError("没有找到匹配的商品。");
      }
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "查询失败。"); }
    finally { if (!controller.signal.aborted) setLookupBusy(false); }
  };

  const basic = reversible ? [...reversibleRoles, ...(garment === "upper" ? photoRoles.upper.slice(2) : [])] : photoRoles[garment];
  const photoSlots = basic.map((role) => ({ id: role.key, role, description: "" }));
  const measureSlots = [...measureRoles[garment].map((role) => ({ id: role.key, role, description: "" })), ...extraMeasures];
  const slots = [...photoSlots, ...measureSlots, ...extras];
  const slotMap = new Map(slots.map((slot) => [slot.id, slot]));
  const bySlot = quickPhotosBySlot(pending);
  const extrasSet = new Set(extras.map((slot) => slot.id));
  const measuredPhotos = pending.filter((file) => slotMap.get(file.slot)?.role.kind);
  const supplementary = pending.filter((file) => extrasSet.has(file.slot));
  const needsCase = measuredPhotos.length > 0 || measureSlots.some(({ id }) => measures[id]?.value.trim());
  const eligible = cases.filter((c) => (c.order_number || "") === (order?.number || "") && Number(c.order_item_id || 0) === (item?.id || 0));
  const assigned = pending.every((entry) => slotMap.has(entry.slot));
  const hiddenMeasurements = Object.keys(measures).filter((key) => !slotMap.has(key) && measures[key]?.value.trim());
  const canSubmit = !!product && !!pending.length && assigned && (!needsCase || !!actualSize) && !lookupBusy && !locked;
  function close() {
    if (uploadActive || (submitted.current && !activeProgress)) {
      setCloseBlocked(true);
      return;
    }
    if (dirty) setConfirmation({
      title: "确定放弃本次上传？",
      message: "当前还有未保存的照片或实测资料，关闭后将丢失本次未保存的内容。",
      action: "放弃并关闭", accept: onClose,
    });
    else onClose();
  }

  function addFiles(files: File[], slot: string) {
    if (locked || !files.length) return;
    const valid = files.filter((file) => (imageTypes.has(file.type) || (!file.type && /\.(?:jpe?g|png|webp)$/i.test(file.name)))
      && file.size > 0 && file.size <= maxPhotoSize);
    if (files.length !== valid.length) setError("仅接受每张 20MB 以内的 JPG、PNG 或 WebP 照片。");
    else if (valid.length + pending.length > 100) setError("单批最多上传 100 张照片。");
    else setError("");
    const batch = valid.slice(0, Math.max(0, 100 - pending.length)).map((file) => {
      const id = crypto.randomUUID(), preview = URL.createObjectURL(file);
      previews.current.set(id, preview);
      return { id, file, slot, preview };
    });
    setPending((current) => [...current, ...batch].slice(0, 100));
  }

  function reorderPhoto(id: string, slot: string, delta: number) {
    setPending((current) => {
      const group = current.filter((file) => file.slot === slot);
      const index = group.findIndex((file) => file.id === id);
      const other = group[index + delta];
      if (!other) return current;
      const entry = group[index];
      return current.map((file) => file.id === id ? other : file.id === other.id ? entry : file);
    });
  }

  function removeExtra(id: string, kind: "photo" | "measure") {
    (kind === "photo" ? setExtras : setExtraMeasures)((all) => all.filter((slot) => slot.id !== id));
    setPending((all) => all.map((photo) => photo.slot === id ? { ...photo, slot: "" } : photo));
    setMeasures((all) => { const next = { ...all }; delete next[id]; return next; });
  }

  function changeTemplate(next: Garment, bothSides: boolean) {
    const keep = new Set([...(bothSides ? reversibleRoles : photoRoles[next]).map(({ key }) => key),
      ...(bothSides && next === "upper" ? ["inside"] : []), ...measureRoles[next].map(({ key }) => key),
      ...extras.map(({ id }) => id), ...extraMeasures.map(({ id }) => id)]);
    setGarment(next); setReversible(bothSides); setCaseId("");
    setPending((all) => retainPhotoRoles(all, keep));
  }

  async function submit() {
    if (!canSubmit || !product || submitted.current) return;
    submitted.current = true;
    setSubmitting(true); setError(""); setCloseBlocked(false);
    try {
      const measurements = measureSlots.flatMap(({ id, role, description }) => {
        const measure = quickMeasurement(garment, role, measures[id], description);
        return measure ? [measure] : [];
      });
      if (new Set(measurements.map((measure) => measure.key)).size !== measurements.length) throw new Error("同一测量部位只能填写一次。");
      if ([...extras, ...extraMeasures].some(({ id, role, description }) => role.key.startsWith("custom")
        && !description.trim() && (pending.some((file) => file.slot === id) || measures[id]?.value))) {
        throw new Error("请填写有照片或数值的自定义区域名称。");
      }
      const ordered = slots.flatMap(({ id, role, description }) => (bySlot.get(id) || []).map<QuickFile>(
        ({ id: localId, file }) => ({ id: localId, file, role, customNote: description.trim().slice(0, 180) || undefined }),
      ));
      const id = sessionBatchId || crypto.randomUUID();
      setSessionBatchId(id);
      await onSubmit({
        id, product, order: order && item ? { number: order.number, item } : undefined,
        actualSize, garment, files: ordered, measurements, fitCaseId: caseId || undefined,
        confirmMeasurements: measurements.length > 0 && measuredPhotos.every((file) => measures[file.slot]?.value.trim()),
        actualColor: actualColor.trim(), shippedSize: shippedSize.trim(), measuredDate: date, notes, tags, independent,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法开始上传，请重试。");
      submitted.current = false;
    } finally {
      setSubmitting(false);
    }
  }

  function photos() {
    const roles = slots.filter((slot) => !extrasSet.has(slot.id));
    return !!pending.length && <ul className={styles.photos} aria-label="本次照片">
      {pending.map(({ id, file, slot, preview }) => {
        const group = bySlot.get(slot) || [];
        const index = group.findIndex((photo) => photo.id === id);
        const result = activeProgress?.items.find((job) => job.id === id);
        const current = slotMap.get(slot);
        const assign = (target: string) => setPending((all) => all.map((photo) => photo.id === id ? { ...photo, slot: target } : photo));
        return <li key={id} aria-label={file.name} data-photo-id={id}>
          <img src={preview} alt="" loading="lazy" />
          <div className={styles.photoInfo}><strong title={file.name}>{file.name}</strong>
            <span>{current ? (current.description || current.role.zh) : "未归类"}</span>
          </div>
          <div className={styles.roleButtons} aria-label={`${file.name} 照片分类`}>
            {roles.map(({ id, role }) => <button key={id} type="button" aria-pressed={slot === id} onClick={() => assign(id)}>{role.zh}</button>)}
            <button type="button" aria-pressed={extrasSet.has(slot)} onClick={() => {
              if (extrasSet.has(slot)) return;
              const target = extras[0]?.id || crypto.randomUUID();
              if (!extras.length) setExtras([{ id: target, role: detailRoles[0], description: "" }]);
              assign(target);
            }}>补充照片</button>
          </div>
          {extrasSet.has(slot) && extras.length > 1 && <div className={styles.roleButtons} aria-label="补充照片区域">
            {extras.map(({ id, role, description }, index) => <button key={id} type="button" aria-pressed={slot === id}
              onClick={() => assign(id)}>{description || role.zh} {index + 1}</button>)}
          </div>}
          <div className={styles.photoActions}>
            <button type="button" aria-label={`前移 ${file.name}`} disabled={index === 0} onClick={() => reorderPhoto(id, slot, -1)}>↑</button>
            <button type="button" aria-label={`后移 ${file.name}`} disabled={index === group.length - 1} onClick={() => reorderPhoto(id, slot, 1)}>↓</button>
            <button type="button" aria-label={`移除 ${file.name}`} onClick={() => removePhoto(id)}>移除</button>
          </div>
          {result && <small>{result.status} · {result.progress}%{result.error && ` · ${result.error}`}</small>}
        </li>;
      })}
    </ul>;
  }

  function slotCard(id: string, role: PhotoRole, extra?: Extra) {
    const measurement = measures[id] || emptyMeasure;
    const assignedPhotos = bySlot.get(id) || [];
    const slotLabel = extra?.description || role.zh;
    return <div className={styles.slot} key={id}>
      {extra ? <div className={styles.extraHead}>
        <label>{role.kind ? "测量部位" : "照片类型"}<select aria-label={role.kind ? "测量部位" : "照片类型"} value={role.key} onChange={(event) => {
          const list = role.kind ? extraMeasureRoles : detailRoles;
          const next = list.find((option) => option.key === event.target.value);
          if (!next) return;
          (role.kind ? setExtraMeasures : setExtras)((old) => old.map((slot) =>
            slot.id === id ? { ...slot, role: next, description: "" } : slot));
        }}>{(role.kind ? extraMeasureRoles : detailRoles).map((option) => <option key={option.key} value={option.key}>{option.zh}</option>)}</select></label>
        {!role.kind && <div className={styles.photoActions}>
          <button type="button" aria-label="上移补充区域" disabled={extras[0]?.id === id} onClick={() => moveExtra(id, -1)}>↑</button>
          <button type="button" aria-label="下移补充区域" disabled={extras.at(-1)?.id === id} onClick={() => moveExtra(id, 1)}>↓</button>
        </div>}
        <button type="button" onClick={() => removeExtra(id, role.kind ? "measure" : "photo")}>删除区域</button>
      </div> : <h4>{role.zh}</h4>}
      {extra && role.key.startsWith("custom") && <label>{role.kind ? "自定义测量部位" : "自定义中文说明"}
        <input maxLength={role.kind ? 45 : 180} value={extra.description} onChange={(event) => {
          const value = event.target.value;
          (role.kind ? setExtraMeasures : setExtras)((all) => all.map((slot) => slot.id === id ? { ...slot, description: value } : slot));
        }} />
      </label>}
      <FileDrop label={`${slotLabel}照片`} add={(files) => addFiles(files, id)}>
        <small>{assignedPhotos.length} 张已归类</small>
        <ul className={styles.slotPreviews} aria-label={`${slotLabel}已分配照片`} tabIndex={assignedPhotos.length > 3 ? 0 : undefined}>
          {assignedPhotos.map(({ id, file, preview }) => <li key={id} data-photo-id={id}>
            <img src={preview} alt={file.name} title={file.name} loading="lazy" decoding="async" width={58} height={58} />
          </li>)}
          {!assignedPhotos.length && <li className={styles.emptySlot}>暂无照片</li>}
        </ul>
      </FileDrop>
      {role.kind && <div className={styles.measure}>
        <label>{role.zh}数值<input type="number" min="0.01" max="1000" step="any" inputMode="decimal" value={measurement.value}
          onChange={(event) => setMeasures({ ...measures, [id]: { ...measurement, value: event.target.value } })} /></label>
        <label>{role.zh}单位<select value={measurement.unit}
          onChange={(event) => setMeasures({ ...measures, [id]: { ...measurement, unit: event.target.value === "inch" ? "inch" : "cm" } })}>
          <option value="cm">cm</option><option value="inch">inch</option>
        </select></label>
      </div>}
    </div>;
  }

  function moveExtra(id: string, delta: number) {
    setExtras((old) => {
      const index = old.findIndex((slot) => slot.id === id);
      if (!old[index + delta]) return old;
      const next = [...old];
      [next[index], next[index + delta]] = [next[index + delta], next[index]];
      return next;
    });
  }

  return <dialog ref={dialog} className={styles.dialog} aria-labelledby="quick-upload-title"
    onCancel={(event) => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      close();
    }}>
    <header className={styles.header}><h2 id="quick-upload-title">商品素材快速上传</h2>
      <button type="button" aria-label="关闭快速上传" onClick={close}>×</button>
    </header>
    <div className={styles.body} aria-busy={uploadActive}>
      <section className={styles.section}>
        <h3>关联商品</h3>
        <div className={styles.tabs} aria-label="关联方式">
          <button type="button" aria-pressed={mode === "product"} onClick={() => switchMode("product")} disabled={locked}>通过商品链接</button>
          <button type="button" aria-pressed={mode === "order"} onClick={() => switchMode("order")} disabled={locked}>通过订单号</button>
        </div>
        <form className={styles.lookup} onSubmit={(event) => { event.preventDefault(); void lookup(); }}>
          <label>{mode === "order" ? "订单号" : "商品链接、路径、编号或名称"}
            <input ref={first} value={input} maxLength={mode === "order" ? 40 : 500}
              onChange={(event) => { request.current?.abort(); setLookupBusy(false); setInput(event.target.value); }} disabled={locked} />
          </label>
          <button disabled={lookupBusy || locked || !input.trim()} type="submit">{lookupBusy ? "查询中…" : mode === "order" ? "查询订单" : "查询商品"}</button>
        </form>
        {orderResult && <div className={styles.results}>
          <strong>订单 {orderResult.number}</strong>
          {orderResult.items.map((line) => <button className={styles.choice} key={line.id} type="button" disabled={locked}
            aria-pressed={orderResult.number === order?.number && line.id === item?.id}
            onClick={() => selectProduct(productFromItem(line), { order: orderResult, item: line })}>
            <ProductThumbnail url={line.image_url} /><span><strong>{line.current_title || line.title}</strong>
              <small>{line.product_code} · 原订单尺码 {line.size || "未记录"} · 颜色 {line.color || "未记录"} · 数量 {line.quantity}</small>
            </span><span>{orderResult.number === order?.number && line.id === item?.id ? "已选" : "选择"}</span>
          </button>)}
        </div>}
        {mode === "product" && !!products.length && <div className={styles.results}>
          {products.map((match) => <button className={styles.choice} key={match.product_code} type="button"
            disabled={locked} aria-pressed={!order && product?.product_code === match.product_code} onClick={() => {
              selectProduct(match);
            }}>
            <ProductThumbnail url={match.image_url} /><span><strong>{match.title}</strong>
              <small>{match.product_code} · {categoryName(match.category)}{match.subcategory ? ` / ${match.subcategory}` : ""}{match.color ? ` · ${match.color}` : ""}</small>
            </span><span>{!order && product?.product_code === match.product_code ? "已确认" : "确认商品"}</span>
          </button>)}
        </div>}
      </section>

      {product && <fieldset className={styles.configuration} disabled={locked}>
        <section className={styles.section}>
          <h3>已确认商品与拍摄模板</h3>
          <div className={styles.product}><ProductThumbnail url={product.image_url} />
            <div><strong>{product.title}</strong><p>{product.product_code} · {categoryName(product.category)}
              {product.subcategory ? ` / ${product.subcategory}` : ""} · {product.status === "active" ? "在售" : "历史或已下架商品"}
              {product.color ? ` · ${product.color}` : ""}</p>
              {product.slug && <a href={`/product/${encodeURIComponent(product.slug)}`} target="_blank" rel="noreferrer">查看商品</a>}
            </div>
          </div>
          <div className={styles.settings}>
            <label>实际制作尺码<input value={size} maxLength={60} list="quick-common-sizes" placeholder="实测必填，普通实拍可留空"
              onChange={(event) => { setSize(event.target.value); resetCases(); }} /></label>
            <datalist id="quick-common-sizes"><option value="M" /><option value="L" /><option value="XL" /><option value="XXL" /></datalist>
            <label>拍摄模板<select value={garment} onChange={(event) => changeTemplate(event.target.value === "trousers" ? "trousers" : "upper", reversible)}>
              <option value="upper">上衣</option><option value="trousers">裤子</option>
            </select></label>
          </div>
          {item && <p>原订单尺码 <strong>{item.size || "未记录"}</strong>（只读）</p>}
          <label className={styles.check}><input type="checkbox" checked={reversible} onChange={(event) => changeTemplate(garment, event.target.checked)} />双面可穿商品</label>
        </section>

        <section className={styles.section}>
          <h3>基础商品实拍</h3>
          <FileDrop label="批量选取待归类照片" add={(files) => addFiles(files, "")}>
            <p>选取多张，点击照片旁的中文按钮归类。</p>
          </FileDrop>
          {photos()}
          {reversible ? <>
            <h4>A面实拍</h4><div className={styles.grid}>{photoSlots.slice(0, 2).map(({ id, role }) => slotCard(id, role))}</div>
            <h4>B面实拍</h4><div className={styles.grid}>{photoSlots.slice(2, 4).map(({ id, role }) => slotCard(id, role))}</div>
            {photoSlots.slice(4).map(({ id, role }) => slotCard(id, role))}
          </> : <div className={styles.grid}>{photoSlots.map(({ id, role }) => slotCard(id, role))}</div>}
        </section>

        <section className={styles.section}>
          <h3>尺码实测</h3>
          <p>照片和数值可分别填写。平铺宽度记录单面实测，裤长与内侧裤长分别记录。</p>
          <div className={styles.grid}>{measureSlots.map((slot) => slotCard(slot.id, slot.role, extraMeasures.includes(slot) ? slot : undefined))}</div>
          <button type="button" disabled={measureSlots.length >= 30} onClick={() =>
            setExtraMeasures([...extraMeasures, { id: crypto.randomUUID(), role: extraMeasureRoles[0], description: "" }])}>添加补充测量</button>
          {actualSize && (needsCase || eligible.length > 0) && <label>实测案例<select aria-label="实测案例" value={caseId} onChange={(event) => setCaseId(event.target.value)}>
            <option value="">创建新的实测案例</option>{eligible.map((entry) => <option key={entry.id} value={entry.id}>
              追加至 {entry.name} · {entry.measured_at?.slice(0, 10)} · {entry.actual_made_size} · {entry.photo_count} 张照片
            </option>)}
          </select></label>}
          {casesPending && <p role="status">正在查找同尺码案例…</p>}
          {caseLookupFailed && <p>已有案例暂时无法读取。可新建案例，或调整尺码后重新查询。</p>}
          {needsCase && !actualSize && <p>请先填写实际制作尺码。</p>}
          {!!hiddenMeasurements.length && <p role="status">已保留 {hiddenMeasurements.length} 项另一模板的数值。切回原模板可继续编辑。</p>}
        </section>

        <section className={styles.section}>
          <h3>补充照片（可选）</h3>
          <div className={styles.grid}>{extras.map((slot) => slotCard(slot.id, slot.role, slot))}</div>
          <button type="button" disabled={extras.length >= 30} onClick={() =>
            setExtras([...extras, { id: crypto.randomUUID(), role: detailRoles[0], description: "" }])}>添加补充照片区域</button>
        </section>

        <details className={styles.section}>
          <summary>更多设置</summary>
          <div className={styles.settings}>
            <label>实际颜色<input value={actualColor} maxLength={80} onChange={(event) => setActualColor(event.target.value)} /></label>
            <label>实际发货尺码<input value={shippedSize} maxLength={60} onChange={(event) => setShippedSize(event.target.value)} /></label>
            <label>测量日期<input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
            <label>批量标签<input value={tags} onChange={(event) => setTags(event.target.value)} /></label>
            <label>内部备注<textarea rows={2} maxLength={1800} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
            <label className={styles.check}><input type="checkbox" checked={independent} onChange={(event) => setIndependent(event.target.checked)} />重复照片另存一份</label>
          </div>
        </details>
      </fieldset>}
    </div>
    <footer className={styles.footer}>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {closeBlocked && uploadActive && <p role="status" className={styles.error}>照片正在上传，请等待当前上传任务完成。</p>}
      {product ? <div aria-label="上传汇总"><strong>{product.title}</strong>
        <span>实际尺码 {actualSize || "未填写"} · {order ? `订单 ${order.number} · ` : ""}
          实拍 {pending.filter((file) => slotMap.has(file.slot)).length - measuredPhotos.length - supplementary.length} · 实测照片 {measuredPhotos.length} · 补充照片 {supplementary.length} · 私有</span>
        {needsCase && <span>{caseId ? `追加至 ${eligible.find((entry) => entry.id === caseId)?.name || "已选案例"}` : "新建实测案例"}{!measureSlots.some(({ id }) => measures[id]?.value) ? " · 待补充测量数据" : ""}</span>}
        {!assigned && <span>请分配所有待上传照片的位置。</span>}
      </div> : <div>先确认要关联的商品。</div>}
      {activeProgress ? <div aria-label="快速上传进度" className={styles.progress}>
        <strong role="status">已保存 {activeProgress.items.filter((job) => job.status === "已完成").length} 张 · 跳过重复 {activeProgress.items.filter((job) => job.status === "重复文件").length} 张 · 失败 {failed.length} 张</strong>
        {failed.map((job) => <button key={job.id} type="button" disabled={uploadActive} onClick={() => onRetry(job.id)}>
          重试 {pending.find((photo) => photo.id === job.id)?.file.name || "照片"}
        </button>)}
        {uploadActive ? <span>正在上传，请等待。</span> : !failed.length && <div className={styles.resultActions}>
          {activeProgress.canViewPhotos && <button type="button" onClick={() => onView("photos")}>查看商品实拍</button>}
          {activeProgress.canViewFit && <button type="button" onClick={() => onView("fit")}>查看尺码实测案例</button>}
          {order && <button type="button" onClick={() => onNext(order.number)}>继续上传同一订单</button>}
          <button type="button" onClick={() => onNext()}>继续上传下一件商品</button>
          <button type="button" className={styles.primary} onClick={close}>结束本次上传</button>
        </div>}
      </div> : <button className={styles.primary} type="button" disabled={!canSubmit || (needsCase && casesPending)}
        onClick={() => void submit()}>{submitting ? "正在准备上传…" : `确认并上传${pending.length ? ` ${pending.length} 张照片` : ""}`}</button>}
    </footer>
    {confirmation && <dialog ref={confirmDialog} className={styles.confirmation} aria-labelledby="quick-confirm-title"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        setConfirmation(null);
      }}>
      <h3 id="quick-confirm-title">{confirmation.title}</h3>
      <p>{confirmation.message}</p>
      <div className={styles.resultActions}>
        <button type="button" autoFocus onClick={() => setConfirmation(null)}>继续编辑</button>
        <button type="button" onClick={() => { confirmation.accept(); setConfirmation(null); }}>{confirmation.action}</button>
      </div>
    </dialog>}
  </dialog>;
}
