"use client";

import { useState, type ReactNode } from "react";

type FooterAccordionGroupProps = {
  id: string;
  title: string;
  children: ReactNode;
};

/**
 * Renders an always-open footer column on desktop (> 860px) and an
 * independently toggleable collapsible accordion group on mobile (<= 860px).
 * All anchor links remain present in initial SSR HTML for full crawlability.
 */
export function FooterAccordionGroup({ id, title, children }: FooterAccordionGroupProps) {
  const [open, setOpen] = useState(false);
  const panelId = `footer-group-${id}`;

  return (
    <>
      <h4 className="foot-col-heading-desktop">{title}</h4>
      <button
        type="button"
        className="foot-col-trigger"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{title}</span>
        <span className="foot-col-toggle-icon" aria-hidden="true">
          {open ? "−" : "+"}
        </span>
      </button>
      <div id={panelId} className={`foot-col-panel${open ? " is-open" : ""}`}>
        <div className="foot-col-panel-inner">{children}</div>
      </div>
    </>
  );
}
