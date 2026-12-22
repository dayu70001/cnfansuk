import Link from "next/link";
import { requireAdmin } from "@/lib/adminAuth";
import { AdminLogoutButton } from "@/components/AdminLogoutButton";

export default async function AdminPage() {
  await requireAdmin();

  return (
    <section className="page-shell">
      <div className="page-heading">
        <p className="eyebrow">管理后台</p>
        <h1>CNFans UK 管理后台</h1>
        <p>管理产品、首页内容和客户订单。</p>
        <AdminLogoutButton />
      </div>
      <div className="admin-cards">
        <Link href="/admin/orders" prefetch={false}>
          <h2>订单管理</h2>
          <p>查看 D1 订单、商品明细并更新订单状态。</p>
        </Link>
        <Link href="/admin/products" prefetch={false}>
          <h2>产品管理</h2>
          <p>搜索商品并修改标题、分类、子类目与品牌。</p>
        </Link>
        <Link href="/admin/homepage" prefetch={false}>
          <h2>首页设置</h2>
          <p>修改首页图片、文案和社交链接，保存后同步到线上。</p>
        </Link>
        <Link href="/admin/media" prefetch={false}>
          <h2>素材库</h2>
          <p>集中管理图片与视频，分类、搜索并复制可公开使用的素材地址。</p>
        </Link>
        <Link href="/admin/customers" prefetch={false}>
          <h2>客户资料管理</h2>
          <p>维护客户联系方式、收货地址、尺码资料和关联订单。</p>
        </Link>
      </div>
    </section>
  );
}
