"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { initialGarment, measureRoles, photoRoles, extraMeasureRoles, namingForQuickPhoto, type PhotoRole, type QuickProduct } from "@/lib/mediaQuickUpload";
import { mediaCaseCategories, privateMedia, relationsApi, uploadMedia, writeMedia, type BatchItem, type UploadDraft } from "@/lib/mediaV3Upload";
import { createOrderedExecutor, mediaQueueConfig, runPool, summarizeProgress } from "@/lib/mediaUploadQueue";
import { MediaV3Modal } from "./MediaV3Modal";
import styles from "./MediaV3.module.css";

export type CaseSummary = {
  id: string; product_code: string; product_title_snapshot: string; order_number: string;
  order_item_id: number | null; actual_made_size: string; category: string | null; media_edit_token?: string; cover_id?: string | null;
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
const photos = photoRoles.upper.map((role) => ({ ...role, zh: role.key === "back" ? "背面" : role.key === "inside" ? "内部" : role.zh }));
const supplemental: PhotoRole = { key: "supplemental", zh: "补充照片", en: "Additional View" };
const legacyLabels: Record<string,string> = { "背面":"back", "内部":"inside", "反面":"back", "内里":"inside" };

export function FileControl({ label, multiple, video, onFiles, children }: {
  label: string; multiple?: boolean; video?: boolean; onFiles: (files: File[]) => void; children?: ReactNode;
}) {
  return <label className={styles.drop} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
    event.preventDefault(); event.stopPropagation();
    if (!event.currentTarget.closest("fieldset:disabled")) onFiles(Array.from(event.dataTransfer.files));
  }}>
    <input className={styles.file} type="file" aria-label={label} multiple={multiple}
      accept={video ? "image/jpeg,image/png,image/webp,video/mp4" : "image/jpeg,image/png,image/webp"}
      onChange={(event) => { onFiles(Array.from(event.target.files || [])); event.target.value = ""; }} />
    {children || label}
  </label>;
}

function LocalPhoto({ file, label }: { file:File; label:string }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const element = image.current;
    const preview = URL.createObjectURL(file);
    if (element) element.src = preview;
    return () => {
      element?.removeAttribute("src");
      URL.revokeObjectURL(preview);
    };
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={image} alt={label} />;
}

function newPhoto(file: File): Photo {
  return { draft: { file, requestId: crypto.randomUUID() }, name: file.name };
}

function photoDrafts(detail: CaseDetail | undefined, roles: PhotoRole[]) {
  const slots: Record<string, Photo> = {};
  const extras: ExtraPhoto[] = [];
  for (const asset of detail?.assets || []) {
    const tags = (asset.tags || "").split("|");
    const matching = roles.find((role) => tags.includes(role.zh) || tags.some((tag) => legacyLabels[tag] === role.key));
    const slot = asset.slot || matching?.key;
    const photo = { id: asset.id, name: asset.display_name, savedSlot: asset.slot || (asset.visibility === "public" ? "" : undefined) };
    if (slot && roles.some((role) => role.key === slot) && !slots[slot]) slots[slot] = photo;
    else extras.push({ ...photo, key: asset.id, role: asset.category_id === "cat-sizing"
      ? { ...supplemental, key: "supplemental-measurement", kind: "other" } : supplemental });
  }
  return { slots, extras };
}

function PhotoBox({ photo, label, replace, remove }: {
  photo?: Photo; label: string; replace?: (file: File) => void; remove: () => void;
}) {
  const accept = (files: File[]) => { if (files[0]) replace?.(files[0]); };
  const image = photo?.draft ? <LocalPhoto file={photo.draft.file} label={label} /> : photo?.id ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={privateMedia(photo.id, "preview")} alt={label} />
  ) : null;
  return <div className={styles.photoBox} onDragOver={replace ? (event) => event.preventDefault() : undefined}
    onDrop={photo && replace ? (event) => {
      event.preventDefault();
      if (!event.currentTarget.closest("fieldset:disabled")) accept(Array.from(event.dataTransfer.files));
    } : undefined}>
    {!photo ? <FileControl label={`选择${label}照片`} onFiles={accept}><b aria-hidden="true">＋</b><span>上传照片</span></FileControl> : <>
      {photo.id && !photo.draft ? <a className={styles.photoLink} href={privateMedia(photo.id, "preview")}
        target="_blank" rel="noreferrer" aria-label={`预览${label}`}>{image}</a> : image}
      <div className={styles.photoActions}>
        {replace && <FileControl label={`替换${label}照片`} onFiles={accept}>
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5m-4 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5" /></svg>
        </FileControl>}
        <button type="button" aria-label={`移除${label}照片`} title="移除关联" onClick={remove}>×</button>
      </div>
    </>}
  </div>;
}

export function MediaV3CaseEditor({ source, detail, onSaved, onClose, onArchive, onNew, onExisting }: {
  source: CaseSource; detail?: CaseDetail; onSaved: (item: CaseSummary, categories: string[]) => void;
  onClose: () => void; onArchive: () => void; onNew?: () => void;
  onExisting?: { item: CaseSummary; open: () => void };
}) {
  const garment = initialGarment(source.product.category);
  const measures = garment === "trousers" ? [...measureRoles.trousers, extraMeasureRoles.find((r) => r.key === "hem-width")!] : measureRoles.upper;
  const roleKey = (role: PhotoRole) => `${garment}:${role.key}`;
  const [baseline, setBaseline] = useState(() => detail?.measurements || []);
  const [values, setValues] = useState<Record<string,string>>(() => Object.fromEntries(
    (detail?.measurements || []).map((row) => [row.measurement_key, row.value_cm == null ? "" : String(Number(row.value_cm.toFixed(6)))])
  ));
  const [extraValues, setExtraValues] = useState<{ key: string; label: string; kind: string }[]>([]);
  const [pictures, setPictures] = useState(() => photoDrafts(detail, [...photos, ...measures]));
  const [size, setSize] = useState(detail?.case.actual_made_size || source.order?.size || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [success, setSuccess] = useState("");
  const [archiving, setArchiving] = useState(false);
  const [canArchive, setCanArchive] = useState(Boolean(detail));
  const draftSignature = () => JSON.stringify({ size, values, extraValues, pictures });
  const [savedDraft, setSavedDraft] = useState(draftSignature);
  const dirty = draftSignature() !== savedDraft;
  const caseId = useRef(detail?.case.id || crypto.randomUUID());
  const revision = useRef(detail?.case.media_edit_token || "");
  const operation = useRef<{ signature: string; id: string } | null>(null);
  const created = useRef(Boolean(detail));
  const running = useRef(false);

  function slotInput(role: PhotoRole) {
    const selected = pictures.slots[role.key];
    return <div key={role.key} className={styles.slot}>
      <strong>{role.zh}</strong>
      <PhotoBox photo={selected} label={role.zh} replace={(file) => setPictures((current) => ({
        ...current, slots: { ...current.slots, [role.key]: newPhoto(file) },
      }))} remove={() => setPictures((current) => {
        const slots = { ...current.slots };
        delete slots[role.key];
        return { ...current, slots };
      })} />
      {role.kind && <label className={styles.cm}>
        <input inputMode="decimal" aria-label={role.zh + " cm"} placeholder="数值"
          value={values[roleKey(role)] || ""} onChange={(event) => setValues({ ...values, [roleKey(role)]: event.target.value })} /> cm
      </label>}
      {role.kind && baseline.find((row) => row.measurement_key === roleKey(role))?.source_unit === "inch" && <small>原值为英寸</small>}
    </div>;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (running.current) return;
    setError(""); setSuccess("");
    const definitions = [...measures.map((role) => ({ key: roleKey(role), label: role.en, kind: role.kind! })),
      ...baseline.filter((row) => !measures.some((role) => roleKey(role) === row.measurement_key))
        .map((row) => ({ key:row.measurement_key,label:row.measurement_label,kind:row.measurement_kind })),
      ...extraValues.filter((row) => !baseline.some((m) => m.measurement_key === row.key))];
    const changes: { key:string; label:string; kind:string; value:number; unit:"cm" }[] = [];
    const removed: string[] = [];
    for (const field of definitions) {
      const prev = baseline.find((row) => row.measurement_key === field.key);
      const input = (values[field.key] || "").trim();
      if (!input) { if (prev?.value_cm != null) removed.push(field.key); continue; }
      const value = Number(input);
      if (!/^\d+(?:\.\d+)?$/.test(input) || value < 0.01 || value > 1000 || !field.label.trim()) {
        setError(`${field.label || "补充测量"}请输入 0.01–1000 的厘米数值和有效名称。`); return;
      }
      if (prev?.value_cm != null && Number(prev.value_cm.toFixed(6)) === value) continue;
      changes.push({ ...field, label:prev?.measurement_label || field.label, kind:prev?.measurement_kind || field.kind, value, unit:"cm" });
    }
    if (!size.trim()) { setError("请填写实际尺码。"); return; }
    const entries = [...photos, ...measures].flatMap((role) => pictures.slots[role.key] ? [{ role, photo:pictures.slots[role.key] }] : []);
    entries.push(...pictures.extras.map((photo) => ({ role:photo.role, photo })));
    if (!created.current && !entries.length && !changes.length) { setError("请至少添加一张照片或一个实测数值。"); return; }
    if (entries.length > 60) { setError("单个案例最多保存 60 张照片。"); return; }
    if (detail?.assets.some((asset) => asset.visibility === "public" &&
      (size.trim() !== detail.case.actual_made_size || !entries.some(({ photo }) => photo.id === asset.id)))) {
      setError("修改实际尺码、移除或替换公开照片前，请先核对并撤销相关素材的公开状态。"); return;
    }
    running.current = true; setBusy(true);
    try {
      if (!created.current) {
        await writeMedia(`${relationsApi}/fit-cases`, "POST", {
          requestId:caseId.current, productCode:source.product.product_code,
          orderNumber:source.order?.number || "", orderItemId:source.order?.id,
          actualMadeSize:size.trim(),
        });
        created.current = true;
      }
      const draftEntries = entries.filter(({ photo }) => Boolean(photo.draft));
      if (draftEntries.length) {
        const items: BatchItem[] = draftEntries.map(({ photo }) => photo.draft?.complete
          ? { status: "done", percent: 100 }
          : { status: "waiting", percent: photo.draft?.originalDone ? 75 : 0 });
        const report = () => {
          const summary = summarizeProgress(items);
          setProgress(`上传图片：共 ${summary.total} · 已完成 ${summary.finished} · 处理中 ${summary.running} · 等待 ${summary.waiting} · 失败 ${summary.failed} · ${summary.percent}%`);
        };
        const orderedByCategory = new Map<string, { next: number; run: ReturnType<typeof createOrderedExecutor> }>();
        const categoryPosition = draftEntries.map(({ role }) => {
          const category = role.kind ? "cat-sizing" : "cat-product";
          let group = orderedByCategory.get(category);
          if (!group) {
            group = { next: 0, run: createOrderedExecutor() };
            orderedByCategory.set(category, group);
          }
          const position = group.next;
          group.next += 1;
          return { category, position, run: group.run };
        });
        report();
        await runPool(draftEntries, async ({ role, photo }, index) => {
          const draft = photo.draft!;
          const { category, position, run } = categoryPosition[index];
          const noop = () => run(position, async () => undefined);
          if (draft.complete && photo.id) { await noop(); return; }
          if (draft.originalDone) void noop();
          try {
            photo.id = await uploadMedia(draft, caseId.current, category, {
              precise: Boolean(role.kind),
              displayName: namingForQuickPhoto(source.product.title, size, role, undefined, source.order?.number).base,
              ordered: (task) => run(position, task),
              onStage: (stage) => { items[index] = { ...items[index], status: stage }; report(); },
              onProgress: (percent) => { items[index] = { ...items[index], percent }; report(); },
            });
            items[index] = { status: "done", percent: 100 };
            report();
          } catch (cause) {
            items[index] = { ...items[index], status: "failed", error: cause instanceof Error ? cause.message : "上传失败" };
            report();
            throw cause;
          } finally {
            await noop();
          }
        }, mediaQueueConfig.fileConcurrency);
        const failed = items.filter((item) => item.status === "failed");
        if (failed.length) {
          throw new Error(`${failed.length} 张照片上传失败（${failed[0].error || "请重试"}）；已完成照片已保留，再次点击保存即可续传。`);
        }
      }
      const linked = [];
      for (const [index, { role, photo }] of entries.entries()) {
        if (photo.draft && photo.id && !photo.applied) {
          setProgress(`关联业务关系 ${index + 1}/${entries.length}…`);
          await writeMedia(`${relationsApi}/assets/${photo.id}/apply`, "POST", {
            mode:"append", products:[{productCode:source.product.product_code}],
            orders: source.order ? [{orderNumber:source.order.number, orderItemId:source.order.id,
              productCode:source.product.product_code, actualMadeSize:size.trim()}] : [],
          });
          photo.applied = true;
        }
        if (photo.id) linked.push({ id:photo.id, slot:photo.savedSlot ?? role.key });
      }
      setProgress("保存案例…");
      const payload = { revision:revision.current, actualMadeSize:size.trim(), photos:linked,
        measurements:changes, removeMeasurements:removed };
      const signature = JSON.stringify(payload);
      if (operation.current?.signature !== signature) operation.current = { signature, id:crypto.randomUUID() };
      const result = await writeMedia<{ revision:string }>(`${relationsApi}/fit-cases-v3/${caseId.current}`,"PATCH",
        { ...payload, operationId:operation.current.id });
      revision.current = result.revision;
      const nextBaseline = [...baseline.filter((m) => !removed.includes(m.measurement_key)
        && !changes.some((change) => change.key === m.measurement_key)),
        ...changes.map((change) => ({ measurement_key:change.key,measurement_label:change.label,
          measurement_kind:change.kind, value_cm:change.value, source_unit:"cm" }))];
      setBaseline(nextBaseline);
      const nextPictures = {
        slots:Object.fromEntries(Object.entries(pictures.slots).map(([key,photo]) => [key,{ id:photo.id,name:photo.name,savedSlot:photo.savedSlot }])),
        extras:pictures.extras.map(({ draft, ...photo }) => { void draft; return photo; }),
      };
      setPictures(nextPictures);
      setSavedDraft(JSON.stringify({ size, values, extraValues, pictures:nextPictures }));
      setCanArchive(true);
      setSuccess("已保存，可继续填写实测数值。");
      onSaved({
        id:caseId.current, product_code:source.product.product_code, product_title_snapshot:source.product.title,
        category:source.product.category, order_number:source.order?.number || "", order_item_id:source.order?.id ?? null,
        actual_made_size:size.trim(), cover_id:entries.find(({role}) => !role.kind)?.photo.id,
        updated_at:new Date().toISOString(), measured_at:detail?.case.measured_at,
        has_measurements:Number(nextBaseline.some((row) => row.value_cm != null)),
      }, [...entries.map(({role}) => role.kind ? "cat-sizing" : "cat-product"), ...(nextBaseline.length ? ["cat-sizing"] : [])]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败，请重试。");
    } finally {
      running.current=false; setBusy(false); setProgress("");
    }
  }

  const extraFields = [...baseline.filter((row) => !measures.some((role) => roleKey(role) === row.measurement_key))
    .map((row) => ({ key:row.measurement_key,label:row.measurement_label })), ...extraValues.filter((row) =>
      !baseline.some((m) => m.measurement_key === row.key))];
  async function archive() {
    running.current=true; setBusy(true); setError("");
    try {
      await writeMedia(`${relationsApi}/fit-cases-v3/${caseId.current}`,"PATCH",
        { archive:true,revision:revision.current,operationId:crypto.randomUUID() });
      onArchive();
    } catch (cause) { setError(cause instanceof Error?cause.message:"归档失败。"); }
    finally { running.current=false; setBusy(false); setArchiving(false); }
  }
  return <MediaV3Modal title="商品素材" wide busy={busy} dirty={dirty} onClose={onClose} onSubmit={archiving ? undefined : save} actions={<>
    {archiving ? <button type="button" disabled={busy} className={styles.primary} onClick={() => void archive()}>确认归档</button> :
      <button className={styles.primary} disabled={busy} type="submit">保存</button>}
  </>}>
    <div className={styles.recordHeading}>
      <div><strong>{source.product.title}</strong><small>{source.product.product_code}{source.order &&
        ` · ${source.order.number} · 订单尺码 ${source.order.size || "—"}`}</small></div>
      {onNew && <button type="button" disabled={busy || dirty || archiving} onClick={onNew}>新建案例</button>}
      {onExisting && !canArchive && <button type="button" disabled={busy || dirty} onClick={onExisting.open}>
        编辑已有记录 · {onExisting.item.actual_made_size || "未填尺码"} · {onExisting.item.order_number || "无订单"}
      </button>}
    </div>
    <fieldset disabled={busy}>
      <label className={styles.size}>实际尺码 <input aria-label="实际尺码" value={size} maxLength={60} onChange={(event) => setSize(event.target.value)} /></label>
      <div><h3>{mediaCaseCategories[0].label}</h3><div className={styles.slots}>{photos.map(slotInput)}</div></div>
      <div><h3>{mediaCaseCategories[1].label}</h3><div className={styles.slots}>{measures.map(slotInput)}</div></div>
      <details>
        <summary>补充照片与测量{pictures.extras.length ? `（${pictures.extras.length} 张）` : ""}</summary>
        <div className={styles.grid}>{pictures.extras.map((photo) => <div className={styles.tile} key={photo.key}>
          <PhotoBox photo={photo} label={photo.name} remove={() => setPictures({ ...pictures,extras:pictures.extras.filter((item) => item.key !== photo.key) })} />
          <small>{photo.name}</small>
        </div>)}</div>
        <FileControl label="添加补充照片" multiple onFiles={(files) => setPictures((current) => ({
          ...current, extras:[...current.extras,...files.map((file) => ({ ...newPhoto(file),key:crypto.randomUUID(),role:supplemental }))],
        }))} />
        {extraFields.map((row) => <label className={styles.row} key={row.key}>{baseline.some((m) => m.measurement_key === row.key) ? row.label :
          <input aria-label="补充测量名称" placeholder="测量名称" value={row.label} maxLength={80} onChange={(event) =>
            setExtraValues(extraValues.map((item) => item.key === row.key ? { ...item,label:event.target.value } : item))} />}
          <span className={styles.cm}><input aria-label={row.label + " cm"} inputMode="decimal" value={values[row.key] || ""}
            onChange={(event) => setValues({ ...values,[row.key]:event.target.value })} /> cm</span></label>)}
        <button type="button" onClick={() => setExtraValues([...extraValues,{ key:`extra:${crypto.randomUUID()}`,label:"",kind:"other" }])}>添加补充测量</button>
      </details>
    </fieldset>
    {(error || success || progress) && <p role={error?"alert":"status"} className={error?styles.error:undefined}>{error || progress || success}</p>}
    {canArchive && <details className={styles.manage}>
      <summary>案例管理</summary><div className={styles.archive}>
        {archiving ? <><p>归档此案例？原照片和其他引用会保留。</p>
          <button type="button" disabled={busy} onClick={() => setArchiving(false)}>不归档</button></> :
          <button type="button" disabled={busy || dirty} onClick={() => setArchiving(true)}>归档案例</button>}
      </div>
    </details>}
  </MediaV3Modal>;
}
