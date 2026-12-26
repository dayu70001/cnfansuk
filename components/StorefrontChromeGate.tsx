"use client";

import { usePathname } from "next/navigation";

const PRODUCT_MEDIA_ROUTE_RE = /^\/product\/[^/]+\/media\/[^/]+\/?$/;

/**
 * Hides global site chrome (announcement bar, main nav header, footer, popups)
 * ONLY on standalone product media subpages (/product/[slug]/media/[mediaType]),
 * leaving every other storefront and admin route completely untouched.
 */
export function StorefrontChromeGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname && PRODUCT_MEDIA_ROUTE_RE.test(pathname)) {
    return null;
  }
  return <>{children}</>;
}
