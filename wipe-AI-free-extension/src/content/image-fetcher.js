import { computeSlices, computeScaledDimensions } from "../shared/slicing.js";
import { sendMessageSafe } from "../shared/runtime-bridge.js";
import { isMobileRuntime, SAFE_CONCURRENCY_LIMITS } from "../shared/performanceEngine.js";

const MAX_IPC_SLICE_BYTES = 180 * 1024;
const MAX_IPC_BASE64_CHARS = Math.floor((MAX_IPC_SLICE_BYTES * 4) / 3);

// Encoding Concurrency Gate: max 1 concurrent encode on Android Mobile, max 2 on PC
let _activeEncodes = 0;
const _encodeWaiters = [];

function getMaxConcurrentEncodes() {
  return isMobileRuntime() ? SAFE_CONCURRENCY_LIMITS.mobile.maxEncode : SAFE_CONCURRENCY_LIMITS.pc.maxEncode;
}

export async function withEncodeSlot(fn) {
  const limit = getMaxConcurrentEncodes();
  if (_activeEncodes >= limit) {
    await new Promise((resolve) => _encodeWaiters.push(resolve));
  }
  _activeEncodes++;
  try {
    return await fn();
  } finally {
    _activeEncodes = Math.max(0, _activeEncodes - 1);
    const next = _encodeWaiters.shift();
    if (next) next();
  }
}

/**
 * Immediately frees GPU backing store on temporary `<canvas>` / `OffscreenCanvas` buffers.
 */
export function releaseCanvasMemory(canvas) {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // ignore
  }
}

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
 * STRICT ZERO-DOM-MUTATION Passive URL Inspector (replaces old eager lazy-loader).
 * NEVER modifies `img.src`, `img.srcset`, `img.loading`, `img.decoding`, or `img.crossOrigin`
 * on live DOM `<img>` tags — preventing browser image reload storms & HTTP pool starvation!
 * Simply returns the best resolved candidate URL (read-only).
 */
export function eagerActivateLazyImage(el) {
  if (!el || el.tagName !== "IMG") return "";
  return resolveImageSource(el);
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

/**
 * Off-Main-Thread Image Crop + Resize via Chromium's `createImageBitmap` worker pool!
 * Decodes & downscales huge 1000x6000+ Webtoon images off the UI thread and immediately
 * calls `bmp.close()` to release native Skia memory in 0ms (falls back gracefully to `ctx.drawImage`).
 */
export async function drawScaledOffThreadAsync(ctx, source, sx, sy, sw, sh, dx, dy, dw, dh) {
  if (typeof globalThis !== "undefined" && typeof globalThis.createImageBitmap === "function") {
    try {
      const bmp = await globalThis.createImageBitmap(source, sx, sy, sw, sh, {
        resizeWidth: Math.max(1, Math.round(dw)),
        resizeHeight: Math.max(1, Math.round(dh)),
        resizeQuality: "low"
      });
      try {
        ctx.drawImage(bmp, dx, dy, dw, dh);
        return;
      } finally {
        bmp.close?.();
      }
    } catch {
      // Fallback to standard drawImage (e.g. SVG without intrinsic raster or mock test objects)
    }
  }
  ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
}

function probeUntaintedDrawable(source, width, height) {
  if (width < 50 || height < 50) {
    throw new Error(`Ảnh quá nhỏ (${width}x${height}).`);
  }
  const probe = createDrawCanvas(1, 1);
  try {
    const pctx = probe.getContext("2d", { willReadFrequently: true });
    // Sample only a tiny 8x8 corner instead of rasterizing an entire 1000x6000 image,
    // and test CORS taint via 1x1 getImageData (0.01ms, ZERO synchronous libjpeg toDataURL)!
    pctx.drawImage(source, 0, 0, Math.min(8, width), Math.min(8, height), 0, 0, 1, 1);
    if (typeof pctx.getImageData === "function") {
      pctx.getImageData(0, 0, 1, 1);
    } else {
      probe.toDataURL("image/jpeg", 0.5);
    }
    return true;
  } finally {
    releaseCanvasMemory(probe);
  }
}

function encodeCanvasAtQuality(canvas, mime, quality) {
  const jpeg = canvas.toDataURL(mime === "image/webp" ? "image/webp" : "image/jpeg", quality);
  const idx = jpeg.indexOf(",");
  const actualMime = jpeg.startsWith("data:image/webp") ? "image/webp" : "image/jpeg";
  return { dataUrl: jpeg, mimeType: actualMime, base64Data: idx !== -1 ? jpeg.slice(idx + 1) : jpeg };
}

/**
 * Non-blocking async canvas encoder (`OffscreenCanvas.convertToBlob` / `canvas.toBlob`)
 * to keep UI Main Thread < 8ms/frame while compressing comic images.
 */
async function encodeCanvasAsync(canvas, quality = 0.68) {
  if (typeof canvas.convertToBlob === "function") {
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    const dataUrl = await blobToDataUrl(blob);
    const idx = dataUrl.indexOf(",");
    return { dataUrl, mimeType: "image/jpeg", base64Data: idx !== -1 ? dataUrl.slice(idx + 1) : dataUrl };
  }
  if (typeof canvas.toBlob === "function") {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob) {
      const dataUrl = await blobToDataUrl(blob);
      const idx = dataUrl.indexOf(",");
      return { dataUrl, mimeType: "image/jpeg", base64Data: idx !== -1 ? dataUrl.slice(idx + 1) : dataUrl };
    }
  }
  return encodeCanvasAtQuality(canvas, "image/jpeg", quality);
}

function encodeOptimizedSlice(canvas, { quality, maxBase64Chars = MAX_IPC_BASE64_CHARS }) {
  const mime = "image/jpeg";
  const startQ = Math.min(0.74, Math.max(0.58, quality ?? 0.68));
  const best = encodeCanvasAtQuality(canvas, mime, startQ);
  if (best.base64Data.length <= maxBase64Chars) {
    return best;
  }

  const second = encodeCanvasAtQuality(canvas, mime, 0.58);
  if (second.base64Data.length <= maxBase64Chars) {
    return second;
  }

  const shrunk = createDrawCanvas(Math.round(canvas.width * 0.82), Math.round(canvas.height * 0.82));
  try {
    const sctx = shrunk.getContext("2d");
    sctx.fillStyle = "#ffffff";
    sctx.fillRect(0, 0, shrunk.width, shrunk.height);
    sctx.drawImage(canvas, 0, 0, shrunk.width, shrunk.height);
    return encodeCanvasAtQuality(shrunk, mime, 0.6);
  } finally {
    releaseCanvasMemory(shrunk);
  }
}

async function encodeOptimizedSliceAsync(canvas, { quality, maxBase64Chars = MAX_IPC_BASE64_CHARS }) {
  const startQ = Math.min(0.74, Math.max(0.58, quality ?? 0.68));
  const best = await encodeCanvasAsync(canvas, startQ);
  if (best.base64Data.length <= maxBase64Chars) return best;

  const second = await encodeCanvasAsync(canvas, 0.58);
  if (second.base64Data.length <= maxBase64Chars) return second;

  const shrunk = createDrawCanvas(Math.round(canvas.width * 0.82), Math.round(canvas.height * 0.82));
  try {
    const sctx = shrunk.getContext("2d");
    sctx.fillStyle = "#ffffff";
    sctx.fillRect(0, 0, shrunk.width, shrunk.height);
    sctx.drawImage(canvas, 0, 0, shrunk.width, shrunk.height);
    return await encodeCanvasAsync(shrunk, 0.6);
  } finally {
    releaseCanvasMemory(shrunk);
  }
}

/**
 * Passive Content-Script-First -> Background Fallback image extractor.
 * ZERO DOM mutation (`img.src` / `img.crossOrigin` are NEVER touched!).
 * NEVER races against an unloaded DOM `<img>` (waits until browser finishes loading it).
 */
export async function acquireUntaintedImage(el, imageUrl, deps = {}) {
  const sendMessage = deps.sendMessage || ((m) => sendMessageSafe(m, { retries: 3, timeoutMs: 25000 }));
  const csFetch = deps.fetchImpl || fetch;
  const decodeImage = deps.decodeImage || ((src) => loadHtmlImage(src));
  const probe = deps.probeUntainted || probeUntaintedDrawable;
  const isBlobOrData = imageUrl.startsWith("blob:") || imageUrl.startsWith("data:image/");
  const isHttp = /^https?:\/\//i.test(imageUrl);

  if (el?.tagName === "IMG") {
    if (!el.complete || el.naturalWidth === 0) {
      if (!deps.allowUnloadedHttpFetch) {
        const err = new Error("Ảnh đang được trình duyệt tải tự nhiên (bỏ qua tranh mạng).");
        err.code = "IMAGE_NOT_LOADED";
        throw err;
      }
      await waitForImageReady(el, isHttp ? 2500 : 8000);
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
    let guaranteedSameOrigin = false;
    if (!deps.probeUntainted) {
      if (isBlobOrData) {
        guaranteedSameOrigin = true;
      } else if (isHttp && typeof location !== "undefined" && location.origin) {
        try {
          guaranteedSameOrigin = new URL(imageUrl, location.href).origin === location.origin;
        } catch {
          guaranteedSameOrigin = false;
        }
      }
    }
    try {
      if (!guaranteedSameOrigin) {
        probe(el, el.naturalWidth, el.naturalHeight);
      } else if (typeof el.decode === "function") {
        // Let Chromium's C++ raster thread pool decode the image asynchronously (0ms Main Thread!)
        await el.decode().catch(() => {});
      }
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
    // ZERO-HEAVY-IPC FAST PATH ON ANDROID APK:
    // For single-frame comic images on Android WebView, NEVER round-trip multi-MB Base64
    // between Kotlin -> Background WebView -> Reader WebView -> Background WebView -> Kotlin!
    // Pass ONLY the lightweight URL (< 300 bytes) so Kotlin OkHttp downloads & downscales directly on Dispatchers.IO!
    const natW = el?.naturalWidth || 0;
    const natH = el?.naturalHeight || 0;
    if (
      deps.allowNativeDirectUrl !== false &&
      typeof globalThis !== "undefined" &&
      globalThis.AndroidBridge &&
      natW >= 100 &&
      natH >= 100 &&
      natH <= 1400
    ) {
      return {
        source: null,
        width: natW,
        height: natH,
        nativeDirectUrl: imageUrl,
        method: "android-native-direct-url",
        cleanup: () => {}
      };
    }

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
        cleanup: () => {
          try { img.src = ""; } catch { /* ignore */ }
        }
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
    cleanup: () => releaseCanvasMemory(canvas)
  };
}

/**
 * Samples a fast 64x64 RGBA buffer for Conservative Fast-Skip variance inspection
 * and immediately zeroes out the temporary canvas buffer.
 */
export function sampleFastSkipThumbnail(source, width, height) {
  if (!source) return null;
  const sw = 64;
  const sh = Math.max(32, Math.min(96, Math.round((height / Math.max(1, width)) * 64)));
  const c = createDrawCanvas(sw, sh);
  try {
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, sw, sh);
    return { rgba: ctx.getImageData(0, 0, sw, sh).data, width: sw, height: sh };
  } catch {
    return null;
  } finally {
    releaseCanvasMemory(c);
  }
}

export function detectColorComicFromRgba(data) {
  if (!data || !data.length) return false;
  let saturatedPixels = 0;
  let totalPixels = 0;
  // Stride every 4 pixels when proxy buffer is larger than 64x64 for <0.03ms execution
  const step = data.length > 64 * 96 * 4 ? 16 : 4;
  for (let i = 0; i < data.length; i += step) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max > 0 ? (max - min) / max : 0;
    if (max > 35 && sat > 0.22 && max - min > 26) saturatedPixels++;
    totalPixels++;
  }
  return totalPixels > 0 && saturatedPixels / totalPixels > 0.07;
}

/**
 * True HSV saturation detector: B&W manga returns false (Auto -> Wipe),
 * colored Manhwa/Webtoon returns true (Auto -> Cổ điển).
 */
export function detectColorComic(source, width, height) {
  if (!source) return false;
  const sampleW = 64;
  const sampleH = Math.max(32, Math.min(96, Math.round((height / Math.max(1, width)) * 64)));
  const canvas = createDrawCanvas(sampleW, sampleH);
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, sampleW, sampleH);
    const data = ctx.getImageData(0, 0, sampleW, sampleH).data;
    return detectColorComicFromRgba(data);
  } catch {
    return false;
  } finally {
    releaseCanvasMemory(canvas);
  }
}

export function resolveTargetEncodeProfile(width, height, settings = {}, options = {}) {
  const mobile = isMobileRuntime();
  const profile = mobile ? SAFE_CONCURRENCY_LIMITS.mobile : SAFE_CONCURRENCY_LIMITS.pc;
  const isSpread = width / Math.max(1, height) > 1.15;
  const highResMax = Number(options.highResMaxWidth) || 0;
  const userMax = highResMax || Number(settings.maxImageWidth) || profile.maxWidth;
  const baseCap = highResMax
    ? Math.max(880, Math.min(1150, highResMax))
    : Math.max(540, Math.min(isSpread ? profile.maxWidth + 120 : profile.maxWidth, userMax));
  const quality = highResMax
    ? 0.78
    : Math.max(0.58, Math.min(0.74, Number(settings.jpegQuality) ? Math.min(0.7, Number(settings.jpegQuality)) : profile.jpegQuality));
  return { maxWidth: baseCap, quality };
}

/**
 * Lightweight aspect-exact compression & slicing (synchronous helper kept for unit tests).
 * Immediately releases every temporary `<canvas>` (`width = 0; height = 0`) after encoding.
 */
export function buildCompressedSlices(source, width, height, settings = {}, options = {}) {
  const isLikelyColor = detectColorComic(source, width, height);
  const { maxWidth, quality } = resolveTargetEncodeProfile(width, height, settings, options);
  const sliceRects = computeSlices(width, height);
  const scaled = computeScaledDimensions(width, height, maxWidth);

  const slices = sliceRects.map((rect) => {
    const outW = Math.max(1, Math.round(rect.imageWidth * scaled.scale));
    const outH = Math.max(1, Math.round(rect.height * scaled.scale));
    const canvas = createDrawCanvas(outW, outH);
    try {
      const ctx = canvas.getContext("2d", { alpha: false });
      ctx.drawImage(source, 0, rect.y, rect.imageWidth, rect.height, 0, 0, outW, outH);
      const encoded = encodeOptimizedSlice(canvas, { quality });
      return {
        slice: rect,
        width: outW,
        height: outH,
        mimeType: encoded.mimeType,
        base64Data: encoded.base64Data
      };
    } finally {
      releaseCanvasMemory(canvas);
    }
  });

  return { slices, isLikelyColor };
}

/**
 * Async non-blocking encoder guarded by `withEncodeSlot` (max 1 Mobile / max 2 PC)
 * using `canvas.toBlob` / `OffscreenCanvas.convertToBlob` + immediate VRAM release.
 */
export async function buildCompressedSlicesAsync(source, width, height, settings = {}, options = {}) {
  return withEncodeSlot(async () => {
    const isLikelyColor =
      typeof options.precomputedIsColor === "boolean"
        ? options.precomputedIsColor
        : detectColorComic(source, width, height);
    const { maxWidth, quality } = resolveTargetEncodeProfile(width, height, settings, options);
    const sliceRects = computeSlices(width, height);
    const scaled = computeScaledDimensions(width, height, maxWidth);

    const slices = [];
    for (let i = 0; i < sliceRects.length; i++) {
      if (i > 0) {
        // Yield to browser event loop between slices so tall 6000px+ strips never block >50ms!
        await new Promise((r) => setTimeout(r, 0));
      }
      const rect = sliceRects[i];
      const outW = Math.max(1, Math.round(rect.imageWidth * scaled.scale));
      const outH = Math.max(1, Math.round(rect.height * scaled.scale));
      const canvas = createDrawCanvas(outW, outH);
      try {
        const ctx = canvas.getContext("2d", { alpha: false });
        await drawScaledOffThreadAsync(ctx, source, 0, rect.y, rect.imageWidth, rect.height, 0, 0, outW, outH);
        const encoded = await encodeOptimizedSliceAsync(canvas, { quality });
        slices.push({
          slice: rect,
          width: outW,
          height: outH,
          mimeType: encoded.mimeType,
          base64Data: encoded.base64Data
        });
      } finally {
        releaseCanvasMemory(canvas);
      }
    }

    return { slices, isLikelyColor };
  });
}

/**
 * Async Off-Main-Thread Turbo Manhwa Batch Renderer (`canvas.toBlob` instead of blocking `toDataURL`!).
 */
export async function renderTurboManhwaBatchAsync(batch, sourceMap, settings = {}) {
  return withEncodeSlot(async () => {
    const canvas = createDrawCanvas(batch.stitchedWidth, batch.stitchedHeight);
    try {
      const ctx = canvas.getContext("2d", { alpha: false });
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      let anyColor = false;
      for (const seg of batch.segments) {
        const srcObj = sourceMap.get(seg.imgId);
        if (!srcObj?.source) continue;
        await drawScaledOffThreadAsync(
          ctx,
          srcObj.source,
          0,
          0,
          seg.origWidth,
          seg.origHeight,
          0,
          seg.yOffset,
          seg.width,
          seg.height
        );
        if (srcObj.isLikelyColor) anyColor = true;
      }

      const maxChars = Math.floor(((batch.segments.length >= 3 ? 280 : 200) * 1024 * 4) / 3);
      const quality = Math.max(0.58, Math.min(0.72, Number(settings.jpegQuality) || 0.68));
      const encoded = await encodeOptimizedSliceAsync(canvas, {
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
    } finally {
      releaseCanvasMemory(canvas);
    }
  });
}

/**
 * Turbo Fast-Scan Multi-Panel Batch Renderer (Manhwa / Manhua):
 * Stitches 3–4 consecutive vertical panels into a single compact JPEG (~720–800px wide, q=0.68)
 * and releases temporary GPU canvas immediately.
 */
export function renderTurboManhwaBatch(batch, sourceMap, settings = {}) {
  const canvas = createDrawCanvas(batch.stitchedWidth, batch.stitchedHeight);
  try {
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    let anyColor = false;
    for (const seg of batch.segments) {
      const srcObj = sourceMap.get(seg.imgId);
      if (!srcObj?.source) continue;
      ctx.drawImage(srcObj.source, 0, 0, seg.origWidth, seg.origHeight, 0, seg.yOffset, seg.width, seg.height);
      if (srcObj.isLikelyColor) anyColor = true;
    }

    const maxChars = Math.floor(((batch.segments.length >= 3 ? 280 : 200) * 1024 * 4) / 3);
    const quality = Math.max(0.58, Math.min(0.72, Number(settings.jpegQuality) || 0.68));
    const encoded = encodeOptimizedSlice(canvas, {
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
  } finally {
    releaseCanvasMemory(canvas);
  }
}
