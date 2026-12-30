"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { formatMoney } from "@/lib/formatMoney";
import {
  formatAdminDateTime,
  SIMPLE_ORDER_STATUS_LABELS,
  type AdminOrderCounts,
  type AdminOrderListRow,
  type AdminOrderStatusFilter,
  type AdminSimpleOrderStatus,
} from "@/lib/adminOrderTypes";
import styles from "./AdminOrdersV2.module.css";

const RETURN_STATE_STORAGE_KEY = "cnfans_admin_orders_return_state_v2";
const PAGE_LIMIT = 10;

const STATUS_TABS: Array<{
  key: AdminOrderStatusFilter;
  countKey: "all" | "pending_payment" | "paid" | "cancelled";
  label: string;
}> = [
  { key: "", countKey: "all", label: "全部订单" },
  { key: "pending_payment", countKey: "pending_payment", label: "待付款" },
  { key: "paid", countKey: "paid", label: "已付款" },
  { key: "cancelled", countKey: "cancelled", label: "已取消" },
];

const EMPTY_COUNTS: AdminOrderCounts = {
  all: 0,
  pending_payment: 0,
  paid: 0,
  cancelled: 0,
};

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

function parseStatusParam(raw: string | null): AdminOrderStatusFilter {
  if (raw === "pending_payment" || raw === "paid" || raw === "cancelled") {
    return raw;
  }
  return "";
}

export type AdminOrderListInitialData = {
  orders: AdminOrderListRow[];
  total: number;
  page: number;
  limit: number;
  pages: number;
  counts: AdminOrderCounts;
};

type AdminOrderListV2Props = {
  initialData?: AdminOrderListInitialData | null;
  initialQueryKey?: string;
  initialError?: string;
};

export function AdminOrderListV2({
  initialData = null,
  initialQueryKey = "",
  initialError = "",
}: AdminOrderListV2Props = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialStatus = parseStatusParam(searchParams.get("status"));
  const initialQuery = searchParams.get("q") || "";
  const initialPageRaw = Number.parseInt(searchParams.get("page") || "1", 10);
  const initialPage = Number.isFinite(initialPageRaw) && initialPageRaw > 0 ? initialPageRaw : 1;
  const currentInitialKey = `${initialStatus}|${initialQuery.trim()}|${initialPage}`;
  const hasMatchingInitialData = Boolean(initialData && (!initialQueryKey || initialQueryKey === currentInitialKey));

  const [status, setStatus] = useState<AdminOrderStatusFilter>(initialStatus);
  const [searchInput, setSearchInput] = useState(initialQuery);
  const [appliedQuery, setAppliedQuery] = useState(initialQuery);
  const [page, setPage] = useState(hasMatchingInitialData && initialData ? initialData.page : initialPage);
  const [refreshTick, setRefreshTick] = useState(0);

  const [orders, setOrders] = useState<AdminOrderListRow[]>(hasMatchingInitialData && initialData ? initialData.orders : []);
  const [counts, setCounts] = useState<AdminOrderCounts>(hasMatchingInitialData && initialData ? initialData.counts : EMPTY_COUNTS);
  const [total, setTotal] = useState(hasMatchingInitialData && initialData ? initialData.total : 0);
  const [pages, setPages] = useState(hasMatchingInitialData && initialData ? Math.max(1, initialData.pages) : 1);
  const [loading, setLoading] = useState(!hasMatchingInitialData && !initialError);
  const [error, setError] = useState(initialError);

  const restoredScrollRef = useRef(false);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const consumedSsrKeyRef = useRef<string>(
    hasMatchingInitialData && initialData
      ? `${initialStatus}|${initialQuery.trim()}|${initialData.page}`
      : (initialError ? currentInitialKey : ""),
  );

  const restoreSavedScroll = useCallback(() => {
    if (restoredScrollRef.current || typeof window === "undefined") return;
    restoredScrollRef.current = true;
    try {
      const raw = window.sessionStorage.getItem(RETURN_STATE_STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as { scrollY?: number; ts?: number };
        if (typeof saved.scrollY === "number" && saved.scrollY > 0 && Date.now() - (saved.ts || 0) < 30 * 60_000) {
          window.requestAnimationFrame(() => window.scrollTo(0, saved.scrollY || 0));
        }
        window.sessionStorage.removeItem(RETURN_STATE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const syncUrlParams = useCallback((next: {
    status: AdminOrderStatusFilter;
    q: string;
    page: number;
  }) => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (next.status) params.set("status", next.status);
    if (next.q.trim()) params.set("q", next.q.trim());
    if (next.page > 1) params.set("page", String(next.page));
    const qs = params.toString();
    const targetUrl = qs ? `/admin/orders?${qs}` : "/admin/orders";
    window.history.replaceState(null, "", targetUrl);
  }, []);

  useEffect(() => {
    const trimmedQuery = appliedQuery.trim();
    const queryKey = `${status}|${trimmedQuery}|${page}`;
    if (refreshTick === 0 && consumedSsrKeyRef.current && consumedSsrKeyRef.current === queryKey) {
      consumedSsrKeyRef.current = "";
      restoreSavedScroll();
      return;
    }

    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;

    const params = new URLSearchParams({
      page: String(page),
      limit: String(PAGE_LIMIT),
    });
    if (status) params.set("status", status);
    if (trimmedQuery) params.set("q", trimmedQuery);

    fetch(`/api/admin/orders?${params.toString()}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (controller.signal.aborted) return;
        if (res.status === 401) {
          router.replace("/admin/login");
          return;
        }
        const data = (await res.json().catch(() => null)) as {
          orders?: AdminOrderListRow[];
          counts?: AdminOrderCounts;
          total?: number;
          page?: number;
          pages?: number;
          error?: string;
        } | null;
        if (controller.signal.aborted) return;
        if (!res.ok || !data || !Array.isArray(data.orders)) {
          setError(data?.error || "读取订单列表失败。");
          setLoading(false);
          return;
        }
        if (data.orders.length === 0 && page > 1) {
          const nextSafePage = Math.max(1, Math.min(page - 1, data.pages ?? 1));
          syncUrlParams({ status, q: trimmedQuery, page: nextSafePage });
          setPage(nextSafePage);
          return;
        }
        setOrders(data.orders);
        setCounts(data.counts ?? EMPTY_COUNTS);
        setTotal(data.total ?? 0);
        setPages(Math.max(1, data.pages ?? 1));
        setError("");
        setLoading(false);
        restoreSavedScroll();
      })
      .catch((cause) => {
        if (controller.signal.aborted || (cause instanceof Error && cause.name === "AbortError")) return;
        setError("无法连接订单接口，请稍后重试。");
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [router, status, appliedQuery, page, refreshTick, syncUrlParams, restoreSavedScroll]);

  function buildListQueryString(): string {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (appliedQuery.trim()) params.set("q", appliedQuery.trim());
    if (page > 1) params.set("page", String(page));
    return params.toString();
  }

  function rememberReturnState() {
    if (typeof window === "undefined") return;
    try {
      window.sessionStorage.setItem(
        RETURN_STATE_STORAGE_KEY,
        JSON.stringify({
          queryString: buildListQueryString(),
          scrollY: window.scrollY,
          ts: Date.now(),
        }),
      );
    } catch {
      // Ignore storage errors
    }
  }

  function detailHref(orderNumber: string): string {
    const qs = buildListQueryString();
    const base = `/admin/orders/${encodeURIComponent(orderNumber)}`;
    return qs ? `${base}?returnTo=${encodeURIComponent(`/admin/orders?${qs}`)}` : base;
  }

  function handleTabChange(nextStatus: AdminOrderStatusFilter) {
    if (nextStatus === status && page === 1) return;
    setLoading(true);
    setStatus(nextStatus);
    setPage(1);
    syncUrlParams({ status: nextStatus, q: appliedQuery, page: 1 });
  }

  function handleSearch(event: FormEvent) {
    event.preventDefault();
    const trimmed = searchInput.trim();
    if (trimmed === appliedQuery && page === 1) return;
    setLoading(true);
    setAppliedQuery(trimmed);
    setPage(1);
    syncUrlParams({ status, q: trimmed, page: 1 });
  }

  function handleReset() {
    if (!searchInput && !appliedQuery && page === 1) return;
    setSearchInput("");
    if (!appliedQuery && page === 1) return;
    setLoading(true);
    setAppliedQuery("");
    setPage(1);
    syncUrlParams({ status, q: "", page: 1 });
  }

  function handlePageChange(nextPage: number) {
    const safePage = Math.max(1, Math.min(pages, nextPage));
    if (safePage === page) return;
    setLoading(true);
    setPage(safePage);
    syncUrlParams({ status, q: appliedQuery, page: safePage });
  }

  return (
    <div className={styles.stack} data-testid="admin-order-list-v2">
      {/* Exactly 4 status filter tabs (UUFINDS style) */}
      <section className={`${styles.card} ${styles.tabsBar}`}>
        <div className={styles.tabsGroup} role="tablist" aria-label="订单状态筛选">
          {STATUS_TABS.map((tab) => {
            const active = status === tab.key;
            return (
              <button
                key={tab.countKey}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`status-tab-${tab.countKey}`}
                onClick={() => handleTabChange(tab.key)}
                className={`${styles.tabBtn}${active ? ` ${styles.tabBtnActive}` : ""}`}
              >
                <span>{tab.label}</span>
                <strong className={styles.tabCount}>{counts[tab.countKey]}</strong>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className={styles.btn}
          onClick={() => {
            setLoading(true);
            setRefreshTick((t) => t + 1);
          }}
          data-testid="order-list-refresh-btn"
        >
          <span>{loading ? "刷新中…" : "刷新"}</span>
        </button>
      </section>

      {/* Search bar */}
      <section className={`${styles.card} ${styles.searchBar}`}>
        <form onSubmit={handleSearch} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, width: "100%" }}>
          <div className={styles.searchInputWrap}>
            <svg className={styles.searchIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="按订单编号、客户姓名、邮箱或电话号码搜索"
              aria-label="搜索订单"
              data-testid="order-search-input"
              className={styles.searchInput}
            />
          </div>

          <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`} data-testid="order-search-submit">
            搜索
          </button>

          {appliedQuery ? (
            <button type="button" className={styles.btn} onClick={handleReset} data-testid="order-search-reset">
              清空筛选
            </button>
          ) : null}

          <span style={{ marginLeft: "auto", fontSize: 12, color: "#52637a", fontVariantNumeric: "tabular-nums" }}>
            共 {total} 笔订单 · 每页 {PAGE_LIMIT} 条
          </span>
        </form>
      </section>

      {error ? <div role="alert" className={styles.alertError}>{error}</div> : null}

      {/* Strictly 9 columns order table */}
      <section className={styles.card} style={{ overflow: "hidden" }}>
        <div className={styles.tableScroll}>
          <table className={styles.table} data-testid="admin-order-table">
            <thead>
              <tr>
                <th scope="col">订单编号</th>
                <th scope="col">客户姓名</th>
                <th scope="col">配送国家</th>
                <th scope="col" className={styles.numCell}>商品数量</th>
                <th scope="col" className={styles.numCell}>订单金额</th>
                <th scope="col">WS点击</th>
                <th scope="col">付款状态</th>
                <th scope="col">下单时间</th>
                <th scope="col" style={{ textAlign: "right" }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading && orders.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: "40px 12px", textAlign: "center", color: "#52637a" }}>
                    正在读取订单…
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ padding: "40px 12px", textAlign: "center", color: "#52637a" }}>
                    当前筛选条件下没有订单记录。
                  </td>
                </tr>
              ) : (
                orders.map((order) => (
                  <tr key={order.id} data-order-row={order.order_number}>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <Link
                        href={detailHref(order.order_number)}
                        prefetch={false}
                        onClick={rememberReturnState}
                        className={`${styles.orderLink} ${styles.mono}`}
                      >
                        {order.order_number}
                      </Link>
                    </td>
                    <td style={{ whiteSpace: "nowrap", fontWeight: 600, color: "#17253b" }}>
                      {order.customer_name}
                    </td>
                    <td style={{ whiteSpace: "nowrap", color: "#354963" }}>
                      {order.country_name}
                    </td>
                    <td className={styles.numCell} style={{ color: "#354963" }}>
                      {order.item_count}
                    </td>
                    <td className={styles.numCell}>
                      <strong style={{ color: "#17253b" }}>{formatMoney(order.final_total, order.currency)}</strong>{" "}
                      <span style={{ fontSize: 11, color: "#6b7d94" }}>{order.currency}</span>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }} data-testid={`ws-click-${order.order_number}`}>
                      <span className={`${styles.badge} ${order.whatsapp_clicked ? styles.badgeWaClicked : styles.badgeMuted}`}>
                        {order.whatsapp_clicked ? "是" : "否"}
                      </span>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <span
                        className={`${styles.badge} ${simpleStatusBadgeClass(order.simple_status)}`}
                        title={order.status_mapping_note || undefined}
                        data-testid={`payment-badge-${order.order_number}`}
                      >
                        {SIMPLE_ORDER_STATUS_LABELS[order.simple_status]}
                      </span>
                    </td>
                    <td style={{ whiteSpace: "nowrap", color: "#52637a", fontVariantNumeric: "tabular-nums" }}>
                      {formatAdminDateTime(order.created_at)}
                    </td>
                    <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                      <Link
                        href={detailHref(order.order_number)}
                        prefetch={false}
                        onClick={rememberReturnState}
                        className={`${styles.btn} ${styles.btnSm}`}
                        style={{ color: "#1e53ad" }}
                        data-testid={`btn-view-order-${order.order_number}`}
                      >
                        查看订单
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Server-side pagination footer */}
        <div className={styles.paginationBar} data-testid="order-list-pagination">
          <span style={{ fontVariantNumeric: "tabular-nums" }}>
            共 {total} 条 · 第 {page} / {pages} 页
          </span>
          <div className={styles.paginationControls}>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSm}`}
              disabled={page <= 1 || loading}
              onClick={() => handlePageChange(Math.max(1, page - 1))}
              data-testid="pagination-prev"
            >
              上一页
            </button>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnSm}`}
              disabled={page >= pages || loading}
              onClick={() => handlePageChange(Math.min(pages, page + 1))}
              data-testid="pagination-next"
            >
              下一页
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
