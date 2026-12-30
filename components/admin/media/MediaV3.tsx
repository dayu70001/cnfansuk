"use client";

import dynamic from "next/dynamic";
import { memo, useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { QuickOrderItem, QuickProduct } from "@/lib/mediaQuickUpload";
import { mediaApi, mediaCategories, mediaManagementCategories, privateMedia, relationsApi, requestMedia, uploadBatch, uploadMedia, writeMedia, type BatchItem, type MediaCategory, type UploadDraft } from "@/lib/mediaV3Upload";
import { summarizeProgress } from "@/lib/mediaUploadQueue";
import type { CaseDetail, CaseSource, CaseSummary } from "./MediaV3CaseEditor";
import { MediaV3Modal } from "./MediaV3Modal";
import type { QuickSource } from "./QuickProductUpload";
import styles from "./MediaV3.module.css";

const MediaV3CaseEditor = dynamic(
  () => import("./MediaV3CaseEditor").then((mod) => mod.MediaV3CaseEditor),
  { ssr: false },
);
const FileControl = dynamic(
  () => import("./MediaV3CaseEditor").then((mod) => mod.FileControl),
  { ssr: false },
);

const PAGE_SIZE = 24;
type Asset = { id:string; display_name:string; media_type:"image"|"video"; category_id:string | null;
  visibility:string; public_url:string | null; thumbnail_url:string | null; created_at:string };
type DialogState = { kind:"choose"; source:CaseSource; cases:CaseSummary[]; more:boolean }
  | { kind:"case"; source:CaseSource; detail?:CaseDetail; existing?:CaseSummary; newSource?:CaseSource }
  | { kind:"upload"; category:MediaCategory }
  | { kind:"asset"; asset:Asset; edit:boolean }
  | { kind:"recycle"; asset:Asset }
  | { kind:"loading" };
type Folder = { product_code: string; title: string };
const unfiledFolder: Folder = { product_code:"", title:"未关联商品的素材" };

function message(error: unknown) { return error instanceof Error ? error.message : "请求失败，请重试。"; }
function isOrderNumber(value: string) { return /^CNF-\d{6}-\d+$/i.test(value); }
function caseSource(item: CaseSummary, detail: CaseDetail): CaseSource {
  return { product:{ product_code:item.product_code,title:item.product_title_snapshot,category:detail.case.category,
    subcategory:detail.case.subcategory ?? item.subcategory ?? null,slug:"",status:"",image_url:null }, order:item.order_number && item.order_item_id ?
      { number:item.order_number,id:item.order_item_id,size:detail.case.order_size_snapshot } : undefined };
}

function caseDate(item: CaseSummary) { return (item.measured_at || item.updated_at || "").slice(0, 16).replace("T", " "); }

function FolderCard({ title, code, open }: { title:string; code?:string; open:()=>void }) {
  return <button type="button" className={styles.folder} onClick={open}>
    <svg aria-hidden="true" viewBox="0 0 48 40" width="48" height="40" fill="none">
      <path d="M3 11V8a3 3 0 0 1 3-3h13l5 5h18a3 3 0 0 1 3 3v20a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3Z" fill="var(--oat-deep)" stroke="currentColor" strokeWidth="1.5" />
      <path d="M3 16h42" stroke="currentColor" strokeWidth="1.5" />
    </svg>
    <strong>{title}</strong>{code && <small>{code}</small>}
  </button>;
}

function Thumb({ asset }: { asset: Asset }) {
  if (asset.media_type !== "image") return <div className={styles.empty}>MP4 视频</div>;
  const src = asset.thumbnail_url || privateMedia(asset.id,"thumbnail");
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={asset.display_name} loading="lazy" decoding="async" />;
}

const SimpleUploadRow = memo(function SimpleUploadRow({
  draft, item, busy, onRetry, onRemove,
}: {
  draft: UploadDraft; item?: BatchItem; busy: boolean; onRetry: () => void; onRemove: () => void;
}) {
  const label = item
    ? { waiting: "等待中", original: "原图上传中", preview: "生成预览中", done: "已完成", failed: `失败：${item.error || ""}` }[item.status]
    : "";
  return <div className={styles.row}>
    <span>{draft.file.name}</span>
    {item && <small>{label}</small>}
    <div className={styles.actions}>
      {item?.status === "failed" && <button type="button" disabled={busy} onClick={onRetry}>重试</button>}
      <button type="button" disabled={busy && item && (item.status === "original" || item.status === "preview")} onClick={onRemove}>移除</button>
    </div>
  </div>;
});

function SimpleUpload({ category, onDone, close }: { category:MediaCategory; onDone:()=>void; close:()=>void }) {
  const [files,setFiles] = useState<UploadDraft[]>([]);
  const [busy,setBusy] = useState(false);
  const [items,setItems] = useState<BatchItem[]>([]);
  const [error,setError] = useState("");
  const batch = useRef(crypto.randomUUID());
  const running = useRef(false);
  const updateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingItems = useRef<BatchItem[] | null>(null);

  const flushItems = useCallback(() => {
    if (updateTimer.current) { clearTimeout(updateTimer.current); updateTimer.current = null; }
    if (pendingItems.current) { setItems(pendingItems.current); pendingItems.current = null; }
  }, []);
  const scheduleItems = useCallback((next: BatchItem[]) => {
    pendingItems.current = next;
    const settled = next.every((item) => item.status === "done" || item.status === "failed");
    if (settled) { flushItems(); return; }
    if (!updateTimer.current) updateTimer.current = setTimeout(flushItems, 50);
  }, [flushItems]);
  useEffect(() => () => { if (updateTimer.current) clearTimeout(updateTimer.current); }, []);

  const progress = summarizeProgress(items);
  async function save(event:FormEvent) {
    event.preventDefault();
    if (running.current || !files.length) return;
    running.current=true; setBusy(true); setError("");
    try {
      const result = await uploadBatch(files,batch.current,category.id,{
        precise:(draft) => ["cat-review","cat-packing"].includes(category.id) || draft.file.type === "image/png",
        onUpdate:scheduleItems,
      });
      flushItems();
      const failed = result.filter((item) => item.status === "failed").length;
      if (failed) setError(`${failed} 个文件上传失败，可单独点击“重试”或“重试失败项”；已完成的文件不会重复上传。`);
      else onDone();
    } catch (cause) { setError(message(cause)); }
    finally { flushItems(); running.current=false;setBusy(false); }
  }
  async function retryOne(index: number) {
    const draft = files[index];
    if (!draft || running.current) return;
    running.current = true; setBusy(true); setError("");
    setItems((current) => current.map((it, idx) => idx === index ? { status: "original", percent: draft.originalDone ? 75 : 0 } : it));
    try {
      await uploadMedia(draft, batch.current, category.id, {
        precise: ["cat-review", "cat-packing"].includes(category.id) || draft.file.type === "image/png",
        onStage: (stage) => setItems((current) => current.map((it, idx) => idx === index ? { ...it, status: stage } : it)),
        onProgress: (percent) => setItems((current) => current.map((it, idx) => idx === index ? { ...it, percent } : it)),
      });
      setItems((current) => current.map((it, idx) => idx === index ? { status: "done", percent: 100 } : it));
    } catch (cause) {
      const err = message(cause);
      setItems((current) => current.map((it, idx) => idx === index ? { ...it, status: "failed", error: err } : it));
      setError(`${draft.file.name} 重试失败：${err}`);
    } finally {
      running.current = false; setBusy(false);
    }
  }
  return <MediaV3Modal title={`${category.label} · 上传`} busy={busy} dirty={files.length > 0} onClose={close} onSubmit={save}
    actions={<button type="submit" className={styles.primary} disabled={busy || !files.length}>{progress.failed ? "重试失败项" : "保存"}</button>}>
    <fieldset>
    <FileControl label="选择或拖入图片、视频" video multiple onFiles={(added) => setFiles((current) => [
      ...current, ...added.map((file) => ({ file,requestId:crypto.randomUUID() })),
    ])}/>
    {items.length > 0 && <p role="status">共 {progress.total} · 已完成 {progress.finished} · 处理中 {progress.running}（原图 {progress.original} / 预览 {progress.preview}） · 等待中 {progress.waiting} · 失败 {progress.failed} · {progress.percent}%</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {files.map((draft,i) => <SimpleUploadRow
      key={draft.requestId}
      draft={draft}
      item={items[i]}
      busy={busy}
      onRetry={() => void retryOne(i)}
      onRemove={() => {
        setFiles((current) => current.filter((item) => item !== draft));
        setItems((current) => current.filter((_, idx) => idx !== i));
      }}
    />)}
  </fieldset>
  </MediaV3Modal>;
}

function AssetEditor({ asset, edit, close, saved }: { asset:Asset; edit:boolean; close:()=>void; saved:()=>void }) {
  const [original,setOriginal] = useState(false);
  const [name,setName] = useState(asset.display_name);
  const [category,setCategory] = useState(asset.category_id || "cat-other");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [loadVideo,setLoadVideo] = useState(false);
  async function save(event:FormEvent) {
    event.preventDefault();setBusy(true);setError("");
    try {
      await writeMedia(`${mediaApi}/assets/${asset.id}`,"PATCH",{displayName:name,categoryId:category,flatEdit:true});
      saved();
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); }
  }
  return <MediaV3Modal title={asset.display_name} wide busy={busy} cancelLabel={edit?"取消":"返回"} onClose={close}
    dirty={edit && (name !== asset.display_name || category !== (asset.category_id || "cat-other"))} onSubmit={edit ? save : undefined}
    actions={edit && <button type="submit" className={styles.primary} disabled={busy}>保存</button>}>
    {asset.media_type === "image" ?
      // eslint-disable-next-line @next/next/no-img-element
      <img className={styles.large} src={original ? privateMedia(asset.id,"original") : asset.public_url || privateMedia(asset.id,"preview")} alt={asset.display_name} />
      : loadVideo ? <video className={styles.large} controls preload="metadata" src={asset.public_url || privateMedia(asset.id,"original")} />
      : <button type="button" onClick={() => setLoadVideo(true)}>加载视频</button>}
    {asset.media_type === "image" && !original && <button type="button" onClick={() => setOriginal(true)}>查看原图</button>}
    {edit && <><label>名称 <input value={name} aria-label="名称" required maxLength={150} onChange={(event) => setName(event.target.value)} /></label>
      <label>分类 <select value={category} onChange={(event) => setCategory(event.target.value)}>
        {!mediaManagementCategories.some((item) => item.id === category) && <option value={category}>原有分类</option>}
        {mediaManagementCategories.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label></>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </MediaV3Modal>;
}

export function MediaV3({ initialQuickSource }: { initialQuickSource?: QuickSource }) {
  const [lookup,setLookup] = useState(initialQuickSource?.order || initialQuickSource?.product || "");
  const [lookupResult,setLookupResult] = useState<CaseSource[]>([]);
  const [lookupBusy,setLookupBusy] = useState(false);
  const [category,setCategory] = useState<MediaCategory | null>(null);
  const [folder,setFolder] = useState<Folder | null>(null);
  const [folders,setFolders] = useState<Folder[]>([]);
  const [archived,setArchived] = useState(false);
  const [query,setQuery] = useState("");
  const [page,setPage] = useState(0);
  const [cases,setCases] = useState<CaseSummary[]>([]);
  const [assets,setAssets] = useState<Asset[]>([]);
  const [more,setMore] = useState(false);
  const [pending,setPending] = useState(false);
  const [notice,setNotice] = useState("");
  const [error,setError] = useState("");
  const [listError,setListError] = useState("");
  const [dialog,setDialog] = useState<DialogState | null>(null);
  const [deleteBusy,setDeleteBusy] = useState(false);
  const [deleteError,setDeleteError] = useState("");
  const [selected,setSelected] = useState<string[]>([]);
  const [reload,setReload] = useState(0);
  const lookupRequest = useRef<AbortController | null>(null);
  const editRequest = useRef<AbortController | null>(null);
  const initial = useRef(initialQuickSource);
  const loadVersion = useRef(0);
  const root = !category && !archived;
  const folderIndex = Boolean(category?.cases && !folder);

  useEffect(() => {
    if (root) return;
    const controller = new AbortController();
    const generation = ++loadVersion.current;
    const timer = setTimeout(async () => {
      setPending(true);setListError("");
      try {
        const params = new URLSearchParams({ q:query,offset:String(page*PAGE_SIZE),limit:String(PAGE_SIZE),flat:"1" });
        if (category) params.set("categoryId",category.id);
        if (archived) {
          params.set("archived","1");
          const data = await requestMedia<{cases:CaseSummary[];more:boolean}>(`${relationsApi}/fit-cases-v3?${params}`,{signal:controller.signal});
          if (generation !== loadVersion.current) return;
          setCases(data.cases);setAssets([]);setMore(data.more);
        } else if (category?.cases && !folder) {
          params.set("view","folders");
          const data = await requestMedia<{folders:Folder[];more:boolean;unfiled:boolean}>(`${relationsApi}/fit-cases-v3?${params}`,{signal:controller.signal});
          if (generation !== loadVersion.current) return;
          setFolders(data.unfiled ? [...data.folders,unfiledFolder] : data.folders);setMore(data.more);
        } else if (category?.cases && folder) {
          const perType = PAGE_SIZE / 2;
          params.set("limit", String(perType));params.set("offset", String(page * perType));
          if (folder.product_code) params.set("productCode",folder.product_code);
          const assetParams = new URLSearchParams(params);assetParams.set("standalone","1");
          if (!folder.product_code) assetParams.set("unfiled","1");
          const [caseData, assetData] = await Promise.all([
            folder.product_code ? requestMedia<{ cases:CaseSummary[];more:boolean }>(`${relationsApi}/fit-cases-v3?${params}`,{signal:controller.signal}) : { cases:[],more:false },
            requestMedia<{ assets:Asset[];total:number }>(`${mediaApi}/assets?${assetParams}`,{signal:controller.signal}),
          ]);
          if (generation !== loadVersion.current) return;
          setCases(caseData.cases);setAssets(assetData.assets);setMore(caseData.more || assetData.total > (page+1)*perType);
        } else {
          const data = await requestMedia<{ assets:Asset[];total:number }>(`${mediaApi}/assets?${params}`,{signal:controller.signal});
          if (generation !== loadVersion.current) return;
          setAssets(data.assets);setCases([]);setMore(data.total > (page+1)*PAGE_SIZE);
        }
      } catch (cause) { if (!controller.signal.aborted) setListError(message(cause)); }
      finally { if (!controller.signal.aborted) setPending(false); }
    }, query ? 275 : 0);
    return () => { controller.abort();clearTimeout(timer); };
  }, [archived,category,folder,query,page,reload,root]);

  const close = useCallback(() => { editRequest.current?.abort();setDialog(null); }, []);
  const openCase = useCallback(async (item:CaseSummary, newSource?:CaseSource) => {
    editRequest.current?.abort();
    const controller = new AbortController();editRequest.current=controller;
    setDialog({kind:"loading"});setError("");
    try {
      const detail = await requestMedia<CaseDetail>(`${relationsApi}/fit-cases-v3/${item.id}`,{signal:controller.signal});
      if (!controller.signal.aborted) setDialog({kind:"case",source:caseSource(item,detail),detail,newSource});
    } catch (cause) { if (!controller.signal.aborted) { setError(message(cause));setDialog(null); } }
  }, []);

  const choose = useCallback(async (source:CaseSource) => {
    editRequest.current?.abort();
    const controller = new AbortController();editRequest.current=controller;
    setDialog({kind:"loading"});setError("");
    try {
      const params = new URLSearchParams({ productCode:source.product.product_code });
      if (source.order) {
        params.set("orderNumber",source.order.number);
        params.set("orderItemId",String(source.order.id));
      }
      const result = await requestMedia<{cases:CaseSummary[];more:boolean}>(`${relationsApi}/fit-cases-v3?${params}`,
        {signal:controller.signal});
      if (controller.signal.aborted) return;
      if (result.cases.length > 1 || result.more) {
        setDialog({kind:"choose",source,cases:result.cases,more:result.more});
      } else if (result.cases[0] && source.order) {
        await openCase(result.cases[0],source);
      } else {
        // A product link does not identify a measurement session, even if only one exists.
        setDialog({kind:"case",source,existing:result.cases[0]});
      }
    } catch (cause) { if (!controller.signal.aborted) { setError(message(cause));setDialog(null); } }
  }, [openCase]);
  const search = useCallback(async (value:string, initialItem?:number, initialProduct?:string) => {
    const term = value.trim();
    if (!term) return;
    lookupRequest.current?.abort();
    const controller = new AbortController();lookupRequest.current=controller;
    setLookupBusy(true);setError("");setLookupResult([]);
    try {
      let matches:CaseSource[];
      if (isOrderNumber(term)) {
        const number = term.toUpperCase();
        const response = await requestMedia<{items:QuickOrderItem[]}>(`${relationsApi}/orders/${encodeURIComponent(number)}`,{signal:controller.signal});
        matches = response.items.map((item) => ({ product:{ ...item,title:item.current_title || item.title,status:item.product_status || "" },
          order:{ number,id:item.id,size:item.size } }));
      } else {
        const response = await requestMedia<{products:QuickProduct[]}>(`${relationsApi}/products?q=${encodeURIComponent(term)}`,{signal:controller.signal});
        matches = response.products.map((product) => ({ product }));
      }
      if (controller.signal.aborted) return;
      setLookupResult(matches);
      const match = initialItem ? matches.find((item) => item.order?.id === initialItem)
        : initialProduct ? matches.find((item) => item.product.product_code === initialProduct) : undefined;
      if (match) await choose(match);
      if (!matches.length) setError("没有找到匹配商品。");
    } catch (cause) { if (!controller.signal.aborted) setError(message(cause)); }
    finally { if (!controller.signal.aborted) setLookupBusy(false); }
  }, [choose]);

  useEffect(() => {
    const source = initial.current;
    if (!source) return;
    const value = source.order || source.product;
    if (value) void search(value,source.item,source.product);
    return () => lookupRequest.current?.abort();
  }, [search]);

  function selectCategory(next:MediaCategory | null) {
    setArchived(false);setCategory(next);setFolders([]);selectFolder(null, Boolean(next));
  }
  function selectFolder(next:Folder | null, willLoad = true) {
    setFolder(next);setQuery("");setPage(0);setCases([]);setAssets([]);setSelected([]);
    setMore(false);setPending(willLoad);setListError("");setError("");setNotice("");
  }
  function saved(label:string, dismiss = true) {
    if (dismiss) close();
    setNotice(label);setReload((version) => version + 1);
  }
  function updateSavedCase(item:CaseSummary, categories:string[]) {
    setNotice("案例已保存。");
    if (!folder || !category?.cases || folder.product_code !== item.product_code) return;
    const keyword = query.trim().toLocaleLowerCase();
    const matches = [item.product_code,item.product_title_snapshot,item.order_number,item.actual_made_size]
      .some((value) => value.toLocaleLowerCase().includes(keyword)) || folder.title.toLocaleLowerCase().includes(keyword);
    setCases((current) => {
      const rest = current.filter((row) => row.id!==item.id);
      if (!matches || category && !categories.includes(category.id) || page>0 && rest.length===current.length) return rest;
      return [item,...rest].slice(0,PAGE_SIZE / 2);
    });
  }
  async function restoreCase(item:CaseSummary) {
    try {
      await writeMedia(`${relationsApi}/fit-cases-v3/${item.id}`,"PATCH",
        {restore:true,revision:item.media_edit_token || "",operationId:crypto.randomUUID()});
      saved("案例已恢复。");
    } catch (cause) { setError(message(cause)); }
  }
  async function recycle(asset:Asset) {
    setDeleteBusy(true);setDeleteError("");
    try {
      await writeMedia(`${mediaApi}/assets/${asset.id}/recycle`,"POST");
      setAssets((items) => items.filter((item) => item.id !== asset.id));saved("已移入回收站。");
    } catch (cause) { setDeleteError(message(cause)); }
    finally { setDeleteBusy(false); }
  }
  async function moveSelected(value:string) {
    if (!value || !selected.length) return;
    try {
      for (const id of selected) await writeMedia(`${mediaApi}/assets/${id}`,"PATCH",{categoryId:value,flatEdit:true});
      setSelected([]);saved("已更新所选素材的分类。");
    } catch (cause) { setError(message(cause));setReload((version) => version+1); }
  }

  return <div className={styles.page}>
    <header className={styles.heading}>
      <h1>{root ? "素材库" : <>
        <button type="button" className={styles.textButton} onClick={() => selectCategory(null)}>素材库</button>
        {" / "}{folder ? <button type="button" className={styles.textButton} onClick={() => selectFolder(null)}>{category?.label}</button> : archived ? "已归档案例" : category?.label}
        {folder && ` / ${folder.title}`}
      </>}</h1>
      <div className={styles.actions}><a className={styles.back} href="/admin">返回后台</a>
        {!root && <button type="button" onClick={() => folder ? selectFolder(null) : selectCategory(null)}>返回上一级</button>}</div>
    </header>
    {root && <>
    <section className={styles.panel} aria-label="关联商品">
      <h2>关联商品</h2>
      <form className={styles.lookup} onSubmit={(event) => { event.preventDefault();void search(lookup); }}>
        <input placeholder="输入订单号或商品链接" aria-label="输入订单号或商品链接" value={lookup} maxLength={500}
          onChange={(event) => { lookupRequest.current?.abort();setLookupBusy(false);setLookup(event.target.value);setLookupResult([]);setError("");setNotice(""); }} />
        <button type="submit" className={styles.primary} disabled={!lookup.trim() || lookupBusy}>{lookupBusy?"查询中…":"查询"}</button>
      </form>
      {lookupResult.length > 0 && <div className={styles.list}>{lookupResult.map((item) =>
        <div className={styles.row} key={item.order?.id || item.product.product_code}>
          <div className={styles.identity}><strong>{item.product.title}</strong>
            <small>{item.product.product_code}{item.order && ` · 订单尺码 ${item.order.size || "—"}`}</small></div>
          <button type="button" onClick={() => void choose(item)}>上传</button>
        </div>)}</div>}
      {notice && <p role="status">{notice}</p>}{error && <p role="alert" className={styles.error}>{error}</p>}
    </section>

    <section className={styles.categories} aria-label="素材分类">
      {mediaCategories.map((item) => <FolderCard key={item.id} title={item.label} open={() => selectCategory(item)} />)}
    </section>
    </>}

    {!root && <section className={styles.panel} aria-label="文件夹内容">
      <div className={styles.heading}><h2>{archived ? "已归档案例" : category?.label || "最近上传"}</h2>
        <div className={styles.actions}>
          {category && !category.cases && <button type="button" className={styles.primary}
            onClick={() => setDialog({kind:"upload",category})}>上传</button>}
        </div>
      </div>
      {folder?.product_code && <small>{folder.product_code}</small>}
      <div className={styles.lookup}><input type="search" aria-label="搜索素材" placeholder={category?.cases || archived ? "搜索商品名称、编号或订单号" : "搜索素材"}
        value={query} onChange={(event) => {setPending(true);setQuery(event.target.value);setPage(0);setSelected([]);}} /></div>
      {notice && <p role="status">{notice}</p>}{(error || listError) && <p role="alert" className={styles.error}>{error || listError}</p>}
      {pending && <p role="status">正在加载…</p>}
      {!pending && !listError && !(folderIndex ? folders.length : cases.length || assets.length) && <p className={styles.empty}>没有匹配的素材。</p>}
      {folderIndex && folders.length > 0 && <div className={styles.folders}>{folders.map((item) =>
        <FolderCard key={item.product_code} title={item.title} code={item.product_code} open={() => selectFolder(item)} />)}</div>}
      {cases.length > 0 && <div className={styles.list}>{cases.map((item) => <div className={styles.row} key={item.id}>
        <div className={styles.recordIdentity}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {item.cover_id && <img className={styles.thumb} src={privateMedia(item.cover_id,"thumbnail")} alt="" loading="lazy" decoding="async" />}
          <div className={styles.identity}>
            {archived && <strong>{item.product_title_snapshot}</strong>}
            <span>{item.actual_made_size || "未填尺码"} · {item.order_number || "无订单"} · {item.product_photo_count || 0} 张实拍 · {item.measurement_photo_count || 0} 张尺寸 · {item.has_measurements ? "已填写" : "待补录"}</span>
            <small>{archived && `${item.product_code} · `}{caseDate(item)}</small>
          </div>
        </div>
        <div className={styles.actions}>{archived ? <button type="button" onClick={() => void restoreCase(item)}>恢复案例</button>
          : <button type="button" onClick={() => void openCase(item)}>编辑</button>}</div>
      </div>)}</div>}
      {selected.length > 0 && <label>已选 {selected.length} 件 · 移至 <select value="" onChange={(event) => void moveSelected(event.target.value)}>
        <option value="">选择分类</option>{mediaManagementCategories.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>}
      {assets.length > 0 && <div className={styles.grid}>{assets.map((asset) => <article className={styles.tile} key={asset.id}>
        <Thumb asset={asset} /><label><input type="checkbox" checked={selected.includes(asset.id)} onChange={(event) =>
          setSelected(event.target.checked ? [...selected,asset.id] : selected.filter((id) => id!==asset.id))} /> {asset.display_name}</label>
        <div className={styles.actions}>
          <button type="button" onClick={() => setDialog({kind:"asset",asset,edit:false})}>查看</button>
          <button type="button" onClick={() => setDialog({kind:"asset",asset,edit:true})}>编辑</button>
           <button type="button" onClick={() => {setDeleteError("");setDialog({kind:"recycle",asset});}}>删除</button>
        </div>
       </article>)}</div>}
      {(page>0 || more) && <div className={styles.actions}>
        <button type="button" disabled={page===0 || pending} onClick={() => setPage(page-1)}>上一页</button>
        <span>第 {page+1} 页</span><button type="button" disabled={!more || pending} onClick={() => setPage(page+1)}>下一页</button>
      </div>}
       {(archived || category?.cases || category?.id === "cat-other") && <details className={styles.manage}><summary>其他管理</summary><div className={styles.actions}>
         {!archived && <button type="button" onClick={() => {selectCategory(null);setArchived(true);}}>已归档案例</button>}
         <a href="/admin/media?legacy=1">公开权限、历史文件夹和回收站</a>
       </div></details>}
     </section>}
     {dialog?.kind === "loading" && <MediaV3Modal title="正在加载" onClose={close}><p role="status">正在读取案例…</p></MediaV3Modal>}
     {dialog?.kind === "choose" && <MediaV3Modal title="选择已有案例" onClose={close} actions={
       <button className={styles.primary} type="button" onClick={() => setDialog({kind:"case",source:dialog.source})}>新建案例</button>
     }>
         {dialog.cases.map((item) => <div className={styles.row} key={item.id}>
         <div className={styles.identity}><span>{item.actual_made_size || "未填尺码"} · {item.order_number || "无订单"}</span>
           <small>{caseDate(item)} · {item.has_measurements ? "已填写" : "待补录"}</small></div>
         <button type="button" onClick={() => void openCase(item,dialog.source)}>编辑</button>
       </div>)}
       {dialog.more && <p>更多记录可在商品文件夹内查找。</p>}
     </MediaV3Modal>}
     {dialog?.kind==="case" && <MediaV3CaseEditor key={dialog.detail?.case.id || `new:${dialog.source.product.product_code}`}
       source={dialog.source} detail={dialog.detail} onSaved={updateSavedCase}
       onNew={dialog.newSource ? () => setDialog({kind:"case",source:dialog.newSource!}) : undefined}
       onExisting={dialog.existing ? { item:dialog.existing, open:() => void openCase(dialog.existing!,dialog.source) } : undefined}
       onClose={close} onArchive={() => saved("案例已归档。")} />}
     {dialog?.kind==="upload" && <SimpleUpload category={dialog.category} close={close} onDone={() => saved("上传已保存。")} />}
     {dialog?.kind==="asset" && <AssetEditor asset={dialog.asset} edit={dialog.edit} close={close} saved={() => saved("素材已保存。")} />}
     {dialog?.kind==="recycle" && <MediaV3Modal title="移入回收站" busy={deleteBusy} onClose={close} actions={
       <button type="button" className={styles.primary} disabled={deleteBusy} onClick={() => void recycle(dialog.asset)}>确认删除</button>
     }><p>把「{dialog.asset.display_name}」移入回收站？</p>{deleteError && <p role="alert" className={styles.error}>{deleteError}</p>}</MediaV3Modal>}
 </div>;
}
