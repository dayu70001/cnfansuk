"use client";

import { usePathname } from "next/navigation";

const PRODUCT_MEDIA_ROUTE_RE = /^\/product\/[^/]+\/media\/[^/]+\/?$/;

function isAdminIsolatedRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname === "/admin"
    || pathname.startsWith("/admin/")
    || pathname === "/homepage-admin"
    || pathname.startsWith("/homepage-admin/");
}

/**
 * Hides global storefront chrome (announcement bar, main nav header, currency
 * selector, cart drawer, footer, newsletter, WhatsApp popups) on standalone
 * product media subpages and isolated Admin V2 routes, leaving every public
 * storefront page completely untouched.
 */
export function StorefrontChromeGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname && (PRODUCT_MEDIA_ROUTE_RE.test(pathname) || isAdminIsolatedRoute(pathname))) {
    return null;
  }
  return <>{children}</>;
}
