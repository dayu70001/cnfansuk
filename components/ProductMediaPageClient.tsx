"use client";

import { type TouchEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { getSizeChartGlossary } from "@/lib/sizeChartGlossary";
import type { ProductMediaAsset, ProductMediaRouteType } from "@/lib/types";

const ZOOM_LEVELS = [1, 1.75, 2.5] as const;

type PhotoLightboxState = {
  items: ProductMediaAsset[];
  index: number;
  zoomIndex: number;
};

function formatDuration(sec?: number | null): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "";
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

function teardownVideoElement(vid: HTMLVideoElement | null) {
  if (!vid) return;
  try {
    vid.pause();
    vid.removeAttribute("src");
    vid.load();
  } catch {
    // Ignore media teardown errors.
  }
}

function lockPageBodyScroll(): () => void {
  const scrollX = window.scrollX;
  const scrollY = window.scrollY;
  const prev = {
    overflow: document.body.style.overflow,
    position: document.body.style.position,
    top: document.body.style.top,
    left: document.body.style.left,
    width: document.body.style.width,
  };
  document.body.style.position = "fixed";
  document.body.style.top = `${-scrollY}px`;
  document.body.style.left = `${-scrollX}px`;
  document.body.style.width = "100%";
  document.body.style.overflow = "hidden";

  return () => {
    document.body.style.overflow = prev.overflow;
    document.body.style.position = prev.position;
    document.body.style.top = prev.top;
    document.body.style.left = prev.left;
    document.body.style.width = prev.width;
    const root = document.documentElement;
    const prevBehavior = root.style.scrollBehavior;
    root.style.scrollBehavior = "auto";
    window.scrollTo({ left: scrollX, top: scrollY, behavior: "instant" });
    root.style.scrollBehavior = prevBehavior;
  };
}

function computeMediaDisplayDimensions(
  asset: ProductMediaAsset,
): { width: number; height: number; ratio: number; aspectCss: string; isLandscape: boolean } {
  const rawW = Number(asset.meta?.displayWidth || asset.width || 0);
  const rawH = Number(asset.meta?.displayHeight || asset.height || 0);
  const rot = Math.abs(Number(asset.meta?.rotation || 0)) % 360;
  // Only swap if meta didn't already provide pre-rotated displayWidth/displayHeight
  const needsSwap = !asset.meta?.displayWidth && (rot === 90 || rot === 270);
  const width = rawW > 0 && rawH > 0 ? (needsSwap ? rawH : rawW) : 9;
  const height = rawW > 0 && rawH > 0 ? (needsSwap ? rawW : rawH) : 16;
  const ratio = width / height;
  return {
    width,
    height,
    ratio,
    aspectCss: `${width} / ${height}`,
    isLandscape: width > height,
  };
}

export function ProductMediaPageClient({
  product,
  mediaType,
  title,
  items,
}: {
  product: {
    productCode: string;
    slug: string;
    title: string;
    category: string;
    style: string;
  };
  mediaType: ProductMediaRouteType;
  title: string;
  items: ProductMediaAsset[];
}) {
  const productHref = `/product/${encodeURIComponent(product.slug)}`;
  const images = useMemo(() => items.filter((item) => item.mediaType === "image"), [items]);
  const videos = useMemo(() => items.filter((item) => item.mediaType === "video"), [items]);
  const glossary = useMemo(
    () => (mediaType === "size-chart" ? getSizeChartGlossary(product.category, product.style, images) : null),
    [images, mediaType, product.category, product.style],
  );

  const [photoLightbox, setPhotoLightbox] = useState<PhotoLightboxState | null>(null);
  const [baseFitSize, setBaseFitSize] = useState<{ w: number; h: number } | null>(null);
  const [activeVideoKey, setActiveVideoKey] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const lightboxImgRef = useRef<HTMLImageElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const isLightboxOpen = photoLightbox !== null;
  const zoomScale = photoLightbox ? ZOOM_LEVELS[photoLightbox.zoomIndex] ?? 1 : 1;
  const isZoomed = zoomScale > 1;

  // Stop & release active video immediately on video switch or page unmount
  useEffect(() => {
    const vid = videoRef.current;
    return () => {
      teardownVideoElement(vid);
    };
  }, [activeVideoKey]);

  // Also release active video when navigating away via browser navigation
  useEffect(() => {
    const handlePageHide = () => teardownVideoElement(videoRef.current);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, []);

  // Open/close native <dialog> + lock/restore underlying page scroll & focus (matches main PDP lightbox)
  useEffect(() => {
    if (!isLightboxOpen) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    const unlockScroll = lockPageBodyScroll();
    if (!dialog.open) dialog.showModal();

    return () => {
      if (dialog.open) dialog.close();
      unlockScroll();
      if (returnFocusRef.current?.isConnected) {
        returnFocusRef.current.focus({ preventScroll: true });
      }
    };
  }, [isLightboxOpen]);

  // Reset zoom & stage scroll on orientation change / window resize so portrait <-> landscape always fits cleanly
  useEffect(() => {
    if (!isLightboxOpen) return;
    const onResize = () => {
      setBaseFitSize(null);
      setPhotoLightbox((cur) => (cur && cur.zoomIndex !== 0 ? { ...cur, zoomIndex: 0 } : cur));
      if (stageRef.current) {
        stageRef.current.scrollLeft = 0;
        stageRef.current.scrollTop = 0;
      }
    };
    window.addEventListener("orientationchange", onResize);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("orientationchange", onResize);
      window.removeEventListener("resize", onResize);
    };
  }, [isLightboxOpen]);

  // Center scroll container smoothly when zooming in, reset when returning to 1x
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !isLightboxOpen) return;
    if (zoomScale <= 1) {
      stage.scrollLeft = 0;
      stage.scrollTop = 0;
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      stage.scrollLeft = Math.max(0, (stage.scrollWidth - stage.clientWidth) / 2);
      stage.scrollTop = Math.max(0, (stage.scrollHeight - stage.clientHeight) / 2);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isLightboxOpen, zoomScale, photoLightbox?.index]);

  // Keyboard navigation: Left/Right arrows, +/-/0 zoom, Escape
  useEffect(() => {
    if (!isLightboxOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setPhotoLightbox((cur) =>
          cur && cur.items.length > 1
            ? { ...cur, index: (cur.index - 1 + cur.items.length) % cur.items.length, zoomIndex: 0 }
            : cur,
        );
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setPhotoLightbox((cur) =>
          cur && cur.items.length > 1
            ? { ...cur, index: (cur.index + 1) % cur.items.length, zoomIndex: 0 }
            : cur,
        );
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        setPhotoLightbox((cur) =>
          cur ? { ...cur, zoomIndex: Math.min(ZOOM_LEVELS.length - 1, cur.zoomIndex + 1) } : null,
        );
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        setPhotoLightbox((cur) =>
          cur ? { ...cur, zoomIndex: Math.max(0, cur.zoomIndex - 1) } : null,
        );
      } else if (event.key === "0") {
        event.preventDefault();
        setPhotoLightbox((cur) => (cur ? { ...cur, zoomIndex: 0 } : null));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLightboxOpen]);

  function captureFitSizeIfAtBase() {
    const img = lightboxImgRef.current;
    const stage = stageRef.current;
    if (zoomScale === 1 && img && stage) {
      const imgRect = img.getBoundingClientRect();
      if (imgRect.width > 10 && imgRect.height > 10) {
        setBaseFitSize({ w: imgRect.width, h: imgRect.height });
        return;
      }
      const stageRect = stage.getBoundingClientRect();
      const natW = img.naturalWidth || stageRect.width;
      const natH = img.naturalHeight || stageRect.height;
      if (stageRect.width > 10 && stageRect.height > 10 && natW > 0 && natH > 0) {
        const fitScale = Math.min(stageRect.width / natW, stageRect.height / natH);
        setBaseFitSize({ w: natW * fitScale, h: natH * fitScale });
      }
    }
  }

  function openPhotoLightbox(list: ProductMediaAsset[], index: number, triggerEl?: HTMLElement | null) {
    returnFocusRef.current = triggerEl || null;
    setBaseFitSize(null);
    setPhotoLightbox({
      items: list,
      index: Math.max(0, Math.min(index, list.length - 1)),
      zoomIndex: 0,
    });
  }

  function closePhotoLightbox() {
    setBaseFitSize(null);
    setPhotoLightbox(null);
  }

  function stepPhotoLightbox(delta: number) {
    setBaseFitSize(null);
    setPhotoLightbox((cur) => {
      if (!cur || cur.items.length <= 1) return cur;
      return {
        ...cur,
        index: (cur.index + delta + cur.items.length) % cur.items.length,
        zoomIndex: 0,
      };
    });
  }

  function zoomIn() {
    captureFitSizeIfAtBase();
    setPhotoLightbox((cur) =>
      cur ? { ...cur, zoomIndex: Math.min(ZOOM_LEVELS.length - 1, cur.zoomIndex + 1) } : null,
    );
  }

  function zoomOut() {
    setPhotoLightbox((cur) =>
      cur ? { ...cur, zoomIndex: Math.max(0, cur.zoomIndex - 1) } : null,
    );
  }

  function resetZoom() {
    setPhotoLightbox((cur) => (cur ? { ...cur, zoomIndex: 0 } : null));
  }

  function toggleZoom() {
    captureFitSizeIfAtBase();
    setPhotoLightbox((cur) =>
      cur ? { ...cur, zoomIndex: cur.zoomIndex === 0 ? 1 : 0 } : null,
    );
  }

  function handleLightboxTouchStart(event: TouchEvent<HTMLDivElement>) {
    if (isZoomed) return;
    const t = event.touches[0];
    if (t) touchStartRef.current = { x: t.clientX, y: t.clientY };
  }

  function handleLightboxTouchEnd(event: TouchEvent<HTMLDivElement>) {
    const start = touchStartRef.current;
    const t = event.changedTouches[0];
    touchStartRef.current = null;
    if (!start || !t || isZoomed || !photoLightbox || photoLightbox.items.length <= 1) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) {
      stepPhotoLightbox(dx < 0 ? 1 : -1);
    }
  }

  const activePhoto = photoLightbox ? photoLightbox.items[photoLightbox.index] : null;
  const zoomPercent = Math.round(zoomScale * 100);

  return (
    <div className="pdp-media-page" data-media-type={mediaType}>
      <header className="pdp-media-page-header">
        <div className="pdp-media-page-header-inner">
          <Link
            href={productHref}
            prefetch={false}
            className="pdp-v15-back-btn"
            onClick={() => teardownVideoElement(videoRef.current)}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M19 12H5" />
              <path d="m12 19-7-7 7-7" />
            </svg>
            <span>Back to Product</span>
          </Link>
        </div>
      </header>

      <div className="pdp-media-page-body">
        <h1 className="pdp-media-page-title">{title}</h1>

        {mediaType === "size-chart" && glossary ? (
          <div className="pdp-v15-size-chart">
            <div className="pdp-v15-glossary-list">
              {glossary.sections.map((sec, idx) => (
                <div className="pdp-v15-glossary-group" key={sec.heading || `g-${idx}`}>
                  {sec.heading ? <h2>{sec.heading}</h2> : null}
                  <ul>
                    {sec.rows.map((row) => (
                      <li key={`${row.zh}-${row.en}`}>
                        <span lang="zh-Hans">{row.zh}</span>
                        <span aria-hidden="true"> — </span>
                        <span>{row.en}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>

            {glossary.toleranceNote ? (
              <p className="pdp-v15-size-note">{glossary.toleranceNote}</p>
            ) : null}

            <div className="pdp-v15-size-images">
              {images.map((chart, index) => (
                <button
                  key={chart.id || `chart-${index}`}
                  type="button"
                  className="pdp-v15-size-image-btn"
                  aria-label={`Enlarge size chart ${index + 1}`}
                  onClick={(event) => openPhotoLightbox(images, index, event.currentTarget)}
                >
                  <img
                    src={chart.url}
                    alt={`${product.title} size chart ${index + 1}`}
                    loading={index === 0 ? "eager" : "lazy"}
                    decoding="async"
                  />
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {(mediaType === "details" || mediaType === "on-model") ? (
          <PhotoGrid
            items={images}
            productTitle={product.title}
            sectionTitle={title}
            onSelect={(index, el) => openPhotoLightbox(images, index, el)}
          />
        ) : null}

        {mediaType === "videos" ? (
          <VideoGrid
            videos={videos}
            productTitle={product.title}
            sectionKey="videos"
            activeVideoKey={activeVideoKey}
            videoRef={videoRef}
            onPlay={(key) => setActiveVideoKey(key)}
          />
        ) : null}

        {mediaType === "construction" ? (
          <div className="pdp-v15-construction">
            {images.length > 0 ? (
              <PhotoGrid
                items={images}
                columns={2}
                productTitle={product.title}
                sectionTitle={title}
                onSelect={(index, el) => openPhotoLightbox(images, index, el)}
              />
            ) : null}
            {videos.length > 0 ? (
              <VideoGrid
                videos={videos}
                productTitle={product.title}
                sectionKey="construction"
                activeVideoKey={activeVideoKey}
                videoRef={videoRef}
                onPlay={(key) => setActiveVideoKey(key)}
              />
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Standalone media lightbox with semi-transparent overlay (main PDP lightbox untouched) */}
      <dialog
        ref={dialogRef}
        className="pdp-lightbox pdp-media-lightbox"
        aria-label={`${title} full-size image`}
        onCancel={(event) => {
          event.preventDefault();
          closePhotoLightbox();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) closePhotoLightbox();
        }}
      >
        {photoLightbox && activePhoto ? (
          <div className="pdp-lightbox-shell">
            <div className="pdp-lightbox-topbar">
              <div className="pdp-lightbox-zoom-controls" role="group" aria-label="Zoom controls">
                <button
                  type="button"
                  className="pdp-lightbox-zoom-btn"
                  aria-label="Zoom out"
                  disabled={photoLightbox.zoomIndex <= 0}
                  onClick={zoomOut}
                >
                  −
                </button>
                <button
                  type="button"
                  className="pdp-lightbox-zoom-reset"
                  aria-label="Reset zoom to 100%"
                  onClick={resetZoom}
                >
                  {zoomPercent}%
                </button>
                <button
                  type="button"
                  className="pdp-lightbox-zoom-btn"
                  aria-label="Zoom in"
                  disabled={photoLightbox.zoomIndex >= ZOOM_LEVELS.length - 1}
                  onClick={zoomIn}
                >
                  +
                </button>
              </div>
              <button
                type="button"
                className="pdp-lightbox-close"
                autoFocus
                aria-label="Close image preview"
                onClick={closePhotoLightbox}
              >
                ×
              </button>
            </div>

            <div className="pdp-lightbox-content">
              {photoLightbox.items.length > 1 ? (
                <button
                  type="button"
                  className="pdp-lightbox-arrow previous"
                  aria-label="Previous image"
                  onClick={() => stepPhotoLightbox(-1)}
                >
                  ‹
                </button>
              ) : null}

              <div
                ref={stageRef}
                className={isZoomed ? "pdp-lightbox-stage is-zoomed" : "pdp-lightbox-stage"}
                onClick={(event) => {
                  if (!isZoomed && event.target === event.currentTarget) {
                    closePhotoLightbox();
                  }
                }}
                onTouchStart={handleLightboxTouchStart}
                onTouchEnd={handleLightboxTouchEnd}
              >
                <img
                  ref={lightboxImgRef}
                  src={activePhoto.url}
                  alt={`${product.title} — ${title} ${photoLightbox.index + 1}`}
                  draggable={false}
                  style={
                    isZoomed
                      ? baseFitSize
                        ? {
                            width: `${Math.round(baseFitSize.w * zoomScale)}px`,
                            height: `${Math.round(baseFitSize.h * zoomScale)}px`,
                            maxWidth: "none",
                            maxHeight: "none",
                          }
                        : {
                            height: `${Math.round(zoomScale * 100)}%`,
                            width: "auto",
                            maxWidth: "none",
                            maxHeight: "none",
                          }
                      : undefined
                  }
                  onClick={toggleZoom}
                />
              </div>

              {photoLightbox.items.length > 1 ? (
                <button
                  type="button"
                  className="pdp-lightbox-arrow next"
                  aria-label="Next image"
                  onClick={() => stepPhotoLightbox(1)}
                >
                  ›
                </button>
              ) : null}
            </div>

            <div className="pdp-lightbox-footer">
              {photoLightbox.items.length > 1 ? (
                <span className="pdp-lightbox-count" aria-live="polite">
                  {photoLightbox.index + 1} / {photoLightbox.items.length}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </dialog>
    </div>
  );
}

function PhotoGrid({
  items,
  columns = 3,
  productTitle,
  sectionTitle,
  onSelect,
}: {
  items: ProductMediaAsset[];
  columns?: 2 | 3;
  productTitle: string;
  sectionTitle: string;
  onSelect: (index: number, triggerEl: HTMLElement) => void;
}) {
  if (!items.length) return null;
  const gridClass = columns === 2 ? "pdp-v15-photo-grid is-two-col" : "pdp-v15-photo-grid";
  return (
    <div className={gridClass} data-count={items.length} data-columns={columns}>
      {items.map((photo, index) => (
        <button
          key={photo.id || `${sectionTitle}-${index}`}
          type="button"
          className="pdp-v15-photo-tile"
          aria-label={`View ${sectionTitle} ${index + 1} of ${items.length}`}
          onClick={(event) => onSelect(index, event.currentTarget)}
        >
          <img
            src={photo.thumbUrl || photo.url}
            alt={`${productTitle} — ${sectionTitle} ${index + 1}`}
            loading="lazy"
            decoding="async"
          />
        </button>
      ))}
    </div>
  );
}

function VideoGrid({
  videos,
  productTitle,
  sectionKey,
  activeVideoKey,
  videoRef,
  onPlay,
}: {
  videos: ProductMediaAsset[];
  productTitle: string;
  sectionKey: string;
  activeVideoKey: string | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  onPlay: (vKey: string) => void;
}) {
  if (!videos.length) return null;
  const layoutClass = videos.length === 1
    ? "pdp-v15-video-grid is-single"
    : "pdp-v15-video-grid is-multi";

  return (
    <div className={layoutClass} data-video-count={videos.length}>
      {videos.map((vid, index) => {
        const vKey = `${sectionKey}:${vid.id || index}`;
        const isPlaying = activeVideoKey === vKey;
        const duration = formatDuration(vid.durationSec);
        const dims = computeMediaDisplayDimensions(vid);
        const cardStyle = {
          "--video-ratio": String(dims.ratio),
          aspectRatio: dims.aspectCss,
        } as React.CSSProperties;

        return (
          <div
            className={dims.isLandscape ? "pdp-v15-video-card is-landscape" : "pdp-v15-video-card is-portrait"}
            style={cardStyle}
            key={vKey}
          >
            {isPlaying ? (
              <div className="pdp-v15-video-player-wrap">
                <video
                  key={vid.url}
                  ref={videoRef}
                  className="pdp-v15-video-el"
                  src={vid.url}
                  poster={vid.posterUrl}
                  controls
                  playsInline
                  autoPlay
                  preload="metadata"
                />
              </div>
            ) : (
              <button
                type="button"
                className="pdp-v15-video-poster"
                aria-label={`Play video ${index + 1} of ${videos.length}`}
                onClick={() => onPlay(vKey)}
              >
                {vid.posterUrl ? (
                  <img
                    src={vid.posterUrl}
                    alt={`${productTitle} video ${index + 1}`}
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <span className="pdp-v15-video-fallback">Play Video</span>
                )}
                <span className="pdp-v15-play-btn" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </span>
                {duration ? <span className="pdp-v15-duration">{duration}</span> : null}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
