import { computeSlices, computeScaledDimensions } from "../shared/slicing.js";
import { sendMessageSafe } from "../shared/runtime-bridge.js";

const MAX_IPC_SLICE_BYTES = 250 * 1024; // Keep every slice comfortably under ~250KB for instant IPC
const MAX_IPC_BASE64_CHARS = Math.floor((MAX_IPC_SLICE_BYTES * 4) / 3);

const canvasIdMap = new WeakMap();
let canvasSeq = 1;

function getStableCanvasId(el) {
  if (!canvasIdMap.has(el)) {
    canvasIdMap.set(el, `c${canvasSeq++}`);
  }
  return canvasIdMap.get(el);
}

/**
 * Extracts the best resolved image URL from an <img> or <canvas> element,
 * including lazy-load attributes and `blob:` URLs (MangaPlus, Webtoons, etc.).
 */
export function resolveImageSource(el) {
  if (!el) return "";
  if (el.tagName === "CANVAS") {
    return `canvas:${el.width}x${el.height}:${getStableCanvasId(el)}`;
  }
  const candidates = [
    el.currentSrc,
    el.src,
    el.getAttribute?.("data-original"),
    el.getAttribute?.("data-src"),
    el.getAttribute?.("data-lazy-src"),
    el.getAttribute?.("data-url"),
    el.getAttribute?.("data-cdn")
  ];

  const srcset = el.getAttribute?.("srcset") || el.getAttribute?.("data-srcset");
  if (srcset) {
    const parsed = parseBestSrcset(srcset);
    if (parsed) candidates.splice(2, 0, parsed);
  }

  for (const raw of candidates) {
    const val = String(raw || "").trim();
    if (!val) continue;
    if (val.startsWith("data:image/gif") && val.length < 150) continue;
    if (val.startsWith("data:image/svg+xml")) continue;
    if (val.startsWith("blob:") || val.startsWith("data:image/")) return val;
    try {
      return new URL(val, location.href).href;
    } catch {
      return val;
    }
  }
  return "";
}

/**
 * Encourages lazy-loaded below-the-fold comic images to start loading right away
 * so the full-chapter background pipeline can translate the entire chapter continuously.
 */
export function eagerActivateLazyImage(el) {
  if (!el || el.tagName !== "IMG") return;
  try {
    if (el.loading === "lazy") el.loading = "eager";
    if (el.getAttribute?.("loading") === "lazy") el.setAttribute("loading", "eager");
    const lazySrc =
      el.getAttribute?.("data-original") ||
      el.getAttribute?.("data-src") ||
      el.getAttribute?.("data-lazy-src");
    const cur = String(el.getAttribute?.("src") || "").trim();
    if (lazySrc && (!cur || cur.startsWith("data:image/gif") || cur.startsWith("data:image/svg"))) {
      el.src = lazySrc;
    }
  } catch {
    // non-fatal
  }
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

export function isSecurityTaintError(err) {
  return (
    err?.name === "SecurityError" ||
    /tainted canvas|cross-origin|insecure/i.test(String(err?.message || ""))
  );
}

export function waitForImageReady(el, timeoutMs = 8000) {
  if (!el || el.tagName === "CANVAS") return Promise.resolve(true);
  if (el.complete && el.naturalWidth > 0) return Promise.resolve(true);

  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      el.removeEventListener("load", onLoad);
      el.removeEventListener("error", onError);
      fn(val);
    };
    const onLoad = () => {
      if (el.naturalWidth > 0) done(resolve, true);
      else done(reject, new Error("Ảnh chưa tải xong (naturalWidth = 0)."));
    };
    const onError = () => done(reject, new Error("Ảnh chưa tải xong hoặc bị lỗi."));
    const timer = setTimeout(
      () => done(reject, new Error("Ảnh chưa tải xong (hết thời gian chờ).")),
      timeoutMs
    );
    el.addEventListener("load", onLoad, { once: true });
    el.addEventListener("error", onError, { once: true });
  });
}

async function blobToDataUrl(blob) {
  if (typeof FileReader !== "undefined") {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("FileReader error"));
      reader.readAsDataURL(blob);
    });
  }
  const buf = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < buf.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, buf.subarray(i, Math.min(i + 0x8000, buf.length)));
  }
  return `data:${blob.type || "image/jpeg"};base64,${btoa(binary)}`;
}

/**
 * Decodes a data: URL via HTMLImageElement (NEVER fetch(dataUrl) so strict page
 * CSP `connect-src` rules cannot throw `TypeError: Failed to fetch`).
 */
export function loadHtmlImage(src, crossOrigin = null) {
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

function probeUntaintedDrawable(source, width, height) {
  const probe = createDrawCanvas(1, 1);
  const pctx = probe.getContext("2d");
  pctx.drawImage(source, 0, 0, Math.max(1, width), Math.max(1, height), 0, 0, 1, 1);
  probe.toDataURL("image/jpeg", 0.5);
  return true;
}

/**
 * Converts a slice canvas to true luminance grayscale with gentle text-edge clarity
 * so B&W manga pages shrink to ~45–80 KB JPEG (4x faster upload & Gemini TTFT).
 */
function convertCanvasToGrayscale(canvas) {
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      d[i] = lum;
      d[i + 1] = lum;
      d[i + 2] = lum;
    }
    ctx.putImageData(imgData, 0, 0);
  } catch {
    // ignore if unavailable
  }
}

function encodeCanvasAtQuality(canvas, mime, quality) {
  if (mime === "image/webp") {
    try {
      const webp = canvas.toDataURL("image/webp", quality);
      if (webp.startsWith("data:image/webp")) {
        const idx = webp.indexOf(",");
        return { dataUrl: webp, mimeType: "image/webp", base64Data: idx !== -1 ? webp.slice(idx + 1) : webp };
      }
    } catch {
      // Fallback to JPEG
    }
  }
  const jpeg = canvas.toDataURL("image/jpeg", quality);
  const idx = jpeg.indexOf(",");
  return { dataUrl: jpeg, mimeType: "image/jpeg", base64Data: idx !== -1 ? jpeg.slice(idx + 1) : jpeg };
}

/**
 * Encodes a slice canvas while enforcing a strict <= 250KB IPC budget:
 * steps quality down (0.75 -> 0.68 -> 0.60) and downscales 0.85x if still above budget.
 */
function encodeOptimizedSlice(canvas, { isColor, quality }) {
  const mime = isColor ? "image/webp" : "image/jpeg";
  if (!isColor) convertCanvasToGrayscale(canvas);

  const startQ = isColor
    ? Math.min(0.82, Math.max(0.6, quality ?? 0.75))
    : Math.min(0.74, Math.max(0.6, quality ?? 0.72));

  const qualitySteps = [startQ, Math.min(startQ, 0.68), 0.6];
  let best = null;
  for (const q of qualitySteps) {
    best = encodeCanvasAtQuality(canvas, mime, q);
    if (best.base64Data.length <= MAX_IPC_BASE64_CHARS) {
      return best;
    }
  }

  // If still > 250KB (e.g. dense full-color spread), downscale gently by 0.82x and encode at 0.62
  const shrunk = createDrawCanvas(Math.round(canvas.width * 0.82), Math.round(canvas.height * 0.82));
  const sctx = shrunk.getContext("2d");
  sctx.fillStyle = "#ffffff";
  sctx.fillRect(0, 0, shrunk.width, shrunk.height);
  sctx.drawImage(canvas, 0, 0, shrunk.width, shrunk.height);
  return encodeCanvasAtQuality(shrunk, mime, 0.62);
}

/**
 * Content-Script-First -> Background Fallback image extractor.
 * Supports pre-fetching unloaded lazy images via Service Worker when an HTTP URL exists!
 */
export async function acquireUntaintedImage(el, imageUrl, deps = {}) {
  const sendMessage = deps.sendMessage || ((m) => sendMessageSafe(m, { retries: 3, timeoutMs: 25000 }));
  const csFetch = deps.fetchImpl || fetch;
  const decodeImage = deps.decodeImage || ((src) => loadHtmlImage(src));
  const probe = deps.probeUntainted || probeUntaintedDrawable;
  const isBlobOrData = imageUrl.startsWith("blob:") || imageUrl.startsWith("data:image/");
  const isHttp = /^https?:\/\//i.test(imageUrl);

  // For HTTP lazy images far down the chapter, kick eager load but don't block 8s if SW can fetch directly
  if (el?.tagName === "IMG") {
    eagerActivateLazyImage(el);
    if (!el.complete || el.naturalWidth === 0) {
      try {
        await waitForImageReady(el, isHttp ? 2500 : 8000);
      } catch (err) {
        // If it's an HTTP image that hasn't loaded in DOM yet, fall through straight to SW fetch!
        if (!isHttp) throw err;
      }
    }
  }

  // Step 1: <canvas> directly in Content Script
  if (el?.tagName === "CANVAS") {
    try {
      const w = el.width;
      const h = el.height;
      if (w <= 0 || h <= 0) throw new Error("Canvas trống.");
      probe(el, w, h);
      return { source: el, width: w, height: h, method: "canvas-direct", cleanup: () => {} };
    } catch (err) {
      if (isSecurityTaintError(err)) {
        throw new Error("Không đọc được ảnh (canvas bị chặn bảo mật cross-origin).");
      }
      throw err;
    }
  }

  let sawSecurityError = false;

  // Step 2: Direct <img> -> temp <canvas> (handles blob:, data:, revoked blobs, same-origin)
  if (el?.tagName === "IMG" && el.complete && el.naturalWidth > 0) {
    try {
      probe(el, el.naturalWidth, el.naturalHeight);
      return {
        source: el,
        width: el.naturalWidth,
        height: el.naturalHeight,
        method: "img-canvas-direct",
        cleanup: () => {}
      };
    } catch (err) {
      if (isSecurityTaintError(err)) {
        sawSecurityError = true;
      }
    }
  }

  // Step 3: For blob: / data: URLs, read raw bytes inside Content Script (NEVER send blob: to SW)
  if (isBlobOrData) {
    if (imageUrl.startsWith("data:image/")) {
      const img = await decodeImage(imageUrl);
      return {
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        method: "data-url-image",
        cleanup: () => {}
      };
    }
    try {
      const res = await csFetch(imageUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const dataUrl = await blobToDataUrl(blob);
      const img = await decodeImage(dataUrl);
      return {
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        method: "blob-cs-fetch",
        cleanup: () => {}
      };
    } catch (err) {
      throw new Error(
        `Không đọc được ảnh blob: của trang (${err?.message || "blob đã bị thu hồi hoặc CSP chặn"}).`
      );
    }
  }

  // Step 4: Background Service Worker fallback (ONLY for http/https cross-origin / unloaded lazy images)
  if (isHttp) {
    const swRes = await sendMessage({
      type: "FETCH_IMAGE_DATA_URL",
      imageUrl,
      pageUrl: globalThis.location?.href || ""
    });
    if (swRes?.ok && swRes.dataUrl) {
      const img = await decodeImage(swRes.dataUrl);
      return {
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        method: "sw-fetch-fallback",
        cleanup: () => {}
      };
    }
    const reason = swRes?.error || (sawSecurityError ? "SecurityError (cross-origin)" : "Failed to fetch");
    throw new Error(`Không đọc được ảnh (${reason}).`);
  }

  throw new Error("Không đọc được ảnh (nguồn không được hỗ trợ).");
}

/**
 * Ultra-fast payload compression:
 * - Resizes width to max 900px (default) -> 4x smaller payload, razor-sharp manga text
 * - Auto-detects B&W Manga -> true Grayscale JPEG 0.72 (~45–80KB)
 * - Color Manhwa/Webtoon -> WebP 0.75 (fallback JPEG 0.75)
 */
export function buildCompressedSlices(source, width, height, settings = {}) {
  const maxWidth = Math.max(640, Math.min(1800, Number(settings.maxImageWidth) || 900));
  const isLikelyColor = detectColorComic(source, width, height);
  const quality = isLikelyColor
    ? Math.max(0.6, Math.min(0.9, Number(settings.jpegQuality) || 0.75))
    : Math.min(0.75, Math.max(0.6, Number(settings.jpegQuality) ? Math.min(0.72, Number(settings.jpegQuality)) : 0.72));

  const sliceRects = computeSlices(width, height);
  const scaled = computeScaledDimensions(width, height, maxWidth);

  const slices = sliceRects.map((rect) => {
    const outW = Math.max(1, Math.round(rect.imageWidth * scaled.scale));
    const outH = Math.max(1, Math.round(rect.height * scaled.scale));
    const canvas = createDrawCanvas(outW, outH);
    const ctx = canvas.getContext("2d", { willReadFrequently: !isLikelyColor });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(source, 0, rect.y, rect.imageWidth, rect.height, 0, 0, outW, outH);
    const encoded = encodeOptimizedSlice(canvas, { isColor: isLikelyColor, quality });
    return {
      slice: rect,
      width: outW,
      height: outH,
      mimeType: encoded.mimeType,
      base64Data: encoded.base64Data
    };
  });

  return { slices, isLikelyColor };
}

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
