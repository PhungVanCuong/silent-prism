import { computeSlices, computeScaledDimensions } from "../shared/slicing.js";
import { sendMessageSafe } from "../shared/runtime-bridge.js";

const MAX_IPC_SLICE_BYTES = 240 * 1024;
const MAX_IPC_BASE64_CHARS = Math.floor((MAX_IPC_SLICE_BYTES * 4) / 3);

const canvasIdMap = new WeakMap();
let canvasSeq = 1;

function getStableCanvasId(el) {
  if (!canvasIdMap.has(el)) {
    canvasIdMap.set(el, `c${canvasSeq++}`);
  }
  return canvasIdMap.get(el);
}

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
 * Proactively activates ALL below-the-fold lazy-loaded comic images immediately
 * when Comic Translation starts — so the user NEVER has to scroll down to trigger loading!
 */
export function eagerActivateLazyImage(el) {
  if (!el || el.tagName !== "IMG") return;
  try {
    if (el.loading === "lazy") el.loading = "eager";
    if (el.getAttribute?.("loading") === "lazy") el.setAttribute("loading", "eager");
    if (el.decoding === "async") el.decoding = "sync";

    const lazySrcset = el.getAttribute?.("data-srcset");
    if (lazySrcset && !el.getAttribute?.("srcset")) {
      el.setAttribute("srcset", lazySrcset);
    }

    const lazySrc =
      el.getAttribute?.("data-original") ||
      el.getAttribute?.("data-src") ||
      el.getAttribute?.("data-lazy-src") ||
      el.getAttribute?.("data-url") ||
      el.getAttribute?.("data-cdn") ||
      (lazySrcset ? parseBestSrcset(lazySrcset) : "");

    const cur = String(el.getAttribute?.("src") || "").trim();
    if (
      lazySrc &&
      (!cur ||
        cur.startsWith("data:image/gif") ||
        cur.startsWith("data:image/svg") ||
        /placeholder|loading|blank|spacer/i.test(cur))
    ) {
      el.src = lazySrc;
    }
  } catch {
    // non-fatal
  }
}

function parseBestSrcset(srcset) {
  const parts = srcset.split(",").map((p) => p.trim()).filter(Boolean);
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

export function waitForImageReady(el, timeoutMs = 6000) {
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
  if (width < 50 || height < 50) {
    throw new Error(`Ảnh quá nhỏ (${width}x${height}).`);
  }
  const probe = createDrawCanvas(1, 1);
  const pctx = probe.getContext("2d");
  pctx.drawImage(source, 0, 0, Math.max(1, width), Math.max(1, height), 0, 0, 1, 1);
  probe.toDataURL("image/jpeg", 0.5);
  return true;
}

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
    // ignore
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

function encodeOptimizedSlice(canvas, { isColor, quality, maxBase64Chars = MAX_IPC_BASE64_CHARS }) {
  const mime = "image/jpeg";
  if (!isColor) convertCanvasToGrayscale(canvas);

  const startQ = isColor
    ? Math.min(0.76, Math.max(0.62, quality ?? 0.7))
    : Math.min(0.74, Math.max(0.6, quality ?? 0.72));

  const qualitySteps = [startQ, Math.min(startQ, 0.66), 0.6];
  let best = null;
  for (const q of qualitySteps) {
    best = encodeCanvasAtQuality(canvas, mime, q);
    if (best.base64Data.length <= maxBase64Chars) {
      return best;
    }
  }

  const shrunk = createDrawCanvas(Math.round(canvas.width * 0.84), Math.round(canvas.height * 0.84));
  const sctx = shrunk.getContext("2d");
  sctx.fillStyle = "#ffffff";
  sctx.fillRect(0, 0, shrunk.width, shrunk.height);
  sctx.drawImage(canvas, 0, 0, shrunk.width, shrunk.height);
  return encodeCanvasAtQuality(shrunk, mime, 0.62);
}

/**
 * Content-Script-First -> Background Fallback image extractor.
 * Works immediately even for off-screen lazy HTTP images without requiring scrolling!
 */
export async function acquireUntaintedImage(el, imageUrl, deps = {}) {
  const sendMessage = deps.sendMessage || ((m) => sendMessageSafe(m, { retries: 3, timeoutMs: 25000 }));
  const csFetch = deps.fetchImpl || fetch;
  const decodeImage = deps.decodeImage || ((src) => loadHtmlImage(src));
  const probe = deps.probeUntainted || probeUntaintedDrawable;
  const isBlobOrData = imageUrl.startsWith("blob:") || imageUrl.startsWith("data:image/");
  const isHttp = /^https?:\/\//i.test(imageUrl);

  if (el?.tagName === "IMG") {
    eagerActivateLazyImage(el);
    if (!el.complete || el.naturalWidth === 0) {
      try {
        await waitForImageReady(el, isHttp ? 1800 : 8000);
      } catch (err) {
        if (!isHttp) throw err;
      }
    }
  }

  if (el?.tagName === "CANVAS") {
    try {
      const w = el.width;
      const h = el.height;
      if (w < 50 || h < 50) throw new Error("Canvas trống hoặc quá nhỏ.");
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

  if (el?.tagName === "IMG" && el.complete && el.naturalWidth >= 50 && el.naturalHeight >= 50) {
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
      if (isSecurityTaintError(err)) sawSecurityError = true;
    }
  }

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
 * Viewport Screenshot Fallback (`chrome.tabs.captureVisibleTab`) for `📸 Quét màn hình`:
 * When an image or DRM/cross-origin `<canvas>` cannot be read directly from the DOM,
 * captures the visible viewport via Service Worker, crops the exact visible intersection
 * of `el`, and returns `{ source, width, height, cropNorm, method: "capture-visible-tab", cleanup }`
 * so Gemini's `box_2d` maps straight back onto the full image canvas!
 */
export async function captureElementViaVisibleTab(el, deps = {}) {
  const sendMessage = deps.sendMessage || ((m) => sendMessageSafe(m, { retries: 2, timeoutMs: 15000 }));
  const decodeImage = deps.decodeImage || ((src) => loadHtmlImage(src));
  const createCanvas = deps.createCanvas || createDrawCanvas;

  if (!el || typeof el.getBoundingClientRect !== "function") {
    throw new Error("Phần tử ảnh không hợp lệ để chụp màn hình.");
  }

  const rect = el.getBoundingClientRect();
  const vw = globalThis.window?.innerWidth || 1280;
  const vh = globalThis.window?.innerHeight || 800;

  const visLeft = Math.max(0, rect.left);
  const visTop = Math.max(0, rect.top);
  const visRight = Math.min(vw, rect.right);
  const visBottom = Math.min(vh, rect.bottom);
  const visW = visRight - visLeft;
  const visH = visBottom - visTop;

  if (visW < 30 || visH < 30 || rect.width < 1 || rect.height < 1) {
    throw new Error("Ảnh không nằm trong khung nhìn hiện tại để chụp màn hình.");
  }

  const res = await sendMessage({ type: "CAPTURE_VISIBLE_TAB" });
  if (!res?.ok || !res.dataUrl) {
    throw new Error(res?.error || "Không thể chụp màn hình tab hiện tại.");
  }

  const screenshotImg = await decodeImage(res.dataUrl);
  const shotW = screenshotImg.naturalWidth || screenshotImg.width || vw;
  const shotH = screenshotImg.naturalHeight || screenshotImg.height || vh;
  const scaleX = shotW / Math.max(1, vw);
  const scaleY = shotH / Math.max(1, vh);

  const sx = Math.max(0, Math.round(visLeft * scaleX));
  const sy = Math.max(0, Math.round(visTop * scaleY));
  const sw = Math.max(1, Math.min(shotW - sx, Math.round(visW * scaleX)));
  const sh = Math.max(1, Math.min(shotH - sy, Math.round(visH * scaleY)));

  const canvas = createCanvas(sw, sh);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(screenshotImg, sx, sy, sw, sh, 0, 0, sw, sh);

  // Normalized coordinates of the cropped visible rectangle inside the full element [0..1]
  const cropNorm = {
    x0: Math.max(0, Math.min(1, (visLeft - rect.left) / rect.width)),
    y0: Math.max(0, Math.min(1, (visTop - rect.top) / rect.height)),
    x1: Math.max(0, Math.min(1, (visRight - rect.left) / rect.width)),
    y1: Math.max(0, Math.min(1, (visBottom - rect.top) / rect.height))
  };

  return {
    source: canvas,
    width: sw,
    height: sh,
    cropNorm,
    method: "capture-visible-tab",
    cleanup: () => {}
  };
}

/**
 * Samples a fast 64x64 RGBA buffer for Conservative Fast-Skip variance inspection.
 */
export function sampleFastSkipThumbnail(source, width, height) {
  try {
    const sw = 64;
    const sh = Math.max(32, Math.min(96, Math.round((height / Math.max(1, width)) * 64)));
    const c = createDrawCanvas(sw, sh);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, sw, sh);
    return { rgba: ctx.getImageData(0, 0, sw, sh).data, width: sw, height: sh };
  } catch {
    return null;
  }
}

/**
 * True HSV saturation detector: B&W manga returns false (Auto -> Wipe),
 * colored Manhwa/Webtoon returns true (Auto -> Cổ điển).
 */
export function detectColorComic(source, width, height) {
  try {
    const sampleW = 64;
    const sampleH = Math.max(32, Math.min(96, Math.round((height / Math.max(1, width)) * 64)));
    const canvas = createDrawCanvas(sampleW, sampleH);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, sampleW, sampleH);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    let saturatedPixels = 0;
    let totalPixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const sat = max > 0 ? (max - min) / max : 0;
      if (max > 35 && sat > 0.22 && max - min > 26) saturatedPixels++;
      totalPixels++;
    }
    return totalPixels > 0 && saturatedPixels / totalPixels > 0.07;
  } catch {
    return false;
  }
}

/**
 * Ultra-fast aspect-exact compression & slicing (ZERO extra padding or aspect distortion!):
 * - Manga B&W: max width 900px, Grayscale JPEG 0.72 (keeps standard 1100x1600 manga pages intact!)
 * - Manhwa/Manhua Color: Turbo Fast-Scan width 768–860px (default 820px), JPEG 0.70 (~40–65KB/slice),
 *   slices tall strips (> 1400px & vertical ratio >= 1.65) into 1200px segments with 140px overlap!
 */
export function buildCompressedSlices(source, width, height, settings = {}, options = {}) {
  const isSpread = width / Math.max(1, height) > 1.15;
  const isLikelyColor = detectColorComic(source, width, height);
  const highResMax = Number(options.highResMaxWidth) || 0;
  const userMax = highResMax || Number(settings.maxImageWidth) || 860;
  const maxWidth = highResMax
    ? Math.max(960, Math.min(1280, highResMax))
    : isLikelyColor
      ? Math.max(720, Math.min(860, isSpread ? 960 : Math.min(userMax, 840)))
      : Math.max(640, Math.min(1200, isSpread ? Math.max(1024, userMax) : Math.max(860, userMax)));

  const quality = highResMax
    ? 0.82
    : isLikelyColor
      ? Math.max(0.62, Math.min(0.84, Number(settings.jpegQuality) ? Math.min(0.72, Number(settings.jpegQuality)) : 0.7))
      : Math.min(0.74, Math.max(0.6, Number(settings.jpegQuality) ? Math.min(0.72, Number(settings.jpegQuality)) : 0.72));

  const sliceRects = computeSlices(width, height);
  const scaled = computeScaledDimensions(width, height, maxWidth);

  const slices = sliceRects.map((rect) => {
    const outW = Math.max(1, Math.round(rect.imageWidth * scaled.scale));
    const outH = Math.max(1, Math.round(rect.height * scaled.scale));
    const canvas = createDrawCanvas(outW, outH);
    const ctx = canvas.getContext("2d", { willReadFrequently: !isLikelyColor });
    // Draw 1:1 exact slice rectangle with ZERO margin/padding so coordinates stay 100% aligned!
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

/**
 * Turbo Fast-Scan Multi-Panel Batch Renderer (Manhwa / Manhua):
 * Stitches 3–4 consecutive vertical panels into a single compact JPEG (~768–840px wide, q=0.70)
 * separated by crisp 4px dark dividers matching `batch.segments[i].yOffset` down to the exact pixel!
 */
export function renderTurboManhwaBatch(batch, sourceMap, settings = {}) {
  const canvas = createDrawCanvas(batch.stitchedWidth, batch.stitchedHeight);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let anyColor = false;
  for (const seg of batch.segments) {
    const srcObj = sourceMap.get(seg.imgId);
    if (!srcObj?.source) continue;
    ctx.drawImage(srcObj.source, 0, 0, seg.origWidth, seg.origHeight, 0, seg.yOffset, seg.width, seg.height);
    if (srcObj.isLikelyColor) anyColor = true;
  }

  const maxChars = Math.floor(((batch.segments.length >= 3 ? 320 : 240) * 1024 * 4) / 3);
  const quality = Math.max(0.62, Math.min(0.76, Number(settings.jpegQuality) || 0.7));
  const encoded = encodeOptimizedSlice(canvas, {
    isColor: anyColor,
    quality,
    maxBase64Chars: maxChars
  });

  return {
    width: canvas.width,
    height: canvas.height,
    mimeType: encoded.mimeType,
    base64Data: encoded.base64Data,
    isLikelyColor: anyColor
  };
}
