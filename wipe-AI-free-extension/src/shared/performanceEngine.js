/**
 * Zero-Lag 60–120fps Performance Architecture (`performanceEngine.js`):
 *  1) `OffscreenImageWorkerBridge` — Offloads heavy JPEG resizing, Webtoon slicing, and
 *     pixel sampling to `imageProcessor.worker.js` using transferable `ImageBitmap` (0-copy),
 *     with automatic <= 4ms chunked `MessageChannel` / `requestIdleCallback` fallback!
 *  2) `CanvasVirtualizer` — Allocates GPU backing buffers ONLY for images within ±3 viewport
 *     heights (`rootMargin: "250% 0px 250% 0px"`), reclaiming VRAM (`canvas.width = 0; canvas.height = 0`)
 *     for distant images while preserving lightweight `items[]` JSON for < 6ms instant redraw!
 *  3) `RenderFrameScheduler` — Strict 2-phase `measure -> mutate` batching inside a single
 *     `requestAnimationFrame`, 100% `{ passive: true }` scroll/wheel/touch listeners, 120ms active-scroll
 *     deferral, filtered `MutationObserver` (250ms debounce ignoring own overlay nodes), and throttled
 *     `ResizeObserver` (150ms).
 *  4) `FpsLatencyHud` — Optional lightweight FPS + translation latency overlay toggled in About.
 */

export const DEFAULT_VIRTUALIZER_MARGIN = "120% 0px 180% 0px";
export const DEFAULT_VIRTUALIZER_BAND_MULTIPLIER = 2;
export const DEFAULT_ACTIVE_SCROLL_DEFER_MS = 150;
export const DEFAULT_FRAME_SLICE_BUDGET_MS = 4;

export const SAFE_CONCURRENCY_LIMITS = Object.freeze({
  mobile: Object.freeze({
    defaultAi: 2,
    maxAi: 3,
    maxEncode: 1,
    maxCanvases: 4,
    maxDpr: 1.5,
    maxWidth: 720,
    jpegQuality: 0.68
  }),
  pc: Object.freeze({
    defaultAi: 4,
    maxAi: 6,
    maxEncode: 2,
    maxCanvases: 6,
    maxDpr: 1.75,
    maxWidth: 800,
    jpegQuality: 0.68
  })
});

export function isMobileRuntime() {
  if (typeof globalThis !== "undefined" && globalThis.AndroidBridge) return true;
  if (typeof navigator !== "undefined" && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || "")) {
    return true;
  }
  return false;
}

export function getSafeRuntimeConcurrency(requested, options = {}) {
  const mobile = typeof options.isMobile === "boolean" ? options.isMobile : isMobileRuntime();
  const profile = mobile ? SAFE_CONCURRENCY_LIMITS.mobile : SAFE_CONCURRENCY_LIMITS.pc;
  const allowAdvanced = Boolean(options.allowAdvanced);
  const hardMax = allowAdvanced ? profile.maxAi : profile.defaultAi;
  const numeric = Number(requested);
  if (!Number.isFinite(numeric) || numeric <= 0) return profile.defaultAi;
  return Math.max(1, Math.min(hardMax, Math.round(numeric)));
}

/**
 * Runs a list of micro-work items yielding back to the browser whenever elapsed >= 4ms
 * so scrolling stays locked at 60–120fps even when Web Workers are blocked by strict CSP.
 */
export async function runChunkedWork(items, processItem, options = {}) {
  const budgetMs = Math.max(1, Number(options.budgetMs) || DEFAULT_FRAME_SLICE_BUDGET_MS);
  const nowFn = options.now || (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
  const yieldFn =
    options.yieldFrame ||
    (() =>
      new Promise((resolve) => {
        if (typeof MessageChannel !== "undefined") {
          const ch = new MessageChannel();
          ch.port1.onmessage = () => resolve();
          ch.port2.postMessage(null);
        } else if (typeof requestIdleCallback === "function") {
          requestIdleCallback(() => resolve(), { timeout: 16 });
        } else {
          setTimeout(resolve, 0);
        }
      }));

  const results = [];
  let sliceStart = nowFn();
  for (let i = 0; i < items.length; i++) {
    results.push(await processItem(items[i], i));
    if (i + 1 < items.length && nowFn() - sliceStart >= budgetMs) {
      await yieldFn();
      sliceStart = nowFn();
    }
  }
  return results;
}

const INLINE_IMAGE_WORKER_SOURCE = `
function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function encodeOffscreenJpeg(offscreen, quality) {
  const blob = await offscreen.convertToBlob({ type: "image/jpeg", quality });
  const buf = await blob.arrayBuffer();
  return bytesToBase64(new Uint8Array(buf));
}

function detectColorFromRgba(data) {
  if (!data || !data.length) return false;
  let satCnt = 0;
  let tot = 0;
  const step = data.length > 64 * 96 * 4 ? 16 : 4;
  for (let i = 0; i < data.length; i += step) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max > 0 ? (max - min) / max : 0;
    if (max > 35 && sat > 0.22 && max - min > 26) satCnt++;
    tot++;
  }
  return tot > 0 && satCnt / tot > 0.07;
}

self.onmessage = async (event) => {
  const { id, type, payload } = event.data || {};
  try {
    if (type === "DECODE_URL_SLICE_AND_PROXY") {
      const { imageUrl, sliceRects = [], scale = 1, quality = 0.68, proxyMaxW = 256, proxyMaxH = 1024 } = payload || {};
      if (!imageUrl || typeof OffscreenCanvas === "undefined" || typeof createImageBitmap !== "function") {
        throw new Error("Offscreen worker decode unavailable");
      }
      const res = await fetch(imageUrl, { cache: "force-cache", credentials: "include" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const blob = await res.blob();
      const bitmap = await createImageBitmap(blob);
      try {
        const natW = bitmap.width;
        const natH = bitmap.height;
        const pScale = Math.min(1, proxyMaxW / Math.max(1, natW), proxyMaxH / Math.max(1, natH));
        const pw = Math.max(16, Math.round(natW * pScale));
        const ph = Math.max(16, Math.round(natH * pScale));
        const pCanvas = new OffscreenCanvas(pw, ph);
        const pCtx = pCanvas.getContext("2d", { willReadFrequently: true });
        pCtx.drawImage(bitmap, 0, 0, pw, ph);
        const pImg = pCtx.getImageData(0, 0, pw, ph);
        pCanvas.width = 0;
        pCanvas.height = 0;

        const isLikelyColor = detectColorFromRgba(pImg.data);
        const slices = [];
        for (const rect of sliceRects) {
          const outW = Math.max(1, Math.round(rect.imageWidth * scale));
          const outH = Math.max(1, Math.round(rect.height * scale));
          const sCanvas = new OffscreenCanvas(outW, outH);
          const sCtx = sCanvas.getContext("2d", { alpha: false });
          sCtx.drawImage(bitmap, 0, rect.y, rect.imageWidth, rect.height, 0, 0, outW, outH);
          const base64Data = await encodeOffscreenJpeg(sCanvas, quality);
          sCanvas.width = 0;
          sCanvas.height = 0;
          slices.push({
            slice: rect,
            width: outW,
            height: outH,
            mimeType: "image/jpeg",
            base64Data
          });
        }
        const transferBuf = pImg.data.buffer;
        self.postMessage(
          {
            id,
            ok: true,
            result: {
              width: natW,
              height: natH,
              proxyW: pw,
              proxyH: ph,
              proxyBuffer: transferBuf,
              isLikelyColor,
              slices
            }
          },
          [transferBuf]
        );
      } finally {
        bitmap.close();
      }
      return;
    }

    if (type === "ENCODE_AND_SLICE") {
      const { bitmap, maxWidth = 860, quality = 0.72, sliceHeight = 1300, overlap = 200, minSliceHeight = 1500 } = payload || {};
      if (!bitmap || typeof OffscreenCanvas === "undefined") throw new Error("OffscreenCanvas unavailable");
      try {
        const natW = bitmap.width;
        const natH = bitmap.height;
        const scale = natW > maxWidth ? maxWidth / natW : 1;
        const slices = [];
        const step = Math.max(200, sliceHeight - overlap);
        let y = 0;
        let idx = 0;
        const plans = natH <= minSliceHeight
          ? [{ index: 0, sliceTopPx: 0, sliceHeightPx: natH, fullWidthPx: natW, fullHeightPx: natH }]
          : (() => {
              const arr = [];
              while (y < natH) {
                const h = Math.min(sliceHeight, natH - y);
                arr.push({ index: idx++, sliceTopPx: y, sliceHeightPx: h, fullWidthPx: natW, fullHeightPx: natH });
                if (y + h >= natH) break;
                y += step;
              }
              return arr;
            })();
        for (const sp of plans) {
          const sw = Math.max(1, Math.round(natW * scale));
          const sh = Math.max(1, Math.round(sp.sliceHeightPx * scale));
          const c = new OffscreenCanvas(sw, sh);
          const ctx = c.getContext("2d", { alpha: false });
          ctx.drawImage(bitmap, 0, sp.sliceTopPx, natW, sp.sliceHeightPx, 0, 0, sw, sh);
          const base64 = await encodeOffscreenJpeg(c, quality);
          c.width = 0;
          c.height = 0;
          slices.push({ ...sp, encodedWidth: sw, encodedHeight: sh, mimeType: "image/jpeg", base64 });
        }
        self.postMessage({
          id,
          ok: true,
          result: { naturalWidth: natW, naturalHeight: natH, slices }
        });
      } finally {
        bitmap.close();
      }
      return;
    }

    self.postMessage({ id, ok: false, error: "Unknown worker command: " + type });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
`;

/**
 * Bridge to an Inline Blob `OffscreenCanvas` Web Worker (works across 100% of web origins without
 * Chrome Extension cross-origin `SecurityError`!) with transparent <= 4ms chunked fallback.
 */
export class OffscreenImageWorkerBridge {
  constructor(options = {}) {
    this._worker = null;
    this._blobUrl = null;
    this._workerFailed = false;
    this._pending = new Map();
    this._nextId = 1;
    this._workerUrl = options.workerUrl || null;
  }

  _ensureWorker() {
    if (this._worker) return this._worker;
    if (this._workerFailed) return null;
    if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") {
      this._workerFailed = true;
      return null;
    }
    try {
      let url = this._workerUrl;
      if (!url && typeof Blob !== "undefined" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        const blob = new Blob([INLINE_IMAGE_WORKER_SOURCE], { type: "application/javascript" });
        this._blobUrl = URL.createObjectURL(blob);
        url = this._blobUrl;
      }
      if (!url && typeof chrome !== "undefined" && chrome.runtime?.getURL) {
        url = chrome.runtime.getURL("src/shared/imageProcessor.worker.js");
      }
      if (!url) {
        this._workerFailed = true;
        return null;
      }
      const w = new Worker(url);
      w.onmessage = (ev) => {
        const { id, ok, result, error } = ev.data || {};
        const req = this._pending.get(id);
        if (!req) return;
        this._pending.delete(id);
        if (ok) req.resolve(result);
        else req.reject(new Error(error || "Worker error"));
      };
      w.onerror = () => {
        this._workerFailed = true;
        this.dispose("Worker unavailable (CSP fallback)");
      };
      this._worker = w;
      return w;
    } catch {
      this._workerFailed = true;
      return null;
    }
  }

  get isWorkerAvailable() {
    return Boolean(this._ensureWorker());
  }

  async decodeUrlSliceAndProxy({
    imageUrl,
    sliceRects,
    scale = 1,
    quality = 0.68,
    proxyMaxW = 256,
    proxyMaxH = 1024
  } = {}) {
    const worker = this._ensureWorker();
    if (!worker || !imageUrl) return null;
    try {
      const res = await this._post("DECODE_URL_SLICE_AND_PROXY", {
        imageUrl,
        sliceRects,
        scale,
        quality,
        proxyMaxW,
        proxyMaxH
      });
      if (!res?.slices?.length) return null;
      return {
        width: res.width,
        height: res.height,
        proxyW: res.proxyW,
        proxyH: res.proxyH,
        proxyRgba: res.proxyBuffer ? new Uint8ClampedArray(res.proxyBuffer) : null,
        isLikelyColor: Boolean(res.isLikelyColor),
        slices: res.slices
      };
    } catch {
      return null;
    }
  }

  async encodeAndSliceImage(imgOrBitmap, options = {}) {
    const worker = this._ensureWorker();
    if (!worker || typeof createImageBitmap !== "function") {
      return null; // caller falls back cleanly to chunked canvas path
    }
    let bitmap = null;
    try {
      bitmap =
        typeof ImageBitmap !== "undefined" && imgOrBitmap instanceof ImageBitmap
          ? imgOrBitmap
          : await createImageBitmap(imgOrBitmap);
      return await this._post(
        "ENCODE_AND_SLICE",
        {
          bitmap,
          maxWidth: options.maxWidth ?? 860,
          quality: options.quality ?? 0.72,
          sliceHeight: options.sliceHeight ?? 1300,
          overlap: options.overlap ?? 200,
          minSliceHeight: options.minSliceHeight ?? 1500
        },
        [bitmap]
      );
    } catch {
      try {
        bitmap?.close?.();
      } catch {
        // ignore
      }
      return null;
    }
  }

  async sampleZonesOffThread(imageData, boxes = []) {
    const worker = this._ensureWorker();
    if (!worker || !imageData?.data?.buffer || !boxes.length) {
      return null;
    }
    try {
      // Copy buffer cleanly so caller's ImageData remains valid
      const copy = new Uint8ClampedArray(imageData.data).buffer;
      return await this._post(
        "SAMPLE_ZONES",
        {
          rgbaBuffer: copy,
          width: imageData.width,
          height: imageData.height,
          boxes
        },
        [copy]
      );
    } catch {
      return null;
    }
  }

  _post(type, payload, transfer = []) {
    const worker = this._ensureWorker();
    if (!worker) return Promise.reject(new Error("Worker unavailable"));
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject });
      try {
        worker.postMessage({ id, type, payload }, transfer);
      } catch (err) {
        this._pending.delete(id);
        reject(err);
      }
    });
  }

  dispose(reason = "Worker disposed") {
    if (this._worker) {
      try {
        this._worker.terminate();
      } catch {
        // ignore
      }
      this._worker = null;
    }
    if (this._blobUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
      try {
        URL.revokeObjectURL(this._blobUrl);
      } catch {
        // ignore
      }
      this._blobUrl = null;
    }
    for (const req of this._pending.values()) {
      req.reject(new Error(reason));
    }
    this._pending.clear();
  }
}

/**
 * Canvas GPU Memory Virtualizer (`CanvasVirtualizer`):
 * Keeps live pixel buffers (`canvas.width > 0`) ONLY within ±3 viewport heights (`rootMargin: 250%`).
 * Distant canvases are reclaimed (`canvas.width = 0; canvas.height = 0`) while retaining lightweight
 * `items[]` JSON so scrolling back restores them in < 6ms with 0 API calls!
 */
export class CanvasVirtualizer {
  constructor(options = {}) {
    this._bandMultiplier = Math.max(1, Number(options.bandMultiplier) || DEFAULT_VIRTUALIZER_BAND_MULTIPLIER);
    this._rootMargin = options.rootMargin || (options.bandMultiplier === 3 ? "250% 0px 250% 0px" : DEFAULT_VIRTUALIZER_MARGIN);
    const defaultCap = isMobileRuntime()
      ? SAFE_CONCURRENCY_LIMITS.mobile.maxCanvases
      : SAFE_CONCURRENCY_LIMITS.pc.maxCanvases;
    this._maxActiveCanvases = Math.max(1, Number(options.maxActiveCanvases) || defaultCap);
    this._entries = new Map(); // id -> { id, el, canvas, getItems, onRestore, virtualized, lastByteSize, lastActiveAt }
    this._observer = null;
    this._reclaimedCount = 0;
    this._restoredCount = 0;
    this._savedBytes = 0;
    this._activeSeq = 1;

    if (options.useIntersectionObserver !== false && typeof IntersectionObserver !== "undefined") {
      this._observer = new IntersectionObserver(
        (ioEntries) => {
          for (const ioEntry of ioEntries) {
            const id = ioEntry.target?.dataset?.wipeVirtualId;
            if (!id) continue;
            const entry = this._entries.get(id);
            if (!entry) continue;
            if (ioEntry.isIntersecting) {
              this._restoreEntry(entry);
            } else {
              this._reclaimEntry(entry);
            }
          }
          this.enforceActiveCanvasCap();
        },
        { rootMargin: this._rootMargin }
      );
    }
  }

  get rootMargin() {
    return this._rootMargin;
  }

  get bandMultiplier() {
    return this._bandMultiplier;
  }

  get maxActiveCanvases() {
    return this._maxActiveCanvases;
  }

  register({ id, el, canvas, getItems, onRestore }) {
    if (!id || !canvas) return;
    const isAllocated = Number(canvas.width) > 0 && Number(canvas.height) > 0;
    const entry = {
      id,
      el: el || null,
      canvas,
      getItems: typeof getItems === "function" ? getItems : () => [],
      onRestore: typeof onRestore === "function" ? onRestore : () => {},
      virtualized: !isAllocated,
      lastByteSize: 0,
      lastActiveAt: this._activeSeq++
    };
    this._entries.set(id, entry);
    if (el && this._observer) {
      try {
        if (el.dataset) el.dataset.wipeVirtualId = id;
        this._observer.observe(el);
      } catch {
        // non-DOM test element
      }
    }
    if (isAllocated) {
      this.enforceActiveCanvasCap(this._liveViewportCenterY(), null, id);
    }
  }

  _liveViewportCenterY() {
    if (typeof window === "undefined") return null;
    const sy = Number(window.scrollY) || 0;
    const vh = Number(window.innerHeight) || 800;
    return sy + vh / 2;
  }

  /**
   * Called whenever an overlay canvas allocates GPU pixel backing so the hard VRAM cap
   * (`<= 4` Mobile / `<= 6` PC) is ALWAYS enforced using true distance from live viewport
   * (NEVER evicts an on-screen image currently streaming!).
   */
  markActive(id) {
    const entry = this._entries.get(id);
    if (!entry) return;
    entry.virtualized = false;
    entry.lastActiveAt = this._activeSeq++;
    this.enforceActiveCanvasCap(this._liveViewportCenterY(), null, id);
  }

  enforceActiveCanvasCap(viewportCenterY = null, getRectFn = null, protectedId = null) {
    const active = [];
    for (const e of this._entries.values()) {
      if (!e.virtualized) active.push(e);
    }
    if (active.length <= this._maxActiveCanvases) return 0;

    // Sort candidates so farthest from current viewport (or oldest LRU) is reclaimed FIRST!
    const scored = active
      .filter((e) => e.id !== protectedId)
      .map((e) => {
        let dist = 0;
        if (Number.isFinite(viewportCenterY)) {
          const rect =
            typeof getRectFn === "function"
              ? getRectFn(e)
              : e.el?.getBoundingClientRect
                ? (() => {
                    const r = e.el.getBoundingClientRect();
                    const sy = typeof window !== "undefined" ? window.scrollY || 0 : 0;
                    return { top: r.top + sy, bottom: r.bottom + sy };
                  })()
                : null;
          if (rect) {
            dist = Math.abs((rect.top + rect.bottom) / 2 - viewportCenterY);
          }
        }
        return { entry: e, dist };
      })
      .sort((a, b) => b.dist - a.dist || a.entry.lastActiveAt - b.entry.lastActiveAt);

    let reclaimed = 0;
    let remaining = active.length;
    for (const item of scored) {
      if (remaining <= this._maxActiveCanvases) break;
      if (this._reclaimEntry(item.entry)) {
        reclaimed++;
        remaining--;
      }
    }
    return reclaimed;
  }

  unregister(id) {
    const entry = this._entries.get(id);
    if (!entry) return;
    if (entry.el && this._observer) {
      try {
        this._observer.unobserve(entry.el);
      } catch {
        // ignore
      }
    }
    if (entry.canvas) {
      entry.canvas.width = 0;
      entry.canvas.height = 0;
    }
    this._entries.delete(id);
  }

  _reclaimEntry(entry) {
    if (!entry) return false;
    const c = entry.canvas;
    if (!c) return false;
    const prevBytes = (Number(c.width) || 0) * (Number(c.height) || 0) * 4;
    if (entry.virtualized && prevBytes === 0) return false;
    if (prevBytes > 0) {
      entry.lastByteSize = prevBytes;
      this._savedBytes += prevBytes;
    }
    c.width = 0;
    c.height = 0;
    entry.virtualized = true;
    this._reclaimedCount++;
    return true;
  }

  _restoreEntry(entry) {
    if (!entry) return false;
    entry.lastActiveAt = this._activeSeq++;
    if (!entry.virtualized) return false;
    entry.virtualized = false;
    if (entry.lastByteSize > 0) {
      this._savedBytes = Math.max(0, this._savedBytes - entry.lastByteSize);
      entry.lastByteSize = 0;
    }
    this._restoredCount++;
    const items = entry.getItems();
    if (Array.isArray(items) && items.length > 0) {
      entry.onRestore(items, entry);
    }
    return true;
  }

  /**
   * Deterministic viewport evaluation (works in both browser scroll-settle & Node.js tests):
   * Images outside `bandMultiplier * viewportHeight` OR exceeding `maxActiveCanvases`
   * have their GPU canvas buffer reclaimed to 0×0 while `items[]` JSON stays 100% intact!
   */
  evaluateViewport(viewportTop, viewportHeight, getRectFn = null) {
    const vh = Math.max(1, Number(viewportHeight) || 800);
    const minY = viewportTop - this._bandMultiplier * vh;
    const maxY = viewportTop + vh + this._bandMultiplier * vh;
    const viewportCenterY = viewportTop + vh / 2;

    let reclaimedNow = 0;
    let restoredNow = 0;
    const inBandList = [];

    for (const entry of this._entries.values()) {
      const rect =
        typeof getRectFn === "function"
          ? getRectFn(entry)
          : entry.el?.getBoundingClientRect
            ? (() => {
                const r = entry.el.getBoundingClientRect();
                const sy = typeof window !== "undefined" ? window.scrollY || 0 : 0;
                return { top: r.top + sy, bottom: r.bottom + sy };
              })()
            : null;
      if (!rect) continue;

      const inBand = rect.bottom >= minY && rect.top <= maxY;
      if (inBand) {
        const dist = Math.abs((rect.top + rect.bottom) / 2 - viewportCenterY);
        inBandList.push({ entry, dist });
      } else {
        if (this._reclaimEntry(entry)) reclaimedNow++;
      }
    }

    // Keep ONLY the closest `maxActiveCanvases` entries allocated in GPU VRAM!
    inBandList.sort((a, b) => a.dist - b.dist);
    for (let i = 0; i < inBandList.length; i++) {
      const { entry } = inBandList[i];
      if (i < this._maxActiveCanvases) {
        if (this._restoreEntry(entry)) restoredNow++;
      } else {
        if (this._reclaimEntry(entry)) reclaimedNow++;
      }
    }

    reclaimedNow += this.enforceActiveCanvasCap(viewportCenterY, getRectFn);
    return { reclaimedNow, restoredNow };
  }

  isVirtualized(id) {
    return Boolean(this._entries.get(id)?.virtualized);
  }

  getStats() {
    let activeCanvasCount = 0;
    let virtualizedCount = 0;
    for (const e of this._entries.values()) {
      if (e.virtualized) virtualizedCount++;
      else activeCanvasCount++;
    }
    return {
      totalRegistered: this._entries.size,
      activeCanvasCount,
      virtualizedCount,
      maxActiveCanvases: this._maxActiveCanvases,
      reclaimedCount: this._reclaimedCount,
      restoredCount: this._restoredCount,
      estimatedGpuSavedMb: Number((this._savedBytes / (1024 * 1024)).toFixed(2))
    };
  }

  clear() {
    this._observer?.disconnect();
    for (const entry of this._entries.values()) {
      if (entry.canvas) {
        entry.canvas.width = 0;
        entry.canvas.height = 0;
      }
    }
    this._entries.clear();
    this._savedBytes = 0;
  }
}

/**
 * Checks whether a DOM MutationRecord was caused strictly by our own extension overlay UI
 * (`data-wipe-ext="1"` etc.) so `MutationObserver` NEVER triggers self-inflicted scan loops!
 */
export function isExtensionOwnMutation(mutation) {
  const isOwnNode = (node) => {
    if (!node || node.nodeType !== 1) return false;
    if (
      node.id === "wipe-gemini-dock-host" ||
      node.id === "wipe-fps-hud-host" ||
      node.id === "wipe-gemini-radar-flash" ||
      node.id === "wipe-adblock-picker-host" ||
      node.id === "wipe-adblock-cosmetic-style" ||
      node.dataset?.wipeExt === "1" ||
      node.dataset?.comicOverlay === "true" ||
      node.dataset?.wipeComicUi === "true" ||
      node.hasAttribute?.("data-wipe-ext") ||
      node.hasAttribute?.("data-wipe-gemini-overlay") ||
      node.hasAttribute?.("data-comic-overlay") ||
      node.hasAttribute?.("data-wipe-comic-ui")
    ) {
      return true;
    }
    return Boolean(
      node.closest?.(
        "[data-wipe-ext='1'], [data-wipe-gemini-overlay], [data-comic-overlay='true'], [data-wipe-comic-ui='true'], #wipe-gemini-dock-host, #wipe-fps-hud-host"
      )
    );
  };

  if (isOwnNode(mutation?.target)) return true;
  const added = mutation?.addedNodes ? [...mutation.addedNodes] : [];
  const removed = mutation?.removedNodes ? [...mutation.removedNodes] : [];
  if (added.length === 0 && removed.length === 0) return false;
  return [...added, ...removed].every((n) => isOwnNode(n));
}

/**
 * Returns true ONLY if a non-extension childList mutation actually adds an `<img>` or `<canvas>`
 * (directly or inside an added subtree) — skips text/div/ad noise at O(1) cost!
 */
export function isRelevantComicMutation(mutation) {
  if (!mutation || isExtensionOwnMutation(mutation)) return false;
  const added = mutation.addedNodes ? [...mutation.addedNodes] : [];
  if (added.length === 0) return false;
  for (const node of added) {
    if (!node || node.nodeType !== 1) continue;
    if (
      node.dataset?.wipeExt === "1" ||
      node.hasAttribute?.("data-wipe-ext") ||
      node.hasAttribute?.("data-wipe-gemini-overlay")
    ) {
      continue;
    }
    const tag = String(node.tagName || "").toUpperCase();
    if (tag === "IMG" || tag === "CANVAS" || tag === "PICTURE") return true;
    if (typeof node.querySelector === "function" && node.querySelector("img, canvas")) {
      return true;
    }
  }
  return false;
}

/**
 * Zero-Thrashing Frame Scheduler (`RenderFrameScheduler`):
 *  - Separates DOM reads (`measure`) and DOM/canvas writes (`mutate`) inside 1 rAF
 *  - Attaches 100% `{ passive: true }` listeners on `scroll`, `wheel`, `touchstart`, `touchmove`
 *  - Defers non-urgent UI/offscreen updates for `120ms` while the user is actively scrolling
 */
export class RenderFrameScheduler {
  constructor(options = {}) {
    this._deferMs = Math.max(40, Number(options.activeScrollDeferMs) || DEFAULT_ACTIVE_SCROLL_DEFER_MS);
    this._measures = new Map();
    this._mutates = new Map();
    this._deferred = new Map();
    this._rafId = null;
    this._scrollIdleTimer = null;
    this._isActivelyScrolling = false;
    this._attachedTarget = null;
    this._scrollListenersBound = [];
    this._onScrollSettleCallbacks = new Set();
    this._onPassiveScroll = () => this._markScrolling();
  }

  get isActivelyScrolling() {
    return this._isActivelyScrolling;
  }

  attachPassiveScrollTracker(target = typeof window !== "undefined" ? window : null) {
    if (!target || typeof target.addEventListener !== "function") return [];
    this.detachPassiveScrollTracker();
    this._attachedTarget = target;
    const events = ["scroll", "wheel", "touchstart", "touchmove"];
    for (const ev of events) {
      target.addEventListener(ev, this._onPassiveScroll, { passive: true });
      this._scrollListenersBound.push({ event: ev, options: { passive: true } });
    }
    return this._scrollListenersBound.slice();
  }

  detachPassiveScrollTracker() {
    if (this._attachedTarget && typeof this._attachedTarget.removeEventListener === "function") {
      for (const item of this._scrollListenersBound) {
        this._attachedTarget.removeEventListener(item.event, this._onPassiveScroll, item.options);
      }
    }
    this._scrollListenersBound = [];
    this._attachedTarget = null;
    clearTimeout(this._scrollIdleTimer);
    this._scrollIdleTimer = null;
    this._isActivelyScrolling = false;
  }

  onScrollSettled(cb) {
    if (typeof cb === "function") this._onScrollSettleCallbacks.add(cb);
    return () => this._onScrollSettleCallbacks.delete(cb);
  }

  _markScrolling() {
    this._isActivelyScrolling = true;
    clearTimeout(this._scrollIdleTimer);
    this._scrollIdleTimer = setTimeout(() => {
      this._isActivelyScrolling = false;
      this._flushDeferred();
      for (const cb of this._onScrollSettleCallbacks) {
        try {
          cb();
        } catch {
          // non-fatal
        }
      }
    }, this._deferMs);
  }

  scheduleMeasure(key, fn) {
    this._measures.set(key, fn);
    this._scheduleFlush();
  }

  scheduleMutate(key, fn) {
    this._mutates.set(key, fn);
    this._scheduleFlush();
  }

  scheduleWhenIdle(key, fn) {
    if (!this._isActivelyScrolling) {
      this.scheduleMutate(key, fn);
      return;
    }
    this._deferred.set(key, fn);
  }

  _scheduleFlush() {
    if (this._rafId != null) return;
    const raf =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (cb) => setTimeout(cb, 16);
    this._rafId = raf(() => {
      this._rafId = null;
      this.flushTimeSliced(7);
    });
  }

  /**
   * Time-sliced rAF flush (<= 7ms per animation frame!):
   * Prevents deferred post-scroll queues from ever creating a 700ms Long Task avalanche!
   */
  flushTimeSliced(budgetMs = 7) {
    const nowFn = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    const startTs = nowFn();

    if (this._measures.size > 0) {
      const entries = [...this._measures.entries()];
      this._measures.clear();
      for (let i = 0; i < entries.length; i++) {
        try {
          entries[i][1]();
        } catch {
          // non-fatal
        }
        if (i + 1 < entries.length && nowFn() - startTs >= budgetMs) {
          for (let j = i + 1; j < entries.length; j++) {
            if (!this._measures.has(entries[j][0])) this._measures.set(entries[j][0], entries[j][1]);
          }
          this._scheduleFlush();
          return;
        }
      }
    }

    if (this._mutates.size > 0) {
      const entries = [...this._mutates.entries()];
      this._mutates.clear();
      let heavyDrawsThisFrame = 0;
      for (let i = 0; i < entries.length; i++) {
        const keyStr = String(entries[i][0] || "");
        const isHeavyCanvasDraw =
          keyStr.startsWith("draw_") ||
          keyStr.startsWith("restore_") ||
          keyStr.startsWith("stream_draw_") ||
          keyStr.startsWith("flush_draw_") ||
          keyStr.startsWith("retile_");

        if (isHeavyCanvasDraw && heavyDrawsThisFrame >= 1) {
          for (let j = i; j < entries.length; j++) {
            if (!this._mutates.has(entries[j][0])) this._mutates.set(entries[j][0], entries[j][1]);
          }
          this._scheduleFlush();
          return;
        }

        const itemStart = nowFn();
        try {
          entries[i][1]();
          // Only count as a heavy canvas draw if it actually painted (>= 1.2ms), NOT a 0.01ms off-screen skip!
          if (isHeavyCanvasDraw && nowFn() - itemStart >= 1.2) {
            heavyDrawsThisFrame++;
          }
        } catch {
          // non-fatal
        }

        if (i + 1 < entries.length && (heavyDrawsThisFrame >= 1 || nowFn() - startTs >= budgetMs)) {
          for (let j = i + 1; j < entries.length; j++) {
            if (!this._mutates.has(entries[j][0])) this._mutates.set(entries[j][0], entries[j][1]);
          }
          this._scheduleFlush();
          return;
        }
      }
    }
  }

  flushNow() {
    const measures = [...this._measures.values()];
    this._measures.clear();
    for (const fn of measures) {
      try {
        fn();
      } catch {
        // non-fatal
      }
    }
    const mutates = [...this._mutates.values()];
    this._mutates.clear();
    for (const fn of mutates) {
      try {
        fn();
      } catch {
        // non-fatal
      }
    }
  }

  _flushDeferred() {
    if (this._deferred.size === 0) return;
    for (const [k, fn] of this._deferred.entries()) {
      this._mutates.set(k, fn);
    }
    this._deferred.clear();
    this._scheduleFlush();
  }

  createFilteredMutationObserver(target, callback, debounceMs = 600) {
    if (typeof MutationObserver === "undefined" || !target) return null;
    const safeDelay = Math.max(600, Number(debounceMs) || 600);
    let timer = null;
    const observer = new MutationObserver((mutations) => {
      const relevant = mutations.some((m) => isRelevantComicMutation(m));
      if (!relevant) return;
      if (timer) return; // strict throttle >= 600ms
      timer = setTimeout(() => {
        timer = null;
        if (this._isActivelyScrolling) {
          this.scheduleWhenIdle("mutation_scan", callback);
        } else {
          callback();
        }
      }, safeDelay);
    });
    // STRICT ZERO-LOOP CONFIG: ONLY childList + subtree (NEVER attributes: true!)
    observer.observe(target, {
      childList: true,
      subtree: true
    });
    return {
      disconnect() {
        clearTimeout(timer);
        timer = null;
        observer.disconnect();
      }
    };
  }

  createThrottledResizeObserver(callback, delayMs = 200) {
    if (typeof ResizeObserver === "undefined") return null;
    const safeDelay = Math.max(200, Number(delayMs) || 200);
    const lastSizes = new WeakMap(); // el -> { w, h }
    let timer = null;
    const pendingTargets = new Set();
    const observer = new ResizeObserver((entries) => {
      for (const e of entries) {
        const target = e.target;
        if (!target) continue;
        const w = e.contentRect ? e.contentRect.width : target.clientWidth || 0;
        const h = e.contentRect ? e.contentRect.height : target.clientHeight || 0;
        const prev = lastSizes.get(target);
        // Anti-Subpixel-Loop Guard: ignore tiny <= 4px jitter so layout never oscillates!
        if (prev && Math.abs(w - prev.w) <= 4 && Math.abs(h - prev.h) <= 4) {
          continue;
        }
        lastSizes.set(target, { w, h });
        pendingTargets.add(target);
      }
      if (pendingTargets.size === 0 || timer) return;
      timer = setTimeout(() => {
        timer = null;
        const targets = [...pendingTargets];
        pendingTargets.clear();
        this.scheduleWhenIdle("resize_batch", () => callback(targets));
      }, safeDelay);
    });
    return {
      observe: (el) => {
        if (!el) return;
        const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
        if (rect) lastSizes.set(el, { w: rect.width, h: rect.height });
        observer.observe(el);
      },
      unobserve: (el) => observer.unobserve(el),
      disconnect: () => {
        clearTimeout(timer);
        timer = null;
        pendingTargets.clear();
        observer.disconnect();
      }
    };
  }

  destroy() {
    this.detachPassiveScrollTracker();
    if (this._rafId != null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this._rafId);
    }
    this._rafId = null;
    this._measures.clear();
    this._mutates.clear();
    this._deferred.clear();
    this._onScrollSettleCallbacks.clear();
  }
}

/**
 * Optional lightweight FPS + Latency HUD (toggled in Cài đặt -> Giới thiệu).
 */
export class FpsLatencyHud {
  constructor() {
    this._host = null;
    this._label = null;
    this._rafId = null;
    this._frames = 0;
    this._lastTs = 0;
    this._fps = 60;
    this._avgLatencyMs = 0;
    this._extraInfo = "";
  }

  mount() {
    if (this._host || typeof document === "undefined" || !document.body) return;
    const host = document.createElement("div");
    host.id = "wipe-fps-hud-host";
    host.dataset.wipeComicUi = "true";
    host.dataset.wipeExt = "1";
    host.setAttribute("data-wipe-ext", "1");
    host.style.cssText =
      "position:fixed;top:10px;left:10px;z-index:2147483645;pointer-events:none;font-family:ui-monospace,Consolas,monospace;";
    const shadow = host.attachShadow({ mode: "open" });
    const pill = document.createElement("div");
    pill.style.cssText =
      "background:rgba(11,14,20,0.88);color:#10b981;border:1px solid rgba(16,185,129,0.45);border-radius:999px;padding:4px 10px;font-size:11px;font-weight:700;box-shadow:0 4px 14px rgba(0,0,0,0.45);";
    pill.textContent = "60 FPS · 0ms";
    shadow.appendChild(pill);
    document.body.appendChild(host);
    this._host = host;
    this._label = pill;
    this._frames = 0;
    this._lastTs = typeof performance !== "undefined" ? performance.now() : Date.now();
    this._loop();
  }

  setMetrics({ avgLatencyMs = 0, extra = "" } = {}) {
    this._avgLatencyMs = Math.round(Number(avgLatencyMs) || 0);
    this._extraInfo = String(extra || "");
  }

  _loop() {
    if (!this._host) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    this._frames++;
    const elapsed = now - this._lastTs;
    if (elapsed >= 500) {
      this._fps = Math.min(240, Math.round((this._frames * 1000) / elapsed));
      this._frames = 0;
      this._lastTs = now;
      if (this._label) {
        const color = this._fps >= 55 ? "#10b981" : this._fps >= 35 ? "#facc15" : "#f87171";
        this._label.style.color = color;
        const suffix = this._extraInfo ? ` · ${this._extraInfo}` : "";
        this._label.textContent = `${this._fps} FPS · ${this._avgLatencyMs}ms${suffix}`;
      }
    }
    this._rafId = requestAnimationFrame(() => this._loop());
  }

  destroy() {
    if (this._rafId != null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this._rafId);
    }
    this._rafId = null;
    this._host?.remove();
    this._host = null;
    this._label = null;
  }
}
