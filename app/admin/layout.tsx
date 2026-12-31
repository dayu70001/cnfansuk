import type { Metadata } from "next";
import { AdminV2Shell } from "@/components/admin/AdminV2Shell";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: {
    default: "CNFANS 管理后台",
    template: "%s | CNFANS 管理后台",
  },
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="admin-theme-scope" data-admin-root="true">
      <AdminV2Shell>{children}</AdminV2Shell>
    </div>
  );
}
