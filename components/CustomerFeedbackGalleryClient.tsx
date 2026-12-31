"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { CustomerFeedbackItem } from "@/data/customerFeedback";
import styles from "./CustomerFeedbackGallery.module.css";

export const HOME_FEEDBACK_SCROLL_KEY = "cnfans_home_feedback_scroll_y";
export const HOME_FEEDBACK_RESTORE_KEY = "cnfans_home_feedback_restore";

type Props = {
  items: readonly CustomerFeedbackItem[];
};

export function CustomerFeedbackGalleryClient({ items }: Props) {
  const router = useRouter();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const touchStartX = useRef<number | null>(null);
  const lastFocusedRef = useRef<HTMLButtonElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  const openLightbox = useCallback((index: number, trigger: HTMLButtonElement | null) => {
    lastFocusedRef.current = trigger;
    setActiveIndex(index);
  }, []);

  const closeLightbox = useCallback(() => {
    setActiveIndex(null);
    requestAnimationFrame(() => lastFocusedRef.current?.focus({ preventScroll: true }));
  }, []);

  const showPrev = useCallback(() => {
    setActiveIndex((current) => (current === null ? null : (current - 1 + items.length) % items.length));
  }, [items.length]);

  const showNext = useCallback(() => {
    setActiveIndex((current) => (current === null ? null : (current + 1) % items.length));
  }, [items.length]);

  useEffect(() => {
    const isOpen = activeIndex !== null;
    document.documentElement.classList.toggle("feedback-lightbox-open", isOpen);
    if (!isOpen) return () => document.documentElement.classList.remove("feedback-lightbox-open");

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    requestAnimationFrame(() => closeButtonRef.current?.focus({ preventScroll: true }));

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeLightbox();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        showPrev();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        showNext();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.documentElement.classList.remove("feedback-lightbox-open");
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [activeIndex, closeLightbox, showPrev, showNext]);

  function handleBackToHomepage() {
    try {
      if (window.sessionStorage.getItem(HOME_FEEDBACK_SCROLL_KEY) !== null) {
        window.sessionStorage.setItem(HOME_FEEDBACK_RESTORE_KEY, "1");
      }
    } catch {
      // Ignore storage failures
    }
    router.push("/");
  }

  const activeItem = activeIndex !== null ? items[activeIndex] : null;

  return (
    <div className={styles.galleryPage}>
      <div className={styles.galleryWrap}>
        <div className={styles.backBar}>
          <button type="button" className={styles.backLink} onClick={handleBackToHomepage}>
            <span aria-hidden="true">←</span>
            <span>Back to homepage</span>
          </button>
        </div>

        <header className={styles.header}>
          <span className={styles.eyebrow}>CNFANS UK</span>
          <h1>Customer Feedback</h1>
          <p className={styles.lead}>Real customer messages, delivery updates and product feedback.</p>
          <p className={styles.privacy}>Customer details are blurred for privacy.</p>
        </header>

        <div className={styles.grid} role="list" aria-label="Customer feedback screenshots">
          {items.map((item, index) => (
            <article className={styles.card} key={item.id} role="listitem">
              <button
                type="button"
                className={styles.cardButton}
                aria-label={`View customer feedback screenshot ${String(item.id).padStart(2, "0")} in full size`}
                onClick={(event) => openLightbox(index, event.currentTarget)}
              >
                <div className={styles.media}>
                  <img
                    src={item.image}
                    alt={`Customer order screenshot ${String(item.id).padStart(2, "0")}`}
                    loading={index < 4 ? "eager" : "lazy"}
                    decoding="async"
                  />
                </div>
              </button>
            </article>
          ))}
        </div>
      </div>

      {activeItem && activeIndex !== null ? (
        <div
          className={styles.lightboxBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={`Customer feedback screenshot ${activeIndex + 1} of ${items.length}`}
          onClick={(event) => {
            if (event.target === event.currentTarget) closeLightbox();
          }}
          onTouchStart={(event) => {
            touchStartX.current = event.touches[0]?.clientX ?? null;
          }}
          onTouchEnd={(event) => {
            const start = touchStartX.current;
            const end = event.changedTouches[0]?.clientX ?? null;
            touchStartX.current = null;
            if (start === null || end === null) return;
            const delta = end - start;
            if (delta > 48) showPrev();
            else if (delta < -48) showNext();
          }}
        >
          <button
            ref={closeButtonRef}
            type="button"
            className={styles.lightboxClose}
            aria-label="Close image viewer"
            onClick={closeLightbox}
          >
            ×
          </button>

          <button
            type="button"
            className={`${styles.lightboxNav} ${styles.lightboxPrev}`}
            aria-label="Previous customer feedback screenshot"
            onClick={showPrev}
          >
            ←
          </button>

          <div className={styles.lightboxDialog}>
            <img
              className={styles.lightboxImg}
              src={activeItem.image}
              alt={`Customer order screenshot ${String(activeItem.id).padStart(2, "0")}`}
            />
            <p className={styles.lightboxMeta}>
              {activeIndex + 1} / {items.length}
            </p>
          </div>

          <button
            type="button"
            className={`${styles.lightboxNav} ${styles.lightboxNext}`}
            aria-label="Next customer feedback screenshot"
            onClick={showNext}
          >
            →
          </button>
        </div>
      ) : null}
    </div>
  );
}
