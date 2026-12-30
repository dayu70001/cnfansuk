import { Suspense } from "react";
import { AdminOrderDetailV2 } from "@/components/admin/AdminOrderDetailV2";
import { loadInitialAdminOrderDetail } from "@/lib/adminOrderServer";

export default async function AdminOrderDetailPage({
  params,
}: {
  params: Promise<{ orderNumber: string }>;
}) {
  const { orderNumber } = await params;
  const decoded = decodeURIComponent(orderNumber);
  const { initialOrder, initialError } = await loadInitialAdminOrderDetail(decoded);

  return (
    <Suspense fallback={<div style={{ padding: 24, color: "#52637a" }}>正在加载订单详情…</div>}>
      <AdminOrderDetailV2
        orderNumber={decoded}
        initialOrder={initialOrder}
        initialError={initialError}
      />
    </Suspense>
  );
}
