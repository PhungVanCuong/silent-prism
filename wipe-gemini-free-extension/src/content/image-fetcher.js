import { computeSlices, computeScaledDimensions } from "../shared/slicing.js";

/**
 * Extracts the best resolved image URL from an <img> element, including lazy-load attributes.
 */
export function resolveImageSource(el) {
  if (!el) return "";
  if (el.tagName === "CANVAS") {
    return `canvas:${el.width}x${el.height}:${el.dataset?.wipeId || ""}`;
  }
  const candidates = [
    el.currentSrc,
    el.getAttribute?.("data-original"),
    el.getAttribute?.("data-src"),
    el.getAttribute?.("data-lazy-src"),
    el.getAttribute?.("data-url"),
    el.getAttribute?.("data-cdn"),
    el.src
  ];

  // Pick highest-resolution candidate from srcset if currentSrc is empty or a placeholder
  const srcset = el.getAttribute?.("srcset") || el.getAttribute?.("data-srcset");
  if (srcset) {
    const parsed = parseBestSrcset(srcset);
    if (parsed) candidates.splice(1, 0, parsed);
  }

  for (const raw of candidates) {
    const val = String(raw || "").trim();
    if (!val) continue;
    if (val.startsWith("data:image/gif") && val.length < 150) continue; // 1x1 tracking pixel
    if (val.startsWith("data:image/svg+xml")) continue;
    try {
      return new URL(val, location.href).href;
    } catch {
      return val;
    }
  }
  return "";
}

function parseBestSrcset(srcset) {
  const parts = srcset
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  let bestUrl = "";
  let bestScore = -1;
  for (const p of parts) {
    const [url, desc] = p.split(/\s+/);
    if (!url) continue;
    let score = 1;
    if (desc) {
      const m = desc.match(/^(\d+(?:\.\d+)?)(w|x)$/);
      if (m) score = m[2] === "x" ? parseFloat(m[1]) * 1000 : parseFloat(m[1]);
    }
    if (score >= bestScore) {
      bestScore = score;
      bestUrl = url;
    }
  }
  return bestUrl;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("FileReader error"));
    reader.readAsDataURL(blob);
  });
}

function loadBitmapFromDataUrl(dataUrl) {
  return fetch(dataUrl)
    .then((r) => r.blob())
    .then((blob) => {
      if (typeof createImageBitmap === "function") {
        return createImageBitmap(blob);
      }
      return loadHtmlImage(dataUrl);
    });
}

function loadHtmlImage(src, crossOrigin = null) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Không thể giải mã ảnh."));
    img.src = src;
  });
}

function createDrawCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function encodeCanvasDataUrl(canvas, quality = 0.82) {
  try {
    const webp = canvas.toDataURL("image/webp", quality);
    if (webp.startsWith("data:image/webp")) {
      return {
        dataUrl: webp,
        mimeType: "image/webp",
        base64Data: webp.slice(webp.indexOf(",") + 1)
      };
    }
  } catch {
    // Fallback to JPEG
  }
  const jpeg = canvas.toDataURL("image/jpeg", quality);
  return {
    dataUrl: jpeg,
    mimeType: "image/jpeg",
    base64Data: jpeg.slice(jpeg.indexOf(",") + 1)
  };
}

/**
 * Loads an untainted drawable image source with smart fallback:
 * 1) Direct <canvas> element (same-origin)
 * 2) Service Worker fetch (bypasses CORS + anti-hotlink Referer fallbacks)
 * 3) Same-origin / CORS content-script fetch or rendered <img> readback
 */
export async function acquireUntaintedImage(el, imageUrl) {
  if (el.tagName === "CANVAS") {
    // Verify canvas is not tainted
    el.getContext("2d")?.getImageData(0, 0, 1, 1);
    return {
      source: el,
      width: el.width,
      height: el.height,
      cleanup: () => {}
    };
  }

  // Handle blob: URLs directly in page context
  if (imageUrl.startsWith("blob:") || imageUrl.startsWith("data:image/")) {
    const bmp = await loadBitmapFromDataUrl(imageUrl);
    return {
      source: bmp,
      width: bmp.width || bmp.naturalWidth,
      height: bmp.height || bmp.naturalHeight,
      cleanup: () => bmp.close?.()
    };
  }

  // Primary: Service Worker cross-origin fetch (zero CORS / zero Tainted Canvas)
  try {
    const swRes = await chrome.runtime.sendMessage({
      type: "FETCH_IMAGE_DATA_URL",
      imageUrl,
      pageUrl: location.href
    });
    if (swRes?.ok && swRes.dataUrl) {
      const bmp = await loadBitmapFromDataUrl(swRes.dataUrl);
      return {
        source: bmp,
        width: bmp.width || bmp.naturalWidth,
        height: bmp.height || bmp.naturalHeight,
        cleanup: () => bmp.close?.()
      };
    }
  } catch {
    // Fall through to page-context fallback
  }

  // Fallback 1: same-origin fetch in content script (sends real page Referer & cookies)
  try {
    const res = await fetch(imageUrl, { credentials: "include", mode: "cors" });
    if (res.ok) {
      const blob = await res.blob();
      const dataUrl = await blobToDataUrl(blob);
      const bmp = await loadBitmapFromDataUrl(dataUrl);
      return {
        source: bmp,
        width: bmp.width || bmp.naturalWidth,
        height: bmp.height || bmp.naturalHeight,
        cleanup: () => bmp.close?.()
      };
    }
  } catch {
    // Fall through to rendered <img> fallback
  }

  // Fallback 2: already-loaded same-origin <img> element
  if (el.tagName === "IMG" && el.complete && el.naturalWidth > 0) {
    try {
      const testCanvas = createDrawCanvas(1, 1);
      const tctx = testCanvas.getContext("2d");
      tctx.drawImage(el, 0, 0, 1, 1);
      tctx.getImageData(0, 0, 1, 1); // throws if tainted
      return {
        source: el,
        width: el.naturalWidth,
        height: el.naturalHeight,
        cleanup: () => {}
      };
    } catch {
      // Tainted canvas; throw clear error below
    }
  }

  throw new Error("Không thể tải ảnh (bị chặn CORS/Anti-Hotlink bởi trang web gốc).");
}

/**
 * Slices a tall Webtoon/Manhwa strip if needed, scales each slice down to maxWidth,
 * compresses to WebP/JPEG, and returns base64 payloads for Gemini Vision.
 */
export function buildCompressedSlices(source, width, height, settings = {}) {
  const maxWidth = Math.max(640, Math.min(2048, Number(settings.maxImageWidth) || 1200));
  const quality = Math.max(0.55, Math.min(0.95, Number(settings.jpegQuality) || 0.82));
  const sliceRects = computeSlices(width, height);
  const scaled = computeScaledDimensions(width, height, maxWidth);

  const slices = sliceRects.map((rect) => {
    const outW = Math.max(1, Math.round(rect.imageWidth * scaled.scale));
    const outH = Math.max(1, Math.round(rect.height * scaled.scale));
    const canvas = createDrawCanvas(outW, outH);
    const ctx = canvas.getContext("2d", { willReadFrequently: false });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(source, 0, rect.y, rect.imageWidth, rect.height, 0, 0, outW, outH);
    const encoded = encodeCanvasDataUrl(canvas, quality);
    return {
      slice: rect,
      width: outW,
      height: outH,
      mimeType: encoded.mimeType,
      base64Data: encoded.base64Data
    };
  });

  // Compute average color vibrancy to help Auto overlay mode pick Wipe vs Classic
  const isLikelyColor = detectColorComic(source, width, height);

  return { slices, isLikelyColor };
}

/**
 * Fast low-res saturation probe: Manga B&W returns false (favor Smart Wipe),
 * colored Manhwa/Webtoon/Comic returns true (favor Classic rounded fill).
 */
export function detectColorComic(source, width, height) {
  try {
    const sampleW = 64;
    const sampleH = Math.max(32, Math.min(96, Math.round((height / Math.max(1, width)) * 64)));
    const canvas = createDrawCanvas(sampleW, sampleH);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, sampleW, sampleH);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    let colorPixels = 0;
    let totalPixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max - min > 28) colorPixels++;
      totalPixels++;
    }
    return totalPixels > 0 && colorPixels / totalPixels > 0.08;
  } catch {
    return false;
  }
}
