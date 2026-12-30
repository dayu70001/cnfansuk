"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import styles from "./CustomerOrderLink.module.css";

type Match = { id: string; customer_code: string; name: string; nickname: string; email: string; whatsapp_raw: string };
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/admin/customers${path}`, { ...init, credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", ...init?.headers } });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : `请求失败（${response.status}）`);
  return data as T;
}
export function CustomerOrderLink({ orderNumber }: { orderNumber: string }) {
  const [matches, setMatches] = useState<Match[]>([]); const [linked, setLinked] = useState<Match | null>(null); const [busy, setBusy] = useState(false); const [message, setMessage] = useState(""); const [canCreate, setCanCreate] = useState(false);
  const load = useCallback(async () => {
    try { const data = await call<{ linkedCustomer: Match | null; possibleMatches: Match[] }>(`/orders/lookup?orderNumber=${encodeURIComponent(orderNumber)}`); setLinked(data.linkedCustomer); setMatches(data.possibleMatches); }
    catch (error) { setMessage(error instanceof Error ? error.message : "客户关联读取失败。"); }
  }, [orderNumber]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);
  async function create(confirmNew = false) {
    setBusy(true); setMessage("");
    try { const data = await call<{ customer?: Match; possibleMatches?: Match[]; needsConfirmation?: boolean }>("/from-order", { method: "POST", body: JSON.stringify({ orderNumber, confirmNew }) }); if (data.needsConfirmation && data.possibleMatches) { setMatches(data.possibleMatches); setCanCreate(true); setMessage("找到可能重复档案，请选择已有客户或确认是新客户。"); } else { setLinked(data.customer || null); setMessage("已根据此订单创建客户档案。"); setCanCreate(false); } }
    catch (error) { setMessage(error instanceof Error ? error.message : "客户创建失败。"); }
    finally { setBusy(false); }
  }
  async function link(customerId: string) {
    setBusy(true); setMessage("");
    try { await call(`/${customerId}/orders`, { method: "POST", body: JSON.stringify({ orderNumber }) }); await load(); setMessage("订单已关联到客户档案；订单内容没有修改。"); }
    catch (error) { setMessage(error instanceof Error ? error.message : "关联失败。"); }
    finally { setBusy(false); }
  }
  return <section className={styles.box}><div><h3>Customer CRM 客户关联</h3>{linked ? <p>已关联：<Link href={`/admin/customers?customer=${linked.id}`} prefetch={false}>{linked.customer_code} · {linked.name || linked.nickname}</Link></p> : <p>此订单尚未关联客户档案。</p>}</div>{!linked ? <><button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void create(false)}>从当前订单创建客户</button>{matches.length ? <div className={styles.matches}>{matches.map((item) => <button type="button" disabled={busy} key={item.id} onClick={() => void link(item.id)}>关联 {item.customer_code} · {item.name || item.nickname} · {item.email || item.whatsapp_raw}</button>)}</div> : null}{canCreate ? <button className="btn btn-solid" type="button" disabled={busy} onClick={() => void create(true)}>确认是新客户并创建</button> : null}</> : null}{message ? <small role="status">{message}</small> : null}</section>;
}
