import { Suspense } from "react";
import { AdminOrderListV2 } from "@/components/admin/AdminOrderListV2";
import { requireAdmin } from "@/lib/adminAuth";

export default async function AdminOrdersPage() {
  await requireAdmin();

  return (
    <Suspense fallback={<div style={{ padding: 24, color: "#52637a" }}>正在加载订单管理…</div>}>
      <AdminOrderListV2 />
    </Suspense>
  );
}
