"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import styles from "./AdminV2Shell.module.css";

type NavItem = {
  id: string;
  href: string;
  label: string;
  match: (pathname: string) => boolean;
  icon: ReactNode;
};

const NAV_ITEMS: NavItem[] = [
  {
    id: "orders",
    href: "/admin/orders",
    label: "订单管理",
    match: (p) => p === "/admin" || p === "/admin/orders" || p.startsWith("/admin/orders/"),
    icon: (
      <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="8" y="2" width="8" height="4" rx="1" />
        <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
        <path d="M9 12h6M9 16h6" />
      </svg>
    ),
  },
  {
    id: "products",
    href: "/admin/products",
    label: "产品管理",
    match: (p) => p === "/admin/products" || p.startsWith("/admin/products/"),
    icon: (
      <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
        <path d="m3.3 7 8.7 5 8.7-5M12 22V12" />
      </svg>
    ),
  },
  {
    id: "customers",
    href: "/admin/customers",
    label: "客户资料管理",
    match: (p) => p === "/admin/customers" || p.startsWith("/admin/customers/"),
    icon: (
      <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  {
    id: "media",
    href: "/admin/media",
    label: "素材库",
    match: (p) => p === "/admin/media" || p.startsWith("/admin/media/"),
    icon: (
      <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="9" cy="9" r="2" />
        <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
      </svg>
    ),
  },
  {
    id: "homepage",
    href: "/admin/homepage",
    label: "首页设置",
    match: (p) => p === "/admin/homepage" || p.startsWith("/admin/homepage/") || p === "/homepage-admin",
    icon: (
      <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
        <polyline points="9 22 9 12 15 12 15 22" />
      </svg>
    ),
  },
];

export function AdminV2Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/admin";
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  if (pathname === "/admin/login" || pathname.startsWith("/admin/login/")) {
    return <>{children}</>;
  }

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await fetch("/api/admin/logout", { method: "POST" });
    } finally {
      router.replace("/admin/login");
      router.refresh();
    }
  }

  return (
    <div className={styles.layout} data-testid="admin-v2-shell">
      {mobileMenuOpen ? (
        <div
          className={styles.mobileBackdrop}
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      ) : null}

      <aside
        className={`${styles.sidebar}${mobileMenuOpen ? ` ${styles.sidebarOpen}` : ""}`}
        aria-label="管理后台侧边栏"
      >
        <Link href="/admin/orders" prefetch={false} className={styles.brand} onClick={() => setMobileMenuOpen(false)}>
          <span className={styles.brandMark} aria-hidden="true">C</span>
          <span className={styles.brandText}>
            <span className={styles.brandTitle}>CNFANS</span>
            <span className={styles.brandSub}>管理后台</span>
          </span>
        </Link>

        <nav className={styles.nav} aria-label="后台导航">
          {NAV_ITEMS.map((item) => {
            const active = item.match(pathname);
            return (
              <Link
                key={item.id}
                href={item.href}
                prefetch={false}
                data-testid={`admin-nav-${item.id}`}
                aria-current={active ? "page" : undefined}
                onClick={() => setMobileMenuOpen(false)}
                className={`${styles.navLink}${active ? ` ${styles.navLinkActive}` : ""}`}
              >
                {item.icon}
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className={styles.sidebarFooter}>
          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
            data-testid="admin-logout-btn"
            className={styles.logoutBtn}
          >
            <svg className={styles.navIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
            <span>{loggingOut ? "正在退出…" : "退出登录"}</span>
          </button>
        </div>
      </aside>

      <div className={styles.contentWrap}>
        <div className={styles.mobileBar}>
          <span style={{ fontWeight: 700, fontSize: 15, letterSpacing: "0.06em" }}>CNFANS 管理后台</span>
          <button
            type="button"
            className={styles.mobileMenuBtn}
            onClick={() => setMobileMenuOpen((open) => !open)}
            aria-expanded={mobileMenuOpen}
            data-testid="admin-mobile-menu-btn"
          >
            {mobileMenuOpen ? "关闭菜单" : "导航菜单"}
          </button>
        </div>

        <div className={styles.contentInner}>{children}</div>
      </div>
    </div>
  );
}
