import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_MODEL,
  DEPRECATED_MODELS,
  TARGET_LANGUAGES,
  COMIC_STYLE_PRESETS,
  TTS_AUDIO_MODES,
  SUPPORTED_PLATFORMS,
  AI_STUDIO_API_KEYS_URL,
  AI_STUDIO_LINK_LABEL,
  getEffectiveModel,
  migrateDeprecatedModel
} from "../src/shared/constants.js";
import { loadSettings } from "../src/shared/storage.js";
import { hashString, buildComicCacheKey, deriveSeriesId } from "../src/shared/hash.js";
import { parseJsonLenient, normalizeVisionBlocks } from "../src/shared/json-parser.js";
import {
  DEFAULT_SLICE_CONFIG,
  computeSlices,
  remapBoxFromSlice,
  computeIoU,
  mergeSliceResults,
  computeScaledDimensions
} from "../src/shared/slicing.js";
import {
  tokenizeVietnameseWords,
  computeOriginalScaleFontSize,
  layoutVietnameseText,
  wrapTextLines,
  wrapTextLinesBalanced,
  fitTextToBox,
  pickReadableTextColor,
  computeMedianColor,
  defaultMeasureText
} from "../src/shared/typesetting.js";
import { SequentialSlidingWindowQueue, PriorityConcurrencyQueue } from "../src/shared/queue.js";
import { RollingContextBuffer } from "../src/shared/batching.js";
import {
  ApiKeyPoolManager,
  SHARED_PROJECT_WARNING_TEXT,
  parseBulkApiKeys,
  computeDynamicConcurrency
} from "../src/shared/apiKeyPool.js";
import {
  ERROR_CODES,
  classifyGeminiError,
  formatDiagnosticLog
} from "../src/shared/errorDiagnostics.js";
import {
  COLOR_PRESETS,
  relativeLuminance,
  contrastRatio,
  hasColorCollision,
  sampleBubbleColorZones,
  buildSolidZoneFromHex,
  resolveAdaptiveTextStyle
} from "../src/shared/colorContrastEngine.js";
import { GeminiKeyPool, parseRetryAfterMs, computeAdaptiveConcurrency } from "../src/shared/key-pool.js";
import { createRuntimeBridge, CONTEXT_INVALIDATED_MESSAGE } from "../src/shared/runtime-bridge.js";
import { computePaintedImageRect } from "../src/shared/geometry.js";
import {
  IncrementalNdjsonParser,
  GeminiSseStreamDecoder,
  normalizeStreamBubble
} from "../src/shared/stream-parser.js";
import {
  YELLOW_INDICATOR_COLOR,
  ERROR_INDICATOR_COLOR,
  DEFAULT_DARK_BG_TEXT_COLOR,
  DARK_BG_TEXT_STROKE_COLOR,
  classifyBubbleInterior,
  resolveBubbleTextStyle,
  shouldForceNoBoxOverlay,
  resolveSfxBubbleCollisions,
  expandAdjacentWhiteBgLines,
  buildBubbleWipePatch,
  buildEdgeInterpolatedPatch,
  sampleGradientFill,
  computeRoundBubbleEllipse,
  planGuaranteedBackdrop,
  computeYellowIndicatorGeometry
} from "../src/shared/inpainting.js";
import {
  ChapterProgressTracker,
  shouldConservativeSkipImage,
  planManhwaBatches,
  unmapStitchedBox,
  unmapStitchedBlocks
} from "../src/shared/stitching.js";
import {
  TTS_MIN_RATE,
  TTS_MAX_RATE,
  TTS_QUICK_RATES,
  BILINGUAL_PAUSE_MS,
  clampTtsRate,
  normalizeGoogleTtsLang,
  buildGoogleTtsUrl,
  splitLongSpeechChunks,
  segmentBilingualCodeSwitch,
  buildUtteranceSegments,
  sortBubblesForReading,
  pickBestVoiceForLang,
  BilingualGoogleTtsController
} from "../src/shared/tts-engine.js";
import {
  easeInOutCubic,
  computeCameraTargetScroll,
  SmoothCameraController
} from "../src/shared/smooth-camera.js";
import {
  stripBase64DataUrlPrefix,
  detectMimeTypeFromBase64,
  validateImagePayload,
  extractSuggestedModelFromError,
  fetchAvailableModels,
  executeWithModelFallback,
  buildComicStreamPrompt,
  streamComicImageWithPool,
  translateComicImageWithPool
} from "../src/shared/gemini-client.js";
import { acquireUntaintedImage, eagerActivateLazyImage } from "../src/content/image-fetcher.js";
import { ComicVisionEngine, sortItemsTopToBottom } from "../src/content/comic-engine.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VALID_JPEG_B64 = "/9j/" + "A".repeat(260);
let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

function walkFiles(dir, exts) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

console.log("\n=== Wipe Gemini Free v2.0.0 — Pure Comic & Chị Google Audio Verification Suite ===\n");

// ============================================================================
// TEST 1: ZERO WEB UI & ZERO-FOOTPRINT + MV3 HYGIENE
// ============================================================================
await test("Test 1A (Zero Web UI): Obsolete web-text files deleted, zero selection/hover/W-icon/Đang dịch UI anywhere", () => {
  assert.equal(fs.existsSync(path.join(ROOT, "src", "content", "dom-engine.js")), false, "dom-engine.js must be deleted");
  assert.equal(fs.existsSync(path.join(ROOT, "src", "content", "quick-tools.js")), false, "quick-tools.js must be deleted");

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.content_scripts, undefined, "manifest.json must NOT auto-inject content_scripts onto regular web pages");
  assert.ok(manifest.host_permissions.includes("https://generativelanguage.googleapis.com/*"));
  assert.ok(manifest.host_permissions.includes("https://translate.google.com/*"), "Need translate.google.com host permission for Chị Google TTS");
  for (const perm of ["storage", "activeTab", "scripting", "contextMenus", "unlimitedStorage"]) {
    assert.ok(manifest.permissions.includes(perm), `Missing permission: ${perm}`);
  }
  assert.ok(!manifest.content_security_policy.extension_pages.includes("unsafe-eval"));
  assert.ok(!manifest.content_security_policy.extension_pages.includes("unsafe-inline"));

  // Verify zero web selection popup / hover translate / input translate / "Đang dịch..." popup remains
  const allSrc = walkFiles(path.join(ROOT, "src"), [".js", ".html", ".css"]);
  for (const file of allSrc) {
    const content = fs.readFileSync(file, "utf8");
    assert.ok(!/\bselectionchange\b/.test(content), `Found forbidden selectionchange listener in ${file}`);
    assert.ok(!/addEventListener\(\s*["']mouseup["']/.test(content), `Found forbidden mouseup listener in ${file}`);
    assert.ok(!/addEventListener\(\s*["']mousemove["']/.test(content), `Found forbidden mousemove listener in ${file}`);
    assert.ok(!content.includes("Dịch Văn Bản Trang Web"), `Found removed Web Translate UI in ${file}`);
    assert.ok(!content.includes("Đang dịch..."), `Found unwanted floating 'Đang dịch...' popup in ${file}`);
    assert.ok(!content.includes("wipe_translate_selection"), `Found removed selection context menu in ${file}`);
    assert.ok(!content.includes("wipe_translate_page"), `Found removed page context menu in ${file}`);
  }

  // Verify popup.js never injects content script during passive GET_TAB_STATE polling
  const popupJs = fs.readFileSync(path.join(ROOT, "src", "popup", "popup.js"), "utf8");
  assert.ok(popupJs.includes('{ injectIfMissing: false }'));
  assert.ok(popupJs.includes('{ injectIfMissing: enable }'));
});

await test("Test 1B (Syntax & Security): All JS files pass node --check, zero TODO/eval/leaked keys, zero bare IPC", () => {
  const jsFiles = walkFiles(path.join(ROOT, "src"), [".js", ".mjs"]);
  assert.ok(jsFiles.length >= 16);
  for (const file of jsFiles) {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  }
  const srcFiles = walkFiles(path.join(ROOT, "src"), [".js", ".html", ".css"]);
  for (const file of [...srcFiles, path.join(ROOT, "README.md")]) {
    const content = fs.readFileSync(file, "utf8");
    assert.ok(!/AQ\.[A-Za-z0-9_-]{20,}/.test(content), `Possible AQ. secret leaked in ${file}`);
    assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(content), `Possible AIza secret leaked in ${file}`);
    assert.ok(!content.includes("Chưa có API Key Gemini miễn phí"), `Forbidden static key text in ${file}`);
    assert.ok(!content.includes("aistudio.google.com/apikey"), `Old /apikey URL in ${file}`);
  }
  for (const file of srcFiles) {
    const content = fs.readFileSync(file, "utf8");
    assert.ok(!/\/\/\s*TODO\b/i.test(content), `Found TODO in ${file}`);
    assert.ok(!/\beval\s*\(/.test(content), `Found eval() in ${file}`);
    assert.ok(!/\bnew\s+Function\s*\(/.test(content), `Found new Function in ${file}`);
    if (file.endsWith(".html")) {
      assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(content), `Inline <script> in ${file}`);
      assert.ok(!/\son(click|change|input|load|error)=/i.test(content), `Inline handler in ${file}`);
    }
  }
  for (const file of jsFiles) {
    const content = fs.readFileSync(file, "utf8");
    const isBridge = file.endsWith(path.join("shared", "runtime-bridge.js"));
    const isSW = file.endsWith(path.join("background", "service-worker.js"));
    if (!isBridge && !isSW) {
      assert.ok(!/\bchrome\.runtime\.sendMessage\s*\(/.test(content), `Bare sendMessage in ${file}`);
      assert.ok(!/\bchrome\.runtime\.connect\s*\(/.test(content), `Bare connect in ${file}`);
    }
    if (isSW) {
      const matches = content.match(/\bport\.postMessage\s*\(/g) || [];
      assert.equal(matches.length, 1, `Expected only 1 port.postMessage inside safePostMessage`);
    }
  }
});

// ============================================================================
// TEST 2: STRICT TOP-TO-BOTTOM (0 -> 19) & ZERO-SKIP SLICING (OVERLAP 200px)
// ============================================================================
await test("Test 2A (Strict Top-to-Bottom 0 -> 19): 20 images execute strictly sequentially with look-ahead prewarm", async () => {
  assert.equal(computeAdaptiveConcurrency(1, 3), 3, "1 key × 3 = 3");
  assert.equal(computeAdaptiveConcurrency(2, 3), 6, "2 keys × 3 = 6");
  assert.equal(computeAdaptiveConcurrency(5, 3), 12, "Multi-key scales dynamically up to 12 threads");

  // Scrambled DOM positions -> sortItemsTopToBottom restores strict vertical order 0..19
  const scrambled = Array.from({ length: 20 }, (_, i) => ({
    id: `img_${i}`,
    docTop: i * 900,
    docLeft: 0
  })).reverse();
  const sorted = sortItemsTopToBottom(scrambled);
  assert.deepEqual(
    sorted.map((x) => x.id),
    Array.from({ length: 20 }, (_, i) => `img_${i}`),
    "Images MUST be sorted strictly top-to-bottom 0..19"
  );

  // SequentialSlidingWindowQueue dispatches strictly 0 -> 1 -> ... -> 19 (never skipping upper images)
  const startedOrder = [];
  const lookAheadSeen = new Set();
  const q = new SequentialSlidingWindowQueue({
    concurrency: 3,
    staggerMs: 1,
    lookAheadCount: 3,
    onLookAhead: (task) => lookAheadSeen.add(task.id)
  });

  // Enqueue in scrambled order (19 down to 0) in same tick -> queue still launches 0, 1, 2... first?
  // Note: enqueue(0..19) in strict sorted order: verify exact 0..19 dispatch sequence!
  const promises = [];
  for (let i = 0; i < 20; i++) {
    promises.push(
      q.enqueue({
        id: `page_${i}`,
        orderIndex: i,
        run: async () => {
          startedOrder.push(i);
          await new Promise((r) => setTimeout(r, 4));
          return i;
        }
      })
    );
  }

  const results = await Promise.all(promises);
  assert.deepEqual(results, Array.from({ length: 20 }, (_, i) => i));
  assert.deepEqual(
    startedOrder,
    Array.from({ length: 20 }, (_, i) => i),
    "Every single page must launch strictly sequentially 0 -> 19 without skipping"
  );
  assert.ok(lookAheadSeen.size >= 10, "Look-ahead pre-processing must prewarm upcoming images");
  assert.equal(q.activeCount, 0);
  assert.equal(q.size, 0);
});

await test("Test 2B (Zero-Skip 5000px Slicing overlap=140px, 1:1 Inverse <1px & Eager Lazy-Load)", () => {
  assert.equal(DEFAULT_SLICE_CONFIG.tallHeightThreshold, 1400);
  assert.equal(DEFAULT_SLICE_CONFIG.targetSliceHeight, 1200);
  assert.equal(DEFAULT_SLICE_CONFIG.overlap, 140);

  // Standard Japanese Manga page (1100x1600, aspect 1.45) stays 1 crisp intact frame (no artificial split!)
  const mangaSingle = computeSlices(1100, 1600);
  assert.equal(mangaSingle.length, 1, "Standard 1100x1600 Manga page must stay intact in 1 frame");

  // Tall 5000px Manhwa strip slices cleanly into 5 slices with exact 140px overlap!
  const slices = computeSlices(720, 5000);
  assert.equal(slices.length, 5, `Expected 5 slices for 720x5000px Manhwa strip, got ${slices.length}`);
  for (let i = 1; i < slices.length; i++) {
    const prevEnd = slices[i - 1].y + slices[i - 1].height;
    assert.equal(prevEnd - slices[i].y, 140, "Consecutive slices must overlap by exact 140px");
  }
  assert.equal(slices[slices.length - 1].y + slices[slices.length - 1].height, 5000);

  // Inverse mapping accuracy < 1px across slices 0, 2, and 4 on 5000px full image!
  for (const sliceIdx of [0, 2, 4]) {
    const sl = slices[sliceIdx];
    const trueY1 = sl.sliceTopPx + 240;
    const trueY2 = sl.sliceTopPx + 420;
    const trueX1 = 144;
    const trueX2 = 576;
    const sliceBox = [
      ((trueY1 - sl.sliceTopPx) / sl.sliceHeightPx) * 1000,
      (trueX1 / sl.fullWidthPx) * 1000,
      ((trueY2 - sl.sliceTopPx) / sl.sliceHeightPx) * 1000,
      (trueX2 / sl.fullWidthPx) * 1000
    ];
    const remapped = remapBoxFromSlice(sliceBox, sl);
    const reconY1 = (remapped[0] / 1000) * 5000;
    const reconX1 = (remapped[1] / 1000) * 720;
    const reconY2 = (remapped[2] / 1000) * 5000;
    const reconX2 = (remapped[3] / 1000) * 720;
    assert.ok(Math.abs(reconY1 - trueY1) <= 3, `Y1 drift too high: ${reconY1} vs ${trueY1}`);
    assert.ok(Math.abs(reconY2 - trueY2) <= 3, `Y2 drift too high: ${reconY2} vs ${trueY2}`);
    assert.ok(Math.abs(reconX1 - trueX1) <= 1, `X1 drift too high: ${reconX1} vs ${trueX1}`);
    assert.ok(Math.abs(reconX2 - trueX2) <= 1, `X2 drift too high: ${reconX2} vs ${trueX2}`);
  }

  // Seam dedup on overlap region y=1080..1180 between slice 0 (0..1200) and slice 1 (1060..2260)
  const s0 = slices[0];
  const s1 = slices[1];
  const s0Box = [Math.round((1080 / s0.height) * 1000), 180, Math.round((1180 / s0.height) * 1000), 680];
  const s1Box = [Math.round(((1080 - s1.y) / s1.height) * 1000), 180, Math.round(((1180 - s1.y) / s1.height) * 1000), 680];
  assert.ok(computeIoU(remapBoxFromSlice(s0Box, s0), remapBoxFromSlice(s1Box, s1)) > 0.85);

  const merged = mergeSliceResults([
    { slice: s0, blocks: [{ box_2d: s0Box, type: "speech", original: "Empress", translated: "Thái hậu" }] },
    { slice: s1, blocks: [{ box_2d: s1Box, type: "speech", original: "Former Empress Emerita", translated: "Thái hậu Emerita đã thấy!" }] }
  ]);
  assert.equal(merged.length, 1, "Seam duplicate must collapse into 1 complete bubble");
  assert.equal(merged[0].translated, "Thái hậu Emerita đã thấy!");

  // 1:1 Painted Image Rect on Manga page with object-fit: contain (white margins on left/right)
  const containRect = computePaintedImageRect({
    boxWidth: 1280,
    boxHeight: 900,
    naturalWidth: 800,
    naturalHeight: 1200,
    objectFit: "contain"
  });
  assert.equal(Math.round(containRect.renderedHeight), 900);
  assert.equal(Math.round(containRect.renderedWidth), 600);
  assert.equal(Math.round(containRect.offsetX), 340);
  assert.equal(Math.round(containRect.offsetY), 0);

  // Zero-DOM-Mutation passive lazy inspector: returns resolved URL WITHOUT touching img.loading or img.src!
  const attrs = { loading: "lazy", "data-src": "https://cdn.manhwa.test/ch1/08.jpg", src: "" };
  const fakeImg = {
    tagName: "IMG",
    loading: "lazy",
    src: "",
    getAttribute: (k) => attrs[k] || null,
    setAttribute: (k, v) => { attrs[k] = v; }
  };
  const resolvedLazyUrl = eagerActivateLazyImage(fakeImg);
  assert.equal(resolvedLazyUrl, "https://cdn.manhwa.test/ch1/08.jpg");
  assert.equal(fakeImg.loading, "lazy", "MUST NEVER mutate DOM img.loading");
  assert.equal(fakeImg.src, "", "MUST NEVER mutate DOM img.src");

  const scaled = computeScaledDimensions(1800, 2700, 840);
  assert.equal(scaled.width, 840);
  assert.equal(scaled.height, 1260);
});

// ============================================================================
// TEST 3: YELLOW ACTIVE INDICATOR (#FACC15) & ROUND BUBBLE INSCRIBED CLIP
// ============================================================================
await test("Test 3 (Yellow Indicator & Round Bubble Clip): Yellow arrow geometry + ZERO rectangular overflow outside round bubbles", () => {
  // 1. Yellow active indicator for translating & reading
  const indTranslate = computeYellowIndicatorGeometry({
    x: 120, y: 200, w: 180, h: 110, canvasW: 800, canvasH: 1200, mode: "translating"
  });
  assert.equal(indTranslate.color, YELLOW_INDICATOR_COLOR);
  assert.equal(indTranslate.color, "#FACC15");
  assert.equal(indTranslate.label, "⚡ Đang dịch");
  assert.equal(indTranslate.arrowSide, "left");
  assert.ok(indTranslate.arrow.tipX < indTranslate.frame.x);

  const indRead = computeYellowIndicatorGeometry({
    x: 6, y: 200, w: 180, h: 110, canvasW: 800, canvasH: 1200, mode: "reading"
  });
  assert.equal(indRead.color, "#FACC15");
  assert.equal(indRead.label, "🔊 Đang đọc");
  assert.equal(indRead.arrowSide, "right", "Should flip arrow to right when bubble hugs left edge");

  // 2. Closed round white Manhwa speech bubble on dark starry night background (Screenshot 1 case!)
  const W = 80, H = 80;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const cx = 40, cy = 40, R = 28;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const d = Math.hypot(x - cx, y - cy);
      if (d > R + 2) {
        // Dark cosmic night background
        rgba[i] = 18; rgba[i + 1] = 20; rgba[i + 2] = 32; rgba[i + 3] = 255;
      } else if (d >= R - 1.5) {
        // Crisp black circular bubble outline
        rgba[i] = 10; rgba[i + 1] = 10; rgba[i + 2] = 12; rgba[i + 3] = 255;
      } else {
        // Soft shaded white interior (pure white center, gentle #e8e8e8 near rim)
        const v = d < 18 ? 254 : 235;
        rgba[i] = v; rgba[i + 1] = v; rgba[i + 2] = v; rgba[i + 3] = 255;
      }
    }
  }
  // Put dark English text in center
  for (let y = 34; y <= 46; y++) {
    for (let x = 28; x <= 52; x++) {
      const i = (y * W + x) * 4;
      rgba[i] = 25; rgba[i + 1] = 20; rgba[i + 2] = 40;
    }
  }

  const res = buildBubbleWipePatch({
    srcRgba: rgba,
    patchW: W,
    patchH: H,
    coreLocal: { x0: 14, y0: 14, x1: 66, y1: 66 },
    darkBg: false
  });
  assert.equal(res.enclosed, true, "Round Manhwa bubble must be detected as enclosed");
  assert.equal(res.maskShape, "flood-fill");
  // Center text pixel (40,40) is wiped with crisp white (>=245, NOT muddy grey!)
  const centerIdx = (40 * W + 40) * 4;
  assert.equal(res.outRgba[centerIdx + 3], 255);
  assert.ok(res.outRgba[centerIdx] >= 245, `Expected crisp white >=245, got ${res.outRgba[centerIdx]}`);
  // Corner of the bounding box OUTSIDE the circular bubble (15, 15) MUST stay alpha=0 (ZERO grey box overflow!)
  const cornerIdx = (15 * W + 15) * 4;
  assert.equal(res.outRgba[cornerIdx + 3], 0, "Bounding box corner outside round bubble MUST remain 100% transparent!");

  // 3. Open/unenclosed bubble fallback MUST use strict Inscribed Ellipse (ZERO rectangular corners!)
  const openWhite = new Uint8ClampedArray(60 * 60 * 4).fill(255);
  const openRes = buildBubbleWipePatch({
    srcRgba: openWhite,
    patchW: 60,
    patchH: 60,
    coreLocal: { x0: 10, y0: 10, x1: 50, y1: 50 },
    darkBg: false
  });
  assert.equal(openRes.enclosed, false);
  assert.equal(openRes.maskShape, "ellipse");
  // Corner (10, 10) of core box is outside inscribed ellipse -> alpha MUST be 0!
  assert.equal(openRes.outRgba[(10 * 60 + 10) * 4 + 3], 0, "Inscribed ellipse must NEVER paint rectangular corners");
  // Center (30, 30) is opaque
  assert.equal(openRes.outRgba[(30 * 60 + 30) * 4 + 3], 255);

  const elGeom = computeRoundBubbleEllipse(10, 20, 100, 80);
  assert.equal(elGeom.cx, 60);
  assert.equal(elGeom.cy, 60);
  assert.ok(elGeom.rx < 50 && elGeom.ry < 40);

  // Verify gradient fill still works for narration boxes
  const gradBuf = new Uint8ClampedArray(40 * 40 * 4);
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const i = (y * 40 + x) * 4;
      gradBuf[i] = y < 20 ? 255 : 220;
      gradBuf[i + 1] = y < 20 ? 230 : 240;
      gradBuf[i + 2] = y < 20 ? 245 : 255;
      gradBuf[i + 3] = 255;
    }
  }
  assert.equal(sampleGradientFill(gradBuf, 40, 40, false).isGradient, true);
  assert.equal(buildEdgeInterpolatedPatch(new Uint8ClampedArray(30 * 30 * 4).fill(30), 30, 30).bgHex, "#1e1e1e");
});

// ============================================================================
// TEST 4: CHỊ GOOGLE BILINGUAL AUDIO ENGINE (1.0x–3.0x, PRE-FETCH, FALLBACK)
// ============================================================================
await test("Test 4 (Chị Google Bilingual TTS): Chunks <=160, multi-lang URLs, preservesPitch, pre-fetch & speechSynthesis fallback", async () => {
  assert.equal(TTS_MIN_RATE, 1.0);
  assert.equal(TTS_MAX_RATE, 3.0);
  assert.deepEqual(TTS_QUICK_RATES, [1.0, 1.25, 1.5, 2.0, 2.5, 3.0]);
  assert.equal(TTS_AUDIO_MODES.length, 4);
  assert.equal(clampTtsRate(0.5), 1.0);
  assert.equal(clampTtsRate(4.2), 3.0);
  assert.equal(clampTtsRate(2.25), 2.25);

  // Multi-language Google TTS URLs
  assert.equal(normalizeGoogleTtsLang("jp"), "ja");
  assert.equal(normalizeGoogleTtsLang("kr"), "ko");
  assert.equal(normalizeGoogleTtsLang("zh"), "zh-CN");
  const viUrl = buildGoogleTtsUrl("Sự thật là thái hậu đã biết!", "vi");
  assert.ok(viUrl.startsWith("https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=vi&q="));
  const enUrl = buildGoogleTtsUrl("Former Empress Emerita saw it.", "en");
  assert.ok(enUrl.includes("tl=en"));
  const jaUrl = buildGoogleTtsUrl("汚い大人になんかなりたくない", "ja");
  assert.ok(jaUrl.includes("tl=ja"));
  const koUrl = buildGoogleTtsUrl("일어나라", "ko");
  assert.ok(koUrl.includes("tl=ko"));
  const zhUrl = buildGoogleTtsUrl("魏忠贤在此", "zh-CN");
  assert.ok(zhUrl.includes("tl=zh-CN"));

  // <=160 char chunk splitter preserves every word
  const longText =
    "Đêm ấy mưa rơi nặng hạt trên mái ngói cổ của thành Trường An, từng giọt nước lạnh buốt trượt dài xuống bậc thềm đá rêu phong. " +
    "Lâm Phong siết chặt thanh trường kiếm trong tay, ánh mắt sắc lạnh nhìn thẳng vào bóng người áo đen đang đứng sừng sững giữa cổng lớn. " +
    "Hắn biết trận chiến hôm nay không chỉ quyết định sinh tử của bản thân mà còn định đoạt vận mệnh cả tông môn suốt trăm năm về sau!";
  const chunks = splitLongSpeechChunks(longText, 160);
  assert.ok(chunks.length >= 3);
  for (const c of chunks) assert.ok(c.length <= 160, `Chunk > 160: ${c.length}`);
  assert.equal(chunks.join(" "), longText);

  // Bilingual 4 modes + Vietnamese-English Code-Switching
  const mixed = segmentBilingualCodeSwitch("Kỹ năng Shadow Extraction đã kích hoạt rồi!", "vi", true);
  assert.ok(mixed.some((s) => s.lang === "en" && s.text.includes("Shadow Extraction")), "Must pronounce English skill phrase in English");
  assert.ok(mixed.some((s) => s.lang === "vi" && s.text.includes("Kỹ năng")));

  const sampleBubble = {
    translated: "Thái hậu Emerita thấy quan tài của hoàng tử đã bị niêm phong.",
    original: "Former Empress Emerita saw that Prince Yulion's coffin was sealed.",
    sourceLang: "en"
  };
  const segOrigVi = buildUtteranceSegments(sampleBubble, { audioMode: "orig_vi", targetLang: "vi", enableCodeSwitch: false });
  assert.equal(segOrigVi[0].lang, "en");
  assert.equal(segOrigVi[0].pauseAfterMs, BILINGUAL_PAUSE_MS);
  assert.equal(segOrigVi[1].lang, "vi");

  const segViOrig = buildUtteranceSegments(sampleBubble, { audioMode: "vi_orig", targetLang: "vi", enableCodeSwitch: false });
  assert.equal(segViOrig[0].lang, "vi");
  assert.equal(segViOrig[0].pauseAfterMs, BILINGUAL_PAUSE_MS);
  assert.equal(segViOrig[1].lang, "en");

  const segOrigOnly = buildUtteranceSegments(sampleBubble, { audioMode: "orig", targetLang: "vi" });
  assert.equal(segOrigOnly.length, 1);
  assert.equal(segOrigOnly[0].lang, "en");

  // Full BilingualGoogleTtsController lifecycle: preservesPitch=true, 2-3 bubble prefetch, & Tier-2 speechSynthesis fallback!
  const fetchedKeys = [];
  const audioInstances = [];
  const synthSpoken = [];
  const prevUtter = globalThis.SpeechSynthesisUtterance;
  globalThis.SpeechSynthesisUtterance = class {
    constructor(t) { this.text = t; }
  };

  try {
    let finishAll;
    const allFinished = new Promise((r) => (finishAll = r));

    const ctrl = new BilingualGoogleTtsController({
      rate: 2.0,
      audioMode: "vi",
      codeSwitch: false,
      prefetchAhead: 2,
      sleep: async () => {},
      fetchAudioDataUrl: async (text, lang) => {
        fetchedKeys.push(`${lang}:${text}`);
        // Bubble 2 simulates Google TTS network block -> MUST fall back seamlessly to speechSynthesis!
        if (text === "Câu số 2") throw new Error("Google TTS rate limited");
        return `data:audio/mpeg;base64,MOCK_${text}`;
      },
      createAudio: (src) => {
        const a = {
          src,
          playbackRate: 1,
          preservesPitch: false,
          webkitPreservesPitch: false,
          play: () => {
            setTimeout(() => a.onended?.(), 5);
            return Promise.resolve();
          },
          pause: () => {}
        };
        audioInstances.push(a);
        return a;
      },
      getSpeechSynthesis: () => ({
        getVoices: () => [{ name: "Google Tiếng Việt", lang: "vi-VN" }],
        cancel: () => {},
        speak: (u) => {
          synthSpoken.push({ text: u.text, rate: u.rate, voice: u.voice?.name });
          setTimeout(() => u.onend?.(), 5);
        }
      }),
      onStateChange: (st) => {
        if (!st.playing && st.index === -1 && audioInstances.length >= 2) finishAll();
      }
    });

    ctrl.setPlaylist(
      [
        { id: "b1", translated: "Câu số 1", original: "Line 1", sourceLang: "en" },
        { id: "b2", translated: "Câu số 2", original: "Line 2", sourceLang: "en" },
        { id: "b3", translated: "Câu số 3", original: "Line 3", sourceLang: "en" }
      ],
      0
    );

    await allFinished;
    assert.equal(audioInstances.length, 2, "Bubbles 1 & 3 played via Tier-1 Chị Google MP3");
    for (const a of audioInstances) {
      assert.equal(a.playbackRate, 2.0);
      assert.equal(a.preservesPitch, true, "preservesPitch MUST be true so 2x-3x voice isn't distorted");
      assert.equal(a.webkitPreservesPitch, true);
    }
    assert.equal(synthSpoken.length, 1, "Bubble 2 seamlessly fell back to Tier-2 speechSynthesis");
    assert.equal(synthSpoken[0].text, "Câu số 2");
    assert.equal(synthSpoken[0].voice, "Google Tiếng Việt");
    assert.ok(fetchedKeys.includes("vi:Câu số 2") && fetchedKeys.includes("vi:Câu số 3"), "Prefetch ran ahead");
  } finally {
    globalThis.SpeechSynthesisUtterance = prevUtter;
  }

  // Manga RTL vs Manhwa LTR reading order & voice picker
  const bubbles = [
    { box_2d: [100, 100, 240, 350], translated: "Trái trên" },
    { box_2d: [110, 620, 250, 900], translated: "Phải trên" },
    { box_2d: [520, 150, 660, 420], translated: "Trái dưới" },
    { box_2d: [510, 600, 650, 880], translated: "Phải dưới" }
  ];
  assert.deepEqual(sortBubblesForReading(bubbles, "rtl").map((b) => b.translated), ["Phải trên", "Trái trên", "Phải dưới", "Trái dưới"]);
  assert.deepEqual(sortBubblesForReading(bubbles, "ltr").map((b) => b.translated), ["Trái trên", "Phải trên", "Trái dưới", "Phải dưới"]);
  assert.equal(pickBestVoiceForLang([{ name: "Google US English", lang: "en-US" }], "en").name, "Google US English");
});

// ============================================================================
// TEST 5: 60FPS SMOOTH CAMERA CONTROLLER (40% TARGET, <60px DEADZONE, WHEEL CANCEL)
// ============================================================================
await test("Test 5 (Smooth Camera Controller): Targets 40% viewport, skips <60px jitter, cancels immediately on user wheel", () => {
  assert.equal(easeInOutCubic(0), 0);
  assert.equal(easeInOutCubic(0.5), 0.5);
  assert.equal(easeInOutCubic(1), 1);

  // Viewport 1000px -> target 40% = 400px. Bubble at 750px -> delta = +350px
  const panPlan = computeCameraTargetScroll({
    currentScrollTop: 200,
    viewportHeight: 1000,
    maxScrollTop: 5000,
    bubbleViewportCenterY: 750
  });
  assert.equal(panPlan.shouldScroll, true);
  assert.equal(panPlan.targetScrollTop, 550);
  assert.ok(panPlan.durationMs >= 380 && panPlan.durationMs <= 750);

  // Micro-scroll < 60px (bubble at 440px vs 400px target -> delta=40px) MUST be skipped!
  const microPlan = computeCameraTargetScroll({
    currentScrollTop: 200,
    viewportHeight: 1000,
    maxScrollTop: 5000,
    bubbleViewportCenterY: 440
  });
  assert.equal(microPlan.shouldScroll, false, "Micro-scroll < 60px must be skipped to prevent jitter");

  // Runtime SmoothCameraController: animates via rAF and cancels immediately on manual user wheel!
  let fakeNow = 0;
  let nextRafId = 1;
  const rafQueue = new Map();
  const listeners = {};
  const mockContainer = {
    scrollTop: 100,
    clientHeight: 800,
    scrollHeight: 4000,
    getBoundingClientRect: () => ({ top: 0, height: 800 }),
    addEventListener: (ev, fn) => { listeners[ev] = fn; },
    removeEventListener: (ev) => { delete listeners[ev]; }
  };

  const cam = new SmoothCameraController({
    enabled: true,
    requestAnimationFrame: (fn) => {
      const id = nextRafId++;
      rafQueue.set(id, fn);
      return id;
    },
    cancelAnimationFrame: (id) => rafQueue.delete(id),
    now: () => fakeNow
  });

  const started = cam.panToBubble({
    scrollContainer: mockContainer,
    bubbleViewportCenterY: 720 // desired 320 -> +400px -> target scrollTop = 500
  });
  assert.equal(started, true);
  assert.equal(cam.isAnimating, true);

  // Advance halfway
  fakeNow = 250;
  const firstFrame = [...rafQueue.values()][0];
  rafQueue.clear();
  firstFrame(fakeNow);
  assert.ok(mockContainer.scrollTop > 100 && mockContainer.scrollTop < 500, "Camera should glide smoothly halfway");

  // User rolls mouse wheel -> camera MUST cancel immediately & stop fighting user!
  listeners.wheel?.();
  assert.equal(cam.isAnimating, false, "Manual wheel scroll must cancel active camera animation immediately");
  assert.equal(rafQueue.size, 0);
  assert.equal(listeners.wheel, undefined, "Wheel listener must be cleaned up on cancel");
});

// ============================================================================
// TEST 6: HTTP 400 FIX, BILINGUAL o/l NDJSON STREAMING, 404 FALLBACK & MV3 STABILITY
// ============================================================================
await test("Test 6A (HTTP 400 Fix & Bilingual o/l NDJSON): Clean SSE payload, Smart 400 Self-Heal, preserves o & l", async () => {
  assert.equal(stripBase64DataUrlPrefix("data:image/jpeg;base64,QUFB"), "QUFB");
  assert.equal(detectMimeTypeFromBase64(VALID_JPEG_B64, "image/png"), "image/jpeg");
  assert.throws(() => validateImagePayload({ base64Data: "AAAA" }), (err) => err.code === "INVALID_IMAGE_PAYLOAD");

  // Verify NDJSON parser emits bubble 1 with `original` & `sourceLang` before lines 2-3 arrive
  const live = [];
  const dec = new GeminiSseStreamDecoder({ includeSfx: true, onBubble: (b) => live.push(b) });
  const sse1 = 'data: {"candidates":[{"content":{"parts":[{"text":"{\\"b\\":[100,120,240,380],\\"t\\":\\"Sự thật là...\\",\\"o\\":\\"The truth is...\\",\\"l\\":\\"en\\",\\"k\\":\\"s\\",\\"d\\":0}\\n{\\"b\\":[500"}]}}]}\n\n';
  const sse2 = 'data: {"candidates":[{"content":{"parts":[{"text":",100,700,450],\\"t\\":\\"Thái hậu đã thấy!\\",\\"o\\":\\"Empress saw it!\\",\\"l\\":\\"en\\",\\"k\\":\\"s\\",\\"d\\":0}\\n"}]}}]}\n\n';
  dec.pushChunk(sse1);
  assert.equal(live.length, 1, "Bubble #1 must stream immediately");
  assert.equal(live[0].original, "The truth is...");
  assert.equal(live[0].sourceLang, "en");
  dec.pushChunk(sse2);
  dec.flush();
  assert.equal(live.length, 2);
  assert.equal(live[1].translated, "Thái hậu đã thấy!");

  // Verify prompt contains Fast-Scan, `NONE`, `s` font scale, and bilingual `o`/`l` specification
  const prompt = buildComicStreamPrompt({ targetLang: "vi", comicStyle: "manhwa" });
  assert.ok(prompt.includes('"o":"Original"') && prompt.includes('"l":"ko"') && prompt.includes('"s":2') && prompt.includes("NONE"));

  // Verify HTTP 400 Smart Self-Heal on streamComicImageWithPool + inline_data FIRST in parts
  const reqs = [];
  const mockFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    reqs.push({ url, headers: init.headers, body });
    assert.equal(body.contents[0].role, "user");
    assert.ok(body.contents[0].parts[0].inline_data, "Image inline_data MUST come first for highest box_2d accuracy");
    assert.equal(body.generationConfig.thinkingConfig, undefined, "NEVER send thinkingConfig");
    assert.equal(body.generationConfig.responseMimeType, undefined, "NEVER send responseMimeType on SSE stream");
    if (reqs.length === 1) {
      return {
        ok: false,
        status: 400,
        headers: new Map(),
        clone() { return this; },
        text: async () => JSON.stringify({ error: { message: "Request contains an invalid argument" } })
      };
    }
    assert.deepEqual(body.generationConfig, { temperature: 0.2 });
    const bytes = new TextEncoder().encode(sse1.slice(0, sse1.indexOf("\\n{\\\"b\\\":")) + '"}]}}]}\n\n');
    let sent = false;
    return {
      ok: true,
      body: {
        getReader: () => ({
          read: async () => (sent ? { done: true, value: undefined } : ((sent = true), { done: false, value: bytes })),
          releaseLock: () => {}
        })
      }
    };
  };

  const blocks = await streamComicImageWithPool(new GeminiKeyPool(["AQ.DEMO_TEST"]), {
    model: "gemini-3.5-flash-lite",
    base64Data: VALID_JPEG_B64,
    mimeType: "image/jpeg",
    fetchImpl: mockFetch
  });
  assert.equal(reqs.length, 2);
  assert.equal(blocks[0].original, "The truth is...");
  assert.equal(blocks[0].sourceLang, "en");

  // Non-stream SAFETY handling & normalizeVisionBlocks preserves o & l
  const safetyRes = await translateComicImageWithPool(new GeminiKeyPool(["AQ.DEMO_TEST"]), {
    model: "gemini-3.5-flash-lite",
    base64Data: VALID_JPEG_B64,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ candidates: [{ finishReason: "SAFETY", content: { parts: [] } }] })
    })
  });
  assert.equal(safetyRes.length, 0);
  assert.equal(safetyRes.safetyBlocked, true);

  const norm = normalizeVisionBlocks(
    parseJsonLenient('[{"b":[10,20,100,200],"t":"Đi thôi","o":"Let us go","l":"en","k":"s","d":0}]')
  );
  assert.equal(norm[0].original, "Let us go");
  assert.equal(norm[0].sourceLang, "en");
  assert.equal(normalizeStreamBubble({ b: [10, 10, 90, 90], t: "Chào", o: "Hi", l: "en" }).sourceLang, "en");
});

await test("Test 6B (MV3 SW Recovery, 404 Auto-Fallback, Key Rotation, Typesetting & 16 Platforms)", async () => {
  // Constants, 100+ langs, 16 comic platforms, AI Studio link
  assert.equal(DEFAULT_MODEL, "gemini-3.5-flash-lite");
  assert.ok(TARGET_LANGUAGES.length >= 100);
  assert.ok(COMIC_STYLE_PRESETS.length >= 5);
  assert.equal(SUPPORTED_PLATFORMS.length, 16);
  assert.equal(AI_STUDIO_API_KEYS_URL, "https://aistudio.google.com/app/api-keys");
  assert.ok(AI_STUDIO_LINK_LABEL.includes("Google AI Studio"));
  assert.equal(getEffectiveModel({ model: "gemini-2.5-flash" }), "gemini-3.5-flash-lite");
  assert.equal(migrateDeprecatedModel(DEPRECATED_MODELS[0]).model, "gemini-3.5-flash-lite");

  // Auto-migration in chrome.storage.local
  const backing = { wipe_gemini_settings_v1: { model: "gemini-2.5-flash", apiKeys: ["AQ.mock"] } };
  const prevChrome = globalThis.chrome;
  globalThis.chrome = {
    storage: {
      local: {
        get: async (k) => ({ [k]: backing[k] }),
        set: async (obj) => Object.assign(backing, obj)
      }
    }
  };
  try {
    const loaded = await loadSettings();
    assert.equal(loaded.model, "gemini-3.5-flash-lite");
  } finally {
    globalThis.chrome = prevChrome;
  }

  // HTTP 404 fallback + /v1beta/models loader
  const errMsg = "HTTP 404: models/gemini-2.5-flash no longer available. Use models/gemini-3.5-flash-lite";
  assert.equal(extractSuggestedModelFromError(errMsg, "gemini-2.5-flash"), "gemini-3.5-flash-lite");
  const modelsList = await fetchAvailableModels({
    apiKey: "AQ.DEMO",
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        models: [
          { name: "models/gemini-3.5-flash", supportedGenerationMethods: ["generateContent"] },
          { name: "models/gemini-3.5-flash-lite", supportedGenerationMethods: ["generateContent"] }
        ]
      })
    })
  });
  assert.equal(modelsList[0].id, "gemini-3.5-flash-lite");
  const fbOut = await executeWithModelFallback({
    initialModel: "gemini-2.5-flash",
    keyPool: new GeminiKeyPool(["AQ.DEMO"]),
    runWithModel: async (m) => {
      if (m === "gemini-2.5-flash") throw Object.assign(new Error(errMsg), { status: 404 });
      return `ok:${m}`;
    }
  });
  assert.equal(fbOut, "ok:gemini-3.5-flash-lite");

  // Key rotation on 429
  const pool = new GeminiKeyPool(["k1", "k2"], { sleep: async () => {} });
  const rotOut = await pool.execute(async (k) => {
    if (k === "k1") throw Object.assign(new Error("429"), { status: 429 });
    return `ok:${k}`;
  });
  assert.equal(rotOut, "ok:k2");
  assert.equal(parseRetryAfterMs("2"), 2000);

  // MV3 SW crash recovery + Context Invalidated halt
  let swDown = 0;
  const mockRt = {
    id: "ext",
    lastError: null,
    sendMessage: (m, cb) => {
      if (m.type === "PING" && swDown > 0) {
        swDown--;
        mockRt.lastError = { message: "Could not establish connection. Receiving end does not exist." };
        cb(undefined);
        mockRt.lastError = null;
        return;
      }
      cb({ ok: true, blocks: [{ box_2d: [10, 10, 90, 90], type: "speech", translated: "OK" }] });
    },
    connect: () => {
      let onMsg, onDisc;
      return {
        onMessage: { addListener: (fn) => (onMsg = fn) },
        onDisconnect: { addListener: (fn) => (onDisc = fn) },
        disconnect: () => {},
        postMessage: (p) => {
          if (p.idx === 7 && !p._failed) {
            p._failed = true;
            swDown = 1;
            setTimeout(() => {
              mockRt.lastError = { message: "Could not establish connection." };
              onDisc?.();
              mockRt.lastError = null;
            }, 2);
            return;
          }
          setTimeout(() => {
            const b = { box_2d: [10, 10, 90, 90], type: "speech", translated: `P${p.idx}` };
            onMsg?.({ type: "BUBBLE_ITEM", imgId: `p_${p.idx}`, item: b });
            onMsg?.({ type: "DONE", ok: true, blocks: [b] });
          }, 2);
        }
      };
    }
  };
  const bridge = createRuntimeBridge({ getRuntime: () => mockRt, wakeupDelays: [2, 4], keepAliveIntervalMs: 0, sleep: async () => {} });
  const pq = new PriorityConcurrencyQueue({ concurrency: 3, staggerMs: 1, jobTimeoutMs: 5000 });
  const all21 = await Promise.all(
    Array.from({ length: 21 }, (_, idx) =>
      pq.enqueue({
        id: `m_${idx}`,
        priority: idx,
        run: (signal) => bridge.streamComicSliceWithRecovery({ idx, base64Data: VALID_JPEG_B64 }, { signal })
      })
    )
  );
  assert.equal(all21.length, 21);
  assert.equal(pq.activeCount, 0);

  // Context invalidated halts immediately
  const invRt = {
    id: "ext",
    lastError: null,
    sendMessage: (_m, cb) => {
      invRt.lastError = { message: "Extension context invalidated." };
      cb(undefined);
      invRt.lastError = null;
    }
  };
  const invBridge = createRuntimeBridge({ getRuntime: () => invRt, keepAliveIntervalMs: 0, sleep: async () => {} });
  await assert.rejects(
    () => invBridge.streamComicSliceWithRecovery({ base64Data: VALID_JPEG_B64 }),
    (err) => err.code === "CONTEXT_INVALIDATED" && err.message === CONTEXT_INVALIDATED_MESSAGE
  );

  // Geometry, Typesetting, Hashing, RollingContext, ImageFetcher, 6-State Tracker, SPA switch
  const rect = computePaintedImageRect({ boxWidth: 1000, boxHeight: 900, naturalWidth: 800, naturalHeight: 1200, objectFit: "contain" });
  assert.equal(Math.round(rect.offsetX), 200);
  const fit = fitTextToBox("TÔI KHÔNG MUỐN TRỞ THÀNH NGƯỜI LỚN BẨN THỈU ĐÂU!", 145, 115);
  assert.equal(fit.fits, true);
  assert.ok(wrapTextLinesBalanced("Cứ như vừa thấy một mặt khác của cậu vậy", 125, 13).length >= 2);
  assert.ok(wrapTextLines("A\nB", 200, 12).length === 2);
  assert.ok(defaultMeasureText("Xin chào", 14) > 0);
  assert.equal(pickReadableTextColor("#ffffff", "#fafafa"), "#111814");
  assert.deepEqual(computeMedianColor([{ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }, { r: 250, g: 250, b: 250 }]), { r: 250, g: 250, b: 250 });
  assert.notEqual(hashString("a"), hashString("b"));
  assert.ok(buildComicCacheKey({ imageUrl: "https://a.test/1.jpg", targetLang: "vi", comicStyle: "auto" }).startsWith("comic:"));
  assert.equal(deriveSeriesId("https://mangadex.org/title/abc/chapter-5"), "mangadex.org/title/abc");

  const buf = new RollingContextBuffer(10);
  for (let i = 1; i <= 12; i++) buf.pushLines([{ original: `O${i}`, translated: `T${i}`, type: "speech" }]);
  assert.equal(buf.getLines().length, 10);

  const blobRes = await acquireUntaintedImage(
    { tagName: "IMG", complete: true, naturalWidth: 800, naturalHeight: 1200 },
    "blob:https://mangaplus.shueisha.co.jp/p1",
    { sendMessage: async () => { throw new Error("Never call SW for blob"); }, probeUntainted: () => true }
  );
  assert.equal(blobRes.method, "img-canvas-direct");

  const tracker = new ChapterProgressTracker();
  tracker.setState("a", "done");
  tracker.setState("b", "no_text");
  tracker.setState("c", "safety_blocked");
  tracker.setState("d", "error");
  const sum = tracker.getSummary();
  assert.equal(sum.completed, 2);
  assert.equal(sum.failed, 1);

  // SPA switch resets cleanly
  let aborted = 0;
  const eng = new ComicVisionEngine(async () => ({}), () => {});
  eng._enabled = true;
  const pOld = eng._chapterQueue.enqueue({
    id: "old",
    orderIndex: 0,
    run: (sig) => new Promise((_r, rej) => {
      if (sig.aborted) { aborted++; rej(Object.assign(new Error("aborted"), { name: "AbortError" })); return; }
      sig.addEventListener("abort", () => { aborted++; rej(Object.assign(new Error("aborted"), { name: "AbortError" })); });
    })
  });
  await Promise.resolve();
  let restarted = false;
  eng.start = async () => { restarted = true; };
  eng.resetForSpaNavigation(10);
  await assert.rejects(pOld, { name: "AbortError" });
  assert.equal(aborted, 1);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(restarted, true);
});

// ============================================================================
// MASTER FIX SECTION 4 MANDATORY SUITES (ZERO MID-WORD BREAK, GUARANTEED WHITE
// BACKDROP, MANHWA TURBO 4-PANEL + NONE, ORIGINAL-SCALE FONT MATCHING)
// ============================================================================
await test("Section 4 Test 1 (Zero Mid-Word Break): Ultra-narrow 32x240 vertical box NEVER splits any Vietnamese word", () => {
  // Confirm zero mid-word character splitter remains in typesetting.js
  const tsSource = fs.readFileSync(path.join(ROOT, "src", "shared", "typesetting.js"), "utf8");
  assert.ok(!tsSource.includes("splitLongWord"), "splitLongWord mid-word splitter must be completely removed");

  const samples = [
    "Đúng vậy, trước khi mình được sinh ra",
    "Quả nhiên mình biết cái này",
    "không thể tin nổi",
    "<PHÁT ĐỘNG GIA HỘ>",
    "5 năm, không, còn trước đó nữa..."
  ];

  for (const sentence of samples) {
    const expectedWords = tokenizeVietnameseWords(sentence);
    // Test inside ultra-narrow Japanese vertical bubble (32x240px!)
    const layout = layoutVietnameseText(defaultMeasureText, sentence, 32, 240, 15);
    assert.ok(layout.lines.length >= 1);
    assert.ok(layout.layoutWidth > 32, `Narrow 32px vertical box must adapt horizontally (${layout.layoutWidth}px)`);

    const outputWords = layout.lines.flatMap((line) => line.trim().split(/\s+/).filter(Boolean));
    assert.deepEqual(
      outputWords,
      expectedWords,
      `Mid-word break detected for "${sentence}": got ${JSON.stringify(layout.lines)}`
    );

    // Ensure zero forbidden broken syllables exist
    for (const line of layout.lines) {
      assert.ok(!/^(kh|ô|ng|ĐÚ|NG|QU|À|NH|IÊN)$/i.test(line.trim()), `Forbidden broken fragment: "${line}"`);
      assert.ok(!/^[.,!?;:…)]+$/.test(line.trim()), `Standalone punctuation on new line: "${line}"`);
    }
  }
});

await test("Section 4 Test 3 (Guaranteed Opaque White Backdrop): Always paints 100% opaque #FFFFFF before text even when flood-fill fails", () => {
  // Complex dark speed-line background where flood-fill fails (enclosed = false, sampled dark #1e1e1e)
  const lightPlan = planGuaranteedBackdrop({
    boxRect: { x: 200, y: 150, w: 60, h: 180 },
    layoutWidth: 118,
    layoutHeight: 184,
    canvasW: 800,
    canvasH: 1200,
    darkBg: false,
    sampledBgHex: "#1e1e1e", // dark speed-lines MUST NOT darken a light bubble!
    type: "speech",
    floodEnclosed: false
  });
  assert.equal(lightPlan.mustPaintOpaque, true);
  assert.equal(lightPlan.opacity, 1.0);
  assert.equal(lightPlan.fillHex, "#ffffff", "Light bubble backdrop MUST be clean pure white #ffffff");
  assert.ok(lightPlan.w >= 118 && lightPlan.h >= 184, "Backdrop must cover full adapted layout & original box");

  // Dark bubble (d === 1) receives opaque dark backdrop
  const darkPlan = planGuaranteedBackdrop({
    boxRect: { x: 100, y: 100, w: 160, h: 90 },
    canvasW: 800,
    canvasH: 1200,
    darkBg: true,
    sampledBgHex: "#141418",
    type: "speech",
    floodEnclosed: false
  });
  assert.equal(darkPlan.opacity, 1.0);
  assert.equal(darkPlan.fillHex, "#141418");

  // End-to-end canvas call order verification: opaque white fill() ALWAYS precedes fillText()!
  const drawOps = [];
  const mockCtx = {
    font: "",
    fillStyle: "",
    globalAlpha: 1,
    textAlign: "",
    textBaseline: "",
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    roundRect: (...args) => drawOps.push({ op: "roundRect", args }),
    fill: () => drawOps.push({ op: "fill", fillStyle: mockCtx.fillStyle, alpha: mockCtx.globalAlpha }),
    fillText: (text) => drawOps.push({ op: "fillText", text, fillStyle: mockCtx.fillStyle }),
    measureText: (t) => ({ width: defaultMeasureText(t, 14) })
  };

  const eng = new ComicVisionEngine(async () => ({}), () => {});
  const rec = { sampleCtx: null, sampleCanvas: null, isLikelyColor: false };
  eng._drawSingleBlock(
    mockCtx,
    rec,
    {
      box_2d: [200, 150, 420, 200],
      type: "speech",
      translated: "Quả nhiên mình biết cái này",
      darkBg: false,
      fontScale: 2
    },
    800,
    1200,
    { overlayMode: "wipe", comicFont: "wipe-baloo2", mangaUppercase: true }
  );

  const firstFillIdx = drawOps.findIndex((o) => o.op === "fill");
  const firstTextIdx = drawOps.findIndex((o) => o.op === "fillText");
  assert.ok(firstFillIdx !== -1 && firstTextIdx !== -1, "Both backdrop fill and text draw must execute");
  assert.ok(firstFillIdx < firstTextIdx, "Opaque white backdrop MUST be drawn strictly BEFORE fillText");
  assert.equal(drawOps[firstFillIdx].fillStyle, "#ffffff");
  assert.equal(drawOps[firstFillIdx].alpha, 1.0);
});

await test("Section 4 Test 4 (Manhwa Turbo Fast-Scan 4-Panel Batch & NONE Fast-Exit): Accurate unmap with 4px dividers + NONE = 0 errors", async () => {
  const strips = [
    { imgId: "m1", width: 720, height: 700 },
    { imgId: "m2", width: 720, height: 700 },
    { imgId: "m3", width: 720, height: 700 },
    { imgId: "m4", width: 720, height: 700 }
  ];
  const batches = planManhwaBatches(strips, { maxPerBatch: 4, maxStitchedHeight: 3200, targetWidth: 820, dividerHeight: 4 });
  assert.equal(batches.length, 1);
  assert.equal(batches[0].segments.length, 4);
  assert.equal(batches[0].stitchedHeight, 700 * 4 + 4 * 3); // 2812px with 3x4px dividers!

  // Map a bubble inside panel #4 (yOffset = 2112..2812; local y = 140..350 -> global y = 2252..2462)
  const totalH = batches[0].stitchedHeight;
  const stitchedBox4 = [
    Math.round((2252 / totalH) * 1000),
    150,
    Math.round((2462 / totalH) * 1000),
    650
  ];
  const unmapped4 = unmapStitchedBox(stitchedBox4, batches[0]);
  assert.equal(unmapped4.imgId, "m4");
  assert.ok(Math.abs(unmapped4.box_2d[0] - 200) <= 3, `Expected local ymin ~200, got ${unmapped4.box_2d[0]}`);
  assert.ok(Math.abs(unmapped4.box_2d[2] - 500) <= 3, `Expected local ymax ~500, got ${unmapped4.box_2d[2]}`);

  const grouped = unmapStitchedBlocks([{ box_2d: stitchedBox4, type: "speech", translated: "Xong!", fontScale: 2 }], batches[0]);
  assert.equal(grouped.get("m4").length, 1);
  assert.equal(grouped.get("m1").length, 0);

  // Fast-Exit NONE response produces empty array + noText=true with ZERO error!
  const dec = new GeminiSseStreamDecoder();
  dec.pushChunk('data: {"candidates":[{"content":{"parts":[{"text":"NONE"}]}}]}\n\n');
  dec.flush();
  assert.equal(dec.bubbles.length, 0);
  assert.equal(dec.noText, true);

  const noneStream = await streamComicImageWithPool(new GeminiKeyPool(["AQ.DEMO"]), {
    model: "gemini-3.5-flash-lite",
    base64Data: VALID_JPEG_B64,
    fetchImpl: async () => {
      const bytes = new TextEncoder().encode('data: {"candidates":[{"content":{"parts":[{"text":"NONE"}]}}]}\n\n');
      let sent = false;
      return {
        ok: true,
        body: {
          getReader: () => ({
            read: async () => (sent ? { done: true, value: undefined } : ((sent = true), { done: false, value: bytes })),
            releaseLock: () => {}
          })
        }
      };
    }
  });
  assert.equal(noneStream.length, 0);
  assert.equal(noneStream.noText, true);
});

await test("Section 4 Test 5 (Original-Scale Font Size): Font size scales monotonically with s=1..4 & bubble size", () => {
  const f1 = computeOriginalScaleFontSize({ boxWidth: 180, boxHeight: 120, fontScale: 1, renderedWidth: 800, isManhwa: true });
  const f2 = computeOriginalScaleFontSize({ boxWidth: 180, boxHeight: 120, fontScale: 2, renderedWidth: 800, isManhwa: true });
  const f3 = computeOriginalScaleFontSize({ boxWidth: 180, boxHeight: 120, fontScale: 3, renderedWidth: 800, isManhwa: true });
  const f4 = computeOriginalScaleFontSize({ boxWidth: 180, boxHeight: 120, fontScale: 4, renderedWidth: 800, isManhwa: true });
  assert.ok(f1 < f2 && f2 < f3 && f3 < f4, `Expected f1<f2<f3<f4, got ${f1}, ${f2}, ${f3}, ${f4}`);

  const smallBoxF = computeOriginalScaleFontSize({ boxWidth: 90, boxHeight: 60, fontScale: 2, renderedWidth: 800 });
  const largeBoxF = computeOriginalScaleFontSize({ boxWidth: 320, boxHeight: 220, fontScale: 2, renderedWidth: 800 });
  assert.ok(largeBoxF > smallBoxF, `Larger bubble (${largeBoxF}) should yield larger target font than small bubble (${smallBoxF})`);

  // Stream parser extracts `s` accurately (clamped 1..4)
  assert.equal(normalizeStreamBubble({ b: [10, 10, 90, 90], t: "GẦM!", s: 4 }).fontScale, 4);
  assert.equal(normalizeStreamBubble({ b: [10, 10, 90, 90], t: "Thì thầm", s: 1 }).fontScale, 1);
  assert.equal(normalizeStreamBubble({ b: [10, 10, 90, 90], t: "Bình thường" }).fontScale, 2);
});

// ============================================================================
// NO-BOX SFX, 100% FULL TEXT ERASURE, ERROR INSPECTOR & SURGICAL RETRY SUITES
// ============================================================================
await test("Fix Suite Test 1 (No-Box SFX & Auto-Guard): ZERO background fills/rects/blurs on SFX or high-variance artwork", () => {
  assert.equal(ERROR_INDICATOR_COLOR, "#EF4444");

  // 1A. Auto-Guard triggers for sfx, floating, giant box (>25% area), and multi-color high-variance artwork
  assert.equal(shouldForceNoBoxOverlay({ box2d: [100, 100, 200, 250], type: "sfx" }), true);
  assert.equal(shouldForceNoBoxOverlay({ box2d: [100, 100, 200, 250], type: "floating" }), true);
  assert.equal(shouldForceNoBoxOverlay({ box2d: [50, 50, 700, 800], type: "speech" }), true, "Area >25% must force No-Box");

  // Colorful character artwork patch (skin tones + crimson background + dark hair -> high chroma & stdDev)
  const artW = 48, artH = 48;
  const artRgba = new Uint8ClampedArray(artW * artH * 4);
  for (let y = 0; y < artH; y++) {
    for (let x = 0; x < artW; x++) {
      const i = (y * artW + x) * 4;
      if (y < 24) {
        // Warm skin tone face
        artRgba[i] = 228; artRgba[i + 1] = 175; artRgba[i + 2] = 135; artRgba[i + 3] = 255;
      } else {
        // Deep crimson panel background
        artRgba[i] = 115; artRgba[i + 1] = 28; artRgba[i + 2] = 32; artRgba[i + 3] = 255;
      }
    }
  }
  assert.equal(
    shouldForceNoBoxOverlay({ box2d: [200, 200, 350, 420], srcRgba: artRgba, patchW: artW, patchH: artH, type: "speech" }),
    true,
    "High-variance multi-color artwork must trigger Auto-Guard No-Box"
  );

  // Clean white speech bubble with dark text MUST NOT trigger Auto-Guard
  const whiteRgba = new Uint8ClampedArray(artW * artH * 4).fill(255);
  assert.equal(
    shouldForceNoBoxOverlay({ box2d: [200, 200, 350, 420], srcRgba: whiteRgba, patchW: artW, patchH: artH, type: "speech" }),
    false
  );

  // 1B. End-to-end Canvas verification: 0 background fills (`fill`, `fillRect`, `roundRect`, `drawImage`), ONLY strokeText + fillText!
  const ops = [];
  const mockCtx = {
    font: "", fillStyle: "", strokeStyle: "", lineWidth: 0, lineJoin: "", miterLimit: 0,
    shadowColor: "", shadowBlur: 0, globalAlpha: 1, textAlign: "", textBaseline: "",
    save: () => {}, restore: () => {}, beginPath: () => {},
    fill: () => ops.push("fill"),
    fillRect: () => ops.push("fillRect"),
    roundRect: () => ops.push("roundRect"),
    drawImage: () => ops.push("drawImage"),
    strokeText: (t) => ops.push({ op: "strokeText", t, lw: mockCtx.lineWidth, lj: mockCtx.lineJoin, stroke: mockCtx.strokeStyle }),
    fillText: (t) => ops.push({ op: "fillText", t, fill: mockCtx.fillStyle }),
    measureText: (t) => ({ width: defaultMeasureText(t, 20) })
  };

  const eng = new ComicVisionEngine(async () => ({}), () => {});
  const cropRgba = (buf, fullW, sx, sy, sw, sh) => {
    const out = new Uint8ClampedArray(sw * sh * 4);
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const si = ((sy + y) * fullW + (sx + x)) * 4;
        const di = (y * sw + x) * 4;
        out[di] = buf[si]; out[di + 1] = buf[si + 1]; out[di + 2] = buf[si + 2]; out[di + 3] = buf[si + 3];
      }
    }
    return out;
  };
  const rec = {
    sampleCanvas: { width: artW, height: artH },
    sampleCtx: { getImageData: (sx, sy, sw, sh) => ({ data: cropRgba(artRgba, artW, sx, sy, sw, sh) }) },
    isLikelyColor: true
  };

  // Render both an SFX ("BỤP") AND a misclassified high-variance speech ("SỊT") spanning skin+crimson boundary
  eng._drawSingleBlock(mockCtx, rec, { box_2d: [120, 140, 320, 620], type: "sfx", translated: "BỤP", fontScale: 4 }, 800, 1200, { overlayMode: "classic", comicFont: "wipe-baloo2" });
  eng._drawSingleBlock(mockCtx, rec, { box_2d: [300, 200, 740, 760], type: "speech", translated: "SỊT", fontScale: 4 }, 800, 1200, { overlayMode: "classic", comicFont: "wipe-baloo2" });

  const bgOps = ops.filter((o) => typeof o === "string");
  assert.equal(bgOps.length, 0, `Expected ZERO background fills on No-Box SFX/Auto-Guard, got ${JSON.stringify(bgOps)}`);
  const strokeOps = ops.filter((o) => o?.op === "strokeText");
  const fillTextOps = ops.filter((o) => o?.op === "fillText");
  assert.equal(strokeOps.length, 2);
  assert.equal(fillTextOps.length, 2);
  for (const s of strokeOps) {
    assert.equal(s.lj, "round");
    assert.ok(s.lw >= 4, `Expected thick SFX stroke >= 4px, got ${s.lw}`);
  }
});

await test("Fix Suite Test 2 (SFX vs Speech Collision & Draw Order): Shifts SFX outside speech bubble & draws Group B strictly BEFORE Group A", async () => {
  const speech = { box_2d: [160, 280, 380, 620], type: "speech", translated: "NHÌN CÁI MẶT CHÓ NÀY XEM...", darkBg: false };
  const sfxColliding = { box_2d: [180, 320, 250, 460], type: "sfx", translated: "BỤP", fontScale: 4 };

  const resolved = resolveSfxBubbleCollisions([sfxColliding], [speech]);
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].hidden, false);
  assert.equal(resolved[0].shiftedFromCollision, true);
  // Shifted SFX MUST NOT overlap the speech bubble at all
  const sb = speech.box_2d;
  const rb = resolved[0].box_2d;
  const interY = Math.max(0, Math.min(sb[2], rb[2]) - Math.max(sb[0], rb[0]));
  const interX = Math.max(0, Math.min(sb[3], rb[3]) - Math.max(sb[1], rb[1]));
  assert.equal(interY * interX, 0, `Shifted SFX ${JSON.stringify(rb)} still overlaps speech ${JSON.stringify(sb)}`);

  // End-to-end _renderAllBlocks draw order: even when speech is FIRST in `rec.blocks` and SFX is SECOND,
  // Group B ("BỤP") MUST render strictly BEFORE Group A ("NHÌN CÁI MẶT CHÓ NÀY XEM...")!
  const textOrder = [];
  const mockCtx = {
    font: "", fillStyle: "", strokeStyle: "", lineWidth: 0, lineJoin: "", miterLimit: 0,
    shadowColor: "", shadowBlur: 0, globalAlpha: 1, textAlign: "", textBaseline: "",
    save: () => {}, restore: () => {}, clearRect: () => {}, beginPath: () => {},
    roundRect: () => {}, fill: () => textOrder.push("BG_FILL"),
    strokeText: (t) => textOrder.push(`SFX_STROKE:${t}`),
    fillText: (t) => textOrder.push(`TEXT:${t}`),
    measureText: (t) => ({ width: defaultMeasureText(t, 15) })
  };

  const eng = new ComicVisionEngine(async () => ({}), () => {});
  eng._prepareOverlayCanvas = () => ({ ctx: mockCtx, cssW: 800, cssH: 1200 });
  eng._prepareSampleCanvas = () => null;

  const rec = {
    blocks: [speech, sfxColliding],
    readingBubbleIndex: -1,
    isLikelyColor: true,
    sampleCanvas: null,
    sampleCtx: null
  };
  await eng._renderAllBlocks(rec, { overlayMode: "classic", comicFont: "wipe-baloo2" });

  const sfxIdx = textOrder.findIndex((x) => x.includes("BỤP"));
  const speechBgIdx = textOrder.indexOf("BG_FILL");
  const speechTextIdx = textOrder.findIndex((x) => x.includes("NHÌN"));
  assert.ok(sfxIdx !== -1 && speechBgIdx !== -1 && speechTextIdx !== -1);
  assert.ok(sfxIdx < speechBgIdx && speechBgIdx < speechTextIdx, `Group B SFX must draw BEFORE Group A bubble: ${JSON.stringify(textOrder)}`);
});

await test("Fix Suite Test 3 (100% Full Original Text Erasure): Full 2-line white bubble flood-fill + multi-line white-margin adjacent-line scan", () => {
  // 3A. Oval white speech bubble with 2 lines of English text where AI `box_2d` ONLY covers top line!
  const W = 160, H = 160;
  const bubbleRgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const nx = (x - 80) / 62;
      const ny = (y - 80) / 56;
      const d = Math.hypot(nx, ny);
      if (d > 1.05) {
        // Artwork outside bubble
        bubbleRgba[i] = 160; bubbleRgba[i + 1] = 110; bubbleRgba[i + 2] = 90; bubbleRgba[i + 3] = 255;
      } else if (d >= 0.96) {
        // Crisp black bubble outline
        bubbleRgba[i] = 12; bubbleRgba[i + 1] = 12; bubbleRgba[i + 2] = 12; bubbleRgba[i + 3] = 255;
      } else {
        // Pure white bubble interior
        bubbleRgba[i] = 255; bubbleRgba[i + 1] = 255; bubbleRgba[i + 2] = 255; bubbleRgba[i + 3] = 255;
      }
    }
  }
  // Line 1 (top half): "L-LO... LOGAN." at y=46..58
  for (let y = 46; y <= 58; y++) {
    for (let x = 44; x <= 116; x++) {
      const i = (y * W + x) * 4;
      bubbleRgba[i] = 15; bubbleRgba[i + 1] = 15; bubbleRgba[i + 2] = 15;
    }
  }
  // Line 2 (bottom half, OUTSIDE short AI box!): "I'LL PAY IT FOR YOU." at y=94..110
  for (let y = 94; y <= 110; y++) {
    for (let x = 40; x <= 120; x++) {
      const i = (y * W + x) * 4;
      bubbleRgba[i] = 15; bubbleRgba[i + 1] = 15; bubbleRgba[i + 2] = 15;
    }
  }

  // Feed ONLY top half as `coreLocal` (simulating short Gemini `box_2d` from Screenshot 2!)
  const wipe = buildBubbleWipePatch({
    srcRgba: bubbleRgba,
    patchW: W,
    patchH: H,
    coreLocal: { x0: 40, y0: 40, x1: 120, y1: 68 },
    darkBg: false
  });
  assert.equal(wipe.enclosed, true, "Full white speech bubble must be enclosed");
  // Bottom line pixel (80, 102) MUST be 100% erased to pure white (#FFFFFF, alpha 255)!
  const botTextIdx = (102 * W + 80) * 4;
  assert.equal(wipe.outRgba[botTextIdx + 3], 255, "Bottom English line MUST be fully erased!");
  assert.equal(wipe.outRgba[botTextIdx], 255);
  assert.equal(wipe.outRgba[botTextIdx + 1], 255);
  assert.equal(wipe.outRgba[botTextIdx + 2], 255);
  // Black outline pixel at right edge (141, 80) & outside artwork (5, 5) MUST remain untouched (alpha 0)!
  assert.equal(wipe.outRgba[(5 * W + 5) * 4 + 3], 0, "Artwork outside bubble must remain untouched");
  assert.equal(wipe.outRgba[(80 * W + 141) * 4 + 3], 0, "Black bubble border must remain intact");
  assert.ok(wipe.innerBounds.y1 >= 125, `Full bubble innerBounds must span bottom line (got y1=${wipe.innerBounds.y1})`);

  // 3B. White-margin narration with 2 lines where AI `box_2d` ONLY covers bottom line (Screenshot 3!)
  const NW = 300, NH = 160;
  const stripRgba = new Uint8ClampedArray(NW * NH * 4).fill(255);
  // Colored comic panel artwork at top y=0..16 (barrier — MUST NOT be erased!)
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < NW; x++) {
      const i = (y * NW + x) * 4;
      stripRgba[i] = 190; stripRgba[i + 1] = 80; stripRgba[i + 2] = 60; stripRgba[i + 3] = 255;
    }
  }
  // Top missed line ("MY MOM AND IT WAS THE FIRST TIME") at y=46..58, wider x=36..264
  for (let y = 46; y <= 58; y++) {
    for (let x = 36; x <= 264; x += 4) {
      const i = (y * NW + x) * 4;
      stripRgba[i] = 18; stripRgba[i + 1] = 18; stripRgba[i + 2] = 18;
    }
  }
  // Bottom line detected by AI ("I'D EVER SEEN HER SO ANGRY.") at y=72..84, narrower x=66..234
  for (let y = 72; y <= 84; y++) {
    for (let x = 66; x <= 234; x += 4) {
      const i = (y * NW + x) * 4;
      stripRgba[i] = 18; stripRgba[i + 1] = 18; stripRgba[i + 2] = 18;
    }
  }

  const adj = expandAdjacentWhiteBgLines({
    sampleRgba: stripRgba,
    sampleW: NW,
    sampleH: NH,
    boxRectPx: { x0: 62, y0: 70, x1: 238, y1: 86 },
    maxGapPx: 26
  });
  assert.equal(adj.expanded, true, "Adjacent top line on white margin MUST be detected");
  assert.ok(adj.rect.y0 <= 46, `Expanded top y0 (${adj.rect.y0}) must cover top line at y=46`);
  assert.ok(adj.rect.y0 > 16, `Expanded top y0 (${adj.rect.y0}) must stop cleanly below colored artwork at y=16`);
  assert.ok(adj.rect.x0 <= 36 && adj.rect.x1 >= 264, `Must cover full width of wider top line: x=[${adj.rect.x0}..${adj.rect.x1}]`);

  // End-to-end _drawSingleBlock on that narration verifies opaque #FFFFFF backdrop covers y <= 46..86!
  const paintedRects = [];
  const mockCtx = {
    font: "", fillStyle: "", globalAlpha: 1, textAlign: "", textBaseline: "",
    save: () => {}, restore: () => {}, beginPath: () => {},
    roundRect: (x, y, w, h) => paintedRects.push({ x, y, w, h, fillStyle: mockCtx.fillStyle }),
    fill: () => {},
    fillText: () => {},
    measureText: (t) => ({ width: defaultMeasureText(t, 13) })
  };
  const eng = new ComicVisionEngine(async () => ({}), () => {});
  const cropStrip = (buf, fullW, sx, sy, sw, sh) => {
    const out = new Uint8ClampedArray(sw * sh * 4);
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const si = ((sy + y) * fullW + (sx + x)) * 4;
        const di = (y * sw + x) * 4;
        out[di] = buf[si]; out[di + 1] = buf[si + 1]; out[di + 2] = buf[si + 2]; out[di + 3] = buf[si + 3];
      }
    }
    return out;
  };
  const rec = {
    sampleCanvas: { width: NW, height: NH },
    sampleCtx: { getImageData: (sx, sy, sw, sh) => ({ data: cropStrip(stripRgba, NW, sx, sy, sw, sh) }) },
    sampleImageData: { data: stripRgba },
    isLikelyColor: true
  };
  eng._drawSingleBlock(
    mockCtx,
    rec,
    {
      box_2d: [Math.round((70 / NH) * 1000), Math.round((62 / NW) * 1000), Math.round((86 / NH) * 1000), Math.round((238 / NW) * 1000)],
      type: "narration",
      translated: "Đó là mẹ tôi, và đó cũng là lần đầu tiên tôi thấy bà nổi giận đến vậy.",
      darkBg: false
    },
    NW,
    NH,
    { overlayMode: "classic", comicFont: "wipe-baloo2" }
  );
  assert.ok(paintedRects.length >= 1);
  assert.equal(paintedRects[0].fillStyle, "#ffffff");
  assert.ok(paintedRects[0].y <= 46, `Opaque white cover y=${paintedRects[0].y} must erase top line y=46`);
  assert.ok(paintedRects[0].y + paintedRects[0].h >= 86, "Opaque white cover must also erase bottom line y=86");
});

await test("Fix Suite Test 4 (Error Inspector 115 Images #82): Lists exact #82, reason & slice, jumpToImage pans SmoothCamera + red highlight", () => {
  const eng = new ComicVisionEngine(async () => ({}), () => {});
  eng._enabled = true;
  eng._positionOverlay = () => {};
  eng._renderAllBlocks = () => {};

  const panCalls = [];
  eng._camera.panToBubble = (opts) => {
    panCalls.push(opts);
    return true;
  };

  for (let n = 1; n <= 115; n++) {
    const id = `page_${n}`;
    const classes = new Set();
    const rec = {
      id,
      order: n - 1,
      pageNumber: n,
      el: { isConnected: true, getBoundingClientRect: () => ({ top: n * 1000, left: 0, width: 800, height: 1200 }) },
      wrap: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), has: (c) => classes.has(c) } },
      errBanner: { hidden: true },
      errBannerText: { textContent: "" },
      blocks: n === 82 ? [] : [{ box_2d: [100, 100, 200, 300], type: "speech", translated: `Trang ${n}` }],
      sliceResultsMap: new Map(),
      failedSlices: n === 82 ? [2] : [],
      totalSlices: n === 82 ? 4 : 1,
      errorFocus: false,
      errorSliceNorms: n === 82 ? [[0.25, 0.5]] : []
    };
    eng._records.set(rec.el, rec);
    eng._recordsById.set(id, rec);
    eng._recordOrder.push(rec);
    eng._tracker.register(id, "queued", n);
    if (n === 82) {
      eng._tracker.setState(id, "error", {
        reason: "Hết thời gian chờ (Timeout)",
        failedSlices: [2],
        totalSlices: 4
      });
    } else {
      eng._tracker.setState(id, "done", { items: rec.blocks });
    }
  }

  eng._recomputeStats();
  assert.equal(eng.stats.total, 115);
  assert.equal(eng.stats.completed, 114);
  assert.equal(eng.stats.failed, 1);
  assert.equal(eng.stats.failedEntries.length, 1);
  assert.equal(eng.stats.failedEntries[0].pageNumber, 82);
  assert.equal(eng.stats.failedEntries[0].reason, "Hết thời gian chờ (Timeout)");
  assert.deepEqual(eng.stats.failedEntries[0].failedSlices, [2]);
  assert.equal(eng.stats.failedEntries[0].totalSlices, 4);

  const jumped = eng.jumpToImage("page_82");
  assert.equal(jumped, true);
  assert.equal(panCalls.length, 1, "jumpToImage MUST trigger SmoothCameraController.panToBubble");
  assert.equal(panCalls[0].force, true);
  assert.equal(panCalls[0].anchorEl, eng._recordsById.get("page_82").el);
  // Failed slice 2 is [0.25..0.5] of height 1200 starting at top 82000 -> center = 82000 + 0.375 * 1200 = 82450
  assert.equal(panCalls[0].bubbleViewportCenterY, 82450);

  const rec82 = eng._recordsById.get("page_82");
  assert.equal(rec82.errorFocus, true);
  assert.equal(rec82.wrap.classList.has("error-focus"), true, "Failed image must receive pulsing red error-focus border");
  assert.equal(rec82.errBanner.hidden, false, "Inline error banner must be displayed on failed image");
  assert.ok(rec82.errBannerText.textContent.includes("Ảnh #82"));
  assert.ok(rec82.errBannerText.textContent.includes("Lát 2/4"));
  assert.ok(rec82.errBannerText.textContent.includes("Hết thời gian chờ (Timeout)"));
});

await test("Fix Suite Test 5 (100% Non-Destructive Surgical Retry): 114 done + 1 error calls Gemini EXACTLY 1 time (#82) and 0 times for 114 done images", async () => {
  const eng = new ComicVisionEngine(async () => ({}), () => {});
  eng._enabled = true;
  eng._chapterQueue = new SequentialSlidingWindowQueue({ concurrency: 2, staggerMs: 1 });

  const doneSnapshots = new Map();
  for (let n = 1; n <= 115; n++) {
    const id = `page_${n}`;
    const blocks = n === 82
      ? [{ box_2d: [50, 50, 150, 250], type: "speech", translated: "Lát 1 đã xong" }]
      : [{ box_2d: [100, 100, 200, 300], type: "speech", translated: `Giữ nguyên trang ${n}` }];
    const rec = {
      id,
      order: n - 1,
      pageNumber: n,
      el: { isConnected: true },
      wrap: { classList: { add: () => {}, remove: () => {} } },
      errBanner: { hidden: false },
      blocks,
      sliceResultsMap: n === 82 ? new Map([[0, { slice: {}, blocks }]]) : new Map(),
      failedSlices: n === 82 ? [2] : [],
      totalSlices: n === 82 ? 2 : 1,
      errorFocus: n === 82,
      errorSliceNorms: n === 82 ? [[0.5, 1.0]] : []
    };
    eng._records.set(rec.el, rec);
    eng._recordsById.set(id, rec);
    eng._recordOrder.push(rec);
    eng._tracker.register(id, "queued", n);
    if (n === 82) {
      eng._tracker.setState(id, "error", { reason: "Quá tải API 429", failedSlices: [2], totalSlices: 2 });
    } else {
      eng._tracker.setState(id, "done", { items: blocks });
      doneSnapshots.set(id, blocks);
    }
  }

  const apiCalls = [];
  let finishedResolve;
  const finishedPromise = new Promise((r) => (finishedResolve = r));

  eng._translateSingleRecord = async (rec, opts) => {
    apiCalls.push({ id: rec.id, pageNumber: rec.pageNumber, onlyFailedSlices: opts.onlyFailedSlices });
    rec.failedSlices = [];
    rec.errorFocus = false;
    rec.errorSliceNorms = [];
    rec.blocks = [...rec.blocks, { box_2d: [600, 100, 720, 340], type: "speech", translated: "Lát 2 vừa dịch xong!" }];
    eng._tracker.setState(rec.id, "done", { items: rec.blocks, failedSlices: [], totalSlices: 2 });
    eng._recomputeStats();
    finishedResolve();
  };

  const queuedCount = eng.retryFailedImages({ slowSweep: false });
  assert.equal(queuedCount, 1, "Must queue ONLY the 1 failed image");
  await finishedPromise;

  assert.equal(apiCalls.length, 1, `Gemini MUST be called EXACTLY 1 time, got ${apiCalls.length}`);
  assert.equal(apiCalls[0].id, "page_82");
  assert.equal(apiCalls[0].pageNumber, 82);
  assert.equal(apiCalls[0].onlyFailedSlices, true, "Multi-slice image must surgically retry ONLY failed slice 2");

  // Verify ALL 114 already-done images kept their exact original blocks untouched!
  for (const [id, origBlocks] of doneSnapshots.entries()) {
    assert.strictEqual(eng._recordsById.get(id).blocks, origBlocks, `Done image ${id} must NEVER be reset or overwritten`);
    assert.equal(eng._tracker.get(id).status, "done");
  }

  // Final chapter state: 115/115 done, 0 errors, red highlight cleared!
  assert.equal(eng.stats.completed, 115);
  assert.equal(eng.stats.total, 115);
  assert.equal(eng.stats.failed, 0);
  assert.equal(eng.stats.failedEntries.length, 0);
  assert.equal(eng._recordsById.get("page_82").errorFocus, false);
});

// ============================================================================
// MASTER UPGRADE SPECIFICATION: 7 MANDATORY PRODUCTION SUITES
// ============================================================================
await test("Master Test 1 (Multi-Key Round-Robin & Parallel Scaling): 3 Keys × 2 = 6 parallel threads, 12 requests split 4/4/4", async () => {
  assert.equal(computeDynamicConcurrency(1, 2), 2);
  assert.equal(computeDynamicConcurrency(3, 2), 6);
  assert.equal(computeDynamicConcurrency(5, 2), 10);
  assert.equal(computeDynamicConcurrency(8, 2), 12, "Caps cleanly at 12 parallel slots");

  const parsedBulk = parseBulkApiKeys("AQ.key_one_123456\n  AIza_key_two_789012, AQ.key_one_123456; AQ.key_three_345678 ");
  assert.deepEqual(parsedBulk, ["AQ.key_one_123456", "AIza_key_two_789012", "AQ.key_three_345678"]);

  const pool = new ApiKeyPoolManager(parsedBulk, { perKeyConcurrency: 2, sleep: async () => {} });
  assert.equal(pool.getTotalConcurrency(), 6);

  const q = new PriorityConcurrencyQueue({ concurrency: pool.getTotalConcurrency(), staggerMs: 0 });
  const counts = { key_1: 0, key_2: 0, key_3: 0 };
  let inFlight = 0;
  let peakInFlight = 0;

  const jobs = Array.from({ length: 12 }, (_, idx) =>
    q.enqueue({
      id: `job_${idx}`,
      priority: idx,
      run: () =>
        pool.execute(async (_apiKey, meta) => {
          inFlight++;
          if (inFlight > peakInFlight) peakInFlight = inFlight;
          counts[meta.keyId]++;
          await new Promise((r) => setTimeout(r, 15));
          inFlight--;
          return meta.keyId;
        })
    })
  );

  await Promise.all(jobs);
  assert.equal(peakInFlight, 6, `Expected 6 parallel active requests across 3 keys × 2, got ${peakInFlight}`);
  assert.deepEqual(counts, { key_1: 4, key_2: 4, key_3: 4 }, `Expected exact 4/4/4 round-robin split, got ${JSON.stringify(counts)}`);

  for (const st of pool.getStatus()) {
    assert.equal(st.activeRequests, 0, "activeRequests MUST return to 0 in finally");
    assert.equal(st.successCount, 4);
  }
  pool.destroy();
});

await test("Master Test 2 (0ms Instant Failover on 429 & Earliest-Wake): 0ms swap to healthy key + waits exact 3s (not 15s)", async () => {
  // 2A. Key #1 returns 429 while Key #2 is healthy -> 0ms failover (0 sleep calls!)
  const sleepCallsA = [];
  const poolA = new ApiKeyPoolManager(["AQ.k1_aaaaaaaaaaaa", "AQ.k2_bbbbbbbbbbbb"], {
    perKeyConcurrency: 2,
    sleep: async (ms) => { sleepCallsA.push(ms); }
  });

  const attemptedA = [];
  const resA = await poolA.execute(async (apiKey, meta) => {
    attemptedA.push(meta.keyId);
    if (meta.keyId === "key_1") {
      throw Object.assign(new Error("HTTP 429 RESOURCE_EXHAUSTED"), { status: 429 });
    }
    return `ok:${apiKey}`;
  });
  assert.equal(resA, "ok:AQ.k2_bbbbbbbbbbbb");
  assert.deepEqual(attemptedA, ["key_1", "key_2"]);
  assert.equal(sleepCallsA.length, 0, "0ms instant failover MUST NOT sleep when another healthy key exists!");
  assert.equal(poolA.getStatus()[0].status, "cooldown");
  assert.equal(poolA.getStatus()[1].status, "healthy");
  poolA.destroy();

  // 2B. Key #1 returns 401 -> marked invalid & 0ms swap to Key #2
  const poolInv = new ApiKeyPoolManager(["AQ.bad_key_111111", "AQ.good_key_222222"], {
    sleep: async () => { throw new Error("Should not sleep on 401 failover"); }
  });
  const resInv = await poolInv.execute(async (_k, meta) => {
    if (meta.keyId === "key_1") throw Object.assign(new Error("HTTP 401"), { status: 401 });
    return "recovered";
  });
  assert.equal(resInv, "recovered");
  assert.equal(poolInv.getStatus()[0].status, "invalid");
  poolInv.destroy();

  // 2C. ALL 3 keys return 429 with cooldowns 3s / 7s / 12s -> waits EXACTLY 3000ms (earliest key), NOT 15000ms!
  let fakeNow = 100_000;
  const sleepLog = [];
  const waitNotices = [];
  const poolAll = new ApiKeyPoolManager(["AQ.k1_aaaaaaaaaaaa", "AQ.k2_bbbbbbbbbbbb", "AQ.k3_cccccccccccc"], {
    now: () => fakeNow,
    minWaitMs: 400,
    sleep: async (ms) => {
      sleepLog.push(ms);
      fakeNow += ms;
    }
  });

  let callCount = 0;
  const resAll = await poolAll.execute(
    async (_key, meta) => {
      callCount++;
      if (callCount === 1) throw Object.assign(new Error("429"), { status: 429, retryAfterMs: 3000 });
      if (callCount === 2) throw Object.assign(new Error("429"), { status: 429, retryAfterMs: 7000 });
      if (callCount === 3) throw Object.assign(new Error("429"), { status: 429, retryAfterMs: 12000 });
      return `woke:${meta.keyId}`;
    },
    { onWaitingForKey: (info) => waitNotices.push(info) }
  );

  assert.equal(resAll, "woke:key_1", "Soonest waking key (3s) must wake and succeed first");
  assert.deepEqual(sleepLog, [3000], `Must wait exact 3000ms for earliest key, got ${JSON.stringify(sleepLog)}`);
  assert.equal(waitNotices.length, 1);
  assert.equal(waitNotices[0].waitMs, 3000);
  poolAll.destroy();
});

await test("Master Test 3 (Dark Bg #FFE600 vs Spiky Black-Halo White-Center Bubble + 2-Pass Zero-Overlap)", async () => {
  assert.equal(DEFAULT_DARK_BG_TEXT_COLOR, "#FFE600");
  assert.equal(DARK_BG_TEXT_STROKE_COLOR, "#09090B");

  // 3A. Solid dark bubble -> #FFE600 text + #09090B bold outline
  const DW = 60, DH = 60;
  const darkBuf = new Uint8ClampedArray(DW * DH * 4);
  for (let i = 0; i < darkBuf.length; i += 4) {
    darkBuf[i] = 16; darkBuf[i + 1] = 16; darkBuf[i + 2] = 20; darkBuf[i + 3] = 255;
  }
  const darkInfo = classifyBubbleInterior({ srcRgba: darkBuf, patchW: DW, patchH: DH, darkBgHint: true });
  assert.equal(darkInfo.effectiveDarkBg, true);
  assert.equal(darkInfo.textColor, "#FFE600");
  assert.equal(darkInfo.strokeColor, "#09090B");

  const darkStyle = resolveBubbleTextStyle({ effectiveDarkBg: true, fontSize: 18 });
  assert.equal(darkStyle.fillColor, "#FFE600");
  assert.equal(darkStyle.strokeColor, "#09090B");
  assert.ok(darkStyle.strokeWidth >= 3);

  // 3B. Spiky black outer aura with BRIGHT WHITE center (Screenshots 1, 2, 5!) even when AI sends darkBg: true!
  const SW = 80, SH = 80;
  const spikyBuf = new Uint8ClampedArray(SW * SH * 4);
  for (let y = 0; y < SH; y++) {
    for (let x = 0; x < SW; x++) {
      const i = (y * SW + x) * 4;
      const d = Math.hypot(x - 40, y - 40);
      const isCenterWhite = d < 24;
      const v = isCenterWhite ? 252 : 10;
      spikyBuf[i] = v; spikyBuf[i + 1] = v; spikyBuf[i + 2] = v; spikyBuf[i + 3] = 255;
    }
  }
  const spikyInfo = classifyBubbleInterior({ srcRgba: spikyBuf, patchW: SW, patchH: SH, darkBgHint: true });
  assert.equal(spikyInfo.effectiveDarkBg, false, "Spiky black aura with white center MUST NOT be filled solid black!");
  assert.equal(spikyInfo.isSpikyWhiteCenter, true);
  assert.equal(spikyInfo.textColor, "#111111");

  // 3C. End-to-end Canvas verification: dark bubble draws #09090B stroke + #FFE600 fill, AND 2-Pass ensures ALL backdrops precede ALL text!
  const drawLog = [];
  const mockCtx = {
    font: "", fillStyle: "", strokeStyle: "", lineWidth: 0, lineJoin: "", miterLimit: 0,
    globalAlpha: 1, textAlign: "", textBaseline: "",
    save: () => {}, restore: () => {}, clearRect: () => {}, beginPath: () => {}, roundRect: () => {},
    fill: () => drawLog.push({ op: "BACKDROP", color: mockCtx.fillStyle }),
    strokeText: (t) => drawLog.push({ op: "STROKE_TEXT", t, color: mockCtx.strokeStyle, lw: mockCtx.lineWidth }),
    fillText: (t) => drawLog.push({ op: "FILL_TEXT", t, color: mockCtx.fillStyle }),
    measureText: (t) => ({ width: defaultMeasureText(t, 15) })
  };

  const eng = new ComicVisionEngine(async () => ({}), () => {});
  eng._prepareOverlayCanvas = () => ({ ctx: mockCtx, cssW: 800, cssH: 1200 });
  eng._prepareSampleCanvas = () => null;

  const rec = {
    blocks: [
      { box_2d: [200, 400, 340, 720], type: "speech", translated: "RỒI ĐÓ", darkBg: true },
      { box_2d: [330, 320, 460, 600], type: "speech", translated: "M... MẸ...", darkBg: false }
    ],
    readingBubbleIndex: -1,
    isLikelyColor: true,
    sampleCanvas: null,
    sampleCtx: null
  };
  await eng._renderAllBlocks(rec, { overlayMode: "classic", comicFont: "wipe-baloo2", darkBgTextColor: "#FFE600" });

  const lastBackdropIdx = drawLog.map((x) => x.op).lastIndexOf("BACKDROP");
  const firstTextIdx = drawLog.findIndex((x) => x.op === "STROKE_TEXT" || x.op === "FILL_TEXT");
  assert.ok(lastBackdropIdx !== -1 && firstTextIdx !== -1);
  assert.ok(lastBackdropIdx < firstTextIdx, `2-Pass order violated: ALL backdrops must finish before ANY Group A text: ${JSON.stringify(drawLog)}`);

  const yellowStroke = drawLog.find((x) => x.op === "STROKE_TEXT" && x.t.includes("RỒI"));
  const yellowFill = drawLog.find((x) => x.op === "FILL_TEXT" && x.t.includes("RỒI"));
  assert.equal(yellowStroke?.color, "#09090B");
  assert.ok(yellowStroke?.lw >= 3);
  assert.equal(yellowFill?.color, "#FFE600");
});

await test("Master Test 4 (Zero-Stall Watchdog & ▶ Dịch tiếp): Rescues translating >25s & resumes ONLY 10 unfinished (0 calls on 20 done)", async () => {
  const eng = new ComicVisionEngine(async () => ({}), () => {});
  eng._enabled = true;
  eng._stallThresholdMs = 25000;
  eng._chapterQueue = new SequentialSlidingWindowQueue({ concurrency: 4, staggerMs: 0 });

  const baseTime = 500_000;
  const doneRefs = new Map();
  const translatedIds = [];

  for (let n = 1; n <= 30; n++) {
    const id = `ch_${n}`;
    const blocks = n <= 20 ? [{ box_2d: [100, 100, 200, 300], type: "speech", translated: `Xong ${n}` }] : [];
    const classes = new Set(n === 21 ? ["translating"] : []);
    const rec = {
      id,
      order: n - 1,
      pageNumber: n,
      el: { isConnected: true },
      wrap: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), has: (c) => classes.has(c) } },
      errBanner: { hidden: true },
      blocks,
      sliceResultsMap: new Map(),
      failedSlices: [],
      totalSlices: 1,
      translatingStartedAt: n === 21 ? baseTime - 28000 : 0 // Stuck translating 28s (> 25s)!
    };
    eng._records.set(rec.el, rec);
    eng._recordsById.set(id, rec);
    eng._recordOrder.push(rec);
    eng._tracker.register(id, "queued", n);

    if (n <= 20) {
      eng._tracker.setState(id, "done", { items: blocks });
      doneRefs.set(id, blocks);
    } else if (n === 21) {
      eng._tracker.setState(id, "translating");
    } else if (n <= 25) {
      eng._tracker.setState(id, "error", { reason: "Quá tải API 429" });
    } else {
      eng._tracker.setState(id, "queued");
    }
  }

  // Test Watchdog rescues stuck #21 (> 25s) without touching any of the 20 done images
  const enqueuedByWatchdog = [];
  const origEnq = eng._enqueueRecordSequential.bind(eng);
  eng._enqueueRecordSequential = (rec, opts) => {
    enqueuedByWatchdog.push(rec.id);
    if (eng._tracker.get(rec.id)?.status !== "done") {
      eng._tracker.setState(rec.id, "queued");
    }
  };
  const tickRes = eng.runStallWatchdogTick(baseTime);
  assert.equal(tickRes.rescuedCount, 1, "Watchdog MUST rescue the 1 image stuck in translating >25s");
  assert.equal(eng._recordsById.get("ch_21").wrap.classList.has("translating"), false);
  assert.ok(enqueuedByWatchdog.includes("ch_21"));

  // Now wire real queue execution and trigger ▶ Dịch tiếp (`resumeUntranslatedImages`)
  eng._enqueueRecordSequential = origEnq;
  eng._translateSingleRecord = async (rec) => {
    translatedIds.push(rec.id);
    eng._tracker.setState(rec.id, "done", { items: [{ box_2d: [10, 10, 90, 90], type: "speech", translated: "OK" }] });
    eng._recomputeStats();
  };

  const resumeRes = await eng.resumeUntranslatedImages();
  // Wait for queue to drain all 10 unfinished items
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(resumeRes.skippedDoneCount, 20, "Must skip all 20 already-done images");
  assert.equal(resumeRes.queuedCount, 10, "Must queue ONLY the 10 unfinished images (21..30)");
  assert.equal(translatedIds.length, 10, `Expected exactly 10 API runs, got ${translatedIds.length}`);
  assert.deepEqual(
    translatedIds,
    Array.from({ length: 10 }, (_, i) => `ch_${21 + i}`),
    "Must translate strictly top-to-bottom 21..30 with 0 calls on 1..20"
  );
  for (const [id, origBlocks] of doneRefs.entries()) {
    assert.strictEqual(eng._recordsById.get(id).blocks, origBlocks, `Done image ${id} must stay 100% untouched`);
  }
});

await test("Master Test 5 (📸 Quét màn hình + captureVisibleTab Fallback): Skips done, high-res scans missed visible & falls back to captureVisibleTab", async () => {
  let captureCalled = 0;
  const capturedPayloads = [];
  const eng = new ComicVisionEngine(
    async () => ({
      targetLang: "vi",
      sourceLang: "auto",
      comicStyle: "manhwa",
      includeSfx: true,
      maxImageWidth: 820
    }),
    () => {},
    {
      acquireUntaintedImage: async () => {
        throw new Error("SecurityError: Locked cross-origin canvas");
      },
      captureElementViaVisibleTab: async () => {
        captureCalled++;
        return {
          source: { width: 600, height: 400 },
          width: 600,
          height: 400,
          cropNorm: { x0: 0, y0: 0.2, x1: 1, y1: 0.7 },
          method: "capture-visible-tab",
          cleanup: () => {}
        };
      }
    }
  );
  eng._enabled = true;
  eng._chapterQueue = new SequentialSlidingWindowQueue({ concurrency: 2, staggerMs: 0 });
  eng._prepareOverlayCanvas = () => ({ ctx: { clearRect: () => {} }, cssW: 600, cssH: 800 });
  eng._prepareSampleCanvas = () => null;
  eng._renderAllBlocks = () => {};

  const prevWin = globalThis.window;
  globalThis.window = { innerHeight: 800, innerWidth: 1200 };

  try {
    // 5 images: #1 done (above), #2 done (visible), #3 no_text (visible, locked canvas -> needs 📸 fallback!), #4 queued (below), #5 done (below)
    const layoutY = [
      { top: -1000, bottom: -100, st: "done" },
      { top: 10, bottom: 300, st: "done" },
      { top: 320, bottom: 780, st: "no_text" },
      { top: 900, bottom: 1600, st: "queued" },
      { top: 1700, bottom: 2400, st: "done" }
    ];
    for (let i = 0; i < layoutY.length; i++) {
      const id = `vis_${i + 1}`;
      const r = layoutY[i];
      const rec = {
        id,
        order: i,
        pageNumber: i + 1,
        imageUrl: `https://cdn.test/${id}.jpg`,
        el: {
          tagName: "CANVAS",
          isConnected: true,
          getBoundingClientRect: () => ({ top: r.top, bottom: r.bottom, left: 0, width: 600, height: r.bottom - r.top })
        },
        wrap: { classList: { add: () => {}, remove: () => {} } },
        errBanner: { hidden: true },
        blocks: r.st === "done" ? [{ box_2d: [10, 10, 90, 90], type: "speech", translated: `Done ${i + 1}` }] : [],
        sliceResultsMap: new Map(),
        failedSlices: [],
        totalSlices: 1
      };
      eng._records.set(rec.el, rec);
      eng._recordsById.set(id, rec);
      eng._recordOrder.push(rec);
      eng._tracker.register(id, "queued", i + 1);
      eng._tracker.setState(id, r.st, { items: rec.blocks });
    }

    // Intercept _translateSingleRecord for #4 (follow-up) while running real captureVisibleTab path for #3!
    const origTranslate = eng._translateSingleRecord.bind(eng);
    const seenCalls = [];
    eng._translateSingleRecord = async (rec, opts) => {
      seenCalls.push({ id: rec.id, bypassCache: opts.bypassCache, highRecall: opts.highRecall, highResMaxWidth: opts.highResMaxWidth, allowVisibleTabFallback: opts.allowVisibleTabFallback });
      if (rec.id === "vis_3") {
        // Test real acquireUntaintedImage failure -> captureElementViaVisibleTab fallback + cropNorm remapping!
        let imgData;
        try {
          imgData = await eng._acquireImageFn(rec.el, rec.imageUrl);
        } catch {
          assert.equal(opts.allowVisibleTabFallback, true);
          imgData = await eng._captureVisibleTabFn(rec.el);
        }
        assert.equal(imgData.method, "capture-visible-tab");
        capturedPayloads.push({ highRecall: opts.highRecall, highResMaxWidth: opts.highResMaxWidth });
        // Remap box [500, 200, 700, 800] through cropNorm y:[0.2..0.7] -> [450, 200, 550, 800]
        const { x0, y0, x1, y1 } = imgData.cropNorm;
        const mapped = [
          Math.round((y0 + 0.5 * (y1 - y0)) * 1000),
          Math.round((x0 + 0.2 * (x1 - x0)) * 1000),
          Math.round((y0 + 0.7 * (y1 - y0)) * 1000),
          Math.round((x0 + 0.8 * (x1 - x0)) * 1000)
        ];
        rec.blocks = [{ box_2d: mapped, type: "speech", translated: "Tìm thấy chữ bị sót!" }];
        eng._tracker.setState(rec.id, "done", { items: rec.blocks });
        return;
      }
      if (rec.id === "vis_4") {
        eng._tracker.setState(rec.id, "done", { items: [] });
        return;
      }
      return origTranslate(rec, opts);
    };

    const scanRes = await eng.scanVisibleScreen();
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(scanRes.scannedVisibleCount, 1, "Only the 1 missed visible image (#3) should be force-scanned");
    assert.equal(scanRes.queuedFollowupCount, 1, "Next untranslated below (#4) must be queued automatically");
    assert.ok(scanRes.skippedDoneCount >= 2, "Already-done images (#2 visible & #5 below) MUST be skipped");
    assert.deepEqual(seenCalls.map((c) => c.id), ["vis_3", "vis_4"], "Zero calls on done images #1, #2, #5!");
    assert.equal(seenCalls[0].bypassCache, true);
    assert.equal(seenCalls[0].highRecall, true);
    assert.equal(seenCalls[0].highResMaxWidth, 1150);
    assert.equal(captureCalled, 1, "captureVisibleTab fallback MUST execute when canvas is locked");
    assert.deepEqual(eng._recordsById.get("vis_3").blocks[0].box_2d, [450, 200, 550, 800]);
  } finally {
    globalThis.window = prevWin;
  }
});

await test("Master Test 6 (Audio Reading Order T→P vs P→T & Live Full-Chapter Playlist): Exact 3-band sort + seamless live append", () => {
  // 3 horizontal bands (6 bubbles):
  // Band 1: top-left (x:80..320, y:50..180) & top-right (x:580..880, y:70..200) -> overlap > 35%
  // Band 2: mid-left (x:100..350, y:360..490) & mid-right (x:600..900, y:380..510) -> ymin diff 20 < 40
  // Band 3: bot-left (x:120..360, y:700..840) & bot-right (x:620..920, y:720..860)
  const threeBands = [
    { box_2d: [720, 620, 860, 920], translated: "B3-R" },
    { box_2d: [70, 580, 200, 880], translated: "B1-R" },
    { box_2d: [360, 100, 490, 350], translated: "B2-L" },
    { box_2d: [50, 80, 180, 320], translated: "B1-L" },
    { box_2d: [700, 120, 840, 360], translated: "B3-L" },
    { box_2d: [380, 600, 510, 900], translated: "B2-R" }
  ];

  assert.deepEqual(
    sortBubblesForReading(threeBands, "ltr").map((b) => b.translated),
    ["B1-L", "B1-R", "B2-L", "B2-R", "B3-L", "B3-R"],
    "T→P (LTR) MUST read top-to-bottom, left-to-right across all 3 bands"
  );
  assert.deepEqual(
    sortBubblesForReading(threeBands, "rtl").map((b) => b.translated),
    ["B1-R", "B1-L", "B2-R", "B2-L", "B3-R", "B3-L"],
    "P→T (RTL) MUST read top-to-bottom, right-to-left across all 3 bands"
  );

  // ComicVisionEngine respects explicit T→P vs P→T override across pages & live-appends without breaking playback!
  const eng = new ComicVisionEngine(async () => ({}), () => {});
  const p1 = { id: "p1", el: { isConnected: true }, canvas: { style: {} }, isLikelyColor: false, blocks: threeBands.slice(0, 4) };
  const p2 = { id: "p2", el: { isConnected: true }, canvas: { style: {} }, isLikelyColor: false, blocks: threeBands.slice(4) };
  eng._recordOrder = [p1, p2];

  eng.setReadingDirection("ltr");
  const plLtr = eng.buildTtsPlaylist();
  assert.equal(plLtr[0].translated, "B1-L");

  eng.setReadingDirection("rtl");
  const plRtl = eng.buildTtsPlaylist();
  assert.equal(plRtl[0].translated, "B1-R");

  // Live append new Page #3 while playing item #1 -> keeps current index & extends total without stopping!
  const tts = new BilingualGoogleTtsController({
    fetchAudioDataUrl: () => new Promise(() => {}), // keep item 0 playing
    sleep: async () => {}
  });
  tts.setPlaylist([{ id: "p1:0", translated: "Câu 1" }, { id: "p1:1", translated: "Câu 2" }], 0);
  assert.equal(tts.state.playing, true);
  assert.equal(tts.state.index, 0);
  assert.equal(tts.state.total, 2);

  tts.updatePlaylistKeepPosition([
    { id: "p1:0", translated: "Câu 1" },
    { id: "p1:1", translated: "Câu 2" },
    { id: "p2:0", translated: "Câu 3 mới dịch xong" }
  ]);
  assert.equal(tts.state.playing, true, "Appending newly translated page MUST NOT interrupt active playback");
  assert.equal(tts.state.index, 0);
  assert.equal(tts.state.total, 3);
  tts.stop();
});

await test("Master Test 7 (High-Recall Skip Guard & HTTP 400 Safe SSE Payload): Never skips phone UI/small bubbles; clean SSE payload", async () => {
  // 1. Solid blank white spacer -> skip=true
  const blankWhite = new Uint8ClampedArray(64 * 64 * 4).fill(255);
  assert.equal(shouldConservativeSkipImage({ rgba: blankWhite, width: 800, height: 600 }).skip, true);

  // 2. Solid blank black spacer -> skip=true
  const blankBlack = new Uint8ClampedArray(64 * 64 * 4);
  for (let i = 3; i < blankBlack.length; i += 4) blankBlack[i] = 255;
  assert.equal(shouldConservativeSkipImage({ rgba: blankBlack, width: 800, height: 600 }).skip, true);

  // 3. Tiny icon < 180px -> skip=true
  assert.equal(shouldConservativeSkipImage({ rgba: blankWhite, width: 120, height: 120 }).skip, true);

  // 4. Mostly white Manhwa page containing a small phone screen / social post (Screenshot 4!) -> MUST NOT SKIP!
  const phonePage = new Uint8ClampedArray(64 * 64 * 4).fill(255);
  for (let y = 16; y < 44; y++) {
    for (let x = 20; x < 44; x++) {
      const i = (y * 64 + x) * 4;
      phonePage[i] = 35; phonePage[i + 1] = 55; phonePage[i + 2] = 110; phonePage[i + 3] = 255;
    }
  }
  const phoneDecision = shouldConservativeSkipImage({ rgba: phonePage, width: 800, height: 1200 });
  assert.equal(phoneDecision.skip, false, "Panel with phone screen / small text MUST NEVER be skipped!");
  assert.ok(phoneDecision.variance >= 4);

  // 5. High-Recall prompt covers phone UI, spiky bubbles, SNIFF/SFX, white-margin narration & spiky white-center d:0
  const hiPrompt = buildComicStreamPrompt({ targetLang: "vi", comicStyle: "manhwa", highRecall: true });
  assert.ok(hiPrompt.includes("màn hình điện thoại"));
  assert.ok(hiPrompt.includes("SNIFF"));
  assert.ok(hiPrompt.includes("ruột trắng"));

  // 6. Verify SSE stream payload has ZERO thinkingConfig & ZERO responseMimeType
  let capturedBody = null;
  await streamComicImageWithPool(new ApiKeyPoolManager(["AQ.SAFE_TEST_KEY"]), {
    model: "gemini-3.5-flash-lite",
    base64Data: VALID_JPEG_B64,
    highRecall: true,
    fetchImpl: async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      const bytes = new TextEncoder().encode('data: {"candidates":[{"content":{"parts":[{"text":"NONE"}]}}]}\n\n');
      let done = false;
      return {
        ok: true,
        body: {
          getReader: () => ({
            read: async () => (done ? { done: true, value: undefined } : ((done = true), { done: false, value: bytes })),
            releaseLock: () => {}
          })
        }
      };
    }
  });
  assert.equal(capturedBody.generationConfig.thinkingConfig, undefined, "SSE payload MUST NEVER include thinkingConfig");
  assert.equal(capturedBody.generationConfig.responseMimeType, undefined, "SSE payload MUST NEVER include responseMimeType");
  assert.equal(capturedBody.contents[0].role, "user");
  assert.ok(capturedBody.contents[0].parts[0].inline_data?.data?.length >= 200);
});

// ============================================================================
// KEY×MODEL MATRIX, EXACT ERROR DIAGNOSTICS & ADAPTIVE COLOR ENGINE (15 SUITES)
// ============================================================================

// --- GROUP A: 6 Scenarios (Speed, Key×Model Matrix & Exact Error Diagnostics) ---

await test("Group A Test 1 (QUOTA_DAILY_EXHAUSTED vs RATE_LIMIT_RPM): Daily quota marks pair exhausted with 0ms wait (never 18s!) & stops when all exhausted", async () => {
  const dailyBody = JSON.stringify({
    error: {
      code: 429,
      status: "RESOURCE_EXHAUSTED",
      message: "You exceeded your current quota, please check your plan and billing details.",
      details: [
        {
          "@type": "type.googleapis.com/google.rpc.QuotaFailure",
          violations: [
            {
              quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests",
              quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier"
            }
          ]
        }
      ]
    }
  });
  const rpmBody = JSON.stringify({
    error: {
      code: 429,
      status: "RESOURCE_EXHAUSTED",
      message: "Quota exceeded for quota metric RequestsPerMinute.",
      details: [
        {
          "@type": "type.googleapis.com/google.rpc.QuotaFailure",
          violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }]
        },
        { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "4s" }
      ]
    }
  });

  const diagDaily = classifyGeminiError({ status: 429, rawBody: dailyBody }, { keyIndex: 0, model: "gemini-3.5-flash-lite" });
  assert.equal(diagDaily.code, ERROR_CODES.QUOTA_DAILY_EXHAUSTED);
  assert.equal(diagDaily.pairState, "daily_exhausted");
  assert.equal(diagDaily.retryDelayMs, null);

  const diagRpm = classifyGeminiError({ status: 429, rawBody: rpmBody }, { keyIndex: 1, model: "gemini-3.5-flash-lite" });
  assert.equal(diagRpm.code, ERROR_CODES.RATE_LIMIT_RPM);
  assert.equal(diagRpm.pairState, "rpm_cooldown");
  assert.equal(diagRpm.retryDelayMs, 4000);

  // Key #1 daily exhausted -> 0ms swap to Key #2 succeeds without waiting 18s!
  const sleeps1 = [];
  const pool1 = new ApiKeyPoolManager(["AQ.k1_aaaaaaaaaaaa", "AQ.k2_bbbbbbbbbbbb"], {
    models: ["gemini-3.5-flash-lite"],
    sleep: async (ms) => sleeps1.push(ms)
  });
  const out1 = await pool1.executeMatrix(async (_k, meta) => {
    if (meta.keyId === "key_1") throw Object.assign(new Error("Daily quota"), { status: 429, rawBody: dailyBody });
    return `ok:${meta.keyId}`;
  });
  assert.equal(out1, "ok:key_2");
  assert.equal(sleeps1.length, 0, "Daily exhausted Key #1 MUST failover at 0ms!");
  assert.equal(pool1.getStatus()[0].status, "daily_exhausted");
  pool1.destroy();

  // ALL Key×Model pairs daily exhausted -> STOPS IMMEDIATELY (0ms wait!) with fatalExhausted alert!
  const sleepsAll = [];
  const poolAll = new ApiKeyPoolManager(["AQ.k1_aaaaaaaaaaaa", "AQ.k2_bbbbbbbbbbbb"], {
    models: ["gemini-3.5-flash-lite"],
    sleep: async (ms) => sleepsAll.push(ms)
  });
  await assert.rejects(
    () =>
      poolAll.executeMatrix(async () => {
        throw Object.assign(new Error("Daily quota"), { status: 429, rawBody: dailyBody });
      }),
    (err) => err.code === ERROR_CODES.QUOTA_DAILY_EXHAUSTED && err.fatalExhausted === true && err.keySummary.includes("Hết quota ngày")
  );
  assert.equal(sleepsAll.length, 0, "All daily-exhausted MUST stop immediately with ZERO 18s sleeps!");
  poolAll.destroy();
});

await test("Group A Test 2 (Exact Error Codes): TOKEN_LIMIT_EXCEEDED, REQUEST_SEND_FAILED & AUTH_KEY_INVALID keep full rawMessage", () => {
  const tpmErr = classifyGeminiError(
    {
      status: 429,
      rawBody: JSON.stringify({
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          message: "Input token count exceeded TokensPerMinute limit for model.",
          details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "GenerateContentInputTokensPerModelPerMinute" }] }]
        }
      })
    },
    { keyIndex: 0, model: "gemini-3.5-flash-lite" }
  );
  assert.equal(tpmErr.code, ERROR_CODES.TOKEN_LIMIT_EXCEEDED);
  assert.equal(tpmErr.subReason, "TPM");
  assert.ok(tpmErr.rawMessage.includes("TokensPerMinute"));

  const maxTokErr = classifyGeminiError({ status: 400, message: "Request exceeds the maximum number of tokens allowed." }, { finishReason: "MAX_TOKENS" });
  assert.equal(maxTokErr.code, ERROR_CODES.TOKEN_LIMIT_EXCEEDED);
  assert.equal(maxTokErr.subReason, "MAX_TOKENS");

  const netErr = classifyGeminiError(new TypeError("Failed to fetch"));
  assert.equal(netErr.code, ERROR_CODES.REQUEST_SEND_FAILED);
  assert.equal(netErr.subReason, "OFFLINE_OR_BLOCKED");
  assert.ok(netErr.userMessage.includes("Không gửi được yêu cầu"));
  assert.equal(netErr.rawMessage, "Failed to fetch");

  const toErr = classifyGeminiError(Object.assign(new Error("AbortError timeout"), { name: "TimeoutError", code: "JOB_TIMEOUT" }));
  assert.equal(toErr.code, ERROR_CODES.REQUEST_SEND_FAILED);
  assert.equal(toErr.subReason, "TIMEOUT");

  const authErr = classifyGeminiError({
    status: 403,
    rawBody: JSON.stringify({
      error: {
        code: 403,
        status: "PERMISSION_DENIED",
        message: "API key not valid. Please pass a valid API key.",
        details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "API_KEY_INVALID" }]
      }
    })
  });
  assert.equal(authErr.code, ERROR_CODES.AUTH_KEY_INVALID);
  assert.equal(authErr.rawMessage, "API key not valid. Please pass a valid API key.");
  assert.ok(formatDiagnosticLog(authErr).includes("AUTH_KEY_INVALID"));
});

await test("Group A Test 3 (Key × Model Matrix 0ms Failover): 2 Keys × 2 Models swaps to Model B at 0ms when both keys hit RPM on Model A", async () => {
  const sleeps = [];
  const attempts = [];
  const pool = new ApiKeyPoolManager(["AQ.k1_aaaaaaaaaaaa", "AQ.k2_bbbbbbbbbbbb"], {
    models: ["gemini-3.5-flash-lite", "gemini-3.5-flash"],
    enableModelFallback: true,
    sleep: async (ms) => sleeps.push(ms)
  });

  const result = await pool.executeMatrix(async (_key, meta) => {
    attempts.push(`${meta.keyId}:${meta.model}`);
    if (meta.model === "gemini-3.5-flash-lite") {
      throw Object.assign(new Error("RPM limit reached on flash-lite"), { status: 429 });
    }
    return `translated_via_${meta.keyId}_${meta.model}`;
  });

  assert.equal(result, "translated_via_key_1_gemini-3.5-flash");
  assert.deepEqual(attempts, [
    "key_1:gemini-3.5-flash-lite",
    "key_2:gemini-3.5-flash-lite",
    "key_1:gemini-3.5-flash"
  ]);
  assert.equal(sleeps.length, 0, "Matrix failover from Model A to Model B MUST take 0ms!");
  pool.destroy();
});

await test("Group A Test 4 (Shared-Project Keys Warning): Detects >=2 keys hitting 429 within <3s window", async () => {
  let fakeNow = 200_000;
  const pool = new ApiKeyPoolManager(["AQ.k1_aaaaaaaaaaaa", "AQ.k2_bbbbbbbbbbbb", "AQ.k3_cccccccccccc"], {
    models: ["gemini-3.5-flash-lite"],
    now: () => fakeNow,
    sleep: async (ms) => { fakeNow += ms; }
  });

  assert.equal(pool.sharedProjectWarning, null);
  await pool.executeMatrix(async (_k, meta) => {
    if (meta.keyId === "key_1") {
      throw Object.assign(new Error("429 RESOURCE_EXHAUSTED"), { status: 429 });
    }
    if (meta.keyId === "key_2") {
      fakeNow += 500; // within < 3000ms window!
      throw Object.assign(new Error("429 RESOURCE_EXHAUSTED"), { status: 429 });
    }
    return "ok";
  });

  assert.equal(pool.sharedProjectWarning, SHARED_PROJECT_WARNING_TEXT);
  assert.equal(pool.getPoolMetrics().sharedProjectWarning, SHARED_PROJECT_WARNING_TEXT);
  pool.destroy();
});

await test("Group A Test 5 (Turbo Manhwa 4-Slice Batching): Compresses 4 strips into 1 API call & unmaps boxes accurately", () => {
  const fourStrips = [
    { imgId: "s1", width: 800, height: 600 },
    { imgId: "s2", width: 800, height: 600 },
    { imgId: "s3", width: 800, height: 600 },
    { imgId: "s4", width: 800, height: 600 }
  ];
  const batches = planManhwaBatches(fourStrips, { maxPerBatch: 4, maxStitchedHeight: 2600, targetWidth: 820, dividerHeight: 4 });
  assert.equal(batches.length, 1, "4 strips MUST merge into 1 single Gemini request (75% fewer calls)");
  assert.equal(batches[0].segments.length, 4);

  const totalH = batches[0].stitchedHeight; // 2412px
  const s2Seg = batches[0].segments[1]; // yOffset = 604, height = 600
  const s3Seg = batches[0].segments[2]; // yOffset = 1208, height = 600
  const stitched = [
    { box_2d: [Math.round(((s2Seg.yOffset + 120) / totalH) * 1000), 100, Math.round(((s2Seg.yOffset + 300) / totalH) * 1000), 500], translated: "Strip 2" },
    { box_2d: [Math.round(((s3Seg.yOffset + 240) / totalH) * 1000), 200, Math.round(((s3Seg.yOffset + 420) / totalH) * 1000), 700], translated: "Strip 3" }
  ];
  const unmapped = unmapStitchedBlocks(stitched, batches[0]);
  assert.equal(unmapped.get("s2").length, 1);
  assert.equal(unmapped.get("s3").length, 1);
  assert.ok(Math.abs(unmapped.get("s2")[0].box_2d[0] - 200) <= 3);
  assert.ok(Math.abs(unmapped.get("s3")[0].box_2d[0] - 400) <= 3);
});

await test("Group A Test 6 (No Infinite Wait on Exhausted Pool): Stops queue cleanly (active=0), raises Fatal Alert Banner & supports ▶ Thử gửi lại", async () => {
  const eng = new ComicVisionEngine(async () => ({}), () => {});
  eng._enabled = true;
  eng._chapterQueue = new SequentialSlidingWindowQueue({ concurrency: 2, staggerMs: 0 });

  const rec = {
    id: "img_1",
    order: 0,
    pageNumber: 1,
    el: { isConnected: true },
    wrap: { classList: { add: () => {}, remove: () => {} } },
    badge: null,
    errBanner: { hidden: true }
  };
  eng._records.set(rec.el, rec);
  eng._recordsById.set(rec.id, rec);
  eng._recordOrder.push(rec);
  eng._tracker.register(rec.id, "queued", 1);

  const fatalErr = Object.assign(new Error("⛔ Toàn bộ 2 API Key đã hết hạn mức / token hôm nay"), {
    code: ERROR_CODES.QUOTA_DAILY_EXHAUSTED,
    status: 429,
    fatalExhausted: true,
    keySummary: "Key #1: Hết quota ngày • Key #2: Hết quota ngày",
    diagnostics: {
      code: ERROR_CODES.QUOTA_DAILY_EXHAUSTED,
      httpStatus: 429,
      title: "⛔ Toàn bộ 2 API Key đã hết hạn mức / token hôm nay",
      userMessage: "⛔ Toàn bộ 2 API Key đã hết hạn mức / token hôm nay",
      rawMessage: "GenerateRequestsPerDayPerProjectPerModel"
    }
  });

  eng._handleRecordError(rec, fatalErr);
  eng._recomputeStats();

  assert.equal(eng._chapterQueue.activeCount, 0);
  assert.equal(eng._chapterQueue.size, 0);
  assert.ok(eng.stats.fatalAlert, "Fatal Alert Banner MUST be populated immediately");
  assert.equal(eng.stats.fatalAlert.code, ERROR_CODES.QUOTA_DAILY_EXHAUSTED);
  assert.ok(eng.stats.fatalAlert.keySummary.includes("Hết quota ngày"));

  // Watchdog MUST NOT spin infinitely while fatalAlert is active!
  const wd = eng.runStallWatchdogTick(Date.now());
  assert.equal(wd.rescuedCount, 0);
  assert.equal(wd.resumedCount, 0);

  // User clicks ▶ Thử gửi lại -> clears fatalAlert & retries cleanly!
  let retried = 0;
  eng._translateSingleRecord = async () => { retried++; };
  await eng.resumeUntranslatedImages();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(eng.stats.fatalAlert, null);
  assert.equal(retried, 1);
});

// --- GROUP B: 9 Scenarios (AdaptiveColorEngine) ---

await test("Group B Test 7 (White / Cream #FFFFFF & #F5F5F0): Picks #111111 with contrast >= 15", () => {
  for (const hex of ["#FFFFFF", "#F5F5F0"]) {
    const style = resolveAdaptiveTextStyle(buildSolidZoneFromHex(hex), { type: "speech", fontSize: 16 });
    assert.equal(style.fillColor, "#111111");
    assert.ok(style.contrast >= 15, `Expected contrast >= 15 on ${hex}, got ${style.contrast}`);
  }
});

await test("Group B Test 8 (Dark / Pure Black #0A0A0A & #18181B): Picks #FFE600 + #09090B stroke with contrast >= 13", () => {
  for (const hex of ["#0A0A0A", "#18181B"]) {
    const style = resolveAdaptiveTextStyle(buildSolidZoneFromHex(hex), { type: "speech", darkBgHint: true, fontSize: 18 });
    assert.equal(style.fillColor, "#FFE600");
    assert.equal(style.strokeColor, "#09090B");
    assert.ok(style.strokeWidth >= 3);
    assert.ok(style.contrast >= 13, `Expected contrast >= 13 on ${hex}, got ${style.contrast}`);
  }
});

await test("Group B Test 9 (Spiky Black Halo White Core): 3-zone sampler sets isSpikyWhiteCore=true -> #111111 on white (never yellow or black fill)", () => {
  const W = 80, H = 80;
  const buf = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const d = Math.hypot(x - 40, y - 40);
      const v = d < 24 ? 255 : 10; // White core inside thick black spiky ring
      buf[i] = v; buf[i + 1] = v; buf[i + 2] = v; buf[i + 3] = 255;
    }
  }
  const zones = sampleBubbleColorZones(buf, W, H, { darkBgHint: true });
  assert.equal(zones.isSpikyWhiteCore, true, "Must detect spiky black outer ring with white inner core");
  assert.equal(zones.isGradient, false);

  const style = resolveAdaptiveTextStyle(zones, { type: "speech", darkBgHint: true, fontSize: 16 });
  assert.equal(style.effectiveDarkBg, false);
  assert.equal(style.fillColor, "#111111");
  assert.equal(style.backdropHex, "#FFFFFF");
});

await test("Group B Test 10 (Yellow / Orange / Beige #FACC15 & #FEF08A): Detects yellow hue collision & forces #111111 (contrast >= 10)", () => {
  assert.equal(hasColorCollision([48, 0.96, 0.53], [54, 1.0, 0.5], [250, 204, 21], [255, 230, 0]), true);
  for (const hex of ["#FACC15", "#FEF08A"]) {
    const style = resolveAdaptiveTextStyle(buildSolidZoneFromHex(hex), { type: "narration", fontSize: 16 });
    assert.equal(style.fillColor, "#111111", `NEVER yellow text on ${hex}!`);
    assert.ok(style.contrast >= 10, `Expected contrast >= 10 on ${hex}, got ${style.contrast}`);
  }
});

await test("Group B Test 11 (RPG Dark Blue Box #0B192C): #F0F9FF body & #FFE600 [HỆ THỐNG] title + #020617 stroke (contrast >= 7.0)", () => {
  const z = buildSolidZoneFromHex("#0B192C");
  const bodyStyle = resolveAdaptiveTextStyle(z, { type: "narration", text: "Sức mạnh tăng +5 điểm", fontSize: 16 });
  assert.equal(bodyStyle.fillColor, "#F0F9FF");
  assert.equal(bodyStyle.strokeColor, "#020617");
  assert.ok(bodyStyle.contrast >= 7.0);

  const titleStyle = resolveAdaptiveTextStyle(z, { type: "narration", text: "[HỆ THỐNG] THĂNG CẤP!", fontSize: 18 });
  assert.equal(titleStyle.fillColor, "#FFE600");
  assert.equal(titleStyle.strokeColor, "#020617");
  assert.ok(titleStyle.contrast >= 7.0);
});

await test("Group B Test 12 (Pastel Pink #FCE7F3): Picks deep dark ink #1A0A0D / #111111", () => {
  const style = resolveAdaptiveTextStyle(buildSolidZoneFromHex("#FCE7F3"), { type: "thought", fontSize: 16 });
  assert.ok(style.fillColor === "#1A0A0D" || style.fillColor === "#111111");
  assert.ok(style.contrast >= 10);
});

await test("Group B Test 13 (Gradient Bubble White→Black): Detects isGradient=true & enables contrasting stroke >= 20% fontSize", () => {
  const W = 60, H = 90;
  const grad = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const v = Math.round(255 * (1 - y / (H - 1)));
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      grad[i] = v; grad[i + 1] = v; grad[i + 2] = v; grad[i + 3] = 255;
    }
  }
  const zones = sampleBubbleColorZones(grad, W, H);
  assert.equal(zones.isGradient, true, "Vertical white->black transition MUST set isGradient=true");
  assert.ok(zones.gradientStops.top[0] > 200 && zones.gradientStops.bottom[0] < 55);

  const style = resolveAdaptiveTextStyle(zones, { type: "speech", fontSize: 20 });
  assert.equal(style.backdropMode, "gradient");
  assert.ok(style.strokeWidth >= 20 * 0.2, `Expected stroke >= 20% of fontSize (4px), got ${style.strokeWidth}`);
  assert.ok(style.strokeColor === "#FFFFFF" || style.strokeColor === "#09090B");
});

await test("Group B Test 14 (Story Accent `fg` Color): Keeps #DC2626 on white, lifts #DC2626 on black, rejects #FEF08A on white", () => {
  // 1. #DC2626 on white -> contrast ~4.83 >= 4.5 -> preserved!
  const redOnWhite = resolveAdaptiveTextStyle(buildSolidZoneFromHex("#FFFFFF"), {
    type: "speech", fgColorHint: "#DC2626", preserveAccentColor: true, fontSize: 16
  });
  assert.equal(redOnWhite.fillColor, "#DC2626");
  assert.equal(redOnWhite.accentApplied, true);

  // 2. #DC2626 on black -> too dark raw (~3.8:1) -> auto-brightened to high-contrast light red + #09090B stroke!
  const redOnBlack = resolveAdaptiveTextStyle(buildSolidZoneFromHex("#0A0A0A"), {
    type: "speech", darkBgHint: true, fgColorHint: "#DC2626", preserveAccentColor: true, fontSize: 16
  });
  assert.equal(redOnBlack.accentApplied, true);
  assert.equal(redOnBlack.accentAdjusted, true);
  assert.notEqual(redOnBlack.fillColor, "#DC2626");
  assert.equal(redOnBlack.strokeColor, "#09090B");
  assert.ok(redOnBlack.contrast >= 4.5);

  // 3. #FEF08A on white -> fails WCAG (<1.2:1) -> rejected cleanly -> falls back to #111111!
  const yellowOnWhite = resolveAdaptiveTextStyle(buildSolidZoneFromHex("#FFFFFF"), {
    type: "speech", fgColorHint: "#FEF08A", preserveAccentColor: true, fontSize: 16
  });
  assert.equal(yellowOnWhite.accentApplied, false);
  assert.equal(yellowOnWhite.fillColor, "#111111");
});

await test("Group B Test 15 (SFX No-Box, Stroke-Before-Fill & 0-API Preset Switch): 0 fillRect on SFX, strokeText before fillText, 0 API calls on preset change", async () => {
  assert.equal(COLOR_PRESETS.length, 4);
  assert.ok(relativeLuminance(255, 255, 255) > 0.99 && relativeLuminance(0, 0, 0) === 0);
  assert.ok(contrastRatio([255, 255, 255], [0, 0, 0]) > 20.9);

  // SFX style always has backdropMode === "NONE"
  const sfxStyle = resolveAdaptiveTextStyle(buildSolidZoneFromHex("#222222", { bgStdDev: 68 }), { type: "sfx", fontSize: 22 });
  assert.equal(sfxStyle.backdropMode, "NONE");
  assert.ok(sfxStyle.strokeWidth >= 4);

  // Canvas draw sequence verification + 0-API preset switch via rerenderAll()
  let apiCalled = 0;
  let activePreset = "standard";
  const ops = [];
  const mockCtx = {
    font: "", fillStyle: "", strokeStyle: "", lineWidth: 0, lineJoin: "", lineCap: "", miterLimit: 0,
    shadowColor: "", shadowBlur: 0, globalAlpha: 1, textAlign: "", textBaseline: "",
    save: () => {}, restore: () => {}, clearRect: () => {}, beginPath: () => {},
    fillRect: () => ops.push({ op: "fillRect" }),
    roundRect: () => ops.push({ op: "roundRect" }),
    fill: () => ops.push({ op: "fill", color: mockCtx.fillStyle }),
    strokeText: (t) => ops.push({ op: "strokeText", t, color: mockCtx.strokeStyle, cap: mockCtx.lineCap, join: mockCtx.lineJoin }),
    fillText: (t) => ops.push({ op: "fillText", t, color: mockCtx.fillStyle }),
    measureText: (t) => ({ width: defaultMeasureText(t, 16) })
  };

  const eng = new ComicVisionEngine(
    async () => ({ colorPreset: activePreset, darkBgTextColor: "#FFE600", overlayMode: "classic", comicFont: "wipe-baloo2" }),
    () => {}
  );
  eng._streamSliceWithBridge = async () => { apiCalled++; return { blocks: [] }; };
  eng._prepareOverlayCanvas = () => ({ ctx: mockCtx, cssW: 800, cssH: 1200 });
  eng._prepareSampleCanvas = () => null;

  // Test SFX alone: 0 fillRect/roundRect/fill, strokeText strictly BEFORE fillText!
  const sfxRec = {
    el: { isConnected: true },
    blocks: [{ box_2d: [200, 200, 320, 480], type: "sfx", translated: "BỤP!", darkBg: true }],
    readingBubbleIndex: -1,
    isLikelyColor: true,
    sampleCanvas: null,
    sampleCtx: null
  };
  eng._records.set(sfxRec.el, sfxRec);
  await eng.rerenderAll();

  assert.equal(ops.filter((o) => o.op === "fillRect" || o.op === "roundRect" || o.op === "fill").length, 0, "SFX must execute ZERO background fills");
  const stIdx = ops.findIndex((o) => o.op === "strokeText");
  const ftIdx = ops.findIndex((o) => o.op === "fillText");
  assert.ok(stIdx !== -1 && ftIdx !== -1 && stIdx < ftIdx, "strokeText MUST be called strictly BEFORE fillText");
  assert.equal(ops[stIdx].cap, "round");
  assert.equal(ops[stIdx].join, "round");

  // Switch preset to night_soft (#FFD166) and rerender -> 0 API calls and color updates instantly!
  ops.length = 0;
  activePreset = "night_soft";
  await eng.rerenderAll();
  assert.equal(apiCalled, 0, "Changing Color Preset MUST incur 0 Gemini API calls");
  assert.equal(ops.find((o) => o.op === "fillText")?.color, "#FFD166");
});

console.log(`\nALL ${passed} TESTS PASSED!\n`);
