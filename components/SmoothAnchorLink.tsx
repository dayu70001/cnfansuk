"use client";

import type { MouseEvent, ReactNode } from "react";

type SmoothAnchorLinkProps = {
  href: string;
  className?: string;
  children: ReactNode;
};

/**
 * Provides smooth in-page anchor scrolling without changing global
 * `html { scroll-behavior: auto; }`, preserving instant Checkout navigation.
 */
export function SmoothAnchorLink({ href, className, children }: SmoothAnchorLinkProps) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (!href.startsWith("#")) return;
    const target = document.getElementById(href.slice(1));
    if (!target) return;
    event.preventDefault();
    const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block: "start" });
    if (window.history?.replaceState) {
      window.history.replaceState(null, "", href);
    }
  }

  return (
    <a className={className} href={href} onClick={handleClick}>
      {children}
    </a>
  );
}
