export type CopyImageResult = {
  ok: boolean;
  message: string;
  usedFallbackEndpoint?: boolean;
  fallbackDownloadUrl?: string;
};

/**
 * Convert any browser-decodable image Blob (WebP, JPEG, PNG, AVIF, etc.) into
 * an `image/png` Blob for universal Chrome ClipboardItem support.
 */
export async function convertImageBlobToPng(blob: Blob): Promise<Blob> {
  if (blob.type === "image/png" && blob.size > 0) {
    return blob;
  }

  // Prefer createImageBitmap when available (fast, handles EXIF orientation in Chrome).
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas 2D context unavailable");
      ctx.drawImage(bitmap, 0, 0);
      const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!pngBlob) throw new Error("Failed to encode PNG");
      return pngBlob;
    } finally {
      bitmap.close();
    }
  }

  // Fallback via HTMLImageElement + object URL
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed"));
      el.src = objectUrl;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.drawImage(img, 0, 0);
    const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!pngBlob) throw new Error("Failed to encode PNG");
    return pngBlob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function fetchImageBlob(url: string, credentials: RequestCredentials): Promise<Blob> {
  const res = await fetch(url, {
    mode: credentials === "same-origin" ? "same-origin" : "cors",
    credentials,
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  if (!contentType.startsWith("image/")) {
    throw new Error("响应内容不是有效的图片格式");
  }
  return res.blob();
}

/**
 * Copy actual image binary content to the browser clipboard as `image/png` so
 * operators can paste directly into WhatsApp Web/Desktop without downloading.
 *
 * Strategy:
 * 1. Try direct R2/CDN CORS fetch first (zero server hop once R2 CORS is active).
 * 2. If blocked by CORS (e.g. R2 bucket without ACAO header), fall back to the
 *    strictly-scoped, admin-authenticated, ID-only endpoint (`controlledEndpointUrl`).
 * 3. Convert WebP/JPEG -> PNG in-browser via Canvas and write ClipboardItem.
 * 4. Never force a file download; report clear error + manual download fallback URL.
 */
export async function copyActualImageToClipboard(options: {
  directUrl: string | null;
  controlledEndpointUrl: string;
}): Promise<CopyImageResult> {
  if (typeof window === "undefined") {
    return { ok: false, message: "仅支持在浏览器环境中复制图片。" };
  }
  if (!window.isSecureContext) {
    return {
      ok: false,
      message: "当前页面非安全上下文（需 HTTPS 或 127.0.0.1），浏览器已禁用图片剪贴板，请使用手动下载。",
      fallbackDownloadUrl: options.controlledEndpointUrl,
    };
  }
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    return {
      ok: false,
      message: "当前浏览器不支持 ClipboardItem 图片写入，请使用最新版 Chrome 或点击手动下载。",
      fallbackDownloadUrl: options.controlledEndpointUrl,
    };
  }

  let usedFallbackEndpoint = false;

  const resolvePngBlob = async (): Promise<Blob> => {
    let sourceBlob: Blob | null = null;

    // Step 1: Prefer direct R2/CDN fetch when URL is same-origin or CORS-enabled.
    if (options.directUrl) {
      try {
        const isSameOrigin = options.directUrl.startsWith("/")
          || new URL(options.directUrl, window.location.href).origin === window.location.origin;
        sourceBlob = await fetchImageBlob(options.directUrl, isSameOrigin ? "same-origin" : "omit");
      } catch {
        sourceBlob = null;
      }
    }

    // Step 2: Controlled admin-only ID-based fallback when R2/CDN CORS blocks browser fetch.
    if (!sourceBlob) {
      sourceBlob = await fetchImageBlob(options.controlledEndpointUrl, "same-origin");
      usedFallbackEndpoint = true;
    }

    // Step 3: Convert to image/png for universal Chrome ClipboardItem support.
    return convertImageBlobToPng(sourceBlob);
  };

  try {
    // Pass Promise<Blob> directly to ClipboardItem so Chrome retains user activation
    // even across slower network fetches or WebP -> PNG canvas conversion.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": resolvePngBlob() })]);
    return {
      ok: true,
      message: "已复制图片，可直接粘贴到 WhatsApp 发送",
      usedFallbackEndpoint,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "剪贴板写入被拒绝";
    return {
      ok: false,
      message: `复制图片失败（${reason}），请检查 Chrome 剪贴板权限或使用手动下载。`,
      usedFallbackEndpoint,
      fallbackDownloadUrl: options.controlledEndpointUrl,
    };
  }
}

export function triggerManualImageDownload(url: string, filename: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener noreferrer";
  document.body.appendChild(link);
  link.click();
  link.remove();
}
