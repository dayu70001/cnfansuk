"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import styles from "./MediaRelationsPanel.module.css";

type Product = { product_code: string; title: string; slug: string; status: string; image_url: string | null; sizes: string | null };
type Customer = { id: string; customer_code: string; name: string; nickname: string; whatsapp_raw: string; country_name: string };
type OrderItem = { id: number; product_code: string; title: string; size: string; color: string | null; quantity: number };
type FitCase = {
  id: string; product_code: string; actual_made_size: string; actual_shipped_size: string;
  order_size_snapshot: string; measurements_confirmed: number;
};
type FitMeasurement = { id: string; measurement_label: string; source_value: number; source_unit: string; measurement_kind: string };
type Relations = { products: Array<{ product_code: string; product_title_snapshot: string; product_url_snapshot: string; relationship_status: string }>; orders: Array<{ order_number: string; order_item_id: number; product_code: string; order_size_snapshot: string; actual_made_size: string; actual_shipped_size: string }>; customers: Array<{ customer_id: string; customer_code_snapshot: string; name: string; wearer_label_snapshot: string }>; fitCases: FitCase[]; feedback: Array<{ id: string; feedback_type: string; public_permission: number; anonymized: number }> };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/admin/media-relations/${path}`, { ...init, credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", ...init?.headers } });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : `请求失败（${response.status}）`);
  return data as T;
}

function FitCaseEditor({ item, onSaved }: { item: FitCase; onSaved: () => Promise<void> }) {
  const [values, setValues] = useState<FitMeasurement[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const path = `fit-cases/${encodeURIComponent(item.id)}`;

  async function load() {
    try { setValues((await request<{ measurements: FitMeasurement[] }>(path)).measurements); }
    catch (error) { setMessage(error instanceof Error ? error.message : "读取失败。"); }
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const label = String(data.get("label") || "").trim();
    const value = String(data.get("value") || "").trim();
    if (Boolean(label) !== Boolean(value)) { setMessage("请同时填写测量部位和数值。"); return; }
    setBusy(true);
    setMessage("");
    try {
      await request(path, { method: "PATCH", body: JSON.stringify({
        measurements: label ? [{ label, value, unit: data.get("unit"), kind: data.get("kind") }] : [],
        confirmMeasurements: data.get("confirm") === "on",
      }) });
      form.reset();
      await load();
      await onSaved();
      setMessage("实测数据已保存。");
    } catch (error) { setMessage(error instanceof Error ? error.message : "补录失败。"); }
    finally { setBusy(false); }
  }

  return <details className={styles.case} onToggle={(event) => { if (event.currentTarget.open) void load(); }}>
    <summary>实测案例 · {item.product_code} · 制作 {item.actual_made_size} · {item.measurements_confirmed ? "数值已确认" : "待补录或确认"}</summary>
    <p>原订单尺码 {item.order_size_snapshot || "—"} · 实际发货 {item.actual_shipped_size || "—"}</p>
    {values.map((value) => <p key={value.id}>{value.measurement_label} · {value.source_value} {value.source_unit}</p>)}
    <form className={styles.form} onSubmit={save}>
      <label>补录测量部位<input name="label" placeholder="例如平铺胸宽、裤脚宽" /></label>
      <label>原始数值<input type="number" name="value" min="0.01" max="1000" step="any" /></label>
      <label>原始单位<select name="unit"><option value="cm">cm</option><option value="inch">inch</option></select></label>
      <label>测量口径<select name="kind"><option value="other">其他</option><option value="flat-width">平铺宽度</option><option value="circumference">完整围度</option><option value="length">长度</option></select></label>
      <label className={styles.check}><input type="checkbox" name="confirm" />我已核对实测数值</label>
      <button disabled={busy}>保存补录</button>
      {message && <p role="status">{message}</p>}
    </form>
  </details>;
}

export function MediaRelationsPanel({ assetId }: { assetId: string }) {
  const [relations, setRelations] = useState<Relations | null>(null);
  const [productQuery, setProductQuery] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [product, setProduct] = useState<Product | null>(null);
  const [orderNumber, setOrderNumber] = useState("");
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [orderItemId, setOrderItemId] = useState("");
  const [actualMadeSize, setActualMadeSize] = useState("");
  const [actualShippedSize, setActualShippedSize] = useState("");
  const [customerQuery, setCustomerQuery] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [feedbackText, setFeedbackText] = useState("");
  const [feedbackType, setFeedbackType] = useState("商品满意度");
  const [publicPermission, setPublicPermission] = useState(false);
  const [anonymized, setAnonymized] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => { const result = await request<Relations>(`assets/${encodeURIComponent(assetId)}`); setRelations(result); }, [assetId]);
  useEffect(() => { const timer = window.setTimeout(() => { void reload().catch((error) => setMessage(error instanceof Error ? error.message : "关联读取失败。")); }, 0); return () => window.clearTimeout(timer); }, [reload]);
  useEffect(() => {
    if (!productQuery.trim()) { const timer = window.setTimeout(() => setProducts([]), 0); return () => window.clearTimeout(timer); }
    let active = true; const timer = window.setTimeout(() => { void request<{ products: Product[] }>(`products?q=${encodeURIComponent(productQuery)}`).then((result) => { if (active) setProducts(result.products); }).catch((error) => { if (active) setMessage(error instanceof Error ? error.message : "商品查询失败。"); }); }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [productQuery]);
  useEffect(() => {
    if (!customerQuery.trim()) { const timer = window.setTimeout(() => setCustomers([]), 0); return () => window.clearTimeout(timer); }
    let active = true; const timer = window.setTimeout(() => { void request<{ customers: Customer[] }>(`customers?q=${encodeURIComponent(customerQuery)}`).then((result) => { if (active) setCustomers(result.customers); }).catch((error) => { if (active) setMessage(error instanceof Error ? error.message : "客户查询失败。"); }); }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [customerQuery]);
  async function save(payload: Record<string, unknown>) {
    setBusy(true); setMessage("");
    try { await request(`assets/${encodeURIComponent(assetId)}/apply`, { method: "POST", body: JSON.stringify({ mode: "append", ...payload }) }); await reload(); setMessage("关联信息已保存；素材仍按原公开状态管理。"); }
    catch (error) { setMessage(error instanceof Error ? error.message : "关联保存失败。"); }
    finally { setBusy(false); }
  }
  async function clearRelations(kind: "products" | "orders" | "customers") {
    const labels = { products: "商品", orders: "订单", customers: "客户" };
    if (!window.confirm(`解除此素材的全部${labels[kind]}关联？素材文件与其他类型的关联不会删除。`)) return;
    setBusy(true); setMessage("");
    try { await request(`assets/${encodeURIComponent(assetId)}/apply`, { method: "POST", body: JSON.stringify({ mode: "replace", [`replace${kind[0].toUpperCase()}${kind.slice(1)}`]: true }) }); await reload(); setMessage(`${labels[kind]}关联已解除；素材文件未更改。`); }
    catch (error) { setMessage(error instanceof Error ? error.message : "解除关联失败。"); }
    finally { setBusy(false); }
  }
  async function lookupOrder(event: React.FormEvent) {
    event.preventDefault(); setOrderItems([]); setOrderItemId(""); setBusy(true);
    try { const result = await request<{ items: OrderItem[] }>(`orders/${encodeURIComponent(orderNumber)}`); setOrderItems(result.items); }
    catch (error) { setMessage(error instanceof Error ? error.message : "订单查询失败。"); }
    finally { setBusy(false); }
  }
  async function createFitCase(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!product) { setMessage("先选择实测商品。"); return; }
    const data = new FormData(event.currentTarget);
    const measurements = ["平铺胸宽","衣长","肩宽","袖长","平铺腰宽","平铺臀宽","裤子外长","裤子内长","裤脚宽"].flatMap((label,index) => {
      const value = data.get(`m${index}`)?.toString() || "";
      return value ? [{ key: label, label, value, unit: data.get("unit")?.toString() || "cm", kind: [0,2,4,5,8].includes(index) ? "flat-width" : "length" }] : [];
    });
    setBusy(true); setMessage("");
    try { await request("fit-cases", { method: "POST", body: JSON.stringify({ productCode: product.product_code, orderNumber, orderItemId, customerId: customer?.id, actualMadeSize: data.get("actualMadeSize"), actualShippedSize: data.get("actualShippedSize"), color: data.get("color"), measuredAt: data.get("measuredAt"), measurements, assetIds: [assetId], notes: data.get("notes") }) }); await reload(); setMessage("实测案例已保存；数据只关联本次商品、订单与尺码，不会推广到其他尺码。"); }
    catch (error) { setMessage(error instanceof Error ? error.message : "实测案例保存失败。"); }
    finally { setBusy(false); }
  }
  async function createFeedback(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage("");
    try { await request("feedback-cases", { method: "POST", body: JSON.stringify({ customerId: customer?.id, orderNumber, feedbackType, originalText: feedbackText, publicPermission, anonymized, assetIds: [assetId], productCodes: product ? [product.product_code] : [] }) }); await reload(); setMessage("客户反馈记录已保存。未获许可或未脱敏的素材不能公开。"); }
    catch (error) { setMessage(error instanceof Error ? error.message : "反馈保存失败。"); }
    finally { setBusy(false); }
  }

  return <section className={styles.panel}>
    <h3>商品、订单与客户关联</h3>
    <p className={styles.muted}>关联只用于内部管理，不会把素材发布到商品页。商品使用稳定商品编号；订单尺码保留原始快照。</p>
    {message ? <p className={styles.message} role="status">{message}</p> : null}
    <div className={styles.form}><label>搜索商品编号、名称或链接<input value={productQuery} onChange={(event) => setProductQuery(event.target.value)} placeholder="例如商品编号或名称" /></label>{products.length ? <div className={styles.results}>{products.map((item) => <button type="button" key={item.product_code} onClick={() => { setProduct(item); setProductQuery(item.product_code); setProducts([]); }}><b>{item.product_code}</b><span>{item.title}</span></button>)}</div> : null}{product ? <div className={styles.picked}><span><b>{product.product_code}</b><small>{product.title} · {product.status} · 尺码 {product.sizes || "未记录"}</small><a href={`/product/${encodeURIComponent(product.slug)}`} target="_blank" rel="noreferrer">查看当前商品页</a></span><button type="button" onClick={() => { setProduct(null); setProductQuery(""); }}>移除选择</button></div> : null}<button type="button" disabled={busy || !product} onClick={() => product && void save({ products: [{ productCode: product.product_code }] })}>关联所选商品</button></div>
    <div className={styles.form}><form onSubmit={lookupOrder}><label>通过订单号查询<input value={orderNumber} onChange={(event) => setOrderNumber(event.target.value)} placeholder="完整订单号" /></label><button disabled={busy}>查询订单</button></form>{orderItems.length ? <><label>选择对应订单商品<select value={orderItemId} onChange={(event) => setOrderItemId(event.target.value)}><option value="">只关联整笔订单</option>{orderItems.map((item) => <option value={item.id} key={item.id}>{item.title} · {item.product_code} · {item.color || "颜色未记录"} · 订单尺码 {item.size} × {item.quantity}</option>)}</select></label><div className={styles.inline}><label>实际制作尺码<input value={actualMadeSize} onChange={(event) => setActualMadeSize(event.target.value)} placeholder="可留空" /></label><label>实际发货尺码<input value={actualShippedSize} onChange={(event) => setActualShippedSize(event.target.value)} placeholder="可留空" /></label></div><button type="button" disabled={busy} onClick={() => void save({ orders: [{ orderNumber, orderItemId: Number(orderItemId || 0), actualMadeSize, actualShippedSize }] })}>关联订单及所选明细</button></> : null}</div>
    <div className={styles.form}><label>搜索CRM客户<input value={customerQuery} onChange={(event) => setCustomerQuery(event.target.value)} placeholder="客户编号、姓名或WhatsApp" /></label>{customers.length ? <div className={styles.results}>{customers.map((item) => <button type="button" key={item.id} onClick={() => { setCustomer(item); setCustomerQuery(`${item.customer_code} · ${item.name || item.nickname}`); setCustomers([]); }}><b>{item.customer_code}</b><span>{item.name || item.nickname} · {item.country_name}</span></button>)}</div> : null}{customer ? <p className={styles.pickedText}>已选：{customer.customer_code} · {customer.name || customer.nickname} <Link href={`/admin/customers?customer=${customer.id}`} prefetch={false}>查看档案</Link></p> : null}<button type="button" disabled={busy || !customer} onClick={() => customer && void save({ customers: [{ customerId: customer.id }] })}>关联所选客户</button></div>
    {relations ? <div className={styles.current}><b>当前关联</b>{relations.products.length ? <button type="button" disabled={busy} onClick={() => void clearRelations("products")}>解除全部商品关联</button> : null}{relations.orders.length ? <button type="button" disabled={busy} onClick={() => void clearRelations("orders")}>解除全部订单关联</button> : null}{relations.customers.length ? <button type="button" disabled={busy} onClick={() => void clearRelations("customers")}>解除全部客户关联</button> : null}{relations.products.map((item) => <span key={item.product_code}>商品：{item.product_code} · {item.product_title_snapshot} · {item.relationship_status}</span>)}{relations.orders.map((item) => <span key={`${item.order_number}-${item.order_item_id}`}>订单：{item.order_number} {item.order_item_id ? `· 明细 ${item.order_item_id}` : "· 整单"} · 原尺码 {item.order_size_snapshot || "—"} · 制作 {item.actual_made_size || "未确认"} · 发货 {item.actual_shipped_size || "未确认"}</span>)}{relations.customers.map((item) => <span key={`${item.customer_id}-${item.wearer_label_snapshot}`}>客户：{item.customer_code_snapshot} · {item.name} {item.wearer_label_snapshot ? `· ${item.wearer_label_snapshot}` : ""}</span>)}</div> : null}
    <details className={styles.case}><summary>新增商品尺码实测案例</summary><form className={styles.form} onSubmit={createFitCase}><p>当前选择的商品与客户/穿着者档案会作为本次快照保存。测量数值不会自动推断或影响客户档案。</p><div className={styles.inline}><label>实际制作尺码<input name="actualMadeSize" required /></label><label>实际发货尺码<input name="actualShippedSize" /></label><label>颜色<input name="color" /></label></div><label>测量日期<input type="date" name="measuredAt" /></label><label>测量单位<select name="unit"><option value="cm">cm</option><option value="inch">inch</option></select></label>{["平铺胸宽","衣长","肩宽","袖长","平铺腰宽","平铺臀宽","裤子外长","裤子内长","裤脚宽"].map((label,index) => <label key={label}>{label}<input name={`m${index}`} type="number" step="any" /></label>)}<label>说明<textarea name="notes" rows={2} /></label><button disabled={busy || !product}>保存实测案例</button></form></details>
    <details className={styles.case}><summary>新增客户反馈记录</summary><form className={styles.form} onSubmit={createFeedback}><label>反馈类型<select value={feedbackType} onChange={(event) => setFeedbackType(event.target.value)}>{["商品满意度","实际尺码及试穿反馈","客户收货实拍","配送反馈","客服体验","整体购物体验","复购反馈","售后问题","其他"].map((v) => <option key={v}>{v}</option>)}</select></label><label>客户反馈原文<textarea value={feedbackText} onChange={(event) => setFeedbackText(event.target.value)} rows={3} /></label><label className={styles.check}><input type="checkbox" checked={publicPermission} onChange={(event) => setPublicPermission(event.target.checked)} />已获得客户明确公开使用许可</label><label className={styles.check}><input type="checkbox" checked={anonymized} onChange={(event) => setAnonymized(event.target.checked)} />画面和文本已完成脱敏</label><button disabled={busy}>保存反馈</button></form></details>
    {relations?.fitCases?.map((item) => <FitCaseEditor key={item.id} item={item} onSaved={reload} />)}
    {relations?.feedback?.map((item) => <div className={styles.current} key={item.id}><b>客户反馈 · {item.feedback_type} · 授权 {item.public_permission ? "已确认" : "未确认"} · 脱敏 {item.anonymized ? "已完成" : "未完成"}</b></div>)}
  </section>;
}

export function MediaBulkRelations({ assetIds }: { assetIds: string[] }) {
  const [productCode, setProductCode] = useState(""); const [orderNumber, setOrderNumber] = useState(""); const [mode, setMode] = useState("append"); const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false);
  async function apply() {
    setBusy(true); setMessage("");
    try { const response = await request<{ succeeded: number; failedCount: number }>("bulk-apply", { method: "POST", body: JSON.stringify({ assetIds, mode, replaceProducts: mode === "replace" && Boolean(productCode), replaceOrders: mode === "replace" && Boolean(orderNumber), products: productCode ? [{ productCode }] : [], orders: orderNumber ? [{ orderNumber, orderItemId: 0 }] : [] }) }); setMessage(`成功 ${response.succeeded} 件；失败 ${response.failedCount} 件。`); }
    catch (error) { setMessage(error instanceof Error ? error.message : "批量关联失败。"); }
    finally { setBusy(false); }
  }
  if (!assetIds.length) return null;
  return <div className={styles.bulk}><label>批量商品编号<input value={productCode} onChange={(event) => setProductCode(event.target.value)} /></label><label>批量订单号（整单）<input value={orderNumber} onChange={(event) => setOrderNumber(event.target.value)} /></label><select value={mode} onChange={(event) => setMode(event.target.value)}><option value="append">追加关联</option><option value="replace">替换所填写的关联类型</option></select><button type="button" disabled={busy || (!productCode && !orderNumber)} onClick={() => void apply()}>对已选 {assetIds.length} 件应用关联</button>{message ? <span role="status">{message}</span> : null}</div>;
}
