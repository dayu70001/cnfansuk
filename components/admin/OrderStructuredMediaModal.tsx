"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MediaV3CaseEditor,
  type CaseDetail,
  type CaseSource,
  type CaseSummary,
  type OrderCaseItemSummary,
} from "@/components/admin/media/MediaV3CaseEditor";
import type { AdminOrderDetail, AdminOrderItemDetail } from "@/lib/adminOrderTypes";
import { relationsApi, requestMedia } from "@/lib/mediaV3Upload";
import styles from "./AdminOrdersV2.module.css";

type Step = "select" | "upload";

export function OrderStructuredMediaModal({
  order,
  initialItemId,
  onClose,
  onChanged,
}: {
  order: AdminOrderDetail;
  initialItemId?: number | null;
  onClose: () => void;
  onChanged: (notice?: string) => void;
}) {
  const items = useMemo(() => order.items || [], [order.items]);
  const autoSingleItem = items.length === 1 ? items[0] : null;
  const startingItemId = typeof initialItemId === "number" && items.some((i) => i.id === initialItemId)
    ? initialItemId
    : autoSingleItem
      ? autoSingleItem.id
      : null;

  const [step, setStep] = useState<Step>(startingItemId !== null ? "upload" : "select");
  const [selectedItemId, setSelectedItemId] = useState<number | null>(startingItemId);
  const [searchTerm, setSearchTerm] = useState("");
  const [loadingCase, setLoadingCase] = useState(startingItemId !== null);
  const [loadError, setLoadError] = useState("");
  const [caseDetail, setCaseDetail] = useState<CaseDetail | undefined>(undefined);
  const [editorKey, setEditorKey] = useState(0);
  const [editorBusy, setEditorBusy] = useState(false);
  const [unlinkedLegacyKeys, setUnlinkedLegacyKeys] = useState<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const selectedItem: AdminOrderItemDetail | null = useMemo(
    () => items.find((item) => item.id === selectedItemId) || null,
    [items, selectedItemId],
  );

  const selectedItemIndex = useMemo(
    () => (selectedItem ? items.findIndex((item) => item.id === selectedItem.id) + 1 : 0),
    [items, selectedItem],
  );

  const loadItemCase = useCallback(async (item: AdminOrderItemDetail) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingCase(true);
    setLoadError("");
    setCaseDetail(undefined);
    try {
      const params = new URLSearchParams({
        productCode: item.product_code,
        orderNumber: order.order_number,
        orderItemId: String(item.id),
      });
      const list = await requestMedia<{ cases: CaseSummary[]; more: boolean }>(
        `${relationsApi}/fit-cases-v3?${params}`,
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      const existing = list.cases[0];
      if (existing) {
        const detail = await requestMedia<CaseDetail>(
          `${relationsApi}/fit-cases-v3/${encodeURIComponent(existing.id)}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        setCaseDetail(detail);
      } else {
        setCaseDetail(undefined);
      }
      setEditorKey((k) => k + 1);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setLoadError(cause instanceof Error ? cause.message : "读取该商品已有实拍记录失败，请重试。");
      }
    } finally {
      if (!controller.signal.aborted) setLoadingCase(false);
    }
  }, [order.order_number]);

  useEffect(() => {
    if (step !== "upload" || !selectedItem) return;
    let active = true;
    queueMicrotask(() => {
      if (active) void loadItemCase(selectedItem);
    });
    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, [step, selectedItem, loadItemCase]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return items.map((item, idx) => ({ item, lineIndex: idx + 1 }));
    return items
      .map((item, idx) => ({ item, lineIndex: idx + 1 }))
      .filter(({ item }) =>
        [item.title, item.product_code, item.color || "", item.size || ""]
          .some((field) => field.toLowerCase().includes(q)),
      );
  }, [items, searchTerm]);

  const selectedMeta = selectedItem ? order.item_meta?.[String(selectedItem.id)] : undefined;

  const caseSource: CaseSource | null = useMemo(() => {
    if (!selectedItem) return null;
    const isDelisted = selectedMeta ? (!selectedMeta.current_product_exists || selectedMeta.current_product_status !== "active") : false;
    return {
      product: {
        product_code: selectedItem.product_code,
        title: selectedItem.title,
        slug: selectedItem.slug || "",
        status: selectedMeta?.current_product_status || (isDelisted ? "historical" : "active"),
        image_url: selectedItem.image_url,
        category: caseDetail?.case.category ?? selectedMeta?.category ?? null,
        subcategory: caseDetail?.case.subcategory ?? selectedMeta?.subcategory ?? null,
        color: selectedItem.color,
      },
      order: {
        number: order.order_number,
        id: selectedItem.id,
        size: selectedItem.size || "",
      },
    };
  }, [selectedItem, selectedMeta, caseDetail, order.order_number]);

  const itemSummary: OrderCaseItemSummary | null = useMemo(() => {
    if (!selectedItem) return null;
    const isDelisted = selectedMeta ? (!selectedMeta.current_product_exists || selectedMeta.current_product_status !== "active") : false;
    return {
      id: selectedItem.id,
      lineIndex: selectedItemIndex,
      title: selectedItem.title,
      productCode: selectedItem.product_code,
      imageUrl: selectedItem.image_url,
      color: selectedItem.color,
      size: selectedItem.size,
      quantity: selectedItem.quantity,
      catalogExists: selectedMeta ? selectedMeta.current_product_exists : true,
      isDelisted,
    };
  }, [selectedItem, selectedMeta, selectedItemIndex]);

  const selectedLegacyPhotos = useMemo(() => {
    if (!selectedItem) return [];
    const removed = new Set(unlinkedLegacyKeys);
    return (order.linked_media || []).filter(
      (m) => m.media_type === "image" && m.order_item_id === selectedItem.id && !removed.has(`${selectedItem.id}:${m.asset_id}`),
    );
  }, [order.linked_media, unlinkedLegacyKeys, selectedItem]);

  async function handleUnlinkLegacyPhoto(assetId: string) {
    if (!selectedItem) return;
    const res = await fetch(
      `/api/admin/orders/${encodeURIComponent(order.order_number)}/media/${encodeURIComponent(assetId)}?orderItemId=${encodeURIComponent(String(selectedItem.id))}`,
      { method: "DELETE", credentials: "same-origin" },
    );
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(data?.error || "解除历史实拍关联失败。");
    }
    setUnlinkedLegacyKeys((curr) => [...curr, `${selectedItem.id}:${assetId}`]);
    onChanged("已解除历史实拍关联（共享 R2 文件未删除）。");
  }

  return (
    <div
      className={styles.modalBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label="上传商品实拍"
      data-testid="product-photo-upload-modal"
      onClick={() => {
        if (!editorBusy) onClose();
      }}
    >
      <div
        className={`${styles.modalDialog} ${styles.modalDialogWide}`}
        style={{ maxWidth: 880, height: "min(90dvh, 840px)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={styles.modalHead}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <h3>上传商品实拍</h3>
            <div className={styles.uploadStepper} aria-label="上传步骤" data-testid="upload-stepper">
              <span className={`${styles.uploadStepPill}${step === "select" ? ` ${styles.uploadStepPillActive}` : ""}`}>
                ① 选择商品
              </span>
              <span style={{ color: "#94a3b8" }}>→</span>
              <span className={`${styles.uploadStepPill}${step === "upload" ? ` ${styles.uploadStepPillActive}` : ""}`}>
                ② 上传实拍
              </span>
            </div>
          </div>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnSm}`}
            disabled={editorBusy}
            onClick={onClose}
            data-testid="upload-modal-close-btn"
          >
            关闭
          </button>
        </div>

        {step === "select" ? (
          <>
            <div className={styles.modalBody} data-testid="upload-step-1-body">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#17253b" }}>
                  请选择当前订单（{order.order_number}）中的商品明细（共 {items.length} 行）
                </div>
                {items.length > 3 ? (
                  <input
                    type="search"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="按商品名称、编号、颜色、尺码搜索…"
                    className={styles.inputField}
                    style={{ maxWidth: 280, height: 32 }}
                    data-testid="upload-item-search-input"
                  />
                ) : null}
              </div>

              <div className={styles.itemPickerList} style={{ maxHeight: "none" }} data-testid="upload-item-picker">
                {filteredItems.map(({ item, lineIndex }) => {
                  const meta = order.item_meta?.[String(item.id)];
                  const photoCount = meta?.photo_count ?? 0;
                  const measureCount = meta?.measurement_count ?? 0;
                  const selected = selectedItemId === item.id;
                  const isDelisted = meta ? (!meta.current_product_exists || meta.current_product_status !== "active") : false;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedItemId(item.id)}
                      onDoubleClick={() => {
                        setSelectedItemId(item.id);
                        setStep("upload");
                      }}
                      className={`${styles.itemPickerOption}${selected ? ` ${styles.itemPickerOptionSelected}` : ""}`}
                      aria-pressed={selected}
                      data-testid={`upload-select-item-${item.id}`}
                    >
                      <span className={styles.itemLineBadge}>#{lineIndex}</span>
                      {item.image_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={item.image_url} alt={item.title} className={styles.photoGroupThumb} />
                      ) : (
                        <span className={styles.thumbPlaceholder} style={{ width: 40, height: 40, fontSize: 10 }}>无图</span>
                      )}
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className={styles.photoGroupTitle}>{item.title}</div>
                        <div className={styles.photoGroupSub}>
                          <span className={styles.mono}>{item.product_code}</span>
                          {item.color ? ` · ${item.color}` : ""}
                          {` · 尺码 ${item.size || "—"} · 数量 ${item.quantity}`}
                          {isDelisted ? " · 已下架" : ""}
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                        {photoCount > 0 ? (
                          <span className={`${styles.badge} ${styles.badgeSuccess}`}>已上传 {photoCount} 张</span>
                        ) : (
                          <span className={`${styles.badge} ${styles.badgeMuted}`}>未上传</span>
                        )}
                        {measureCount > 0 ? (
                          <span className={`${styles.badge} ${styles.badgeShipment}`}>{measureCount} 项测量</span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
                {filteredItems.length === 0 ? (
                  <div style={{ padding: 20, textAlign: "center", color: "#52637a", fontSize: 13 }}>
                    未找到匹配的订单商品，请修改搜索关键词。
                  </div>
                ) : null}
              </div>
            </div>

            <div className={styles.modalFoot}>
              <button type="button" className={styles.btn} onClick={onClose} data-testid="btn-step1-cancel">
                取消
              </button>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={selectedItemId === null}
                onClick={() => {
                  if (selectedItemId !== null) setStep("upload");
                }}
                data-testid="btn-step1-next"
              >
                下一步
              </button>
            </div>
          </>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }} data-testid="upload-step-2-body">
            {loadingCase ? (
              <div style={{ padding: 48, textAlign: "center", color: "#52637a", fontSize: 13.5 }}>
                正在读取该商品已有实拍与测量数据…
              </div>
            ) : loadError ? (
              <div style={{ padding: 24, display: "flex", flexDirection: "column", gap: 12 }}>
                <div className={styles.alertError}>{loadError}</div>
                <div style={{ display: "flex", gap: 8 }}>
                  {items.length > 1 ? (
                    <button type="button" className={styles.btn} onClick={() => setStep("select")}>返回选择商品</button>
                  ) : null}
                  {selectedItem ? (
                    <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={() => void loadItemCase(selectedItem)}>
                      重试读取
                    </button>
                  ) : null}
                </div>
              </div>
            ) : caseSource && itemSummary ? (
              <MediaV3CaseEditor
                key={`${selectedItem?.id}-${editorKey}`}
                source={caseSource}
                detail={caseDetail}
                variant="order"
                embedded
                orderItemSummary={itemSummary}
                legacyOrderPhotos={selectedLegacyPhotos}
                onUnlinkLegacyPhoto={handleUnlinkLegacyPhoto}
                canSwitchProduct={items.length > 1}
                onStepBack={() => setStep("select")}
                onBusyChange={setEditorBusy}
                onArchive={() => {}}
                onClose={onClose}
                onSaved={() => {
                  onChanged(`已保存「${itemSummary.title}（${itemSummary.size || "—"}）」的商品实拍与测量数据。`);
                  onClose();
                }}
                onSavedAndSwitch={() => {
                  onChanged(`已保存「${itemSummary.title}（${itemSummary.size || "—"}）」的商品实拍与测量数据，请选择下一件商品。`);
                  setStep("select");
                }}
              />
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
