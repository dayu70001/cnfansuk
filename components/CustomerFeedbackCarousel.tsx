"use client";

import { useEffect } from "react";
import Link from "next/link";
import { TrustpilotReviewEntry } from "@/components/TrustpilotReviewEntry";
import { HOME_FEEDBACK_RESTORE_KEY, HOME_FEEDBACK_SCROLL_KEY } from "@/components/CustomerFeedbackGalleryClient";
import type { CustomerFeedbackItem } from "@/data/customerFeedback";
import styles from "./HomepageV5.module.css";

/**
 * Homepage Customer Feedback showcase (V5.0):
 * - Desktop: fixed 4 real screenshots in 1 row (no carousel, no auto-scroll).
 * - Mobile: fixed 2 real screenshots in 1 row (cards 3 & 4 are CSS-hidden with
 *   `loading="lazy"` so mobile never fetches them or the remaining 16 gallery images).
 * - Unified CTA links cleanly to `/customer-feedback` with `prefetch={false}` and
 *   restores exact homepage scroll position upon returning.
 */
export function CustomerFeedbackCarousel({ items }: { items: readonly CustomerFeedbackItem[] }) {
  const previewItems = items.slice(0, 4);

  useEffect(() => {
    try {
      const shouldRestore = window.sessionStorage.getItem(HOME_FEEDBACK_RESTORE_KEY) === "1";
      const rawScroll = window.sessionStorage.getItem(HOME_FEEDBACK_SCROLL_KEY);
      if (shouldRestore && rawScroll !== null) {
        const targetY = Number(rawScroll);
        window.sessionStorage.removeItem(HOME_FEEDBACK_RESTORE_KEY);
        window.sessionStorage.removeItem(HOME_FEEDBACK_SCROLL_KEY);
        if (Number.isFinite(targetY) && targetY > 0) {
          requestAnimationFrame(() => {
            window.scrollTo({ top: targetY, behavior: "auto" });
          });
        }
      }
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  function rememberScrollPosition() {
    try {
      window.sessionStorage.setItem(HOME_FEEDBACK_SCROLL_KEY, String(Math.round(window.scrollY)));
      window.sessionStorage.setItem(HOME_FEEDBACK_RESTORE_KEY, "1");
    } catch {
      // Ignore storage restrictions
    }
  }

  return (
    <section id="customer-feedback" className={styles.feedbackSection} aria-labelledby="customer-feedback-title">
      <div className={styles.sectionWrap}>
        <header className={styles.feedbackHead}>
          <div className={styles.feedbackHeadCopy}>
            <h2 id="customer-feedback-title">Customer Feedback</h2>
            <p>Real customer messages, delivery updates and product feedback.</p>
            <p className={styles.feedbackPrivacy}>Customer details are blurred for privacy.</p>
          </div>
        </header>

        <div className={styles.feedbackGrid} data-feedback-preview-count={previewItems.length}>
          {previewItems.map((item, index) => (
            <article
              className={index >= 2 ? `${styles.feedbackCard} ${styles.feedbackCardDesktopOnly}` : styles.feedbackCard}
              key={item.id}
            >
              <Link
                href="/customer-feedback"
                prefetch={false}
                className={styles.feedbackCardLink}
                onClick={rememberScrollPosition}
                aria-label={`Open customer feedback gallery (screenshot ${String(item.id).padStart(2, "0")})`}
              >
                <div className={styles.feedbackMedia}>
                  <img
                    src={item.image}
                    alt={`Customer order screenshot ${String(item.id).padStart(2, "0")}`}
                    loading="lazy"
                    decoding="async"
                  />
                </div>
              </Link>
            </article>
          ))}
        </div>

        <div className={styles.feedbackFooterBar}>
          <Link
            href="/customer-feedback"
            prefetch={false}
            className={styles.feedbackViewAll}
            onClick={rememberScrollPosition}
          >
            View all customer feedback <span aria-hidden="true">↗</span>
          </Link>

          <div className={styles.feedbackTrustpilotWrap}>
            <TrustpilotReviewEntry placement="feedback" showWidget={false} />
          </div>
        </div>
      </div>
    </section>
  );
}
