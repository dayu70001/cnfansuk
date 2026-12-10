"use client";

import { usePathname } from "next/navigation";
import { TrustpilotReviewEntry } from "@/components/TrustpilotReviewEntry";
import { isTrustpilotExcludedPath } from "@/lib/trustpilot";

/**
 * Unified Footer Trustpilot review entry placed directly under the CNFANS UK
 * brand summary on all ordinary public pages (including the homepage).
 * Suppressed completely on Checkout, payment, order-success and admin routes.
 */
export function FooterTrustpilotEntry() {
  const pathname = usePathname();

  if (isTrustpilotExcludedPath(pathname)) {
    return null;
  }

  return <TrustpilotReviewEntry placement="footer" showWidget />;
}
