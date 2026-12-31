"use client";

import { useEffect, useRef } from "react";
import {
  isTrustpilotWidgetConfigured,
  TRUSTPILOT_REVIEW_URL,
  TRUSTPILOT_WIDGET_CONFIG,
} from "@/lib/trustpilot";

declare global {
  interface Window {
    Trustpilot?: {
      loadFromElement?: (element: HTMLElement, forceReload?: boolean) => void;
    };
  }
}

export function TrustpilotReviewEntry({
  placement,
  showWidget = true,
}: {
  placement: "feedback" | "footer";
  showWidget?: boolean;
}) {
  const widgetRef = useRef<HTMLDivElement>(null);
  const canMountWidget = showWidget && isTrustpilotWidgetConfigured(TRUSTPILOT_WIDGET_CONFIG);

  useEffect(() => {
    if (!canMountWidget || !TRUSTPILOT_WIDGET_CONFIG.scriptSrc) return;

    const loadWidget = () => {
      if (widgetRef.current && window.Trustpilot?.loadFromElement) {
        window.Trustpilot.loadFromElement(widgetRef.current, true);
      }
    };

    if (window.Trustpilot?.loadFromElement) {
      loadWidget();
      return;
    }

    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-trustpilot-bootstrap="true"]',
    );
    if (existing) {
      existing.addEventListener("load", loadWidget, { once: true });
      return () => existing.removeEventListener("load", loadWidget);
    }

    const script = document.createElement("script");
    script.src = TRUSTPILOT_WIDGET_CONFIG.scriptSrc;
    script.async = true;
    script.defer = true;
    script.dataset.trustpilotBootstrap = "true";
    script.addEventListener("load", loadWidget, { once: true });
    document.head.appendChild(script);
    return () => script.removeEventListener("load", loadWidget);
  }, [canMountWidget]);

  const isFeedback = placement === "feedback";

  return (
    <div
      className={isFeedback ? "feedback-trustpilot" : "footer-trustpilot"}
      data-trustpilot-placement={placement}
    >
      {canMountWidget ? (
        <div className={isFeedback ? "feedback-trustpilot-widget-shell" : "footer-trustpilot-widget-shell"}>
          <div
            ref={widgetRef}
            className="trustpilot-widget"
            data-locale={TRUSTPILOT_WIDGET_CONFIG.locale}
            data-template-id={TRUSTPILOT_WIDGET_CONFIG.templateId || undefined}
            data-businessunit-id={TRUSTPILOT_WIDGET_CONFIG.businessUnitId || undefined}
            data-style-height={TRUSTPILOT_WIDGET_CONFIG.styleHeight}
            data-style-width={TRUSTPILOT_WIDGET_CONFIG.styleWidth}
          >
            <a href={TRUSTPILOT_REVIEW_URL} target="_blank" rel="noopener noreferrer">
              Trustpilot
            </a>
          </div>
        </div>
      ) : null}

      {isFeedback ? (
        <a
          className="feedback-trustpilot-action"
          href={TRUSTPILOT_REVIEW_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          Review us on Trustpilot
        </a>
      ) : null}

      {isFeedback ? (
        <a
          className="feedback-trustpilot-link"
          href={TRUSTPILOT_REVIEW_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Read our reviews on Trustpilot"
        >
          <span className="feedback-trustpilot-link-desktop">Read our reviews on Trustpilot</span>
          <span className="feedback-trustpilot-link-mobile" aria-hidden="true">Read our reviews</span>
          <span className="feedback-trustpilot-link-compact" aria-hidden="true">Read reviews</span>
          <span className="feedback-trustpilot-arrow" aria-hidden="true"> →</span>
        </a>
      ) : (
        <a
          className="footer-trustpilot-link"
          href={TRUSTPILOT_REVIEW_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          Read our reviews on Trustpilot
          <span aria-hidden="true"> →</span>
        </a>
      )}
    </div>
  );
}
