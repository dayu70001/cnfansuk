import { requireAdmin } from "@/lib/adminAuth";
import { MediaLibrary } from "@/components/admin/media/MediaLibrary";
import { MediaV3 } from "@/components/admin/media/MediaV3";
import styles from "@/components/admin/AdminV2Shell.module.css";

export default async function AdminMediaPage({ searchParams }: {
  searchParams: Promise<{ quick?: string; product?: string; order?: string; item?: string; legacy?: string }>;
}) {
  await requireAdmin();
  const params = await searchParams;
  const id = Number(params.item);
  const initialQuickSource = params.quick === "1" ? {
    product: typeof params.product === "string" ? params.product.slice(0, 120) : undefined,
    order: typeof params.order === "string" ? params.order.slice(0, 40) : undefined,
    item: Number.isSafeInteger(id) && id > 0 ? id : undefined,
  } : undefined;
  return (
    <section className={styles.moduleContainer} data-testid="admin-module-media">
      {params.legacy === "1"
        ? <MediaLibrary initialQuickSource={initialQuickSource} />
        : <MediaV3 initialQuickSource={initialQuickSource} />}
    </section>
  );
}
