import { CustomerCRM } from "@/components/admin/CustomerCRM";
import { requireAdmin } from "@/lib/adminAuth";
import styles from "@/components/admin/AdminV2Shell.module.css";

export default async function AdminCustomersPage() {
  await requireAdmin();
  return (
    <section className={styles.moduleContainer} data-testid="admin-module-customers">
      <CustomerCRM />
    </section>
  );
}
