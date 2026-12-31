"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useCart } from "@/components/CartProvider";
import {
  computeFloatingTriggerZone,
  rectsOverlapWithMargin,
} from "@/lib/floatingContactAvoidance";
import styles from "./FloatingContact.module.css";

// Lazy-load the support chat window, knowledge base and matcher ONLY on first user click.
// Closed pages load zero support knowledge bytes and trigger zero network calls.
const FloatingSupportPanel = dynamic(
  () => import("./FloatingSupportPanel").then((mod) => mod.FloatingSupportPanel),
  { ssr: false },
);

const EXCLUDED_PREFIXES = [
  "/checkout",
  "/order-success",
  "/payments",
  "/admin",
  "/homepage-admin",
  "/login",
  "/connect",
];

const PRODUCT_MEDIA_RE = /^\/product\/[^/]+\/media\/[^/]+\/?$/;

export function isFloatingContactExcludedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const clean = pathname.split("?")[0].split("#")[0];
  if (PRODUCT_MEDIA_RE.test(clean)) return true;
  return EXCLUDED_PREFIXES.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`));
}

function hasBlockingOverlay(): boolean {
  if (typeof document === "undefined") return false;
  const root = document.documentElement;
  if (
    root.classList.contains("cart-open") ||
    root.classList.contains("mobile-menu-open") ||
    root.classList.contains("country-currency-modal-open") ||
    root.classList.contains("desktop-filter-drawer-open") ||
    root.classList.contains("feedback-lightbox-open")
  ) {
    return true;
  }
  if (document.fullscreenElement) return true;
  if (document.querySelector(".cart-drawer.open, .mobile-menu.open, .desktop-filter-drawer.open, .pdp-lightbox[open]")) {
    return true;
  }
  if (document.querySelector('dialog[open], [aria-modal="true"]:not([aria-hidden="true"]):not([data-floating-contact-panel="true"])')) {
    return true;
  }
  return false;
}

type FloatingContactProps = {
  personalWhatsappUrl: string;
  personalTelegramUrl: string;
  whatsappChannelUrl: string;
  telegramChannelUrl: string;
};

export function FloatingContact({
  personalWhatsappUrl,
  personalTelegramUrl,
  whatsappChannelUrl,
  telegramChannelUrl,
}: FloatingContactProps) {
  const pathname = usePathname();
  const { isOpen: isCartOpen } = useCart();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [suppressed, setSuppressed] = useState(false);
  const [overlapAvoided, setOverlapAvoided] = useState(false);
  const [pdpTitle, setPdpTitle] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const triggerMetricsRef = useRef<{ width: number; height: number; rightInset: number; bottomInset: number }>({
    width: 152,
    height: 48,
    rightInset: 20,
    bottomInset: 20,
  });

  const open = openPath !== null && openPath === pathname;
  const excluded = isFloatingContactExcludedPath(pathname);

  const closePanel = useCallback((restoreFocus = false) => {
    setOpenPath(null);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
    }
  }, []);

  const openPanel = useCallback(() => {
    const currentPath = pathname ?? "/";
    if (/^\/product\/[^/]+\/?$/.test(currentPath)) {
      const heading = document.querySelector("main h1")?.textContent?.trim() || null;
      setPdpTitle(heading);
    } else {
      setPdpTitle(null);
    }
    setOpenPath(currentPath);
  }, [pathname]);

  // Hide automatically when any drawer, modal, lightbox, or fullscreen video is active
  useEffect(() => {
    if (excluded) return;
    let rafId: number | null = null;
    const sync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const blocked = isCartOpen || hasBlockingOverlay();
        setSuppressed(blocked);
        if (blocked) setOpenPath(null);
      });
    };

    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class", "open", "aria-modal", "aria-hidden"],
    });
    document.addEventListener("fullscreenchange", sync);
    sync();

    return () => {
      observer.disconnect();
      document.removeEventListener("fullscreenchange", sync);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [excluded, isCartOpen]);

  // Avoid overlapping PDP purchase CTA buttons (Add to cart / Order now)
  useEffect(() => {
    if (excluded || suppressed || isCartOpen) return;
    let rafId: number | null = null;

    const measureOverlap = () => {
      rafId = null;
      const vw = window.visualViewport?.width || window.innerWidth;
      const vh = window.visualViewport?.height || window.innerHeight;
      const purchaseTargets = Array.from(
        document.querySelectorAll<HTMLElement>(".pdp-purchase-actions, .pdp-purchase-actions button"),
      );
      if (purchaseTargets.length === 0) {
        setOverlapAvoided((prev) => (prev ? false : prev));
        return;
      }

      const triggerEl = triggerRef.current;
      if (triggerEl) {
        const tr = triggerEl.getBoundingClientRect();
        if (tr.width > 0 && tr.height > 0) {
          triggerMetricsRef.current = {
            width: tr.width,
            height: tr.height,
            rightInset: Math.max(12, vw - tr.right),
            bottomInset: Math.max(12, vh - tr.bottom),
          };
        }
      } else {
        const isMobile = vw <= 860;
        triggerMetricsRef.current = {
          ...triggerMetricsRef.current,
          height: isMobile ? 46 : 50,
          rightInset: isMobile ? 14 : 20,
          bottomInset: isMobile ? 16 : 20,
        };
      }

      const zone = computeFloatingTriggerZone(
        { width: vw, height: vh },
        { width: triggerMetricsRef.current.width, height: triggerMetricsRef.current.height },
        { right: triggerMetricsRef.current.rightInset, bottom: triggerMetricsRef.current.bottomInset },
      );

      const collides = purchaseTargets.some((el) => {
        const rect = el.getBoundingClientRect();
        return rectsOverlapWithMargin(zone, rect, { width: vw, height: vh }, 10);
      });
      setOverlapAvoided((prev) => (prev === collides ? prev : collides));
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(measureOverlap);
    };

    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    window.addEventListener("orientationchange", schedule, { passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener("resize", schedule);
    vv?.addEventListener("scroll", schedule);

    const mainEl = document.querySelector("main");
    mainEl?.addEventListener("load", schedule, true);

    const resizeObserver = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    const actionsEl = document.querySelector(".pdp-purchase-actions");
    const infoEl = document.querySelector(".pdp-info");
    if (resizeObserver) {
      if (actionsEl) resizeObserver.observe(actionsEl);
      if (infoEl) resizeObserver.observe(infoEl);
    }

    const mutationObserver = infoEl ? new MutationObserver(schedule) : null;
    mutationObserver?.observe(infoEl!, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class"] });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      vv?.removeEventListener("resize", schedule);
      vv?.removeEventListener("scroll", schedule);
      mainEl?.removeEventListener("load", schedule, true);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [excluded, isCartOpen, pathname, suppressed]);

  // Outside click and ESC close when window is open
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target;
      if (target instanceof Node && rootRef.current && !rootRef.current.contains(target)) {
        closePanel(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closePanel(true);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown, { passive: true });
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, closePanel]);

  if (excluded || suppressed || isCartOpen) return null;

  return (
    <div
      className={open ? `${styles.floatingRoot} ${styles.floatingRootOpen}` : styles.floatingRoot}
      ref={rootRef}
      data-floating-contact="true"
      data-support-open={open ? "true" : "false"}
      data-overlap-avoided={!open && overlapAvoided ? "true" : "false"}
    >
      {open ? (
        <FloatingSupportPanel
          pathname={pathname}
          pdpTitle={pdpTitle}
          personalWhatsappUrl={personalWhatsappUrl}
          personalTelegramUrl={personalTelegramUrl}
          whatsappChannelUrl={whatsappChannelUrl}
          telegramChannelUrl={telegramChannelUrl}
          onClose={closePanel}
        />
      ) : !overlapAvoided ? (
        <button
          ref={triggerRef}
          type="button"
          className={styles.trigger}
          aria-expanded={false}
          aria-controls="floating-contact-panel"
          onClick={openPanel}
        >
          <ChatBubbleIcon />
          <span>Chat with us</span>
        </button>
      ) : null}
    </div>
  );
}

function ChatBubbleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
    </svg>
  );
}
