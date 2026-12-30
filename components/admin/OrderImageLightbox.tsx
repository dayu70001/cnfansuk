"use client";

import { useEffect, useState } from "react";
import { copyActualImageToClipboard, triggerManualImageDownload } from "@/lib/adminImageClipboard";
import styles from "./AdminOrdersV2.module.css";

export type LightboxSlide = {
  id: string;
  url: string;
  thumbUrl?: string;
  title: string;
  subtitle?: string;
  controlledCopyUrl: string;
  downloadName: string;
};

export function OrderImageLightbox({
  slides,
  initialIndex = 0,
  loading = false,
  onClose,
}: {
  slides: LightboxSlide[];
  initialIndex?: number;
  loading?: boolean;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(Math.max(0, Math.min(initialIndex, Math.max(0, slides.length - 1))));
  const [copying, setCopying] = useState(false);
  const [copyStatus, setCopyStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const safeIndex = Math.max(0, Math.min(index, Math.max(0, slides.length - 1)));
  const current = slides[safeIndex] ?? null;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowLeft" && slides.length > 1) {
        event.preventDefault();
        setIndex((curr) => (curr - 1 + slides.length) % slides.length);
        setCopyStatus(null);
      } else if (event.key === "ArrowRight" && slides.length > 1) {
        event.preventDefault();
        setIndex((curr) => (curr + 1) % slides.length);
        setCopyStatus(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, slides.length]);

  async function handleCopyCurrent() {
    if (!current || copying) return;
    setCopying(true);
    setCopyStatus(null);
    const result = await copyActualImageToClipboard({
      directUrl: current.url,
      controlledEndpointUrl: current.controlledCopyUrl,
    });
    setCopyStatus({ ok: result.ok, text: result.message });
    setCopying(false);
  }

  return (
    <div
      className={styles.lightboxBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label="图片放大查看器"
      data-testid="order-image-lightbox"
      onClick={onClose}
    >
      <button
        type="button"
        className={styles.lightboxCloseBtn}
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-label="关闭大图"
        data-testid="lightbox-close-btn"
      >
        ×
      </button>

      <div className={styles.lightboxStage} onClick={(e) => e.stopPropagation()}>
        {slides.length > 1 ? (
          <button
            type="button"
            className={`${styles.lightboxNavBtn} ${styles.lightboxNavPrev}`}
            aria-label="上一张图片"
            data-testid="lightbox-prev-btn"
            onClick={() => {
              setIndex((curr) => (curr - 1 + slides.length) % slides.length);
              setCopyStatus(null);
            }}
          >
            ‹
          </button>
        ) : null}

        {current ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={current.url}
            alt={current.title}
            className={styles.lightboxImg}
            data-testid="lightbox-active-img"
          />
        ) : (
          <div style={{ color: "#ffffff", fontSize: 14 }}>暂无可预览图片</div>
        )}

        {slides.length > 1 ? (
          <button
            type="button"
            className={`${styles.lightboxNavBtn} ${styles.lightboxNavNext}`}
            aria-label="下一张图片"
            data-testid="lightbox-next-btn"
            onClick={() => {
              setIndex((curr) => (curr + 1) % slides.length);
              setCopyStatus(null);
            }}
          >
            ›
          </button>
        ) : null}
      </div>

      {current ? (
        <div className={styles.lightboxToolbar} onClick={(e) => e.stopPropagation()}>
          <span>
            {current.title}
            {current.subtitle ? ` · ${current.subtitle}` : ""}
            {slides.length > 1 ? ` (${safeIndex + 1} / ${slides.length})` : ""}
            {loading ? " · 正在加载更多图库…" : ""}
          </span>

          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={copying}
            data-testid="lightbox-copy-image-btn"
            onClick={() => void handleCopyCurrent()}
          >
            {copying ? "正在复制图片…" : "复制图片"}
          </button>

          <button
            type="button"
            className={styles.btn}
            data-testid="lightbox-download-image-btn"
            onClick={() => triggerManualImageDownload(current.controlledCopyUrl, current.downloadName)}
          >
            手动下载备用
          </button>

          {copyStatus ? (
            <span
              role="status"
              data-testid="lightbox-copy-status"
              style={{
                padding: "4px 10px",
                borderRadius: 6,
                background: copyStatus.ok ? "#176646" : "#a32636",
                color: "#ffffff",
                fontSize: 12,
              }}
            >
              {copyStatus.text}
            </span>
          ) : null}
        </div>
      ) : null}

      {slides.length > 1 ? (
        <div className={styles.lightboxThumbStrip} onClick={(e) => e.stopPropagation()}>
          {slides.map((slide, idx) => (
            <button
              key={slide.id}
              type="button"
              className={`${styles.lightboxThumb}${idx === safeIndex ? ` ${styles.lightboxThumbActive}` : ""}`}
              onClick={() => {
                setIndex(idx);
                setCopyStatus(null);
              }}
              aria-label={`切换到第 ${idx + 1} 张图片`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={slide.thumbUrl || slide.url} alt="" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
