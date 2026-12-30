import { requireAdmin } from "@/lib/adminAuth";
import { defaultSiteSettings, fetchSiteSettings } from "@/lib/siteSettings";
import { HomepageAdminClient } from "@/app/homepage-admin/HomepageAdminClient";
import styles from "@/components/admin/AdminV2Shell.module.css";

export default async function AdminHomepagePage() {
  const [, initialSettings] = await Promise.all([requireAdmin(), fetchSiteSettings()]);
  return (
    <section className={styles.moduleContainer} data-testid="admin-module-homepage">
      <div className={styles.moduleHeader}>
        <div>
          <h1 className={styles.moduleTitle}>首页设置</h1>
          <p className={styles.moduleSubtitle}>管理首页展示图片、文案及社交链接（本轮保留原有功能，不修改线上首页内容）。</p>
        </div>
      </div>
      <HomepageAdminClient defaults={defaultSiteSettings} initialSettings={initialSettings} />
    </section>
  );
}
