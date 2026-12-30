import { Suspense } from "react";
import { AdminOrderListV2 } from "@/components/admin/AdminOrderListV2";
import {
  loadInitialAdminOrders,
  type AdminOrdersSearchParamsInput,
} from "@/lib/adminOrderServer";

export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams?: Promise<AdminOrdersSearchParamsInput>;
}) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const { initialData, initialQueryKey, initialError } = await loadInitialAdminOrders(resolvedSearchParams);

  return (
    <Suspense fallback={<div style={{ padding: 24, color: "#52637a" }}>正在加载订单管理…</div>}>
      <AdminOrderListV2
        initialData={initialData}
        initialQueryKey={initialQueryKey}
        initialError={initialError}
      />
    </Suspense>
  );
}
