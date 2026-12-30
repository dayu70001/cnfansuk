import { ProductAdminPanel } from "@/components/ProductAdminPanel";
import { ProductDuplicateManager } from "@/components/ProductDuplicateManager";
import { requireAdmin } from "@/lib/adminAuth";
import styles from "@/components/admin/AdminV2Shell.module.css";

export default async function AdminProductsPage() {
  await requireAdmin();

  return (
    <section className={styles.moduleContainer} data-testid="admin-module-products">
      <div className={styles.moduleHeader}>
        <div>
          <h1 className={styles.moduleTitle}>产品管理</h1>
          <p className={styles.moduleSubtitle}>搜索商品并维护标题、分类、子类目与品牌。</p>
        </div>
      </div>
      <ProductDuplicateManager />
      <details className="admin-duplicate-legacy">
        <summary>旧版产品管理与 AI 分类扫描</summary>
        <p>原有分类、品牌编辑和分类扫描功能仍保留在这里。</p>
        <ProductAdminPanel />
      </details>
    </section>
  );
}
