import { getComicFontFamily } from "../shared/constants.js";
import { RollingContextBuffer } from "../shared/batching.js";
import { mergeSliceResults } from "../shared/slicing.js";
import {
  fitTextToBox,
  hexToRgb,
  rgbToHex,
  colorDistance,
  computeMedianColor,
  pickReadableTextColor
} from "../shared/typesetting.js";
import { deriveSeriesId } from "../shared/hash.js";
import {
  resolveImageSource,
  acquireUntaintedImage,
  buildCompressedSlices
} from "./image-fetcher.js";

const BADGE_HOST_ATTR = "data-wipe-overlay-host";

export class ComicVisionEngine {
  constructor(getSettings, onProgress) {
    this._getSettings = getSettings;
    this._onProgress = typeof onProgress === "function" ? onProgress : () => {};
    this._enabled = false;
    this._peeking = false;
    this._overlayModeOverride = null; // null | auto | wipe | classic | subtitle
    this._seriesId = deriveSeriesId(location.href);
    this._contextBuffer = new RollingContextBuffer(14);
    this._mutationObserver = null;
    this._mutationTimer = null;
    this._intersectionObserver = null;
    this._resizeObserver = null;
    this._scrollTimer = null;
    this._records = new Map(); // element -> record
    this._activeRequests = new Map(); // element -> Array<requestId>
    this._inFlightCount = 0;
    this._stats = { total: 0, translated: 0, loading: 0, errors: 0 };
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
    if (this._enabled) {
      this.scanPage();
      return;
    }
    this._enabled = true;
    this._seriesId = deriveSeriesId(location.href);

    this._resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const rec = this._records.get(entry.target);
        if (rec) this._positionOverlay(rec);
      }
    });

    // Viewport-first + smart preloading below viewport (~1400px)
    this._intersectionObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const rec = this._records.get(entry.target);
          if (!rec) continue;
          rec.inViewport = entry.isIntersecting;
          rec.intersectionRatio = entry.intersectionRatio;
          if (entry.isIntersecting) {
            this._handleEnterZone(rec);
          } else {
            this._handleLeaveZone(rec);
          }
        }
        this._reprioritizeQueue();
      },
      { rootMargin: "150px 0px 1400px 0px", threshold: [0, 0.05, 0.25] }
    );

    this._mutationObserver = new MutationObserver(() => {
      clearTimeout(this._mutationTimer);
      this._mutationTimer = setTimeout(() => {
        if (this._enabled) this.scanPage();
      }, 280);
    });
    this._mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "data-src", "data-original", "srcset"]
    });

    window.addEventListener("scroll", this._onScroll, { passive: true });
    window.addEventListener("resize", this._onResize, { passive: true });

    this.scanPage();
  }

  stop({ removeOverlays = true } = {}) {
    this._enabled = false;
    this._intersectionObserver?.disconnect();
    this._intersectionObserver = null;
    this._mutationObserver?.disconnect();
    this._mutationObserver = null;
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    window.removeEventListener("scroll", this._onScroll);
    window.removeEventListener("resize", this._onResize);
    clearTimeout(this._mutationTimer);
    clearTimeout(this._scrollTimer);

    // Cancel all active requests
    for (const [el, ids] of this._activeRequests.entries()) {
      for (const reqId of ids) {
        chrome.runtime.sendMessage({ type: "CANCEL_TASK", requestId: reqId }).catch(() => {});
      }
      this._activeRequests.delete(el);
    }

    if (removeOverlays) {
      for (const rec of this._records.values()) {
        rec.host?.remove();
        rec.sourceCleanup?.();
      }
      this._records.clear();
      this._stats = { total: 0, translated: 0, loading: 0, errors: 0 };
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
      if (rec.canvas) {
        rec.canvas.style.opacity = this._peeking ? "0" : "1";
      }
      if (rec.badge) {
        rec.badge.style.opacity = this._peeking ? "0.2" : "1";
      }
    }
  }

  async setOverlayMode(mode) {
    this._overlayModeOverride = mode;
    const settings = await this._getSettings();
    for (const rec of this._records.values()) {
      if (rec.blocks && rec.status === "done") {
        this._renderOverlay(rec, settings);
      }
    }
  }

  async rerenderAll() {
    const settings = await this._getSettings();
    for (const rec of this._records.values()) {
      if (rec.blocks && rec.status === "done") {
        this._renderOverlay(rec, settings);
      }
    }
  }

  /**
   * Forces re-translation of the image closest to the center of the viewport.
   */
  async retranslateCurrentVisible() {
    const target = this._findBestVisibleRecord();
    if (!target) return false;
    await this.translateRecord(target, { bypassCache: true, priority: 0 });
    return true;
  }

  async translateSpecificImageUrl(srcUrl) {
    if (!this._resizeObserver) {
      this._resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const r = this._records.get(entry.target);
          if (r) this._positionOverlay(r);
        }
      });
      window.addEventListener("scroll", this._onScroll, { passive: true });
      window.addEventListener("resize", this._onResize, { passive: true });
    }

    const imgs = [...document.querySelectorAll("img")];
    let el = imgs.find((i) => i.currentSrc === srcUrl || i.src === srcUrl || resolveImageSource(i) === srcUrl);
    if (!el && srcUrl.length >= 24) {
      el = imgs.find((i) => (i.src || "").includes(srcUrl.slice(-32)));
    }
    if (!el) return false;

    if (!this._records.has(el)) {
      this._registerElement(el, false);
    }
    const rec = this._records.get(el);
    if (!rec) return false;
    this._positionOverlay(rec);
    await this.translateRecord(rec, { bypassCache: true, priority: 0, standalone: true });
    return true;
  }

  _onScroll = () => {
    clearTimeout(this._scrollTimer);
    this._scrollTimer = setTimeout(() => {
      for (const rec of this._records.values()) {
        this._positionOverlay(rec);
      }
      this._reprioritizeQueue();
    }, 120);
  };

  _onResize = () => {
    for (const rec of this._records.values()) {
      this._positionOverlay(rec);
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

  async _isValidComicElement(el, minSize = 250) {
    if (!el || !el.isConnected) return false;
    if (el.closest?.(`[${BADGE_HOST_ATTR}]`) || el.id?.startsWith("wipe-gemini-")) return false;

    const rect = el.getBoundingClientRect();
    const natW = el.tagName === "CANVAS" ? el.width : el.naturalWidth || 0;
    const natH = el.tagName === "CANVAS" ? el.height : el.naturalHeight || 0;
    const effW = Math.max(rect.width, natW);
    const effH = Math.max(rect.height, natH);

    // Allow lazy images without naturalWidth yet if they have a valid data-src and rendered slot or no tiny explicit attr
    const hasLazy = Boolean(
      el.getAttribute?.("data-src") || el.getAttribute?.("data-original") || el.getAttribute?.("data-lazy-src")
    );
    if (effW < minSize || effH < minSize) {
      if (!hasLazy || (rect.width > 0 && rect.width < minSize) || (rect.height > 0 && rect.height < minSize)) {
        return false;
      }
    }

    // Filter out flat banners/ads (e.g. 970x90) and tiny icons
    if (rect.width > 0 && rect.height > 0) {
      const aspect = rect.width / rect.height;
      if (aspect > 4.2 && rect.height < 260) return false;
      if (rect.width < 120 || rect.height < 120) return false;
    }

    const src = resolveImageSource(el);
    if (!src) return false;
    if (/(logo|icon|avatar|emoji|favicon|badge|banner[-_]?ad|button|sprite)/i.test(src)) return false;

    return true;
  }

  async scanPage() {
    if (!this._enabled) return;
    const settings = await this._getSettings();
    const minSize = Math.max(120, Number(settings.minImageSize) || 250);
    const candidates = document.querySelectorAll("img, canvas");

    for (const el of candidates) {
      if (this._records.has(el)) {
        // Check if lazy image updated its source URL
        const rec = this._records.get(el);
        const latestUrl = resolveImageSource(el);
        if (latestUrl && latestUrl !== rec.imageUrl && rec.status !== "loading") {
          rec.imageUrl = latestUrl;
          rec.status = "idle";
          rec.blocks = null;
          this._clearCanvas(rec);
          if (rec.inViewport) this._handleEnterZone(rec);
        }
        continue;
      }
      const valid = await this._isValidComicElement(el, minSize);
      if (!valid) continue;
      this._registerElement(el, false);
    }

    this._recomputeStats();
  }

  _registerElement(el, forceImmediate = false) {
    const imageUrl = resolveImageSource(el);
    if (!imageUrl) return;

    const host = document.createElement("div");
    host.setAttribute(BADGE_HOST_ATTR, "1");
    host.style.cssText =
      "position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483000;overflow:visible;";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .wrap { position: relative; width: 100%; height: 100%; pointer-events: none; }
        canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; transition: opacity 0.16s ease; }
        .badge {
          position: absolute; top: 8px; right: 8px;
          display: inline-flex; align-items: center; gap: 5px;
          padding: 3px 8px; border-radius: 999px;
          font: 600 11px/1.2 'Be Vietnam Pro', system-ui, sans-serif;
          background: rgba(11, 20, 17, 0.82); color: #eef4f0;
          border: 1px solid rgba(16, 185, 129, 0.45);
          box-shadow: 0 2px 8px rgba(0,0,0,0.25);
          backdrop-filter: blur(4px);
          transition: opacity 0.2s ease;
          pointer-events: auto;
          cursor: default;
        }
        .badge.error { border-color: #f59e0b; color: #fcd34d; cursor: pointer; }
        .badge.done { opacity: 0; }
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
    document.body.appendChild(host);

    const rec = {
      el,
      host,
      shadow,
      canvas,
      badge,
      imageUrl,
      status: "idle", // idle | queued | loading | done | error
      blocks: null,
      isLikelyColor: false,
      inViewport: false,
      intersectionRatio: 0,
      sourceCache: null,
      sourceCleanup: null,
      width: 0,
      height: 0
    };

    badge.addEventListener("click", (e) => {
      e.stopPropagation();
      if (rec.status === "error" || rec.status === "done") {
        this.translateRecord(rec, { bypassCache: true, priority: 0 });
      }
    });

    this._records.set(el, rec);
    this._positionOverlay(rec);
    this._resizeObserver?.observe(el);
    this._intersectionObserver?.observe(el);

    if (forceImmediate) {
      this._handleEnterZone(rec);
    }
    this._recomputeStats();
  }

  _positionOverlay(rec) {
    if (!rec.el.isConnected) {
      rec.host?.remove();
      return;
    }
    const rect = rec.el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.bottom < -300 || rect.top > (window.innerHeight || 900) + 1800) {
      rec.host.style.display = "none";
      return;
    }
    rec.host.style.display = "block";
    rec.host.style.left = `${rect.left}px`;
    rec.host.style.top = `${rect.top}px`;
    rec.host.style.width = `${rect.width}px`;
    rec.host.style.height = `${rect.height}px`;
  }

  _clearCanvas(rec) {
    const ctx = rec.canvas?.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, rec.canvas.width, rec.canvas.height);
  }

  _setBadge(rec, kind, text) {
    if (!rec.badge) return;
    rec.badge.hidden = !text;
    rec.badge.className = `badge ${kind || ""}`;
    rec.badge.textContent = "";
    if (kind === "loading") {
      const sp = document.createElement("span");
      sp.className = "spin";
      rec.badge.append(sp, document.createTextNode(text));
    } else {
      rec.badge.textContent = text;
    }
    rec.badge.style.opacity = this._peeking ? "0.2" : "";
  }

  _computePriority(rec) {
    const vh = window.innerHeight || 800;
    const rect = rec.el.getBoundingClientRect();
    const visible = rect.bottom > 0 && rect.top < vh;
    if (visible) return 0; // CRITICAL: on-screen right now
    if (rect.top >= vh && rect.top <= vh + 1400) return 1; // PRELOAD: just below viewport
    return 2; // Offscreen
  }

  _reprioritizeQueue() {
    if (!this._enabled) return;
    const vh = window.innerHeight || 800;
    for (const [el, reqIds] of this._activeRequests.entries()) {
      const rec = this._records.get(el);
      if (!rec) continue;
      const rect = el.getBoundingClientRect();
      // If user scrolled far past an image that hasn't finished yet, cancel to free quota
      if (rect.bottom < -vh * 1.1 || rect.top > vh + 2400) {
        for (const reqId of reqIds) {
          chrome.runtime.sendMessage({ type: "CANCEL_TASK", requestId: reqId }).catch(() => {});
        }
        this._activeRequests.delete(el);
        if (rec.status === "loading" || rec.status === "queued") {
          rec.status = "idle";
          this._setBadge(rec, "", "");
        }
      } else {
        const prio = this._computePriority(rec);
        for (const reqId of reqIds) {
          chrome.runtime.sendMessage({ type: "REPRIORITIZE_TASK", requestId: reqId, priority: prio }).catch(() => {});
        }
      }
    }
    this._recomputeStats();
  }

  async _handleEnterZone(rec) {
    if (!this._enabled) return;
    if (rec.status === "done" || rec.status === "loading") return;

    const settings = await this._getSettings();
    const preloadMax = Math.max(0, Math.min(3, Number(settings.preloadCount) || 2));
    const prio = this._computePriority(rec);

    // Limit concurrent preload beyond viewport so current view gets 100% speed
    if (prio > 0 && this._inFlightCount >= Math.max(1, preloadMax + 1)) {
      setTimeout(() => {
        if (this._enabled && rec.inViewport && rec.status === "idle") {
          this._handleEnterZone(rec);
        }
      }, 450);
      return;
    }

    this.translateRecord(rec, { bypassCache: false, priority: prio });
  }

  _handleLeaveZone(rec) {
    if (rec.status === "loading") {
      const rect = rec.el.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      if (rect.bottom < -vh * 0.8 || rect.top > vh + 2200) {
        const ids = this._activeRequests.get(rec.el) || [];
        for (const reqId of ids) {
          chrome.runtime.sendMessage({ type: "CANCEL_TASK", requestId: reqId }).catch(() => {});
        }
        this._activeRequests.delete(rec.el);
        rec.status = "idle";
        this._setBadge(rec, "", "");
        this._recomputeStats();
      }
    }
  }

  async translateRecord(rec, { bypassCache = false, priority = 0, standalone = false } = {}) {
    if (!rec || rec.status === "loading") return;
    rec.status = "loading";
    this._inFlightCount++;
    this._recomputeStats();
    this._setBadge(rec, "loading", "Đang dịch…");

    const settings = await this._getSettings();
    const imageUrl = resolveImageSource(rec.el) || rec.imageUrl;
    rec.imageUrl = imageUrl;

    try {
      // 1) Check IndexedDB cache first (0ms, 0 API call)
      if (!bypassCache && !imageUrl.startsWith("canvas:")) {
        const cacheRes = await chrome.runtime.sendMessage({
          type: "COMIC_CACHE_GET",
          imageUrl,
          targetLang: settings.targetLang,
          comicStyle: settings.comicStyle,
          includeSfx: settings.includeSfx
        });
        if (cacheRes?.ok && cacheRes.hit && Array.isArray(cacheRes.blocks)) {
          // Ensure we still have an untainted bitmap for Smart Wipe pixel erasure
          try {
            const imgData = await acquireUntaintedImage(rec.el, imageUrl);
            rec.sourceCleanup?.();
            rec.sourceCache = imgData.source;
            rec.sourceCleanup = imgData.cleanup;
            rec.width = imgData.width;
            rec.height = imgData.height;
          } catch {
            // Fall back to classic fill if image bytes can't be sampled on cache hit
          }
          rec.blocks = cacheRes.blocks;
          rec.status = "done";
          this._renderOverlay(rec, settings);
          this._contextBuffer.pushLines(rec.blocks);
          this._setBadge(rec, "done", rec.blocks.length ? `⚡ Cache (${rec.blocks.length})` : "Không thoại");
          return;
        }
      }

      // 2) Acquire untainted image via Service Worker / fallback
      const imgData = await acquireUntaintedImage(rec.el, imageUrl);
      rec.sourceCleanup?.();
      rec.sourceCache = imgData.source;
      rec.sourceCleanup = imgData.cleanup;
      rec.width = imgData.width;
      rec.height = imgData.height;

      // 3) Smart Slice & compress tall Webtoon strips
      const { slices, isLikelyColor } = buildCompressedSlices(
        imgData.source,
        imgData.width,
        imgData.height,
        settings
      );
      rec.isLikelyColor = isLikelyColor;

      const reqIds = [];
      this._activeRequests.set(rec.el, reqIds);

      const seriesProfile = settings.seriesProfiles?.[this._seriesId] || null;
      const sliceResults = [];

      // Process slices in scroll order so context flows smoothly down tall Webtoon strips
      for (let i = 0; i < slices.length; i++) {
        if (!this._enabled && !bypassCache && !standalone) {
          throw Object.assign(new Error("Cancelled"), { name: "AbortError" });
        }
        const sliceObj = slices[i];
        const requestId = `req_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`;
        reqIds.push(requestId);

        if (slices.length > 1) {
          this._setBadge(rec, "loading", `Lát ${i + 1}/${slices.length}…`);
        }

        const res = await chrome.runtime.sendMessage({
          type: "TRANSLATE_COMIC_SLICE",
          requestId,
          priority: this._computePriority(rec) ?? priority,
          base64Data: sliceObj.base64Data,
          mimeType: sliceObj.mimeType,
          sourceLang: settings.sourceLang,
          targetLang: settings.targetLang,
          comicStyle: settings.comicStyle,
          includeSfx: settings.includeSfx,
          contextText: this._contextBuffer.formatForPrompt(),
          seriesProfile
        });

        if (!res?.ok) {
          const err = new Error(res?.error || "Lỗi gọi Gemini Vision");
          err.name = res?.name || "Error";
          throw err;
        }

        sliceResults.push({ slice: sliceObj.slice, blocks: res.blocks || [] });
        // Update rolling context right away for subsequent slices
        this._contextBuffer.pushLines(res.blocks || []);
      }

      this._activeRequests.delete(rec.el);

      // 4) Merge & deduplicate overlap seams back to full image coordinates
      const mergedBlocks = mergeSliceResults(sliceResults);
      rec.blocks = mergedBlocks;
      rec.status = "done";

      // 5) Persist to IndexedDB cache
      if (!imageUrl.startsWith("canvas:")) {
        chrome.runtime
          .sendMessage({
            type: "COMIC_CACHE_SET",
            imageUrl,
            targetLang: settings.targetLang,
            comicStyle: settings.comicStyle,
            includeSfx: settings.includeSfx,
            blocks: mergedBlocks,
            meta: { width: rec.width, height: rec.height, slices: slices.length }
          })
          .catch(() => {});
      }

      // 6) Smart Wipe + Auto-Typesetting render
      this._renderOverlay(rec, settings);
      this._setBadge(rec, "done", mergedBlocks.length ? `✓ ${mergedBlocks.length} thoại` : "Không thoại");
    } catch (err) {
      this._activeRequests.delete(rec.el);
      if (err?.name === "AbortError") {
        rec.status = "idle";
        this._setBadge(rec, "", "");
      } else {
        rec.status = "error";
        this._setBadge(rec, "error", `↻ ${String(err?.message || "Lỗi").slice(0, 34)}`);
      }
    } finally {
      this._inFlightCount = Math.max(0, this._inFlightCount - 1);
      this._recomputeStats();
    }
  }

  _resolveOverlayMode(rec, settings) {
    const mode = this._overlayModeOverride || settings.overlayMode || "auto";
    if (mode !== "auto") return mode;
    // Smart Auto matching Wipe AI v1.1.0: B&W Manga -> Wipe (preserves bubble borders), Color Manhwa -> Classic
    return rec.isLikelyColor ? "classic" : "wipe";
  }

  _renderOverlay(rec, settings) {
    const canvas = rec.canvas;
    if (!canvas) return;
    const rect = rec.el.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width || rec.width || 600));
    const cssH = Math.max(1, Math.round(rect.height || rec.height || 800));
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.opacity = this._peeking ? "0" : "1";

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const blocks = rec.blocks || [];
    if (blocks.length === 0) return;

    const effectiveMode = this._resolveOverlayMode(rec, settings);
    const fontFamily = getComicFontFamily(settings.comicFont);

    // Prepare offscreen source copy for real pixel sampling & Smart Wipe border preservation
    let sampleCtx = null;
    let sampleW = 0;
    let sampleH = 0;
    if (rec.sourceCache && (effectiveMode === "wipe" || effectiveMode === "classic")) {
      try {
        const sc = document.createElement("canvas");
        const scale = Math.min(1, 900 / Math.max(1, rec.width || cssW));
        sampleW = Math.max(1, Math.round((rec.width || cssW) * scale));
        sampleH = Math.max(1, Math.round((rec.height || cssH) * scale));
        sc.width = sampleW;
        sc.height = sampleH;
        const sctx = sc.getContext("2d", { willReadFrequently: true });
        sctx.drawImage(rec.sourceCache, 0, 0, sampleW, sampleH);
        sampleCtx = sctx;
      } catch {
        sampleCtx = null;
      }
    }

    for (const block of blocks) {
      const [ymin, xmin, ymax, xmax] = block.box_2d;
      const bx = (xmin / 1000) * cssW;
      const by = (ymin / 1000) * cssH;
      const bw = Math.max(16, ((xmax - xmin) / 1000) * cssW);
      const bh = Math.max(14, ((ymax - ymin) / 1000) * cssH);

      const sampledBgHex = this._sampleBorderBgHex(sampleCtx, sampleW, sampleH, block.box_2d, block.bgColor);
      const textColor = pickReadableTextColor(sampledBgHex, block.textColor);

      if (block.type === "sfx") {
        this._drawSfxText(ctx, block.translated, bx, by, bw, bh, fontFamily, textColor, sampledBgHex);
        continue;
      }

      if (effectiveMode === "subtitle") {
        this._drawSubtitleBlock(ctx, block.translated, bx, by, bw, bh, fontFamily);
        continue;
      }

      // Smart Wipe preserves dark bubble borders/spikes/tails by masking only interior text pixels
      const wiped =
        effectiveMode === "wipe" &&
        sampleCtx &&
        this._drawSmartWipePatch(ctx, sampleCtx, sampleW, sampleH, block.box_2d, bx, by, bw, bh, sampledBgHex);

      if (!wiped) {
        this._drawRoundedFill(ctx, bx, by, bw, bh, sampledBgHex, block.type);
      }

      this._drawFittedText(ctx, block.translated, bx, by, bw, bh, fontFamily, textColor, block.type);
    }
  }

  _sampleBorderBgHex(sampleCtx, sampleW, sampleH, box2d, fallbackHex) {
    if (!sampleCtx || !sampleW || !sampleH) return fallbackHex || "#ffffff";
    const [ymin, xmin, ymax, xmax] = box2d;
    const x0 = Math.max(0, Math.floor((xmin / 1000) * sampleW));
    const y0 = Math.max(0, Math.floor((ymin / 1000) * sampleH));
    const x1 = Math.min(sampleW - 1, Math.ceil((xmax / 1000) * sampleW));
    const y1 = Math.min(sampleH - 1, Math.ceil((ymax / 1000) * sampleH));
    const w = Math.max(1, x1 - x0);
    const h = Math.max(1, y1 - y0);

    try {
      const img = sampleCtx.getImageData(x0, y0, w, h).data;
      const samples = [];
      const pushPx = (px, py) => {
        const idx = (py * w + px) * 4;
        samples.push({ r: img[idx], g: img[idx + 1], b: img[idx + 2] });
      };
      const stepX = Math.max(1, Math.floor(w / 12));
      const stepY = Math.max(1, Math.floor(h / 12));
      for (let x = 0; x < w; x += stepX) {
        pushPx(x, 0);
        pushPx(x, h - 1);
      }
      for (let y = 0; y < h; y += stepY) {
        pushPx(0, y);
        pushPx(w - 1, y);
      }
      const med = computeMedianColor(samples);
      return rgbToHex(med.r, med.g, med.b);
    } catch {
      return fallbackHex || "#ffffff";
    }
  }

  /**
   * Smart Wipe: keeps dark/high-contrast outer bubble strokes near the edge intact
   * while cleanly covering interior glyphs with the sampled bubble background color.
   */
  _drawSmartWipePatch(ctx, sampleCtx, sampleW, sampleH, box2d, bx, by, bw, bh, bgHex) {
    try {
      const [ymin, xmin, ymax, xmax] = box2d;
      const padNorm = 4;
      const sx0 = Math.max(0, Math.floor(((xmin - padNorm) / 1000) * sampleW));
      const sy0 = Math.max(0, Math.floor(((ymin - padNorm) / 1000) * sampleH));
      const sx1 = Math.min(sampleW, Math.ceil(((xmax + padNorm) / 1000) * sampleW));
      const sy1 = Math.min(sampleH, Math.ceil(((ymax + padNorm) / 1000) * sampleH));
      const sw = sx1 - sx0;
      const sh = sy1 - sy0;
      if (sw < 8 || sh < 8 || sw * sh > 600000) return false;

      const bgRgb = hexToRgb(bgHex);
      const src = sampleCtx.getImageData(sx0, sy0, sw, sh);
      const out = new ImageData(sw, sh);
      const sData = src.data;
      const oData = out.data;

      // Soft elliptical mask preserves jagged corners/tails of speech bubbles
      const cx = sw / 2;
      const cy = sh / 2;
      const rx = sw / 2;
      const ry = sh / 2;

      for (let y = 0; y < sh; y++) {
        for (let x = 0; x < sw; x++) {
          const i = (y * sw + x) * 4;
          const r = sData[i];
          const g = sData[i + 1];
          const b = sData[i + 2];

          const nx = (x - cx) / Math.max(1, rx);
          const ny = (y - cy) / Math.max(1, ry);
          const distEll = nx * nx + ny * ny;

          const colDist = colorDistance({ r, g, b }, bgRgb);

          // Near the outer ring, preserve dark border strokes & spikes!
          if (distEll > 0.88 && colDist > 42) {
            oData[i + 3] = 0;
            continue;
          }

          if (distEll <= 1.02) {
            // Smooth feather near bubble boundary
            const alpha = distEll < 0.82 ? 248 : Math.round(248 * Math.max(0, (1.02 - distEll) / 0.2));
            oData[i] = bgRgb.r;
            oData[i + 1] = bgRgb.g;
            oData[i + 2] = bgRgb.b;
            oData[i + 3] = alpha;
          } else {
            oData[i + 3] = 0;
          }
        }
      }

      const patch = document.createElement("canvas");
      patch.width = sw;
      patch.height = sh;
      patch.getContext("2d").putImageData(out, 0, 0);

      const padX = (padNorm / 1000) * (bw / Math.max(0.001, (xmax - xmin) / 1000));
      const padY = (padNorm / 1000) * (bh / Math.max(0.001, (ymax - ymin) / 1000));
      ctx.drawImage(patch, bx - padX, by - padY, bw + padX * 2, bh + padY * 2);
      return true;
    } catch {
      return false;
    }
  }

  _drawRoundedFill(ctx, x, y, w, h, bgHex, type) {
    const pad = type === "narration" ? 3 : 4;
    const rx = x - pad;
    const ry = y - pad;
    const rw = w + pad * 2;
    const rh = h + pad * 2;
    const radius = type === "narration" ? 4 : Math.min(18, rw * 0.24, rh * 0.24);

    ctx.save();
    ctx.fillStyle = bgHex;
    ctx.globalAlpha = 0.96;
    ctx.beginPath();
    ctx.roundRect(rx, ry, rw, rh, radius);
    ctx.fill();
    ctx.restore();
  }

  _drawSubtitleBlock(ctx, text, x, y, w, h, fontFamily) {
    const fitted = fitTextToBox(text, Math.max(w, 80), Math.max(h, 24), {
      minFontSize: 11,
      maxFontSize: 18,
      paddingX: 6,
      paddingY: 4,
      measureText: (t, sz) => {
        ctx.font = `600 ${sz}px ${fontFamily}`;
        return ctx.measureText(t).width;
      }
    });

    const totalH = fitted.lines.length * fitted.lineHeight + 8;
    const maxLineW = Math.max(
      40,
      ...fitted.lines.map((line) => {
        ctx.font = `600 ${fitted.fontSize}px ${fontFamily}`;
        return ctx.measureText(line).width;
      })
    );
    const pillW = maxLineW + 14;
    const px = x + w / 2 - pillW / 2;
    const py = y + h / 2 - totalH / 2;

    ctx.save();
    ctx.fillStyle = "rgba(11, 20, 17, 0.84)";
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, totalH, 6);
    ctx.fill();

    ctx.font = `600 ${fitted.fontSize}px ${fontFamily}`;
    ctx.fillStyle = "#f4f8f5";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    fitted.lines.forEach((line, idx) => {
      const ly = py + 4 + (idx + 0.5) * fitted.lineHeight;
      ctx.fillText(line, x + w / 2, ly);
    });
    ctx.restore();
  }

  _drawFittedText(ctx, text, x, y, w, h, fontFamily, textColor, type) {
    const weight = type === "speech" ? "600" : "500";
    const fitted = fitTextToBox(text, w, h, {
      minFontSize: 9,
      maxFontSize: Math.min(34, Math.max(12, Math.round(h * 0.42))),
      measureText: (t, sz) => {
        ctx.font = `${weight} ${sz}px ${fontFamily}`;
        return ctx.measureText(t).width;
      }
    });

    ctx.save();
    ctx.font = `${type === "thought" ? "italic " : ""}${weight} ${fitted.fontSize}px ${fontFamily}`;
    ctx.fillStyle = textColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const totalH = fitted.lines.length * fitted.lineHeight;
    const startY = y + h / 2 - totalH / 2;

    for (let i = 0; i < fitted.lines.length; i++) {
      const lineY = startY + (i + 0.5) * fitted.lineHeight;
      ctx.fillText(fitted.lines[i], x + w / 2, lineY, w + 2);
    }
    ctx.restore();
  }

  _drawSfxText(ctx, text, x, y, w, h, fontFamily, textColor, bgHex) {
    const fitted = fitTextToBox(text, w, h, {
      minFontSize: 11,
      maxFontSize: 38,
      paddingX: 2,
      paddingY: 2,
      measureText: (t, sz) => {
        ctx.font = `800 ${sz}px ${fontFamily}`;
        return ctx.measureText(t).width;
      }
    });

    const isDarkText = textColor === "#111814" || textColor === "#111111";
    const strokeColor = isDarkText ? "#ffffff" : "#0b1411";

    ctx.save();
    ctx.font = `800 ${fitted.fontSize}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(3, fitted.fontSize * 0.24);
    ctx.strokeStyle = strokeColor;
    ctx.shadowColor = isDarkText ? "rgba(255,255,255,0.6)" : "rgba(0,0,0,0.65)";
    ctx.shadowBlur = 4;
    ctx.fillStyle = isDarkText ? textColor : bgHex && bgHex !== "#111111" ? "#fef3c7" : "#f8faf9";

    const totalH = fitted.lines.length * fitted.lineHeight;
    const startY = y + h / 2 - totalH / 2;
    for (let i = 0; i < fitted.lines.length; i++) {
      const ly = startY + (i + 0.5) * fitted.lineHeight;
      ctx.strokeText(fitted.lines[i], x + w / 2, ly);
      ctx.fillText(fitted.lines[i], x + w / 2, ly);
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
    this._stats = { total, translated, loading, errors };
    this._emitStats();
  }

  _emitStats() {
    this._onProgress(this.stats);
  }
}
