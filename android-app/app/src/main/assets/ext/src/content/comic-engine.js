import { getComicFontFamily } from "../shared/constants.js";
import { deriveSeriesId } from "../shared/hash.js";
import { computeIoU, computeSlices, mergeSliceResults, remapBoxFromSlice } from "../shared/slicing.js";
import {
  reconcileBubbles,
  deduplicateAndMergeBubbles,
  resolveBoxCollisions,
  computeSafeExpandedWidth
} from "../shared/antiOverlapEngine.js";
import {
  layoutVietnameseText,
  computeOriginalScaleFontSize,
  pickReadableTextColor
} from "../shared/typesetting.js";
import { RollingContextBuffer } from "../shared/batching.js";
import { DualLaneZeroDelayScheduler } from "../shared/queue.js";
import {
  OffscreenImageWorkerBridge,
  CanvasVirtualizer,
  RenderFrameScheduler,
  FpsLatencyHud,
  SAFE_CONCURRENCY_LIMITS,
  isMobileRuntime,
  getSafeRuntimeConcurrency
} from "../shared/performanceEngine.js";
import { computeDynamicConcurrency } from "../shared/apiKeyPool.js";
import { getPaintedImageRect } from "../shared/geometry.js";
import { sanitizeBubbleText } from "../shared/textSanitizer.js";
import {
  YELLOW_INDICATOR_COLOR,
  ERROR_INDICATOR_COLOR,
  DEFAULT_DARK_BG_TEXT_COLOR,
  expandBoxPixels,
  measureOriginalInkLineHeightPx,
  shouldForceNoBoxOverlay,
  resolveSfxBubbleCollisions,
  expandAdjacentWhiteBgLines,
  buildBubbleWipePatch,
  sampleGradientFill,
  planGuaranteedBackdrop,
  computeYellowIndicatorGeometry
} from "../shared/inpainting.js";
import {
  sampleBubbleColorZones,
  resolveAdaptiveTextStyle,
  rgbArrayToHex
} from "../shared/colorContrastEngine.js";
import { classifyGeminiError, ERROR_CODES } from "../shared/errorDiagnostics.js";
import {
  ChapterProgressTracker,
  shouldConservativeSkipImage,
  planManhwaBatches,
  unmapStitchedBox,
  unmapStitchedBlocks
} from "../shared/stitching.js";
import { sortBubblesForReading } from "../shared/tts-engine.js";
import { SmoothCameraController } from "../shared/smooth-camera.js";
import {
  runtimeBridge,
  sendMessageSafe,
  streamComicSliceWithRecovery,
  isContextInvalidatedError,
  CONTEXT_INVALIDATED_MESSAGE
} from "../shared/runtime-bridge.js";
import {
  resolveImageSource,
  acquireUntaintedImage,
  captureElementViaVisibleTab,
  sampleFastSkipThumbnail,
  detectColorComic,
  detectColorComicFromRgba,
  drawScaledOffThreadAsync,
  resolveTargetEncodeProfile,
  buildCompressedSlices,
  buildCompressedSlicesAsync,
  renderTurboManhwaBatch,
  renderTurboManhwaBatchAsync,
  releaseCanvasMemory
} from "./image-fetcher.js";

const OVERLAY_HOST_ATTR = "data-wipe-gemini-overlay";
const WIPE_EXT_ATTR = "data-wipe-ext";
const FONT_STYLE_ID = "wipe-gemini-manga-fonts";
const MAX_SAMPLE_PROXY_WIDTH = 256;
const MAX_SAMPLE_PROXY_HEIGHT = 1024;
export const MAX_CANVAS_WIDTH = 2048;
export const MAX_CANVAS_HEIGHT = 4096;
const ULTRA_TALL_TILE_CSS_HEIGHT = 3072;
const IMAGE_RENDER_BUDGET_MS = 12;
const FRAME_COOP_YIELD_MS = 8;
const RENDER_STORM_MAX_PER_SEC = 10;
const STATS_THROTTLE_MS = 250;
const STREAM_RENDER_THROTTLE_MS = 180;
const WATCHDOG_INTERVAL_MS = 10000;
const VIEWPORT_OBSERVER_MARGIN = "120% 0px 180% 0px";

const OVERLAY_SHADOW_CSS = `
  .wrap {
    position: relative; width: 100%; height: 100%; pointer-events: none; overflow: visible;
  }
  .wrap.translating {
    outline: 2.5px dashed ${YELLOW_INDICATOR_COLOR};
    outline-offset: -3px;
  }
  .wrap.error-focus {
    outline: 3.5px solid ${ERROR_INDICATOR_COLOR};
    outline-offset: -3px;
  }
  canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; }
  .err-banner {
    position: absolute; top: 10px; left: 10px; right: 10px;
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 7px 11px; border-radius: 10px;
    font: 700 12px/1.3 'Be Vietnam Pro', system-ui, sans-serif;
    background: rgba(34, 11, 11, 0.95); color: #fecaca;
    border: 1.5px solid ${ERROR_INDICATOR_COLOR};
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
    pointer-events: auto;
    z-index: 6;
  }
  .err-banner[hidden] { display: none; }
  .err-banner-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .err-banner-btn {
    all: unset; cursor: pointer; flex-shrink: 0;
    padding: 4px 10px; border-radius: 999px;
    background: #ea580c; color: #fff; font-weight: 700; font-size: 11.5px;
    border: 1px solid #fb923c;
  }
  .err-banner-btn:hover { background: #f97316; }
  .badge {
    position: absolute; top: 8px; right: 8px;
    display: inline-flex; align-items: center; gap: 5px;
    padding: 3px 9px; border-radius: 999px;
    font: 700 11px/1.25 'Be Vietnam Pro', system-ui, sans-serif;
    background: rgba(11, 20, 17, 0.92); color: #eef4f0;
    border: 1px solid rgba(250, 204, 21, 0.72);
    pointer-events: auto;
    cursor: default;
  }
  .badge.loading { border-color: ${YELLOW_INDICATOR_COLOR}; color: #fef08a; }
  .badge.error { border-color: #f59e0b; color: #fcd34d; cursor: pointer; }
  .badge.muted { border-color: rgba(155, 176, 164, 0.45); color: #cbd5cf; opacity: 0.72; }
  .badge.done { opacity: 0; border-color: rgba(16, 185, 129, 0.55); cursor: pointer; }
  .wrap:hover .badge.done { opacity: 0.92; }
  .spin {
    width: 8px; height: 8px; border-radius: 50%;
    background: ${YELLOW_INDICATOR_COLOR};
  }
`;

let sharedOverlayStyleSheet = null;
function getSharedOverlayStyleSheet() {
  if (sharedOverlayStyleSheet) return sharedOverlayStyleSheet;
  if (typeof CSSStyleSheet === "function" && typeof CSSStyleSheet.prototype?.replaceSync === "function") {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(OVERLAY_SHADOW_CSS);
      sharedOverlayStyleSheet = sheet;
      return sheet;
    } catch {
      return null;
    }
  }
  return null;
}

// Module-private WeakMaps: NEVER attach heavy buffers, Uint8ClampedArrays, or render refs onto `block` JSON objects!
const bubbleRenderWeakCache = new WeakMap();
const recordRenderWeakState = new WeakMap();

function getBubbleWeakEntry(block) {
  let entry = bubbleRenderWeakCache.get(block);
  if (!entry) {
    entry = {};
    bubbleRenderWeakCache.set(block, entry);
  }
  return entry;
}

function getRecordWeakState(rec) {
  let st = recordRenderWeakState.get(rec);
  if (!st) {
    st = {
      dedupRef: null,
      windowStart: 0,
      renderCount: 0,
      stormTimer: null,
      tileTopCss: 0,
      tileCssH: 0
    };
    recordRenderWeakState.set(rec, st);
  }
  return st;
}

/**
 * Strips a bubble down to 100% pure, tiny JSON primitives (< 250 bytes)
 * before sending over Chrome IPC (`sendMessage`) or persisting to IndexedDB!
 */
export function toPureCacheBlock(b) {
  const box = Array.isArray(b?.box_2d) ? b.box_2d : [0, 0, 0, 0];
  return {
    box_2d: [Number(box[0]) || 0, Number(box[1]) || 0, Number(box[2]) || 0, Number(box[3]) || 0],
    type: String(b?.type || "speech"),
    original: String(b?.original || ""),
    sourceLang: String(b?.sourceLang || ""),
    translated: String(b?.translated || ""),
    darkBg: Boolean(b?.darkBg),
    fontScale: Number(b?.fontScale) || 2,
    fgColor: b?.fgColor || null,
    bgColor: String(b?.bgColor || "#ffffff"),
    textColor: String(b?.textColor || "#111814")
  };
}

/**
 * Pure zero-DOM sub-rectangle RGBA extractor from the cached <= 256px proxy ImageData.
 * Avoids calling `ctx.getImageData()` repeatedly on the UI Main Thread!
 */
export function extractSubRgbaFromBuffer(fullRgba, fullW, fullH, x0, y0, x1, y1) {
  if (!fullRgba || fullW <= 0 || fullH <= 0) return null;
  const sx0 = Math.max(0, Math.min(fullW - 1, Math.floor(x0)));
  const sy0 = Math.max(0, Math.min(fullH - 1, Math.floor(y0)));
  const sx1 = Math.max(sx0, Math.min(fullW, Math.ceil(x1)));
  const sy1 = Math.max(sy0, Math.min(fullH, Math.ceil(y1)));
  const w = sx1 - sx0;
  const h = sy1 - sy0;
  if (w < 4 || h < 4) return null;
  const out = new Uint8ClampedArray(w * h * 4);
  const rowBytes = w * 4;
  for (let row = 0; row < h; row++) {
    const srcOff = ((sy0 + row) * fullW + sx0) * 4;
    out.set(fullRgba.subarray(srcOff, srcOff + rowBytes), row * rowBytes);
  }
  return { data: out, width: w, height: h };
}

function getBubbleBoxSig(block) {
  const b = block?.box_2d;
  if (!Array.isArray(b) || b.length < 4) return "";
  return `${b[0]},${b[1]},${b[2]},${b[3]}|${block.type || "speech"}|${block.darkBg ? 1 : 0}`;
}

/**
 * Pure helper: sorts comic image items strictly from TOP to BOTTOM (`rect.top + scrollTop`, tie-break `left`).
 * Exported so automated tests verify exact Index 0 -> N-1 ordering!
 */
export function sortItemsTopToBottom(items) {
  return (items || []).slice().sort((a, b) => {
    const dy = (a.docTop ?? 0) - (b.docTop ?? 0);
    if (Math.abs(dy) > 4) return dy;
    return (a.docLeft ?? 0) - (b.docLeft ?? 0);
  });
}

function ensureMangaFontsLoaded() {
  if (typeof document === "undefined" || document.getElementById(FONT_STYLE_ID)) return;
  try {
    const u = (p) => chrome.runtime.getURL(`assets/fonts/${p}`);
    const style = document.createElement("style");
    style.id = FONT_STYLE_ID;
    style.setAttribute(WIPE_EXT_ATTR, "1");
    style.textContent = `
      @font-face {
        font-family: 'WipeBaloo2';
        src: url('${u("baloo2-800-vi.woff2")}') format('woff2');
        font-weight: 700 800;
        font-style: normal;
        font-display: swap;
        unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;
      }
      @font-face {
        font-family: 'WipeBaloo2';
        src: url('${u("baloo2-800-latin.woff2")}') format('woff2');
        font-weight: 700 800;
        font-style: normal;
        font-display: swap;
        unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
      }
      @font-face {
        font-family: 'WipeNunito';
        src: url('${u("nunito-700-vi.woff2")}') format('woff2');
        font-weight: 700;
        font-style: normal;
        font-display: swap;
        unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;
      }
      @font-face {
        font-family: 'WipeNunito';
        src: url('${u("nunito-700-latin.woff2")}') format('woff2');
        font-weight: 700;
        font-style: normal;
        font-display: swap;
        unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
      }
      @font-face {
        font-family: 'WipeNunito';
        src: url('${u("nunito-700i-vi.woff2")}') format('woff2');
        font-weight: 700;
        font-style: italic;
        font-display: swap;
        unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;
      }
      @font-face {
        font-family: 'WipeNunito';
        src: url('${u("nunito-700i-latin.woff2")}') format('woff2');
        font-weight: 700;
        font-style: italic;
        font-display: swap;
        unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
      }
      @font-face {
        font-family: 'WipeMali';
        src: url('${u("mali-700-vi.woff2")}') format('woff2');
        font-weight: 700;
        font-style: normal;
        font-display: swap;
        unicode-range: U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB;
      }
      @font-face {
        font-family: 'WipeMali';
        src: url('${u("mali-700-latin.woff2")}') format('woff2');
        font-weight: 700;
        font-style: normal;
        font-display: swap;
        unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
    document.fonts?.load?.("800 18px WipeBaloo2").catch(() => {});
    document.fonts?.load?.("700 16px WipeNunito").catch(() => {});
    document.fonts?.load?.("italic 700 16px WipeNunito").catch(() => {});
    document.fonts?.load?.("700 16px WipeMali").catch(() => {});
  } catch {
    // Non-fatal
  }
}

export class ComicVisionEngine {
  constructor(getSettings, onProgress, options = {}) {
    this._getSettings = getSettings;
    this._onProgress = typeof onProgress === "function" ? onProgress : () => {};
    this._onPlaylistChanged = typeof options.onPlaylistChanged === "function" ? options.onPlaylistChanged : null;
    this._enabled = false;
    this._peeking = false;
    this._overlayModeOverride = null;
    this._seriesId = deriveSeriesId(typeof location !== "undefined" ? location.href : "");
    this._contextBuffer = new RollingContextBuffer(10);
    this._tracker = new ChapterProgressTracker();
    this._camera = new SmoothCameraController({ enabled: true, focusRatio: 0.4, deadzonePx: 60 });
    this._isMobile = typeof options.isMobile === "boolean" ? options.isMobile : isMobileRuntime();
    this._perfProfile = this._isMobile ? SAFE_CONCURRENCY_LIMITS.mobile : SAFE_CONCURRENCY_LIMITS.pc;
    this._chapterQueue = new DualLaneZeroDelayScheduler({
      concurrency: this._perfProfile.defaultAi,
      staggerMs: 120,
      jobTimeoutMs: 45000,
      lookAheadCount: this._isMobile ? 0 : 1,
      urgentWindow: 3,
      onLookAhead: (task) => this._prewarmRecord(task.id),
      onIdle: () => this._onChapterQueueIdle()
    });
    this._frameScheduler = new RenderFrameScheduler({ activeScrollDeferMs: 150 });
    this._virtualizer = new CanvasVirtualizer({
      bandMultiplier: 2,
      rootMargin: VIEWPORT_OBSERVER_MARGIN,
      maxActiveCanvases: this._perfProfile.maxCanvases
    });
    this._workerBridge = new OffscreenImageWorkerBridge();
    this._fpsHud = new FpsLatencyHud();
    this._unsubScrollSettled = null;
    this._viewportObserver = null;
    this._offscreenBacklog = [];
    this._passiveScanTimer = null;
    this._mutationObserver = null;
    this._mutationTimer = null;
    this._resizeObserver = null;
    this._records = new Map(); // element -> record
    this._recordsById = new Map(); // imgId -> record
    this._recordOrder = [];
    this._waitingForLoad = new WeakSet();
    this._modifiedContainers = new Map();
    this._activePorts = new Map();
    this._verifyPassCount = 0;
    this._contextInvalidated = false;
    this._fatalAlert = null;
    this._baseConcurrency = this._perfProfile.defaultAi;
    this._readingDirection = "auto";
    this._poolMetrics = {
      totalCount: 0,
      healthyCount: 0,
      perKeyConcurrency: 2,
      totalConcurrency: this._perfProfile.defaultAi
    };
    this._watchdogTimer = null;
    this._stallThresholdMs = options.stallThresholdMs ?? 25000;
    this._hasCustomAcquireFn = Boolean(options.acquireUntaintedImage);
    this._acquireImageFn = options.acquireUntaintedImage || acquireUntaintedImage;
    this._captureVisibleTabFn = options.captureElementViaVisibleTab || captureElementViaVisibleTab;
    this._ttsActive = false;
    this._onBubbleJump = null;
    this._statsEmitTimer = null;
    this._lastStatsEmitAt = 0;
    this._stats = this._buildStatsSnapshot();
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

  get camera() {
    return this._camera;
  }

  setCameraAutoFollow(enabled) {
    this._camera.setEnabled(enabled);
  }

  setReadingDirection(dir) {
    if (dir === "auto" || dir === "ltr" || dir === "rtl") {
      this._readingDirection = dir;
    }
  }

  dismissFatalAlert() {
    this._fatalAlert = null;
    this._recomputeStats();
  }

  setPoolMetrics(metrics) {
    if (!metrics || typeof metrics !== "object") return;
    this._poolMetrics = { ...this._poolMetrics, ...metrics };
    if (Number.isFinite(metrics.totalConcurrency) && metrics.totalConcurrency >= 1) {
      this._baseConcurrency = getSafeRuntimeConcurrency(metrics.totalConcurrency, {
        isMobile: this._isMobile,
        allowAdvanced: false
      });
      this._chapterQueue.setConcurrency(this._baseConcurrency);
    }
    this._recomputeStats();
  }

  async start() {
    ensureMangaFontsLoaded();
    const settings = await this._getSettings();
    const keyCount = Math.max(
      (settings.apiKeys || []).filter(Boolean).length,
      (settings.universalKeys || []).filter((k) => k && k.enabled !== false).length
    );
    const perKey = Math.max(1, Math.min(3, Number(settings.perKeyConcurrency) || 2));
    const theoreticalConcurrency = computeDynamicConcurrency(keyCount, perKey);
    this._baseConcurrency = getSafeRuntimeConcurrency(theoreticalConcurrency, {
      isMobile: this._isMobile,
      allowAdvanced: Boolean(settings.advancedHighConcurrency)
    });
    this._poolMetrics = {
      totalCount: keyCount,
      healthyCount: keyCount,
      perKeyConcurrency: perKey,
      totalConcurrency: this._baseConcurrency
    };
    this._chapterQueue.setConcurrency(this._baseConcurrency);
    this._camera.setEnabled(settings.ttsAutoFollowCamera !== false);
    this._readingDirection = settings.ttsReadingDirection || "auto";
    this._verifyPassCount = 0;
    this._contextInvalidated = false;
    this._fatalAlert = null;

    if (this._enabled) {
      await this.scanPage();
      return;
    }
    this._enabled = true;
    this._seriesId = deriveSeriesId(typeof location !== "undefined" ? location.href : "");
    runtimeBridge.startKeepAlive();

    if (typeof IntersectionObserver !== "undefined" && !this._viewportObserver) {
      this._viewportObserver = new IntersectionObserver(
        (entries) => {
          if (!this._enabled) return;
          for (const entry of entries) {
            const rec = this._records.get(entry.target);
            if (!rec) continue;
            rec.inViewportWindow = Boolean(entry.isIntersecting);
            if (entry.isIntersecting) {
              const idx = this._offscreenBacklog.indexOf(rec);
              if (idx !== -1) this._offscreenBacklog.splice(idx, 1);
              const st = this._tracker.get(rec.id)?.status;
              if (st === "queued" && !this._chapterQueue.has(rec.id)) {
                this._enqueueRecordSequential(rec);
              }
            }
          }
        },
        { rootMargin: VIEWPORT_OBSERVER_MARGIN }
      );
    }

    this._resizeObserver = this._frameScheduler.createThrottledResizeObserver((targets) => {
      for (const target of targets) {
        const rec = this._records.get(target);
        if (!rec) continue;
        this._positionOverlay(rec);
        if (rec.blocks?.length && !this._virtualizer.isVirtualized(rec.id)) {
          this._frameScheduler.scheduleWhenIdle(`draw_${rec.id}`, () => this._renderAllBlocks(rec));
        }
      }
    }, 200);

    this._mutationObserver = this._frameScheduler.createFilteredMutationObserver(
      document.body,
      () => {
        if (this._enabled) this.scanPage();
      },
      600
    );

    if (typeof window !== "undefined") {
      window.addEventListener("resize", this._onResize, { passive: true });
      this._frameScheduler.attachPassiveScrollTracker(window);
      this._unsubScrollSettled = this._frameScheduler.onScrollSettled(() => {
        this._handleScrollSettled();
      });
    }

    if (settings.showFpsHud) {
      this._fpsHud.mount();
    }

    await this.scanPage();
  }

  _handleScrollSettled() {
    if (!this._enabled || typeof window === "undefined") return;
    const vh = window.innerHeight || 800;
    const sy = window.scrollY || 0;

    // 1. Evaluate ±3 viewport CanvasVirtualizer to reclaim far GPU memory
    this._virtualizer.evaluateViewport(sy, vh);

    // 2. Lane 0 Viewport-First Priority: immediately boost currently viewed image + 2 below it!
    let anchorOrder = -1;
    let bestDist = Infinity;
    for (const rec of this._recordOrder) {
      if (!rec.el?.isConnected) continue;
      const r = rec.el.getBoundingClientRect();
      if (r.bottom >= 0 && r.top <= vh) {
        const dist = Math.abs(r.top);
        if (dist < bestDist) {
          bestDist = dist;
          anchorOrder = rec.order;
        }
      }
    }
    if (anchorOrder >= 0) {
      this._chapterQueue.prioritizeViewport(anchorOrder, 2);
    }

    // Refresh viewport-windowed tile on ultra-tall (> 4096px) Webtoon strips ONLY if quantized tile shifted
    for (const rec of this._recordOrder) {
      if (!rec.el?.isConnected || !rec.blocks?.length || this._virtualizer.isVirtualized(rec.id)) continue;
      const paintedH = rec.painted?.renderedHeight || rec.height || 0;
      if (paintedH > MAX_CANVAS_HEIGHT) {
        const elRect = rec.el.getBoundingClientRect();
        if (elRect.bottom < -vh || elRect.top > vh * 2) continue;
        const tileCssH = Math.min(paintedH, ULTRA_TALL_TILE_CSS_HEIGHT);
        const rawTop = -elRect.top - (tileCssH - vh) / 2;
        const nextTileTop = Math.max(0, Math.min(paintedH - tileCssH, Math.round(rawTop / 256) * 256));
        const rState = getRecordWeakState(rec);
        if (Math.abs(nextTileTop - rState.tileTopCss) >= 128) {
          this._frameScheduler.scheduleMutate(`retile_${rec.id}`, () => this._renderAllBlocks(rec));
        }
      }
    }

    if (this._fpsHud) {
      const vStats = this._virtualizer.getStats();
      this._fpsHud.setMetrics({
        avgLatencyMs: this._stats?.avgLatencyMs || 0,
        extra: `Canvas ${vStats.activeCanvasCount}/${vStats.totalRegistered}`
      });
    }
  }

  jumpToPageIndex(zeroBasedIndex) {
    const idx = Math.max(0, Math.min(this._recordOrder.length - 1, Number(zeroBasedIndex) || 0));
    const rec = this._recordOrder[idx];
    if (!rec?.el?.isConnected) return false;
    rec.el.scrollIntoView({ behavior: "smooth", block: "start" });
    this._chapterQueue.prioritizeViewport(rec.order, 2);
    return true;
  }

  exportChapterSnapshot() {
    const pages = [];
    for (const rec of this._recordOrder) {
      if (!rec.blocks?.length) continue;
      pages.push({
        order: rec.order,
        pageNumber: rec.pageNumber,
        imageUrl: rec.imageUrl || "",
        width: rec.width || 0,
        height: rec.height || 0,
        blocks: rec.blocks.map((b) => ({
          box_2d: b.box_2d,
          translated: b.translated,
          original: b.original || "",
          kind: b.kind || "s",
          lang: b.lang || "",
          fg: b.fg || ""
        }))
      });
    }
    return {
      url: typeof location !== "undefined" ? location.href : "",
      title: typeof document !== "undefined" ? document.title : "",
      seriesId: this._seriesId,
      savedAt: Date.now(),
      pageCount: pages.length,
      pages
    };
  }

  restoreChapterSnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.pages) || snapshot.pages.length === 0) return 0;
    let restored = 0;
    for (const page of snapshot.pages) {
      const rec =
        this._recordOrder.find((r) => page.imageUrl && r.imageUrl === page.imageUrl) ||
        this._recordOrder[page.order];
      if (!rec || !Array.isArray(page.blocks)) continue;
      rec.blocks = page.blocks.slice();
      this._tracker.setState(rec.id, "done");
      this._renderAllBlocks(rec);
      restored++;
    }
    if (restored > 0) this._recomputeStats();
    return restored;
  }

  setFpsHudVisible(show) {
    if (show) this._fpsHud.mount();
    else this._fpsHud.destroy();
  }

  stop({ removeOverlays = true } = {}) {
    const wasEnabled = this._enabled;
    this._enabled = false;
    this._ttsActive = false;
    this._onBubbleJump = null;
    this._stopStallWatchdog();
    this._camera.cancel();
    if (wasEnabled) runtimeBridge.stopKeepAlive();
    this._viewportObserver?.disconnect();
    this._viewportObserver = null;
    this._mutationObserver?.disconnect();
    this._mutationObserver = null;
    this._resizeObserver?.disconnect();
    this._resizeObserver = null;
    this._unsubScrollSettled?.();
    this._unsubScrollSettled = null;
    this._frameScheduler.destroy();
    this._virtualizer.clear();
    this._workerBridge.dispose();
    this._fpsHud.destroy();
    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this._onResize);
    }
    clearTimeout(this._mutationTimer);
    this._mutationTimer = null;
    clearTimeout(this._passiveScanTimer);
    this._passiveScanTimer = null;
    clearTimeout(this._statsEmitTimer);
    this._statsEmitTimer = null;
    this._offscreenBacklog = [];

    this._chapterQueue.clear("Comic mode stopped");

    for (const [el, ports] of this._activePorts.entries()) {
      for (const p of ports) {
        try { p.disconnect(); } catch { /* ignore */ }
      }
      this._activePorts.delete(el);
    }

    try {
      globalThis.AndroidBridge?.cancelAllRequests?.();
    } catch {
      // non-fatal
    }

    if (removeOverlays) {
      for (const rec of this._records.values()) {
        clearTimeout(rec.fadeTimer);
        clearTimeout(rec.renderThrottleTimer);
        const rSt = recordRenderWeakState.get(rec);
        if (rSt?.stormTimer) clearTimeout(rSt.stormTimer);
        rec.fadeTimer = null;
        rec.renderThrottleTimer = null;
        releaseCanvasMemory(rec.canvas);
        releaseCanvasMemory(rec.sampleCanvas);
        rec.host?.remove();
        rec.sourceCleanup?.();
        rec.sourceCache = null;
        rec.sampleCanvas = null;
        rec.sampleCtx = null;
        rec.sampleImageData = null;
        rec.preparedPromise = null;
      }
      this._records.clear();
      this._recordsById.clear();
      this._recordOrder = [];
      this._tracker.clear();

      for (const [container, origPos] of this._modifiedContainers.entries()) {
        if (container?.isConnected) container.style.position = origPos;
      }
      this._modifiedContainers.clear();

      this._recomputeStats();
    }
  }

  resetForSpaNavigation(debounceMs = 450) {
    this._seriesId = deriveSeriesId(typeof location !== "undefined" ? location.href : "");
    this._contextBuffer.reset();
    const wasEnabled = this._enabled;
    this.stop({ removeOverlays: true });
    if (wasEnabled) {
      setTimeout(() => {
        if (!this._enabled) this.start();
      }, debounceMs);
    }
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
    target.preparedPromise = null;
    this._enqueueRecordSequential(target, { bypassCache: true, orderOverride: -1 });
    return true;
  }

  /**
   * 100% Non-Destructive Surgical Retry:
   * STRICTLY filters and queues ONLY records whose tracker status is `"error"`
   * (and inside multi-slice Manhwa images, retries ONLY the failed slices while keeping
   * all succeeded slices intact!). NEVER resets, clears, invalidates cache, or calls
   * Gemini API for any `"done"`, `"no_text"`, or `"safety_blocked"` image.
   */
  retryFailedImages({ slowSweep = false } = {}) {
    if (this._contextInvalidated) return 0;
    this._fatalAlert = null;
    const candidates = [];
    for (const rec of this._recordOrder) {
      if (!rec.el?.isConnected) continue;
      const st = this._tracker.get(rec.id)?.status;
      if (st !== "error") continue;
      if (rec.lastErrorCode === "CONTEXT_INVALIDATED" || rec.lastErrorCode === "NO_API_KEYS") continue;
      candidates.push(rec);
    }
    if (candidates.length === 0) return 0;

    if (slowSweep) {
      this._chapterQueue.setConcurrency(Math.max(1, Math.min(2, this._baseConcurrency)));
    } else {
      this._chapterQueue.setConcurrency(this._baseConcurrency);
      this._verifyPassCount = 0;
    }

    for (const rec of candidates) {
      const onlyFailedSlices = Boolean(rec.sliceResultsMap?.size > 0 && rec.failedSlices?.length > 0);
      rec.preparedPromise = null;
      if (rec.errBanner) rec.errBanner.hidden = true;
      this._tracker.setState(rec.id, "queued");
      this._enqueueRecordSequential(rec, { bypassCache: true, onlyFailedSlices });
    }
    this._recomputeStats();
    return candidates.length;
  }

  /**
   * Surgically retries ONE specific failed image (`imgId`) without touching any other image
   * (preserving already-succeeded slices if this is a multi-slice Manhwa strip).
   */
  retrySingleImage(imgId) {
    if (this._contextInvalidated) return false;
    this._fatalAlert = null;
    const rec = this._recordsById.get(imgId);
    if (!rec || !rec.el?.isConnected) return false;
    if (rec.lastErrorCode === "CONTEXT_INVALIDATED" || rec.lastErrorCode === "NO_API_KEYS") return false;

    const onlyFailedSlices = Boolean(rec.sliceResultsMap?.size > 0 && rec.failedSlices?.length > 0);
    rec.preparedPromise = null;
    if (rec.errBanner) rec.errBanner.hidden = true;
    this._tracker.setState(rec.id, "queued");
    this._enqueueRecordSequential(rec, { bypassCache: true, orderOverride: -1, onlyFailedSlices });
    this._recomputeStats();
    return true;
  }

  /**
   * Error Inspector Jump-To-Location:
   * Smoothly pans the camera straight to the exact failed image (or exact failed slice!),
   * activates a pulsing red/orange highlight border around it, and shows the inline error
   * banner with a 1-click `[↻ Dịch lại ảnh này]` button.
   */
  jumpToImage(imgId) {
    const rec = this._recordsById.get(imgId);
    if (!rec || !rec.el?.isConnected) return false;

    // Clear error highlight on other images cleanly
    for (const other of this._records.values()) {
      if (other !== rec && other.errorFocus) {
        other.errorFocus = false;
        other.wrap?.classList.remove("error-focus");
        if (other.errBanner) other.errBanner.hidden = true;
        if (other.blocks?.length || other.errorSliceNorms?.length) {
          this._renderAllBlocks(other);
        }
      }
    }

    const entry = this._tracker.get(rec.id);
    const pageNum = entry?.pageNumber || rec.pageNumber || rec.order + 1;
    const reason = entry?.reason || "Lỗi không xác định";
    const sliceTag =
      entry?.failedSlices?.length > 0 && (entry?.totalSlices || 1) > 1
        ? ` (Lát ${entry.failedSlices.join(",")}/${entry.totalSlices})`
        : "";

    rec.errorFocus = true;
    rec.wrap?.classList.add("error-focus");
    if (rec.errBanner && rec.errBannerText) {
      rec.errBannerText.textContent = `⚠ Ảnh #${pageNum}${sliceTag} bị lỗi: ${reason}`;
      rec.errBanner.hidden = false;
    }

    this._positionOverlay(rec);
    if (rec.errorSliceNorms?.length || rec.blocks?.length) {
      this._renderAllBlocks(rec);
    }

    const rect = rec.el.getBoundingClientRect();
    let targetCenterY = rect.top + Math.min(rect.height / 2, 320);
    if (rec.errorSliceNorms?.length > 0) {
      const [ny0, ny1] = rec.errorSliceNorms[0];
      targetCenterY = rect.top + ((ny0 + ny1) / 2) * rect.height;
    } else if (rect.height > 0 && rect.height <= 1200) {
      targetCenterY = rect.top + rect.height / 2;
    }

    this._camera.panToBubble({
      anchorEl: rec.el,
      bubbleViewportCenterY: targetCenterY,
      force: true,
      focusRatio: 0.5,
      deadzonePx: 12
    });
    return true;
  }

  _ensureWatchdogRunning() {
    if (!this._enabled || this._contextInvalidated || this._watchdogTimer) return;
    if (this._chapterQueue.activeCount === 0 && this._chapterQueue.size === 0) return;
    this._watchdogTimer = setInterval(() => {
      if (!this._enabled || this._contextInvalidated) {
        this._stopStallWatchdog();
        return;
      }
      this.runStallWatchdogTick(Date.now());
      if (this._chapterQueue.activeCount === 0 && this._chapterQueue.size === 0) {
        this._stopStallWatchdog();
      }
    }, WATCHDOG_INTERVAL_MS);
  }

  _startStallWatchdog() {
    this._ensureWatchdogRunning();
  }

  _stopStallWatchdog() {
    if (this._watchdogTimer) {
      clearInterval(this._watchdogTimer);
      this._watchdogTimer = null;
    }
  }

  /**
   * Lightweight On-Demand Stall Watchdog (runs every 10s ONLY while in-flight jobs > 0):
   *  - Reads ONLY in-memory tracker/queue maps (ZERO `scanPage()` DOM queries!).
   *  - Auto-clears interval as soon as active queue drains so 0 CPU is spent while idle.
   */
  runStallWatchdogTick(nowMs = Date.now()) {
    if (!this._enabled || this._contextInvalidated || this._fatalAlert) {
      this._stopStallWatchdog();
      return { rescuedCount: 0, resumedCount: 0 };
    }
    let rescuedCount = 0;
    let resumedCount = 0;

    for (const rec of this._recordOrder) {
      if (!rec.el?.isConnected) continue;
      const st = this._tracker.get(rec.id)?.status;
      if (
        st === "translating" &&
        rec.translatingStartedAt > 0 &&
        nowMs - rec.translatingStartedAt > this._stallThresholdMs
      ) {
        this._chapterQueue.cancel(rec.id, "Auto-Stall Watchdog (>25s)");
        const ports = this._activePorts.get(rec.el);
        if (ports) {
          for (const p of ports) {
            try { p.disconnect(); } catch { /* ignore */ }
          }
          ports.clear();
        }
        rec.activeSliceNorm = null;
        rec.translatingStartedAt = 0;
        rec.preparedPromise = null;
        rec.wrap?.classList.remove("translating");
        this._tracker.setState(rec.id, "queued");
        this._enqueueRecordSequential(rec, { bypassCache: false });
        rescuedCount++;
      }
    }

    if (this._chapterQueue.activeCount === 0 && this._chapterQueue.size === 0) {
      for (const rec of this._recordOrder) {
        if (!rec.el?.isConnected) continue;
        if (rec.inViewportWindow === false && this._offscreenBacklog.includes(rec)) continue;
        const st = this._tracker.get(rec.id)?.status;
        if (st !== "queued" && st !== "error") continue;
        if (rec.lastErrorCode === "CONTEXT_INVALIDATED" || rec.lastErrorCode === "NO_API_KEYS") continue;
        const onlyFailedSlices = Boolean(rec.sliceResultsMap?.size > 0 && rec.failedSlices?.length > 0);
        this._tracker.setState(rec.id, "queued");
        this._enqueueRecordSequential(rec, { bypassCache: st === "error", onlyFailedSlices });
        resumedCount++;
      }
    }

    if (rescuedCount > 0 || resumedCount > 0) {
      this._recomputeStats();
    }
    return { rescuedCount, resumedCount };
  }

  /**
   * Button `▶ Dịch tiếp`:
   * Re-scans the full chapter `#1 -> #N`, gathers ALL untranslated/stalled/error images
   * while STRICTLY SKIPPING 100% of `done` images (0 cache clears, 0 Gemini calls on `done`),
   * and launches parallel multi-key translation top-to-bottom!
   */
  async resumeUntranslatedImages() {
    if (this._contextInvalidated) return { queuedCount: 0, skippedDoneCount: 0 };
    this._fatalAlert = null;
    if (typeof document !== "undefined" && document.querySelectorAll) {
      await this.scanPage();
    }

    this._chapterQueue.setConcurrency(this._baseConcurrency);
    this._verifyPassCount = 0;

    let queuedCount = 0;
    let skippedDoneCount = 0;
    const nowMs = Date.now();

    for (const rec of this._recordOrder) {
      if (!rec.el?.isConnected) continue;
      const st = this._tracker.get(rec.id)?.status;
      if (st === "done") {
        skippedDoneCount++;
        continue;
      }
      if (st === "no_text" || st === "safety_blocked") continue;
      if (rec.lastErrorCode === "CONTEXT_INVALIDATED" || rec.lastErrorCode === "NO_API_KEYS") continue;

      if (st === "translating") {
        const isActuallyRunning = this._chapterQueue.has(rec.id);
        const isStalled = rec.translatingStartedAt > 0 && nowMs - rec.translatingStartedAt > 15000;
        if (isActuallyRunning && !isStalled) continue;
        this._chapterQueue.cancel(rec.id, "Resume reset stalled image");
        rec.activeSliceNorm = null;
        rec.translatingStartedAt = 0;
        rec.wrap?.classList.remove("translating");
      }

      const onlyFailedSlices = Boolean(rec.sliceResultsMap?.size > 0 && rec.failedSlices?.length > 0);
      rec.preparedPromise = null;
      if (rec.errBanner) rec.errBanner.hidden = true;
      this._tracker.setState(rec.id, "queued");
      this._enqueueRecordSequential(rec, {
        bypassCache: st === "error",
        onlyFailedSlices
      });
      queuedCount++;
    }

    this._recomputeStats();
    return { queuedCount, skippedDoneCount };
  }

  _flashRadarScanFrame() {
    if (typeof document === "undefined" || !document.body) return;
    try {
      const existing = document.getElementById("wipe-gemini-radar-flash");
      if (existing) existing.remove();
      const overlay = document.createElement("div");
      overlay.id = "wipe-gemini-radar-flash";
      overlay.setAttribute(OVERLAY_HOST_ATTR, "1");
      overlay.setAttribute(WIPE_EXT_ATTR, "1");
      overlay.style.cssText =
        `position:fixed;inset:8px;z-index:2147483635;pointer-events:none;border-radius:14px;` +
        `border:3px solid ${YELLOW_INDICATOR_COLOR};` +
        `box-shadow:inset 0 0 28px rgba(250,204,21,0.32),0 0 22px rgba(250,204,21,0.55);` +
        `transition:opacity 0.35s ease;opacity:1;`;
      document.body.appendChild(overlay);
      setTimeout(() => { overlay.style.opacity = "0"; }, 420);
      setTimeout(() => { overlay.remove(); }, 820);
    } catch {
      // ignore
    }
  }

  /**
   * Button `📸 Quét màn hình` (Capture & High-Recall Scan From Current Viewport):
   *  - Flashes a golden radar frame around the viewport
   *  - STRICTLY SKIPS 100% of already-completed (`done`) images
   *  - For on-screen missed/no_text/error/queued/stalled images: bypasses cache & fast-skip,
   *    forces High-Res (`1150px`) High-Recall scanning with `captureVisibleTab` fallback if canvas is locked!
   *  - Immediately checks 1 missed upper neighbor (if any), then sweeps down through the rest of the chapter!
   */
  async scanVisibleScreen() {
    if (this._contextInvalidated) {
      return { scannedVisibleCount: 0, queuedFollowupCount: 0, skippedDoneCount: 0 };
    }
    this._fatalAlert = null;
    this._flashRadarScanFrame();
    if (typeof document !== "undefined" && document.querySelectorAll) {
      await this.scanPage();
    }

    const vh = (typeof window !== "undefined" ? window.innerHeight : 800) || 800;
    const visibleIndices = [];
    let skippedDoneCount = 0;

    this._recordOrder.forEach((rec, idx) => {
      if (!rec.el?.isConnected) return;
      const rect = rec.el.getBoundingClientRect?.();
      if (!rect || rect.height <= 0) return;
      if (rect.bottom > 0 && rect.top < vh) {
        visibleIndices.push(idx);
      }
    });

    let scannedVisibleCount = 0;
    let queuedFollowupCount = 0;

    const launchHighRecall = (rec, orderOverride) => {
      const st = this._tracker.get(rec.id)?.status;
      if (st === "done") {
        skippedDoneCount++;
        return false;
      }
      if (st === "translating") {
        this._chapterQueue.cancel(rec.id, "Screen scan override");
        rec.activeSliceNorm = null;
        rec.translatingStartedAt = 0;
        rec.wrap?.classList.remove("translating");
      }
      rec.preparedPromise = null;
      if (rec.errBanner) rec.errBanner.hidden = true;
      this._tracker.setState(rec.id, "queued");
      this._enqueueRecordSequential(rec, {
        bypassCache: true,
        orderOverride,
        bypassFastSkip: true,
        highRecall: true,
        highResMaxWidth: 1150,
        allowVisibleTabFallback: true
      });
      return true;
    };

    // 1. Highest priority: on-screen missed images (no_text, error, queued, stalled translating — NEVER `done`)
    const handled = new Set();
    for (const idx of visibleIndices) {
      const rec = this._recordOrder[idx];
      if (!rec) continue;
      handled.add(idx);
      if (launchHighRecall(rec, -200 + idx)) scannedVisibleCount++;
    }

    // 2. Check immediate missed upper neighbor right above viewport (if not done)
    const firstVis = visibleIndices.length > 0 ? visibleIndices[0] : -1;
    if (firstVis > 0 && !handled.has(firstVis - 1)) {
      const aboveRec = this._recordOrder[firstVis - 1];
      const st = aboveRec ? this._tracker.get(aboveRec.id)?.status : null;
      if (aboveRec && st !== "done" && (st === "no_text" || st === "error" || st === "queued" || st === "translating")) {
        handled.add(firstVis - 1);
        if (launchHighRecall(aboveRec, -50)) queuedFollowupCount++;
      }
    }

    // 3. Sweep downwards through remaining untranslated images to end of chapter (skipping all `done`)
    const startAfter = visibleIndices.length > 0 ? visibleIndices[visibleIndices.length - 1] + 1 : 0;
    for (let i = startAfter; i < this._recordOrder.length; i++) {
      if (handled.has(i)) continue;
      const rec = this._recordOrder[i];
      if (!rec?.el?.isConnected) continue;
      const st = this._tracker.get(rec.id)?.status;
      if (st === "done") {
        skippedDoneCount++;
        continue;
      }
      if (st === "queued" || st === "error") {
        this._tracker.setState(rec.id, "queued");
        this._enqueueRecordSequential(rec, { bypassCache: st === "error" });
        queuedFollowupCount++;
      }
    }

    this._recomputeStats();
    return { scannedVisibleCount, queuedFollowupCount, skippedDoneCount };
  }

  /**
   * Builds a chapter-wide Bilingual Audio TTS playlist strictly ordered top-to-bottom (`#1 -> #N`)
   * with configurable Reading Direction (`auto` / `ltr` T→P / `rtl` P→T) & Band-Clustered ordering!
   */
  buildTtsPlaylist(onJumpCallback) {
    this._onBubbleJump = typeof onJumpCallback === "function" ? onJumpCallback : null;
    this._ttsActive = Boolean(onJumpCallback);

    const items = [];
    for (const rec of this._recordOrder) {
      if (!rec.el?.isConnected || !rec.blocks?.length) continue;
      if (rec.canvas?.style) {
        rec.canvas.style.pointerEvents = this._ttsActive ? "auto" : "none";
        rec.canvas.style.cursor = this._ttsActive ? "pointer" : "default";
      }

      const direction =
        this._readingDirection === "ltr" || this._readingDirection === "rtl"
          ? this._readingDirection
          : rec.isLikelyColor
            ? "ltr"
            : "rtl";
      const ordered = sortBubblesForReading(rec.blocks, direction);

      for (const bubble of ordered) {
        const idxInRec = rec.blocks.indexOf(bubble);
        const itemIndex = items.length;
        items.push({
          id: `${rec.id}:${idxInRec}`,
          rec,
          bubbleIndex: idxInRec,
          text: bubble.translated,
          translated: bubble.translated,
          original: bubble.original || "",
          sourceLang: bubble.sourceLang || "",
          onHighlight: () => {
            rec.readingBubbleIndex = idxInRec;
            this._renderAllBlocks(rec);
          },
          onFocusCamera: () => {
            this._focusBubbleWithCamera(rec, bubble);
          },
          onClear: () => {
            if (rec.readingBubbleIndex === idxInRec) {
              rec.readingBubbleIndex = -1;
              this._renderAllBlocks(rec);
            }
          }
        });
        bubble._ttsPlaylistIndex = itemIndex;
      }
    }
    return items;
  }

  _focusBubbleWithCamera(rec, bubble) {
    if (!rec?.canvas || !bubble?.box_2d) return;
    const cRect = rec.canvas.getBoundingClientRect();
    if (cRect.height <= 0) return;
    const [ymin, , ymax] = bubble.box_2d;
    const bubbleViewportCenterY = cRect.top + (((ymin + ymax) / 2) / 1000) * cRect.height;
    this._camera.panToBubble({
      anchorEl: rec.el,
      bubbleViewportCenterY
    });
  }

  clearTtsHighlight() {
    this._ttsActive = false;
    this._onBubbleJump = null;
    this._camera.cancel();
    for (const rec of this._records.values()) {
      rec.canvas.style.pointerEvents = "none";
      rec.canvas.style.cursor = "default";
      if (rec.readingBubbleIndex !== -1) {
        rec.readingBubbleIndex = -1;
        this._renderAllBlocks(rec);
      }
    }
  }

  /**
   * Gentle Background Prefetch + Auto-Verify Pass:
   *  - Once viewport images finish, gently prefetches ONE offscreen image at a time
   *    (pausing immediately whenever the user is scrolling!).
   *  - After backlog drains, runs up to 2 surgical retries on transient failures, then stops watchdog.
   */
  _onChapterQueueIdle() {
    if (!this._enabled || this._contextInvalidated || this._fatalAlert) {
      this._stopStallWatchdog();
      return;
    }

    // Gently dequeue 1 off-screen backlog image at a time ONLY when user is NOT scrolling!
    if (this._offscreenBacklog.length > 0) {
      if (this._frameScheduler.isActivelyScrolling) {
        this._frameScheduler.scheduleWhenIdle("offscreen_prefetch", () => this._onChapterQueueIdle());
        return;
      }
      while (this._offscreenBacklog.length > 0) {
        const nextRec = this._offscreenBacklog.shift();
        if (!nextRec?.el?.isConnected) continue;
        const st = this._tracker.get(nextRec.id)?.status;
        if (st === "queued") {
          this._enqueueRecordSequential(nextRec);
          return;
        }
      }
    }

    if (this._verifyPassCount < 2) {
      const failedRetried = this.retryFailedImages({ slowSweep: true });
      if (failedRetried > 0) {
        this._verifyPassCount++;
        return;
      }
    } else {
      this._chapterQueue.setConcurrency(this._baseConcurrency);
    }
    this._stopStallWatchdog();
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
      this._registerElement(el, 0);
    }
    const rec = this._records.get(el);
    if (!rec) return false;
    this._positionOverlay(rec);
    await this._translateSingleRecord(rec, { bypassCache: true, standalone: true });
    return true;
  }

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

    for (const rec of this._recordOrder) {
      if (!rec.el.isConnected) continue;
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

  /**
   * Permissive Zero-Skip Filter:
   * Only excludes tiny icons/buttons (< 220x220px) and flat horizontal ad banners.
   * NEVER skips dark/starry Manhwa panels or lazy-loaded chapter images!
   */
  _isValidComicElement(el, minSize = 220) {
    if (!el || !el.isConnected) return false;
    if (el.closest?.(`[${OVERLAY_HOST_ATTR}]`) || el.id?.startsWith("wipe-gemini-")) return false;

    const rect = el.getBoundingClientRect();
    const natW = el.tagName === "CANVAS" ? el.width : el.naturalWidth || 0;
    const natH = el.tagName === "CANVAS" ? el.height : el.naturalHeight || 0;
    const effW = Math.max(rect.width, natW);
    const effH = Math.max(rect.height, natH);

    const hasLazy = Boolean(
      el.tagName === "IMG" &&
        (el.getAttribute?.("data-src") ||
          el.getAttribute?.("data-original") ||
          el.getAttribute?.("data-lazy-src") ||
          el.getAttribute?.("data-url") ||
          el.getAttribute?.("data-srcset"))
    );

    if (el.tagName === "CANVAS" && (natW < minSize || natH < minSize)) return false;
    if (effW < minSize || effH < minSize) {
      if (!hasLazy) return false;
      if ((rect.width > 0 && rect.width < 120) || (rect.height > 0 && rect.height < 120)) return false;
    }

    if (rect.width > 0 && rect.height > 0) {
      const aspect = rect.width / rect.height;
      // Only skip flat horizontal ad banners
      if (aspect > 4.2 && rect.height < 240) return false;
    }

    const src = resolveImageSource(el);
    if (!src) return false;
    if (
      !src.startsWith("blob:") &&
      !src.startsWith("canvas:") &&
      /(logo|icon|avatar|emoji|favicon|badge|banner[-_]?ad|button|sprite)/i.test(src)
    ) {
      return false;
    }

    return true;
  }

  _resolveTargetContainerEl(el) {
    let container = el.parentElement;
    if (container && container.tagName === "PICTURE") {
      container = container.parentElement;
    }
    if (!container || container === document.documentElement) {
      container = document.body;
    }
    return container;
  }

  _resolveAnchorContainer(el, preReadPosition = null, preContainer = null) {
    const container = preContainer || this._resolveTargetContainerEl(el);
    const pos = preReadPosition ?? window.getComputedStyle(container).position;
    if (pos === "static") {
      if (!this._modifiedContainers.has(container)) {
        this._modifiedContainers.set(container, container.style.position || "");
      }
      container.style.position = "relative";
    }
    return container;
  }

  _schedulePassiveScan() {
    if (!this._enabled || this._passiveScanTimer) return;
    this._passiveScanTimer = setTimeout(() => {
      this._passiveScanTimer = null;
      if (!this._enabled) return;
      this.scanPage();
    }, 350);
  }

  /**
   * Lightweight single-image registration when a lazy-loaded `<img>` finishes loading
   * (0.15ms O(1) cost — translates seamlessly even while user is continuously scrolling!).
   */
  _onLazyImageLoaded(el) {
    if (!this._enabled || !el?.isConnected || this._records.has(el)) return;
    if ((el.naturalWidth || 0) < 180 || (el.naturalHeight || 0) < 180) return;
    if (!this._isValidComicElement(el, 180)) return;

    const scrollY = window.scrollY || document.documentElement?.scrollTop || 0;
    const scrollX = window.scrollX || document.documentElement?.scrollLeft || 0;
    const vh = window.innerHeight || 800;
    const painted = getPaintedImageRect(el);
    const rect = painted.rect;
    const container = this._resolveTargetContainerEl(el);
    const cRect = container.getBoundingClientRect ? container.getBoundingClientRect() : { top: 0, left: 0, width: 0, height: 0 };
    const cStyle = window.getComputedStyle ? window.getComputedStyle(container) : {};
    const cMetrics = {
      rect: cRect,
      position: cStyle.position || "relative",
      borderLeft: parseFloat(cStyle.borderLeftWidth) || 0,
      borderTop: parseFloat(cStyle.borderTopWidth) || 0,
      offsetWidth: container.offsetWidth || 0,
      offsetHeight: container.offsetHeight || 0,
      scrollLeft: container.scrollLeft || 0,
      scrollTop: container.scrollTop || 0
    };

    const rec = this._registerElement(el, rect.top + scrollY, {
      painted,
      container,
      cMetrics,
      docLeft: rect.left + scrollX
    });
    if (!rec) return;

    this._recordOrder = sortItemsTopToBottom(this._recordOrder);
    this._recordOrder.forEach((r, idx) => {
      r.order = idx;
      r.pageNumber = idx + 1;
      this._tracker.setPageNumber(r.id, idx + 1);
      this._chapterQueue.updateOrderIndex(r.id, idx);
    });

    const inWindow = rect.bottom >= -vh * 1.2 && rect.top <= vh * 2.8;
    rec.inViewportWindow = inWindow;
    if (inWindow) {
      this._enqueueRecordSequential(rec);
    } else if (!this._offscreenBacklog.includes(rec)) {
      this._offscreenBacklog.push(rec);
    }
    this._recomputeStats();
  }

  /**
   * Passive Zero-Network-Starvation Page Scanner:
   *  - NEVER mutates `img.src`, `img.crossOrigin`, `img.loading`, or `img.decoding`!
   *  - Registers ONLY naturally loaded comic images (`img.complete && naturalWidth >= 180 && naturalHeight >= 180`).
   *  - For unloaded lazy `<img>`, attaches ONE `{ once: true }` `load` listener (zero competing fetches!).
   *  - Enqueues ONLY images within the active viewport window (`-120% .. +180%`) immediately;
   *    off-screen images wait politely in `_offscreenBacklog` (1-by-1 background prefetch after viewport finishes!).
   */
  async scanPage() {
    if (!this._enabled) return;
    const settings = await this._getSettings();
    const minSize = Math.max(120, Number(settings.minImageSize) || 220);
    const minLoadedPx = Math.max(120, Math.min(minSize, 180));
    const scrollY = window.scrollY || document.documentElement?.scrollTop || 0;
    const scrollX = window.scrollX || document.documentElement?.scrollLeft || 0;
    const vh = window.innerHeight || 800;

    // Step 1: Read-only DOM collection — ZERO mutation of `img.src` / `img.crossOrigin` / `img.loading`!
    const rawEls = [...document.querySelectorAll("img, canvas")];
    const readyEls = [];
    for (const el of rawEls) {
      if (el.closest?.(`[${OVERLAY_HOST_ATTR}], [${WIPE_EXT_ATTR}='1']`) || el.id?.startsWith("wipe-gemini-")) {
        continue;
      }
      if (el.tagName === "IMG") {
        // Passive Image Observation: NEVER touch unloaded images — let browser finish naturally!
        if (!el.complete || (el.naturalWidth || 0) === 0 || (el.naturalHeight || 0) === 0) {
          if (!this._waitingForLoad.has(el)) {
            this._waitingForLoad.add(el);
            el.addEventListener?.(
              "load",
              () => {
                if (this._enabled) this._onLazyImageLoaded(el);
              },
              { once: true }
            );
          }
          continue;
        }
        if (el.naturalWidth < minLoadedPx || el.naturalHeight < minLoadedPx) continue;
      }
      readyEls.push(el);
    }

    // Step 2: STRICT ZERO-REFLOW BATCH READ PASS!
    // Read ALL geometry & computed styles in ONE batch BEFORE performing a single DOM write!
    const existingRects = [];
    for (const existing of this._recordOrder) {
      if (existing.el?.isConnected) {
        const r = existing.el.getBoundingClientRect();
        existing.docTop = r.top + scrollY;
        existing.docLeft = r.left + scrollX;
        existingRects.push({ el: existing.el, rect: r });
      }
    }

    const containerMetricsCache = new Map();
    const readContainerMetrics = (c) => {
      if (!c) return null;
      if (containerMetricsCache.has(c)) return containerMetricsCache.get(c);
      const cRect = c.getBoundingClientRect ? c.getBoundingClientRect() : { top: 0, left: 0, width: 0, height: 0 };
      const cStyle = window.getComputedStyle ? window.getComputedStyle(c) : {};
      const m = {
        rect: cRect,
        position: cStyle.position || "relative",
        borderLeft: parseFloat(cStyle.borderLeftWidth) || 0,
        borderTop: parseFloat(cStyle.borderTopWidth) || 0,
        offsetWidth: c.offsetWidth || 0,
        offsetHeight: c.offsetHeight || 0,
        scrollLeft: c.scrollLeft || 0,
        scrollTop: c.scrollTop || 0
      };
      containerMetricsCache.set(c, m);
      return m;
    };

    const positioned = [];
    for (const el of readyEls) {
      const isAlreadyRegistered = this._records.has(el);
      if (isAlreadyRegistered) {
        const existingItem = existingRects.find((x) => x.el === el);
        const rect = existingItem ? existingItem.rect : (el.getBoundingClientRect ? el.getBoundingClientRect() : { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 });
        positioned.push({
          el,
          rect,
          painted: null,
          container: null,
          cMetrics: null,
          docTop: rect.top + scrollY,
          docLeft: rect.left + scrollX
        });
        continue;
      }
      if (!this._isValidComicElement(el, minLoadedPx)) continue;
      const painted = getPaintedImageRect(el);
      const rect = painted.rect;
      const container = this._resolveTargetContainerEl(el);
      const cMetrics = readContainerMetrics(container);
      positioned.push({
        el,
        rect,
        painted,
        container,
        cMetrics,
        docTop: rect.top + scrollY,
        docLeft: rect.left + scrollX
      });
    }
    const sortedCandidates = sortItemsTopToBottom(positioned);

    // Step 2B: PURE WRITE PASS with <= 8ms Cooperative Frame-Yielding (0 Forced Reflows!)
    const newlyAdded = [];
    const nowFn = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    let sliceStartTs = nowFn();

    for (const item of sortedCandidates) {
      const el = item.el;
      if (this._records.has(el)) {
        const rec = this._records.get(el);
        const latestUrl = resolveImageSource(el);
        const curStatus = this._tracker.get(rec.id)?.status;
        if (latestUrl && latestUrl !== rec.imageUrl && curStatus !== "translating") {
          rec.imageUrl = latestUrl;
          rec.blocks = [];
          releaseCanvasMemory(rec.sampleCanvas);
          rec.sampleCanvas = null;
          rec.sampleCtx = null;
          rec.sampleImageData = null;
          rec.sampleW = 0;
          rec.sampleH = 0;
          rec.preparedPromise = null;
          this._clearCanvas(rec);
          this._tracker.setState(rec.id, "queued");
          newlyAdded.push(rec);
        }
        continue;
      }

      // Single-Canvas / Anti-Duplicate-Layer Guard using pre-measured rects (0 layout reads!)
      const elRect = item.rect;
      let overlapsRegistered = false;
      if (elRect.width > 40 && elRect.height > 40) {
        const elArea = elRect.width * elRect.height;
        for (const existing of existingRects) {
          if (existing.el === el) continue;
          const r2 = existing.rect;
          const iw = Math.min(elRect.right, r2.right) - Math.max(elRect.left, r2.left);
          const ih = Math.min(elRect.bottom, r2.bottom) - Math.max(elRect.top, r2.top);
          if (iw > 0 && ih > 0) {
            const inter = iw * ih;
            const minA = Math.min(elArea, Math.max(1, r2.width * r2.height));
            if (inter / minA >= 0.8) {
              overlapsRegistered = true;
              break;
            }
          }
        }
      }
      if (overlapsRegistered) continue;

      const rec = this._registerElement(el, item.docTop, {
        painted: item.painted,
        container: item.container,
        cMetrics: item.cMetrics,
        docLeft: item.docLeft
      });
      if (rec) {
        existingRects.push({ el, rect: elRect });
        const inWindow = item.rect.bottom >= -vh * 1.2 && item.rect.top <= vh * 2.8;
        rec.inViewportWindow = inWindow;
        newlyAdded.push(rec);
      }

      if (nowFn() - sliceStartTs > FRAME_COOP_YIELD_MS) {
        await new Promise((r) => setTimeout(r, 0));
        sliceStartTs = nowFn();
      }
    }

    // Step 3: Keep `_recordOrder` strictly sorted top -> bottom (`0 -> N-1`) using pre-measured docTop!
    this._recordOrder = sortItemsTopToBottom(this._recordOrder);
    this._recordOrder.forEach((rec, idx) => {
      rec.order = idx;
      rec.pageNumber = idx + 1;
      this._tracker.setPageNumber(rec.id, idx + 1);
      this._chapterQueue.updateOrderIndex(rec.id, idx);
    });

    // Step 4: Strict Viewport-Window Dispatch!
    // Enqueue ONLY images inside viewport window (`-120%..+180%`) immediately;
    // park distant images in `_offscreenBacklog` (prefetched gently 1-by-1 after viewport finishes!).
    const viewportBatch = [];
    for (const rec of newlyAdded) {
      if (rec.inViewportWindow !== false) {
        viewportBatch.push(rec);
      } else if (!this._offscreenBacklog.includes(rec)) {
        this._offscreenBacklog.push(rec);
      }
    }
    this._offscreenBacklog = sortItemsTopToBottom(this._offscreenBacklog);

    if (viewportBatch.length > 0) {
      this._scheduleSequentialRecords(viewportBatch, settings);
    } else if (this._chapterQueue.activeCount === 0 && this._offscreenBacklog.length > 0) {
      // If page opened scrolled somewhere with no newly-added viewport images, gently kick off 1 backlog item
      const firstBacklog = this._offscreenBacklog.shift();
      if (firstBacklog) this._enqueueRecordSequential(firstBacklog);
    }

    this._recomputeStats();
  }

  /**
   * Strict Top-to-Bottom Scheduler (`0 -> N-1`):
   * - First image runs standalone immediately so bubble #1 streams in ~0.5–0.8s!
   * - On Manhwa/Manhua chapters with many consecutive vertical panels (`enableTurboManhwaBatch`),
   *   groups 3–4 consecutive eligible panels into 1 compact JPEG batch (3–4× faster, 75% fewer calls)
   *   while maintaining strict ascending top-to-bottom order!
   */
  _scheduleSequentialRecords(records, settings) {
    if (!records || records.length === 0) return;
    const ordered = sortItemsTopToBottom(records);
    const forceManhwa = settings?.comicStyle === "manhwa" || settings?.comicStyle === "manhua";
    const forceManga = settings?.comicStyle === "manga";

    // Detect seamlessly stacked vertical Manhwa/Manhua webtoon strips (<= 8px gap between images)
    // while keeping spaced dense Japanese Manga pages 1-to-1 for maximum box_2d precision!
    let seamlessVerticalPairs = 0;
    for (let i = 1; i < Math.min(ordered.length, 6); i++) {
      const prevRect = ordered[i - 1].el.getBoundingClientRect();
      const curRect = ordered[i].el.getBoundingClientRect();
      if (prevRect.height > 100 && Math.abs(curRect.top - prevRect.bottom) <= 8) {
        seamlessVerticalPairs++;
      }
    }
    const isManhwaLongStrip = !forceManga && (forceManhwa || seamlessVerticalPairs >= 2);
    const enableTurbo = settings?.enableTurboManhwaBatch !== false && isManhwaLongStrip && ordered.length >= 4;

    if (!enableTurbo) {
      for (const rec of ordered) this._enqueueRecordSequential(rec);
      return;
    }

    // Always launch the very first image standalone for fastest Time-To-First-Bubble
    this._enqueueRecordSequential(ordered[0]);

    const rest = ordered.slice(1);
    const candidates = [];
    for (const rec of rest) {
      const natW = rec.el.tagName === "CANVAS" ? rec.el.width : rec.el.naturalWidth || rec.el.clientWidth || 0;
      const natH = rec.el.tagName === "CANVAS" ? rec.el.height : rec.el.naturalHeight || rec.el.clientHeight || 0;
      if (natW >= 250 && natH >= 250 && natH <= 1450) {
        candidates.push({ rec, imgId: rec.id, width: natW, height: natH });
      } else {
        this._enqueueRecordSequential(rec);
      }
    }

    if (candidates.length < 3) {
      for (const c of candidates) this._enqueueRecordSequential(c.rec);
      return;
    }

    const batches = planManhwaBatches(
      candidates.map((c) => ({ imgId: c.imgId, width: c.width, height: c.height })),
      {
        maxPerBatch: 4,
        maxStitchedHeight: 3200,
        targetWidth: Math.min(840, Number(settings.maxImageWidth) || 820),
        dividerHeight: 4
      }
    );

    for (const batch of batches) {
      if (batch.segments.length <= 1) {
        const rec = this._recordsById.get(batch.segments[0]?.imgId);
        if (rec) this._enqueueRecordSequential(rec);
      } else {
        this._enqueueTurboBatch(batch);
      }
    }
  }

  _enqueueTurboBatch(batch) {
    const firstRec = this._recordsById.get(batch.segments[0]?.imgId);
    if (!firstRec) return;
    const orderIndex = firstRec.order;

    for (const seg of batch.segments) {
      this._tracker.setState(seg.imgId, "queued");
    }
    this._recomputeStats();

    this._chapterQueue
      .enqueue({
        id: batch.batchId,
        orderIndex,
        run: (signal) => this._translateTurboBatch(batch, { signal })
      })
      .catch((err) => {
        if (err?.name !== "AbortError") {
          console.warn("[Wipe Gemini] Turbo batch error:", err?.message || err);
        }
      });
  }

  async _translateTurboBatch(batch, { signal = null } = {}) {
    const settings = await this._getSettings();
    const uncachedSegments = [];
    const sourceMap = new Map();

    // 1. Resolve cache hits individually first (0 API calls)
    for (const seg of batch.segments) {
      const rec = this._recordsById.get(seg.imgId);
      if (!rec || !rec.el.isConnected) continue;
      this._tracker.setState(rec.id, "translating");
      rec.translatingStartedAt = Date.now();
      rec.wrap?.classList.add("translating");
      this._setBadge(rec, "loading", "⚡ Quét nhanh…");

      const imageUrl = resolveImageSource(rec.el) || rec.imageUrl;
      rec.imageUrl = imageUrl;

      try {
        if (!imageUrl.startsWith("canvas:")) {
          const cacheRes = await sendMessageSafe(
            {
              type: "COMIC_CACHE_GET",
              imageUrl,
              targetLang: settings.targetLang,
              comicStyle: settings.comicStyle,
              includeSfx: settings.includeSfx
            },
            { retries: 2, timeoutMs: 10000, signal }
          );
          if (cacheRes?.ok && cacheRes.hit && Array.isArray(cacheRes.blocks)) {
            await this._hydrateCachedRecord(rec, imageUrl, cacheRes.blocks, settings);
            continue;
          }
        }

        const imgData = await acquireUntaintedImage(rec.el, imageUrl);
        rec.sourceCleanup?.();
        rec.sourceCache = imgData.source;
        rec.sourceCleanup = imgData.cleanup;
        rec.sampleCanvas = null;
        rec.sampleCtx = null;
        rec.sampleImageData = null;
        rec.width = imgData.width;
        rec.height = imgData.height;
        const pSample = imgData.source ? await this._prepareSampleCanvasAsync(rec, { keepSource: true }) : null;
        rec.isLikelyColor = pSample?.data
          ? detectColorComicFromRgba(pSample.data)
          : detectColorComic(imgData.source, imgData.width, imgData.height);

        sourceMap.set(rec.id, { source: imgData.source, isLikelyColor: rec.isLikelyColor });
        const scale = imgData.width > 820 ? 820 / imgData.width : 1;
        uncachedSegments.push({
          imgId: rec.id,
          width: Math.max(1, Math.round(imgData.width * scale)),
          height: Math.max(1, Math.round(imgData.height * scale)),
          origWidth: imgData.width,
          origHeight: imgData.height,
          scale
        });
      } catch (err) {
        rec.translatingStartedAt = 0;
        rec.wrap?.classList.remove("translating");
        this._handleRecordError(rec, err);
      }
    }

    this._recomputeStats();
    if (uncachedSegments.length === 0) return;

    if (uncachedSegments.length === 1) {
      const onlyRec = this._recordsById.get(uncachedSegments[0].imgId);
      if (onlyRec) await this._translateSingleRecord(onlyRec, { bypassCache: false, signal });
      return;
    }

    // Recompute exact vertical offsets including crisp 4px dividers
    const dividerHeight = batch.dividerHeight ?? 4;
    let y = 0;
    const stitchedWidth = Math.max(...uncachedSegments.map((s) => s.width));
    const activeBatch = {
      batchId: batch.batchId,
      stitchedWidth,
      stitchedHeight: 0,
      dividerHeight,
      segments: uncachedSegments.map((s, idx) => {
        if (idx > 0) y += dividerHeight;
        const out = { ...s, yOffset: y };
        y += s.height;
        return out;
      })
    };
    activeBatch.stitchedHeight = y;

    const leadRec = this._recordsById.get(activeBatch.segments[0].imgId);
    const liveByImg = new Map();
    for (const seg of activeBatch.segments) {
      const r = this._recordsById.get(seg.imgId);
      if (!r) continue;
      r.blocks = [];
      liveByImg.set(r.id, []);
      const { ctx, cssW, cssH } = this._prepareOverlayCanvas(r);
      ctx.clearRect(0, 0, cssW, cssH);
      this._prepareSampleCanvas(r, { keepSource: true });
      this._setBadge(r, "loading", `⚡ Turbo ${activeBatch.segments.length} ảnh…`);
    }

    try {
      const rendered = await renderTurboManhwaBatchAsync(activeBatch, sourceMap, settings);
      sourceMap.clear();
      for (const seg of activeBatch.segments) {
        const r = this._recordsById.get(seg.imgId);
        if (r) this._prepareSampleCanvas(r, { keepSource: false });
      }
      const seriesProfile = settings.seriesProfiles?.[this._seriesId] || null;

      const streamRes = await this._streamSliceWithBridge(
        leadRec,
        {
          imgId: activeBatch.batchId,
          requestId: `${activeBatch.batchId}_${Date.now()}`,
          priority: leadRec.order,
          base64Data: rendered.base64Data,
          mimeType: rendered.mimeType,
          width: rendered.width,
          height: rendered.height,
          sourceLang: settings.sourceLang,
          targetLang: settings.targetLang,
          comicStyle: settings.comicStyle,
          includeSfx: settings.includeSfx,
          compactOutput: settings.smartTokenSaver !== false,
          ttsAudioMode: settings.ttsAudioMode || "vi",
          contextText: this._contextBuffer.formatForPrompt(),
          seriesProfile
        },
        (rawBubble) => {
          const mapped = unmapStitchedBox(rawBubble.box_2d, activeBatch);
          if (!mapped) return;
          const targetRec = this._recordsById.get(mapped.imgId);
          if (!targetRec) return;
          const bucket = liveByImg.get(targetRec.id);
          const item = { ...rawBubble, box_2d: mapped.box_2d, _yellowUntil: performance.now() + 1200 };
          const reconciled = reconcileBubbles(bucket, item);
          liveByImg.set(targetRec.id, reconciled);
          targetRec.blocks = reconciled.slice();
          this._scheduleBatchedRender(targetRec, settings);
          this._setBadge(targetRec, "loading", `⚡ ${reconciled.length} thoại…`);
        },
        signal
      );

      rendered.base64Data = null;
      const fallbackMap = unmapStitchedBlocks(streamRes?.blocks || [], activeBatch);
      const wasSafety = Boolean(streamRes?.safetyBlocked);

      for (const seg of activeBatch.segments) {
        const r = this._recordsById.get(seg.imgId);
        if (!r) continue;
        r.translatingStartedAt = 0;
        r.wrap?.classList.remove("translating");
        const finalBlocks = liveByImg.get(r.id)?.length ? liveByImg.get(r.id) : fallbackMap.get(r.id) || [];
        r.blocks = finalBlocks;
        this._renderAllBlocks(r, settings);
        this._contextBuffer.pushLines(finalBlocks);

        if (finalBlocks.length > 0) {
          this._tracker.setState(r.id, "done", { items: finalBlocks });
          this._setBadge(r, "done", `✓ ${finalBlocks.length} thoại`);
          this._onPlaylistChanged?.();
        } else if (wasSafety) {
          this._tracker.setState(r.id, "safety_blocked", { reason: "Bị bộ lọc an toàn chặn" });
          this._setBadge(r, "muted", "Bị bộ lọc chặn");
        } else {
          this._tracker.setState(r.id, "no_text", { reason: "Không có thoại (NONE)" });
          this._setBadge(r, "muted", "Không thoại");
        }

        if (!r.imageUrl.startsWith("canvas:") && !wasSafety) {
          sendMessageSafe(
            {
              type: "COMIC_CACHE_SET",
              imageUrl: r.imageUrl,
              targetLang: settings.targetLang,
              comicStyle: settings.comicStyle,
              includeSfx: settings.includeSfx,
              blocks: finalBlocks.map(toPureCacheBlock),
              meta: { width: r.width, height: r.height, turboBatch: true }
            },
            { retries: 1, timeoutMs: 8000 }
          ).catch(() => {});
        }
      }
    } catch (err) {
      for (const seg of activeBatch.segments) {
        const r = this._recordsById.get(seg.imgId);
        if (r) {
          r.translatingStartedAt = 0;
          r.wrap?.classList.remove("translating");
          this._handleRecordError(r, err);
        }
      }
    } finally {
      this._recomputeStats();
    }
  }

  _registerElement(el, docTop = 0, preMeasured = null) {
    const imageUrl = resolveImageSource(el);
    if (!imageUrl) return null;

    const container = this._resolveAnchorContainer(
      el,
      preMeasured?.cMetrics?.position ?? null,
      preMeasured?.container ?? null
    );

    // STRICT "1 Image = 1 Overlay Canvas" Guard (zero layout reads unless stale hosts actually exist!):
    try {
      const staleHosts = container.querySelectorAll ? [...container.querySelectorAll(`[${OVERLAY_HOST_ATTR}]`)] : [];
      if (staleHosts.length > 0) {
        const elRect = preMeasured?.painted?.rect || el.getBoundingClientRect();
        const elArea = Math.max(1, elRect.width * elRect.height);
        for (const oldHost of staleHosts) {
          const ownerId = oldHost.getAttribute("data-wipe-owner-id");
          const ownerRec = ownerId ? this._recordsById.get(ownerId) : null;
          if (!ownerRec || !ownerRec.el?.isConnected || ownerRec.el === el) {
            oldHost.remove();
            continue;
          }
          const r2 = ownerRec.painted?.rect || ownerRec.el.getBoundingClientRect();
          const iw = Math.min(elRect.right, r2.right) - Math.max(elRect.left, r2.left);
          const ih = Math.min(elRect.bottom, r2.bottom) - Math.max(elRect.top, r2.top);
          if (iw > 0 && ih > 0 && (iw * ih) / Math.min(elArea, Math.max(1, r2.width * r2.height)) >= 0.7) {
            oldHost.remove();
          }
        }
      }
      container.querySelectorAll?.('canvas[data-comic-overlay="true"]').forEach((c) => c.remove());
    } catch {
      // non-fatal
    }

    const imgId = `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const host = document.createElement("div");
    host.setAttribute(OVERLAY_HOST_ATTR, "1");
    host.setAttribute(WIPE_EXT_ATTR, "1");
    host.setAttribute("data-wipe-owner-id", imgId);
    host.style.cssText =
      "position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:20;overflow:visible;";
    const shadow = host.attachShadow({ mode: "open" });
    const sharedSheet = getSharedOverlayStyleSheet();
    if (sharedSheet && Array.isArray(shadow.adoptedStyleSheets)) {
      shadow.adoptedStyleSheets = [sharedSheet];
      shadow.innerHTML = `
        <div class="wrap">
          <canvas data-comic-overlay="true" width="0" height="0"></canvas>
          <div class="err-banner" hidden>
            <span class="err-banner-text"></span>
            <button class="err-banner-btn" type="button">↻ Dịch lại ảnh này</button>
          </div>
          <div class="badge" hidden></div>
        </div>
      `;
    } else {
      shadow.innerHTML = `<style>${OVERLAY_SHADOW_CSS}</style>
        <div class="wrap">
          <canvas data-comic-overlay="true" width="0" height="0"></canvas>
          <div class="err-banner" hidden>
            <span class="err-banner-text"></span>
            <button class="err-banner-btn" type="button">↻ Dịch lại ảnh này</button>
          </div>
          <div class="badge" hidden></div>
        </div>`;
    }

    const wrap = shadow.querySelector(".wrap");
    const canvas = shadow.querySelector("canvas");
    // Override Chromium's default 300x150 <canvas> buffer -> 0 bytes VRAM until bubbles arrive!
    canvas.width = 0;
    canvas.height = 0;
    const badge = shadow.querySelector(".badge");
    const errBanner = shadow.querySelector(".err-banner");
    const errBannerText = shadow.querySelector(".err-banner-text");
    const errBannerBtn = shadow.querySelector(".err-banner-btn");
    host.dataset.wipeComicUi = "true";
    host.dataset.wipeExt = "1";
    canvas.setAttribute(WIPE_EXT_ATTR, "1");
    container.appendChild(host);

    const pageNumber = this._recordOrder.length + 1;
    const rec = {
      id: imgId,
      order: this._recordOrder.length,
      pageNumber,
      docTop,
      docLeft: preMeasured?.docLeft || 0,
      inViewportWindow: true,
      el,
      container,
      host,
      shadow,
      wrap,
      canvas,
      badge,
      errBanner,
      errBannerText,
      imageUrl,
      blocks: [],
      sliceResultsMap: new Map(),
      failedSlices: [],
      totalSlices: 1,
      errorFocus: false,
      errorSliceNorms: [],
      translatingStartedAt: 0,
      isLikelyColor: false,
      sourceCache: null,
      sourceCleanup: null,
      sampleCanvas: null,
      sampleCtx: null,
      sampleImageData: null,
      sampleW: 0,
      sampleH: 0,
      preparedPromise: null,
      width: 0,
      height: 0,
      painted: null,
      lastErrorCode: null,
      activeSliceNorm: null, // [ymin0..1, ymax0..1] for yellow active slice band
      readingBubbleIndex: -1,
      fadeTimer: null,
      renderThrottleTimer: null,
      pendingRenderSettings: null
    };

    errBannerBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.retrySingleImage(rec.id);
    });

    badge.addEventListener("click", (e) => {
      e.stopPropagation();
      const st = this._tracker.get(rec.id)?.status;
      if (st === "error") {
        this.retrySingleImage(rec.id);
      } else if (st === "done" || st === "no_text" || st === "safety_blocked") {
        rec.preparedPromise = null;
        this._enqueueRecordSequential(rec, { bypassCache: true, orderOverride: -1 });
      }
    });

    canvas.addEventListener("click", (e) => {
      if (!this._ttsActive || !this._onBubbleJump || !rec.blocks?.length) return;
      const cRect = canvas.getBoundingClientRect();
      if (cRect.width <= 0 || cRect.height <= 0) return;
      const nx = ((e.clientX - cRect.left) / cRect.width) * 1000;
      const ny = ((e.clientY - cRect.top) / cRect.height) * 1000;
      const hit = rec.blocks.find((b) => {
        const [y0, x0, y1, x1] = b.box_2d;
        return ny >= y0 - 15 && ny <= y1 + 15 && nx >= x0 - 15 && nx <= x1 + 15;
      });
      if (hit && Number.isInteger(hit._ttsPlaylistIndex)) {
        e.stopPropagation();
        this._onBubbleJump(hit._ttsPlaylistIndex);
      }
    });

    if (el.tagName === "IMG") {
      el.addEventListener("load", () => {
        this._positionOverlay(rec);
        if (rec.blocks?.length) this._renderAllBlocks(rec);
      });
    }

    this._records.set(el, rec);
    this._recordsById.set(imgId, rec);
    this._recordOrder.push(rec);
    this._tracker.register(imgId, "queued", pageNumber);
    this._positionOverlay(rec, preMeasured);
    // STRICT ANTI-LOOP: observe ONLY `el` (NEVER `container` shared across 100+ comic images!)
    this._resizeObserver?.observe(el);
    this._viewportObserver?.observe(el);
    this._virtualizer.register({
      id: rec.id,
      el: rec.el,
      canvas: rec.canvas,
      getItems: () => rec.blocks || [],
      onRestore: () => {
        this._frameScheduler.scheduleWhenIdle(`restore_${rec.id}`, () => {
          if (this._enabled && rec.blocks?.length) {
            this._renderAllBlocks(rec);
          }
        });
      }
    });
    return rec;
  }

  _positionOverlay(rec, preMeasured = null) {
    if (!rec.el.isConnected || !rec.container?.isConnected) {
      rec.host?.remove();
      return;
    }

    const painted = preMeasured?.painted || getPaintedImageRect(rec.el);
    rec.painted = painted;

    if (painted.renderedWidth <= 1 || painted.renderedHeight <= 1) {
      rec.host.style.display = "none";
      return;
    }

    const cm = preMeasured?.cMetrics || null;
    const cRect = cm ? cm.rect : rec.container.getBoundingClientRect();
    const cStyle = cm ? null : window.getComputedStyle(rec.container);
    const offsetW = cm ? cm.offsetWidth : rec.container.offsetWidth;
    const offsetH = cm ? cm.offsetHeight : rec.container.offsetHeight;
    // Compensate cleanly if the reader applies CSS transform/scale on the container
    const scaleX = offsetW > 0 ? cRect.width / offsetW : 1;
    const scaleY = offsetH > 0 ? cRect.height / offsetH : 1;
    const sx = Number.isFinite(scaleX) && scaleX > 0.05 ? scaleX : 1;
    const sy = Number.isFinite(scaleY) && scaleY > 0.05 ? scaleY : 1;

    const borderL = cm ? cm.borderLeft : parseFloat(cStyle.borderLeftWidth) || 0;
    const borderT = cm ? cm.borderTop : parseFloat(cStyle.borderTopWidth) || 0;
    const scrollL = cm ? cm.scrollLeft : rec.container.scrollLeft;
    const scrollT = cm ? cm.scrollTop : rec.container.scrollTop;

    const cOriginX = cRect.left + borderL * sx;
    const cOriginY = cRect.top + borderT * sy;

    const baseLeft = (painted.rect.left - cOriginX) / sx + scrollL;
    const baseTop = (painted.rect.top - cOriginY) / sy + scrollT;

    rec.host.style.display = "block";
    rec.host.style.overflow = painted.clipped ? "hidden" : "visible";

    if (painted.clipped) {
      rec.host.style.left = `${baseLeft + painted.contentX / sx}px`;
      rec.host.style.top = `${baseTop + painted.contentY / sy}px`;
      rec.host.style.width = `${painted.contentWidth / sx}px`;
      rec.host.style.height = `${painted.contentHeight / sy}px`;

      rec.canvas.style.left = `${(painted.offsetX - painted.contentX) / sx}px`;
      rec.canvas.style.top = `${(painted.offsetY - painted.contentY) / sy}px`;
      rec.canvas.style.width = `${painted.renderedWidth / sx}px`;
      rec.canvas.style.height = `${painted.renderedHeight / sy}px`;
    } else {
      rec.host.style.left = `${baseLeft + painted.offsetX / sx}px`;
      rec.host.style.top = `${baseTop + painted.offsetY / sy}px`;
      rec.host.style.width = `${painted.renderedWidth / sx}px`;
      rec.host.style.height = `${painted.renderedHeight / sy}px`;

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
    if (Number(err?.status) === 400 || /http 400/.test(lower)) {
      return "↻ Lỗi 400 payload";
    }
    if (err?.code === "NO_API_KEYS" || /no_api_keys|aistudio\.google\.com/.test(lower)) {
      return "↻ Cần API Key";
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

  _formatFriendlyErrorReason(err) {
    if (isContextInvalidatedError(err) || err?.code === "CONTEXT_INVALIDATED") {
      return CONTEXT_INVALIDATED_MESSAGE;
    }
    const raw = String(err?.message || err || "Lỗi không xác định");
    const lower = raw.toLowerCase();
    if (err?.code === "JOB_TIMEOUT" || err?.code === "CHUNK_IDLE_TIMEOUT" || err?.name === "TimeoutError" || /hết thời gian chờ|timeout/.test(lower)) {
      return "Hết thời gian chờ (Timeout)";
    }
    if (Number(err?.status) === 429 || /429|quota|rate limit|resource_exhausted/.test(lower)) {
      return "Quá tải API 429";
    }
    if (Number(err?.status) === 404 || /404|model.*not.*found|no longer available/.test(lower)) {
      return "Model không khả dụng (404)";
    }
    if (Number(err?.status) === 400 || /http 400/.test(lower)) {
      return "Lỗi định dạng payload (400)";
    }
    if (err?.code === "NO_API_KEYS" || /no_api_keys|aistudio\.google\.com/.test(lower)) {
      return "Chưa nhập Gemini API Key";
    }
    if (/json|parse|unexpected token|format/.test(lower)) {
      return "Lỗi định dạng phản hồi";
    }
    if (/chưa tải xong|naturalwidth/.test(lower)) {
      return "Ảnh chưa tải xong";
    }
    if (/could not establish connection|receiving end|port disconnected|sw_unreachable|mất kết nối/.test(lower)) {
      return "Mất kết nối Service Worker";
    }
    if (/failed to fetch|không đọc được|không thể tải|hotlink|cors|securityerror|blob|network/.test(lower)) {
      return "Lỗi mạng / không tải được ảnh";
    }
    return raw.slice(0, 72);
  }

  _enqueueRecordSequential(
    rec,
    {
      bypassCache = false,
      orderOverride = null,
      onlyFailedSlices = false,
      bypassFastSkip = false,
      highRecall = false,
      highResMaxWidth = 0,
      allowVisibleTabFallback = false
    } = {}
  ) {
    if (!rec || (!this._enabled && !bypassCache)) return;
    const curState = this._tracker.get(rec.id)?.status;
    if (!bypassCache && (curState === "done" || curState === "no_text" || curState === "translating")) return;

    const orderIndex = orderOverride !== null ? orderOverride : rec.order;
    this._tracker.setState(rec.id, "queued");
    this._recomputeStats();
    this._ensureWatchdogRunning();

    this._chapterQueue
      .enqueue({
        id: rec.id,
        orderIndex,
        run: (signal) =>
          this._translateSingleRecord(rec, {
            bypassCache,
            signal,
            onlyFailedSlices,
            bypassFastSkip,
            highRecall,
            highResMaxWidth,
            allowVisibleTabFallback
          })
      })
      .catch((err) => {
        if (err?.name !== "AbortError") {
          console.warn("[Wipe Gemini] Queue item error:", err?.message || err);
        }
      });
  }

  /**
   * Look-Ahead Pre-processing Pipeline (PC max 1 ahead, Mobile disabled):
   * NEVER mutates DOM `img.src` / `img.crossOrigin`; runs only on already-loaded images
   * using async non-blocking encoding (`OffscreenCanvas` worker or `buildCompressedSlicesAsync`).
   */
  _prewarmRecord(imgId) {
    const rec = this._recordsById.get(imgId);
    if (!rec || !rec.el.isConnected || rec.preparedPromise) return;
    if (rec.el.tagName === "IMG" && (!rec.el.complete || !rec.el.naturalWidth)) return;
    const st = this._tracker.get(rec.id)?.status;
    if (st !== "queued") return;

    rec.preparedPromise = (async () => {
      try {
        const settings = await this._getSettings();
        const imageUrl = resolveImageSource(rec.el) || rec.imageUrl;
        const natW = rec.el?.tagName === "IMG" ? rec.el.naturalWidth || 0 : 0;
        const natH = rec.el?.tagName === "IMG" ? rec.el.naturalHeight || 0 : 0;
        if (
          !this._hasCustomAcquireFn &&
          !globalThis.AndroidBridge &&
          natW >= 50 &&
          natH >= 50 &&
          /^(https?:|blob:|data:)/i.test(imageUrl) &&
          this._workerBridge?.isWorkerAvailable
        ) {
          const encProf = resolveTargetEncodeProfile(natW, natH, settings);
          const scale = natW > encProf.maxWidth ? encProf.maxWidth / natW : 1;
          const sliceRects = computeSlices(natW, natH);
          const workerPrepared = await this._workerBridge.decodeUrlSliceAndProxy({
            imageUrl,
            sliceRects,
            scale,
            quality: encProf.quality,
            proxyMaxW: MAX_SAMPLE_PROXY_WIDTH,
            proxyMaxH: MAX_SAMPLE_PROXY_HEIGHT
          });
          if (workerPrepared) {
            return { imageUrl, workerPrepared };
          }
        }
        const imgData = await acquireUntaintedImage(rec.el, imageUrl);
        if (imgData.nativeDirectUrl) {
          return { imageUrl, imgData, compressed: null };
        }
        const compressed = imgData.source
          ? await buildCompressedSlicesAsync(imgData.source, imgData.width, imgData.height, settings)
          : null;
        return { imageUrl, imgData, compressed };
      } catch {
        rec.preparedPromise = null;
        return null;
      }
    })();
  }

  /**
   * 256px Proxy Canvas Sampler (<= 1.5ms on Main Thread, STRICTLY 1 `getImageData` per image!):
   * Downscales source once to `<= 256px` wide, caches compact `sampleImageData` in RAM,
   * IMMEDIATELY releases `rec.sourceCache` (decoded full-res image) and zeroes out the temporary
   * proxy `<canvas>` (`width = 0; height = 0`) so 0 GPU VRAM is held!
   */
  async _prepareSampleCanvasAsync(rec, { keepSource = false } = {}) {
    if (!rec) return null;
    if (rec.sampleImageData && rec.sampleW > 0 && rec.sampleH > 0) {
      if (!keepSource && rec.sourceCache) {
        if (rec.sourceCache !== rec.el) rec.sourceCleanup?.();
        rec.sourceCleanup = null;
        rec.sourceCache = null;
      }
      return rec.sampleImageData;
    }
    if (!rec.sourceCache) return null;
    const sc = document.createElement("canvas");
    try {
      const srcW = Math.max(1, rec.width || 800);
      const srcH = Math.max(1, rec.height || 1100);
      const scale = Math.min(1, MAX_SAMPLE_PROXY_WIDTH / srcW, MAX_SAMPLE_PROXY_HEIGHT / srcH);
      const pw = Math.max(16, Math.round(srcW * scale));
      const ph = Math.max(16, Math.round(srcH * scale));
      sc.width = pw;
      sc.height = ph;
      const sctx = sc.getContext("2d", { willReadFrequently: true });
      await drawScaledOffThreadAsync(sctx, rec.sourceCache, 0, 0, srcW, srcH, 0, 0, pw, ph);
      rec.sampleImageData = sctx.getImageData(0, 0, pw, ph);
      rec.sampleW = pw;
      rec.sampleH = ph;
      rec.sampleCanvas = null;
      rec.sampleCtx = null;
      if (!keepSource) {
        if (rec.sourceCache !== rec.el) rec.sourceCleanup?.();
        rec.sourceCleanup = null;
        rec.sourceCache = null;
      }
      return rec.sampleImageData;
    } catch {
      return null;
    } finally {
      releaseCanvasMemory(sc);
    }
  }
  _prepareSampleCanvas(rec, { keepSource = false } = {}) {
    if (!rec) return null;
    if (rec.sampleImageData && rec.sampleW > 0 && rec.sampleH > 0) {
      if (!keepSource && rec.sourceCache) {
        if (rec.sourceCache !== rec.el) rec.sourceCleanup?.();
        rec.sourceCleanup = null;
        rec.sourceCache = null;
      }
      return rec.sampleImageData;
    }
    if (!rec.sourceCache) return null;
    const sc = document.createElement("canvas");
    try {
      const srcW = Math.max(1, rec.width || 800);
      const srcH = Math.max(1, rec.height || 1100);
      const scale = Math.min(1, MAX_SAMPLE_PROXY_WIDTH / srcW, MAX_SAMPLE_PROXY_HEIGHT / srcH);
      const pw = Math.max(16, Math.round(srcW * scale));
      const ph = Math.max(16, Math.round(srcH * scale));
      sc.width = pw;
      sc.height = ph;
      const sctx = sc.getContext("2d", { willReadFrequently: true });
      sctx.drawImage(rec.sourceCache, 0, 0, pw, ph);
      rec.sampleImageData = sctx.getImageData(0, 0, pw, ph);
      rec.sampleW = pw;
      rec.sampleH = ph;
      rec.sampleCanvas = null;
      rec.sampleCtx = null;
      if (!keepSource) {
        // Release full-res decoded HTMLImageElement reference immediately after extracting <=256px proxy!
        if (rec.sourceCache !== rec.el) {
          rec.sourceCleanup?.();
        }
        rec.sourceCleanup = null;
        rec.sourceCache = null;
      }
      return rec.sampleImageData;
    } catch {
      return null;
    } finally {
      releaseCanvasMemory(sc);
    }
  }

  /**
   * Hard-Clamped GPU Overlay Canvas (`MAX_CANVAS_WIDTH = 2048`, `MAX_CANVAS_HEIGHT = 4096`):
   *  - NEVER allocates a `<canvas>` wider than 2048px or taller than 4096px (eliminating Chromium
   *    Skia software-rasterization fallback & 200MB Webtoon white-screen OOM crashes!).
   *  - For ultra-tall Webtoon strips (`cssH > 4096px`), automatically positions a `<= 3072px`
   *    viewport-centered canvas tile and translates `ctx.setTransform(...)` so all `box_2d` coordinates
   *    stay locked 1:1 to the full image!
   */
  _prepareOverlayCanvas(rec) {
    this._positionOverlay(rec);
    const painted = rec.painted || getPaintedImageRect(rec.el);
    const cssW = Math.max(1, Math.round(painted.renderedWidth || rec.width || 600));
    const cssH = Math.max(1, Math.round(painted.renderedHeight || rec.height || 800));
    const rState = getRecordWeakState(rec);

    let tileTopCss = 0;
    let tileCssH = cssH;
    if (cssH > MAX_CANVAS_HEIGHT) {
      const vh = (typeof window !== "undefined" ? window.innerHeight : 800) || 800;
      const elRect =
        rec.el && typeof rec.el.getBoundingClientRect === "function"
          ? rec.el.getBoundingClientRect()
          : { top: 0, height: cssH };
      tileCssH = Math.min(cssH, ULTRA_TALL_TILE_CSS_HEIGHT);
      const rawTop = -elRect.top - (tileCssH - vh) / 2;
      const quantizedTop = Math.round(rawTop / 256) * 256;
      tileTopCss = Math.max(0, Math.min(cssH - tileCssH, quantizedTop));

      if (rec.canvas?.style && !painted.clipped) {
        rec.canvas.style.top = `${tileTopCss}px`;
        rec.canvas.style.height = `${tileCssH}px`;
      }
    }
    rState.tileTopCss = tileTopCss;
    rState.tileCssH = tileCssH;

    const maxDpr = this._perfProfile?.maxDpr || (this._isMobile ? 1.5 : 1.75);
    const rawDpr = Math.min(maxDpr, (typeof window !== "undefined" ? window.devicePixelRatio : 1) || 1);
    const effDpr = Math.min(
      rawDpr,
      MAX_CANVAS_WIDTH / Math.max(1, cssW),
      MAX_CANVAS_HEIGHT / Math.max(1, tileCssH)
    );

    const targetW = Math.max(1, Math.min(MAX_CANVAS_WIDTH, Math.round(cssW * effDpr)));
    const targetH = Math.max(1, Math.min(MAX_CANVAS_HEIGHT, Math.round(tileCssH * effDpr)));
    if (rec.canvas.width !== targetW || rec.canvas.height !== targetH) {
      rec.canvas.width = targetW;
      rec.canvas.height = targetH;
    }
    this._virtualizer.markActive(rec.id);
    if (rec.canvas.style) {
      rec.canvas.style.opacity = this._peeking ? "0" : "1";
    }
    const ctx = rec.canvas.getContext("2d");
    const scaleX = targetW / Math.max(1, cssW);
    const scaleY = targetH / Math.max(1, tileCssH);
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, -tileTopCss * scaleY);
    return { ctx, cssW, cssH, tileTopCss, tileCssH };
  }

  /**
   * Batched Atomic Render during SSE Streaming + 150ms Scroll-Freeze Guard:
   *  - Coalesces incoming bubbles so canvas redraws at most ONCE every 180ms.
   *  - If user is actively scrolling (`wheel`/`touchmove`/`scroll`), defers painting until
   *    150ms after scroll stops so 100% of frame budget goes to buttery-smooth scrolling!
   */
  _scheduleBatchedRender(rec, settings, delayMs = STREAM_RENDER_THROTTLE_MS) {
    if (!rec) return;
    rec.pendingRenderSettings = settings || rec.pendingRenderSettings;
    if (rec.renderThrottleTimer) return;
    rec.renderThrottleTimer = setTimeout(() => {
      rec.renderThrottleTimer = null;
      if (!rec.el?.isConnected) return;
      if (this._frameScheduler.isActivelyScrolling) {
        this._frameScheduler.scheduleWhenIdle(`stream_draw_${rec.id}`, () => {
          if (rec.el?.isConnected) this._renderAllBlocks(rec, rec.pendingRenderSettings || settings);
        });
        return;
      }
      this._renderAllBlocks(rec, rec.pendingRenderSettings || settings);
    }, delayMs);
  }

  _flushBatchedRender(rec, settings) {
    if (!rec) return;
    if (rec.renderThrottleTimer) {
      clearTimeout(rec.renderThrottleTimer);
      rec.renderThrottleTimer = null;
    }
    if (this._frameScheduler.isActivelyScrolling) {
      this._frameScheduler.scheduleWhenIdle(`flush_draw_${rec.id}`, () => {
        if (rec.el?.isConnected) this._renderAllBlocks(rec, settings || rec.pendingRenderSettings);
      });
      return;
    }
    this._renderAllBlocks(rec, settings || rec.pendingRenderSettings);
  }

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
    return res;
  }

  async _hydrateCachedRecord(rec, imageUrl, blocks, settings) {
    try {
      const imgData = await acquireUntaintedImage(rec.el, imageUrl);
      rec.sourceCleanup?.();
      rec.sourceCache = imgData.source;
      rec.sourceCleanup = imgData.cleanup;
      rec.sampleCanvas = null;
      rec.sampleCtx = null;
      rec.sampleImageData = null;
      rec.width = imgData.width;
      rec.height = imgData.height;
      rec.isLikelyColor = detectColorComic(imgData.source, imgData.width, imgData.height);
    } catch {
      // Fallback fill if untainted sample unavailable on cache hit
    }
    rec.blocks = deduplicateAndMergeBubbles(blocks);
    rec.activeSliceNorm = null;
    rec.wrap?.classList.remove("translating");
    this._renderAllBlocks(rec, settings);
    this._contextBuffer.pushLines(blocks);
    if (blocks.length > 0) {
      this._tracker.setState(rec.id, "done", { items: blocks });
      this._setBadge(rec, "done", `⚡ Cache (${blocks.length})`);
      this._onPlaylistChanged?.();
    } else {
      this._tracker.setState(rec.id, "no_text", { reason: "Không có thoại" });
      this._setBadge(rec, "muted", "Không thoại");
    }
  }

  async _translateSingleRecord(
    rec,
    {
      bypassCache = false,
      signal = null,
      standalone = false,
      onlyFailedSlices = false,
      bypassFastSkip = false,
      highRecall = false,
      highResMaxWidth = 0,
      allowVisibleTabFallback = false
    } = {}
  ) {
    if (!rec) return;
    if (this._contextInvalidated) {
      rec.lastErrorCode = "CONTEXT_INVALIDATED";
      this._tracker.setState(rec.id, "error", { reason: CONTEXT_INVALIDATED_MESSAGE });
      this._setBadge(rec, "error", "↻ Cần F5 trang", CONTEXT_INVALIDATED_MESSAGE);
      this._recomputeStats();
      return;
    }

    const surgicalSlices =
      onlyFailedSlices && rec.sliceResultsMap instanceof Map && rec.sliceResultsMap.size > 0 && rec.failedSlices?.length > 0;
    const prevFailedSliceSet = surgicalSlices ? new Set(rec.failedSlices) : null;

    this._tracker.setState(rec.id, "translating");
    rec.translatingStartedAt = Date.now();
    rec.lastErrorCode = null;
    if (!surgicalSlices) {
      rec.blocks = [];
      rec.sliceResultsMap = new Map();
      rec.failedSlices = [];
      rec.errorSliceNorms = [];
    }
    rec.activeSliceNorm = null;
    rec.wrap?.classList.remove("error-focus");
    if (rec.errBanner) rec.errBanner.hidden = true;
    rec.wrap?.classList.add("translating");
    this._recomputeStats();
    const pageTag = `#${rec.pageNumber || rec.order + 1}`;
    this._setBadge(
      rec,
      "loading",
      highRecall ? `📸 Quét nét cao ${pageTag}…` : surgicalSlices ? `⚡ Dịch bù ${pageTag}…` : `⚡ Đang dịch ${pageTag}…`
    );

    const settings = await this._getSettings();
    const imageUrl = resolveImageSource(rec.el) || rec.imageUrl;
    rec.imageUrl = imageUrl;

    try {
      if (!bypassCache && !surgicalSlices && !imageUrl.startsWith("canvas:")) {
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
          rec.translatingStartedAt = 0;
          await this._hydrateCachedRecord(rec, imageUrl, cacheRes.blocks, settings);
          return;
        }
      }

      // Reuse Look-Ahead pre-processed image/slices when ready (0ms wait!)
      let prewarmed = null;
      if (rec.preparedPromise && !highResMaxWidth) {
        prewarmed = await rec.preparedPromise;
        rec.preparedPromise = null;
      }

      // OFF-MAIN-THREAD WEB WORKER FAST PATH (0ms Main-Thread decode, slice, JPEG & 256px proxy!):
      let workerPrepared =
        prewarmed && prewarmed.imageUrl === imageUrl && prewarmed.workerPrepared
          ? prewarmed.workerPrepared
          : null;
      const natElW = rec.el?.tagName === "IMG" ? rec.el.naturalWidth || 0 : 0;
      const natElH = rec.el?.tagName === "IMG" ? rec.el.naturalHeight || 0 : 0;
      if (
        !workerPrepared &&
        !prewarmed &&
        !this._hasCustomAcquireFn &&
        !globalThis.AndroidBridge &&
        natElW >= 50 &&
        natElH >= 50 &&
        rec.el?.complete &&
        /^(https?:|blob:|data:)/i.test(imageUrl) &&
        this._workerBridge?.isWorkerAvailable
      ) {
        const encProf = resolveTargetEncodeProfile(natElW, natElH, settings, { highResMaxWidth });
        const scale = natElW > encProf.maxWidth ? encProf.maxWidth / natElW : 1;
        const sliceRects = computeSlices(natElW, natElH);
        workerPrepared = await this._workerBridge.decodeUrlSliceAndProxy({
          imageUrl,
          sliceRects,
          scale,
          quality: encProf.quality,
          proxyMaxW: MAX_SAMPLE_PROXY_WIDTH,
          proxyMaxH: MAX_SAMPLE_PROXY_HEIGHT
        });
      }

      let imgData;
      let proxySample = null;
      let slices;
      let isLikelyColor = false;

      if (workerPrepared) {
        rec.sourceCleanup?.();
        rec.sourceCache = null;
        rec.sourceCleanup = null;
        rec.sampleCanvas = null;
        rec.sampleCtx = null;
        rec.width = workerPrepared.width;
        rec.height = workerPrepared.height;
        if (workerPrepared.proxyRgba) {
          rec.sampleImageData = {
            data: workerPrepared.proxyRgba,
            width: workerPrepared.proxyW,
            height: workerPrepared.proxyH
          };
          rec.sampleW = workerPrepared.proxyW;
          rec.sampleH = workerPrepared.proxyH;
          proxySample = rec.sampleImageData;
        }
        imgData = { width: workerPrepared.width, height: workerPrepared.height, cropNorm: null };
        slices = workerPrepared.slices;
        isLikelyColor = workerPrepared.isLikelyColor;

        if (!bypassFastSkip && !surgicalSlices && proxySample) {
          const skipDecision = shouldConservativeSkipImage({
            rgba: proxySample.data,
            width: workerPrepared.width,
            height: workerPrepared.height,
            sampleWidth: rec.sampleW,
            sampleHeight: rec.sampleH,
            minSize: Math.min(180, Number(settings.minImageSize) || 180)
          });
          if (skipDecision.skip) {
            rec.translatingStartedAt = 0;
            rec.activeSliceNorm = null;
            rec.wrap?.classList.remove("translating");
            this._tracker.setState(rec.id, "no_text", { reason: skipDecision.reason });
            this._setBadge(rec, "muted", "Trống");
            return;
          }
        }
      } else {
        try {
          imgData =
            prewarmed && prewarmed.imageUrl === imageUrl
              ? prewarmed.imgData
              : await this._acquireImageFn(rec.el, imageUrl);
        } catch (acquireErr) {
          if (allowVisibleTabFallback) {
            imgData = await this._captureVisibleTabFn(rec.el);
          } else {
            throw acquireErr;
          }
        }

        rec.sourceCleanup?.();
        rec.sourceCache = imgData.source;
        rec.sourceCleanup = imgData.cleanup;
        rec.sampleCanvas = null;
        rec.sampleCtx = null;
        rec.sampleImageData = null;
        rec.width = imgData.width;
        rec.height = imgData.height;

        // Extract <=256px proxy buffer ONCE upfront via off-thread createImageBitmap
        proxySample = imgData.source ? await this._prepareSampleCanvasAsync(rec, { keepSource: true }) : null;

        // Conservative Fast-Skip Guard: skips ONLY 100% solid uniform blank spacers (variance < 4)
        if (!bypassFastSkip && !surgicalSlices && !imgData.cropNorm) {
          const thumb = proxySample
            ? { rgba: proxySample.data, width: rec.sampleW, height: rec.sampleH }
            : sampleFastSkipThumbnail(imgData.source, imgData.width, imgData.height);
          if (thumb) {
            const skipDecision = shouldConservativeSkipImage({
              rgba: thumb.rgba,
              width: imgData.width,
              height: imgData.height,
              sampleWidth: thumb.width,
              sampleHeight: thumb.height,
              minSize: Math.min(180, Number(settings.minImageSize) || 180)
            });
            if (skipDecision.skip) {
              this._prepareSampleCanvas(rec, { keepSource: false });
              rec.translatingStartedAt = 0;
              rec.activeSliceNorm = null;
              rec.wrap?.classList.remove("translating");
              this._tracker.setState(rec.id, "no_text", { reason: skipDecision.reason });
              this._setBadge(rec, "muted", "Trống");
              return;
            }
          }
        }

        isLikelyColor = proxySample?.data ? detectColorComicFromRgba(proxySample.data) : false;
        if (imgData.nativeDirectUrl) {
          // ZERO-HEAVY-IPC ANDROID PATH: pass tiny URL (< 300 bytes), let Kotlin OkHttp fetch & downscale!
          slices = [
            {
              slice: {
                y: 0,
                height: imgData.height,
                imageWidth: imgData.width,
                imageHeight: imgData.height
              },
              width: Math.min(this._perfProfile.maxWidth, imgData.width),
              height: Math.round((imgData.height * Math.min(this._perfProfile.maxWidth, imgData.width)) / Math.max(1, imgData.width)),
              mimeType: "image/jpeg",
              base64Data: null,
              nativeImageUrl: imgData.nativeDirectUrl
            }
          ];
        } else {
          const comp =
            prewarmed && prewarmed.imageUrl === imageUrl && prewarmed.compressed && !highResMaxWidth
              ? prewarmed.compressed
              : await buildCompressedSlicesAsync(imgData.source, imgData.width, imgData.height, settings, {
                  highResMaxWidth,
                  precomputedIsColor: proxySample?.data ? isLikelyColor : undefined
                });
          slices = comp.slices;
          isLikelyColor = comp.isLikelyColor;
        }
        // Immediately release full-res sourceCache reference now that slices + 256px proxy are ready!
        this._prepareSampleCanvas(rec, { keepSource: false });
      }
      rec.isLikelyColor = isLikelyColor;
      rec.totalSlices = slices.length;

      const remapIfCropped = (box2d) => {
        if (!imgData.cropNorm || !Array.isArray(box2d)) return box2d;
        const { x0, y0, x1, y1 } = imgData.cropNorm;
        const cw = Math.max(0.01, x1 - x0);
        const ch = Math.max(0.01, y1 - y0);
        return [
          Math.max(0, Math.min(1000, Math.round((y0 + (box2d[0] / 1000) * ch) * 1000))),
          Math.max(0, Math.min(1000, Math.round((x0 + (box2d[1] / 1000) * cw) * 1000))),
          Math.max(0, Math.min(1000, Math.round((y0 + (box2d[2] / 1000) * ch) * 1000))),
          Math.max(0, Math.min(1000, Math.round((x0 + (box2d[3] / 1000) * cw) * 1000)))
        ];
      };

      const { ctx, cssW, cssH } = this._prepareOverlayCanvas(rec);
      if (!surgicalSlices) ctx.clearRect(0, 0, cssW, cssH);
      this._prepareSampleCanvas(rec);

      const seriesProfile = settings.seriesProfiles?.[this._seriesId] || null;
      const liveRenderedBlocks = surgicalSlices ? (rec.blocks || []).slice() : [];
      const failedSliceNumbers = [];
      const failedSliceNorms = [];
      let lastSliceError = null;
      let anySafetyBlocked = false;

      // Strictly translate slices TOP -> BOTTOM (0 .. slices.length-1) — skipping already-succeeded slices on surgical retry!
      for (let i = 0; i < slices.length; i++) {
        if ((!this._enabled && !bypassCache && !standalone) || signal?.aborted) {
          throw Object.assign(new Error("Cancelled"), { name: "AbortError" });
        }
        const sliceNum = i + 1;
        if (prevFailedSliceSet && !prevFailedSliceSet.has(sliceNum) && rec.sliceResultsMap.has(i)) {
          continue;
        }

        const sliceObj = slices[i];
        // Cooperative Frame-Yielding: give browser a 16ms frame breather before launching next slice!
        if (i > 0) {
          await new Promise((r) => setTimeout(r, 16));
        }
        const slicePrefix = slices.length > 1 ? `Lát ${sliceNum}/${slices.length} · ` : "";
        const normTop = sliceObj.slice.y / Math.max(1, sliceObj.slice.imageHeight);
        const normBot = (sliceObj.slice.y + sliceObj.slice.height) / Math.max(1, sliceObj.slice.imageHeight);
        rec.activeSliceNorm = [normTop, normBot];
        this._scheduleBatchedRender(rec, settings, 32);
        this._setBadge(rec, "loading", `⚡ ${slicePrefix}Đang dịch…`);

        try {
          const streamRes = await this._streamSliceWithBridge(
            rec,
            {
              imgId: rec.id,
              requestId: `${rec.id}_s${i}_${Date.now()}`,
              priority: rec.order,
              base64Data: sliceObj.base64Data,
              nativeImageUrl: sliceObj.nativeImageUrl || "",
              pageUrl: typeof location !== "undefined" ? location.href : "",
              maxWidth: this._perfProfile.maxWidth,
              quality: this._perfProfile.jpegQuality,
              mimeType: sliceObj.mimeType,
              width: sliceObj.width,
              height: sliceObj.height,
              sourceLang: settings.sourceLang,
              targetLang: settings.targetLang,
              comicStyle: settings.comicStyle,
              includeSfx: settings.includeSfx,
              highRecall,
              compactOutput: settings.smartTokenSaver !== false,
              ttsAudioMode: settings.ttsAudioMode || "vi",
              contextText: this._contextBuffer.formatForPrompt(),
              seriesProfile
            },
            (rawBubble) => {
              const mappedBox = remapIfCropped(remapBoxFromSlice(rawBubble.box_2d, sliceObj.slice));
              const localY0 = rawBubble.box_2d?.[0] ?? 500;
              const localY1 = rawBubble.box_2d?.[2] ?? 500;
              const nearSeam =
                (sliceObj.slice.y > 0 && localY0 < 22) ||
                (sliceObj.slice.y + sliceObj.slice.height < sliceObj.slice.imageHeight && localY1 > 978);

              const mappedBubble = {
                ...rawBubble,
                box_2d: mappedBox,
                _nearSeam: nearSeam,
                _yellowUntil: performance.now() + 1200
              };
              const reconciled = reconcileBubbles(liveRenderedBlocks, mappedBubble);
              liveRenderedBlocks.length = 0;
              liveRenderedBlocks.push(...reconciled);
              rec.blocks = liveRenderedBlocks.slice();

              // Coalesced 180ms Batched Atomic Render during SSE streaming (zero per-bubble jank!)
              this._scheduleBatchedRender(rec, settings);
              this._setBadge(rec, "loading", `⚡ ${slicePrefix}${liveRenderedBlocks.length} thoại…`);
            },
            signal
          );

          sliceObj.base64Data = null;
          if (streamRes?.safetyBlocked) anySafetyBlocked = true;

          const sliceBlocks = (streamRes?.blocks || []).map((b) => ({
            ...b,
            box_2d: imgData.cropNorm ? remapIfCropped(b.box_2d) : b.box_2d
          }));
          rec.sliceResultsMap.set(i, { slice: sliceObj.slice, blocks: sliceBlocks });
          this._contextBuffer.pushLines(sliceBlocks);
        } catch (sliceErr) {
          sliceObj.base64Data = null;
          if (
            sliceErr?.name === "AbortError" ||
            isContextInvalidatedError(sliceErr) ||
            sliceErr?.code === "CONTEXT_INVALIDATED" ||
            sliceErr?.code === "NO_API_KEYS"
          ) {
            throw sliceErr;
          }
          failedSliceNumbers.push(sliceNum);
          failedSliceNorms.push([normTop, normBot]);
          lastSliceError = sliceErr;
        }
      }

      rec.activeSliceNorm = null;
      rec.translatingStartedAt = 0;
      rec.wrap?.classList.remove("translating");

      const orderedSucceeded = [];
      for (let i = 0; i < slices.length; i++) {
        if (rec.sliceResultsMap.has(i)) orderedSucceeded.push(rec.sliceResultsMap.get(i));
      }

      const rawMerged =
        slices.length > 1
          ? mergeSliceResults(orderedSucceeded, { iouThreshold: 0.30, containmentThreshold: 0.45 })
          : liveRenderedBlocks.length > 0
            ? liveRenderedBlocks
            : orderedSucceeded[0]?.blocks || [];
      const mergedBlocks = deduplicateAndMergeBubbles(rawMerged).map(toPureCacheBlock);
      rec.blocks = mergedBlocks;

      if (failedSliceNumbers.length > 0) {
        rec.failedSlices = failedSliceNumbers;
        rec.errorSliceNorms = failedSliceNorms;
        rec.lastErrorCode = lastSliceError?.code || (lastSliceError?.status ? `HTTP_${lastSliceError.status}` : "ERR");
        const friendlyReason = this._formatFriendlyErrorReason(lastSliceError);
        this._tracker.setState(rec.id, "error", {
          reason: friendlyReason,
          failedSlices: failedSliceNumbers,
          totalSlices: slices.length,
          items: mergedBlocks
        });
        const badgeTxt =
          slices.length > 1
            ? `↻ Lỗi lát ${failedSliceNumbers.join(",")}/${slices.length}`
            : this._formatShortErrorBadge(lastSliceError);
        this._setBadge(rec, "error", badgeTxt, `${friendlyReason} — Bấm để thử lại`);
        this._flushBatchedRender(rec, settings);
        return;
      }

      // 100% succeeded — clear any red error highlight & error banner cleanly!
      rec.failedSlices = [];
      rec.errorSliceNorms = [];
      rec.errorFocus = false;
      rec.wrap?.classList.remove("error-focus");
      if (rec.errBanner) rec.errBanner.hidden = true;

      this._flushBatchedRender(rec, settings);

      if (mergedBlocks.length > 0) {
        this._tracker.setState(rec.id, "done", {
          items: mergedBlocks,
          failedSlices: [],
          totalSlices: slices.length
        });
        this._setBadge(rec, "done", `✓ ${mergedBlocks.length} thoại`);
        this._onPlaylistChanged?.();
      } else if (anySafetyBlocked) {
        this._tracker.setState(rec.id, "safety_blocked", {
          reason: "Bị bộ lọc an toàn chặn",
          failedSlices: [],
          totalSlices: slices.length
        });
        this._setBadge(rec, "muted", "Bị bộ lọc chặn");
      } else {
        this._tracker.setState(rec.id, "no_text", {
          reason: "Không có thoại",
          failedSlices: [],
          totalSlices: slices.length
        });
        this._setBadge(rec, "muted", "Không thoại");
      }

      // Persist ONLY pure lightweight JSON (< 4 KB) ONCE after full image completes!
      if (!imageUrl.startsWith("canvas:") && !anySafetyBlocked && !imgData.cropNorm) {
        sendMessageSafe(
          {
            type: "COMIC_CACHE_SET",
            imageUrl,
            targetLang: settings.targetLang,
            comicStyle: settings.comicStyle,
            includeSfx: settings.includeSfx,
            blocks: mergedBlocks.map(toPureCacheBlock),
            meta: { width: rec.width, height: rec.height, slices: slices.length }
          },
          { retries: 1, timeoutMs: 8000 }
        ).catch(() => {});
      }
    } catch (err) {
      rec.activeSliceNorm = null;
      rec.translatingStartedAt = 0;
      rec.wrap?.classList.remove("translating");
      this._handleRecordError(rec, err);
    } finally {
      rec.translatingStartedAt = 0;
      this._recomputeStats();
    }
  }

  _scheduleYellowFadeRedraw(rec) {
    // No-op in v2.6.0+: removed recurring 320ms fade timer loop to eliminate GPU canvas redraw storms!
    if (rec?.fadeTimer) {
      clearTimeout(rec.fadeTimer);
      rec.fadeTimer = null;
    }
  }

  _handleRecordError(rec, err) {
    if (isContextInvalidatedError(err) || err?.code === "CONTEXT_INVALIDATED") {
      this._contextInvalidated = true;
      rec.lastErrorCode = "CONTEXT_INVALIDATED";
      this._tracker.setState(rec.id, "error", { reason: CONTEXT_INVALIDATED_MESSAGE });
      this._chapterQueue.clear(CONTEXT_INVALIDATED_MESSAGE);
      this._setBadge(rec, "error", "↻ Cần F5 trang", CONTEXT_INVALIDATED_MESSAGE);
      return;
    }
    if (err?.name === "AbortError") {
      this._tracker.setState(rec.id, "queued");
      this._setBadge(rec, "", "");
      return;
    }

    const diag = err?.diagnostics || classifyGeminiError(err, { pageNumber: rec.pageNumber || rec.order + 1 });
    rec.lastDiagnostics = diag;
    rec.lastErrorCode = diag.code || err?.code || (err?.status ? `HTTP_${err.status}` : "ERR");
    if (err?.sharedProjectWarning) {
      this._poolMetrics = { ...this._poolMetrics, sharedProjectWarning: err.sharedProjectWarning };
    }

    const fullReason = diag.userMessage || this._formatFriendlyErrorReason(err);
    this._tracker.setState(rec.id, "error", { reason: fullReason });

    // Never leave users spinning when 100% of Key×Model pairs are permanently exhausted / invalid or offline!
    const isFatalStop =
      Boolean(err?.fatalExhausted) ||
      diag.code === ERROR_CODES.QUOTA_DAILY_EXHAUSTED ||
      (diag.code === ERROR_CODES.AUTH_KEY_INVALID && diag.fatalIfAllExhausted) ||
      (diag.code === ERROR_CODES.REQUEST_SEND_FAILED && diag.subReason === "OFFLINE_OR_BLOCKED");

    if (isFatalStop) {
      this._fatalAlert = {
        code: diag.code,
        title: diag.title || fullReason,
        userMessage: fullReason,
        keySummary: err?.keySummary || "",
        sharedProjectWarning: err?.sharedProjectWarning || this._poolMetrics?.sharedProjectWarning || null,
        diagnostics: diag
      };
      this._chapterQueue.clear(diag.title || "Pool exhausted");
      this._setBadge(rec, "error", diag.code === ERROR_CODES.QUOTA_DAILY_EXHAUSTED ? "⛔ Hết quota ngày" : this._formatShortErrorBadge(err), fullReason);
    } else {
      this._setBadge(rec, "error", this._formatShortErrorBadge(err), `${fullReason}\n${diag.rawMessage || ""}`);
    }
  }

  _resolveOverlayMode(rec, settings) {
    const mode = this._overlayModeOverride || settings?.overlayMode || "auto";
    if (mode !== "auto") return mode;
    return rec.isLikelyColor ? "classic" : "wipe";
  }

  /**
   * Returns `{ data, width, height }` from the cached <= 256px RAM proxy buffer (`0` getImageData calls!).
   * Gracefully caches once if a synthetic `rec.sampleCtx` + `rec.sampleCanvas` was supplied by a caller/test.
   */
  _getSampleBuffer(rec) {
    if (!rec) return null;
    if (rec.sampleImageData?.data) {
      const w = rec.sampleW || rec.sampleImageData.width || rec.sampleCanvas?.width || 0;
      const h = rec.sampleH || rec.sampleImageData.height || rec.sampleCanvas?.height || 0;
      if (w > 0 && h > 0) return { data: rec.sampleImageData.data, width: w, height: h };
    }
    if (rec.sampleCtx && rec.sampleCanvas?.width > 0 && rec.sampleCanvas?.height > 0) {
      try {
        const w = rec.sampleCanvas.width;
        const h = rec.sampleCanvas.height;
        const img = rec.sampleCtx.getImageData(0, 0, w, h);
        if (img?.data) {
          rec.sampleImageData = { data: img.data, width: w, height: h };
          rec.sampleW = w;
          rec.sampleH = h;
          return { data: img.data, width: w, height: h };
        }
      } catch {
        return null;
      }
    }
    return null;
  }

  /**
   * Auto-Guard helper (ZERO `getImageData` calls! Reads from cached <= 256px proxy buffer
   * and memoizes result inside `bubbleRenderWeakCache` WeakMap — ZERO properties added to `block`!).
   */
  _isNoBoxBlock(rec, block) {
    if (!block) return false;
    if (block.type === "sfx" || block.type === "floating") return true;

    const sig = getBubbleBoxSig(block);
    const bCache = getBubbleWeakEntry(block);
    if (bCache.noBoxSig === sig && typeof bCache.noBox === "boolean") {
      return bCache.noBox;
    }

    let srcRgba = null;
    let patchW = 0;
    let patchH = 0;
    const sampleBuf = this._getSampleBuffer(rec);

    if (sampleBuf && Array.isArray(block.box_2d)) {
      const { core } = expandBoxPixels(block.box_2d, sampleBuf.width, sampleBuf.height, 0.02);
      const sub = extractSubRgbaFromBuffer(sampleBuf.data, sampleBuf.width, sampleBuf.height, core.x0, core.y0, core.x1, core.y1);
      if (sub && sub.width >= 6 && sub.height >= 6) {
        srcRgba = sub.data;
        patchW = sub.width;
        patchH = sub.height;
      }
    }

    const result = shouldForceNoBoxOverlay({
      box2d: block.box_2d,
      srcRgba,
      patchW,
      patchH,
      type: block.type
    });
    bCache.noBoxSig = sig;
    bCache.noBox = result;
    return result;
  }

  async _renderAllBlocks(rec, settingsArg = null, renderOpts = {}) {
    if (!rec) return;

    // OFF-SCREEN ZERO-PAINT GUARD:
    // Never waste Main-Thread CPU or GPU VRAM painting an image that has already scrolled far off-screen!
    // `rec.blocks` stays 100% preserved in RAM, and `CanvasVirtualizer`'s `onRestore` paints it in <3ms if scrolled back!
    if (
      this._enabled &&
      !renderOpts.forceOffscreen &&
      typeof window !== "undefined" &&
      rec.el &&
      typeof rec.el.getBoundingClientRect === "function"
    ) {
      const vh = window.innerHeight || 800;
      const er = rec.el.getBoundingClientRect();
      if (er.height > 0 && (er.bottom < -vh * 1.4 || er.top > vh * 2.1)) {
        const rawBlocks = rec.blocks || [];
        const rSt = getRecordWeakState(rec);
        if (rawBlocks.length > 0 && rSt.dedupRef !== rawBlocks) {
          const deduped = deduplicateAndMergeBubbles(rawBlocks);
          rec.blocks = deduped;
          rSt.dedupRef = deduped;
        }
        releaseCanvasMemory(rec.canvas);
        return;
      }
    }

    const renderStartTs = typeof performance !== "undefined" ? performance.now() : Date.now();
    const rState = getRecordWeakState(rec);

    // Runaway Render-Storm Kill-Switch (> 10 renders in 1 second on same image -> auto-debounce 500ms!)
    if (!renderOpts.bypassStormGuard) {
      if (renderStartTs - rState.windowStart > 1000) {
        rState.windowStart = renderStartTs;
        rState.renderCount = 0;
      }
      rState.renderCount += 1;
      if (rState.renderCount > RENDER_STORM_MAX_PER_SEC) {
        if (!rState.stormTimer) {
          console.warn(`[WipeGuard] Render storm detected on ${rec.id} (${rState.renderCount}/s) — debouncing 500ms`);
          rState.stormTimer = setTimeout(() => {
            rState.stormTimer = null;
            rState.windowStart = 0;
            rState.renderCount = 0;
            if (rec.el?.isConnected) {
              this._renderAllBlocks(rec, settingsArg, { bypassStormGuard: true });
            }
          }, 500);
        }
        return;
      }
    }

    const settings = settingsArg || (await this._getSettings());
    const { ctx, cssW, cssH, tileTopCss = 0, tileCssH = cssH } = this._prepareOverlayCanvas(rec);
    ctx.clearRect(0, tileTopCss, cssW, tileCssH);

    // Subtle golden scan band for the slice actively being translated right now
    if (Array.isArray(rec.activeSliceNorm)) {
      const [ny0, ny1] = rec.activeSliceNorm;
      const sy = ny0 * cssH;
      const sh = Math.max(12, (ny1 - ny0) * cssH);
      ctx.save();
      ctx.strokeStyle = YELLOW_INDICATOR_COLOR;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([8, 5]);
      ctx.strokeRect(2, sy + 2, Math.max(4, cssW - 4), Math.max(4, sh - 4));
      ctx.restore();
    }

    // Highlight exact failed slice(s) when user clicks "📍 Xem vị trí" in Error Inspector
    if (rec.errorFocus && Array.isArray(rec.errorSliceNorms) && rec.errorSliceNorms.length > 0) {
      ctx.save();
      ctx.strokeStyle = ERROR_INDICATOR_COLOR;
      ctx.lineWidth = 3.5;
      ctx.setLineDash([10, 6]);
      for (const [ny0, ny1] of rec.errorSliceNorms) {
        const sy = ny0 * cssH;
        const sh = Math.max(16, (ny1 - ny0) * cssH);
        ctx.strokeRect(3, sy + 3, Math.max(6, cssW - 6), Math.max(6, sh - 6));
      }
      ctx.restore();
    }

    const rawBlocks = rec.blocks || [];
    if (rawBlocks.length === 0) return;
    let blocks = rawBlocks;
    if (rState.dedupRef !== rawBlocks) {
      blocks = deduplicateAndMergeBubbles(rawBlocks);
      rec.blocks = blocks;
      rState.dedupRef = blocks;
    }

    this._prepareSampleCanvas(rec);
    const nowTs = typeof performance !== "undefined" ? performance.now() : Date.now();
    const indicatorsToDraw = [];
    const tileBottomCss = tileTopCss + tileCssH;
    const isUltraTallTiled = cssH > MAX_CANVAS_HEIGHT;

    // Partition into Group B (SFX/floating/Auto-Guard No-Box) vs Group A (White/Box Speech/Thought/Narration)
    // For ultra-tall (> 4096px) tiled canvases, skip off-tile bubbles outside `[tileTopCss - 120 .. tileBottomCss + 120]`!
    const groupAEntries = [];
    const groupBEntries = [];
    blocks.forEach((block, idx) => {
      if (isUltraTallTiled && Array.isArray(block.box_2d)) {
        const by0 = (Math.min(block.box_2d[0], block.box_2d[2]) / 1000) * cssH;
        const by1 = (Math.max(block.box_2d[0], block.box_2d[2]) / 1000) * cssH;
        if (by1 < tileTopCss - 120 || by0 > tileBottomCss + 120) return;
      }
      if (this._isNoBoxBlock(rec, block)) {
        groupBEntries.push({ block, idx });
      } else {
        groupAEntries.push({ block, idx });
      }
    });

    // Collision Avoidance: shift SFX away from speech bubbles (or hide if engulfed)
    const resolvedBBlocks = resolveSfxBubbleCollisions(
      groupBEntries.map((e) => e.block),
      groupAEntries.map((e) => e.block)
    );

    // Pairwise Collision Resolution across ALL Group A bubbles BEFORE layout & backdrop painting!
    const rawGroupARects = groupAEntries.map(({ block, idx }) => {
      const [y0, x0, y1, x1] = block.box_2d;
      const ymin = Math.min(y0, y1);
      const ymax = Math.max(y0, y1);
      const xmin = Math.min(x0, x1);
      const xmax = Math.max(x0, x1);
      return {
        idx,
        x: (xmin / 1000) * cssW,
        y: (ymin / 1000) * cssH,
        w: Math.max(20, ((xmax - xmin) / 1000) * cssW),
        h: Math.max(18, ((ymax - ymin) / 1000) * cssH)
      };
    });
    const safeGroupARects = resolveBoxCollisions(rawGroupARects, {
      margin: 4,
      canvasW: cssW,
      canvasH: cssH
    });

    const recordIndicator = (rect, block, origIdx) => {
      if (origIdx === rec.readingBubbleIndex) {
        indicatorsToDraw.push({ rect, mode: "reading", alpha: 1 });
      } else if (block._yellowUntil && block._yellowUntil > nowTs) {
        const remaining = block._yellowUntil - nowTs;
        const alpha = remaining < 350 ? Math.max(0.15, remaining / 350) : 1;
        indicatorsToDraw.push({ rect, mode: "translating", alpha });
      }
    };

    // STRICT ATOMIC 2-PASS DRAW ORDER (Zero overlapping text!):
    //   Stage 1: Group B (No-Box SFX/Floating — 0 background fills, stroked text only)
    //   Stage 2 (Pass 1): ALL Group A opaque backdrops clamped to collision-free safeBoxes
    //   Stage 3 (Pass 2): ALL Group A translated text ON TOP with mandatory `ctx.clip()` per bubble!
    resolvedBBlocks.forEach((resolvedBlock, bIdx) => {
      if (resolvedBlock.hidden) return;
      const origIdx = groupBEntries[bIdx].idx;
      const rect = this._drawSingleBlock(ctx, rec, resolvedBlock, cssW, cssH, settings, { forceNoBox: true });
      recordIndicator(rect, resolvedBlock, origIdx);
    });

    const groupATextPlans = [];
    const checkNow = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    this._inBatchRender = true;
    try {
      groupAEntries.forEach(({ block, idx }, aIdx) => {
        const safeRect = safeGroupARects[aIdx];
        const siblingRects = safeGroupARects.filter((_, j) => j !== aIdx);
        // 12ms Frame-Budget Guard: if image render exceeds 12ms, remaining bubbles use 0ms Fast Clean Backdrop!
        const fastCleanFallback = checkNow() - renderStartTs > IMAGE_RENDER_BUDGET_MS;
        const plan = this._planAndPaintGroupABackdrop(ctx, rec, block, cssW, cssH, settings, {
          safeRect,
          siblingRects,
          fastCleanFallback
        });
        groupATextPlans.push({ plan, block, idx });
      });
    } finally {
      this._inBatchRender = false;
      if (this._patchScratchCanvas) {
        releaseCanvasMemory(this._patchScratchCanvas);
      }
    }

    for (const { plan, block, idx } of groupATextPlans) {
      this._paintGroupAText(ctx, plan);
      recordIndicator(plan.rect, block, idx);
    }

    // Draw yellow active frames & pointer arrows ON TOP of all bubbles so they're unmistakably clear
    for (const ind of indicatorsToDraw) {
      this._drawYellowActiveIndicator(ctx, ind.rect, cssW, cssH, ind.mode, ind.alpha);
    }
  }

  _drawSingleBlock(ctx, rec, block, cssW, cssH, settings, options = {}) {
    const [rawY0, rawX0, rawY1, rawX1] = block.box_2d;
    const ymin = Math.min(rawY0, rawY1);
    const ymax = Math.max(rawY0, rawY1);
    const xmin = Math.min(rawX0, rawX1);
    const xmax = Math.max(rawX0, rawX1);

    const bx = (xmin / 1000) * cssW;
    const by = (ymin / 1000) * cssH;
    const bw = Math.max(18, ((xmax - xmin) / 1000) * cssW);
    const bh = Math.max(16, ((ymax - ymin) / 1000) * cssH);

    const effectiveMode = this._resolveOverlayMode(rec, settings);
    const fontFamily = getComicFontFamily(settings.comicFont);

    if (effectiveMode === "subtitle") {
      this._drawSubtitleBlock(ctx, block.translated, bx, by, bw, bh, fontFamily);
      return { x: bx, y: by, w: bw, h: bh };
    }

    // GROUP B (SFX / Floating / Auto-Guard): ZERO background rectangle, ZERO blur, ZERO gradient!
    const isNoBox = options.forceNoBox === true || (options.forceNoBox !== false && this._isNoBoxBlock(rec, block));
    if (isNoBox) {
      this._drawNoBoxSfxText(ctx, rec, block, bx, by, bw, bh, fontFamily, cssW, settings);
      return { x: bx, y: by, w: bw, h: bh };
    }

    // GROUP A: Stage 1 (Backdrop) + Stage 2 (Text ON TOP)
    const plan = this._planAndPaintGroupABackdrop(ctx, rec, block, cssW, cssH, settings);
    this._paintGroupAText(ctx, plan);
    return plan.rect;
  }

  /**
   * Stage 1 of Group A rendering:
   *  - Classifies TRUE center interior brightness (distinguishes spiky black aura with white center
   *    from solid black/dark bubbles!)
   *  - Executes Full-Bubble Flood-Fill + White-Margin Adjacent-Line Eraser + Guaranteed Opaque Backdrop
   *  - Returns text render plan for Stage 2 so NO backdrop can ever cover another bubble's text!
   */
  _planAndPaintGroupABackdrop(ctx, rec, block, cssW, cssH, settings, collisionCtx = null) {
    const [rawY0, rawX0, rawY1, rawX1] = block.box_2d;
    const ymin = Math.min(rawY0, rawY1);
    const ymax = Math.max(rawY0, rawY1);
    const xmin = Math.min(rawX0, rawX1);
    const xmax = Math.max(rawX0, rawX1);

    let bx = collisionCtx?.safeRect ? collisionCtx.safeRect.x : (xmin / 1000) * cssW;
    let by = collisionCtx?.safeRect ? collisionCtx.safeRect.y : (ymin / 1000) * cssH;
    let bw = collisionCtx?.safeRect ? collisionCtx.safeRect.w : Math.max(18, ((xmax - xmin) / 1000) * cssW);
    let bh = collisionCtx?.safeRect ? collisionCtx.safeRect.h : Math.max(16, ((ymax - ymin) / 1000) * cssH);
    const siblingRects = collisionCtx?.siblingRects || [];

    const effectiveMode = this._resolveOverlayMode(rec, settings);
    const fontFamily = getComicFontFamily(settings.comicFont);
    const sampleBuf = this._getSampleBuffer(rec);
    const fullRgba = sampleBuf?.data || null;
    const sampleW = sampleBuf?.width || 0;
    const sampleH = sampleBuf?.height || 0;
    const cacheSig = getBubbleBoxSig(block);

    if (effectiveMode === "subtitle") {
      return {
        subtitle: true,
        text: block.translated,
        fontFamily,
        rect: { x: bx, y: by, w: bw, h: bh }
      };
    }

    // 256px Proxy + WeakMap Memoized 3-Zone Pixel Analysis (ZERO properties on `block`, ZERO repeated `getImageData`!)
    const bCache = getBubbleWeakEntry(block);
    const fastCleanFallback = Boolean(collisionCtx?.fastCleanFallback);
    let coreRgba = null;
    let coreW = 0;
    let coreH = 0;
    let colorZones = bCache.colorZonesSig === cacheSig ? bCache.colorZones : null;

    if (!colorZones) {
      if (!fastCleanFallback && fullRgba && sampleW > 0 && sampleH > 0) {
        const { core } = expandBoxPixels(block.box_2d, sampleW, sampleH, 0.02);
        const sub = extractSubRgbaFromBuffer(fullRgba, sampleW, sampleH, core.x0, core.y0, core.x1, core.y1);
        if (sub && sub.width >= 4 && sub.height >= 4) {
          coreRgba = sub.data;
          coreW = sub.width;
          coreH = sub.height;
        }
      }
      colorZones = sampleBubbleColorZones(coreRgba, coreW, coreH, {
        darkBgHint: Boolean(block.darkBg)
      });
      bCache.colorZonesSig = cacheSig;
      bCache.colorZones = colorZones;
    }

    const isManhwaClassic = effectiveMode === "classic";
    const useUppercase =
      !isManhwaClassic &&
      settings?.mangaUppercase !== false &&
      block.type !== "thought" &&
      block.type !== "narration";
    const sanitizedText = sanitizeBubbleText(block.translated || "");
    const displayStr = useUppercase
      ? sanitizedText.toLocaleUpperCase("vi-VN")
      : sanitizedText;
    const fontStyle = block.type === "thought" ? "italic " : "";

    const previewStyle = resolveAdaptiveTextStyle(colorZones, {
      type: block.type,
      darkBgHint: Boolean(block.darkBg),
      fgColorHint: block.fgColor || null,
      text: displayStr,
      fontSize: 16,
      preset: settings?.colorPreset || "standard",
      customDarkBgTextColor: settings?.darkBgTextColor || DEFAULT_DARK_BG_TEXT_COLOR,
      preserveAccentColor: settings?.preserveAccentColor !== false
    });
    const effectiveDarkBg = previewStyle.effectiveDarkBg;
    const fontWeight = useUppercase || effectiveDarkBg || (block.fontScale || 2) >= 3 ? "800" : "700";

    // Measure original ink line height ONCE and cache normalized ratio in WeakMap!
    let measuredLineHeightCssPx = null;
    if (bCache.inkSig === cacheSig && bCache.inkNorm !== undefined) {
      if (bCache.inkNorm) {
        measuredLineHeightCssPx =
          bCache.inkNorm.ratio *
          (bCache.inkNorm.orientation === "vertical" ? cssW : cssH);
      }
    } else if (!fastCleanFallback) {
      if (!coreRgba && fullRgba && sampleW > 0 && sampleH > 0) {
        const { core } = expandBoxPixels(block.box_2d, sampleW, sampleH, 0.02);
        const sub = extractSubRgbaFromBuffer(fullRgba, sampleW, sampleH, core.x0, core.y0, core.x1, core.y1);
        if (sub) {
          coreRgba = sub.data;
          coreW = sub.width;
          coreH = sub.height;
        }
      }
      if (coreRgba && coreW >= 6 && coreH >= 6 && sampleH > 0) {
        const inkInfo = measureOriginalInkLineHeightPx(coreRgba, coreW, coreH, effectiveDarkBg);
        if (inkInfo?.lineHeightPx) {
          const ratio =
            inkInfo.orientation === "vertical"
              ? inkInfo.lineHeightPx / Math.max(1, sampleW)
              : inkInfo.lineHeightPx / Math.max(1, sampleH);
          bCache.inkNorm = { ratio, orientation: inkInfo.orientation };
          measuredLineHeightCssPx = ratio * (inkInfo.orientation === "vertical" ? cssW : cssH);
        } else {
          bCache.inkNorm = null;
        }
      } else {
        bCache.inkNorm = null;
      }
      bCache.inkSig = cacheSig;
    }

    // Layer 2: WeakMap-Cached 256px Full-Bubble Bounded Interior Flood-Fill (skipped automatically when >12ms budget!)
    let sampledBgHex = previewStyle.backdropHex || (effectiveDarkBg ? "#111111" : "#ffffff");
    let floodEnclosed = false;
    let innerRect = null;
    let rawInnerRect = null;
    let inscribedRect = null;

    if (!fastCleanFallback) {
      if (block.type === "narration") {
        const fillInfo = this._sampleNarrationOrGradient(rec, block, effectiveDarkBg, sampledBgHex);
        sampledBgHex = fillInfo.solidHex;
      } else if (fullRgba && sampleW > 0 && sampleH > 0) {
        const wipeRes = this._applyBubbleWipe(ctx, rec, block, cssW, cssH, effectiveDarkBg, sampledBgHex);
        if (wipeRes) {
          sampledBgHex = wipeRes.bgHex;
          floodEnclosed = Boolean(wipeRes.enclosed);
          innerRect = wipeRes.innerRect || null;
          rawInnerRect = wipeRes.rawInnerRect || null;
          inscribedRect = wipeRes.inscribedRect || null;
        }
      }
    }

    // Layer 3: White-Margin Adjacent-Line Eraser (WeakMap-cached, skipped in fastCleanFallback)
    let expandedByWhiteScan = false;
    if (!fastCleanFallback && !effectiveDarkBg && (block.type === "narration" || !floodEnclosed) && fullRgba && sampleW > 0 && sampleH > 0) {
      let adj = bCache.whiteAdjSig === cacheSig ? bCache.whiteAdj : null;
      if (!adj) {
        const proxyMaxGap = rec.height > 0 ? Math.max(8, Math.round((26 * sampleH) / rec.height)) : 26;
        adj = expandAdjacentWhiteBgLines({
          sampleRgba: fullRgba,
          sampleW,
          sampleH,
          boxRectPx: {
            x0: (xmin / 1000) * sampleW,
            y0: (ymin / 1000) * sampleH,
            x1: (xmax / 1000) * sampleW,
            y1: (ymax / 1000) * sampleH
          },
          maxGapPx: proxyMaxGap
        });
        bCache.whiteAdjSig = cacheSig;
        bCache.whiteAdj = adj;
      }
      if (adj?.expanded) {
        const scaleX = cssW / sampleW;
        const scaleY = cssH / sampleH;
        bx = adj.rect.x0 * scaleX;
        by = adj.rect.y0 * scaleY;
        bw = Math.max(18, (adj.rect.x1 - adj.rect.x0) * scaleX);
        bh = Math.max(16, (adj.rect.y1 - adj.rect.y0) * scaleY);
        sampledBgHex = settings?.colorPreset === "night_soft" ? "#F8F5EE" : "#ffffff";
        expandedByWhiteScan = true;
      }
    }

    // SmartBubbleInteriorSnap: for enclosed round speech/thought bubbles, ALWAYS snap strictly inside
    // the inscribed interior wall (`inscribedRect || innerRect`) so text & white wipe NEVER protrude outside!
    const isRoundBubble = block.type === "speech" || block.type === "thought";
    const snappedInner = floodEnclosed ? (inscribedRect || innerRect) : null;
    const rawLayoutArea = snappedInner || { x: bx, y: by, w: bw, h: bh };
    // Clamp flood-filled innerRect so it NEVER expands into a neighboring sibling bubble!
    const clampedLayoutArea =
      siblingRects.length > 0
        ? {
            x: Math.max(bx - 4, rawLayoutArea.x),
            y: Math.max(by - 4, rawLayoutArea.y),
            w: Math.min(bw + 8, rawLayoutArea.w),
            h: Math.min(bh + 8, rawLayoutArea.h)
          }
        : rawLayoutArea;
    const layoutArea = {
      x: clampedLayoutArea.x,
      y: clampedLayoutArea.y,
      w: Math.max(20, clampedLayoutArea.w),
      h: Math.max(18, clampedLayoutArea.h)
    };
    const desiredMaxExpandedW =
      floodEnclosed && snappedInner
        ? layoutArea.w // NEVER widen past the black border of an enclosed round bubble!
        : Math.min(cssW * 0.42, Math.max(bw * 2.2, 130));
    const safeMaxExpandedW = computeSafeExpandedWidth(layoutArea, siblingRects, {
      canvasW: cssW,
      desiredMaxWidth: desiredMaxExpandedW,
      margin: 4
    });

    const targetFontSize = computeOriginalScaleFontSize({
      boxWidth: layoutArea.w,
      boxHeight: layoutArea.h,
      fontScale: block.fontScale ?? 2,
      renderedWidth: cssW,
      isManhwa: rec.isLikelyColor || isManhwaClassic,
      type: block.type,
      originalLineHeightPx: measuredLineHeightCssPx,
      textLength: displayStr.length
    });

    const adaptiveLineHeight =
      previewStyle.strokeWidth >= 3
        ? Math.max(1.26, previewStyle.lineHeightMultiplier || 1.28)
        : useUppercase
          ? 1.18
          : 1.22;

    const layoutCacheKey = `${displayStr}|${Math.round(layoutArea.w)}|${Math.round(layoutArea.h)}|${Math.round(targetFontSize * 10)}|${Math.round(safeMaxExpandedW)}|${fontStyle}${fontWeight}|${fontFamily}|${adaptiveLineHeight}`;
    let layout = bCache.layoutKey === layoutCacheKey ? bCache.layoutVal : null;
    if (!layout) {
      layout = layoutVietnameseText(
        ctx,
        displayStr,
        layoutArea.w,
        layoutArea.h,
        targetFontSize,
        {
          fontFamily,
          fontWeight,
          fontStyle,
          lineHeight: adaptiveLineHeight,
          minFontSize: 9,
          maxFontSize: Math.max(targetFontSize * 1.18, 42),
          maxExpandedWidth: safeMaxExpandedW
        }
      );
      bCache.layoutKey = layoutCacheKey;
      bCache.layoutVal = layout;
    }

    const finalStyle = resolveAdaptiveTextStyle(colorZones, {
      type: block.type,
      darkBgHint: Boolean(block.darkBg),
      fgColorHint: block.fgColor || null,
      text: displayStr,
      fontSize: layout.fontSize,
      preset: settings?.colorPreset || "standard",
      customDarkBgTextColor: settings?.darkBgTextColor || DEFAULT_DARK_BG_TEXT_COLOR,
      preserveAccentColor: settings?.preserveAccentColor !== false
    });

    const backdrop = planGuaranteedBackdrop({
      boxRect: { x: bx, y: by, w: bw, h: bh },
      layoutWidth: layout.layoutWidth,
      layoutHeight: layout.layoutHeight,
      canvasW: cssW,
      canvasH: cssH,
      darkBg: effectiveDarkBg,
      sampledBgHex: finalStyle.backdropHex || sampledBgHex,
      type: block.type,
      floodEnclosed
    });

    // Strict Round-Bubble Interior Snap: when flood-fill cleanly wiped an enclosed round speech/thought bubble,
    // NEVER paint an overflowing white rectangle outside its black circular border!
    const snapStrictlyInsideFlood =
      !expandedByWhiteScan &&
      !finalStyle.gradientStops &&
      floodEnclosed &&
      Boolean(snappedInner) &&
      isRoundBubble;

    if (finalStyle.backdropMode === "gradient" && finalStyle.gradientStops) {
      const gradInfo = {
        isGradient: true,
        direction: "vertical",
        startHex: rgbArrayToHex(finalStyle.gradientStops.top),
        midHex: rgbArrayToHex(finalStyle.gradientStops.mid),
        endHex: rgbArrayToHex(finalStyle.gradientStops.bottom),
        solidHex: backdrop.fillHex
      };
      this._drawGuaranteedBackdrop(ctx, backdrop, gradInfo);
    } else if (block.type === "narration") {
      const fillInfo = expandedByWhiteScan
        ? null
        : this._sampleNarrationOrGradient(rec, block, effectiveDarkBg, backdrop.fillHex);
      this._drawGuaranteedBackdrop(ctx, backdrop, fillInfo);
    } else if (!snapStrictlyInsideFlood) {
      this._drawGuaranteedBackdrop(ctx, backdrop, null);
    }

    const drawCenterX = snapStrictlyInsideFlood ? layoutArea.x + layoutArea.w / 2 : backdrop.centerX;
    const drawCenterY = snapStrictlyInsideFlood ? layoutArea.y + layoutArea.h / 2 : backdrop.centerY;
    const clipRect = snapStrictlyInsideFlood
      ? { x: layoutArea.x - 1, y: layoutArea.y - 1, w: layoutArea.w + 2, h: layoutArea.h + 2 }
      : { x: backdrop.x, y: backdrop.y, w: backdrop.w, h: backdrop.h };

    return {
      subtitle: false,
      effectiveDarkBg,
      font: `${fontStyle}${fontWeight} ${layout.fontSize}px ${fontFamily}`,
      lines: layout.lines,
      lineHeight: layout.lineHeight,
      textStyle: {
        fillColor: finalStyle.fillColor,
        strokeColor: finalStyle.strokeColor,
        strokeWidth: finalStyle.strokeWidth,
        lineJoin: "round",
        lineCap: "round"
      },
      drawCenterX,
      drawCenterY,
      clipRect,
      rect: snapStrictlyInsideFlood
        ? layoutArea
        : { x: backdrop.x, y: backdrop.y, w: backdrop.w, h: backdrop.h }
    };
  }

  /**
   * Stage 2 of Group A rendering — Stroke-Behind-Fill Vietnamese Diacritics Safety + Hard `ctx.clip()`:
   * Always calls `ctx.beginPath(); ctx.rect(...); ctx.clip();` so NOT A SINGLE PIXEL
   * of one bubble's translated text can ever spill onto a neighboring bubble!
   */
  _paintGroupAText(ctx, plan) {
    if (!plan) return;
    if (plan.subtitle) {
      const r = plan.rect;
      this._drawSubtitleBlock(ctx, plan.text, r.x, r.y, r.w, r.h, plan.fontFamily);
      return;
    }

    ctx.save();
    if (plan.clipRect && typeof ctx.beginPath === "function" && typeof ctx.rect === "function" && typeof ctx.clip === "function") {
      ctx.beginPath();
      ctx.rect(plan.clipRect.x, plan.clipRect.y, plan.clipRect.w, plan.clipRect.h);
      ctx.clip();
    }
    ctx.font = plan.font;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const totalH = plan.lines.length * plan.lineHeight;
    const startY = plan.drawCenterY - totalH / 2;

    if (plan.textStyle.strokeColor && plan.textStyle.strokeWidth > 0) {
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.miterLimit = 2;
      ctx.lineWidth = plan.textStyle.strokeWidth;
      ctx.strokeStyle = plan.textStyle.strokeColor;
    }
    ctx.fillStyle = plan.textStyle.fillColor;

    for (let i = 0; i < plan.lines.length; i++) {
      const ly = startY + (i + 0.5) * plan.lineHeight;
      if (plan.textStyle.strokeColor && plan.textStyle.strokeWidth > 0) {
        ctx.strokeText?.(plan.lines[i], plan.drawCenterX, ly);
      }
      ctx.fillText(plan.lines[i], plan.drawCenterX, ly);
    }
    ctx.restore();
  }

  _drawGuaranteedBackdrop(ctx, backdrop, gradientFillInfo = null) {
    ctx.save();
    ctx.globalAlpha = 1.0;
    ctx.fillStyle = gradientFillInfo
      ? this._createFillStyle(ctx, backdrop.x, backdrop.y, backdrop.w, backdrop.h, gradientFillInfo)
      : backdrop.fillHex;
    ctx.beginPath();
    ctx.roundRect(backdrop.x, backdrop.y, backdrop.w, backdrop.h, backdrop.radius);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Draws the Yellow Active Indicator (`#FACC15` glowing frame + pointer arrow + mini pill)
   * pointing directly at the speech bubble being translated or read by Audio Chị Google!
   */
  _drawYellowActiveIndicator(ctx, rect, cssW, cssH, mode = "reading", alpha = 1) {
    const geom = computeYellowIndicatorGeometry({
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      canvasW: cssW,
      canvasH: cssH,
      mode
    });

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = geom.color;
    ctx.lineWidth = mode === "reading" ? 3.2 : 2.4;
    ctx.shadowColor = geom.glow;
    ctx.shadowBlur = mode === "reading" ? 14 : 10;

    // 1. Glowing golden frame around bubble
    ctx.beginPath();
    ctx.roundRect(geom.frame.x, geom.frame.y, geom.frame.w, geom.frame.h, geom.frame.radius);
    ctx.stroke();

    // 2. Yellow pointer triangle pointing directly at bubble
    ctx.fillStyle = geom.color;
    ctx.beginPath();
    ctx.moveTo(geom.arrow.tipX, geom.arrow.tipY);
    ctx.lineTo(geom.arrow.base1X, geom.arrow.base1Y);
    ctx.lineTo(geom.arrow.base2X, geom.arrow.base2Y);
    ctx.closePath();
    ctx.fill();

    // 3. Bright circular anchor dot behind arrow
    ctx.beginPath();
    ctx.arc(geom.dot.x, geom.dot.y, geom.dot.r, 0, Math.PI * 2);
    ctx.fill();

    // 4. Compact yellow status tag above frame
    ctx.shadowBlur = 4;
    ctx.font = "700 10.5px 'Be Vietnam Pro', system-ui, sans-serif";
    const textW = ctx.measureText(geom.label).width;
    const pillW = textW + 12;
    const pillH = 18;
    const px = Math.max(4, Math.min(cssW - pillW - 4, geom.frame.x + geom.frame.w / 2 - pillW / 2));
    const py = geom.frame.y >= pillH + 6 ? geom.frame.y - pillH - 4 : geom.frame.y + 4;

    ctx.fillStyle = "rgba(17, 24, 20, 0.92)";
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, pillH, 999);
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = geom.color;
    ctx.stroke();

    ctx.fillStyle = "#FEF08A";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(geom.label, px + pillW / 2, py + pillH / 2 + 0.5);
    ctx.restore();
  }

  /**
   * Cached 256px Full-Bubble Bounded Interior Flood-Fill:
   *  - Computes BFS flood-fill ONCE per bubble on the lightweight <= 256px proxy (< 0.8ms!)
   *  - Caches the tiny patch & geometry on `block._cachedWipe` so redraws run 0 BFS & 0 `getImageData`!
   *  - Releases temporary `patchCanvas` (`width = 0; height = 0`) immediately after `ctx.drawImage`.
   */
  _applyBubbleWipe(ctx, rec, block, cssW, cssH, darkBg, fallbackBgHex) {
    try {
      const sampleBuf = this._getSampleBuffer(rec);
      const fullRgba = sampleBuf?.data || null;
      const sampleW = sampleBuf?.width || 0;
      const sampleH = sampleBuf?.height || 0;
      if (!fullRgba || sampleW <= 0 || sampleH <= 0 || !Array.isArray(block?.box_2d)) return null;

      const sig = `${getBubbleBoxSig(block)}|${darkBg ? 1 : 0}|${fallbackBgHex || ""}`;
      const bCache = getBubbleWeakEntry(block);
      let cached = bCache.wipeSig === sig ? bCache.wipe : null;

      if (!cached) {
        const { expanded } = expandBoxPixels(block.box_2d, sampleW, sampleH, 0.06);
        const floodMarginX = Math.min(Math.round(sampleW * 0.34), Math.max(24, Math.round(expanded.width * 1.05)));
        const floodMarginY = Math.min(Math.round(sampleH * 0.22), Math.max(28, Math.round(expanded.height * 1.35)));
        const wx0 = Math.max(0, expanded.x0 - floodMarginX);
        const wy0 = Math.max(0, expanded.y0 - floodMarginY);
        const wx1 = Math.min(sampleW, expanded.x1 + floodMarginX);
        const wy1 = Math.min(sampleH, expanded.y1 + floodMarginY);
        const sub = extractSubRgbaFromBuffer(fullRgba, sampleW, sampleH, wx0, wy0, wx1, wy1);
        if (!sub || sub.width < 6 || sub.height < 6) return null;

        const wipeOut = buildBubbleWipePatch({
          srcRgba: sub.data,
          patchW: sub.width,
          patchH: sub.height,
          coreLocal: {
            x0: expanded.x0 - wx0,
            y0: expanded.y0 - wy0,
            x1: expanded.x1 - wx0,
            y1: expanded.y1 - wy0
          },
          darkBg,
          fallbackBgHex
        });

        cached = {
          wx0,
          wy0,
          patchW: sub.width,
          patchH: sub.height,
          expandedWidth: expanded.width,
          expandedHeight: expanded.height,
          outRgba: wipeOut.outRgba,
          bgHex: wipeOut.bgHex,
          enclosed: wipeOut.enclosed,
          innerBounds: wipeOut.innerBounds,
          inscribedBounds: wipeOut.inscribedBounds
        };
        bCache.wipeSig = sig;
        bCache.wipe = cached;
      }

      const scaleX = cssW / sampleW;
      const scaleY = cssH / sampleH;
      if (!this._patchScratchCanvas) {
        this._patchScratchCanvas = document.createElement("canvas");
      }
      const patchCanvas = this._patchScratchCanvas;
      try {
        patchCanvas.width = cached.patchW;
        patchCanvas.height = cached.patchH;
        patchCanvas.getContext("2d").putImageData(new ImageData(cached.outRgba, cached.patchW, cached.patchH), 0, 0);
        ctx.drawImage(
          patchCanvas,
          cached.wx0 * scaleX,
          cached.wy0 * scaleY,
          cached.patchW * scaleX,
          cached.patchH * scaleY
        );
      } finally {
        if (!this._inBatchRender) {
          releaseCanvasMemory(patchCanvas);
        }
      }

      let innerRect = null;
      let rawInnerRect = null;
      let inscribedRect = null;
      if (cached.enclosed && cached.innerBounds) {
        const iw = (cached.innerBounds.x1 - cached.innerBounds.x0) * scaleX;
        const ih = (cached.innerBounds.y1 - cached.innerBounds.y0) * scaleY;
        const maxW = Math.min(cssW * 0.72, cached.expandedWidth * scaleX * 2.8);
        const maxH = Math.min(cssH * 0.65, cached.expandedHeight * scaleY * 3.4);
        if (iw >= 20 && ih >= 20 && iw <= maxW && ih <= maxH) {
          rawInnerRect = {
            x: (cached.wx0 + cached.innerBounds.x0) * scaleX,
            y: (cached.wy0 + cached.innerBounds.y0) * scaleY,
            w: iw,
            h: ih
          };
          innerRect = {
            x: rawInnerRect.x + iw * 0.06,
            y: rawInnerRect.y + ih * 0.06,
            w: iw * 0.88,
            h: ih * 0.88
          };
          if (cached.inscribedBounds) {
            const insW = (cached.inscribedBounds.x1 - cached.inscribedBounds.x0) * scaleX;
            const insH = (cached.inscribedBounds.y1 - cached.inscribedBounds.y0) * scaleY;
            if (insW >= 18 && insH >= 16) {
              inscribedRect = {
                x: (cached.wx0 + cached.inscribedBounds.x0) * scaleX + insW * 0.03,
                y: (cached.wy0 + cached.inscribedBounds.y0) * scaleY + insH * 0.03,
                w: insW * 0.94,
                h: insH * 0.94
              };
            }
          }
        }
      }

      return { bgHex: cached.bgHex, wiped: true, enclosed: cached.enclosed, innerRect, rawInnerRect, inscribedRect };
    } catch {
      return null;
    }
  }

  /**
   * Read-only luminance sampler (reads directly from cached 256px proxy buffer — ZERO getImageData!).
   */
  _sampleAverageLuminanceReadOnly(rec, box2d, darkBgHint = false) {
    const fullRgba = rec?.sampleImageData?.data || null;
    const sampleW = rec?.sampleW || rec?.sampleImageData?.width || 0;
    const sampleH = rec?.sampleH || rec?.sampleImageData?.height || 0;
    if (!fullRgba || !sampleW || !sampleH || !Array.isArray(box2d)) {
      return darkBgHint ? 40 : 220;
    }
    try {
      const { core } = expandBoxPixels(box2d, sampleW, sampleH, 0.02);
      const sub = extractSubRgbaFromBuffer(fullRgba, sampleW, sampleH, core.x0, core.y0, core.x1, core.y1);
      if (!sub) return darkBgHint ? 40 : 220;
      const { data, width: pw, height: ph } = sub;
      const sx = Math.max(1, Math.floor(pw / 16));
      const sy = Math.max(1, Math.floor(ph / 16));
      let sum = 0;
      let cnt = 0;
      for (let y = 0; y < ph; y += sy) {
        for (let x = 0; x < pw; x += sx) {
          const i = (y * pw + x) * 4;
          sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          cnt++;
        }
      }
      return cnt > 0 ? sum / cnt : darkBgHint ? 40 : 220;
    } catch {
      return darkBgHint ? 40 : 220;
    }
  }

  _sampleNarrationOrGradient(rec, block, darkBg, fallbackHex) {
    const sampleBuf = this._getSampleBuffer(rec);
    const fullRgba = sampleBuf?.data || null;
    const sampleW = sampleBuf?.width || 0;
    const sampleH = sampleBuf?.height || 0;
    if (!fullRgba || !sampleW || !sampleH || !Array.isArray(block?.box_2d)) {
      return { isGradient: false, solidHex: fallbackHex || "#ffffff" };
    }
    const sig = `${getBubbleBoxSig(block)}|${darkBg ? 1 : 0}|${fallbackHex || ""}`;
    const bCache = getBubbleWeakEntry(block);
    if (bCache.gradSig === sig && bCache.gradInfo) {
      return bCache.gradInfo;
    }
    try {
      const { core } = expandBoxPixels(block.box_2d, sampleW, sampleH, 0.05);
      const sub = extractSubRgbaFromBuffer(fullRgba, sampleW, sampleH, core.x0, core.y0, core.x1, core.y1);
      if (!sub) return { isGradient: false, solidHex: fallbackHex || "#ffffff" };
      const info = sampleGradientFill(sub.data, sub.width, sub.height, darkBg, fallbackHex);
      bCache.gradSig = sig;
      bCache.gradInfo = info;
      return info;
    } catch {
      return { isGradient: false, solidHex: fallbackHex || "#ffffff" };
    }
  }

  _createFillStyle(ctx, x, y, w, h, fillInfo) {
    if (fillInfo?.isGradient && typeof ctx.createLinearGradient === "function") {
      const grad =
        fillInfo.direction === "horizontal"
          ? ctx.createLinearGradient(x, y, x + w, y)
          : ctx.createLinearGradient(x, y, x, y + h);
      grad.addColorStop(0, fillInfo.startHex);
      if (fillInfo.midHex) grad.addColorStop(0.5, fillInfo.midHex);
      grad.addColorStop(1, fillInfo.endHex);
      return grad;
    }
    return fillInfo?.solidHex || "#ffffff";
  }

  _drawSubtitleBlock(ctx, text, x, y, w, h, fontFamily) {
    const fitted = layoutVietnameseText(ctx, text, Math.max(w, 110), Math.max(h, 30), 16, {
      fontFamily,
      fontWeight: "700",
      minFontSize: 12,
      maxFontSize: 20,
      paddingX: 6,
      paddingY: 4
    });

    const totalH = fitted.lines.length * fitted.lineHeight + 8;
    const pillW = Math.max(52, fitted.maxLineWidth + 16);
    const px = x + w / 2 - pillW / 2;
    const py = y + h / 2 - totalH / 2;

    ctx.save();
    ctx.fillStyle = "rgba(11, 20, 17, 0.88)";
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, totalH, 7);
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

  /**
   * Group B Renderer (SFX / Floating Text Outside White Bubbles):
   * Draws ONLY crisp bold/italic text with thick contrasting outline stroke + soft shadow.
   * ZERO background rectangles, ZERO blur, ZERO gradient — preserves 100% of artwork underneath!
   */
  _drawNoBoxSfxText(ctx, rec, block, x, y, w, h, fontFamily, cssW = 800, settings = null) {
    const displayStr = sanitizeBubbleText(block.translated || "").toLocaleUpperCase("vi-VN");
    const targetFontSize = computeOriginalScaleFontSize({
      boxWidth: w,
      boxHeight: h,
      fontScale: block.fontScale ?? 3,
      renderedWidth: cssW,
      type: "sfx"
    });
    const fitted = layoutVietnameseText(ctx, displayStr, Math.max(w * 1.15, 64), Math.max(h * 1.15, 28), targetFontSize, {
      fontFamily,
      fontWeight: "800",
      fontStyle: "italic ",
      minFontSize: 13,
      maxFontSize: 44,
      lineHeight: 1.26,
      paddingX: 2,
      paddingY: 2
    });

    const sfxSig = getBubbleBoxSig(block);
    const bCache = getBubbleWeakEntry(block);
    let zones = bCache.sfxZonesSig === sfxSig ? bCache.sfxZones : null;
    if (!zones) {
      let sfxRgba = null;
      let sw = 0;
      let sh = 0;
      const sampleBuf = this._getSampleBuffer(rec);
      if (sampleBuf && Array.isArray(block.box_2d)) {
        const { core } = expandBoxPixels(block.box_2d, sampleBuf.width, sampleBuf.height, 0.02);
        const sub = extractSubRgbaFromBuffer(sampleBuf.data, sampleBuf.width, sampleBuf.height, core.x0, core.y0, core.x1, core.y1);
        if (sub && sub.width >= 4 && sub.height >= 4) {
          sfxRgba = sub.data;
          sw = sub.width;
          sh = sub.height;
        }
      }
      zones = sampleBubbleColorZones(sfxRgba, sw, sh, { darkBgHint: Boolean(block.darkBg) });
      bCache.sfxZonesSig = sfxSig;
      bCache.sfxZones = zones;
    }
    const style = resolveAdaptiveTextStyle(zones, {
      type: "sfx",
      darkBgHint: Boolean(block.darkBg),
      fontSize: fitted.fontSize,
      preset: settings?.colorPreset || "standard",
      customDarkBgTextColor: settings?.darkBgTextColor || DEFAULT_DARK_BG_TEXT_COLOR
    });

    ctx.save();
    ctx.font = `italic 800 ${fitted.fontSize}px ${fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.miterLimit = 2;
    ctx.lineWidth = Math.max(4, style.strokeWidth || fitted.fontSize * 0.22);
    ctx.strokeStyle = style.strokeColor || "#09090B";
    ctx.shadowColor = style.shadowColor || "rgba(0, 0, 0, 0.65)";
    ctx.shadowBlur = 4;
    ctx.fillStyle = style.fillColor || "#FFE600";

    const totalH = fitted.lines.length * fitted.lineHeight;
    const startY = y + h / 2 - totalH / 2;
    for (let i = 0; i < fitted.lines.length; i++) {
      const ly = startY + (i + 0.5) * fitted.lineHeight;
      ctx.strokeText(fitted.lines[i], x + w / 2, ly);
      ctx.fillText(fitted.lines[i], x + w / 2, ly);
    }
    ctx.restore();
  }

  _buildStatsSnapshot() {
    for (const [el, rec] of this._records.entries()) {
      if (!el.isConnected) {
        this._tracker.remove(rec.id);
      }
    }
    return {
      ...this._tracker.getSummary(),
      poolMetrics: { ...this._poolMetrics },
      fatalAlert: this._fatalAlert ? { ...this._fatalAlert } : null,
      sharedProjectWarning:
        this._poolMetrics?.sharedProjectWarning || this._fatalAlert?.sharedProjectWarning || null,
      contextInvalidated: this._contextInvalidated
    };
  }

  _recomputeStats() {
    this._stats = this._buildStatsSnapshot();
    const isUrgent = !this._enabled || Boolean(this._fatalAlert) || this._contextInvalidated;
    this._emitStats(isUrgent);
  }

  _emitStats(immediate = false) {
    const now = Date.now();
    if (immediate || now - this._lastStatsEmitAt >= STATS_THROTTLE_MS) {
      clearTimeout(this._statsEmitTimer);
      this._statsEmitTimer = null;
      this._lastStatsEmitAt = now;
      this._onProgress(this.stats);
      return;
    }
    if (!this._statsEmitTimer) {
      const wait = Math.max(32, STATS_THROTTLE_MS - (now - this._lastStatsEmitAt));
      this._statsEmitTimer = setTimeout(() => {
        this._statsEmitTimer = null;
        this._lastStatsEmitAt = Date.now();
        this._onProgress(this.stats);
      }, wait);
    }
  }
}
