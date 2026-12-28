import { getComicFontFamily } from "../shared/constants.js";
import { RollingContextBuffer } from "../shared/batching.js";
import { PriorityConcurrencyQueue } from "../shared/queue.js";
import { computeAdaptiveConcurrency } from "../shared/key-pool.js";
import {
  runtimeBridge,
  sendMessageSafe,
  streamComicSliceWithRecovery,
  isContextInvalidatedError,
  CONTEXT_INVALIDATED_MESSAGE
} from "../shared/runtime-bridge.js";
import { mergeSliceResults, remapBoxFromSlice, computeIoU } from "../shared/slicing.js";
import { getPaintedImageRect } from "../shared/geometry.js";
import {
  expandBoxPixels,
  sampleCleanBackgroundRgb,
  buildBubbleWipePatch,
  buildEdgeInterpolatedPatch
} from "../shared/inpainting.js";
import {
  fitTextToBox,
  rgbToHex,
  pickReadableTextColor
} from "../shared/typesetting.js";
import { deriveSeriesId } from "../shared/hash.js";
import {
  resolveImageSource,
  eagerActivateLazyImage,
  acquireUntaintedImage,
  buildCompressedSlices
} from "./image-fetcher.js";

const OVERLAY_HOST_ATTR = "data-wipe-overlay-host";
let fontsInjected = false;

/**
 * Registers bundled offline Vietnamese manga fonts (`WipeNunito` & `WipeMali`)
 * from extension `assets/fonts/*.woff2` so <canvas> typesetting works on any site.
 */
function ensureMangaFontsLoaded() {
  if (fontsInjected || typeof document === "undefined" || !chrome?.runtime?.getURL) return;
  fontsInjected = true;
  try {
    const url = (name) => chrome.runtime.getURL(`assets/fonts/${name}`);
    const style = document.createElement("style");
    style.id = "wipe-gemini-manga-fonts";
    style.textContent = `
      @font-face {
        font-family: 'WipeNunito';
        font-style: normal;
        font-weight: 700;
        font-display: swap;
        src: url('${url("nunito-700-vi.woff2")}') format('woff2');
        unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+1EA0-1EF9, U+20AB;
      }
      @font-face {
        font-family: 'WipeNunito';
        font-style: normal;
        font-weight: 700;
        font-display: swap;
        src: url('${url("nunito-700-latin.woff2")}') format('woff2');
      }
      @font-face {
        font-family: 'WipeNunito';
        font-style: italic;
        font-weight: 700;
        font-display: swap;
        src: url('${url("nunito-700i-vi.woff2")}') format('woff2');
        unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+1EA0-1EF9, U+20AB;
      }
      @font-face {
        font-family: 'WipeNunito';
        font-style: italic;
        font-weight: 700;
        font-display: swap;
        src: url('${url("nunito-700i-latin.woff2")}') format('woff2');
      }
      @font-face {
        font-family: 'WipeMali';
        font-style: normal;
        font-weight: 700;
        font-display: swap;
        src: url('${url("mali-700-vi.woff2")}') format('woff2');
        unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+1EA0-1EF9, U+20AB;
      }
      @font-face {
        font-family: 'WipeMali';
        font-style: normal;
        font-weight: 700;
        font-display: swap;
        src: url('${url("mali-700-latin.woff2")}') format('woff2');
      }
    `;
    (document.head || document.documentElement).appendChild(style);
    document.fonts?.load?.("700 16px WipeNunito").catch(() => {});
    document.fonts?.load?.("italic 700 16px WipeNunito").catch(() => {});
    document.fonts?.load?.("700 16px WipeMali").catch(() => {});
  } catch {
    // Non-fatal
  }
}

export class ComicVisionEngine {
  constructor(getSettings, onProgress) {
    this._getSettings = getSettings;
    this._onProgress = typeof onProgress === "function" ? onProgress : () => {};
    this._enabled = false;
    this._peeking = false;
    this._overlayModeOverride = null;
    this._seriesId = deriveSeriesId(location.href);
    this._contextBuffer = new RollingContextBuffer(10);
    this._chapterQueue = new PriorityConcurrencyQueue({
      concurrency: 2,
      staggerMs: 250,
      jobTimeoutMs: 45000,
      onIdle: () => this._onChapterQueueIdle()
    });
    this._mutationObserver = null;
    this._mutationTimer = null;
    this._resizeObserver = null;
    this._scrollReprioTimer = null;
    this._records = new Map(); // element -> record
    this._recordOrder = []; // DOM scan order
    this._waitingForLoad = new WeakSet(); // lazy images waiting for `load` event
    this._modifiedContainers = new Map(); // container -> original inline position
    this._activePorts = new Map(); // element -> Set<Port>
    this._autoSweepDone = false;
    this._contextInvalidated = false;
    this._baseConcurrency = 2;
    this._stats = { total: 0, translated: 0, loading: 0, errors: 0, streaming: false, contextInvalidated: false };
  }

  get enabled() {
    return this._enabled;
  }

  get seriesId() {
    return this._seriesId;
  }

  get stats() {
    return { ...this._stats };
  }

  async start() {
    ensureMangaFontsLoaded();
    const settings = await this._getSettings();
    const keyCount = (settings.apiKeys || []).filter(Boolean).length;
    this._baseConcurrency = computeAdaptiveConcurrency(keyCount, settings.concurrency);
    this._chapterQueue.setConcurrency(this._baseConcurrency);
    this._autoSweepDone = false;
    this._contextInvalidated = false;

    if (this._enabled) {
      await this.scanPage();
      return;
    }
    this._enabled = true;
    this._seriesId = deriveSeriesId(location.href);
    runtimeBridge.startKeepAlive();

    this._resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const rec = this._records.get(entry.target);
        if (rec) {
          this._positionOverlay(rec);
          if (rec.blocks?.length) this._renderAllBlocks(rec);
        } else {
          // Container resized -> sync any child records inside it
          for (const r of this._records.values()) {
            if (r.container === entry.target) {
              this._positionOverlay(r);
              if (r.blocks?.length) this._renderAllBlocks(r);
            }
          }
        }
      }
    });

    this._mutationObserver = new MutationObserver(() => {
      clearTimeout(this._mutationTimer);
      this._mutationTimer = setTimeout(() => {
        if (this._enabled) this.scanPage();
      }, 260);
    });
    this._mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "data-src", "data-original", "srcset"]
    });

    // Scroll listener ONLY reprioritizes the chapter scheduler — NEVER moves DOM overlays!
    window.addEventListener("scroll", this._onScrollReprioritize, { passive: true });
    window.addEventListener("resize", this._onResize, { passive: true });

    await this.scanPage();
  }

  stop({ removeOverlays = true } = {}) {
    const wasEnabled = this._enabled;
    this._enabled = false;
    if (wasEnabled) runtimeBridge.stopKeepAlive();
    this._mutationObserver?.disconnect();
    this._mutationObserver = null;
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    window.removeEventListener("scroll", this._onScrollReprioritize);
    window.removeEventListener("resize", this._onResize);
    clearTimeout(this._mutationTimer);
    clearTimeout(this._scrollReprioTimer);

    this._chapterQueue.clear("Comic mode stopped");

    for (const [el, ports] of this._activePorts.entries()) {
      for (const p of ports) {
        try { p.disconnect(); } catch { /* ignore */ }
      }
      this._activePorts.delete(el);
    }

    if (removeOverlays) {
      for (const rec of this._records.values()) {
        rec.host?.remove();
        rec.sourceCleanup?.();
        rec.sampleCanvas = null;
        rec.sampleCtx = null;
      }
      this._records.clear();
      this._recordOrder = [];

      // Restore any container whose inline position we changed from static -> relative
      for (const [container, origPos] of this._modifiedContainers.entries()) {
        if (container?.isConnected) container.style.position = origPos;
      }
      this._modifiedContainers.clear();

      this._stats = { total: 0, translated: 0, loading: 0, errors: 0, streaming: false };
      this._emitStats();
    }
  }

  resetForSpaNavigation() {
    this._seriesId = deriveSeriesId(location.href);
    this._contextBuffer.reset();
    const wasEnabled = this._enabled;
    this.stop({ removeOverlays: true });
    if (wasEnabled) this.start();
  }

  setPeeking(peeking) {
    this._peeking = Boolean(peeking);
    for (const rec of this._records.values()) {
      if (rec.canvas) rec.canvas.style.opacity = this._peeking ? "0" : "1";
      if (rec.badge) rec.badge.style.opacity = this._peeking ? "0.18" : "";
    }
  }

  async setOverlayMode(mode) {
    this._overlayModeOverride = mode;
    await this.rerenderAll();
  }

  async rerenderAll() {
    const settings = await this._getSettings();
    for (const rec of this._records.values()) {
      if (rec.blocks && rec.blocks.length > 0) {
        this._renderAllBlocks(rec, settings);
      }
    }
  }

  async retranslateCurrentVisible() {
    const target = this._findBestVisibleRecord();
    if (!target) return false;
    this._enqueueRecord(target, { bypassCache: true, forcePriority: 0 });
    return true;
  }

  /**
   * Retries every failed or still-idle image in the chapter (triggered by Dock button or Auto-Sweep).
   */
  retryFailedImages({ slowSweep = false } = {}) {
    if (this._contextInvalidated) return 0;
    const candidates = [];
    for (const rec of this._records.values()) {
      if (!rec.el.isConnected) continue;
      if (rec.status === "error" || rec.status === "idle") {
        if (rec.lastErrorCode === "CONTEXT_INVALIDATED" || rec.lastErrorCode === "NO_API_KEYS") continue;
        candidates.push(rec);
      }
    }
    if (candidates.length === 0) return 0;

    if (slowSweep) {
      this._chapterQueue.setConcurrency(1);
    } else {
      this._chapterQueue.setConcurrency(this._baseConcurrency);
      this._autoSweepDone = false;
    }

    for (const rec of candidates) {
      rec.status = "idle";
      this._enqueueRecord(rec, { bypassCache: false });
    }
    this._recomputeStats();
    return candidates.length;
  }

  _onChapterQueueIdle() {
    if (!this._enabled || this._contextInvalidated) return;
    // After first full pass reaches end of chapter, automatically sweep transient failures at concurrency=1
    if (!this._autoSweepDone) {
      const hasRetryableErrors = [...this._records.values()].some(
        (r) =>
          r.el.isConnected &&
          r.status === "error" &&
          r.lastErrorCode !== "CONTEXT_INVALIDATED" &&
          r.lastErrorCode !== "NO_API_KEYS"
      );
      if (hasRetryableErrors) {
        this._autoSweepDone = true;
        this.retryFailedImages({ slowSweep: true });
        return;
      }
    } else {
      // Restore normal concurrency once auto-sweep finishes
      this._chapterQueue.setConcurrency(this._baseConcurrency);
    }
    this._recomputeStats();
  }

  async translateSpecificImageUrl(srcUrl) {
    ensureMangaFontsLoaded();
    if (!this._resizeObserver) {
      this._resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const r = this._records.get(entry.target);
          if (r) {
            this._positionOverlay(r);
            if (r.blocks?.length) this._renderAllBlocks(r);
          }
        }
      });
      window.addEventListener("resize", this._onResize, { passive: true });
    }

    const imgs = [...document.querySelectorAll("img")];
    let el = imgs.find((i) => i.currentSrc === srcUrl || i.src === srcUrl || resolveImageSource(i) === srcUrl);
    if (!el && srcUrl.length >= 24) {
      el = imgs.find((i) => (i.src || "").includes(srcUrl.slice(-32)));
    }
    if (!el) return false;

    if (!this._records.has(el)) {
      this._registerElement(el);
    }
    const rec = this._records.get(el);
    if (!rec) return false;
    this._positionOverlay(rec);
    await this._translateRecord(rec, { bypassCache: true, priority: 0, standalone: true });
    return true;
  }

  /**
   * Throttled scroll hook ONLY reorders chapter queue priority when the user
   * jumps down/up the chapter — overlays are 100% DOM-locked with zero JS lag!
   */
  _onScrollReprioritize = () => {
    clearTimeout(this._scrollReprioTimer);
    this._scrollReprioTimer = setTimeout(() => {
      if (!this._enabled) return;
      this._reprioritizeFullChapter();
    }, 140);
  };

  _onResize = () => {
    for (const rec of this._records.values()) {
      this._positionOverlay(rec);
      if (rec.blocks?.length) this._renderAllBlocks(rec);
    }
  };

  _findBestVisibleRecord() {
    const vh = window.innerHeight || 800;
    const center = vh / 2;
    let best = null;
    let bestScore = -Infinity;

    for (const rec of this._records.values()) {
      const rect = rec.el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const visibleTop = Math.max(0, rect.top);
      const visibleBottom = Math.min(vh, rect.bottom);
      const visibleH = Math.max(0, visibleBottom - visibleTop);
      if (visibleH <= 0) continue;
      const distCenter = Math.abs((visibleTop + visibleBottom) / 2 - center);
      const score = visibleH - distCenter * 0.25;
      if (score > bestScore) {
        bestScore = score;
        best = rec;
      }
    }
    return best;
  }

  _isValidComicElement(el, minSize = 250) {
    if (!el || !el.isConnected) return false;
    if (el.closest?.(`[${OVERLAY_HOST_ATTR}]`) || el.id?.startsWith("wipe-gemini-")) return false;

    const rect = el.getBoundingClientRect();
    const natW = el.tagName === "CANVAS" ? el.width : el.naturalWidth || 0;
    const natH = el.tagName === "CANVAS" ? el.height : el.naturalHeight || 0;
    const effW = Math.max(rect.width, natW);
    const effH = Math.max(rect.height, natH);

    const hasLazy = Boolean(
      el.tagName === "IMG" &&
        (el.getAttribute?.("data-src") || el.getAttribute?.("data-original") || el.getAttribute?.("data-lazy-src"))
    );
    if (el.tagName === "CANVAS" && (natW < minSize || natH < minSize)) return false;
    if (effW < minSize || effH < minSize) {
      if (!hasLazy || (rect.width > 0 && rect.width < minSize) || (rect.height > 0 && rect.height < minSize)) {
        return false;
      }
    }

    if (rect.width > 0 && rect.height > 0) {
      const aspect = rect.width / rect.height;
      if (aspect > 4.2 && rect.height < 260) return false;
      if (rect.width < 120 || rect.height < 120) return false;
    }

    const src = resolveImageSource(el);
    if (!src) return false;
    if (!src.startsWith("blob:") && !src.startsWith("canvas:") && /(logo|icon|avatar|emoji|favicon|badge|banner[-_]?ad|button|sprite)/i.test(src)) {
      return false;
    }

    return true;
  }

  /**
   * Resolves the direct DOM parent container for 1:1 hardware-locked positioning.
   * Steps out of <picture> and sets `position: relative` only when `static`.
   */
  _resolveAnchorContainer(el) {
    let container = el.parentElement;
    if (container && container.tagName === "PICTURE") {
      container = container.parentElement;
    }
    if (!container || container === document.documentElement) {
      container = document.body;
    }
    const cs = window.getComputedStyle(container);
    if (cs.position === "static") {
      if (!this._modifiedContainers.has(container)) {
        this._modifiedContainers.set(container, container.style.position || "");
      }
      container.style.position = "relative";
    }
    return container;
  }

  async scanPage() {
    if (!this._enabled) return;
    const settings = await this._getSettings();
    const minSize = Math.max(120, Number(settings.minImageSize) || 250);
    const candidates = document.querySelectorAll("img, canvas");

    for (const el of candidates) {
      if (this._records.has(el)) {
        const rec = this._records.get(el);
        const latestUrl = resolveImageSource(el);
        if (latestUrl && latestUrl !== rec.imageUrl && rec.status !== "loading") {
          rec.imageUrl = latestUrl;
          rec.status = "idle";
          rec.blocks = [];
          rec.sampleCanvas = null;
          rec.sampleCtx = null;
          this._clearCanvas(rec);
          this._enqueueRecord(rec);
        }
        continue;
      }

      // If an <img> is still lazy-loading (naturalWidth === 0) with no resolved URL or tiny placeholder box,
      // place it in waitingForLoad instead of dropping it or stalling a worker slot!
      if (el.tagName === "IMG" && (!el.complete || el.naturalWidth === 0)) {
        eagerActivateLazyImage(el);
        const resolved = resolveImageSource(el);
        const rect = el.getBoundingClientRect();
        const maybeComicSlot =
          rect.width >= minSize ||
          rect.height >= minSize ||
          Boolean(el.getAttribute("data-src") || el.getAttribute("data-original") || el.getAttribute("data-lazy-src"));
        if ((!resolved || (!el.complete && !/^https?:\/\//i.test(resolved))) && maybeComicSlot) {
          if (!this._waitingForLoad.has(el)) {
            this._waitingForLoad.add(el);
            el.addEventListener(
              "load",
              () => {
                if (this._enabled) this.scanPage();
              },
              { once: true }
            );
          }
          continue;
        }
      }

      if (!this._isValidComicElement(el, minSize)) continue;
      const rec = this._registerElement(el);
      if (rec) {
        eagerActivateLazyImage(el);
        this._enqueueRecord(rec);
      }
    }

    this._reprioritizeFullChapter();
    this._recomputeStats();
  }

  _registerElement(el) {
    const imageUrl = resolveImageSource(el);
    if (!imageUrl) return null;

    const container = this._resolveAnchorContainer(el);
    const host = document.createElement("div");
    host.setAttribute(OVERLAY_HOST_ATTR, "1");
    // 1:1 DOM-locked absolute positioning inside the image's container — ZERO scroll lag!
    host.style.cssText =
      "position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:20;overflow:hidden;";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .wrap { position: relative; width: 100%; height: 100%; pointer-events: none; overflow: hidden; }
        canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; transition: opacity 0.14s ease; }
        .badge {
          position: absolute; top: 8px; right: 8px;
          display: inline-flex; align-items: center; gap: 5px;
          padding: 3px 9px; border-radius: 999px;
          font: 600 11px/1.25 'Be Vietnam Pro', system-ui, sans-serif;
          background: rgba(11, 20, 17, 0.84); color: #eef4f0;
          border: 1px solid rgba(16, 185, 129, 0.5);
          box-shadow: 0 2px 8px rgba(0,0,0,0.28);
          backdrop-filter: blur(4px);
          transition: opacity 0.2s ease;
          pointer-events: auto;
          cursor: default;
        }
        .badge.error { border-color: #f59e0b; color: #fcd34d; cursor: pointer; }
        .badge.done { opacity: 0; cursor: pointer; }
        .wrap:hover .badge.done { opacity: 0.92; }
        .spin {
          width: 9px; height: 9px; border-radius: 50%;
          border: 2px solid rgba(16,185,129,0.35);
          border-top-color: #10b981;
          animation: sp 0.7s linear infinite;
        }
        @keyframes sp { to { transform: rotate(360deg); } }
      </style>
      <div class="wrap">
        <canvas></canvas>
        <div class="badge" hidden></div>
      </div>
    `;

    const canvas = shadow.querySelector("canvas");
    const badge = shadow.querySelector(".badge");
    container.appendChild(host);

    const rec = {
      id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      order: this._recordOrder.length,
      el,
      container,
      host,
      shadow,
      canvas,
      badge,
      imageUrl,
      status: "idle", // idle | queued | loading | done | error
      blocks: [],
      isLikelyColor: false,
      sourceCache: null,
      sourceCleanup: null,
      sampleCanvas: null,
      sampleCtx: null,
      width: 0,
      height: 0,
      painted: null
    };

    badge.addEventListener("click", (e) => {
      e.stopPropagation();
      if (rec.status === "error" || rec.status === "done") {
        this._enqueueRecord(rec, { bypassCache: true, forcePriority: 0 });
      }
    });

    if (el.tagName === "IMG") {
      el.addEventListener("load", () => {
        this._positionOverlay(rec);
        if (rec.blocks?.length) this._renderAllBlocks(rec);
      });
    }

    this._records.set(el, rec);
    this._recordOrder.push(rec);
    this._positionOverlay(rec);
    this._resizeObserver?.observe(el);
    this._resizeObserver?.observe(container);
    return rec;
  }

  /**
   * Aligns overlay host and Retina canvas 1:1 with the element's exact painted
   * image rectangle (compensating for object-fit: contain/cover/scale-down, padding & borders).
   */
  _positionOverlay(rec) {
    if (!rec.el.isConnected || !rec.container?.isConnected) {
      rec.host?.remove();
      return;
    }

    const painted = getPaintedImageRect(rec.el);
    rec.painted = painted;

    if (painted.renderedWidth <= 1 || painted.renderedHeight <= 1) {
      rec.host.style.display = "none";
      return;
    }

    const cRect = rec.container.getBoundingClientRect();
    const cStyle = window.getComputedStyle(rec.container);
    const cOriginX = cRect.left + (parseFloat(cStyle.borderLeftWidth) || 0);
    const cOriginY = cRect.top + (parseFloat(cStyle.borderTopWidth) || 0);

    const baseLeft = painted.rect.left - cOriginX + rec.container.scrollLeft;
    const baseTop = painted.rect.top - cOriginY + rec.container.scrollTop;

    rec.host.style.display = "block";

    if (painted.clipped) {
      // Clip host to content box and offset inner canvas to exact painted coordinates
      rec.host.style.left = `${baseLeft + painted.contentX}px`;
      rec.host.style.top = `${baseTop + painted.contentY}px`;
      rec.host.style.width = `${painted.contentWidth}px`;
      rec.host.style.height = `${painted.contentHeight}px`;

      rec.canvas.style.left = `${painted.offsetX - painted.contentX}px`;
      rec.canvas.style.top = `${painted.offsetY - painted.contentY}px`;
      rec.canvas.style.width = `${painted.renderedWidth}px`;
      rec.canvas.style.height = `${painted.renderedHeight}px`;
    } else {
      rec.host.style.left = `${baseLeft + painted.offsetX}px`;
      rec.host.style.top = `${baseTop + painted.offsetY}px`;
      rec.host.style.width = `${painted.renderedWidth}px`;
      rec.host.style.height = `${painted.renderedHeight}px`;

      rec.canvas.style.left = "0px";
      rec.canvas.style.top = "0px";
      rec.canvas.style.width = "100%";
      rec.canvas.style.height = "100%";
    }
  }

  _clearCanvas(rec) {
    const ctx = rec.canvas?.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, rec.canvas.width, rec.canvas.height);
  }

  _setBadge(rec, kind, text, title = "") {
    if (!rec.badge) return;
    rec.badge.hidden = !text;
    rec.badge.className = `badge ${kind || ""}`;
    rec.badge.title = title || text || "";
    rec.badge.textContent = "";
    if (kind === "loading") {
      const sp = document.createElement("span");
      sp.className = "spin";
      rec.badge.append(sp, document.createTextNode(text));
    } else {
      rec.badge.textContent = text;
    }
    rec.badge.style.opacity = this._peeking ? "0.18" : "";
  }

  _formatShortErrorBadge(err) {
    if (isContextInvalidatedError(err) || err?.code === "CONTEXT_INVALIDATED") {
      return "↻ Cần F5 trang";
    }
    const raw = String(err?.message || err || "Lỗi không xác định");
    const lower = raw.toLowerCase();
    if (err?.code === "JOB_TIMEOUT" || err?.code === "CHUNK_IDLE_TIMEOUT" || err?.name === "TimeoutError" || /hết thời gian chờ|timeout/.test(lower)) {
      return "↻ Hết thời gian chờ";
    }
    if (Number(err?.status) === 429 || /429|quota|rate limit|resource_exhausted/.test(lower)) {
      const secs = Math.max(5, Math.round((Number(err?.retryAfterMs) || 15000) / 1000));
      return `↻ Quá tải API (chờ ${secs}s)`;
    }
    if (Number(err?.status) === 404 || /404|model.*not.*found|no longer available/.test(lower)) {
      return "↻ Lỗi 404 model";
    }
    if (err?.code === "NO_API_KEYS" || /no_api_keys|chưa có.*api key/.test(lower)) {
      return "↻ Chưa có API Key";
    }
    if (/chưa tải xong|naturalwidth/.test(lower)) {
      return "↻ Ảnh chưa tải xong";
    }
    if (/could not establish connection|receiving end|port disconnected|sw_unreachable|mất kết nối/.test(lower)) {
      return "↻ Mất kết nối SW";
    }
    if (/failed to fetch|không đọc được|không thể tải|hotlink|cors|securityerror|blob/.test(lower)) {
      return "↻ Không đọc được ảnh";
    }
    return `↻ ${raw.slice(0, 30)}`;
  }

  /**
   * Full-Chapter Priority Calculation:
   * - Currently visible on screen -> Priority 0 (CRITICAL)
   * - Below viewport -> Priority 1..9999 ordered top-to-bottom until 100% chapter done
   * - Above viewport -> Priority 10000+ (processed right after below-viewport images)
   */
  _computeChapterPriority(rec) {
    const vh = window.innerHeight || 800;
    const rect = rec.el.getBoundingClientRect();
    const visible = rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < vh;
    if (visible) return 0;
    if (rect.top >= vh) return 1 + Math.min(9000, Math.round((rect.top - vh) / 40)) + rec.order * 0.001;
    return 10000 + Math.round(Math.abs(rect.bottom) / 40) + rec.order * 0.001;
  }

  _enqueueRecord(rec, { bypassCache = false, forcePriority = null } = {}) {
    if (!rec || (!this._enabled && !bypassCache)) return;
    if (!bypassCache && (rec.status === "done" || rec.status === "loading" || rec.status === "queued")) return;

    const prio = forcePriority !== null ? forcePriority : this._computeChapterPriority(rec);
    rec.status = "queued";
    this._recomputeStats();

    this._chapterQueue
      .enqueue({
        id: rec.id,
        priority: prio,
        run: (signal) => this._translateRecord(rec, { bypassCache, priority: prio, signal })
      })
      .catch((err) => {
        if (err?.name !== "AbortError") {
          console.warn("[Wipe Gemini] Queue item error:", err?.message || err);
        }
      });
  }

  _reprioritizeFullChapter() {
    for (const rec of this._records.values()) {
      if (!rec.el.isConnected) continue;
      if (rec.status === "queued") {
        const nextPrio = this._computeChapterPriority(rec);
        this._chapterQueue.reprioritize(rec.id, nextPrio);
      } else if (rec.status === "loading") {
        const ports = this._activePorts.get(rec.el);
        if (ports?.size) {
          const nextPrio = this._computeChapterPriority(rec);
          for (const p of ports) {
            try { p.postMessage({ type: "REPRIORITIZE", priority: nextPrio }); } catch { /* ignore */ }
          }
        }
      }
    }
  }

  _prepareSampleCanvas(rec) {
    if (!rec.sourceCache) return null;
    if (rec.sampleCtx) return rec.sampleCtx;
    try {
      const sc = document.createElement("canvas");
      const scale = Math.min(1, 1000 / Math.max(1, rec.width || 900));
      sc.width = Math.max(1, Math.round((rec.width || 900) * scale));
      sc.height = Math.max(1, Math.round((rec.height || 1200) * scale));
      const sctx = sc.getContext("2d", { willReadFrequently: true });
      sctx.drawImage(rec.sourceCache, 0, 0, sc.width, sc.height);
      rec.sampleCanvas = sc;
      rec.sampleCtx = sctx;
      return sctx;
    } catch {
      return null;
    }
  }

  _prepareOverlayCanvas(rec) {
    this._positionOverlay(rec);
    const painted = rec.painted || getPaintedImageRect(rec.el);
    const cssW = Math.max(1, Math.round(painted.renderedWidth || rec.width || 600));
    const cssH = Math.max(1, Math.round(painted.renderedHeight || rec.height || 800));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (rec.canvas.width !== targetW || rec.canvas.height !== targetH) {
      rec.canvas.width = targetW;
      rec.canvas.height = targetH;
    }
    rec.canvas.style.opacity = this._peeking ? "0" : "1";
    const ctx = rec.canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, cssW, cssH };
  }

  /**
   * Streams one compressed slice through fault-tolerant `runtimeBridge`
   * (auto SW wake-up, per-job short-lived Port, up to 2 Port attempts, automatic
   * non-streaming fallback on attempt 3, 45s hard timeout).
   */
  async _streamSliceWithBridge(rec, payload, onBubble, signal) {
    let activePort = null;
    const res = await streamComicSliceWithRecovery(payload, {
      signal,
      timeoutMs: 45000,
      onPortCreated: (port) => {
        activePort = port;
        if (!this._activePorts.has(rec.el)) this._activePorts.set(rec.el, new Set());
        this._activePorts.get(rec.el).add(port);
      },
      onStatus: (statusText) => {
        this._setBadge(rec, "loading", statusText);
      },
      onBubble
    });
    if (activePort) {
      this._activePorts.get(rec.el)?.delete(activePort);
    }
    return res?.blocks || [];
  }

  async _translateRecord(rec, { bypassCache = false, priority = 0, signal = null, standalone = false } = {}) {
    if (!rec) return;
    if (this._contextInvalidated) {
      rec.status = "error";
      rec.lastErrorCode = "CONTEXT_INVALIDATED";
      this._setBadge(rec, "error", "↻ Cần F5 trang", CONTEXT_INVALIDATED_MESSAGE);
      this._recomputeStats();
      return;
    }

    rec.status = "loading";
    rec.lastErrorCode = null;
    rec.blocks = [];
    this._recomputeStats();
    this._setBadge(rec, "loading", "⚡ Đang kết nối…");

    const settings = await this._getSettings();
    const imageUrl = resolveImageSource(rec.el) || rec.imageUrl;
    rec.imageUrl = imageUrl;

    try {
      // 1) Check IndexedDB cache first (0ms, 0 API call) via fault-tolerant bridge
      if (!bypassCache && !imageUrl.startsWith("canvas:")) {
        const cacheRes = await sendMessageSafe(
          {
            type: "COMIC_CACHE_GET",
            imageUrl,
            targetLang: settings.targetLang,
            comicStyle: settings.comicStyle,
            includeSfx: settings.includeSfx
          },
          { retries: 3, timeoutMs: 12000, signal }
        );
        if (cacheRes?.ok && cacheRes.hit && Array.isArray(cacheRes.blocks)) {
          try {
            const imgData = await acquireUntaintedImage(rec.el, imageUrl);
            rec.sourceCleanup?.();
            rec.sourceCache = imgData.source;
            rec.sourceCleanup = imgData.cleanup;
            rec.sampleCanvas = null;
            rec.sampleCtx = null;
            rec.width = imgData.width;
            rec.height = imgData.height;
          } catch {
            // Still render cached blocks using clean fallback fills
          }
          rec.blocks = cacheRes.blocks;
          rec.status = "done";
          this._renderAllBlocks(rec, settings);
          this._contextBuffer.pushLines(rec.blocks);
          this._setBadge(rec, "done", rec.blocks.length ? `⚡ Cache (${rec.blocks.length})` : "Không thoại");
          return;
        }
      }

      // 2) Acquire untainted image (Content-Script-First -> SW Fallback)
      const imgData = await acquireUntaintedImage(rec.el, imageUrl);
      rec.sourceCleanup?.();
      rec.sourceCache = imgData.source;
      rec.sourceCleanup = imgData.cleanup;
      rec.sampleCanvas = null;
      rec.sampleCtx = null;
      rec.width = imgData.width;
      rec.height = imgData.height;

      // 3) Smart Slice & fast <=250KB Grayscale/WebP compression (900px default)
      const { slices, isLikelyColor } = buildCompressedSlices(
        imgData.source,
        imgData.width,
        imgData.height,
        settings
      );
      rec.isLikelyColor = isLikelyColor;

      const { ctx, cssW, cssH } = this._prepareOverlayCanvas(rec);
      ctx.clearRect(0, 0, cssW, cssH);
      this._prepareSampleCanvas(rec);

      const seriesProfile = settings.seriesProfiles?.[this._seriesId] || null;
      const sliceResults = [];
      const liveRenderedBlocks = [];

      for (let i = 0; i < slices.length; i++) {
        if ((!this._enabled && !bypassCache && !standalone) || signal?.aborted) {
          throw Object.assign(new Error("Cancelled"), { name: "AbortError" });
        }
        const sliceObj = slices[i];
        const slicePrefix = slices.length > 1 ? `Lát ${i + 1}/${slices.length} · ` : "";
        this._setBadge(rec, "loading", `⚡ ${slicePrefix}Đang stream…`);

        const sliceBlocks = await this._streamSliceWithBridge(
          rec,
          {
            requestId: `${rec.id}_s${i}_${Date.now()}`,
            priority: this._computeChapterPriority(rec) ?? priority,
            base64Data: sliceObj.base64Data,
            mimeType: sliceObj.mimeType,
            sourceLang: settings.sourceLang,
            targetLang: settings.targetLang,
            comicStyle: settings.comicStyle,
            includeSfx: settings.includeSfx,
            contextText: this._contextBuffer.formatForPrompt(),
            seriesProfile
          },
          (rawBubble) => {
            const mappedBox = remapBoxFromSlice(rawBubble.box_2d, sliceObj.slice);
            const isDup = liveRenderedBlocks.some((prev) => computeIoU(prev.box_2d, mappedBox) >= 0.42);
            if (isDup) return;

            const mappedBubble = { ...rawBubble, box_2d: mappedBox };
            liveRenderedBlocks.push(mappedBubble);
            rec.blocks = liveRenderedBlocks.slice();

            const { ctx: liveCtx, cssW: lw, cssH: lh } = this._prepareOverlayCanvas(rec);
            this._drawSingleBlock(liveCtx, rec, mappedBubble, lw, lh, settings);
            this._setBadge(rec, "loading", `⚡ ${slicePrefix}${liveRenderedBlocks.length} thoại…`);
          },
          signal
        );

        // Free slice base64 immediately in Content Script too
        sliceObj.base64Data = null;

        sliceResults.push({ slice: sliceObj.slice, blocks: sliceBlocks });
        this._contextBuffer.pushLines(sliceBlocks);
      }

      // 4) Final seam-deduped merge & crisp full redraw
      const mergedBlocks =
        slices.length > 1
          ? mergeSliceResults(sliceResults)
          : liveRenderedBlocks.length > 0
            ? liveRenderedBlocks
            : sliceResults[0]?.blocks || [];
      rec.blocks = mergedBlocks;
      rec.status = "done";

      if (slices.length > 1 || mergedBlocks.length !== liveRenderedBlocks.length) {
        this._renderAllBlocks(rec, settings);
      }

      // 5) Persist full chapter page to IndexedDB for 0ms instant reload
      if (!imageUrl.startsWith("canvas:")) {
        sendMessageSafe(
          {
            type: "COMIC_CACHE_SET",
            imageUrl,
            targetLang: settings.targetLang,
            comicStyle: settings.comicStyle,
            includeSfx: settings.includeSfx,
            blocks: mergedBlocks,
            meta: { width: rec.width, height: rec.height, slices: slices.length }
          },
          { retries: 1, timeoutMs: 8000 }
        ).catch(() => {});
      }

      this._setBadge(rec, "done", mergedBlocks.length ? `✓ ${mergedBlocks.length} thoại` : "Không thoại");
    } catch (err) {
      if (isContextInvalidatedError(err) || err?.code === "CONTEXT_INVALIDATED") {
        this._contextInvalidated = true;
        rec.status = "error";
        rec.lastErrorCode = "CONTEXT_INVALIDATED";
        this._chapterQueue.clear(CONTEXT_INVALIDATED_MESSAGE);
        this._setBadge(rec, "error", "↻ Cần F5 trang", CONTEXT_INVALIDATED_MESSAGE);
      } else if (err?.name === "AbortError") {
        rec.status = "idle";
        this._setBadge(rec, "", "");
      } else {
        rec.status = "error";
        rec.lastErrorCode = err?.code || (err?.status ? `HTTP_${err.status}` : "ERR");
        const fullErr = String(err?.message || "Lỗi không xác định");
        this._setBadge(rec, "error", this._formatShortErrorBadge(err), `${fullErr} — Bấm để thử lại`);
      }
    } finally {
      this._recomputeStats();
    }
  }

  _resolveOverlayMode(rec, settings) {
    const mode = this._overlayModeOverride || settings?.overlayMode || "auto";
    if (mode !== "auto") return mode;
    return rec.isLikelyColor ? "classic" : "wipe";
  }

  async _renderAllBlocks(rec, settingsArg = null) {
    const settings = settingsArg || (await this._getSettings());
    const { ctx, cssW, cssH } = this._prepareOverlayCanvas(rec);
    ctx.clearRect(0, 0, cssW, cssH);
    const blocks = rec.blocks || [];
    if (blocks.length === 0) return;

    this._prepareSampleCanvas(rec);
    for (const block of blocks) {
      this._drawSingleBlock(ctx, rec, block, cssW, cssH, settings);
    }
  }

  /**
   * Smart Pixel-Aware Wiping + Pro Manga Balanced Typesetting for a single bubble.
   */
  _drawSingleBlock(ctx, rec, block, cssW, cssH, settings) {
    const [ymin, xmin, ymax, xmax] = block.box_2d;
    const bx = (xmin / 1000) * cssW;
    const by = (ymin / 1000) * cssH;
    const bw = Math.max(18, ((xmax - xmin) / 1000) * cssW);
    const bh = Math.max(16, ((ymax - ymin) / 1000) * cssH);

    const effectiveMode = this._resolveOverlayMode(rec, settings);
    const fontFamily = getComicFontFamily(settings.comicFont);
    const sampleCtx = rec.sampleCtx;
    const sampleW = rec.sampleCanvas?.width || 0;
    const sampleH = rec.sampleCanvas?.height || 0;

    // Compact subtitle pill mode
    if (effectiveMode === "subtitle") {
      this._drawSubtitleBlock(ctx, block.translated, bx, by, bw, bh, fontFamily);
      return;
    }

    // Type 1: Floating text / SFX over artwork / dark aura -> Edge-Color Patch Interpolation + thick strokeText!
    if (block.type === "floating" || block.type === "sfx") {
      const bgHex = this._applyEdgeInterpolatedWipe(ctx, sampleCtx, sampleW, sampleH, block.box_2d, cssW, cssH, block.bgColor);
      const textColor = pickReadableTextColor(bgHex, block.darkBg ? "#ffffff" : block.textColor);
      this._drawFloatingOrSfxText(ctx, block.translated, bx, by, bw, bh, fontFamily, textColor, bgHex);
      return;
    }

    // Type 2: Narration box -> clean interior rectangle matching sampled box color, preserving outer border
    if (block.type === "narration") {
      const bgHex = this._sampleNarrationBg(sampleCtx, sampleW, sampleH, block.box_2d, block.darkBg, block.bgColor);
      const textColor = pickReadableTextColor(bgHex, block.textColor);
      this._drawNarrationFill(ctx, bx, by, bw, bh, bgHex);
      this._drawProMangaText(ctx, block.translated, bx, by, bw, bh, fontFamily, textColor, "narration");
      return;
    }

    // Type 3: Speech / Thought bubble -> Bounded Flood-Fill / Contour-Safe Smart Wipe!
    let bgHex = block.bgColor || (block.darkBg ? "#111111" : "#ffffff");
    let wiped = false;

    if (sampleCtx && sampleW > 0 && sampleH > 0) {
      const result = this._applyBoundedBubbleWipe(ctx, sampleCtx, sampleW, sampleH, block.box_2d, cssW, cssH, block.darkBg, bgHex, effectiveMode);
      if (result) {
        bgHex = result.bgHex;
        wiped = result.wiped;
      }
    }

    if (!wiped) {
      this._drawSoftRoundedFill(ctx, bx, by, bw, bh, bgHex);
    }

    const textColor = pickReadableTextColor(bgHex, block.textColor);
    this._drawProMangaText(ctx, block.translated, bx, by, bw, bh, fontFamily, textColor, block.type);
  }

  _applyBoundedBubbleWipe(ctx, sampleCtx, sampleW, sampleH, box2d, cssW, cssH, darkBg, fallbackBgHex, effectiveMode) {
    try {
      // Safe +8% box expansion for complete letter erasure
      const { core, expanded } = expandBoxPixels(box2d, sampleW, sampleH, 0.08);
      // Larger local flood window (+22% capped at 44px) so flood-fill finds the full closed bubble wall
      const floodMarginX = Math.min(44, Math.max(10, Math.round(expanded.width * 0.22)));
      const floodMarginY = Math.min(44, Math.max(10, Math.round(expanded.height * 0.22)));
      const wx0 = Math.max(0, expanded.x0 - floodMarginX);
      const wy0 = Math.max(0, expanded.y0 - floodMarginY);
      const wx1 = Math.min(sampleW, expanded.x1 + floodMarginX);
      const wy1 = Math.min(sampleH, expanded.y1 + floodMarginY);
      const patchW = wx1 - wx0;
      const patchH = wy1 - wy0;

      if (patchW < 8 || patchH < 8 || patchW * patchH > 550000) return null;

      const srcImg = sampleCtx.getImageData(wx0, wy0, patchW, patchH);

      // In Classic mode (colored Manhwa/Webtoon), still sample clean interior bg color
      if (effectiveMode === "classic") {
        const rgb = sampleCleanBackgroundRgb(srcImg.data, patchW, patchH, darkBg, fallbackBgHex);
        const bgHex = rgbToHex(rgb.r, rgb.g, rgb.b);
        const sx = cssW / sampleW;
        const sy = cssH / sampleH;
        this._drawSoftRoundedFill(ctx, expanded.x0 * sx, expanded.y0 * sy, expanded.width * sx, expanded.height * sy, bgHex);
        return { bgHex, wiped: true };
      }

      const { outRgba, bgHex } = buildBubbleWipePatch({
        srcRgba: srcImg.data,
        patchW,
        patchH,
        coreLocal: {
          x0: expanded.x0 - wx0,
          y0: expanded.y0 - wy0,
          x1: expanded.x1 - wx0,
          y1: expanded.y1 - wy0
        },
        darkBg,
        fallbackBgHex
      });

      const patchCanvas = document.createElement("canvas");
      patchCanvas.width = patchW;
      patchCanvas.height = patchH;
      patchCanvas.getContext("2d").putImageData(new ImageData(outRgba, patchW, patchH), 0, 0);

      const scaleX = cssW / sampleW;
      const scaleY = cssH / sampleH;
      ctx.drawImage(patchCanvas, wx0 * scaleX, wy0 * scaleY, patchW * scaleX, patchH * scaleY);
      return { bgHex, wiped: true };
    } catch {
      return null;
    }
  }

  _applyEdgeInterpolatedWipe(ctx, sampleCtx, sampleW, sampleH, box2d, cssW, cssH, fallbackBgHex) {
    if (!sampleCtx || !sampleW || !sampleH) return fallbackBgHex || "#111111";
    try {
      const { expanded } = expandBoxPixels(box2d, sampleW, sampleH, 0.1);
      const pw = expanded.width;
      const ph = expanded.height;
      if (pw < 6 || ph < 6 || pw * ph > 400000) return fallbackBgHex || "#111111";

      const srcImg = sampleCtx.getImageData(expanded.x0, expanded.y0, pw, ph);
      const { outRgba, bgHex } = buildEdgeInterpolatedPatch(srcImg.data, pw, ph);

      const patchCanvas = document.createElement("canvas");
      patchCanvas.width = pw;
      patchCanvas.height = ph;
      patchCanvas.getContext("2d").putImageData(new ImageData(outRgba, pw, ph), 0, 0);

      const scaleX = cssW / sampleW;
      const scaleY = cssH / sampleH;
      ctx.drawImage(patchCanvas, expanded.x0 * scaleX, expanded.y0 * scaleY, pw * scaleX, ph * scaleY);
      return bgHex;
    } catch {
      return fallbackBgHex || "#111111";
    }
  }

  _sampleNarrationBg(sampleCtx, sampleW, sampleH, box2d, darkBg, fallbackHex) {
    if (!sampleCtx || !sampleW || !sampleH) return fallbackHex || "#ffffff";
    try {
      const { core } = expandBoxPixels(box2d, sampleW, sampleH, 0.05);
      const w = Math.max(4, core.x1 - core.x0);
      const h = Math.max(4, core.y1 - core.y0);
      const img = sampleCtx.getImageData(core.x0, core.y0, w, h);
      const rgb = sampleCleanBackgroundRgb(img.data, w, h, darkBg, fallbackHex);
      return rgbToHex(rgb.r, rgb.g, rgb.b);
    } catch {
      return fallbackHex || "#ffffff";
    }
  }

  _drawNarrationFill(ctx, x, y, w, h, bgHex) {
    const padX = Math.max(3, Math.min(8, w * 0.05));
    const padY = Math.max(3, Math.min(8, h * 0.05));
    ctx.save();
    ctx.fillStyle = bgHex;
    ctx.globalAlpha = 0.98;
    ctx.beginPath();
    ctx.roundRect(x - padX, y - padY, w + padX * 2, h + padY * 2, 3);
    ctx.fill();
    ctx.restore();
  }

  _drawSoftRoundedFill(ctx, x, y, w, h, bgHex) {
    const padX = Math.max(4, Math.min(12, w * 0.07));
    const padY = Math.max(4, Math.min(12, h * 0.07));
    const rx = x - padX;
    const ry = y - padY;
    const rw = w + padX * 2;
    const rh = h + padY * 2;
    const radius = Math.min(22, rw * 0.28, rh * 0.28);

    ctx.save();
    ctx.fillStyle = bgHex;
    ctx.shadowColor = bgHex;
    ctx.shadowBlur = 4;
    ctx.globalAlpha = 0.99;
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, radius);
    ctx.fill();
    ctx.restore();
  }

  _drawSubtitleBlock(ctx, text, x, y, w, h, fontFamily) {
    const fitted = fitTextToBox(text, Math.max(w, 96), Math.max(h, 28), {
      minFontSize: 11,
      maxFontSize: 18,
      paddingX: 6,
      paddingY: 4,
      measureText: (t, sz) => {
        ctx.font = `700 ${sz}px ${fontFamily}`;
        return ctx.measureText(t).width;
      }
    });

    const totalH = fitted.lines.length * fitted.lineHeight + 8;
    const maxLineW = Math.max(
      44,
      ...fitted.lines.map((line) => {
        ctx.font = `700 ${fitted.fontSize}px ${fontFamily}`;
        return ctx.measureText(line).width;
      })
    );
    const pillW = maxLineW + 14;
    const px = x + w / 2 - pillW / 2;
    const py = y + h / 2 - totalH / 2;

    ctx.save();
    ctx.fillStyle = "rgba(11, 20, 17, 0.88)";
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, totalH, 6);
    ctx.fill();

    ctx.font = `700 ${fitted.fontSize}px ${fontFamily}`;
    ctx.fillStyle = "#f4f8f5";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    fitted.lines.forEach((line, idx) => {
      ctx.fillText(line, x + w / 2, py + 4 + (idx + 0.5) * fitted.lineHeight);
    });
    ctx.restore();
  }

  _drawProMangaText(ctx, text, x, y, w, h, fontFamily, textColor, type) {
    // Allow generous expanded safe area inside wiped bubble so text stays crisp & well-balanced
    const safeW = w * 1.06;
    const safeH = h * 1.06;
    const italic = type === "thought" ? "italic " : "";
    const weight = "700";

    const fitted = fitTextToBox(text, safeW, safeH, {
      minFontSize: 11,
      maxFontSize: Math.min(32, Math.max(13, Math.round(safeH * 0.44))),
      lineHeight: 1.22,
      paddingX: Math.max(3, Math.min(10, safeW * 0.06)),
      paddingY: Math.max(3, Math.min(10, safeH * 0.06)),
      measureText: (t, sz) => {
        ctx.font = `${italic}${weight} ${sz}px ${fontFamily}`;
        return ctx.measureText(t).width;
      }
    });

    ctx.save();
    ctx.font = `${italic}${weight} ${fitted.fontSize}px ${fontFamily}`;
    ctx.fillStyle = textColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const totalH = fitted.lines.length * fitted.lineHeight;
    const startY = y + h / 2 - totalH / 2;
    for (let i = 0; i < fitted.lines.length; i++) {
      const ly = startY + (i + 0.5) * fitted.lineHeight;
      ctx.fillText(fitted.lines[i], x + w / 2, ly, safeW + 2);
    }
    ctx.restore();
  }

  _drawFloatingOrSfxText(ctx, text, x, y, w, h, fontFamily, textColor, bgHex) {
    const fitted = fitTextToBox(text, w * 1.08, h * 1.08, {
      minFontSize: 11,
      maxFontSize: 32,
      lineHeight: 1.2,
      paddingX: 2,
      paddingY: 2,
      measureText: (t, sz) => {
        ctx.font = `700 ${sz}px ${fontFamily}`;
        return ctx.measureText(t).width;
      }
    });

    const isDarkText = textColor === "#111814" || textColor === "#111111";
    const strokeColor = isDarkText ? "#ffffff" : bgHex || "#0b1411";

    ctx.save();
    ctx.font = `700 ${fitted.fontSize}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.miterLimit = 2;
    ctx.lineWidth = Math.max(3.5, Math.min(5, fitted.fontSize * 0.24));
    ctx.strokeStyle = strokeColor;
    ctx.shadowColor = isDarkText ? "rgba(255,255,255,0.65)" : "rgba(0,0,0,0.75)";
    ctx.shadowBlur = 4;
    ctx.fillStyle = textColor;

    const totalH = fitted.lines.length * fitted.lineHeight;
    const startY = y + h / 2 - totalH / 2;
    for (let i = 0; i < fitted.lines.length; i++) {
      const ly = startY + (i + 0.5) * fitted.lineHeight;
      ctx.strokeText(fitted.lines[i], x + w / 2, ly, w * 1.15);
      ctx.fillText(fitted.lines[i], x + w / 2, ly, w * 1.15);
    }
    ctx.restore();
  }

  _recomputeStats() {
    let total = 0;
    let translated = 0;
    let loading = 0;
    let errors = 0;
    for (const rec of this._records.values()) {
      if (!rec.el.isConnected) continue;
      total++;
      if (rec.status === "done") translated++;
      else if (rec.status === "loading" || rec.status === "queued") loading++;
      else if (rec.status === "error") errors++;
    }
    this._stats = {
      total,
      translated,
      loading,
      errors,
      streaming: loading > 0,
      contextInvalidated: this._contextInvalidated
    };
    this._emitStats();
  }

  _emitStats() {
    this._onProgress(this.stats);
  }
}
