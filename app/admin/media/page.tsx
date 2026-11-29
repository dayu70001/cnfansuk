import { requireAdmin } from "@/lib/adminAuth";
import { MediaLibrary } from "@/components/admin/media/MediaLibrary";

export default async function AdminMediaPage() {
  await requireAdmin();
  return <MediaLibrary />;
}
