import { CustomerCRM } from "@/components/admin/CustomerCRM";
import { requireAdmin } from "@/lib/adminAuth";

export default async function AdminCustomersPage() {
  await requireAdmin();
  return <section className="page-shell"><CustomerCRM /></section>;
}
