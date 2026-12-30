import "server-only";

import { redirect } from "next/navigation";
import { fetchAdminWorkerWithSession } from "@/lib/adminAuth";
import type {
  AdminOrderCounts,
  AdminOrderDetail,
  AdminOrderListRow,
  AdminOrderStatusFilter,
} from "@/lib/adminOrderTypes";

export const ADMIN_ORDERS_PAGE_LIMIT = 10;

export type InitialAdminOrdersPayload = {
  orders: AdminOrderListRow[];
  total: number;
  page: number;
  limit: number;
  pages: number;
  counts: AdminOrderCounts;
};

export type AdminOrdersSearchParamsInput = {
  status?: string | string[];
  q?: string | string[];
  page?: string | string[];
};

function firstParam(raw: string | string[] | undefined): string {
  if (Array.isArray(raw)) return typeof raw[0] === "string" ? raw[0] : "";
  return typeof raw === "string" ? raw : "";
}

export function parseAdminOrderStatusParam(raw: string | null | undefined): AdminOrderStatusFilter {
  if (raw === "pending_payment" || raw === "paid" || raw === "cancelled") {
    return raw;
  }
  return "";
}

export function buildAdminOrdersQueryKey(status: AdminOrderStatusFilter, query: string, page: number): string {
  return `${status}|${query.trim()}|${page}`;
}

export async function loadInitialAdminOrders(
  searchParams?: AdminOrdersSearchParamsInput,
): Promise<{
  initialData: InitialAdminOrdersPayload | null;
  initialQueryKey: string;
  initialError: string;
}> {
  const status = parseAdminOrderStatusParam(firstParam(searchParams?.status));
  const query = firstParam(searchParams?.q).trim();
  const pageRaw = Number.parseInt(firstParam(searchParams?.page) || "1", 10);
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const queryKey = buildAdminOrdersQueryKey(status, query, page);

  const params = new URLSearchParams({
    page: String(page),
    limit: String(ADMIN_ORDERS_PAGE_LIMIT),
  });
  if (status) params.set("status", status);
  if (query) params.set("q", query);

  const result = await fetchAdminWorkerWithSession(`/admin/orders?${params.toString()}`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });

  if (!result.authStatus.authenticated) {
    redirect("/admin/login");
  }

  if (!result.response) {
    return {
      initialData: null,
      initialQueryKey: queryKey,
      initialError: "读取订单列表失败，请稍后重试。",
    };
  }

  const data = (await result.response.json().catch(() => null)) as
    | (Partial<InitialAdminOrdersPayload> & { error?: string })
    | null;

  if (!result.response.ok || !data || !Array.isArray(data.orders)) {
    return {
      initialData: null,
      initialQueryKey: queryKey,
      initialError: data?.error || "读取订单列表失败，请稍后重试。",
    };
  }

  const resolvedPage = Number(data.page || page) || 1;
  const resolvedKey = buildAdminOrdersQueryKey(status, query, resolvedPage);

  return {
    initialData: {
      orders: data.orders,
      total: Number(data.total || 0),
      page: resolvedPage,
      limit: Number(data.limit || ADMIN_ORDERS_PAGE_LIMIT),
      pages: Math.max(1, Number(data.pages || 1)),
      counts: data.counts ?? {
        all: 0,
        pending_payment: 0,
        paid: 0,
        cancelled: 0,
      },
    },
    initialQueryKey: resolvedKey,
    initialError: "",
  };
}

export async function loadInitialAdminOrderDetail(orderNumber: string): Promise<{
  initialOrder: AdminOrderDetail | null;
  initialError: string;
}> {
  const result = await fetchAdminWorkerWithSession(
    `/admin/orders/${encodeURIComponent(orderNumber)}`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
    },
  );

  if (!result.authStatus.authenticated) {
    redirect("/admin/login");
  }

  if (!result.response) {
    return {
      initialOrder: null,
      initialError: "读取订单详情失败，请稍后重试。",
    };
  }

  const data = (await result.response.json().catch(() => null)) as
    | { order?: AdminOrderDetail; error?: string }
    | null;

  if (!result.response.ok || !data?.order) {
    return {
      initialOrder: null,
      initialError: data?.error || (result.response.status === 404 ? "未找到该订单。" : "读取订单详情失败，请稍后重试。"),
    };
  }

  return {
    initialOrder: data.order,
    initialError: "",
  };
}
