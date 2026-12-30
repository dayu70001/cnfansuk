"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./CustomerCRM.module.css";
import { checkoutCountries } from "@/lib/checkoutCountries";

type Customer = { id: string; customer_code: string; name: string; nickname: string; whatsapp_raw: string; email: string; phone: string; country_name: string; country_code: string; customer_type: string; note: string; is_archived: number; linked_order_count: number; paid_order_count: number; recent_order_at: string | null; updated_at: string; height_cm?: number | null; weight_kg?: number | null; upper_reference_size?: string | null; trouser_reference_size?: string | null; tags?: string };
type Address = { id: string; label: string; recipient_name: string; phone: string; address_line1: string; address_line2: string; city: string; county: string; postcode: string; country_code: string; country_name: string; is_default: number };
type Wearer = { id: string; label: string; is_default: number; height_cm: number | null; weight_kg: number | null; body_chest_cm: number | null; upper_pit_to_pit_cm: number | null; trouser_waist_flat_cm: number | null; trouser_inseam_cm: number | null; fit_preference: string | null; version_number: number | null };
type CustomerDetail = { customer: Customer; addresses: Address[]; wearers: Wearer[]; sizeHistory: Array<Record<string, unknown> & { id: string; wearer_label: string; version_number: number; is_current: number; created_at: string }>; sizeRecords: Array<Record<string, unknown> & { id: string; product_code: string; product_title_snapshot: string; product_type: string; order_number: string; ordered_size: string; actual_made_size: string; actual_shipped_size: string; actual_measurements_json?: string; wearer_size_snapshot_json?: string; fit_status: string; feedback: string; received_confirmed: number; fit_confirmed: number; created_at: string }>; communications: Array<{ id: string; kind: string; body: string; order_number: string; product_code: string; occurred_at: string }>; manualTransactions: Array<{ id: string; source: string; external_reference: string | null; description: string; occurred_at: string; confirmed_actual_trade: number; note: string }>; orders: Array<{ order_number: string; created_at: string; status: string; currency: string; final_total: number; total: number; item_count: number; item_summary: string; relationship_status: string }>; stats: { order_count: number; paid_order_count: number; recent_order_at: string | null }; tags: string[]; media: Array<{ id: string; display_name: string; visibility: string }> };
type OrderPreview = { order_number: string; created_at: string; status: string; currency: string; total: number; customer_name: string; items: Array<{ id: number; title: string; product_code: string; size: string; color: string | null; quantity: number }> };
type ImportPreview = { order: OrderPreview & { email: string; phone: string; whatsapp: string; country_name: string; country_code: string; address_line1: string; address_line2: string; city: string; county: string; postcode: string }; possibleMatches: Customer[]; linkedCustomer: Customer | null };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/admin/customers${path}`, { ...init, cache: "no-store", credentials: "same-origin", headers: { "Content-Type": "application/json", ...init?.headers } });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : `请求失败（${response.status}）`);
  return data as T;
}
function formObject(form: HTMLFormElement) {
  const values: Record<string, FormDataEntryValue | boolean> = Object.fromEntries(new FormData(form).entries());
  form.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name]').forEach((input) => { values[input.name] = input.checked; });
  return values;
}
function numeric(raw: Record<string, FormDataEntryValue | boolean>, key: string, factor = 1): number | null {
  const value = raw[key];
  if (typeof value === "boolean" || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed * factor : null;
}
function intakeFromForm(form: HTMLFormElement) {
  const raw = formObject(form);
  const sizeFactor = raw.sizeUnit === "inch" ? 2.54 : 1;
  const hasHeight = raw.heightUnit === "ftin" ? raw.heightFt !== "" || raw.heightIn !== "" : raw.height !== "";
  const heightCm = !hasHeight ? null : raw.heightUnit === "ftin"
    ? ((numeric(raw, "heightFt") || 0) * 12 + (numeric(raw, "heightIn") || 0)) * 2.54 : numeric(raw, "height");
  const hasWeight = raw.weightUnit === "stone_lb" ? raw.weightStone !== "" || raw.weightStoneLb !== "" : raw.weight !== "";
  const weightKg = !hasWeight ? null : raw.weightUnit === "stone_lb"
    ? ((numeric(raw, "weightStone") || 0) * 14 + (numeric(raw, "weightStoneLb") || 0)) * 0.45359237
    : numeric(raw, "weight", raw.weightUnit === "lb" ? 0.45359237 : 1);
  const measure = (key: string) => numeric(raw, key, sizeFactor);
  const itemMeasure = (key: string) => numeric(raw, key, raw.itemMeasureUnit === "inch" ? 2.54 : 1);
  const customMeasurements = raw.customMeasurementLabel && raw.customMeasurementValue
    ? [{ label: String(raw.customMeasurementLabel), value: String(raw.customMeasurementValue), unit: raw.sizeUnit === "inch" ? "inch" : "cm" }] : [];
  return {
    name: raw.name, nickname: raw.nickname, whatsappRaw: phoneWithCallingCode(raw.whatsappRaw, raw.countryCode), email: raw.email, phone: phoneWithCallingCode(raw.phone, raw.countryCode),
    countryCode: normalizeCountryCode(raw.countryCode), countryName: raw.countryName, note: raw.note, source: raw.source,
    address: { label: raw.addressLabel || "收货地址", recipientName: raw.recipientName, phone: phoneWithCallingCode(raw.addressPhone, raw.countryCode),
      addressLine1: raw.addressLine1, addressLine2: raw.addressLine2, city: raw.city, county: raw.county,
      postcode: raw.postcode, countryCode: normalizeCountryCode(raw.addressCountryCode || raw.countryCode),
      countryName: raw.addressCountryName || raw.countryName, isDefault: raw.addressIsDefault !== false },
    wearer: { label: raw.wearerLabel || "本人", relationship: raw.wearerRelationship,
      isDefault: raw.wearerIsDefault !== false, note: raw.wearerNote },
    sizeProfile: { heightCm, weightKg, bodyChestCm: measure("bodyChest"), bodyWaistCm: measure("bodyWaist"), bodyHipCm: measure("bodyHip"),
      upperPitToPitCm: measure("upperPit"), upperLengthCm: measure("upperLength"), upperShoulderCm: measure("upperShoulder"),
      upperSleeveCm: measure("upperSleeve"), upperHemCm: measure("upperHem"), upperReferenceSize: raw.upperReferenceSize,
      trouserWaistFlatCm: measure("trouserWaist"), trouserHipFlatCm: measure("trouserHip"), trouserOutseamCm: measure("trouserOutseam"),
      trouserInseamCm: measure("trouserInseam"), trouserThighCm: measure("trouserThigh"), trouserRiseCm: measure("trouserRise"),
      trouserHemCm: measure("trouserHem"), trouserReferenceSize: raw.trouserReferenceSize, fitPreference: raw.fitPreference,
      trouserFitPreference: raw.trouserFitPreference, usualSize: raw.usualSize, upperType: raw.upperType,
      measurementMethod: raw.measurementMethod, inputNotes: raw.measurementNotes, note: raw.sizeNote,
      customMeasurements, sourceValues: { height: raw.height, heightFt: raw.heightFt, heightIn: raw.heightIn, heightUnit: raw.heightUnit,
        weight: raw.weight, weightStone: raw.weightStone, weightStoneLb: raw.weightStoneLb, weightUnit: raw.weightUnit,
        bodyChest: raw.bodyChest, bodyWaist: raw.bodyWaist, bodyHip: raw.bodyHip, upperPit: raw.upperPit,
        upperLength: raw.upperLength, upperShoulder: raw.upperShoulder, upperSleeve: raw.upperSleeve, upperHem: raw.upperHem,
        trouserWaist: raw.trouserWaist, trouserHip: raw.trouserHip, trouserOutseam: raw.trouserOutseam,
        trouserInseam: raw.trouserInseam, trouserThigh: raw.trouserThigh, trouserRise: raw.trouserRise,
        trouserHem: raw.trouserHem, sizeUnit: raw.sizeUnit, heightCm, weightKg } },
    manualTrade: raw.manualTradeDescription ? { description: raw.manualTradeDescription, occurredAt: raw.manualTradeDate,
      externalReference: raw.manualTradeReference, confirmedActualTrade: raw.manualTradeConfirmed === true, note: raw.manualTradeNote } : undefined,
    orderSizeRecord: { orderItemId: Number(raw.orderItemId) || 0, actualMadeSize: raw.actualMadeSize, actualShippedSize: raw.actualShippedSize,
      wearerLabel: raw.wearerLabel || "本人", receivedConfirmed: raw.receivedConfirmed === true,
      actualMeasurements: Object.fromEntries([["chest_width_cm","itemChest"],["length_cm","itemLength"],["shoulder_cm","itemShoulder"],["sleeve_cm","itemSleeve"],
        ["waist_width_cm","itemWaist"],["hip_width_cm","itemHip"],["outseam_cm","itemOutseam"],["inseam_cm","itemInseam"],
        ["thigh_width_cm","itemThigh"],["rise_cm","itemRise"],["hem_width_cm","itemHem"]].map(([key, field]) => [key, itemMeasure(field)])),
      measurementUnit: raw.itemMeasureUnit === "inch" ? "inch" : "cm", actualMakeNotes: raw.actualMakeNotes },
  };
}
function addCallingCode(form: HTMLFormElement, fieldName: string, countryCode: string) {
  const input = form.elements.namedItem(fieldName) as HTMLInputElement | null;
  const prefix = COUNTRY_CALLING_CODES[countryCode];
  if (!input || !prefix || !input.value.trim() || input.value.trim().startsWith("+")) return;
  const digits = input.value.replace(/\D/g, "").replace(/^0+/, "");
  if (digits) input.value = `+${digits.startsWith(prefix) ? digits : prefix + digits}`;
}
function normalizeCountryCode(value: unknown) {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  return checkoutCountries.find((item) => item.code === code || item.alpha3 === code)?.code || code.slice(0, 3);
}
function phoneWithCallingCode(value: unknown, countryCode: unknown) {
  const phone = typeof value === "string" ? value.trim() : "";
  const prefix = COUNTRY_CALLING_CODES[normalizeCountryCode(countryCode)];
  if (!phone || !prefix || phone.startsWith("+")) return phone;
  const digits = phone.replace(/\D/g, "").replace(/^0+/, "");
  return digits ? `+${digits.startsWith(prefix) ? digits : prefix + digits}` : phone;
}
function CountryFields({ countryCode = "", countryName = "" }: { countryCode?: string; countryName?: string }) {
  const initialCode = normalizeCountryCode(countryCode);
  return <>
    <label>国家（自动国家代码）<select name="countryCode" defaultValue={initialCode} onChange={(event) => {
      const form = event.currentTarget.form;
      const selected = checkoutCountries.find((item) => item.code === event.currentTarget.value);
      if (!form || !selected) return;
      for (const field of ["countryName", "addressCountryName"]) {
        const target = form.elements.namedItem(field) as HTMLInputElement | null;
        if (target) target.value = selected.name;
      }
      const addressCode = form.elements.namedItem("addressCountryCode") as HTMLInputElement | null;
      if (addressCode) addressCode.value = selected.code;
      for (const field of ["whatsappRaw", "phone", "addressPhone"]) addCallingCode(form, field, selected.code);
    }}><option value="">选择国家</option>{checkoutCountries.map((item) => <option value={item.code} key={item.code}>{item.name} (+{COUNTRY_CALLING_CODES[item.code] || "—"})</option>)}</select></label>
    <input type="hidden" name="countryName" defaultValue={countryName} /><input type="hidden" name="addressCountryCode" defaultValue={initialCode} /><input type="hidden" name="addressCountryName" defaultValue={countryName} />
  </>;
}
function CustomerIntakeFields({ order }: { order?: ImportPreview["order"] }) {
  return <>
    <section className={styles.section}><h3>基础资料</h3><div className={styles.formGrid}>
      <label>姓名<input name="name" defaultValue={order?.customer_name || ""} /></label><label>昵称或称呼<input name="nickname" /></label>
      <label>WhatsApp<input name="whatsappRaw" defaultValue={order?.whatsapp || ""} placeholder="可在输入后自动补国家区号" onBlur={(event) => { const form = event.currentTarget.form; const code = (form?.elements.namedItem("countryCode") as HTMLSelectElement | null)?.value || ""; if (form) addCallingCode(form, "whatsappRaw", code); }} /></label>
      <label>Email<input name="email" type="email" defaultValue={order?.email || ""} /></label>
      <label>联系电话<input name="phone" defaultValue={order?.phone || ""} onBlur={(event) => { const form = event.currentTarget.form; const code = (form?.elements.namedItem("countryCode") as HTMLSelectElement | null)?.value || ""; if (form) addCallingCode(form, "phone", code); }} /></label>
      <CountryFields countryCode={order?.country_code || ""} countryName={order?.country_name || ""} />
      <label className={styles.wide}>客户备注<textarea name="note" rows={2} /></label>
    </div></section>
    <section className={styles.section}><h3>收货地址</h3><p className={styles.muted}>可留空不确定的字段；地址保存为客户当前地址，不会覆盖订单原始地址。</p><div className={styles.formGrid}>
      <label>地址名称<input name="addressLabel" defaultValue={order ? "订单收货地址" : ""} /></label><label>收件人<input name="recipientName" defaultValue={order?.customer_name || ""} /></label>
      <label>地址电话<input name="addressPhone" defaultValue={order?.phone || ""} /></label><label>Address Line 1<input name="addressLine1" defaultValue={order?.address_line1 || ""} /></label>
      <label>Address Line 2<input name="addressLine2" defaultValue={order?.address_line2 || ""} /></label><label>城市<input name="city" defaultValue={order?.city || ""} /></label>
      <label>郡 / 省 / 州<input name="county" defaultValue={order?.county || ""} /></label><label>邮编<input name="postcode" defaultValue={order?.postcode || ""} /></label>
      <label className={styles.checkbox}><input name="addressIsDefault" type="checkbox" defaultChecked />设为默认地址</label>
    </div></section>
    <section className={styles.section}><h3>穿着者与尺码资料</h3><p className={styles.muted}>身体胸围、腰围、臀围是身体围度；衣物尺寸按衣服或裤子自然平铺后测量。所有未知值留空，不从订单尺码推算。</p>
      <div className={styles.measurementGuides}>
        <article><b>上衣平铺测量</b><svg viewBox="0 0 240 170" role="img" aria-label="上衣平铺测量示意：胸宽横量腋下，衣长从肩部到下摆，肩宽从肩缝到肩缝，袖长从肩缝到袖口，下摆宽横量下摆">
          <defs><marker id="crm-shirt-arrow" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z" fill="currentColor" /></marker></defs>
          <path d="M77 24 96 14h48l19 10 32 30-22 20-16-14v86H83V60L67 74 45 54z" fill="#f7f5ef" stroke="currentColor" strokeWidth="2" />
          <path d="M83 64h74" stroke="#315b49" strokeWidth="2" markerStart="url(#crm-shirt-arrow)" markerEnd="url(#crm-shirt-arrow)" />
          <path d="M174 36v96" stroke="#315b49" strokeWidth="2" markerStart="url(#crm-shirt-arrow)" markerEnd="url(#crm-shirt-arrow)" />
          <path d="M98 18h44" stroke="#315b49" strokeWidth="2" markerStart="url(#crm-shirt-arrow)" markerEnd="url(#crm-shirt-arrow)" />
        </svg><small>胸宽：腋下横量；衣长：肩部至下摆；肩宽：两肩缝；袖长：肩缝至袖口；下摆宽：下摆横量。</small></article>
        <article><b>裤子平铺测量</b><svg viewBox="0 0 240 170" role="img" aria-label="裤子平铺测量示意：腰宽横量腰头，臀宽横量臀部，外长沿侧缝，内长从裆缝至裤脚，大腿宽横量裆下，前裆从腰头至裆缝，裤脚宽横量裤口">
          <defs><marker id="crm-pants-arrow" markerWidth="7" markerHeight="7" refX="3.5" refY="3.5" orient="auto-start-reverse"><path d="M0,0 L7,3.5 L0,7 Z" fill="currentColor" /></marker></defs>
          <path d="M70 18h100v25l-10 111h-35l-5-75-5 75H80L70 43z" fill="#f7f5ef" stroke="currentColor" strokeWidth="2" />
          <path d="M78 29h84" stroke="#315b49" strokeWidth="2" markerStart="url(#crm-pants-arrow)" markerEnd="url(#crm-pants-arrow)" />
          <path d="M78 49h84" stroke="#315b49" strokeWidth="2" markerStart="url(#crm-pants-arrow)" markerEnd="url(#crm-pants-arrow)" />
          <path d="M174 25v105" stroke="#315b49" strokeWidth="2" markerStart="url(#crm-pants-arrow)" markerEnd="url(#crm-pants-arrow)" />
          <path d="M123 91v54" stroke="#315b49" strokeWidth="2" markerStart="url(#crm-pants-arrow)" markerEnd="url(#crm-pants-arrow)" />
        </svg><small>腰宽、臀宽、大腿宽和裤脚宽均横量；外长沿侧缝，内长从裆缝到裤脚，前裆从腰头到裆缝。</small></article>
      </div><div className={styles.formGrid}>
      <label>穿着者名称<input name="wearerLabel" defaultValue="本人" /></label><label>与客户关系<input name="wearerRelationship" placeholder="本人 / 配偶 / 家人" /></label>
      <label>身高单位<select name="heightUnit"><option value="cm">cm</option><option value="ftin">ft + in</option></select></label><label>身高<input name="height" type="number" min="30" max="260" step="any" /></label>
      <label>身高 ft<input name="heightFt" type="number" min="0" max="8" step="1" /></label><label>身高 in<input name="heightIn" type="number" min="0" max="11.99" step="any" /></label>
      <label>体重<input name="weight" type="number" min="2" max="900" step="any" /></label><label>体重单位<select name="weightUnit"><option value="kg">kg</option><option value="lb">lbs</option><option value="stone_lb">stone + lb</option></select></label>
      <label>体重 stone<input name="weightStone" type="number" min="0" step="1" /></label><label>体重 lb<input name="weightStoneLb" type="number" min="0" step="any" /></label>
      <label>围度及平铺尺寸单位<select name="sizeUnit"><option value="cm">cm</option><option value="inch">inch</option></select></label><label>身体胸围<input name="bodyChest" type="number" min="0" step="any" /></label>
      <label>身体腰围<input name="bodyWaist" type="number" min="0" step="any" /></label><label>身体臀围<input name="bodyHip" type="number" min="0" step="any" /></label>
      <label>上衣平铺胸宽<input name="upperPit" type="number" min="0" step="any" /></label><label>上衣衣长<input name="upperLength" type="number" min="0" step="any" /></label>
      <label>上衣肩宽<input name="upperShoulder" type="number" min="0" step="any" /></label><label>上衣袖长<input name="upperSleeve" type="number" min="0" step="any" /></label>
      <label>上衣下摆宽<input name="upperHem" type="number" min="0" step="any" /></label><label>上衣参考尺码<input name="upperReferenceSize" /></label>
      <label>裤子平铺腰宽<input name="trouserWaist" type="number" min="0" step="any" /></label><label>裤子平铺臀宽<input name="trouserHip" type="number" min="0" step="any" /></label>
      <label>裤子外长<input name="trouserOutseam" type="number" min="0" step="any" /></label><label>裤子内长<input name="trouserInseam" type="number" min="0" step="any" /></label>
      <label>裤子大腿宽<input name="trouserThigh" type="number" min="0" step="any" /></label><label>裤子前裆<input name="trouserRise" type="number" min="0" step="any" /></label>
      <label>裤脚宽<input name="trouserHem" type="number" min="0" step="any" /></label><label>裤子参考尺码<input name="trouserReferenceSize" /></label>
      <label>上衣合身偏好<select name="fitPreference"><option>未确认</option><option>修身</option><option>正常</option><option>宽松</option><option>Oversized</option><option>Baggy</option></select></label>
      <label>裤子版型偏好<input name="trouserFitPreference" /></label><label>常穿尺码<input name="usualSize" /></label><label>上衣类型<input name="upperType" placeholder="如 T-shirt / Jacket" /></label>
      <label>测量方法<input name="measurementMethod" placeholder="如衣物平铺测量 / 身体软尺测量" /></label>
      <label>自定义测量部位<input name="customMeasurementLabel" placeholder="部位名称，可留空" /></label><label>自定义测量数值<input name="customMeasurementValue" /></label>
      <label className={styles.wide}>尺码备注<textarea name="measurementNotes" rows={2} /></label>
    </div></section>
    {order && <section className={styles.section}><h3>订单商品尺码记录</h3><p className={styles.muted}>原订单尺码只读。制作及发货尺码未知时留空，不会用原订单尺码代替；这里的实测字段是该件商品本身的实际尺寸。</p><div className={styles.formGrid}>
      <label className={styles.wide}>订单商品<select name="orderItemId" defaultValue={order.items.length === 1 ? String(order.items[0].id) : "0"}><option value="0">只关联订单，不建立单商品尺码记录</option>{order.items.map((item) => <option value={item.id} key={item.id}>{item.title} · {item.product_code} · 原订单尺码 {item.size} × {item.quantity}</option>)}</select></label>
      <label>实际制作尺码<input name="actualMadeSize" /></label><label>实际发货尺码<input name="actualShippedSize" /></label>
      <label>商品实测胸宽<input name="itemChest" type="number" min="0" step="any" /></label><label>商品实测衣长<input name="itemLength" type="number" min="0" step="any" /></label>
      <label>商品实测肩宽<input name="itemShoulder" type="number" min="0" step="any" /></label><label>商品实测袖长<input name="itemSleeve" type="number" min="0" step="any" /></label>
      <label>商品实测腰宽<input name="itemWaist" type="number" min="0" step="any" /></label><label>商品实测臀宽<input name="itemHip" type="number" min="0" step="any" /></label>
      <label>商品实测裤外长<input name="itemOutseam" type="number" min="0" step="any" /></label><label>商品实测裤内长<input name="itemInseam" type="number" min="0" step="any" /></label>
      <label>商品实测大腿宽<input name="itemThigh" type="number" min="0" step="any" /></label><label>商品实测前裆<input name="itemRise" type="number" min="0" step="any" /></label>
      <label>商品实测裤脚宽<input name="itemHem" type="number" min="0" step="any" /></label>
      <label>商品尺寸单位<select name="itemMeasureUnit"><option value="cm">cm</option><option value="inch">inch</option></select></label>
      <label className={styles.wide}>实际制作要求<textarea name="actualMakeNotes" rows={2} /></label>
      <label className={styles.checkbox}><input name="receivedConfirmed" type="checkbox" />客户已确认收到</label>
    </div></section>}
    <section className={styles.section}><h3>手工历史交易（可选）</h3><p className={styles.muted}>只有勾选“确认已完成实际交易”后，该条 WhatsApp 记录才计入交易次数。</p><div className={styles.formGrid}>
      <label>交易日期<input name="manualTradeDate" type="date" /></label><label>WhatsApp交易编号（可选）<input name="manualTradeReference" /></label>
      <label className={styles.wide}>交易说明<textarea name="manualTradeDescription" rows={2} placeholder="仅记录已实际完成的交易" /></label>
      <label className={styles.checkbox}><input name="manualTradeConfirmed" type="checkbox" />我确认这是已实际完成的交易</label>
      <label className={styles.wide}>内部备注<textarea name="manualTradeNote" rows={2} /></label>
    </div></section>
  </>;
}
function dateText(value?: string | null) { return value ? new Date(value).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" }) : "—"; }
const COUNTRY_CALLING_CODES: Record<string, string> = { AT:"43",BE:"32",BG:"359",HR:"385",CY:"357",CZ:"420",DK:"45",EE:"372",FI:"358",FR:"33",DE:"49",GR:"30",HU:"36",IE:"353",IT:"39",LV:"371",LT:"370",LU:"352",MT:"356",MC:"377",NL:"31",NO:"47",PL:"48",PT:"351",RO:"40",SK:"421",SI:"386",ES:"34",SE:"46",CH:"41",GB:"44",US:"1",CA:"1",AU:"61",NZ:"64",CN:"86",HK:"852",MO:"853",TW:"886",SG:"65",MY:"60",TH:"66",VN:"84",JP:"81",KR:"82",IN:"91",ID:"62",PH:"63",AE:"971",SA:"966",TR:"90",BR:"55",MX:"52",ZA:"27",IL:"972",IS:"354",LI:"423",AD:"376",SM:"378",VA:"39",GI:"350" };
function fitLabel(customer: Customer) { const count = Number(customer.paid_order_count || 0); return count ? `${count} 笔真实交易${count > 1 ? " · 复购" : ""}` : "尚无已确认交易"; }
function snapshotMeasurements(value?: string) {
  if (!value) return "";
  try {
    const data = JSON.parse(value) as Record<string, unknown>;
    return Object.entries(data).filter(([, item]) => typeof item === "number").map(([key, item]) => `${key.replaceAll("_cm", "").replaceAll("_", " ")} ${item} cm`).join(" · ");
  } catch { return ""; }
}

export function CustomerCRM() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [stats, setStats] = useState<Record<string, number>>({});
  const [query, setQuery] = useState("");
  const [country, setCountry] = useState("");
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCustomers, setTotalCustomers] = useState(0);
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [orderQuery, setOrderQuery] = useState("");
  const [orderPreview, setOrderPreview] = useState<OrderPreview | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importNumber, setImportNumber] = useState("");
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);

  const loadList = useCallback(async (opts?: { pageOverride?: number; forceStats?: boolean }) => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    const targetPage = opts?.pageOverride ?? page;
    try {
      const params = new URLSearchParams({ q: query.trim(), page: String(targetPage), limit: "30" });
      if (country) params.set("country", country);
      if (archived) params.set("archived", "1");
      if (!opts?.forceStats && targetPage > 1) params.set("skipStats", "1");
      const result = await api<{ customers: Customer[]; stats?: Record<string, number> | null; pagination?: { page: number; total: number; pages: number } }>(`?${params}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setCustomers(result.customers);
      if (result.stats) setStats(result.stats);
      if (result.pagination) {
        setTotalPages(Math.max(1, Number(result.pagination.pages || 1)));
        setTotalCustomers(Number(result.pagination.total || 0));
      }
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
      setNotice(error instanceof Error ? error.message : "读取客户列表失败。");
    }
  }, [query, country, archived, page]);
  const loadDetail = useCallback(async (customerId: string) => {
    detailAbortRef.current?.abort();
    if (!customerId) { setDetail(null); return; }
    const controller = new AbortController();
    detailAbortRef.current = controller;
    try {
      const result = await api<CustomerDetail>(`/${encodeURIComponent(customerId)}`, { signal: controller.signal });
      if (!controller.signal.aborted) setDetail(result);
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return;
      setNotice(error instanceof Error ? error.message : "读取客户档案失败。");
    }
  }, []);
  useEffect(() => {
    const delay = query.trim() || country.trim() ? 250 : 0;
    const timer = window.setTimeout(() => { void loadList(); }, delay);
    return () => {
      window.clearTimeout(timer);
      listAbortRef.current?.abort();
    };
  }, [loadList, query, country]);
  useEffect(() => {
    const timer = window.setTimeout(() => { void loadDetail(selected); }, 0);
    return () => {
      window.clearTimeout(timer);
      detailAbortRef.current?.abort();
    };
  }, [selected, loadDetail]);
  useEffect(() => { const timer = window.setTimeout(() => { const initial = new URLSearchParams(window.location.search).get("customer"); if (initial) setSelected(initial); }, 0); return () => window.clearTimeout(timer); }, []);

  async function submitCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setNotice("");
    try { const result = await api<{ customer: Customer }>("", { method: "POST", body: JSON.stringify(intakeFromForm(event.currentTarget)) }); setSelected(result.customer.id); setShowCreate(false); await loadList(); setNotice("客户与已填写的地址、穿着者及尺码资料已一次保存。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "创建失败。"); }
    finally { setBusy(false); }
  }
  async function submitImportCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!importPreview) return;
    if (importPreview.linkedCustomer) { setNotice("此订单已有关联客户，请打开已有档案；不会重复创建。"); return; }
    const form = event.currentTarget;
    const confirmedIndependent = new FormData(form).get("confirmIndependent") === "on";
    if (importPreview.possibleMatches.length && !confirmedIndependent) { setNotice("请先选择已有档案，或勾选确认后再独立创建。"); return; }
    setBusy(true); setNotice("");
    try {
      const result = await api<{ customer: Customer }>("/from-order", { method: "POST", body: JSON.stringify({
        ...intakeFromForm(form), orderNumber: importPreview.order.order_number, confirmNew: confirmedIndependent || importPreview.possibleMatches.length === 0,
      }) });
      setSelected(result.customer.id); setShowImport(false); setImportPreview(null); setImportNumber(""); await loadList();
      setNotice("客户、地址、穿着者尺码资料与真实订单快照已一次保存；原订单尺码保持只读。");
    } catch (error) { setNotice(error instanceof Error ? error.message : "订单客户资料保存失败；已填写内容仍保留在表单中。"); }
    finally { setBusy(false); }
  }
  async function submitUpdate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!detail) return; setBusy(true); setNotice("");
    try { const values = formObject(event.currentTarget); const tags = String(values.tags || "").split(/[，,、\n]/).map((item) => item.trim()).filter(Boolean); delete values.tags; await api(`/${detail.customer.id}`, { method: "PATCH", body: JSON.stringify({ ...values, tags }) }); await loadDetail(detail.customer.id); await loadList(); setNotice("客户资料已保存。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "保存失败。"); }
    finally { setBusy(false); }
  }
  async function addAddress(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!detail) return; setBusy(true);
    try { await api(`/${detail.customer.id}/addresses`, { method: "POST", body: JSON.stringify(formObject(event.currentTarget)) }); event.currentTarget.reset(); await loadDetail(detail.customer.id); setNotice("收货地址已保存。若未勾选默认地址，不会更改现有默认地址。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "地址保存失败。"); }
    finally { setBusy(false); }
  }
  async function addWearer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!detail) return; setBusy(true);
    try { await api(`/${detail.customer.id}/wearers`, { method: "POST", body: JSON.stringify(formObject(event.currentTarget)) }); event.currentTarget.reset(); await loadDetail(detail.customer.id); setNotice("穿着者档案已添加。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "档案创建失败。"); }
    finally { setBusy(false); }
  }
  async function addSizeProfile(event: React.FormEvent<HTMLFormElement>, wearerId: string) {
    event.preventDefault(); if (!detail) return; const raw = formObject(event.currentTarget);
    const input = raw.sizeUnit === "inch" ? "inch" : "cm";
    const weightUnit = raw.weightUnit === "lb" ? "lb" : raw.weightUnit === "stone_lb" ? "stone_lb" : "kg";
    const toCm = (v: FormDataEntryValue | boolean | undefined) => v === undefined || v === "" || typeof v === "boolean" ? null : Number(v) * (input === "inch" ? 2.54 : 1);
    const toKg = (v: FormDataEntryValue | boolean | undefined) => v === undefined || v === "" || typeof v === "boolean" ? null : Number(v) * (weightUnit === "lb" ? 0.45359237 : 1);
    const weightKg = weightUnit === "stone_lb" ? (raw.weightStone === "" && raw.weightStoneLb === "" ? null : (Number(raw.weightStone || 0) * 14 + Number(raw.weightStoneLb || 0)) * 0.45359237) : toKg(raw.weight);
    const heightCm = raw.heightUnit === "ftin" ? (raw.heightFt === "" && raw.heightIn === "" ? null : ((Number(raw.heightFt || 0) * 12 + Number(raw.heightIn || 0)) * 2.54)) : toCm(raw.height);
    const payload = { heightCm, weightKg,
      bodyChestCm: toCm(raw.bodyChest), bodyWaistCm: toCm(raw.bodyWaist), bodyHipCm: toCm(raw.bodyHip), usualSize: raw.usualSize,
      fitPreference: raw.fitPreference, upperPitToPitCm: toCm(raw.upperPit), upperLengthCm: toCm(raw.upperLength), upperShoulderCm: toCm(raw.upperShoulder), upperSleeveCm: toCm(raw.upperSleeve), upperHemCm: toCm(raw.upperHem),
      trouserWaistFlatCm: toCm(raw.trouserWaist), trouserHipFlatCm: toCm(raw.trouserHip), trouserOutseamCm: toCm(raw.trouserOutseam), trouserInseamCm: toCm(raw.trouserInseam), trouserThighCm: toCm(raw.trouserThigh), trouserRiseCm: toCm(raw.trouserRise), trouserHemCm: toCm(raw.trouserHem),
      upperType: raw.upperType, upperReferenceSize: raw.upperReferenceSize, trouserFitPreference: raw.trouserFitPreference, trouserReferenceSize: raw.trouserReferenceSize,
      measurementMethod: raw.measurementMethod, customMeasurements: raw.customMeasurementLabel && raw.customMeasurementValue ? [{ label: String(raw.customMeasurementLabel), value: String(raw.customMeasurementValue), unit: input }] : [],
      inputNotes: raw.inputNotes, note: raw.note,
      sourceValues: { ...raw, sizeUnit: input, weightUnit, height: raw.heightUnit === "ftin" ? `${raw.heightFt || 0}ft ${raw.heightIn || 0}in` : raw.height } };
    setBusy(true);
    try { await api(`/${detail.customer.id}/wearers/${wearerId}/size-profiles`, { method: "POST", body: JSON.stringify(payload) }); await loadDetail(detail.customer.id); setNotice("新尺码版本已保存；旧版本仍保留。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "尺码资料保存失败。"); }
    finally { setBusy(false); }
  }
  async function addCommunication(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!detail) return; setBusy(true);
    try { await api(`/${detail.customer.id}/communications`, { method: "POST", body: JSON.stringify(formObject(event.currentTarget)) }); event.currentTarget.reset(); await loadDetail(detail.customer.id); setNotice("沟通记录已保存。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "沟通记录保存失败。"); }
    finally { setBusy(false); }
  }
  async function addManualTransaction(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!detail) return;
    const values = formObject(event.currentTarget);
    setBusy(true);
    try { await api(`/${detail.customer.id}/manual-transactions`, { method: "POST", body: JSON.stringify({ source: values.source, externalReference: values.externalReference, description: values.description, occurredAt: values.occurredAt, note: values.note, confirmedActualTrade: values.confirmedActualTrade === true }) }); event.currentTarget.reset(); await loadDetail(detail.customer.id); await loadList(); setNotice("已记录经确认的实际历史交易；未付款订单不会计入。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "交易记录保存失败。"); }
    finally { setBusy(false); }
  }
  async function editCommunication(item: CustomerDetail["communications"][number]) {
    if (!detail) return;
    const edited = window.prompt("编辑沟通记录", item.body);
    if (edited === null || !edited.trim()) return;
    setBusy(true);
    try { await api(`/${detail.customer.id}/communications/${item.id}`, { method: "PATCH", body: JSON.stringify({ kind: item.kind, body: edited, orderNumber: item.order_number, productCode: item.product_code, occurredAt: item.occurred_at }) }); await loadDetail(detail.customer.id); setNotice("沟通记录已更新。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "更新沟通记录失败。"); }
    finally { setBusy(false); }
  }
  async function deleteCommunication(item: CustomerDetail["communications"][number]) {
    if (!detail || !window.confirm("删除这条沟通记录？此操作无法撤销。")) return;
    setBusy(true);
    try { await api(`/${detail.customer.id}/communications/${item.id}`, { method: "DELETE" }); await loadDetail(detail.customer.id); setNotice("沟通记录已删除。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "删除沟通记录失败。"); }
    finally { setBusy(false); }
  }
  async function addSizeRecord(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!detail) return; const values = formObject(event.currentTarget);
    const received = values.receivedConfirmed === true;
    const status = String(values.fitStatus || "未确认");
    const actualMeasurements = Object.fromEntries([
      ["chest_width_cm", "itemChest"], ["length_cm", "itemLength"], ["shoulder_cm", "itemShoulder"],
      ["sleeve_cm", "itemSleeve"], ["waist_width_cm", "itemWaist"], ["hip_width_cm", "itemHip"],
      ["outseam_cm", "itemOutseam"], ["inseam_cm", "itemInseam"], ["thigh_width_cm", "itemThigh"],
      ["rise_cm", "itemRise"], ["hem_width_cm", "itemHem"],
    ].flatMap(([key, field]) => {
      const value = numeric(values, field);
      return value === null ? [] : [[key, value]];
    }));
    setBusy(true);
    try { await api(`/${detail.customer.id}/size-records`, { method: "POST", body: JSON.stringify({ wearerId: values.wearerId, productCode: values.productCode, productTitle: values.productTitle, productType: values.productType, orderNumber: values.orderNumber, orderItemId: values.orderItemId, orderedSize: values.orderedSize, actualMadeSize: values.actualMadeSize, actualShippedSize: values.actualShippedSize, actualMeasurements, fitStatus: status, feedback: values.feedback, receivedConfirmed: received, fitConfirmed: received && !["未确认","尚未收到"].includes(status), note: values.note }) }); event.currentTarget.reset(); await loadDetail(detail.customer.id); setNotice("商品尺码记录已保存；只有确认收货后才会标记反馈状态。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "尺码记录保存失败。"); }
    finally { setBusy(false); }
  }
  async function editAddress(event: React.FormEvent<HTMLFormElement>, address: Address) {
    event.preventDefault(); if (!detail) return; setBusy(true);
    try { await api(`/${detail.customer.id}/addresses/${address.id}`, { method: "PATCH", body: JSON.stringify(formObject(event.currentTarget)) }); await loadDetail(detail.customer.id); setNotice("客户地址已更新，历史订单地址保持不变。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "地址更新失败。"); }
    finally { setBusy(false); }
  }
  async function deleteAddress(address: Address) {
    if (!detail || !window.confirm(`删除客户地址“${address.label || address.address_line1}”？历史订单中的地址会保留。`)) return;
    try { await api(`/${detail.customer.id}/addresses/${address.id}`, { method: "DELETE" }); await loadDetail(detail.customer.id); setNotice("客户地址已删除；历史订单地址未改动。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "地址删除失败。"); }
  }
  async function lookupOrder(event: React.FormEvent) {
    event.preventDefault(); setOrderPreview(null); setBusy(true);
    try { const result = await api<{ order: OrderPreview }>(`/orders/lookup?orderNumber=${encodeURIComponent(orderQuery)}`); setOrderPreview(result.order); }
    catch (error) { setNotice(error instanceof Error ? error.message : "订单查询失败。"); }
    finally { setBusy(false); }
  }
  async function linkOrder(replace = false) {
    if (!detail || !orderPreview) return; setBusy(true);
    try { await api(`/${detail.customer.id}/orders`, { method: "POST", body: JSON.stringify({ orderNumber: orderPreview.order_number, replace }) }); setOrderPreview(null); setOrderQuery(""); await loadDetail(detail.customer.id); await loadList(); setNotice("订单关联已保存，原订单数据没有修改。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "订单关联失败。"); }
    finally { setBusy(false); }
  }
  async function archiveCustomer(value: boolean) {
    if (!detail) return; if (value && !window.confirm("归档此客户？档案和历史关联会保留，可随时恢复。")) return;
    setBusy(true); try { await api(`/${detail.customer.id}`, { method: "PATCH", body: JSON.stringify({ archived: value }) }); await loadDetail(detail.customer.id); await loadList(); setNotice(value ? "客户已归档。" : "客户已恢复。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "操作失败。"); } finally { setBusy(false); }
  }
  async function setAddressDefault(address: Address) {
    if (!detail) return;
    try { await api(`/${detail.customer.id}/addresses/${address.id}`, { method: "PATCH", body: JSON.stringify({ ...address, label: address.label, recipientName: address.recipient_name, addressLine1: address.address_line1, addressLine2: address.address_line2, countryCode: address.country_code, countryName: address.country_name, isDefault: true }) }); await loadDetail(detail.customer.id); }
    catch (error) { setNotice(error instanceof Error ? error.message : "默认地址更新失败。"); }
  }
  async function unlink(orderNumber: string) {
    if (!detail || !window.confirm(`解除订单 ${orderNumber} 的客户关联？不会删除或修改订单。`)) return;
    try { await api(`/${detail.customer.id}/orders/${encodeURIComponent(orderNumber)}`, { method: "DELETE" }); await loadDetail(detail.customer.id); await loadList(); setNotice("订单关联已解除。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "解除失败。"); }
  }
  async function lookupImport(event: React.FormEvent) {
    event.preventDefault(); setImportPreview(null); setBusy(true); setNotice("");
    try { setImportPreview(await api<ImportPreview>(`/orders/lookup?orderNumber=${encodeURIComponent(importNumber)}`)); }
    catch (error) { setNotice(error instanceof Error ? error.message : "订单查询失败。"); }
    finally { setBusy(false); }
  }
  async function importOrder(existingCustomerId: string) {
    setBusy(true); setNotice("");
    try {
      const result = await api<{ customer: Customer }>("/from-order", { method: "POST", body: JSON.stringify({ orderNumber: importPreview?.order.order_number || importNumber, existingCustomerId }) });
      setSelected(result.customer.id); setShowImport(false); setImportPreview(null); setImportNumber(""); await loadList(); setNotice("订单已关联到所选客户；原订单及现有尺码档案没有修改。");
    } catch (error) { setNotice(error instanceof Error ? error.message : "订单导入失败。"); }
    finally { setBusy(false); }
  }
  async function privacyDelete() {
    if (!detail) return;
    const confirmation = window.prompt(`将移除客户联系方式、地址、尺码档案、沟通记录及CRM订单关联；历史订单和素材文件保留。\n输入客户编号 ${detail.customer.customer_code} 以确认：`);
    if (confirmation !== detail.customer.customer_code) { if (confirmation !== null) setNotice("客户编号不匹配，未执行隐私删除。"); return; }
    setBusy(true);
    try { await api(`/${detail.customer.id}/privacy-delete`, { method: "POST", body: JSON.stringify({ confirm: true, customerCode: confirmation }) }); await loadDetail(detail.customer.id); await loadList(); setNotice("CRM个人资料已删除并匿名化；原始订单与素材文件保留，关联公开素材需先撤销公开。"); }
    catch (error) { setNotice(error instanceof Error ? error.message : "隐私删除失败。"); }
    finally { setBusy(false); }
  }

  return <div className={styles.root}>
    <div className={styles.toolbar}><div><p className="eyebrow">管理后台</p><h1>客户资料管理</h1><p>客户、历史订单与尺码资料独立维护；不会改写订单快照。</p></div><div className={styles.actions}><button className="btn btn-ghost" type="button" onClick={() => { setShowImport(!showImport); setImportPreview(null); }}>从订单创建客户</button><button className="btn btn-solid" type="button" onClick={() => setShowCreate(!showCreate)}>新增客户</button></div></div>
    <div className={styles.stats}><div><strong>{stats.total || 0}</strong><span>客户档案</span></div><div><strong>{stats.new_buyers || 0}</strong><span>一次有效交易</span></div><div><strong>{stats.repeat_buyers || 0}</strong><span>复购客户</span></div><div><strong>{stats.archived || 0}</strong><span>已归档</span></div></div>
    {notice ? <p className={styles.notice} role="status">{notice}</p> : null}
    {showCreate ? <form className={styles.createCard} onSubmit={submitCreate}><h2>新建完整客户档案</h2><p className={styles.muted}>一次填写联系方式、地址、穿着者、身材和尺码资料；未知数据留空即可。</p><CustomerIntakeFields /><div className={styles.actions}><button className="btn btn-solid" disabled={busy}>{busy ? "保存中…" : "保存完整档案"}</button><button className="btn btn-ghost" type="button" onClick={() => setShowCreate(false)}>取消</button></div></form> : null}
    {showImport ? <section className={styles.createCard}><h2>从真实订单创建客户</h2><p className={styles.muted}>先查找订单，确认客户身份后，在完整表单中补充身材、尺码和该订单商品实际信息。</p><form className={styles.inlineForm} onSubmit={lookupImport}><input value={importNumber} onChange={(event) => setImportNumber(event.target.value)} placeholder="输入完整订单号" required /><button className="btn btn-solid" disabled={busy}>查询订单</button></form>{importPreview ? <><div className={styles.recordBlock}><b>{importPreview.order.order_number} · {importPreview.order.customer_name}</b><span>{importPreview.order.email} · {importPreview.order.phone} · {importPreview.order.whatsapp}</span><span>{importPreview.order.address_line1} {importPreview.order.address_line2}, {importPreview.order.city}, {importPreview.order.county} {importPreview.order.postcode}, {importPreview.order.country_name}</span>{importPreview.order.items.map((item) => <small key={item.id}>{item.title} · {item.product_code} · {item.color || "颜色未记录"} · 原订单尺码 {item.size} × {item.quantity}</small>)}</div>{importPreview.linkedCustomer ? <div className={styles.recordBlock}><b>此订单已有关联客户：{importPreview.linkedCustomer.customer_code} · {importPreview.linkedCustomer.name || importPreview.linkedCustomer.nickname}</b><button className="btn btn-ghost" type="button" onClick={() => { setSelected(importPreview.linkedCustomer!.id); setShowImport(false); }}>打开现有客户档案</button></div> : <>{importPreview.possibleMatches.length ? <div className={styles.recordBlock}><b>可能已存在的客户。请选择关联对象，或明确确认独立创建：</b>{importPreview.possibleMatches.map((match) => <button className="btn btn-ghost" type="button" disabled={busy} key={match.id} onClick={() => void importOrder(match.id)}>关联到 {match.customer_code} · {match.name || match.nickname} · {match.email || match.whatsapp_raw}</button>)}</div> : null}<form className={styles.createCard} onSubmit={submitImportCreate}><h3>本次创建资料</h3><CustomerIntakeFields order={importPreview.order} />{importPreview.possibleMatches.length ? <label className={styles.checkbox}><input name="confirmIndependent" type="checkbox" />我确认这是独立客户，不与上方已有档案合并</label> : null}<div className={styles.actions}><button className="btn btn-solid" disabled={busy}>{busy ? "保存中…" : "一次保存客户、订单、地址和尺码资料"}</button></div></form></>}</> : null}</section> : null}
    <div className={styles.layout}>
      <aside className={styles.listPanel}>
        <form className={styles.filters} onSubmit={(event) => { event.preventDefault(); void loadList({ pageOverride: 1, forceStats: true }); }}><input aria-label="搜索客户" placeholder="姓名、WhatsApp、邮箱、客户编号或订单号" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} /><input aria-label="国家筛选" placeholder="国家代码" value={country} onChange={(event) => { setCountry(event.target.value.toUpperCase()); setPage(1); }} maxLength={3} /><label className={styles.checkbox}><input type="checkbox" checked={archived} onChange={(event) => { setArchived(event.target.checked); setPage(1); }} />查看已归档</label></form>
        {customers.length === 0 ? <p className={styles.empty}>没有匹配客户。</p> : customers.map((customer) => <button key={customer.id} className={`${styles.customerRow} ${selected === customer.id ? styles.active : ""}`} type="button" onClick={() => setSelected(customer.id)}><span><b>{customer.name || customer.nickname || "未命名"}</b><small>{customer.customer_code}</small></span><span><small>{customer.whatsapp_raw || customer.email || "无联系方式"}</small><small>{customer.country_name || "—"} · {fitLabel(customer)}</small></span><small>身高 {customer.height_cm ?? "—"} cm · 体重 {customer.weight_kg ?? "—"} kg</small><small>上衣 {customer.upper_reference_size || "—"} · 裤子 {customer.trouser_reference_size || "—"}</small><small>{dateText(customer.recent_order_at)}</small></button>)}
        {totalPages > 1 ? <div className={styles.actions} style={{ justifyContent: "space-between", paddingTop: 8 }}><button className="btn btn-ghost" type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>上一页</button><small className={styles.muted}>第 {page} / {totalPages} 页（共 {totalCustomers} 位）</small><button className="btn btn-ghost" type="button" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>下一页</button></div> : null}
      </aside>
      <main className={styles.detailPanel}>
        {!detail ? <div className={styles.empty}>选择客户查看档案，或创建已有客户的完整资料。</div> : <>
          <header className={styles.detailHead}><div><small>{detail.customer.customer_code}</small><h2>{detail.customer.name || detail.customer.nickname || "未命名客户"}</h2><p>{detail.customer.country_name || "国家未记录"} · {Number(detail.stats.paid_order_count || 0)} 笔真实交易 · 关联订单 {detail.orders.length}</p></div><div className={styles.actions}>{detail.customer.whatsapp_raw ? <a className="btn btn-ghost" href={`https://wa.me/${detail.customer.whatsapp_raw.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">打开 WhatsApp</a> : null}<button className="btn btn-ghost" type="button" onClick={() => void archiveCustomer(!detail.customer.is_archived)}>{detail.customer.is_archived ? "恢复档案" : "归档档案"}</button><button className="btn btn-ghost" type="button" onClick={() => void privacyDelete()}>隐私删除 / 匿名化</button></div></header>
          <form className={styles.section} onSubmit={submitUpdate}><h3>基础资料</h3><div className={styles.formGrid}><label>姓名<input name="name" defaultValue={detail.customer.name} /></label><label>称呼<input name="nickname" defaultValue={detail.customer.nickname} /></label><label>WhatsApp<input name="whatsapp" defaultValue={detail.customer.whatsapp_raw} /></label><label>Email<input name="email" defaultValue={detail.customer.email} /></label><label>电话<input name="phone" defaultValue={detail.customer.phone} /></label><label>国家<input name="countryName" defaultValue={detail.customer.country_name} /></label><label>国家代码<input name="countryCode" defaultValue={detail.customer.country_code} maxLength={3} /></label><label className={styles.wide}>标签（用逗号分隔）<input name="tags" defaultValue={detail.tags.join(", ")} /></label><label className={styles.wide}>备注<textarea name="note" rows={3} defaultValue={detail.customer.note} /></label></div><div className={styles.actions}><button className="btn btn-solid" disabled={busy}>保存基础资料</button><span className={styles.muted}>档案更新时间：{dateText(detail.customer.updated_at)}</span></div></form>
          <section className={styles.section}><h3>收货地址</h3><p className={styles.muted}>订单导入地址不会自动替换默认地址；这里的修改不会改动历史订单地址。</p>{detail.addresses.map((address) => <article className={styles.recordBlock} key={address.id}><div className={styles.record}><div><b>{address.label || "收货地址"} {address.is_default ? "· 默认" : ""}</b><p>{address.recipient_name} · {address.address_line1} {address.address_line2} · {address.city}, {address.county} {address.postcode}, {address.country_name}</p><small>{address.phone}</small></div><div className={styles.actions}>{!address.is_default ? <button className="btn btn-ghost" type="button" onClick={() => void setAddressDefault(address)}>设为默认</button> : null}<button className="btn btn-ghost" type="button" onClick={() => void deleteAddress(address)}>删除</button></div></div><details><summary>编辑地址</summary><form onSubmit={(event) => void editAddress(event, address)} className={styles.formGrid}><label>地址名称<input name="label" defaultValue={address.label} /></label><label>收件人<input name="recipientName" defaultValue={address.recipient_name} /></label><label>电话<input name="phone" defaultValue={address.phone} /></label><label>国家<input name="countryName" defaultValue={address.country_name} required /></label><label>国家代码<input name="countryCode" defaultValue={address.country_code} /></label><label>城市<input name="city" defaultValue={address.city} required /></label><label>郡 / 州<input name="county" defaultValue={address.county} /></label><label>邮编<input name="postcode" defaultValue={address.postcode} required /></label><label className={styles.wide}>Address line 1<input name="addressLine1" defaultValue={address.address_line1} required /></label><label className={styles.wide}>Address line 2<input name="addressLine2" defaultValue={address.address_line2} /></label><label className={styles.checkbox}><input name="isDefault" type="checkbox" defaultChecked={Boolean(address.is_default)} />设为默认地址</label><div className={styles.wide}><button className="btn btn-solid" disabled={busy}>保存修改</button></div></form></details></article>)}<details><summary>新增收货地址</summary><form onSubmit={addAddress} className={styles.formGrid}><label>地址名称<input name="label" placeholder="家庭 / 工作 / 备用" /></label><label>收件人<input name="recipientName" /></label><label>电话<input name="phone" /></label><label>国家<input name="countryName" required /></label><label>国家代码<input name="countryCode" /></label><label>城市<input name="city" required /></label><label>郡 / 州<input name="county" /></label><label>邮编<input name="postcode" required /></label><label className={styles.wide}>Address line 1<input name="addressLine1" required /></label><label className={styles.wide}>Address line 2<input name="addressLine2" /></label><label className={styles.checkbox}><input name="isDefault" type="checkbox" />确认设为默认地址</label><div className={styles.wide}><button className="btn btn-solid" disabled={busy}>保存地址</button></div></form></details></section>
          <section className={styles.section}><h3>穿着者与尺码档案</h3><p className={styles.muted}>身体围度和合身衣物平铺尺寸分别保存；每次保存会创建新版本。</p>{detail.wearers.map((wearer) => <article className={styles.recordBlock} key={wearer.id}><div className={styles.record}><div><b>{wearer.label} {wearer.is_default ? "· 默认档案" : ""}</b><p>身高 {wearer.height_cm ?? "—"} cm · 体重 {wearer.weight_kg ?? "—"} kg · 身体胸围 {wearer.body_chest_cm ?? "—"} cm</p><small>平铺胸宽 {wearer.upper_pit_to_pit_cm ?? "—"} cm · 裤腰平铺 {wearer.trouser_waist_flat_cm ?? "—"} cm · 版本 {wearer.version_number ?? "—"} · 偏好 {wearer.fit_preference || "未确认"}</small></div></div><details><summary>添加尺码版本</summary><form className={styles.formGrid} onSubmit={(event) => void addSizeProfile(event, wearer.id)}><label>身高单位<select name="heightUnit"><option value="cm">cm</option><option value="ftin">ft + in</option></select></label><label>身高 cm<input name="height" type="number" step="any" /></label><label>身高 ft<input name="heightFt" type="number" step="1" /></label><label>身高 in<input name="heightIn" type="number" step="any" /></label><label>体重<input name="weight" type="number" step="any" /></label><label>体重单位<select name="weightUnit"><option value="kg">kg</option><option value="lb">lb</option><option value="stone_lb">stone + lb</option></select></label><label>体重 stone<input name="weightStone" type="number" step="1" /></label><label>体重 lb<input name="weightStoneLb" type="number" step="any" /></label><label>围度及衣物尺寸单位<select name="sizeUnit"><option value="cm">cm</option><option value="inch">inch</option></select></label><label>身体胸围<input name="bodyChest" type="number" step="any" /></label><label>身体腰围<input name="bodyWaist" type="number" step="any" /></label><label>身体臀围<input name="bodyHip" type="number" step="any" /></label><label>平铺胸宽<input name="upperPit" type="number" step="any" /></label><label>衣长<input name="upperLength" type="number" step="any" /></label><label>肩宽<input name="upperShoulder" type="number" step="any" /></label><label>袖长<input name="upperSleeve" type="number" step="any" /></label><label>上衣参考尺码<input name="upperReferenceSize" /></label><label>上衣类型<input name="upperType" placeholder="例如 T-shirt" /></label><label>平铺裤腰<input name="trouserWaist" type="number" step="any" /></label><label>平铺臀宽<input name="trouserHip" type="number" step="any" /></label><label>裤子外长<input name="trouserOutseam" type="number" step="any" /></label><label>裤子内长<input name="trouserInseam" type="number" step="any" /></label><label>裤子参考尺码<input name="trouserReferenceSize" /></label><label>穿着偏好<select name="fitPreference">{["未确认","修身","正常","宽松","Oversized","Baggy"].map((v) => <option key={v}>{v}</option>)}</select></label><label className={styles.wide}>补充说明<textarea name="inputNotes" rows={2} /></label><div className={styles.wide}><button className="btn btn-solid" disabled={busy}>保存尺码版本</button></div></form></details></article>)}<details><summary>添加穿着者档案</summary><form onSubmit={addWearer} className={styles.formGrid}><label>档案名称<input name="label" placeholder="本人 / 家人 / 穿着者 A" required /></label><label className={styles.checkbox}><input name="isDefault" type="checkbox" value="true" />设为默认参考</label><label className={styles.wide}>备注<input name="note" /></label><div className={styles.wide}><button className="btn btn-solid" disabled={busy}>添加穿着者</button></div></form></details></section>
          <section className={styles.section}><h3>历史尺码版本与商品试穿记录</h3><p className={styles.muted}>尺码档案保留每次修改版本；商品尺码记录单独保存下单、制作、发货、当时穿着者快照和真实试穿结果。</p>{detail.sizeHistory.map((profile) => <article className={styles.recordBlock} key={profile.id}><b>{profile.wearer_label} · 第 {profile.version_number} 版 {profile.is_current ? "· 当前" : "· 历史"}</b><small>{dateText(profile.created_at)} · 身高 {String(profile.height_cm ?? "—")} cm · 体重 {String(profile.weight_kg ?? "—")} kg · 身体胸围 {String(profile.body_chest_cm ?? "—")} cm · 平铺胸宽 {String(profile.upper_pit_to_pit_cm ?? "—")} cm</small></article>)}{detail.sizeRecords.map((record) => <article className={styles.recordBlock} key={record.id}><b>{record.product_title_snapshot} · {record.product_type}</b><p>穿着者尺码 {record.ordered_size || "—"} · 制作 {record.actual_made_size || "未确认"} · 发货 {record.actual_shipped_size || "未确认"} · 反馈：{record.fit_status} {record.fit_confirmed ? "（已确认收到后反馈）" : "（未确认）"}</p>{record.order_number ? <small>订单 {record.order_number}</small> : null}{snapshotMeasurements(record.actual_measurements_json) ? <small>商品实测：{snapshotMeasurements(record.actual_measurements_json)}</small> : null}{snapshotMeasurements(record.wearer_size_snapshot_json) ? <small>当时穿着者尺码快照：{snapshotMeasurements(record.wearer_size_snapshot_json)}</small> : null}{record.feedback ? <small>{record.feedback}</small> : null}</article>)}<details><summary>添加商品尺码 / 试穿记录</summary><form className={styles.formGrid} onSubmit={addSizeRecord}><label>穿着者<select name="wearerId"><option value="">未指定</option>{detail.wearers.map((wearer) => <option key={wearer.id} value={wearer.id}>{wearer.label}</option>)}</select></label><label>商品类型<select name="productType">{["羽绒服","夹克","卫衣","毛衣","T恤","Polo","衬衫","裤子","短裤","套装","其他"].map((v) => <option key={v}>{v}</option>)}</select></label><label>商品编号<input name="productCode" /></label><label>历史商品名称<input name="productTitle" /></label><label>订单号（选填）<input name="orderNumber" /></label><label>订单明细ID（选填）<input name="orderItemId" type="number" /></label><label>原订单尺码<input name="orderedSize" /></label><label>实际制作尺码<input name="actualMadeSize" /></label><label>实际发货尺码<input name="actualShippedSize" /></label><details className={styles.wide}><summary>实际商品平铺测量（cm，可留空）</summary><div className={styles.formGrid}>{[["平铺胸宽", "itemChest"], ["衣长", "itemLength"], ["肩宽", "itemShoulder"], ["袖长", "itemSleeve"], ["平铺腰宽", "itemWaist"], ["平铺臀宽", "itemHip"], ["裤子外长", "itemOutseam"], ["裤子内长", "itemInseam"], ["大腿宽", "itemThigh"], ["前裆", "itemRise"], ["裤脚宽", "itemHem"]].map(([label, field]) => <label key={field}>{label}<input name={field} type="number" min="0" max="300" step="any" /></label>)}</div></details><label>试穿结果<select name="fitStatus">{["未确认","尚未收到","合适","偏小","偏大","袖长偏短","袖长偏长","裤长偏短","裤长偏长","其他"].map((v) => <option key={v}>{v}</option>)}</select></label><label className={styles.checkbox}><input name="receivedConfirmed" type="checkbox" />客户已确认收到商品</label><label className={styles.wide}>客户反馈<textarea name="feedback" rows={2} /></label><label className={styles.wide}>内部备注<textarea name="note" rows={2} /></label><div className={styles.wide}><button className="btn btn-solid" disabled={busy}>保存商品尺码记录</button></div></form></details></section>
          <section className={styles.section}><h3>关联订单</h3><form className={styles.inlineForm} onSubmit={lookupOrder}><input value={orderQuery} onChange={(event) => setOrderQuery(event.target.value)} placeholder="输入完整订单号" aria-label="查询订单号" /><button className="btn btn-solid" disabled={busy}>查询订单</button></form>{orderPreview ? <article className={styles.recordBlock}><b>{orderPreview.order_number} · {orderPreview.customer_name}</b><p>{dateText(orderPreview.created_at)} · {orderPreview.status} · {orderPreview.items.length} 件</p>{orderPreview.items.map((item) => <small className={styles.itemLine} key={item.id}>{item.title} · {item.product_code} · {item.color || "颜色未记录"} · 尺码 {item.size} × {item.quantity}</small>)}<button className="btn btn-solid" type="button" onClick={() => void linkOrder()}>关联到当前客户</button></article> : null}{detail.orders.map((order) => <article className={styles.record} key={order.order_number}><div><b>{order.order_number} {order.relationship_status === "unavailable" ? "· 原订单已删除，显示关联快照" : ""}</b><p>{dateText(order.created_at)} · {order.status} · {order.item_count} 件 · {order.item_summary}</p><small>总额 {order.final_total ?? order.total} {order.currency}</small></div><div className={styles.actions}><Link className="btn btn-ghost" href="/admin/orders" prefetch={false}>查看订单</Link><button className="btn btn-ghost" type="button" onClick={() => void unlink(order.order_number)}>解除关联</button></div></article>)}</section>
          <section className={styles.section}><h3>已完成的历史交易</h3><p className={styles.muted}>只把明确确认已实际完成的 WhatsApp 或其他历史交易计入次数；提交凭证或未付款订单不计入。</p><form className={styles.formGrid} onSubmit={addManualTransaction}><label>来源<select name="source"><option value="whatsapp">WhatsApp</option><option value="other">其他渠道</option></select></label><label>交易日期<input name="occurredAt" type="date" /></label><label>外部交易编号（可选）<input name="externalReference" /></label><label className={styles.wide}>交易说明<textarea name="description" rows={2} required /></label><label className={styles.wide}>内部备注<textarea name="note" rows={2} /></label><label className={styles.checkbox}><input name="confirmedActualTrade" type="checkbox" required />我确认该交易已实际完成</label><div className={styles.wide}><button className="btn btn-solid" disabled={busy}>记录已完成交易</button></div></form>{detail.manualTransactions.map((trade) => <article className={styles.recordBlock} key={trade.id}><b>{trade.source === "whatsapp" ? "WhatsApp" : "其他渠道"} · {dateText(trade.occurred_at)} · {trade.confirmed_actual_trade ? "已确认实际交易" : "不计入交易次数"}</b><p>{trade.description}</p>{trade.external_reference ? <small>交易编号 {trade.external_reference}</small> : null}{trade.note ? <small>{trade.note}</small> : null}</article>)}</section>
          <section className={styles.section}><h3>沟通记录</h3><form className={styles.formGrid} onSubmit={addCommunication}><label>类型<select name="kind">{["普通沟通","商品咨询","客户喜好","尺码确认","尺码修改","收货反馈","售后问题","后续跟进","其他"].map((v) => <option key={v}>{v}</option>)}</select></label><label>关联订单号（可选）<input name="orderNumber" /></label><label>关联商品编号（可选）<input name="productCode" /></label><label className={styles.wide}>沟通内容<textarea name="body" rows={3} required /></label><div className={styles.wide}><button className="btn btn-solid" disabled={busy}>添加沟通记录</button></div></form>{detail.communications.map((communication) => <article className={styles.recordBlock} key={communication.id}><b>{communication.kind} · {dateText(communication.occurred_at)}</b><p>{communication.body}</p><div className={styles.actions}><button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void editCommunication(communication)}>编辑</button><button className="btn btn-ghost" type="button" disabled={busy} onClick={() => void deleteCommunication(communication)}>删除</button></div></article>)}</section>
          <section className={styles.section}><h3>关联素材</h3><p className={styles.muted}>客户和素材的内部关联不会自动公开素材。</p>{detail.media.length ? detail.media.map((asset) => <article className={styles.record} key={asset.id}><span>{asset.display_name} · {asset.visibility === "private" ? "私有" : "公开"}</span><Link href="/admin/media" prefetch={false}>在素材库查看</Link></article>) : <p className={styles.empty}>尚无关联素材。</p>}</section>
        </>}
      </main>
    </div>
  </div>;
}
