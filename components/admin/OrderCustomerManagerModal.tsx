"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import type { AdminOrderItemDetail } from "@/lib/adminOrderTypes";
import styles from "./AdminOrdersV2.module.css";

type CustomerProfile = {
  id: string;
  customer_code: string;
  name: string;
  nickname: string;
  whatsapp_raw: string;
  email: string;
  phone: string;
  customer_type: string;
  note: string;
  updated_at: string;
};

type WearerSummary = {
  id: string;
  label: string;
  is_default: number;
  height_cm: number | null;
  weight_kg: number | null;
  usual_size?: string | null;
  upper_reference_size?: string | null;
  trouser_reference_size?: string | null;
  fit_preference: string | null;
  version_number: number | null;
};

type SizeRecord = {
  id: string;
  product_code: string;
  product_title_snapshot: string;
  order_number: string;
  ordered_size: string;
  actual_made_size: string;
  actual_shipped_size: string;
  fit_status: string;
  note: string;
  created_at: string;
};

type CustomerDetailPayload = {
  customer: CustomerProfile;
  wearers: WearerSummary[];
  sizeRecords: SizeRecord[];
};

const CUSTOMER_TYPES = ["潜在客户", "新客户", "老客户", "批发客户", "其他"] as const;
const FIT_PREFERENCES = ["未确认", "修身", "正常", "宽松", "Oversized", "Baggy"] as const;
const FIT_RESULTS = ["未确认", "尚未收到", "合适", "偏小", "偏大", "袖长偏短", "袖长偏长", "裤长偏短", "裤长偏长", "其他"] as const;

export function OrderCustomerManagerModal({
  customerId,
  orderNumber,
  orderItems,
  onClose,
  onUpdated,
}: {
  customerId: string;
  orderNumber: string;
  orderItems: AdminOrderItemDetail[];
  onClose: () => void;
  onUpdated?: (customer: CustomerProfile) => void;
}) {
  const [tab, setTab] = useState<"profile" | "size">("profile");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [detail, setDetail] = useState<CustomerDetailPayload | null>(null);

  // Basic profile form state
  const [name, setName] = useState("");
  const [nickname, setNickname] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [customerType, setCustomerType] = useState("新客户");
  const [note, setNote] = useState("");

  // Wearer size profile form state
  const [heightCm, setHeightCm] = useState("");
  const [weightKg, setWeightKg] = useState("");
  const [usualSize, setUsualSize] = useState("");
  const [upperRefSize, setUpperRefSize] = useState("");
  const [trouserRefSize, setTrouserRefSize] = useState("");
  const [fitPreference, setFitPreference] = useState("未确认");
  const [sizeNote, setSizeNote] = useState("");

  // Quick size record form state
  const [recordItemId, setRecordItemId] = useState<string>(() => (orderItems[0] ? String(orderItems[0].id) : ""));
  const [actualMadeSize, setActualMadeSize] = useState("");
  const [fitStatus, setFitStatus] = useState("未确认");
  const [recordNote, setRecordNote] = useState("");

  const syncFromDetail = useCallback((data: CustomerDetailPayload) => {
    setDetail(data);
    setName(data.customer.name || "");
    setNickname(data.customer.nickname || "");
    setWhatsapp(data.customer.whatsapp_raw || "");
    setPhone(data.customer.phone || "");
    setEmail(data.customer.email || "");
    setCustomerType(data.customer.customer_type || "新客户");
    setNote(data.customer.note || "");

    const defaultWearer = data.wearers?.[0];
    if (defaultWearer) {
      setHeightCm(defaultWearer.height_cm !== null && defaultWearer.height_cm !== undefined ? String(defaultWearer.height_cm) : "");
      setWeightKg(defaultWearer.weight_kg !== null && defaultWearer.weight_kg !== undefined ? String(defaultWearer.weight_kg) : "");
      setUsualSize(defaultWearer.usual_size || "");
      setUpperRefSize(defaultWearer.upper_reference_size || "");
      setTrouserRefSize(defaultWearer.trouser_reference_size || "");
      setFitPreference(defaultWearer.fit_preference || "未确认");
    }
  }, []);

  const fetchCustomer = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/customers/${encodeURIComponent(customerId)}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => null)) as (CustomerDetailPayload & { error?: string }) | null;
      if (!res.ok || !data?.customer) {
        setError(data?.error || "读取客户档案失败。");
        setLoading(false);
        return;
      }
      syncFromDetail(data);
      setError("");
    } catch {
      setError("无法读取客户档案，请稍后重试。");
    } finally {
      setLoading(false);
    }
  }, [customerId, syncFromDetail]);

  useEffect(() => {
    let active = true;
    fetch(`/api/admin/customers/${encodeURIComponent(customerId)}`, {
      cache: "no-store",
      credentials: "same-origin",
    })
      .then(async (res) => {
        if (!active) return;
        const data = (await res.json().catch(() => null)) as (CustomerDetailPayload & { error?: string }) | null;
        if (!active) return;
        if (!res.ok || !data?.customer) {
          setError(data?.error || "读取客户档案失败。");
          setLoading(false);
          return;
        }
        syncFromDetail(data);
        setError("");
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError("无法读取客户档案，请稍后重试。");
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [customerId, syncFromDetail]);

  async function handleSaveProfile(event: FormEvent) {
    event.preventDefault();
    if (!detail || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/admin/customers/${encodeURIComponent(customerId)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedUpdatedAt: detail.customer.updated_at,
          name: name.trim(),
          nickname: nickname.trim(),
          whatsapp: whatsapp.trim(),
          phone: phone.trim(),
          email: email.trim(),
          customerType,
          note: note.trim(),
        }),
      });
      const data = (await res.json().catch(() => null)) as (CustomerDetailPayload & { error?: string }) | null;
      if (!res.ok || !data?.customer) {
        setError(data?.error || "保存客户资料失败。");
        return;
      }
      syncFromDetail(data);
      onUpdated?.(data.customer);
      setNotice("客户资料已保存（当前订单历史快照不受影响）。");
    } catch {
      setError("网络请求失败，请稍后重试。");
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveSizeProfile(event: FormEvent) {
    event.preventDefault();
    if (!detail || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      let wearerId = detail.wearers?.[0]?.id || "";
      if (!wearerId) {
        const createRes = await fetch(`/api/admin/customers/${encodeURIComponent(customerId)}/wearers`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ label: "本人", isDefault: true }),
        });
        const created = (await createRes.json().catch(() => null)) as { wearer?: { id: string }; error?: string } | null;
        if (!createRes.ok || !created?.wearer?.id) {
          setError(created?.error || "创建默认穿着者失败。");
          return;
        }
        wearerId = created.wearer.id;
      }

      const res = await fetch(
        `/api/admin/customers/${encodeURIComponent(customerId)}/wearers/${encodeURIComponent(wearerId)}/size-profiles`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            heightCm: heightCm.trim() === "" ? null : Number(heightCm),
            weightKg: weightKg.trim() === "" ? null : Number(weightKg),
            usualSize: usualSize.trim(),
            upperReferenceSize: upperRefSize.trim(),
            trouserReferenceSize: trouserRefSize.trim(),
            fitPreference,
            note: sizeNote.trim(),
          }),
        },
      );
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error || "保存尺码资料失败。");
        return;
      }
      setSizeNote("");
      await fetchCustomer();
      setNotice("客户尺码档案已更新。");
    } catch {
      setError("网络请求失败，请稍后重试。");
    } finally {
      setSaving(false);
    }
  }

  async function handleAddSizeRecord(event: FormEvent) {
    event.preventDefault();
    if (!detail || saving) return;
    const selectedItem = orderItems.find((item) => String(item.id) === recordItemId) || orderItems[0];
    if (!selectedItem) {
      setError("当前订单没有可记录的商品。");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const wearerId = detail.wearers?.[0]?.id || "";
      const res = await fetch(`/api/admin/customers/${encodeURIComponent(customerId)}/size-records`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wearerId: wearerId || undefined,
          orderNumber,
          orderItemId: selectedItem.id,
          productCode: selectedItem.product_code,
          productTitle: selectedItem.title,
          orderedSize: selectedItem.size,
          actualMadeSize: actualMadeSize.trim(),
          fitStatus,
          note: recordNote.trim(),
        }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setError(data?.error || "保存订单尺码记录失败。");
        return;
      }
      setActualMadeSize("");
      setRecordNote("");
      await fetchCustomer();
      setNotice("已为该客户新增本单尺码记录。");
    } catch {
      setError("网络请求失败，请稍后重试。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className={styles.modalBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label="管理客户资料"
      data-testid="order-customer-manager-modal"
    >
      <div className={`${styles.modalDialog} ${styles.modalDialogWide}`} style={{ maxWidth: 780 }}>
        <div className={styles.modalHead}>
          <h3>
            管理客户资料
            {detail?.customer ? (
              <span className={styles.mono} style={{ marginLeft: 8, fontSize: 12.5, fontWeight: 500, color: "#52637a" }}>
                {detail.customer.customer_code}
              </span>
            ) : null}
          </h3>
          <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={onClose} data-testid="close-customer-modal-btn">
            关闭
          </button>
        </div>

        <div className={styles.modalBody}>
          {loading ? (
            <p style={{ textAlign: "center", color: "#52637a", padding: 24 }}>正在读取客户资料…</p>
          ) : !detail ? (
            <div className={styles.alertError}>{error || "未找到客户档案。"}</div>
          ) : (
            <>
              <div style={{ display: "flex", gap: 6, marginBottom: 14 }}>
                <button
                  type="button"
                  className={`${styles.tabBtn}${tab === "profile" ? ` ${styles.tabBtnActive}` : ""}`}
                  onClick={() => setTab("profile")}
                  data-testid="crm-modal-tab-profile"
                >
                  基本资料与备注
                </button>
                <button
                  type="button"
                  className={`${styles.tabBtn}${tab === "size" ? ` ${styles.tabBtnActive}` : ""}`}
                  onClick={() => setTab("size")}
                  data-testid="crm-modal-tab-size"
                >
                  尺码档案与本单记录 ({detail.sizeRecords?.length || 0})
                </button>
              </div>

              {error ? <div role="alert" className={styles.alertError} style={{ marginBottom: 12 }}>{error}</div> : null}
              {notice ? <div role="status" className={styles.alertSuccess} style={{ marginBottom: 12 }} data-testid="crm-modal-notice">{notice}</div> : null}

              {tab === "profile" ? (
                <form onSubmit={(e) => void handleSaveProfile(e)} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ fontSize: 12, color: "#52637a", background: "#f5f8fd", padding: "8px 10px", borderRadius: 6 }}>
                    修改 CRM 客户档案与当前订单收货地址相互独立，不会覆盖历史订单快照。
                  </div>
                  <div className={styles.editGrid2}>
                    <label>
                      <span className={styles.fieldLabel}>客户姓名</span>
                      <input value={name} onChange={(e) => setName(e.target.value)} className={styles.inputField} data-testid="crm-edit-name" />
                    </label>
                    <label>
                      <span className={styles.fieldLabel}>昵称 / 备注称呼</span>
                      <input value={nickname} onChange={(e) => setNickname(e.target.value)} className={styles.inputField} data-testid="crm-edit-nickname" />
                    </label>
                    <label>
                      <span className={styles.fieldLabel}>WhatsApp</span>
                      <input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} className={styles.inputField} data-testid="crm-edit-whatsapp" />
                    </label>
                    <label>
                      <span className={styles.fieldLabel}>联系电话</span>
                      <input value={phone} onChange={(e) => setPhone(e.target.value)} className={styles.inputField} data-testid="crm-edit-phone" />
                    </label>
                    <label>
                      <span className={styles.fieldLabel}>邮箱</span>
                      <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={styles.inputField} data-testid="crm-edit-email" />
                    </label>
                    <label>
                      <span className={styles.fieldLabel}>客户类型</span>
                      <select value={customerType} onChange={(e) => setCustomerType(e.target.value)} className={styles.inputField}>
                        {CUSTOMER_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                    </label>
                  </div>
                  <label>
                    <span className={styles.fieldLabel}>客户长期备注</span>
                    <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} className={styles.textareaField} data-testid="crm-edit-note" />
                  </label>
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`} disabled={saving} data-testid="crm-save-profile-btn">
                      {saving ? "正在保存…" : "保存客户资料"}
                    </button>
                  </div>
                </form>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                  <form onSubmit={(e) => void handleSaveSizeProfile(e)} className={styles.editSection} style={{ marginBottom: 0 }}>
                    <h4 className={styles.editSectionTitle}>穿着者基础尺码档案（{detail.wearers?.[0]?.label || "本人"}）</h4>
                    <div className={styles.editGrid3}>
                      <label>
                        <span className={styles.fieldLabel}>身高 (cm)</span>
                        <input type="number" step="0.5" value={heightCm} onChange={(e) => setHeightCm(e.target.value)} className={styles.inputField} data-testid="crm-size-height" />
                      </label>
                      <label>
                        <span className={styles.fieldLabel}>体重 (kg)</span>
                        <input type="number" step="0.5" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} className={styles.inputField} data-testid="crm-size-weight" />
                      </label>
                      <label>
                        <span className={styles.fieldLabel}>版型偏好</span>
                        <select value={fitPreference} onChange={(e) => setFitPreference(e.target.value)} className={styles.inputField}>
                          {FIT_PREFERENCES.map((f) => <option key={f} value={f}>{f}</option>)}
                        </select>
                      </label>
                      <label>
                        <span className={styles.fieldLabel}>常规尺码</span>
                        <input value={usualSize} onChange={(e) => setUsualSize(e.target.value)} placeholder="如 L / XL" className={styles.inputField} data-testid="crm-size-usual" />
                      </label>
                      <label>
                        <span className={styles.fieldLabel}>上衣参考尺码</span>
                        <input value={upperRefSize} onChange={(e) => setUpperRefSize(e.target.value)} placeholder="如 L" className={styles.inputField} />
                      </label>
                      <label>
                        <span className={styles.fieldLabel}>裤装参考尺码</span>
                        <input value={trouserRefSize} onChange={(e) => setTrouserRefSize(e.target.value)} placeholder="如 W32" className={styles.inputField} />
                      </label>
                    </div>
                    <label style={{ display: "block", marginTop: 10 }}>
                      <span className={styles.fieldLabel}>尺码补充说明</span>
                      <input value={sizeNote} onChange={(e) => setSizeNote(e.target.value)} placeholder="如肩宽偏宽、喜欢宽松落肩" className={styles.inputField} />
                    </label>
                    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
                      <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`} disabled={saving} data-testid="crm-save-size-btn">
                        {saving ? "正在保存…" : "保存尺码档案"}
                      </button>
                    </div>
                  </form>

                  <form onSubmit={(e) => void handleAddSizeRecord(e)} className={styles.editSection} style={{ marginBottom: 0 }}>
                    <h4 className={styles.editSectionTitle}>登记本单商品尺码记录</h4>
                    <div className={styles.editGrid3}>
                      <label>
                        <span className={styles.fieldLabel}>本单商品</span>
                        <select value={recordItemId} onChange={(e) => setRecordItemId(e.target.value)} className={styles.inputField}>
                          {orderItems.map((item) => (
                            <option key={item.id} value={String(item.id)}>
                              {item.product_code} · 下单 {item.size}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span className={styles.fieldLabel}>实际制作 / 建议尺码</span>
                        <input value={actualMadeSize} onChange={(e) => setActualMadeSize(e.target.value)} placeholder="如 L" className={styles.inputField} data-testid="crm-record-made-size" />
                      </label>
                      <label>
                        <span className={styles.fieldLabel}>试穿反馈</span>
                        <select value={fitStatus} onChange={(e) => setFitStatus(e.target.value)} className={styles.inputField}>
                          {FIT_RESULTS.map((r) => <option key={r} value={r}>{r}</option>)}
                        </select>
                      </label>
                    </div>
                    <label style={{ display: "block", marginTop: 10 }}>
                      <span className={styles.fieldLabel}>记录备注</span>
                      <input value={recordNote} onChange={(e) => setRecordNote(e.target.value)} placeholder="选填" className={styles.inputField} />
                    </label>
                    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 10 }}>
                      <button type="submit" className={styles.btn} disabled={saving} data-testid="crm-add-size-record-btn">
                        添加本单尺码记录
                      </button>
                    </div>
                  </form>

                  {detail.sizeRecords?.length ? (
                    <div>
                      <h4 className={styles.editSectionTitle}>历史尺码记录（{detail.sizeRecords.length}）</h4>
                      <div className={styles.auditList}>
                        {detail.sizeRecords.slice(0, 10).map((rec) => (
                          <div key={rec.id} className={styles.auditItem}>
                            <div className={styles.auditItemHead}>
                              <strong>{rec.product_title_snapshot || rec.product_code}</strong>
                              <span style={{ color: "#52637a" }}>{rec.order_number || "—"}</span>
                            </div>
                            <div style={{ color: "#354963" }}>
                              下单尺码：{rec.ordered_size || "—"} · 实际尺码：{rec.actual_made_size || "—"} · 反馈：{rec.fit_status}
                            </div>
                            {rec.note ? <div style={{ color: "#52637a", marginTop: 2 }}>{rec.note}</div> : null}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </>
          )}
        </div>

        <div className={styles.modalFoot}>
          <button type="button" className={styles.btn} onClick={onClose}>
            返回当前订单
          </button>
        </div>
      </div>
    </div>
  );
}
