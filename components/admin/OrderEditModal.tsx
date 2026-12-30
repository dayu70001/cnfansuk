"use client";

import dynamic from "next/dynamic";
import { FormEvent, useMemo, useState } from "react";
import UkPostcodeLookup from "@/components/UkPostcodeLookup";
import { checkoutCountries, getCheckoutCountryName } from "@/lib/checkoutCountries";
import { formatMoney } from "@/lib/formatMoney";
import {
  roundOrderMoney,
  type AdminOrderDetail,
} from "@/lib/adminOrderTypes";
import {
  computeDraftOrderTotals,
  computeLineTotalCents,
  computeOrderAmounts,
  fromMinorUnits,
  toMinorUnits,
} from "@/lib/orderAmounts";
import {
  getCheckoutCurrency,
  getDeliveryOption,
  getDeliveryOptionPrice,
  getDeliveryOptionsForCountry,
  getFreeShippingThreshold,
  getShippingPrice,
  isShippingMethodId,
  isShippingPlanId,
  type ShippingMethodId,
} from "@/lib/shipping";
import type { UkAddressResult } from "@/lib/ukPostcodeLookup.mjs";
import styles from "./AdminOrdersV2.module.css";

const MAPBOX_ACCESS_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN?.trim() || "";
const AddressAutofill = dynamic(
  () => import("@mapbox/search-js-react").then((mod) => mod.AddressAutofill),
  { ssr: false },
);

type DraftOrderItem = {
  key: string;
  id?: number;
  product_code: string;
  title: string;
  image_url: string | null;
  size: string;
  originalSize?: string;
  color: string | null;
  quantity: number;
  unit_price: number;
  availableSizes?: string[];
  isDelisted?: boolean;
  photoCount?: number;
};

type CatalogSearchProduct = {
  id: number;
  product_code: string;
  slug: string;
  title: string;
  price_gbp: number;
  price_eur: number | null;
  price_usd: number | null;
  status: string;
  images?: Array<{ imageUrl?: string | null; image_url?: string | null }>;
  options?: Array<{ option_name?: string | null; option_value?: string | null }>;
};

function catalogProductPrice(product: CatalogSearchProduct, currency: AdminOrderDetail["currency"]): number {
  if (currency === "EUR") {
    if (product.price_eur && product.price_eur > 0) return product.price_eur;
    return roundOrderMoney(product.price_gbp * (9 / 8));
  }
  if (currency === "USD") {
    if (product.price_usd && product.price_usd > 0) return product.price_usd;
    return roundOrderMoney(product.price_gbp * (9 / 7));
  }
  return product.price_gbp;
}

function catalogProductSizes(product: CatalogSearchProduct): string[] {
  const seen = new Set<string>();
  const sizes: string[] = [];
  for (const opt of product.options || []) {
    if ((opt.option_name || "").toLowerCase() !== "size") continue;
    const val = (opt.option_value || "").trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    sizes.push(val);
  }
  return sizes;
}

export function OrderEditModal({
  order,
  onClose,
  onSaved,
  onConflictReload,
}: {
  order: AdminOrderDetail;
  onClose: () => void;
  onSaved: (updated: AdminOrderDetail, crmSynced: boolean) => void;
  onConflictReload: () => void;
}) {
  const photoCountByItemId = useMemo(() => {
    const map = new Map<number, number>();
    for (const m of order.linked_media || []) {
      if (m.media_type === "image" && m.order_item_id > 0) {
        map.set(m.order_item_id, (map.get(m.order_item_id) || 0) + 1);
      }
    }
    return map;
  }, [order.linked_media]);

  const [items, setItems] = useState<DraftOrderItem[]>(() =>
    (order.items || []).map((item) => {
      const meta = order.item_meta?.[String(item.id)];
      return {
        key: `existing-${item.id}`,
        id: item.id,
        product_code: item.product_code,
        title: item.title,
        image_url: item.image_url,
        size: item.size,
        originalSize: item.size,
        color: item.color,
        quantity: item.quantity,
        unit_price: item.unit_price,
        isDelisted: meta ? (!meta.current_product_exists || meta.current_product_status !== "active") : false,
        photoCount: (order.linked_media || []).filter((m) => m.media_type === "image" && m.order_item_id === item.id).length,
      };
    }),
  );
  const [removedPhotoItemWarnings, setRemovedPhotoItemWarnings] = useState<string[]>([]);
  const [recentlyAddedCode, setRecentlyAddedCode] = useState<string>("");

  // Customer & shipping address
  const [customerName, setCustomerName] = useState(order.customer_name);
  const [email, setEmail] = useState(order.email);
  const [phone, setPhone] = useState(order.phone);
  const [countryCode, setCountryCode] = useState(order.country_code);
  const [addressLine1, setAddressLine1] = useState(order.address_line1);
  const [addressLine2, setAddressLine2] = useState(order.address_line2 || "");
  const [city, setCity] = useState(order.city);
  const [county, setCounty] = useState(order.county || "");
  const [postcode, setPostcode] = useState(order.postcode);
  const [syncCrmAddress, setSyncCrmAddress] = useState(false);
  const [showUkPostcodeLookup, setShowUkPostcodeLookup] = useState(false);

  // Amounts & shipping
  const [shippingMethodId, setShippingMethodId] = useState(order.shipping_method_id);
  const [discountInput, setDiscountInput] = useState(String(order.discount ?? 0));
  const [shippingFeeIsManual, setShippingFeeIsManual] = useState(Boolean(order.shipping_fee_is_manual));
  const [manualShippingInput, setManualShippingInput] = useState(
    String(order.manual_shipping_fee ?? order.shipping_fee ?? 0),
  );
  const [editReason, setEditReason] = useState("");

  // Catalog search for adding products
  const [catalogQuery, setCatalogQuery] = useState("");
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [catalogResults, setCatalogResults] = useState<CatalogSearchProduct[]>([]);
  const [selectedSizesByCode, setSelectedSizesByCode] = useState<Record<string, string>>({});

  // Submission state
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [isConflict, setIsConflict] = useState(false);

  const countryCurrencyMismatch = useMemo(() => {
    if (countryCode === order.country_code) return false;
    return getCheckoutCurrency(countryCode, order.currency) !== order.currency;
  }, [countryCode, order.country_code, order.currency]);

  const deliveryOptions = useMemo(() => {
    const opts = getDeliveryOptionsForCountry(countryCode, order.currency).filter(
      (opt) => opt.currency === order.currency,
    );
    return opts;
  }, [countryCode, order.currency]);

  const subtotalCents = useMemo(
    () => items.reduce((sum, item) => sum + computeLineTotalCents(item.unit_price, item.quantity), 0),
    [items],
  );
  const subtotal = fromMinorUnits(subtotalCents);

  const parsedDiscountCents = useMemo(() => {
    const val = Number(discountInput);
    if (!Number.isFinite(val) || val < 0) return 0;
    return Math.min(toMinorUnits(val), subtotalCents);
  }, [discountInput, subtotalCents]);
  const parsedDiscount = fromMinorUnits(parsedDiscountCents);

  const pricingInputsChanged = useMemo(() => {
    const origSubCents = toMinorUnits(order.subtotal ?? 0);
    const origDiscCents = toMinorUnits(order.discount ?? 0);
    const origManual = Boolean(order.shipping_fee_is_manual);
    const origManualCents = order.manual_shipping_fee !== null && order.manual_shipping_fee !== undefined
      ? toMinorUnits(order.manual_shipping_fee)
      : toMinorUnits(order.shipping_fee ?? 0);
    return (
      subtotalCents !== origSubCents
      || parsedDiscountCents !== origDiscCents
      || countryCode !== order.country_code
      || shippingMethodId !== order.shipping_method_id
      || shippingFeeIsManual !== origManual
      || (shippingFeeIsManual && toMinorUnits(manualShippingInput) !== origManualCents)
    );
  }, [
    subtotalCents,
    parsedDiscountCents,
    countryCode,
    shippingMethodId,
    shippingFeeIsManual,
    manualShippingInput,
    order.subtotal,
    order.discount,
    order.country_code,
    order.shipping_method_id,
    order.shipping_fee_is_manual,
    order.manual_shipping_fee,
    order.shipping_fee,
  ]);

  const systemQuotedShipping = useMemo(() => {
    if (!pricingInputsChanged) {
      return fromMinorUnits(toMinorUnits(order.quoted_shipping_fee ?? order.shipping_fee ?? 0));
    }
    const eligibilitySubtotal = fromMinorUnits(Math.max(0, subtotalCents - parsedDiscountCents));
    if (isShippingPlanId(shippingMethodId)) {
      const opt = getDeliveryOption(shippingMethodId, countryCode, order.currency);
      if (opt && opt.currency === order.currency) {
        const quoted = getDeliveryOptionPrice(shippingMethodId, eligibilitySubtotal, order.currency, countryCode);
        if (quoted !== null) return fromMinorUnits(toMinorUnits(quoted));
      }
    }
    if (isShippingMethodId(shippingMethodId)) {
      return fromMinorUnits(
        toMinorUnits(getShippingPrice(shippingMethodId as ShippingMethodId, eligibilitySubtotal, order.currency, countryCode)),
      );
    }
    return fromMinorUnits(toMinorUnits(order.quoted_shipping_fee ?? order.shipping_fee ?? 0));
  }, [pricingInputsChanged, shippingMethodId, countryCode, order.currency, order.quoted_shipping_fee, order.shipping_fee, subtotalCents, parsedDiscountCents]);

  const effectiveShipping = useMemo(() => {
    if (!pricingInputsChanged) return fromMinorUnits(toMinorUnits(order.shipping_fee ?? 0));
    if (!shippingFeeIsManual) return systemQuotedShipping;
    const val = Number(manualShippingInput);
    return Number.isFinite(val) && val >= 0 ? fromMinorUnits(toMinorUnits(val)) : 0;
  }, [pricingInputsChanged, order.shipping_fee, shippingFeeIsManual, manualShippingInput, systemQuotedShipping]);

  const draftTotals = useMemo(
    () =>
      pricingInputsChanged
        ? computeDraftOrderTotals({
            items,
            discount: parsedDiscount,
            shippingFee: effectiveShipping,
            paymentFeeRate: Number(order.payment_fee_rate ?? 0),
          })
        : {
            subtotal: fromMinorUnits(toMinorUnits(order.subtotal)),
            discount: fromMinorUnits(toMinorUnits(order.discount ?? 0)),
            shippingFee: effectiveShipping,
            total: fromMinorUnits(toMinorUnits(order.total)),
            paymentFee: fromMinorUnits(toMinorUnits(order.payment_fee ?? 0)),
            finalTotal: fromMinorUnits(toMinorUnits(order.final_total ?? order.total)),
          },
    [pricingInputsChanged, items, parsedDiscount, effectiveShipping, order.payment_fee_rate, order.subtotal, order.discount, order.total, order.payment_fee, order.final_total],
  );
  const previewFinalTotal = draftTotals.finalTotal;

  const previewAmounts = useMemo(
    () =>
      computeOrderAmounts({
        subtotal: draftTotals.subtotal,
        discount: draftTotals.discount,
        shipping_fee: draftTotals.shippingFee,
        payment_fee: draftTotals.paymentFee,
        total: draftTotals.total,
        final_total: draftTotals.finalTotal,
        paid_amount: order.paid_amount,
        status: order.status,
        payment_confirmed_at: order.payment_confirmed_at,
        currency: order.currency,
      }),
    [draftTotals, order.paid_amount, order.status, order.payment_confirmed_at, order.currency],
  );

  const originalFinalTotal = fromMinorUnits(toMinorUnits(order.final_total ?? order.total ?? 0));
  const totalDelta = fromMinorUnits(toMinorUnits(previewFinalTotal) - toMinorUnits(originalFinalTotal));
  const isPaidOrder = order.payment_status === "payment_confirmed";
  const hasRecordedPaid = previewAmounts.paidAmount !== null && previewAmounts.paidAmount > 0;
  const freeThreshold = getFreeShippingThreshold(order.currency);

  const sizeChangedPhotoWarnings = useMemo(
    () =>
      items
        .filter((item) => item.id !== undefined && (item.photoCount || 0) > 0 && item.originalSize && item.size.trim() !== item.originalSize)
        .map((item) => `${item.title}（原尺码 ${item.originalSize} → ${item.size}，含 ${item.photoCount} 张实拍）`),
    [items],
  );

  function handleCountryChange(nextCode: string) {
    setCountryCode(nextCode);
    const matchingOpts = getDeliveryOptionsForCountry(nextCode, order.currency).filter(
      (opt) => opt.currency === order.currency,
    );
    if (matchingOpts.length > 0 && !matchingOpts.some((opt) => opt.id === shippingMethodId)) {
      const recommended = matchingOpts.find((opt) => opt.recommended) || matchingOpts[0];
      setShippingMethodId(recommended.id);
    }
  }

  function handleUkAddressSelect(address: UkAddressResult) {
    setAddressLine1(address.line1);
    setAddressLine2(address.line2 || "");
    setCity(address.city);
    setCounty(address.county || "");
    setPostcode(address.postcode);
    setShowUkPostcodeLookup(false);
  }

  async function handleSearchCatalog() {
    const q = catalogQuery.trim();
    if (!q || catalogLoading) return;
    setCatalogLoading(true);
    setCatalogError("");
    try {
      const params = new URLSearchParams({ q, limit: "10", status: "active" });
      const res = await fetch(`/api/admin/products?${params.toString()}`, { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as { products?: CatalogSearchProduct[]; error?: string } | null;
      if (!res.ok || !data || !Array.isArray(data.products)) {
        setCatalogError(data?.error || "搜索商品目录失败。");
        return;
      }
      setCatalogResults(data.products);
      const nextSizes: Record<string, string> = {};
      for (const p of data.products) {
        const sizes = catalogProductSizes(p);
        nextSizes[p.product_code] = sizes[0] || "";
      }
      setSelectedSizesByCode(nextSizes);
      if (data.products.length === 0) {
        setCatalogError("未找到匹配的商品。");
      }
    } catch {
      setCatalogError("搜索商品时发生网络错误。");
    } finally {
      setCatalogLoading(false);
    }
  }

  function handleAddCatalogProduct(product: CatalogSearchProduct) {
    if (recentlyAddedCode === product.product_code) return;
    const sizes = catalogProductSizes(product);
    const chosenSize = (selectedSizesByCode[product.product_code] || sizes[0] || "").trim();
    if (!chosenSize) {
      setCatalogError(`请先为商品 ${product.product_code} 填写或选择尺码。`);
      return;
    }
    const unitPrice = catalogProductPrice(product, order.currency);
    const imageUrl = product.images?.[0]?.imageUrl || product.images?.[0]?.image_url || null;
    setRecentlyAddedCode(product.product_code);
    window.setTimeout(() => {
      setRecentlyAddedCode((curr) => (curr === product.product_code ? "" : curr));
    }, 350);
    setItems((curr) => [
      ...curr,
      {
        key: `new-${product.product_code}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        product_code: product.product_code,
        title: product.title,
        image_url: imageUrl,
        size: chosenSize,
        color: null,
        quantity: 1,
        unit_price: unitPrice,
        availableSizes: sizes,
      },
    ]);
    setCatalogError("");
  }

  function updateItem(key: string, patch: Partial<DraftOrderItem>) {
    setItems((curr) => curr.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  }

  function removeItem(key: string) {
    if (items.length <= 1) {
      setError("订单至少需要保留 1 件商品。");
      return;
    }
    const target = items.find((item) => item.key === key);
    if (target?.id !== undefined && (photoCountByItemId.get(target.id) || 0) > 0) {
      const count = photoCountByItemId.get(target.id) || 0;
      setRemovedPhotoItemWarnings((prev) => [
        ...prev,
        `已移除含 ${count} 张实拍的商品「${target.title} (${target.size})」，保存后原实拍将转入「未指定商品的历史实拍」，绝不会删除共享 R2 文件。`,
      ]);
    }
    setItems((curr) => curr.filter((item) => item.key !== key));
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (items.length === 0) {
      setError("订单至少需要保留 1 件商品。");
      return;
    }
    if (countryCurrencyMismatch) {
      const targetCur = getCheckoutCurrency(countryCode, order.currency);
      setError(`目标配送国家 (${countryCode}) 默认币种为 ${targetCur}，与原订单币种 (${order.currency}) 不一致，系统不支持跨币种直接换算。`);
      return;
    }
    for (const item of items) {
      if (!item.size.trim()) {
        setError(`商品 ${item.product_code} 必须填写尺码。`);
        return;
      }
      if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) {
        setError(`商品 ${item.product_code} 的数量必须为 1–99 之间的正整数。`);
        return;
      }
      if (!Number.isFinite(item.unit_price) || item.unit_price < 0) {
        setError(`商品 ${item.product_code} 的单价必须为有效的非负金额。`);
        return;
      }
    }

    const discountVal = Number(discountInput);
    if (!Number.isFinite(discountVal) || discountVal < 0 || toMinorUnits(discountVal) > subtotalCents) {
      setError("折扣金额必须介于 0 与商品小计之间。");
      return;
    }
    if (shippingFeeIsManual) {
      const mShip = Number(manualShippingInput);
      if (!Number.isFinite(mShip) || mShip < 0) {
        setError("手动运费必须为有效的非负金额。");
        return;
      }
    }

    setSaving(true);
    setError("");
    setIsConflict(false);

    try {
      const idempotencyKey = `edit-${order.order_number}-v${order.edit_version}-${Date.now()}`;
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(order.order_number)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          action: "edit_order",
          expectedEditVersion: order.edit_version,
          expectedUpdatedAt: order.updated_at,
          idempotencyKey,
          customer: {
            customer_name: customerName.trim(),
            email: email.trim(),
            phone: phone.trim(),
            country_code: countryCode,
            country_name: getCheckoutCountryName(countryCode) || order.country_name,
            address_line1: addressLine1.trim(),
            address_line2: addressLine2.trim(),
            city: city.trim(),
            county: county.trim(),
            postcode: postcode.trim(),
          },
          items: items.map((item) => ({
            ...(item.id !== undefined ? { id: item.id } : {}),
            product_code: item.product_code,
            size: item.size.trim(),
            quantity: Number(item.quantity),
            unit_price: Number(item.unit_price),
            color: item.color,
          })),
          shippingMethodId,
          shippingFeeIsManual,
          manualShippingFee: shippingFeeIsManual ? Number(manualShippingInput) : null,
          discount: Number(discountInput),
          editReason: editReason.trim(),
          syncCrmAddress,
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        order?: AdminOrderDetail;
        crmAddressSynced?: boolean;
        code?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.order) {
        if (res.status === 409 && data?.code === "ORDER_CONFLICT") {
          setIsConflict(true);
        }
        setError(data?.error || "保存订单修改失败，数据库未发生变更，请检查后重试。");
        return;
      }

      onSaved(data.order, Boolean(data.crmAddressSynced));
    } catch {
      setError("网络请求失败，数据库未发生变更，请稍后重试。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className={styles.modalBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label="编辑订单"
      data-testid="order-edit-modal"
    >
      <div className={`${styles.modalDialog} ${styles.modalDialogWide}`}>
        <div className={styles.modalHead}>
          <h3>
            编辑订单 · <span className={styles.mono}>{order.order_number}</span>
            <span style={{ marginLeft: 8, fontSize: 12, fontWeight: 500, color: "#52637a" }}>
              币种锁定：{order.currency} · 版本 v{order.edit_version}
            </span>
          </h3>
          <button type="button" className={`${styles.btn} ${styles.btnSm}`} disabled={saving} onClick={onClose}>
            关闭
          </button>
        </div>

        <form onSubmit={(e) => void handleSave(e)} style={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
          <div className={styles.modalBody}>
            {(isPaidOrder || hasRecordedPaid) ? (
              <div className={styles.alertWarn} style={{ marginBottom: 14 }} data-testid="paid-order-protection-banner">
                <strong>{isPaidOrder ? "已付款订单保护提示：" : "部分付款订单提示："}</strong>
                修改订单金额不会自动篡改、删除历史实付记录，也不会自动发起收款或退款。
                {previewAmounts.paidAmount !== null ? (
                  <div style={{ marginTop: 4 }} data-testid="edit-paid-summary-line">
                    实际已付款：<strong>{formatMoney(previewAmounts.paidAmount, order.currency)}</strong>
                    {previewAmounts.remainingBalance > 0 ? (
                      <>
                        {" · "}调整后剩余待付：<strong>{formatMoney(previewAmounts.remainingBalance, order.currency)}</strong>
                      </>
                    ) : null}
                    {previewAmounts.overpayment > 0 ? (
                      <>
                        {" · "}调整后多付款差额：<strong>{formatMoney(previewAmounts.overpayment, order.currency)}</strong>（不自动退款）
                      </>
                    ) : null}
                    {previewAmounts.remainingBalance === 0 && previewAmounts.overpayment === 0 ? " · 已全额结清" : null}
                  </div>
                ) : (
                  <div style={{ marginTop: 4 }}>
                    历史已付款订单未记录精确实付金额，系统不会假定实付金额等于原订单总额，请人工核对实际到账金额与差额。
                  </div>
                )}
              </div>
            ) : null}

            {(sizeChangedPhotoWarnings.length > 0 || removedPhotoItemWarnings.length > 0) ? (
              <div className={styles.alertWarn} style={{ marginBottom: 14 }} data-testid="edit-photo-identity-warning">
                <strong>商品实拍关联提醒：</strong>
                {sizeChangedPhotoWarnings.map((msg, i) => (
                  <div key={`sz-${i}`} style={{ marginTop: 3 }}>{msg}（修改尺码后请核对原实拍是否仍匹配）</div>
                ))}
                {removedPhotoItemWarnings.map((msg, i) => (
                  <div key={`rm-${i}`} style={{ marginTop: 3 }}>{msg}</div>
                ))}
              </div>
            ) : null}

            {countryCurrencyMismatch ? (
              <div role="alert" className={styles.alertError} style={{ marginBottom: 14 }} data-testid="edit-cross-currency-error">
                目标配送国家 ({countryCode}) 对应币种为 {getCheckoutCurrency(countryCode, order.currency)}，与原订单币种 ({order.currency}) 不一致。系统不支持跨币种直接换算，请保持同币种国家。
              </div>
            ) : null}

            {error ? (
              <div role="alert" className={styles.alertError} style={{ marginBottom: 14 }} data-testid="edit-modal-error">
                <div>{error}</div>
                {isConflict ? (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnSm}`}
                    style={{ marginTop: 8 }}
                    onClick={onConflictReload}
                    data-testid="edit-conflict-reload-btn"
                  >
                    重新加载最新订单数据
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* 1. 商品明细编辑 */}
            <div className={styles.editSection}>
              <h4 className={styles.editSectionTitle}>1. 商品明细编辑（保留原订单商品名称、图片及历史快照）</h4>

              <div className={styles.tableScroll}>
                <table className={styles.table} style={{ minWidth: 680 }} data-testid="edit-items-table">
                  <thead>
                    <tr>
                      <th>商品</th>
                      <th style={{ width: 140 }}>尺码</th>
                      <th style={{ width: 92 }}>数量</th>
                      <th style={{ width: 120 }}>单价 ({order.currency})</th>
                      <th className={styles.numCell} style={{ width: 110 }}>小计</th>
                      <th style={{ width: 72, textAlign: "right" }}>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, idx) => (
                      <tr key={item.key} data-testid={`edit-item-row-${idx}`}>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            {item.image_url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={item.image_url}
                                alt=""
                                style={{ width: 38, height: 38, objectFit: "cover", borderRadius: 4, border: "1px solid #dce4ee", flexShrink: 0 }}
                              />
                            ) : null}
                            <div>
                              <div style={{ fontWeight: 600, color: "#17253b" }}>{item.title}</div>
                              <div style={{ fontSize: 11.5, color: "#52637a" }}>
                                <span className={styles.mono}>{item.product_code}</span>
                                {item.isDelisted ? <span className={`${styles.badge} ${styles.badgeDelisted}`} style={{ marginLeft: 6 }}>已下架·保留快照</span> : null}
                                {(item.photoCount || 0) > 0 ? <span className={`${styles.badge} ${styles.badgeShipment}`} style={{ marginLeft: 6 }}>含 {item.photoCount} 张实拍</span> : null}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td>
                          {item.availableSizes && item.availableSizes.length > 0 ? (
                            <select
                              aria-label={`商品 ${item.product_code} 尺码`}
                              value={item.size}
                              onChange={(e) => updateItem(item.key, { size: e.target.value })}
                              className={styles.inputField}
                              data-testid={`edit-item-size-${idx}`}
                            >
                              {!item.availableSizes.includes(item.size) ? (
                                <option value={item.size}>{item.size}</option>
                              ) : null}
                              {item.availableSizes.map((s) => (
                                <option key={s} value={s}>{s}</option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              required
                              aria-label={`商品 ${item.product_code} 尺码`}
                              value={item.size}
                              onChange={(e) => updateItem(item.key, { size: e.target.value })}
                              className={styles.inputField}
                              data-testid={`edit-item-size-${idx}`}
                            />
                          )}
                        </td>
                        <td>
                          <input
                            type="number"
                            min={1}
                            max={99}
                            step={1}
                            required
                            aria-label={`商品 ${item.product_code} 数量`}
                            value={item.quantity}
                            onChange={(e) => updateItem(item.key, { quantity: Math.max(1, Math.min(99, Number.parseInt(e.target.value || "1", 10) || 1)) })}
                            className={styles.inputField}
                            data-testid={`edit-item-qty-${idx}`}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            required
                            aria-label={`商品 ${item.product_code} 单价`}
                            value={item.unit_price}
                            onChange={(e) => updateItem(item.key, { unit_price: Math.max(0, Number(e.target.value) || 0) })}
                            className={styles.inputField}
                            data-testid={`edit-item-price-${idx}`}
                          />
                        </td>
                        <td className={styles.numCell} style={{ fontWeight: 600 }}>
                          {formatMoney(fromMinorUnits(computeLineTotalCents(item.unit_price, item.quantity)), order.currency)}
                        </td>
                        <td style={{ textAlign: "right" }}>
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnSm} ${styles.btnDangerOutline}`}
                            disabled={items.length <= 1}
                            onClick={() => removeItem(item.key)}
                            data-testid={`edit-item-remove-${idx}`}
                          >
                            移除
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Add product from catalog */}
              <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px dashed #dce4ee" }}>
                <div className={styles.fieldLabel}>从现有商品目录添加商品（读取真实可用尺码）</div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input
                    type="search"
                    value={catalogQuery}
                    onChange={(e) => setCatalogQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleSearchCatalog();
                      }
                    }}
                    placeholder="输入商品编号、标题或品牌搜索目录…"
                    className={styles.inputField}
                    style={{ flex: 1, minWidth: 220 }}
                    data-testid="edit-catalog-search-input"
                  />
                  <button
                    type="button"
                    className={styles.btn}
                    disabled={catalogLoading}
                    onClick={() => void handleSearchCatalog()}
                    data-testid="edit-catalog-search-btn"
                  >
                    {catalogLoading ? "搜索中…" : "搜索商品"}
                  </button>
                </div>
                {catalogError ? <div style={{ marginTop: 6, fontSize: 12, color: "#a32636" }}>{catalogError}</div> : null}

                {catalogResults.length > 0 ? (
                  <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 6, maxHeight: 200, overflowY: "auto" }} data-testid="edit-catalog-results">
                    {catalogResults.map((prod) => {
                      const sizes = catalogProductSizes(prod);
                      const price = catalogProductPrice(prod, order.currency);
                      return (
                        <div
                          key={prod.product_code}
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            padding: "7px 10px",
                            border: "1px solid #e3e9f2",
                            borderRadius: 6,
                            background: "#f8fafd",
                            fontSize: 12.5,
                          }}
                        >
                          <div style={{ flex: 1, minWidth: 200 }}>
                            <strong>{prod.title}</strong>
                            <div style={{ fontSize: 11.5, color: "#52637a" }}>
                              <span className={styles.mono}>{prod.product_code}</span> · {formatMoney(price, order.currency)}
                              {sizes.length > 0 ? ` · 可用尺码：${sizes.join(" / ")}` : " · 无预设尺码"}
                            </div>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            {sizes.length > 0 ? (
                              <select
                                aria-label={`选择 ${prod.product_code} 尺码`}
                                value={selectedSizesByCode[prod.product_code] || sizes[0]}
                                onChange={(e) => setSelectedSizesByCode((curr) => ({ ...curr, [prod.product_code]: e.target.value }))}
                                className={styles.selectInput}
                                style={{ height: 30, fontSize: 12 }}
                                data-testid={`catalog-size-select-${prod.product_code}`}
                              >
                                {sizes.map((s) => (
                                  <option key={s} value={s}>{s}</option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type="text"
                                placeholder="输入尺码"
                                value={selectedSizesByCode[prod.product_code] || ""}
                                onChange={(e) => setSelectedSizesByCode((curr) => ({ ...curr, [prod.product_code]: e.target.value }))}
                                className={styles.inputField}
                                style={{ width: 96, height: 30, fontSize: 12 }}
                              />
                            )}
                            <button
                              type="button"
                              className={`${styles.btn} ${styles.btnSm} ${styles.btnPrimary}`}
                              disabled={recentlyAddedCode === prod.product_code}
                              onClick={() => handleAddCatalogProduct(prod)}
                              data-testid={`catalog-add-btn-${prod.product_code}`}
                            >
                              {recentlyAddedCode === prod.product_code ? "已添加" : "添加"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            </div>

            {/* 2. 客户与收货地址编辑 */}
            <div className={styles.editSection}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                <h4 className={styles.editSectionTitle} style={{ margin: 0 }}>2. 客户信息与收货地址</h4>
                {countryCode === "GB" ? (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnSm}`}
                    onClick={() => setShowUkPostcodeLookup((v) => !v)}
                    data-testid="toggle-uk-postcode-lookup"
                  >
                    {showUkPostcodeLookup ? "收起 UK Postcode 查询" : "UK Postcode 自动查址"}
                  </button>
                ) : null}
              </div>

              {countryCode === "GB" && showUkPostcodeLookup ? (
                <div style={{ marginBottom: 12, padding: 10, border: "1px solid #d5e2f5", borderRadius: 8, background: "#f8fbff" }}>
                  <UkPostcodeLookup
                    postcode={postcode}
                    onPostcodeChange={setPostcode}
                    onAddressSelect={handleUkAddressSelect}
                    onManualEntry={() => setShowUkPostcodeLookup(false)}
                  />
                </div>
              ) : null}

              <div className={styles.editGrid3}>
                <label>
                  <span className={styles.fieldLabel}>收件人姓名 *</span>
                  <input required value={customerName} onChange={(e) => setCustomerName(e.target.value)} className={styles.inputField} data-testid="edit-customer-name" />
                </label>
                <label>
                  <span className={styles.fieldLabel}>联系电话 *</span>
                  <input required value={phone} onChange={(e) => setPhone(e.target.value)} className={styles.inputField} data-testid="edit-customer-phone" />
                </label>
                <label>
                  <span className={styles.fieldLabel}>邮箱 *</span>
                  <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={styles.inputField} data-testid="edit-customer-email" />
                </label>
              </div>

              <div className={styles.editGrid3} style={{ marginTop: 10 }}>
                <label>
                  <span className={styles.fieldLabel}>配送国家 *</span>
                  <select value={countryCode} onChange={(e) => handleCountryChange(e.target.value)} className={styles.inputField} data-testid="edit-country-code">
                    {!checkoutCountries.some((c) => c.code === countryCode) ? (
                      <option value={countryCode}>{order.country_name} ({countryCode})</option>
                    ) : null}
                    {checkoutCountries.map((c) => (
                      <option key={c.code} value={c.code}>{c.name} ({c.code})</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className={styles.fieldLabel}>城市 *</span>
                  <input required value={city} onChange={(e) => setCity(e.target.value)} className={styles.inputField} data-testid="edit-city" />
                </label>
                <label>
                  <span className={styles.fieldLabel}>邮编 *</span>
                  <input required value={postcode} onChange={(e) => setPostcode(e.target.value)} className={styles.inputField} data-testid="edit-postcode" />
                </label>
              </div>

              <div className={styles.editGrid2} style={{ marginTop: 10 }}>
                <label>
                  <span className={styles.fieldLabel}>收货地址第一行 *</span>
                  {MAPBOX_ACCESS_TOKEN ? (
                    <AddressAutofill
                      accessToken={MAPBOX_ACCESS_TOKEN}
                      options={{ country: countryCode }}
                      onRetrieve={(res) => {
                        const feature = res?.features?.[0];
                        if (!feature?.properties) return;
                        const p = feature.properties;
                        if (p.address_line1) setAddressLine1(p.address_line1);
                        if (p.address_line2) setAddressLine2(p.address_line2);
                        if (p.address_level2) setCity(p.address_level2);
                        if (p.address_level1) setCounty(p.address_level1);
                        if (p.postcode) setPostcode(p.postcode);
                      }}
                    >
                      <input
                        required
                        autoComplete="address-line1"
                        value={addressLine1}
                        onChange={(e) => setAddressLine1(e.target.value)}
                        className={styles.inputField}
                        data-testid="edit-address-line1"
                      />
                    </AddressAutofill>
                  ) : (
                    <input
                      required
                      value={addressLine1}
                      onChange={(e) => setAddressLine1(e.target.value)}
                      className={styles.inputField}
                      data-testid="edit-address-line1"
                    />
                  )}
                </label>
                <label>
                  <span className={styles.fieldLabel}>收货地址第二行（选填）</span>
                  <input value={addressLine2} onChange={(e) => setAddressLine2(e.target.value)} className={styles.inputField} data-testid="edit-address-line2" />
                </label>
              </div>

              <div className={styles.editGrid2} style={{ marginTop: 10 }}>
                <label>
                  <span className={styles.fieldLabel}>郡 / 省 / 州（选填）</span>
                  <input value={county} onChange={(e) => setCounty(e.target.value)} className={styles.inputField} data-testid="edit-county" />
                </label>
                <div style={{ display: "flex", alignItems: "flex-end", paddingBottom: 6 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "#354963", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={syncCrmAddress}
                      onChange={(e) => setSyncCrmAddress(e.target.checked)}
                      data-testid="edit-sync-crm-checkbox"
                    />
                    <span>同时同步更新关联的 CRM 客户默认收货地址（默认不覆盖 CRM 档案）</span>
                  </label>
                </div>
              </div>
            </div>

            {/* 3. 物流方式、折扣与金额设置 */}
            <div className={styles.editSection}>
              <h4 className={styles.editSectionTitle}>3. 运费、折扣与金额核算（原订单币种：{order.currency}，包邮门槛：{formatMoney(freeThreshold, order.currency)}）</h4>
              <div className={styles.editGrid3}>
                <label>
                  <span className={styles.fieldLabel}>物流方式（沿用现行报价规则）</span>
                  <select
                    value={shippingMethodId}
                    onChange={(e) => setShippingMethodId(e.target.value)}
                    className={styles.inputField}
                    data-testid="edit-shipping-method"
                  >
                    {!deliveryOptions.some((opt) => opt.id === shippingMethodId) ? (
                      <option value={shippingMethodId}>
                        {order.shipping_method_label}（原订单选项）
                      </option>
                    ) : null}
                    {deliveryOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label} · {formatMoney(opt.price, opt.currency)}{opt.freeShippingEligible ? "（可包邮）" : "（不包邮）"}
                      </option>
                    ))}
                  </select>
                </label>

                <label>
                  <span className={styles.fieldLabel}>订单折扣 ({order.currency})</span>
                  <input
                    type="number"
                    min={0}
                    max={subtotal}
                    step="0.01"
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value)}
                    className={styles.inputField}
                    data-testid="edit-discount-input"
                  />
                </label>

                <div>
                  <span className={styles.fieldLabel}>系统报价运费</span>
                  <div style={{ height: 35, display: "flex", alignItems: "center", fontSize: 13.5, fontWeight: 600, color: "#17253b" }} data-testid="edit-system-shipping-quote">
                    {systemQuotedShipping === 0 ? "Free（满额包邮）" : formatMoney(systemQuotedShipping, order.currency)}
                  </div>
                </div>
              </div>

              <div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: "#263a55", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={shippingFeeIsManual}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setShippingFeeIsManual(next);
                      if (next && !manualShippingInput) setManualShippingInput(String(systemQuotedShipping));
                    }}
                    data-testid="edit-manual-shipping-toggle"
                  />
                  <span>启用后台手动运费（保留原始系统报价不覆盖）</span>
                </label>

                {shippingFeeIsManual ? (
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                    <span>手动运费 ({order.currency})：</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={manualShippingInput}
                      onChange={(e) => setManualShippingInput(e.target.value)}
                      className={styles.inputField}
                      style={{ width: 120 }}
                      data-testid="edit-manual-shipping-input"
                    />
                  </label>
                ) : null}
              </div>

              <div style={{ marginTop: 10 }}>
                <label>
                  <span className={styles.fieldLabel}>本次修改说明（写入审计记录，选填）</span>
                  <input type="text" value={editReason} onChange={(e) => setEditReason(e.target.value)} placeholder="如：客户在 WhatsApp 要求更换尺码并加购一件" className={styles.inputField} data-testid="edit-reason-input" />
                </label>
              </div>
            </div>

            {/* 4. 修改前后金额对比 */}
            <div className={styles.compareBar} data-testid="edit-amount-comparison">
              <div>
                <div className={styles.compareLabel}>调整前订单总额</div>
                <div className={styles.compareVal}>{formatMoney(originalFinalTotal, order.currency)}</div>
              </div>
              <div>
                <div className={styles.compareLabel}>调整后商品小计</div>
                <div className={styles.compareVal}>{formatMoney(subtotal, order.currency)}</div>
              </div>
              <div>
                <div className={styles.compareLabel}>折扣 / 运费</div>
                <div className={styles.compareVal} style={{ fontSize: 14 }}>
                  -{formatMoney(parsedDiscount, order.currency)} / {shippingFeeIsManual ? "手动 " : ""}{formatMoney(effectiveShipping, order.currency)}
                </div>
              </div>
              <div>
                <div className={styles.compareLabel}>调整后订单总额（服务端最终校验）</div>
                <div className={styles.compareVal} style={{ color: "#194ca8" }} data-testid="edit-preview-final-total">
                  {formatMoney(previewFinalTotal, order.currency)}
                </div>
              </div>
              <div>
                <div className={styles.compareLabel}>总额变化</div>
                <div className={styles.compareVal} style={{ color: totalDelta === 0 ? "#52637a" : totalDelta > 0 ? "#9a3412" : "#176646" }}>
                  {totalDelta > 0 ? "+" : ""}{formatMoney(totalDelta, order.currency)}
                </div>
              </div>
              {previewAmounts.paidAmount !== null ? (
                <>
                  <div>
                    <div className={styles.compareLabel}>实际已付款</div>
                    <div className={styles.compareVal} style={{ color: "#176646" }} data-testid="edit-compare-paid-amount">
                      {formatMoney(previewAmounts.paidAmount, order.currency)}
                    </div>
                  </div>
                  <div>
                    <div className={styles.compareLabel}>{previewAmounts.overpayment > 0 ? "多付款差额" : "调整后剩余待付"}</div>
                    <div
                      className={styles.compareVal}
                      style={{ color: previewAmounts.overpayment > 0 ? "#8c4d04" : previewAmounts.remainingBalance > 0 ? "#9a3412" : "#176646" }}
                      data-testid="edit-compare-remaining-balance"
                    >
                      {previewAmounts.overpayment > 0
                        ? formatMoney(previewAmounts.overpayment, order.currency)
                        : formatMoney(previewAmounts.remainingBalance, order.currency)}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </div>

          <div className={styles.modalFoot}>
            <button type="button" className={styles.btn} disabled={saving} onClick={onClose} data-testid="edit-cancel-btn">
              取消修改
            </button>
            <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`} disabled={saving || countryCurrencyMismatch} data-testid="edit-save-btn">
              {saving ? "正在保存并校验…" : "保存修改"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
