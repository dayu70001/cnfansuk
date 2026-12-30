import fs from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { getAdminSessionStatus, getAdminWorkerToken } from "@/lib/adminAuth";
import { getCatalogApiBase } from "@/lib/catalogApiBase";
import {
  ALLOWED_SHARP_FORMATS,
  fetchValidatedImageBytes,
  MAX_PRODUCT_IMAGE_PIXELS,
  PER_IMAGE_FETCH_TIMEOUT_MS,
  TOTAL_IMAGE_FETCH_BUDGET_MS,
} from "@/lib/confirmationImageSecurity";
import {
  buildOrderConfirmationModel,
  CONFIRMATION_A3_GRID,
  CONFIRMATION_CONTENT_WIDTH,
  CONFIRMATION_INTERNAL_CHUNK_SIZE,
  CONFIRMATION_MARGIN_X,
  CONFIRMATION_MAX_ITEMS_SUPPORTED,
  CONFIRMATION_MAX_STITCHED_HEIGHT,
  CONFIRMATION_PNG_WIDTH,
  CONFIRMATION_TABLE_COLS,
  CONFIRMATION_TARGET_BOTTOM_MARGIN,
  type ConfirmationItemDisplay,
  type ConfirmationOrderInput,
  type ConfirmationViewModel,
} from "@/lib/orderConfirmationModel";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Note (L2): Vercel Pro with Fluid Compute (verified active on cnfansuk) defaults to 300s maxDuration.
// Do NOT set `maxDuration = 60`, which would shorten the effective platform timeout from 300s to 60s.

// Bound libvips native cache so repeated long PNG renders maintain stable server RSS.
sharp.cache({ memory: 32, files: 0, items: 32 });

type RouteContext = { params: Promise<{ orderNumber: string }> };

// Top inset for stitched chunk/summary strips so Satori never clips a 1px borderTop at y=0 (L1).
const STRIP_TOP_SAFE_INSET = 4;
const ITEM_ROW_PAD_Y = 18;
const IMAGE_FETCH_CONCURRENCY = 6;
const PRIVATE_NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  Vary: "Cookie, Authorization",
};
const FONT_FAMILY = '"Inter", "InterExt", sans-serif';

// A3 Color Tokens (pure white canvas, restrained charcoal & neutral gray palette)
const COLOR_BG = "#FFFFFF";
const COLOR_INK = "#111111";
const COLOR_MUTED = "#555555";
const COLOR_RULE_LIGHT = "#DDDDDD";
const COLOR_RULE_STRONG = "#222222";

type LoadedFont = {
  name: string;
  data: ArrayBuffer;
  weight: 400 | 500 | 600 | 700;
  style: "normal";
};

let cachedFonts: LoadedFont[] | null = null;

function readFontBuffer(filename: string): ArrayBuffer {
  const fullPath = path.join(process.cwd(), "assets", "fonts", filename);
  const buf = fs.readFileSync(fullPath);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

/**
 * Load bundled local SIL-OFL Inter static fonts (400 / 500 / 600 / 700 + Latin-Ext)
 * so Satori renders true typographic weight contrast without any runtime network fetch.
 */
function loadBundledConfirmationFonts(): LoadedFont[] {
  if (cachedFonts) return cachedFonts;
  cachedFonts = [
    { name: "Inter", data: readFontBuffer("inter-latin-400-normal.woff"), weight: 400, style: "normal" },
    { name: "Inter", data: readFontBuffer("inter-latin-500-normal.woff"), weight: 500, style: "normal" },
    { name: "Inter", data: readFontBuffer("inter-latin-600-normal.woff"), weight: 600, style: "normal" },
    { name: "Inter", data: readFontBuffer("inter-latin-700-normal.woff"), weight: 700, style: "normal" },
    { name: "InterExt", data: readFontBuffer("inter-latin-ext-400-normal.woff"), weight: 400, style: "normal" },
    { name: "InterExt", data: readFontBuffer("inter-latin-ext-600-normal.woff"), weight: 600, style: "normal" },
    { name: "InterExt", data: readFontBuffer("inter-latin-ext-700-normal.woff"), weight: 700, style: "normal" },
  ];
  return cachedFonts;
}

function workerBaseUrl() {
  return getCatalogApiBase();
}

async function imageSnapshot(url: string | null, timeoutMs: number) {
  if (!url) return null;
  try {
    const sourceBytes = await fetchValidatedImageBytes(url, { timeoutMs });
    if (!sourceBytes?.byteLength) return null;

    const image = sharp(sourceBytes, { failOn: "error", limitInputPixels: MAX_PRODUCT_IMAGE_PIXELS });
    const meta = await image.metadata();
    if (
      !meta.format
      || !ALLOWED_SHARP_FORMATS.has(meta.format)
      || !meta.width
      || !meta.height
      || meta.width * meta.height > MAX_PRODUCT_IMAGE_PIXELS
    ) {
      return null;
    }

    const pngBytes = await sharp(sourceBytes, { failOn: "error", limitInputPixels: MAX_PRODUCT_IMAGE_PIXELS })
      .rotate()
      .resize({ width: 240, height: 300, fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 6 })
      .toBuffer();
    return `data:image/png;base64,${pngBytes.toString("base64")}`;
  } catch {
    return null;
  }
}

async function fetchUniqueItemImages(items: ConfirmationItemDisplay[]): Promise<Array<string | null>> {
  const uniqueUrls = Array.from(new Set(items.map((item) => item.imageUrl).filter((u): u is string => Boolean(u))));
  const resolved = new Map<string, string | null>();
  if (uniqueUrls.length === 0) {
    return items.map(() => null);
  }

  const deadlineAt = Date.now() + TOTAL_IMAGE_FETCH_BUDGET_MS;
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= uniqueUrls.length) return;

      const url = uniqueUrls[idx];
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs < 500) {
        resolved.set(url, null);
        continue;
      }

      const timeoutMs = Math.min(PER_IMAGE_FETCH_TIMEOUT_MS, remainingMs);
      const dataUrl = await imageSnapshot(url, timeoutMs);
      resolved.set(url, dataUrl);
    }
  }

  const workerCount = Math.min(IMAGE_FETCH_CONCURRENCY, uniqueUrls.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  return items.map((item) => (item.imageUrl ? (resolved.get(item.imageUrl) ?? null) : null));
}

async function loadOrder(orderNumber: string): Promise<ConfirmationOrderInput | null> {
  const baseUrl = workerBaseUrl();
  const secret = getAdminWorkerToken();
  if (!baseUrl || !secret) return null;
  const response = await fetch(`${baseUrl}/admin/orders/${encodeURIComponent(orderNumber)}`, {
    headers: { Accept: "application/json", Authorization: `Bearer ${secret}` },
    cache: "no-store",
  });
  if (!response.ok) return null;
  const payload = await response.json().catch(() => null) as { order?: ConfirmationOrderInput } | null;
  return payload?.order || null;
}

/**
 * Scan the rendered white-background PNG upward from the bottom edge to locate the exact
 * lowest non-white pixel row, then crop cleanly to leave exact `targetBottomMargin` px.
 */
async function trimBottomMarginExactly(
  pngBuffer: Buffer,
  targetBottomMargin: number,
  minHeight = 40,
): Promise<{ buffer: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(pngBuffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height, channels } = info;
  let lastContentRow = -1;
  const stride = width * channels;

  for (let y = height - 1; y >= 0; y -= 1) {
    const rowStart = y * stride;
    let foundInk = false;
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + x * channels;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      if (a > 8 && (r < 252 || g < 252 || b < 252)) {
        foundInk = true;
        break;
      }
    }
    if (foundInk) {
      lastContentRow = y;
      break;
    }
  }

  if (lastContentRow < 0) {
    return { buffer: pngBuffer, width, height };
  }

  const desiredHeight = Math.min(height, Math.max(minHeight, lastContentRow + 1 + targetBottomMargin));
  if (desiredHeight >= height) {
    return { buffer: pngBuffer, width, height };
  }

  const cropped = await sharp(pngBuffer)
    .extract({ left: 0, top: 0, width, height: desiredHeight })
    .png({ compressionLevel: 6 })
    .toBuffer();

  return { buffer: cropped, width, height: desiredHeight };
}

/**
 * Use break-all only when a line contains a long uninterrupted token (e.g., long email without spaces)
 * so normal words wrap at word boundaries while spaceless emails never overflow into the next column.
 */
function safeLineWordBreak(text: string): "break-all" | "break-word" {
  return /\S{22,}/.test(text) ? "break-all" : "break-word";
}

function renderA3HeaderAndTableHead(model: ConfirmationViewModel) {
  const { col1Width, col2Width, col3Width, gap } = CONFIRMATION_A3_GRID;
  const { productWidth, sizeWidth, qtyWidth, unitPriceWidth, amountWidth } = CONFIRMATION_TABLE_COLS;

  const colLabelStyle = {
    fontSize: 16,
    fontWeight: 600 as const,
    letterSpacing: 1.2,
    color: COLOR_MUTED,
    lineHeight: 1.2,
    marginBottom: 12,
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", width: CONFIRMATION_CONTENT_WIDTH }}>
      {/* Part 1: Brand Header (A2 restrained proportion + 2px #222222 divider) */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          width: CONFIRMATION_CONTENT_WIDTH,
          borderBottom: `2px solid ${COLOR_RULE_STRONG}`,
          paddingBottom: 24,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 32, fontWeight: 700, letterSpacing: 0.6, color: COLOR_INK, lineHeight: 1.1 }}>
            CNFANS UK
          </div>
          <div style={{ fontSize: 17, fontWeight: 400, color: COLOR_MUTED, marginTop: 5, lineHeight: 1.2 }}>
            cnfans.co.uk
          </div>
        </div>
        <div
          style={{
            fontSize: 23,
            fontWeight: 500,
            letterSpacing: 2.2,
            color: COLOR_INK,
            lineHeight: 1.2,
          }}
        >
          ORDER CONFIRMATION
        </div>
      </div>

      {/* Part 2 — Row 1: Order Meta (Fixed 3-column grid: 350 + 34 + 320 + 34 + 230 = 968px) */}
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          alignItems: "flex-start",
          width: CONFIRMATION_CONTENT_WIDTH,
          paddingTop: 24,
          paddingBottom: 24,
          borderBottom: `1px solid ${COLOR_RULE_LIGHT}`,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", width: col1Width, flexShrink: 0, marginRight: gap }}>
          <div style={colLabelStyle}>ORDER NUMBER</div>
          <div style={{ fontSize: 22, fontWeight: 600, color: COLOR_INK, lineHeight: 1.25 }}>
            {model.orderNumber}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", width: col2Width, flexShrink: 0, marginRight: gap }}>
          <div style={colLabelStyle}>ORDER DATE</div>
          <div style={{ fontSize: 21, fontWeight: 400, color: COLOR_INK, lineHeight: 1.25 }}>
            {model.dateFormatted || "—"}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", width: col3Width, flexShrink: 0 }}>
          <div style={colLabelStyle}>PAYMENT STATUS</div>
          <div style={{ fontSize: 21, fontWeight: 400, color: COLOR_INK, lineHeight: 1.25 }}>
            {model.statusLabel}
          </div>
        </div>
      </div>

      {/* Part 2 — Row 2: Customer Details / Delivery Address / Shipping Method (Identical 3-col X coordinates!) */}
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          alignItems: "flex-start",
          width: CONFIRMATION_CONTENT_WIDTH,
          paddingTop: 24,
          paddingBottom: 24,
          borderBottom: `2px solid ${COLOR_RULE_STRONG}`,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", width: col1Width, flexShrink: 0, marginRight: gap }}>
          <div style={colLabelStyle}>CUSTOMER DETAILS</div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            {model.customerLines.map((line, idx) => (
              <div
                key={`cust-${idx}`}
                style={{
                  fontSize: 20,
                  fontWeight: 400,
                  color: COLOR_INK,
                  lineHeight: "30px",
                  wordBreak: safeLineWordBreak(line),
                  maxWidth: col1Width,
                }}
              >
                {line}
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", width: col2Width, flexShrink: 0, marginRight: gap }}>
          <div style={colLabelStyle}>DELIVERY ADDRESS</div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            {model.addressLines.map((line, idx) => (
              <div
                key={`addr-${idx}`}
                style={{
                  fontSize: 20,
                  fontWeight: 400,
                  color: COLOR_INK,
                  lineHeight: "30px",
                  wordBreak: safeLineWordBreak(line),
                  maxWidth: col2Width,
                }}
              >
                {line}
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", width: col3Width, flexShrink: 0 }}>
          <div style={colLabelStyle}>SHIPPING METHOD</div>
          {model.shippingMethodLine ? (
            <div
              style={{
                fontSize: 20,
                fontWeight: 400,
                color: COLOR_INK,
                lineHeight: "30px",
                wordBreak: safeLineWordBreak(model.shippingMethodLine),
                maxWidth: col3Width,
              }}
            >
              {model.shippingMethodLine}
            </div>
          ) : null}
        </div>
      </div>

      {/* Part 3 Header: A2 Product Table Header (PRODUCT | SIZE | QTY | UNIT PRICE | AMOUNT) */}
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          width: CONFIRMATION_CONTENT_WIDTH,
          paddingTop: 18,
          paddingBottom: 16,
        }}
      >
        <div style={{ width: productWidth, flexShrink: 0, fontSize: 15, fontWeight: 600, letterSpacing: 1.0, color: COLOR_MUTED }}>
          PRODUCT
        </div>
        <div style={{ width: sizeWidth, flexShrink: 0, display: "flex", justifyContent: "center", fontSize: 15, fontWeight: 600, letterSpacing: 1.0, color: COLOR_MUTED }}>
          SIZE
        </div>
        <div style={{ width: qtyWidth, flexShrink: 0, display: "flex", justifyContent: "center", fontSize: 15, fontWeight: 600, letterSpacing: 1.0, color: COLOR_MUTED }}>
          QTY
        </div>
        <div style={{ width: unitPriceWidth, flexShrink: 0, display: "flex", justifyContent: "flex-end", fontSize: 15, fontWeight: 600, letterSpacing: 1.0, color: COLOR_MUTED }}>
          UNIT PRICE
        </div>
        <div style={{ width: amountWidth, flexShrink: 0, display: "flex", justifyContent: "flex-end", fontSize: 15, fontWeight: 600, letterSpacing: 1.0, color: COLOR_MUTED }}>
          AMOUNT
        </div>
      </div>
    </div>
  );
}

function renderA3ProductRow(item: ConfirmationItemDisplay, imageDataUrl: string | null, key: string) {
  const { productWidth, sizeWidth, qtyWidth, unitPriceWidth, amountWidth } = CONFIRMATION_TABLE_COLS;

  return (
    <div
      key={key}
      style={{
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        width: CONFIRMATION_CONTENT_WIDTH,
        borderTop: `1px solid ${COLOR_RULE_LIGHT}`,
        paddingTop: ITEM_ROW_PAD_Y,
        paddingBottom: ITEM_ROW_PAD_Y,
      }}
    >
      {/* PRODUCT column (50% = 484px): original thumbnail + title + Color / ProductCode */}
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          width: productWidth,
          flexShrink: 0,
          paddingRight: 18,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 76,
            height: 96,
            background: COLOR_BG,
            border: "1px solid #EAEAEA",
            flexShrink: 0,
            marginRight: 18,
            overflow: "hidden",
          }}
        >
          {imageDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt=""
              src={imageDataUrl}
              style={{ width: "100%", height: "100%", objectFit: "contain" }}
            />
          ) : (
            <span style={{ color: COLOR_MUTED, fontSize: 12, fontWeight: 400, textAlign: "center", padding: 4 }}>
              No image
            </span>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: 20,
              fontWeight: 600,
              color: COLOR_INK,
              lineHeight: 1.32,
              wordBreak: "break-word",
            }}
          >
            {item.title}
          </div>
          {item.subInfoLine ? (
            <div
              style={{
                fontSize: 17,
                fontWeight: 400,
                color: COLOR_MUTED,
                marginTop: 6,
                lineHeight: 1.25,
                wordBreak: "break-word",
              }}
            >
              {item.subInfoLine}
            </div>
          ) : null}
        </div>
      </div>

      {/* SIZE column (10% = 97px, centered) */}
      <div
        style={{
          width: sizeWidth,
          flexShrink: 0,
          display: "flex",
          justifyContent: "center",
          textAlign: "center",
          fontSize: 20,
          fontWeight: 400,
          color: COLOR_INK,
          lineHeight: 1.25,
          paddingLeft: 4,
          paddingRight: 4,
          wordBreak: "break-word",
        }}
      >
        {item.size}
      </div>

      {/* QTY column (10% = 97px, centered) */}
      <div
        style={{
          width: qtyWidth,
          flexShrink: 0,
          display: "flex",
          justifyContent: "center",
          fontSize: 20,
          fontWeight: 400,
          color: COLOR_INK,
          lineHeight: 1.25,
        }}
      >
        {String(item.quantity)}
      </div>

      {/* UNIT PRICE column (15% = 145px, right-aligned) */}
      <div
        style={{
          width: unitPriceWidth,
          flexShrink: 0,
          display: "flex",
          justifyContent: "flex-end",
          fontSize: 20,
          fontWeight: 400,
          color: COLOR_INK,
          lineHeight: 1.25,
        }}
      >
        {item.unitPriceFormatted}
      </div>

      {/* AMOUNT column (15% = 145px, right-aligned) */}
      <div
        style={{
          width: amountWidth,
          flexShrink: 0,
          display: "flex",
          justifyContent: "flex-end",
          fontSize: 20,
          fontWeight: 400,
          color: COLOR_INK,
          lineHeight: 1.25,
        }}
      >
        {item.lineTotalFormatted}
      </div>
    </div>
  );
}

function renderA3SummaryAndFooter(model: ConfirmationViewModel) {
  const summaryWidth = 464; // 48% of 968px content width (matches A2 summary proportion)

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: CONFIRMATION_CONTENT_WIDTH,
        borderTop: `1px solid ${COLOR_RULE_LIGHT}`,
      }}
    >
      {/* Part 4: Right-Aligned A2 Summary Amounts */}
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          justifyContent: "flex-end",
          width: CONFIRMATION_CONTENT_WIDTH,
          paddingTop: 28,
          paddingBottom: 28,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", width: summaryWidth }}>
          {model.summaryRows.map((row) => {
            const isHero = row.emphasis === "hero";
            const isSecondary = row.emphasis === "secondary";
            return (
              <div
                key={row.key}
                style={{
                  display: "flex",
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "baseline",
                  width: summaryWidth,
                  borderTop: row.thickDividerBefore ? `2px solid ${COLOR_RULE_STRONG}` : "none",
                  marginTop: row.thickDividerBefore ? 12 : 4,
                  paddingTop: row.thickDividerBefore ? 16 : 6,
                  paddingBottom: 6,
                }}
              >
                <span
                  style={{
                    fontSize: isHero ? 25 : 20,
                    fontWeight: isHero ? 600 : 400,
                    color: isSecondary ? COLOR_MUTED : COLOR_INK,
                    lineHeight: 1.25,
                  }}
                >
                  {row.label}
                </span>
                <span
                  style={{
                    fontSize: isHero ? 25 : 20,
                    fontWeight: isHero ? 600 : 400,
                    color: isSecondary ? COLOR_MUTED : COLOR_INK,
                    lineHeight: 1.25,
                  }}
                >
                  {row.value}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Part 5: Restrained A2 Footer */}
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          width: CONFIRMATION_CONTENT_WIDTH,
          borderTop: `1px solid ${COLOR_RULE_LIGHT}`,
          paddingTop: 22,
        }}
      >
        <div style={{ fontSize: 16, fontWeight: 400, color: COLOR_MUTED, lineHeight: 1.3 }}>
          Thank you for your order.
        </div>
        <div style={{ fontSize: 16, fontWeight: 400, color: COLOR_MUTED, lineHeight: 1.3 }}>
          {model.footerSummaryLabel}
        </div>
      </div>
    </div>
  );
}

function renderFullSinglePassElement(model: ConfirmationViewModel, itemImages: Array<string | null>) {
  return (
    <div
      style={{
        background: COLOR_BG,
        color: COLOR_INK,
        display: "flex",
        flexDirection: "column",
        fontFamily: FONT_FAMILY,
        width: CONFIRMATION_PNG_WIDTH,
        padding: `48px ${CONFIRMATION_MARGIN_X}px ${CONFIRMATION_TARGET_BOTTOM_MARGIN}px ${CONFIRMATION_MARGIN_X}px`,
      }}
    >
      {renderA3HeaderAndTableHead(model)}
      <div style={{ display: "flex", flexDirection: "column", width: CONFIRMATION_CONTENT_WIDTH }}>
        {model.items.length > 0 ? (
          model.items.map((item, idx) =>
            renderA3ProductRow(item, itemImages[idx] ?? null, `${item.productCode || item.title}-${idx}`),
          )
        ) : (
          <div style={{ borderTop: `1px solid ${COLOR_RULE_LIGHT}`, padding: "18px 0", fontSize: 18, color: COLOR_MUTED }}>
            No items recorded.
          </div>
        )}
      </div>
      {renderA3SummaryAndFooter(model)}
    </div>
  );
}

async function renderStripToBuffer(
  element: React.ReactElement,
  estimatedHeight: number,
  targetBottomMargin: number,
  fonts: LoadedFont[],
): Promise<{ buffer: Buffer; width: number; height: number }> {
  const res = new ImageResponse(element, {
    width: CONFIRMATION_PNG_WIDTH,
    height: estimatedHeight,
    fonts,
  });
  const raw = Buffer.from(await res.arrayBuffer());
  return trimBottomMarginExactly(raw, targetBottomMargin, 24);
}

/**
 * Render arbitrarily long multi-item orders into ONE SINGLE seamless 1080px PNG
 * by rendering bounded Satori strips internally and stitching them vertically via sharp.
 * Guarantees crisp typography, exact A3 3-column alignment, zero pagination,
 * zero seam artifacts (L1), bounded peak memory (L2), and exact 44px bottom margin.
 */
async function renderSingleCompleteLongPng(
  model: ConfirmationViewModel,
  itemImages: Array<string | null>,
  fonts: LoadedFont[],
): Promise<{ buffer: Buffer; width: number; height: number }> {
  // Fast single-pass path for normal orders (<= 6 lines)
  if (model.items.length <= CONFIRMATION_INTERNAL_CHUNK_SIZE) {
    return renderStripToBuffer(
      renderFullSinglePassElement(model, itemImages),
      model.estimatedCanvasHeight,
      CONFIRMATION_TARGET_BOTTOM_MARGIN,
      fonts,
    );
  }

  // Bounded internal chunking + sharp vertical stitching for large multi-item orders (7..80 lines)
  const strips: Array<{ buffer: Buffer; height: number }> = [];

  // Strip 1: Brand Header + 3-Col Meta + 3-Col Customer/Address/Shipping + Product Table Header
  const headerStrip = await renderStripToBuffer(
    <div
      style={{
        background: COLOR_BG,
        color: COLOR_INK,
        display: "flex",
        flexDirection: "column",
        fontFamily: FONT_FAMILY,
        width: CONFIRMATION_PNG_WIDTH,
        padding: `48px ${CONFIRMATION_MARGIN_X}px 0 ${CONFIRMATION_MARGIN_X}px`,
      }}
    >
      {renderA3HeaderAndTableHead(model)}
    </div>,
    model.estimatedHeaderHeight,
    16 - STRIP_TOP_SAFE_INSET,
    fonts,
  );
  strips.push({ buffer: headerStrip.buffer, height: headerStrip.height });

  // Strip 2..N: Item chunks (6 items per bounded Satori render, NO repeated table header!)
  for (let start = 0; start < model.items.length; start += CONFIRMATION_INTERNAL_CHUNK_SIZE) {
    const chunkItems = model.items.slice(start, start + CONFIRMATION_INTERNAL_CHUNK_SIZE);
    const chunkImages = itemImages.slice(start, start + CONFIRMATION_INTERNAL_CHUNK_SIZE);
    const chunkEstHeight = chunkItems.reduce((sum, item) => {
      const titleLines = Math.max(1, Math.ceil(item.title.length / 26));
      return sum + Math.max(104, titleLines * 28 + 44) + ITEM_ROW_PAD_Y * 2 + 12;
    }, 220);

    const chunkStrip = await renderStripToBuffer(
      <div
        style={{
          background: COLOR_BG,
          color: COLOR_INK,
          display: "flex",
          flexDirection: "column",
          fontFamily: FONT_FAMILY,
          width: CONFIRMATION_PNG_WIDTH,
          padding: `${STRIP_TOP_SAFE_INSET}px ${CONFIRMATION_MARGIN_X}px 0 ${CONFIRMATION_MARGIN_X}px`,
        }}
      >
        {chunkItems.map((item, idx) =>
          renderA3ProductRow(item, chunkImages[idx] ?? null, `${item.productCode || item.title}-${start + idx}`),
        )}
      </div>,
      chunkEstHeight,
      ITEM_ROW_PAD_Y - STRIP_TOP_SAFE_INSET,
      fonts,
    );
    strips.push({ buffer: chunkStrip.buffer, height: chunkStrip.height });
  }

  // Final Strip: Right-Aligned A2 Summary Amounts + A2 Footer + exact 44px bottom margin
  const summaryEstHeight = 160 + model.summaryRows.length * 58 + 180;
  const summaryStrip = await renderStripToBuffer(
    <div
      style={{
        background: COLOR_BG,
        color: COLOR_INK,
        display: "flex",
        flexDirection: "column",
        fontFamily: FONT_FAMILY,
        width: CONFIRMATION_PNG_WIDTH,
        padding: `${STRIP_TOP_SAFE_INSET}px ${CONFIRMATION_MARGIN_X}px ${CONFIRMATION_TARGET_BOTTOM_MARGIN}px ${CONFIRMATION_MARGIN_X}px`,
      }}
    >
      {renderA3SummaryAndFooter(model)}
    </div>,
    summaryEstHeight,
    CONFIRMATION_TARGET_BOTTOM_MARGIN,
    fonts,
  );
  strips.push({ buffer: summaryStrip.buffer, height: summaryStrip.height });

  const totalHeight = strips.reduce((sum, strip) => sum + strip.height, 0);
  if (totalHeight > CONFIRMATION_MAX_STITCHED_HEIGHT) {
    throw new Error(
      `订单确认长图计算高度（${totalHeight}px）超出单张图片最大安全限制（${CONFIRMATION_MAX_STITCHED_HEIGHT}px），已停止生成以避免截断或内存溢出。`,
    );
  }

  let top = 0;
  const composites = strips.map((strip) => {
    const entry = { input: strip.buffer, left: 0, top };
    top += strip.height;
    return entry;
  });

  const stitched = await sharp({
    create: {
      width: CONFIRMATION_PNG_WIDTH,
      height: totalHeight,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .composite(composites)
    .png({ compressionLevel: 6 })
    .toBuffer();

  return { buffer: stitched, width: CONFIRMATION_PNG_WIDTH, height: totalHeight };
}

export async function GET(_request: Request, context: RouteContext) {
  const startedAt = Date.now();
  const authStatus = await getAdminSessionStatus();
  if (!authStatus.authenticated) {
    return new Response(
      authStatus.reason === "service_unavailable" ? "Auth service unavailable" : "Unauthorized",
      { status: authStatus.reason === "service_unavailable" ? 503 : 401, headers: PRIVATE_NO_STORE },
    );
  }
  const { orderNumber } = await context.params;
  const order = await loadOrder(orderNumber);
  if (!order) {
    return new Response(JSON.stringify({ error: "未找到该订单。" }), {
      status: 404,
      headers: { "Content-Type": "application/json", ...PRIVATE_NO_STORE },
    });
  }

  const model = buildOrderConfirmationModel(order);
  if (model.items.length > CONFIRMATION_MAX_ITEMS_SUPPORTED) {
    return new Response(
      JSON.stringify({
        error: `当前订单包含 ${model.items.length} 行商品，超过单张确认图最大安全行数上限（${CONFIRMATION_MAX_ITEMS_SUPPORTED} 行），已明确终止以避免截断商品或金额。`,
      }),
      { status: 422, headers: { "Content-Type": "application/json", ...PRIVATE_NO_STORE } },
    );
  }

  const itemImages = await fetchUniqueItemImages(model.items);
  const missingImagesCount = model.items.reduce(
    (count, item, idx) => count + (item.imageUrl && !itemImages[idx] ? 1 : 0),
    0,
  );

  const fonts = loadBundledConfirmationFonts();
  try {
    const rendered = await renderSingleCompleteLongPng(model, itemImages, fonts);
    const elapsedMs = Date.now() - startedAt;

    return new Response(new Uint8Array(rendered.buffer), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        ...PRIVATE_NO_STORE,
        "X-Confirmation-Width": String(rendered.width),
        "X-Confirmation-Height": String(rendered.height),
        "X-Confirmation-Items": String(model.items.length),
        "X-Confirmation-Missing-Images": String(missingImagesCount),
        "X-Confirmation-Render-Ms": String(elapsedMs),
      },
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "生成订单确认长图失败，请稍后重试。";
    return new Response(JSON.stringify({ error: message }), {
      status: 422,
      headers: { "Content-Type": "application/json", ...PRIVATE_NO_STORE },
    });
  }
}
