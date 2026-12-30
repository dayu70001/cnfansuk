"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { LightboxSlide } from "@/components/admin/OrderImageLightbox";
import { copyActualImageToClipboard, triggerManualImageDownload } from "@/lib/adminImageClipboard";

const OrderCustomerManagerModal = dynamic(
  () => import("@/components/admin/OrderCustomerManagerModal").then((mod) => mod.OrderCustomerManagerModal),
  { ssr: false },
);
const OrderEditModal = dynamic(
  () => import("@/components/admin/OrderEditModal").then((mod) => mod.OrderEditModal),
  { ssr: false },
);
const OrderImageLightbox = dynamic(
  () => import("@/components/admin/OrderImageLightbox").then((mod) => mod.OrderImageLightbox),
  { ssr: false },
);
const OrderStructuredMediaModal = dynamic(
  () => import("@/components/admin/OrderStructuredMediaModal").then((mod) => mod.OrderStructuredMediaModal),
  { ssr: false },
);
import {
  canEditAdminOrderCore,
  formatAdminDateTime,
  ORDER_CHANGE_ACTION_LABELS,
  ORDER_FIELD_LABELS,
  SIMPLE_ORDER_STATUS_LABELS,
  type AdminOrderDetail,
  type AdminOrderItemDetail,
  type AdminSimpleOrderStatus,
} from "@/lib/adminOrderTypes";
import { formatMoney } from "@/lib/formatMoney";
import { computeOrderAmounts, fromMinorUnits, toMinorUnits } from "@/lib/orderAmounts";
import {
  formatOrderAddressForCopy,
  getOrderAddressFields,
  type OrderDisplaySnapshot,
} from "@/lib/orderDisplayFields";
import styles from "./AdminOrdersV2.module.css";

type CrmCustomerBrief = {
  id: string;
  customer_id?: string;
  customer_code: string;
  name: string;
  nickname?: string;
  email?: string;
  whatsapp_raw?: string;
};

function normalizeCrmCustomer(raw: Partial<CrmCustomerBrief> | null | undefined): CrmCustomerBrief | null {
  if (!raw) return null;
  const resolvedId = raw.id || raw.customer_id || "";
  if (!resolvedId) return null;
  return {
    id: resolvedId,
    customer_code: raw.customer_code || "",
    name: raw.name || "",
    nickname: raw.nickname || "",
    email: raw.email || "",
    whatsapp_raw: raw.whatsapp_raw || "",
  };
}

function simpleStatusBadgeClass(status: AdminSimpleOrderStatus): string {
  switch (status) {
    case "paid":
      return styles.badgeSuccess;
    case "pending_payment":
      return styles.badgePending;
    case "cancelled":
      return styles.badgeMuted;
  }
}

function safeReturnOrdersHref(raw: string | null): string {
  if (!raw) return "/admin/orders";
  if (raw.startsWith("/admin/orders") && !raw.startsWith("//")) return raw;
  return "/admin/orders";
}

async function copyPlainText(value: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

export function AdminOrderDetailV2({
  orderNumber,
  initialOrder = null,
  initialError = "",
}: {
  orderNumber: string;
  initialOrder?: AdminOrderDetail | null;
  initialError?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const backHref = safeReturnOrdersHref(searchParams.get("returnTo"));

  const hasInitialOrder = Boolean(initialOrder && initialOrder.order_number === orderNumber);
  const [order, setOrder] = useState<AdminOrderDetail | null>(hasInitialOrder ? initialOrder : null);
  const [loading, setLoading] = useState(!hasInitialOrder && !initialError);
  const [reloadTick, setReloadTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(hasInitialOrder ? "" : initialError);
  const [notice, setNotice] = useState("");
  const consumedSsrOrderRef = useRef<string>(hasInitialOrder || initialError ? orderNumber : "");

  // CRM association state (inline in current order workspace!)
  const [crmLoading, setCrmLoading] = useState(true);
  const [linkedCustomer, setLinkedCustomer] = useState<CrmCustomerBrief | null>(null);
  const [possibleMatches, setPossibleMatches] = useState<CrmCustomerBrief[]>([]);
  const [crmNeedsConfirm, setCrmNeedsConfirm] = useState(false);
  const [crmBusy, setCrmBusy] = useState(false);
  const [crmMessage, setCrmMessage] = useState("");
  const [customerModalId, setCustomerModalId] = useState<string | null>(null);

  // Copy feedback (address & primary product image)
  const [copyFeedback, setCopyFeedback] = useState<{
    key: string;
    ok: boolean;
    text: string;
    fallbackUrl?: string;
    downloadName?: string;
  } | null>(null);
  const [copyingImageKey, setCopyingImageKey] = useState("");

  // In-page modals
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [confirmPayModalOpen, setConfirmPayModalOpen] = useState(false);
  const [paidAmountInput, setPaidAmountInput] = useState("");
  const [confirmPayIdempotencyKey, setConfirmPayIdempotencyKey] = useState("");
  const [lightboxSlide, setLightboxSlide] = useState<LightboxSlide | null>(null);

  // V2.2.3 Multi-item folding (by order line count; preserves expansion on photo upload / order edit)
  const [visibleRowCount, setVisibleRowCount] = useState(3);

  // V2.2.3 Structured real-photo upload modal (reuses MediaV3CaseEditor + Taxonomy 2.0 templates)
  const [mediaModalState, setMediaModalState] = useState<{ open: boolean; itemId: number | null }>({
    open: false,
    itemId: null,
  });
  const [removingLegacyKey, setRemovingLegacyKey] = useState("");

  // Order confirmation PNG modal ("生成订单" — single complete long PNG, auto-invalidates on edits/payment)
  const [pngModalOpen, setPngModalOpen] = useState(false);
  const [pngLoading, setPngLoading] = useState(false);
  const [pngBlob, setPngBlob] = useState<Blob | null>(null);
  const [pngPreviewUrl, setPngPreviewUrl] = useState("");
  const [pngDimensions, setPngDimensions] = useState<{ width: number; height: number } | null>(null);
  const [pngError, setPngError] = useState("");
  const [pngWarn, setPngWarn] = useState("");
  const [pngCopyStatus, setPngCopyStatus] = useState("");

  // Silent background refresh (preserves scroll position & fold expansion state!)
  const refreshOrderSilently = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(orderNumber)}`, { cache: "no-store" });
      if (res.status === 401) {
        router.replace("/admin/login");
        return;
      }
      const data = (await res.json().catch(() => null)) as { order?: AdminOrderDetail } | null;
      if (res.ok && data?.order) {
        setOrder(data.order);
      }
    } catch {
      // Keep current visible order state on transient network failure
    }
  }, [orderNumber, router]);

  const reloadOrder = useCallback(() => {
    setLoading(true);
    setReloadTick((t) => t + 1);
  }, []);

  const loadCrmLookup = useCallback(async () => {
    setCrmLoading(true);
    try {
      const res = await fetch(`/api/admin/customers/orders/lookup?orderNumber=${encodeURIComponent(orderNumber)}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => null)) as {
        linkedCustomer?: CrmCustomerBrief | null;
        possibleMatches?: CrmCustomerBrief[];
      } | null;
      if (res.ok && data) {
        setLinkedCustomer(normalizeCrmCustomer(data.linkedCustomer));
        setPossibleMatches(
          Array.isArray(data.possibleMatches)
            ? data.possibleMatches.map(normalizeCrmCustomer).filter((c): c is CrmCustomerBrief => Boolean(c))
            : [],
        );
      }
    } catch {
      // Non-fatal lookup failure
    } finally {
      setCrmLoading(false);
    }
  }, [orderNumber]);

  useEffect(() => {
    if (reloadTick === 0 && consumedSsrOrderRef.current && consumedSsrOrderRef.current === orderNumber) {
      consumedSsrOrderRef.current = "";
      return;
    }
    const controller = new AbortController();
    fetch(`/api/admin/orders/${encodeURIComponent(orderNumber)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (controller.signal.aborted) return;
        if (res.status === 401) {
          router.replace("/admin/login");
          return;
        }
        const data = (await res.json().catch(() => null)) as { order?: AdminOrderDetail; error?: string } | null;
        if (controller.signal.aborted) return;
        if (!res.ok || !data?.order) {
          setError(data?.error || "未找到该订单。");
          setOrder(null);
          setLoading(false);
          return;
        }
        setOrder(data.order);
        setError("");
        setLoading(false);
      })
      .catch((cause) => {
        if (controller.signal.aborted || (cause instanceof Error && cause.name === "AbortError")) return;
        setError("读取订单详情失败，请稍后重试。");
        setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [orderNumber, reloadTick, router]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/admin/customers/orders/lookup?orderNumber=${encodeURIComponent(orderNumber)}`, {
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (controller.signal.aborted) return;
        const data = (await res.json().catch(() => null)) as {
          linkedCustomer?: CrmCustomerBrief | null;
          possibleMatches?: CrmCustomerBrief[];
        } | null;
        if (controller.signal.aborted) return;
        if (res.ok && data) {
          setLinkedCustomer(normalizeCrmCustomer(data.linkedCustomer));
          setPossibleMatches(
            Array.isArray(data.possibleMatches)
              ? data.possibleMatches.map(normalizeCrmCustomer).filter((c): c is CrmCustomerBrief => Boolean(c))
              : [],
          );
        }
        setCrmLoading(false);
      })
      .catch((cause) => {
        if (controller.signal.aborted || (cause instanceof Error && cause.name === "AbortError")) return;
        setCrmLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [orderNumber]);

  useEffect(() => {
    return () => {
      if (pngPreviewUrl) URL.revokeObjectURL(pngPreviewUrl);
    };
  }, [pngPreviewUrl]);

  // Reset fold state & confirmation PNG cache when switching to another order
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setVisibleRowCount(3);
      setMediaModalState({ open: false, itemId: null });
      setPngModalOpen(false);
      setPngBlob(null);
      setPngDimensions(null);
      setPngError("");
      setPngWarn("");
      setPngCopyStatus("");
      setPngPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return "";
      });
    });
    return () => {
      active = false;
    };
  }, [orderNumber]);

  // Invalidate cached confirmation PNG whenever order edit_version or updated_at changes
  const orderRevisionKey = order ? `${order.edit_version}:${order.updated_at}:${order.status}:${order.paid_amount ?? ""}` : "";
  useEffect(() => {
    if (!orderRevisionKey) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setPngBlob(null);
      setPngDimensions(null);
      setPngCopyStatus("");
      setPngPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return "";
      });
    });
    return () => {
      active = false;
    };
  }, [orderRevisionKey]);

  function flashNotice(message: string) {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((curr) => (curr === message ? "" : curr));
    }, 4000);
  }

  async function handleCopyFullAddress(snapshot: OrderDisplaySnapshot) {
    const ok = await copyPlainText(formatOrderAddressForCopy(snapshot));
    setCopyFeedback({
      key: "full-address",
      ok,
      text: ok ? "已复制完整地址" : "复制失败，请检查浏览器剪贴板权限",
    });
    window.setTimeout(() => {
      setCopyFeedback((curr) => (curr?.key === "full-address" ? null : curr));
    }, 2600);
  }

  async function handleCopyPrimaryImage(item: AdminOrderItemDetail) {
    if (!order || !item.image_url) return;
    const key = `img-item-${item.id}`;
    if (copyingImageKey) return;
    setCopyingImageKey(key);
    const controlledUrl = `/api/admin/orders/${encodeURIComponent(order.order_number)}/image-blob?source=order_item&itemId=${item.id}`;
    const result = await copyActualImageToClipboard({
      directUrl: item.image_url,
      controlledEndpointUrl: controlledUrl,
    });
    setCopyingImageKey("");
    setCopyFeedback({
      key,
      ok: result.ok,
      text: result.message,
      fallbackUrl: result.ok ? undefined : controlledUrl,
      downloadName: `${item.product_code || `item-${item.id}`}.jpg`,
    });
  }

  function handleOpenPrimaryLightbox(item: AdminOrderItemDetail) {
    if (!order || !item.image_url) return;
    setLightboxSlide({
      id: `snapshot-${item.id}`,
      url: item.image_url,
      thumbUrl: item.image_url,
      title: item.title,
      subtitle: item.product_code,
      controlledCopyUrl: `/api/admin/orders/${encodeURIComponent(order.order_number)}/image-blob?source=order_item&itemId=${item.id}`,
      downloadName: `${item.product_code || `item-${item.id}`}.jpg`,
    });
  }

  async function patchOrder(payload: Record<string, unknown>, successMessage: string) {
    if (!order || busy) return false;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/orders/${encodeURIComponent(order.order_number)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          expectedEditVersion: order.edit_version,
          expectedUpdatedAt: order.updated_at,
          ...payload,
        }),
      });
      if (res.status === 401) {
        router.replace("/admin/login");
        return false;
      }
      const data = (await res.json().catch(() => null)) as { order?: AdminOrderDetail; error?: string } | null;
      if (!res.ok || !data?.order) {
        setError(data?.error || "保存失败，请刷新后重试。");
        return false;
      }
      setOrder(data.order);
      flashNotice(successMessage);
      return true;
    } catch {
      setError("网络请求失败，请稍后重试。");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmPaymentSubmit(event: FormEvent) {
    event.preventDefault();
    if (!order) return;
    const trimmed = paidAmountInput.trim();
    const payload: Record<string, unknown> = {
      action: "confirm_payment",
      idempotencyKey: confirmPayIdempotencyKey || `pay-${order.order_number}-v${order.edit_version}`,
    };
    if (trimmed !== "") {
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setError("请输入大于 0 的本次新增收款金额，或留空以直接标记历史订单已收款。");
        return;
      }
      payload.paymentIncrement = fromMinorUnits(toMinorUnits(parsed));
    }
    const ok = await patchOrder(payload, "收款记录已保存，订单付款信息已同步更新。");
    if (ok) setConfirmPayModalOpen(false);
  }

  async function handleCancelOrder() {
    if (!order) return;
    const paidWarn = order.simple_status === "paid"
      ? "\n注意：该订单已确认付款，取消订单不会自动退款，也不会删除历史付款记录。"
      : "\n注意：取消订单不会删除历史订单记录。";
    if (!window.confirm(`确定取消订单 ${order.order_number}？${paidWarn}`)) {
      return;
    }
    await patchOrder({ action: "cancel_order" }, "订单已标记为「已取消」。");
  }

  async function loadConfirmationPng(targetOrderNumber: string) {
    setPngLoading(true);
    setPngError("");
    setPngWarn("");
    setPngCopyStatus("");
    setPngBlob(null);
    setPngDimensions(null);
    setPngPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return "";
    });
    try {
      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(targetOrderNumber)}/confirmation-image?t=${Date.now()}`,
        { cache: "no-store" },
      );
      if (res.status === 401) {
        router.replace("/admin/login");
        return;
      }
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => null)) as { error?: string } | null;
        setPngError(errPayload?.error || "生成客户订单确认图片失败，请稍后重试。");
        return;
      }
      const w = Number.parseInt(res.headers.get("X-Confirmation-Width") || "1080", 10);
      const h = Number.parseInt(res.headers.get("X-Confirmation-Height") || "0", 10);
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        setPngDimensions({ width: w, height: h });
      }

      const missingImages = Number.parseInt(res.headers.get("X-Confirmation-Missing-Images") || "0", 10);
      if (Number.isFinite(missingImages) && missingImages > 0) {
        setPngWarn(`提示：有 ${missingImages} 件商品首图加载失败，已使用占位框，订单商品明细与金额均完整无缺失。`);
      }
      const blob = await res.blob();
      setPngBlob(blob);
      setPngPreviewUrl(URL.createObjectURL(blob));
    } catch {
      setPngError("生成订单确认图片时发生网络错误。");
    } finally {
      setPngLoading(false);
    }
  }

  async function handleOpenConfirmationPng() {
    if (!order) return;
    if (editModalOpen) {
      setError("当前存在未保存的订单编辑，请先保存或取消编辑后再生成订单确认图。");
      return;
    }
    setPngModalOpen(true);
    await loadConfirmationPng(order.order_number);
  }

  async function handleRemoveLegacyOrderPhoto(assetId: string, orderItemId: number) {
    if (!order || removingLegacyKey) return;
    if (!window.confirm("确定从当前订单移除这张历史实拍照片？\n（仅解除当前订单关联，不会删除素材库或其他订单共享的 R2 文件。）")) {
      return;
    }
    const key = `${orderItemId}:${assetId}`;
    setRemovingLegacyKey(key);
    setError("");
    try {
      const res = await fetch(
        `/api/admin/orders/${encodeURIComponent(order.order_number)}/media/${encodeURIComponent(assetId)}?orderItemId=${encodeURIComponent(String(orderItemId))}`,
        { method: "DELETE", credentials: "same-origin" },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error || "移除历史实拍失败。");
        return;
      }
      await refreshOrderSilently();
      flashNotice("已解除历史实拍与当前订单的关联（原始 R2 文件已保留）。");
    } catch {
      setError("网络请求失败，请稍后重试。");
    } finally {
      setRemovingLegacyKey("");
    }
  }

  async function handleCopyConfirmationPng() {
    if (!pngBlob) return;
    try {
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
        setPngCopyStatus("当前浏览器不支持直接复制图片，请点击「下载 PNG」。");
        return;
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
      setPngCopyStatus("已复制订单确认图 PNG，可直接粘贴到 WhatsApp 发送。");
    } catch {
      setPngCopyStatus("复制失败，请检查剪贴板权限或使用「下载 PNG」。");
    }
  }

  // Inline CRM creation / link with existing dedup check
  async function handleCreateCustomer(confirmNew = false) {
    if (!order || crmBusy) return;
    setCrmBusy(true);
    setCrmMessage("");
    try {
      const res = await fetch("/api/admin/customers/from-order", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderNumber: order.order_number, confirmNew }),
      });
      const data = (await res.json().catch(() => null)) as {
        customer?: CrmCustomerBrief;
        possibleMatches?: CrmCustomerBrief[];
        needsConfirmation?: boolean;
        error?: string;
      } | null;
      if (data?.needsConfirmation && Array.isArray(data.possibleMatches)) {
        setPossibleMatches(data.possibleMatches.map(normalizeCrmCustomer).filter((c): c is CrmCustomerBrief => Boolean(c)));
        setCrmNeedsConfirm(true);
        setCrmMessage("检测到可能重复的已有客户，请直接关联下方已有客户，或确认是新客户再创建。");
        return;
      }
      const created = normalizeCrmCustomer(data?.customer);
      if (!res.ok || !created) {
        setCrmMessage(data?.error || "生成客户档案失败。");
        return;
      }
      setLinkedCustomer(created);
      setPossibleMatches([]);
      setCrmNeedsConfirm(false);
      setCrmMessage(`已根据本订单生成并关联客户档案 ${created.customer_code}。`);
    } catch {
      setCrmMessage("网络请求失败，请稍后重试。");
    } finally {
      setCrmBusy(false);
    }
  }

  async function handleLinkExistingCustomer(customer: CrmCustomerBrief, openManagerAfter = false) {
    if (!order || crmBusy) return;
    setCrmBusy(true);
    setCrmMessage("");
    try {
      const res = await fetch(`/api/admin/customers/${encodeURIComponent(customer.id)}/orders`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderNumber: order.order_number }),
      });
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        setCrmMessage(data?.error || "关联已有客户失败。");
        return;
      }
      setLinkedCustomer(customer);
      setPossibleMatches([]);
      setCrmNeedsConfirm(false);
      setCrmMessage(`已关联已有客户 ${customer.customer_code}。`);
      if (openManagerAfter) setCustomerModalId(customer.id);
    } catch {
      setCrmMessage("网络请求失败，请稍后重试。");
    } finally {
      setCrmBusy(false);
    }
  }

  if (loading) {
    return (
      <div className={`${styles.card} ${styles.cardPad}`} style={{ textAlign: "center", padding: 48, color: "#52637a" }}>
        正在读取订单详情…
      </div>
    );
  }

  if (!order) {
    return (
      <div className={`${styles.card} ${styles.cardPad}`} style={{ textAlign: "center", padding: 48 }}>
        <p style={{ color: "#a32636", marginBottom: 14 }}>{error || "未找到该订单。"}</p>
        <Link href={backHref} prefetch={false} className={styles.btn}>
          ← 返回订单管理
        </Link>
      </div>
    );
  }

  const displaySnapshot: OrderDisplaySnapshot = {
    customerName: order.customer_name,
    email: order.email,
    phone: order.phone,
    addressLine1: order.address_line1,
    addressLine2: order.address_line2,
    city: order.city,
    county: order.county,
    postcode: order.postcode,
    countryName: order.country_name,
    shippingMethodLabel: order.shipping_method_label,
    shippingEstimate: order.shipping_estimate,
  };

  const addressLabels = {
    recipient: "收件人",
    addressLine1: "地址 1",
    addressLine2: "地址 2",
    city: "城市",
    county: "郡 / 省 / 州",
    postcode: "邮编",
    country: "国家",
  };

  const simpleStatus = order.simple_status;
  const amounts = computeOrderAmounts(order);
  const isPaid = simpleStatus === "paid";
  const isCancelled = simpleStatus === "cancelled";
  const canEdit = canEditAdminOrderCore(order);
  const canConfirmPayment =
    !isCancelled
    && order.status !== "completed"
    && (simpleStatus === "pending_payment" || amounts.remainingBalance > 0 || amounts.paidAmountUnknown);
  const canCancel = !isCancelled && order.status !== "completed";

  // Existing customer check: either already linked OR clear exact match exists in CRM
  const existingCustomer = linkedCustomer || (possibleMatches.length === 1 ? possibleMatches[0] : null);

  // Order items, real-photo coverage & 3-row folding calculations (by line items, NEVER by quantity sum)
  const allItems = order.items || [];
  const totalLines = allItems.length;
  const totalUnits = allItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const validItemIdSet = new Set(allItems.map((item) => item.id));
  const legacyOrderLevelPhotos = (order.linked_media || []).filter(
    (m) => m.media_type === "image" && (m.order_item_id <= 0 || !validItemIdSet.has(m.order_item_id)),
  );
  const linesWithPhotos = allItems.reduce((count, item) => {
    const meta = order.item_meta?.[String(item.id)];
    const fallbackCount = (order.linked_media || []).filter((m) => m.media_type === "image" && m.order_item_id === item.id).length;
    const photoCount = meta?.photo_count ?? fallbackCount;
    return count + (photoCount > 0 ? 1 : 0);
  }, 0);
  const effectiveVisibleRows = totalLines <= 3 ? totalLines : Math.min(totalLines, Math.max(3, visibleRowCount));
  const visibleItems = allItems.slice(0, effectiveVisibleRows);
  const remainingHiddenRows = Math.max(0, totalLines - effectiveVisibleRows);

  return (
    <div className={styles.stack} data-testid="admin-order-detail-v2">
      {/* 第一层：订单操作栏（PC 端吸顶保持可操作，不遮挡弹窗与内容） */}
      <header className={`${styles.card} ${styles.detailHeader} ${styles.detailHeaderSticky}`} data-testid="order-action-bar">
        <div className={styles.detailTitleGroup}>
          <Link href={backHref} prefetch={false} className={styles.backLink} data-testid="back-to-orders-link">
            ← 返回订单管理
          </Link>
          <h1 className={`${styles.detailOrderNo} ${styles.mono}`} data-testid="detail-order-number">
            {order.order_number}
          </h1>
          <span style={{ fontSize: 12.5, color: "#52637a", fontVariantNumeric: "tabular-nums" }} data-testid="detail-created-at">
            下单时间：{formatAdminDateTime(order.created_at)}
          </span>
          <span
            data-testid="detail-payment-status"
            title={order.status_mapping_note || undefined}
            className={`${styles.badge} ${simpleStatusBadgeClass(simpleStatus)}`}
          >
            {SIMPLE_ORDER_STATUS_LABELS[simpleStatus]}
          </span>
        </div>

        {/* Strictly 4 primary action buttons */}
        <div className={styles.actionRow} data-testid="order-primary-actions">
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={busy || !canEdit}
            title={canEdit ? "编辑当前订单的商品、地址、折扣与运费" : "已取消或已锁定订单不可编辑核心内容"}
            onClick={() => setEditModalOpen(true)}
            data-testid="btn-edit-order"
          >
            编辑订单
          </button>

          <button
            type="button"
            className={`${styles.btn} ${styles.btnSuccess}`}
            disabled={busy || !canConfirmPayment}
            title={
              canConfirmPayment
                ? (amounts.paidAmount !== null && amounts.paidAmount > 0 ? "录入本次新增收款或确认剩余尾款" : "确认客户已实际付款")
                : isPaid
                  ? "订单已全额收款，不可重复确认"
                  : "已取消订单不可确认付款"
            }
            onClick={() => {
              const defaultIncrement = amounts.remainingBalance > 0 ? String(amounts.remainingBalance) : "";
              setPaidAmountInput(defaultIncrement);
              setConfirmPayIdempotencyKey(`pay-${order.order_number}-v${order.edit_version}-${Date.now()}`);
              setConfirmPayModalOpen(true);
            }}
            data-testid="btn-confirm-payment"
          >
            确认付款
          </button>

          <button
            type="button"
            className={`${styles.btn} ${styles.btnDark}`}
            disabled={busy}
            onClick={() => void handleOpenConfirmationPng()}
            data-testid="btn-generate-order"
          >
            生成订单
          </button>

          <button
            type="button"
            className={`${styles.btn} ${styles.btnDangerOutline}`}
            disabled={busy || !canCancel}
            title={canCancel ? "将订单标记为已取消（不删除订单及付款记录）" : "当前状态不可取消"}
            onClick={() => void handleCancelOrder()}
            data-testid="btn-cancel-order"
          >
            取消订单
          </button>
        </div>
      </header>

      {error ? <div role="alert" className={styles.alertError}>{error}</div> : null}
      {notice ? <div role="status" className={styles.alertSuccess} data-testid="detail-notice">{notice}</div> : null}

      {/* 第二层：客户资料（33%）、收货地址（37%）、订单金额（30%）——始终位于商品列表上方 */}
      <div className={styles.threeCol} data-testid="order-info-three-col">
        <section className={styles.card} data-testid="section-customer-crm">
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>客户资料</h2>
            {!crmLoading ? (
              linkedCustomer ? (
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSm} ${styles.btnPrimary}`}
                  onClick={() => setCustomerModalId(linkedCustomer.id)}
                  data-testid="btn-manage-customer"
                >
                  管理客户资料
                </button>
              ) : existingCustomer ? (
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSm} ${styles.btnPrimary}`}
                  disabled={crmBusy}
                  onClick={() => void handleLinkExistingCustomer(existingCustomer, true)}
                  data-testid="btn-manage-customer"
                >
                  {crmBusy ? "关联中…" : "管理客户资料"}
                </button>
              ) : (
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSm} ${styles.btnPrimary}`}
                  disabled={crmBusy}
                  onClick={() => void handleCreateCustomer(false)}
                  data-testid="btn-create-customer"
                >
                  {crmBusy ? "处理中…" : "生成客户"}
                </button>
              )
            ) : null}
          </div>

          <div className={styles.cardPad}>
            <dl className={styles.dlGrid}>
              <dt>客户姓名</dt>
              <dd>{order.customer_name}</dd>
              <dt>联系电话</dt>
              <dd>{order.phone}</dd>
              <dt>邮箱</dt>
              <dd>{order.email}</dd>
              <dt>客户档案</dt>
              <dd data-testid="customer-crm-status">
                {crmLoading ? (
                  <span style={{ color: "#52637a" }}>正在查询客户档案…</span>
                ) : linkedCustomer ? (
                  <span className={`${styles.badge} ${styles.badgeSuccess}`}>
                    已关联 {linkedCustomer.customer_code} · {linkedCustomer.name || linkedCustomer.nickname}
                  </span>
                ) : existingCustomer ? (
                  <span className={`${styles.badge} ${styles.badgeShipment}`}>
                    已存在客户 {existingCustomer.customer_code} · {existingCustomer.name || existingCustomer.nickname}（点击右上角关联并管理）
                  </span>
                ) : possibleMatches.length > 1 ? (
                  <span className={`${styles.badge} ${styles.badgePending}`}>
                    找到 {possibleMatches.length} 个可能已有客户，请先确认关联
                  </span>
                ) : (
                  <span style={{ color: "#52637a" }}>尚未生成客户档案</span>
                )}
              </dd>
            </dl>

            {/* Dedup choices inline when multiple matches or confirmation required */}
            {!linkedCustomer && possibleMatches.length > 0 && (possibleMatches.length > 1 || crmNeedsConfirm) ? (
              <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid #ebf0f6", display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontSize: 12, color: "#40536d", fontWeight: 600 }}>已有匹配客户档案（避免重复创建）：</div>
                {possibleMatches.map((match) => (
                  <div key={match.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 12.5 }}>
                    <span>{match.customer_code} · {match.name || match.nickname} · {match.email || match.whatsapp_raw}</span>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnSm}`}
                      disabled={crmBusy}
                      onClick={() => void handleLinkExistingCustomer(match, true)}
                    >
                      关联并管理
                    </button>
                  </div>
                ))}
                {crmNeedsConfirm ? (
                  <div style={{ marginTop: 4 }}>
                    <button
                      type="button"
                      className={`${styles.btn} ${styles.btnSm}`}
                      disabled={crmBusy}
                      onClick={() => void handleCreateCustomer(true)}
                    >
                      确认是新客户并新建档案
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {crmMessage ? (
              <div role="status" style={{ marginTop: 10, fontSize: 12.5, color: "#176646" }} data-testid="crm-inline-message">
                {crmMessage}
              </div>
            ) : null}
          </div>
        </section>

        <section className={styles.card} data-testid="section-shipping-address">
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>收货地址</h2>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSm}`}
              onClick={() => void handleCopyFullAddress(displaySnapshot)}
              data-testid="btn-copy-address"
            >
              复制完整地址
            </button>
          </div>
          <div className={styles.cardPad}>
            {copyFeedback?.key === "full-address" ? (
              <div className={copyFeedback.ok ? styles.alertSuccess : styles.alertError} style={{ marginBottom: 10, padding: "6px 10px", fontSize: 12 }} role="status">
                {copyFeedback.text}
              </div>
            ) : null}
            <dl className={styles.dlGrid}>
              {getOrderAddressFields(displaySnapshot).map((row) => (
                <div key={row.key} style={{ display: "contents" }}>
                  <dt>{addressLabels[row.key]}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section className={styles.card} data-testid="section-order-amounts">
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>订单金额</h2>
            <span className={`${styles.badge} ${styles.badgeMuted}`}>{order.currency}</span>
          </div>
          <div className={styles.cardPad}>
            <div className={styles.amountRows}>
              <div className={styles.amountRow}>
                <span style={{ color: "#52637a" }}>商品小计</span>
                <strong style={{ fontVariantNumeric: "tabular-nums" }} data-testid="detail-subtotal">
                  {formatMoney(order.subtotal, order.currency)}
                </strong>
              </div>

              <div className={styles.amountRow}>
                <span style={{ color: "#52637a", display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <span>运费</span>
                  {order.shipping_fee_is_manual ? (
                    <span className={`${styles.badge} ${styles.badgeManual}`} data-testid="manual-shipping-badge">
                      手动调整
                    </span>
                  ) : null}
                </span>
                <strong style={{ fontVariantNumeric: "tabular-nums" }} data-testid="detail-shipping-fee">
                  {order.shipping_fee === 0 ? "Free" : formatMoney(order.shipping_fee, order.currency)}
                </strong>
              </div>

              {order.shipping_fee_is_manual && order.quoted_shipping_fee !== null ? (
                <div className={styles.amountRow} style={{ fontSize: 12, color: "#52637a" }}>
                  <span>原始系统报价运费</span>
                  <span style={{ fontVariantNumeric: "tabular-nums" }}>{formatMoney(order.quoted_shipping_fee, order.currency)}</span>
                </div>
              ) : null}

              {amounts.discountCents > 0 ? (
                <div className={styles.amountRow}>
                  <span style={{ color: "#52637a" }}>折扣</span>
                  <strong style={{ color: "#176646", fontVariantNumeric: "tabular-nums" }} data-testid="detail-discount">
                    -{formatMoney(amounts.discount, order.currency)}
                  </strong>
                </div>
              ) : null}

              {amounts.paymentFeeCents > 0 ? (
                <div className={styles.amountRow}>
                  <span style={{ color: "#52637a" }}>历史附加费用</span>
                  <strong style={{ fontVariantNumeric: "tabular-nums" }} data-testid="detail-payment-fee">
                    {formatMoney(amounts.paymentFee, order.currency)}
                  </strong>
                </div>
              ) : null}

              <div className={styles.amountTotalRow}>
                <span style={{ fontSize: 13.5, fontWeight: 700 }}>订单总额</span>
                <span className={styles.amountTotalValue} data-testid="detail-total">
                  {formatMoney(amounts.orderTotal, order.currency)}
                </span>
              </div>

              {/* Unified payment reconciliation (ALWAYS consistent across partial, full, overpaid, underpaid, historical & cancelled orders) */}
              {amounts.paidAmount !== null && amounts.paidAmount > 0 ? (
                <>
                  <div className={styles.amountRow} data-testid="detail-paid-amount-row">
                    <span style={{ color: "#176646", fontWeight: 600 }}>实际已付款</span>
                    <strong style={{ color: "#176646", fontVariantNumeric: "tabular-nums" }} data-testid="detail-paid-amount">
                      {formatMoney(amounts.paidAmount, order.currency)}
                    </strong>
                  </div>
                  {!isCancelled && amounts.remainingBalance > 0 ? (
                    <div className={styles.amountRow} data-testid="detail-remaining-balance-row">
                      <span style={{ color: "#9a3412", fontWeight: 700 }}>剩余待付款</span>
                      <strong style={{ color: "#9a3412", fontVariantNumeric: "tabular-nums", fontSize: 14.5 }} data-testid="detail-remaining-balance">
                        {formatMoney(amounts.remainingBalance, order.currency)}
                      </strong>
                    </div>
                  ) : null}
                  {!isCancelled && amounts.overpayment > 0 ? (
                    <div className={styles.amountRow} data-testid="detail-overpayment-row">
                      <span style={{ color: "#8c4d04", fontWeight: 700 }}>多付款金额</span>
                      <strong style={{ color: "#8c4d04", fontVariantNumeric: "tabular-nums", fontSize: 14.5 }} data-testid="detail-overpayment">
                        {formatMoney(amounts.overpayment, order.currency)}
                      </strong>
                    </div>
                  ) : null}
                  {!isCancelled && amounts.remainingBalance === 0 && amounts.overpayment === 0 ? (
                    <div className={styles.amountRow} data-testid="detail-remaining-balance-row">
                      <span style={{ color: "#52637a" }}>剩余待付款</span>
                      <strong style={{ color: "#176646", fontVariantNumeric: "tabular-nums" }} data-testid="detail-remaining-balance">
                        {formatMoney(0, order.currency)}
                      </strong>
                    </div>
                  ) : null}
                </>
              ) : !isCancelled && !amounts.paidAmountUnknown ? (
                <div className={styles.amountRow} data-testid="detail-remaining-balance-row">
                  <span style={{ color: "#52637a" }}>剩余待付款</span>
                  <strong style={{ color: "#17253b", fontVariantNumeric: "tabular-nums" }} data-testid="detail-remaining-balance">
                    {formatMoney(amounts.remainingBalance, order.currency)}
                  </strong>
                </div>
              ) : null}
            </div>

            {amounts.paidAmountUnknown ? (
              <div className={styles.paidBox} data-testid="detail-paid-reconciliation">
                <div>
                  实际已付款：<strong>历史订单未登记实付金额（不伪造为 0 或全额，请人工核实）</strong>
                </div>
              </div>
            ) : null}

            {amounts.hasOverpayment ? (
              <div className={styles.alertWarn} style={{ marginTop: 8, padding: "7px 10px", fontSize: 12 }} data-testid="detail-overpayment-notice">
                存在多付款差额 <strong>{formatMoney(amounts.overpayment, order.currency)}</strong>；系统不会自动退款，原始实付记录已保留。
              </div>
            ) : null}

            {amounts.hasUnderpaymentAfterPaid ? (
              <div className={styles.alertWarn} style={{ marginTop: 8, padding: "7px 10px", fontSize: 12 }} data-testid="detail-underpayment-notice">
                订单修改后总额高于累计实付，新增待付差额 <strong>{formatMoney(amounts.remainingBalance, order.currency)}</strong>（不重复催收已付部分）。
              </div>
            ) : null}

            {amounts.isPartialPayment ? (
              <div className={styles.paidBox} data-testid="detail-partial-payment-notice">
                <div>
                  当前为部分付款：已付 <strong>{formatMoney(amounts.paidAmount ?? 0, order.currency)}</strong>，剩余待付 <strong>{formatMoney(amounts.remainingBalance, order.currency)}</strong>。
                </div>
              </div>
            ) : null}

            {order.change_events && order.change_events.length > 0 ? (
              <details style={{ marginTop: 10, fontSize: 12, color: "#52637a" }} data-testid="order-audit-details">
                <summary style={{ cursor: "pointer", fontWeight: 600, color: "#354963" }}>
                  查看订单修改记录（{order.change_events.length} 条）
                </summary>
                <div className={styles.auditList} style={{ marginTop: 8 }} data-testid="order-audit-list">
                  {order.change_events.map((ev) => (
                    <div key={ev.event_id} className={styles.auditItem} data-testid="order-audit-item">
                      <div className={styles.auditItemHead}>
                        <strong>{ORDER_CHANGE_ACTION_LABELS[ev.action] || ev.action}</strong>
                        <span style={{ fontSize: 11.5, color: "#52637a", fontVariantNumeric: "tabular-nums" }}>
                          {formatAdminDateTime(ev.created_at)} · {ev.actor}
                        </span>
                      </div>
                      <div style={{ color: "#354963" }}>
                        变更：{ev.changed_fields.map((f) => ORDER_FIELD_LABELS[f] || f).join("、") || "—"}
                        {ev.before_total !== null && ev.after_total !== null && ev.before_total !== ev.after_total
                          ? ` · 总额 ${formatMoney(ev.before_total, ev.currency)} → ${formatMoney(ev.after_total, ev.currency)}`
                          : ""}
                      </div>
                    </div>
                  ))}
                </div>
              </details>
            ) : null}
          </div>
        </section>
      </div>

      {/* 第三层：合并后的「商品明细与实拍」（严格 9 列，超过 3 行默认折叠，不重复展示商品列表） */}
      <section className={styles.card} style={{ overflow: "hidden" }} data-testid="section-order-items">
        <div className={styles.cardHeader}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h2 className={styles.cardTitle}>商品明细与实拍</h2>
            <span className={styles.cardSub} data-testid="items-count-summary">
              共 {totalLines} 行 / {totalUnits} 件商品
            </span>
            <span className={`${styles.badge} ${linesWithPhotos > 0 ? styles.badgeSuccess : styles.badgeMuted}`} data-testid="items-photos-summary">
              已有实拍 {linesWithPhotos} / {totalLines} 行
            </span>
          </div>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnSm} ${styles.btnPrimary}`}
            disabled={totalLines === 0}
            onClick={() => setMediaModalState({ open: true, itemId: totalLines === 1 ? allItems[0].id : null })}
            data-testid="btn-upload-product-photos"
          >
            ＋ 上传实拍
          </button>
        </div>

        <div className={styles.tableScroll}>
          <table className={styles.table} style={{ minWidth: 980 }} data-testid="order-items-table">
            <thead>
              <tr>
                <th style={{ width: 72 }}>商品首图</th>
                <th>商品名称及编号</th>
                <th style={{ width: 88 }}>颜色</th>
                <th style={{ width: 82 }}>尺码</th>
                <th className={styles.numCell} style={{ width: 62 }}>数量</th>
                <th className={styles.numCell} style={{ width: 88 }}>单价</th>
                <th className={styles.numCell} style={{ width: 92 }}>小计</th>
                <th style={{ width: 120 }}>实拍进度</th>
                <th style={{ width: 238, textAlign: "right" }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleItems.map((item) => {
                const meta = order.item_meta?.[String(item.id)];
                const isDelisted = meta ? (!meta.current_product_exists || meta.current_product_status !== "active") : false;
                const fallbackPhotoCount = (order.linked_media || []).filter((m) => m.media_type === "image" && m.order_item_id === item.id).length;
                const photoCount = meta?.photo_count ?? fallbackPhotoCount;
                const measurementCount = meta?.measurement_count ?? 0;
                const hasAnyRealMedia = photoCount > 0 || measurementCount > 0;
                const imgCopyKey = `img-item-${item.id}`;
                const itemImgFeedback = copyFeedback?.key === imgCopyKey ? copyFeedback : null;

                return (
                  <tr key={item.id} data-testid={`order-item-row-${item.id}`}>
                    <td>
                      {item.image_url ? (
                        <button
                          type="button"
                          className={styles.thumbBtn}
                          title="点击放大商品首图"
                          data-testid={`item-thumb-${item.id}`}
                          onClick={() => handleOpenPrimaryLightbox(item)}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={item.image_url} alt={item.title} loading="lazy" />
                        </button>
                      ) : (
                        <span className={styles.thumbPlaceholder}>暂无图片</span>
                      )}
                    </td>
                    <td>
                      <div style={{ fontWeight: 600, color: "#17253b" }}>{item.title}</div>
                      <div style={{ marginTop: 3, fontSize: 12, color: "#52637a", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <span className={styles.mono}>{item.product_code}</span>
                        {isDelisted ? <span className={`${styles.badge} ${styles.badgeDelisted}`}>已下架 · 保留快照</span> : null}
                      </div>
                      {itemImgFeedback ? (
                        <div style={{ marginTop: 4, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }} role="status" data-testid={`copy-image-status-${item.id}`}>
                          <span className={itemImgFeedback.ok ? styles.copyToastOk : styles.copyToastErr}>{itemImgFeedback.text}</span>
                          {!itemImgFeedback.ok && itemImgFeedback.fallbackUrl ? (
                            <button
                              type="button"
                              className={`${styles.btn} ${styles.btnSm}`}
                              onClick={() => triggerManualImageDownload(itemImgFeedback.fallbackUrl!, itemImgFeedback.downloadName || "product.jpg")}
                            >
                              手动下载
                            </button>
                          ) : null}
                        </div>
                      ) : null}
                    </td>
                    <td>{item.color || "—"}</td>
                    <td>{item.size || "—"}</td>
                    <td className={styles.numCell}>{item.quantity}</td>
                    <td className={styles.numCell}>{formatMoney(item.unit_price, order.currency)}</td>
                    <td className={styles.numCell} style={{ fontWeight: 700, color: "#17253b" }}>
                      {formatMoney(item.line_total, order.currency)}
                    </td>
                    <td data-testid={`item-photo-progress-${item.id}`}>
                      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 3 }}>
                        {photoCount > 0 ? (
                          <span className={`${styles.badge} ${styles.badgeSuccess}`}>已上传 {photoCount} 张</span>
                        ) : (
                          <span className={`${styles.badge} ${styles.badgeMuted}`}>未上传</span>
                        )}
                        {measurementCount > 0 ? (
                          <span style={{ fontSize: 11, color: "#194ca8", fontWeight: 600 }}>含 {measurementCount} 项实测</span>
                        ) : null}
                      </div>
                    </td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        {item.image_url ? (
                          <button
                            type="button"
                            className={`${styles.btn} ${styles.btnSm}`}
                            disabled={copyingImageKey === imgCopyKey}
                            data-testid={`btn-copy-image-${item.id}`}
                            onClick={() => void handleCopyPrimaryImage(item)}
                          >
                            {copyingImageKey === imgCopyKey ? "复制中…" : "复制首图"}
                          </button>
                        ) : null}
                        {!isDelisted && item.slug ? (
                          <a
                            href={`/product/${encodeURIComponent(item.slug)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`${styles.btn} ${styles.btnSm}`}
                            data-testid={`btn-view-product-${item.id}`}
                          >
                            查看商品
                          </a>
                        ) : null}
                        <button
                          type="button"
                          className={`${styles.btn} ${styles.btnSm} ${hasAnyRealMedia ? styles.btnSuccess : styles.btnPrimary}`}
                          data-testid={`btn-manage-item-photos-${item.id}`}
                          onClick={() => setMediaModalState({ open: true, itemId: item.id })}
                        >
                          {hasAnyRealMedia ? "管理实拍" : "上传实拍"}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* 多商品折叠控制（严格按订单明细行数折叠；不超过 3 行不显示） */}
        {totalLines > 3 ? (
          <div className={styles.itemsFoldBar} data-testid="items-fold-controls">
            <span>
              当前显示 <strong>{effectiveVisibleRows}</strong> / {totalLines} 行（共 {totalUnits} 件商品）
            </span>
            <div className={styles.itemsFoldActions}>
              {remainingHiddenRows > 0 ? (
                <>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnSm}`}
                    onClick={() => setVisibleRowCount((curr) => Math.min(totalLines, curr + 3))}
                    data-testid="btn-items-show-more-3"
                  >
                    再看 3 行
                  </button>
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnSm} ${styles.btnPrimary}`}
                    onClick={() => setVisibleRowCount(totalLines)}
                    data-testid="btn-items-expand-all"
                  >
                    全部展开（剩余 {remainingHiddenRows} 行）
                  </button>
                </>
              ) : null}
              {effectiveVisibleRows > 3 ? (
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnSm}`}
                  onClick={() => setVisibleRowCount(3)}
                  data-testid="btn-items-collapse"
                >
                  收起至 3 行
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* 历史未指定商品明细的整单实拍（仅当存在时紧凑展示，不猜测归属，不丢历史数据） */}
        {legacyOrderLevelPhotos.length > 0 ? (
          <div className={styles.legacyFooterStrip} data-testid="photo-group-legacy">
            <div style={{ fontSize: 12.5, fontWeight: 600, color: "#354963", marginBottom: 8 }}>
              未指定商品的历史整单实拍（共 {legacyOrderLevelPhotos.length} 张，保持原记录，不自动猜测归属商品）
            </div>
            <div className={styles.photoStrip} style={{ marginTop: 0 }}>
              {legacyOrderLevelPhotos.map((photo) => {
                const removeKey = `${photo.order_item_id}:${photo.asset_id}`;
                return (
                  <div key={removeKey} className={styles.photoCard} data-testid={`legacy-photo-${photo.asset_id}`}>
                    <button
                      type="button"
                      className={styles.photoCardPreview}
                      title="点击查看大图"
                      onClick={() =>
                        setLightboxSlide({
                          id: `legacy-${photo.asset_id}`,
                          url: photo.preview_url || photo.original_url || photo.thumbnail_url || "",
                          thumbUrl: photo.thumbnail_url || photo.preview_url || "",
                          title: photo.display_name,
                          subtitle: "未指定商品的历史整单实拍",
                          controlledCopyUrl: photo.original_url || photo.preview_url || "",
                          downloadName: `${photo.display_name || photo.asset_id}.jpg`,
                        })
                      }
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={photo.thumbnail_url || photo.preview_url || ""} alt={photo.display_name} loading="lazy" />
                    </button>
                    <button
                      type="button"
                      className={styles.photoCardRemove}
                      disabled={removingLegacyKey === removeKey}
                      onClick={() => void handleRemoveLegacyOrderPhoto(photo.asset_id, photo.order_item_id)}
                      data-testid={`btn-remove-legacy-photo-${photo.asset_id}`}
                    >
                      {removingLegacyKey === removeKey ? "移除中…" : "移除"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      {/* Structured 2-step Real Photo & Measurements Modal (reuses MediaV3CaseEditor + Taxonomy 2.0 templates) */}
      {mediaModalState.open ? (
        <OrderStructuredMediaModal
          order={order}
          initialItemId={mediaModalState.itemId}
          onClose={() => setMediaModalState({ open: false, itemId: null })}
          onChanged={(msg) => {
            void refreshOrderSilently();
            if (msg) flashNotice(msg);
          }}
        />
      ) : null}

      {/* In-page Primary Product Image Lightbox */}
      {lightboxSlide ? (
        <OrderImageLightbox
          slides={[lightboxSlide]}
          initialIndex={0}
          loading={false}
          onClose={() => setLightboxSlide(null)}
        />
      ) : null}

      {/* In-page Full Order Edit Modal */}
      {editModalOpen ? (
        <OrderEditModal
          order={order}
          onClose={() => setEditModalOpen(false)}
          onSaved={(updated, crmSynced) => {
            setOrder(updated);
            setEditModalOpen(false);
            flashNotice(crmSynced ? "订单修改已保存，并已同步更新关联 CRM 默认收货地址。" : "订单修改已保存。");
          }}
          onConflictReload={() => {
            setEditModalOpen(false);
            reloadOrder();
          }}
        />
      ) : null}

      {/* In-page Customer CRM Manager Modal */}
      {customerModalId ? (
        <OrderCustomerManagerModal
          customerId={customerModalId}
          orderNumber={order.order_number}
          orderItems={order.items || []}
          onClose={() => {
            setCustomerModalId(null);
            void loadCrmLookup();
          }}
          onUpdated={(updated) => {
            setLinkedCustomer({
              id: updated.id,
              customer_code: updated.customer_code,
              name: updated.name,
              nickname: updated.nickname,
              email: updated.email,
              whatsapp_raw: updated.whatsapp_raw,
            });
          }}
        />
      ) : null}

      {/* In-page Confirm Payment Modal (Explicit incremental receipt to eliminate cumulative vs incremental ambiguity) */}
      {confirmPayModalOpen ? (
        <div className={styles.modalBackdrop} role="dialog" aria-modal="true" aria-label="确认付款" data-testid="confirm-payment-modal">
          <div className={styles.modalDialog}>
            <div className={styles.modalHead}>
              <h3>确认付款 · {order.order_number}</h3>
              <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={() => setConfirmPayModalOpen(false)}>关闭</button>
            </div>
            <form onSubmit={(e) => void handleConfirmPaymentSubmit(e)}>
              <div className={styles.modalBody} style={{ fontSize: 13.5 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "10px 12px", borderRadius: 8, background: "#f5f8fd", border: "1px solid #d5e2f5", marginBottom: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>订单编号</span>
                    <strong className={styles.mono}>{order.order_number}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>订单总额</span>
                    <strong>{formatMoney(amounts.orderTotal, order.currency)}</strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>当前累计已付</span>
                    <strong data-testid="confirm-current-paid">
                      {amounts.paidAmount !== null ? formatMoney(amounts.paidAmount, order.currency) : "未登记"}
                    </strong>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>当前剩余待付</span>
                    <strong style={{ color: amounts.remainingBalance > 0 ? "#9a3412" : "#176646" }} data-testid="confirm-current-remaining">
                      {formatMoney(amounts.remainingBalance, order.currency)}
                    </strong>
                  </div>
                </div>
                <label>
                  <span className={styles.fieldLabel}>
                    本次新增收款金额（{order.currency}，默认填入剩余全款；与已有实付累加，不会重复覆盖）
                  </span>
                  <input
                    type="number"
                    min={0.01}
                    step="0.01"
                    value={paidAmountInput}
                    onChange={(e) => setPaidAmountInput(e.target.value)}
                    className={styles.inputField}
                    data-testid="confirm-paid-amount-input"
                  />
                </label>
                {(() => {
                  const inc = Number(paidAmountInput.trim());
                  if (!paidAmountInput.trim() || !Number.isFinite(inc) || inc <= 0) return null;
                  const nextCumulative = fromMinorUnits((amounts.paidAmountCents ?? 0) + toMinorUnits(inc));
                  const nextRemaining = fromMinorUnits(Math.max(amounts.orderTotalCents - toMinorUnits(nextCumulative), 0));
                  return (
                    <div style={{ marginTop: 10, fontSize: 12.5, color: "#263a55" }} data-testid="confirm-payment-preview">
                      确认后累计实际已付：<strong>{formatMoney(nextCumulative, order.currency)}</strong>
                      {nextRemaining > 0
                        ? ` · 剩余待付 ${formatMoney(nextRemaining, order.currency)}（将保持「待付款」状态）`
                        : " · 结清并更新为「已付款」"}
                    </div>
                  );
                })()}
              </div>
              <div className={styles.modalFoot}>
                <button type="button" className={styles.btn} onClick={() => setConfirmPayModalOpen(false)}>取消</button>
                <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy} data-testid="confirm-payment-submit-btn">
                  {busy ? "正在保存…" : "确认入账"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* In-page Order Confirmation PNG Modal ("生成订单" — single complete long PNG, scrollable preview) */}
      {pngModalOpen ? (
        <div className={styles.modalBackdrop} role="dialog" aria-modal="true" aria-label="订单确认图片" data-testid="order-confirmation-png-modal">
          <div className={`${styles.modalDialog} ${styles.modalDialogWide}`} style={{ maxWidth: 860 }}>
            <div className={styles.modalHead}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <h3>客户订单确认图 · {order.order_number}</h3>
                {pngDimensions ? (
                  <span style={{ fontSize: 12, color: "#52637a", fontVariantNumeric: "tabular-nums" }} data-testid="png-dimensions-badge">
                    {pngDimensions.width} × {pngDimensions.height} px（单张完整长图）
                  </span>
                ) : null}
              </div>
              <button type="button" className={`${styles.btn} ${styles.btnSm}`} onClick={() => setPngModalOpen(false)}>关闭</button>
            </div>
            <div className={styles.modalBody} style={{ textAlign: "center", background: "#f4f6fa", padding: 16 }}>
              {pngLoading ? <p style={{ color: "#52637a" }}>正在生成单张完整订单确认长图…</p> : null}
              {pngError ? <div className={styles.alertError}>{pngError}</div> : null}
              {pngWarn ? <div className={styles.alertWarn} style={{ marginBottom: 10 }}>{pngWarn}</div> : null}
              {pngCopyStatus ? <div className={styles.alertSuccess} style={{ marginBottom: 10 }} data-testid="png-copy-status">{pngCopyStatus}</div> : null}
              {pngPreviewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={pngPreviewUrl}
                  alt={`${order.order_number} order confirmation`}
                  style={{ width: "100%", maxWidth: 760, height: "auto", display: "block", margin: "0 auto", border: "1px solid #dce4ee", borderRadius: 4, background: "#ffffff" }}
                />
              ) : null}
            </div>
            <div className={styles.modalFoot}>
              <button type="button" className={styles.btn} onClick={() => setPngModalOpen(false)}>关闭</button>
              <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} disabled={!pngBlob || pngLoading} onClick={() => void handleCopyConfirmationPng()} data-testid="btn-copy-confirmation-png">
                复制确认图 PNG
              </button>
              <button
                type="button"
                className={styles.btn}
                disabled={!pngPreviewUrl || pngLoading}
                data-testid="btn-download-confirmation-png"
                onClick={() => {
                  if (pngPreviewUrl) {
                    triggerManualImageDownload(pngPreviewUrl, `${order.order_number}-order-confirmation.png`);
                  }
                }}
              >
                下载 PNG
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
