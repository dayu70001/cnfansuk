import { Suspense } from "react";
import { AdminOrderDetailV2 } from "@/components/admin/AdminOrderDetailV2";
import { requireAdmin } from "@/lib/adminAuth";

export default async function AdminOrderDetailPage({
  params,
}: {
  params: Promise<{ orderNumber: string }>;
}) {
  await requireAdmin();
  const { orderNumber } = await params;
  const decoded = decodeURIComponent(orderNumber);

  return (
    <Suspense fallback={<div style={{ padding: 24, color: "#52637a" }}>正在加载订单详情…</div>}>
      <AdminOrderDetailV2 orderNumber={decoded} />
    </Suspense>
  );
}
