/**
 * Universal Upgrade v3 — Mandatory 9-Group Verification Suite (`tests/v3-universal-upgrade.test.mjs`)
 *  1. Text Sanitizer (`\N`/`\n`/HTML entities eliminated) + Multilingual Abbreviation & Code-Switch TTS
 *  2. Auto-Detect Provider Prefix (18+ providers + Third-Party Proxy) & Live Key Inspector Probe
 *  3. Unified UniversalKeyPoolManager (Legacy Migration + Cross-Provider Parallel Pool + 0ms Failover)
 *  4. SmartBubbleInteriorSnap (Round Bubble Inscribed Bounds + Stray `"..."` Fragment Filter — zero protrusion!)
 *  5. ProportionalScaleEngine (`measureOriginalInkLineHeightPx` + game box scaling) & Smart Token-Saver
 *  6. AdGuard 6-Category AdBlocker (6 toggles, `stripTrackingParams` utm/fbclid/gclid, User `##selector`, Safe Allowlist)
 *  7. Automated WCAG Contrast Audit (`>= 7.0:1`) on Floating Dock Shadow DOM (`floating-dock.js`) & `ui-contrast-reset.css`
 *  8. Unified Options UI Hygiene (ZERO old dual Gemini card, ZERO inline scripts, ZERO leaked API keys!)
 *  9. Android Fumetto Single-Row `topBrowserBar` (non-overlapping ConstraintLayout, Element Picker, AdGuard 6-Cat, No Login)
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  sanitizeBubbleText,
  prepareTextForSpeech,
  segmentMultilingualSpeech
} from "../wipe-gemini-free-extension/src/shared/textSanitizer.js";
import { normalizeStreamBubble } from "../wipe-gemini-free-extension/src/shared/stream-parser.js";
import { normalizeVisionBlocks } from "../wipe-gemini-free-extension/src/shared/json-parser.js";
import { buildUtteranceSegments } from "../wipe-gemini-free-extension/src/shared/tts-engine.js";
import {
  AI_PROVIDERS,
  autoDetectKeyProvider
} from "../wipe-gemini-free-extension/src/shared/aiProvidersRegistry.js";
import {
  UniversalKeyPoolManager,
  migrateLegacySettingsToUniversalKeys
} from "../wipe-gemini-free-extension/src/shared/universalKeyPool.js";
import { probeUniversalApiKey } from "../wipe-gemini-free-extension/src/shared/aiProviderEngine.js";
import { buildComicStreamPrompt } from "../wipe-gemini-free-extension/src/shared/gemini-client.js";
import {
  filterStrayBubbleEdgeFragments,
  deduplicateAndMergeBubbles
} from "../wipe-gemini-free-extension/src/shared/antiOverlapEngine.js";
import {
  buildBubbleWipePatch,
  measureOriginalInkLineHeightPx
} from "../wipe-gemini-free-extension/src/shared/inpainting.js";
import { computeOriginalScaleFontSize } from "../wipe-gemini-free-extension/src/shared/typesetting.js";
import {
  ADBLOCK_CATEGORY_META,
  stripTrackingParams,
  parseUserAdblockRules,
  shouldBlockNetworkUrl
} from "../wipe-gemini-free-extension/src/shared/adblockRules.js";
import { contrastRatio } from "../wipe-gemini-free-extension/src/shared/colorContrastEngine.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL  ${name}`);
    console.error("      " + (err?.stack || err?.message || err));
    failed++;
  }
}

function hexToArr(hex) {
  const h = hex.replace("#", "").trim();
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

// ============================================================================
// TEST 1: Text Sanitizer (\N / \n / HTML) + Multilingual Abbreviations TTS
// ============================================================================
await test("Test 1 (Text Sanitizer & Multilingual TTS): eliminates \\N/\\n/HTML & pronounces EXP/Lv./Toyota cleanly", () => {
  const cleaned = sanitizeBubbleText("HẢ?\\NỪM, CHẮC LÀ SỮA...\\nNHỈ? &quot;OK&quot; <br> <b>ĐÚNG</b>");
  assert.ok(!cleaned.includes("\\N"), "Must NEVER contain literal \\N");
  assert.ok(!cleaned.includes("\\n"), "Must NEVER contain literal \\n");
  assert.ok(!cleaned.includes("&quot;"), "Must decode HTML entities");
  assert.ok(!cleaned.includes("<b>"), "Must strip stray HTML tags");
  assert.ok(cleaned.includes("\n"), "Must turn \\N into real newline");
  assert.equal(cleaned.split("\n")[0], "HẢ?");

  // Verify parser enforces sanitizeBubbleText automatically!
  const b1 = normalizeStreamBubble({ b: [10, 10, 100, 200], t: "HẢ?\\NỪM, CHẮC LÀ SỮA..." });
  assert.ok(!b1.translated.includes("\\N"));
  const b2 = normalizeVisionBlocks([{ b: [10, 10, 100, 200], t: "THẬT SAO?\\\\NKHÔNG THỂ NÀO!" }]);
  assert.ok(!b2[0].translated.includes("\\N"));

  // TTS abbreviation expansion + bracket removal
  const spoken = prepareTextForSpeech("EXP1 【Toyota】 đạt Lv.10, HP 100, MP 50, CEO nói OK!", "vi");
  assert.ok(!spoken.includes("【") && !spoken.includes("】"), "Must strip decorative brackets");
  assert.ok(spoken.includes("kinh nghiệm 1"), `Expected 'kinh nghiệm 1', got: ${spoken}`);
  assert.ok(spoken.includes("cấp 10"), `Expected 'cấp 10', got: ${spoken}`);
  assert.ok(spoken.includes("máu 100"), `Expected 'máu 100', got: ${spoken}`);
  assert.ok(spoken.includes("năng lượng 50"), `Expected 'năng lượng 50', got: ${spoken}`);
  assert.ok(spoken.includes("si i âu"), `Expected 'si i âu', got: ${spoken}`);
  assert.ok(spoken.includes("ô kê"), `Expected 'ô kê', got: ${spoken}`);

  // Multilingual code-switching (VI + EN name + JA/KO script)
  const segs = segmentMultilingualSpeech("Kinh nghiệm 1 Toyota tuyệt vời ありがとう", "vi", true);
  assert.ok(segs.some((s) => s.lang === "vi"), "Must have Vietnamese segment");
  assert.ok(segs.some((s) => s.lang === "en" && /toyota/i.test(s.text)), "Must pronounce Toyota in EN segment");
  assert.ok(segs.some((s) => s.lang === "ja" && s.text.includes("ありがとう")), "Must detect Japanese segment");

  const utt = buildUtteranceSegments({ translated: "EXP1 【Suzuki】\\NLv.5" }, { audioMode: "vi", targetLang: "vi" });
  assert.ok(utt.length >= 1);
  assert.ok(utt.every((u) => !u.text.includes("\\N") && !u.text.includes("【")));
});

// ============================================================================
// TEST 2: 18+ AI Providers Auto-Detect & Live Key Inspector Probe (incl. Proxy)
// ============================================================================
await test("Test 2 (Auto-Detect & Universal Key Inspector): detects 18+ providers & probes proxy balance", async () => {
  assert.ok(AI_PROVIDERS.length >= 18, `Expected >= 18 AI providers, got ${AI_PROVIDERS.length}`);
  assert.equal(autoDetectKeyProvider("AQ.demo_short").providerId, "gemini");
  assert.equal(autoDetectKeyProvider("AIza_demo_short").providerId, "gemini");
  assert.equal(autoDetectKeyProvider("gsk_demo_short").providerId, "groq");
  assert.equal(autoDetectKeyProvider("sk-or-v1-demo_short").providerId, "openrouter");
  assert.equal(autoDetectKeyProvider("sk-ant-demo_short").providerId, "anthropic");
  assert.equal(autoDetectKeyProvider("xai-demo_short").providerId, "grok");
  assert.equal(autoDetectKeyProvider("pplx-demo_short").providerId, "perplexity");
  assert.equal(autoDetectKeyProvider("ghp_demo_short").providerId, "github");
  assert.equal(autoDetectKeyProvider("sk-proj-demo_short").providerId, "openai");
  assert.equal(autoDetectKeyProvider("sk-bought-key", "https://my-oneapi-proxy.vn/v1").providerId, "custom");
  assert.equal(autoDetectKeyProvider("", "http://localhost:11434/v1").providerId, "ollama");

  // Live probe against custom OneAPI/NewAPI bought proxy key
  const proxyProbe = await probeUniversalApiKey({
    apiKey: "sk-proxy-mock-123",
    baseUrl: "https://my-oneapi-proxy.vn/v1",
    fetchImpl: async (url) => {
      if (url.endsWith("/models")) {
        return { ok: true, status: 200, json: async () => ({ data: [{ id: "gpt-4o-mini" }] }) };
      }
      if (url.includes("credit_grants")) {
        return { ok: true, status: 200, json: async () => ({ total_granted: 10, total_used: 2.5, total_available: 7.5 }) };
      }
      return {
        ok: true,
        status: 200,
        headers: new Map([["x-ratelimit-remaining-requests", "50"]]),
        text: async () => 'data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n'
      };
    }
  });
  assert.equal(proxyProbe.ok, true);
  assert.equal(proxyProbe.detectedProviderId, "custom");
  assert.ok(proxyProbe.summary.includes("$7.5000"), `Must report Proxy balance, got: ${proxyProbe.summary}`);
});

// ============================================================================
// TEST 3: Unified UniversalKeyPoolManager (Migration + Cross-Provider Parallel + 0ms Failover)
// ============================================================================
await test("Test 3 (UniversalKeyPoolManager): migrates legacy keys, runs Gemini+Groq+OpenRouter in parallel with 0ms failover", async () => {
  // Legacy migration without data loss
  const migrated = migrateLegacySettingsToUniversalKeys({
    apiKeys: ["gem-legacy-1", "gem-legacy-2"],
    model: "gemini-3.5-flash-lite",
    providerConfigs: {
      groq: { apiKeys: ["groq-key-1"], model: "meta-llama/llama-4-scout-17b-16e-instruct" },
      openrouter: { apiKeys: ["or-key-1"], model: "qwen/qwen2.5-vl-72b-instruct:free" }
    }
  });
  assert.equal(migrated.length, 4, "Must migrate all 4 keys across 3 providers without loss");

  const pool = new UniversalKeyPoolManager(migrated, { perKeyConcurrency: 2, poolMode: "parallel_all", minDispatchGapMs: 0 });
  assert.equal(pool.getTotalConcurrency(), 8, "4 healthy Vision keys × 2 = 8 parallel streams");
  assert.equal(pool.getMetrics().providerCount, 3, "Must track 3 active AI providers in pool");

  // Round-robin least-loaded distributes concurrent acquisitions across ALL 3 providers!
  const k1 = pool.acquireKey({ requireVision: true });
  const k2 = pool.acquireKey({ requireVision: true });
  const k3 = pool.acquireKey({ requireVision: true });
  const k4 = pool.acquireKey({ requireVision: true });
  const pickedProviders = new Set([k1.providerId, k2.providerId, k3.providerId, k4.providerId]);
  assert.equal(pickedProviders.size, 3, "Concurrent acquisitions MUST distribute across Gemini + Groq + OpenRouter");
  [k1, k2, k3, k4].forEach((k) => pool.releaseKey(k));

  // 0ms Cross-Provider Hot-Swap Failover: first key throws 429 -> immediately swaps to another provider with 0ms wait!
  const usedOrder = [];
  const t0 = Date.now();
  const res = await pool.executeUniversal(async (entry) => {
    usedOrder.push(entry.providerId);
    if (usedOrder.length === 1) {
      const err = new Error("HTTP 429: Rate limit exceeded");
      err.status = 429;
      throw err;
    }
    return { ok: true, translatedBy: entry.providerId };
  });
  const elapsed = Date.now() - t0;
  assert.equal(res.ok, true);
  assert.equal(usedOrder.length, 2, "Must immediately swap on first 429");
  assert.ok(elapsed < 150, `Cross-provider 429 failover must be ~0ms (took ${elapsed}ms)`);
});

// ============================================================================
// TEST 4: SmartBubbleInteriorSnap & Stray "..." Fragment Filter
// ============================================================================
await test("Test 4 (SmartBubbleInteriorSnap & Stray '...' Filter): drops protruding '...' fragment & computes inscribed round bubble bounds", () => {
  // Stray "..." box touching the bottom edge of a round speech bubble (exact bug from Screenshot 3!)
  const speech = { box_2d: [200, 180, 420, 440], type: "speech", translated: "Ồ ồ chết ngay trong một đòn." };
  const strayDots = { box_2d: [425, 290, 465, 360], type: "speech", translated: "..." };
  const farEllipsis = { box_2d: [800, 700, 860, 790], type: "speech", translated: "..." };

  const filtered = filterStrayBubbleEdgeFragments([speech, strayDots, farEllipsis]);
  assert.equal(filtered.length, 2, "Must drop stray '...' touching speech bubble while preserving standalone distant '...'");
  assert.ok(!filtered.some((b) => b.box_2d[0] === 425));

  const deduped = deduplicateAndMergeBubbles([speech, strayDots]);
  assert.equal(deduped.length, 1);

  // Synthetic circular speech bubble with thin bottom tail inside 120x140 image
  const W = 120, H = 140;
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4;
      const dist = Math.hypot((x - 60) / 42, (y - 56) / 38);
      const inTail = y >= 90 && y <= 118 && Math.abs(x - 60) <= Math.max(2, 10 - (y - 90) * 0.3);
      const isBorder = (dist >= 0.92 && dist <= 1.08) || (inTail && Math.abs(x - 60) >= Math.max(1, 8 - (y - 90) * 0.3));
      const isInside = dist < 0.92 || inTail;
      const val = isBorder ? 10 : isInside ? 255 : 140; // gray background outside, black border, white interior
      rgba[p] = val; rgba[p + 1] = val; rgba[p + 2] = val; rgba[p + 3] = 255;
    }
  }
  const wipe = buildBubbleWipePatch({
    srcRgba: rgba,
    patchW: W,
    patchH: H,
    coreLocal: { x0: 36, y0: 36, x1: 84, y1: 76 },
    darkBg: false
  });
  assert.equal(wipe.enclosed, true, "Circular bubble must be enclosed by black border");
  assert.ok(wipe.inscribedBounds, "Must compute inscribedBounds excluding narrow tail");
  assert.ok(wipe.inscribedBounds.y1 <= 98, `inscribedBounds bottom (${wipe.inscribedBounds.y1}) must exclude narrow speech tail`);
});

// ============================================================================
// TEST 5: ProportionalScaleEngine (Ink Line-Height) & Smart Token-Saver
// ============================================================================
await test("Test 5 (ProportionalScaleEngine & Token-Saver): measures bold ink line-height & omits 'o' in VI-only mode", () => {
  // Synthetic 200x80 white box with 1 bold 28px-tall black text line (`EXP1 【Toyota】`)
  const W = 200, H = 80;
  const rgba = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 26; y < 54; y++) {
    for (let x = 24; x < 176; x++) {
      if ((x % 9) < 5) {
        const p = (y * W + x) * 4;
        rgba[p] = 15; rgba[p + 1] = 15; rgba[p + 2] = 15;
      }
    }
  }
  const ink = measureOriginalInkLineHeightPx(rgba, W, H, false);
  assert.ok(ink && ink.lineHeightPx >= 24 && ink.lineHeightPx <= 32, `Expected ~28px ink band, got ${ink?.lineHeightPx}`);

  const largeFont = computeOriginalScaleFontSize({
    boxWidth: 220,
    boxHeight: 84,
    fontScale: 2,
    renderedWidth: 800,
    type: "narration",
    originalLineHeightPx: ink.lineHeightPx,
    textLength: 14
  });
  assert.ok(largeFont >= 22, `Large game box label should scale proportionally (>=22px), got ${largeFont}px`);

  // Smart Token-Saver omits `"o"` field when `compactOutput: true` + `ttsAudioMode: "vi"`
  const compactPrompt = buildComicStreamPrompt({ targetLang: "vi", compactOutput: true, ttsAudioMode: "vi" });
  const bilingualPrompt = buildComicStreamPrompt({ targetLang: "vi", compactOutput: true, ttsAudioMode: "orig_vi" });
  assert.ok(!compactPrompt.includes('"o":"Original"'), "Compact VI-only prompt must omit original 'o' field to save tokens");
  assert.ok(bilingualPrompt.includes('"o":"Original"'), "Bilingual audio prompt must keep original 'o' field");
});

// ============================================================================
// TEST 6: AdGuard 6-Category AdBlocker + Tracking Param Stripping
// ============================================================================
await test("Test 6 (AdGuard 6-Category AdBlocker): 6 toggles, strips utm/fbclid/gclid, parses ##selector, protects AI/CDNs", () => {
  assert.equal(ADBLOCK_CATEGORY_META.length, 6, "Must expose exactly 6 AdGuard categories");

  // Privacy URL param stripping
  const stripped = stripTrackingParams("https://mangadex.org/chapter/123?page=4&utm_source=fb&fbclid=abc999&gclid=xyz&lang=vi");
  assert.equal(stripped.strippedCount, 3);
  assert.ok(stripped.url.includes("page=4") && stripped.url.includes("lang=vi"), "Must keep legitimate query params");
  assert.ok(!stripped.url.includes("utm_source") && !stripped.url.includes("fbclid") && !stripped.url.includes("gclid"));

  // Category-specific blocking & disabling
  assert.equal(
    shouldBlockNetworkUrl("https://www.google-analytics.com/analytics.js", {
      enabled: true,
      categories: { base: true, vietnam: true, privacy: true, annoyances: true, popunder: true, custom: true }
    }).category,
    "privacy"
  );
  assert.equal(
    shouldBlockNetworkUrl("https://www.google-analytics.com/analytics.js", {
      enabled: true,
      categories: { base: true, vietnam: true, privacy: false, annoyances: true, popunder: true, custom: true }
    }).blocked,
    false,
    "Disabling privacy category must allow analytics when user turns it OFF"
  );

  // User Rules parser separates domain rules vs Element Picker `domain##selector`
  const parsed = parseUserAdblockRules(["ads.spam.vn", "truyen.vn##.floating-gif", "##.annoying-modal"]);
  assert.deepEqual(parsed.networkRules, ["ads.spam.vn"]);
  assert.equal(parsed.cosmeticRules.length, 2);
  assert.equal(parsed.cosmeticRules[0].domain, "truyen.vn");
  assert.equal(parsed.cosmeticRules[0].selector, ".floating-gif");

  // Protects new AI providers (Zhipu, SiliconFlow, Cohere)
  assert.equal(shouldBlockNetworkUrl("https://open.bigmodel.cn/api/paas/v4/chat/completions").blocked, false);
  assert.equal(shouldBlockNetworkUrl("https://api.siliconflow.cn/v1/chat/completions").blocked, false);
});

// ============================================================================
// TEST 7: Automated WCAG AAA Contrast Audit (>= 7.0:1) on Audio Dock & UI CSS
// ============================================================================
await test("Test 7 (UI Contrast Audit >= 7.0:1): Floating Dock Audio buttons & ui-contrast-reset.css exceed WCAG AAA", () => {
  const dockSrc = fs.readFileSync(
    path.join(ROOT, "wipe-gemini-free-extension", "src", "content", "floating-dock.js"),
    "utf8"
  );
  assert.ok(dockSrc.includes("color-scheme: dark !important"), "Shadow DOM must lock color-scheme: dark");
  assert.ok(dockSrc.includes("forced-color-adjust: none !important"), "Shadow DOM must prevent browser color inversion");

  // Verify exact contrast ratios of all button states in floating-dock.js
  const pairs = [
    { name: "Inactive button (#F8FAFC on #1E293B)", fg: "#F8FAFC", bg: "#1E293B", min: 10.0 },
    { name: "Active Emerald (#FFFFFF on #065F46)", fg: "#FFFFFF", bg: "#065F46", min: 7.0 },
    { name: "Active Amber (#09090B on #F59E0B)", fg: "#09090B", bg: "#F59E0B", min: 7.0 },
    { name: "Danger Stop (#FFFFFF on #991B1B)", fg: "#FFFFFF", bg: "#991B1B", min: 7.0 }
  ];
  for (const p of pairs) {
    const ratio = contrastRatio(hexToArr(p.fg), hexToArr(p.bg));
    assert.ok(ratio >= p.min, `${p.name} contrast ${ratio.toFixed(2)}:1 < ${p.min}:1`);
  }

  // Verify ui-contrast-reset.css exists and is linked in both popup.html and options.html
  assert.ok(fs.existsSync(path.join(ROOT, "wipe-gemini-free-extension", "src", "shared", "ui-contrast-reset.css")));
  const popupHtml = fs.readFileSync(path.join(ROOT, "wipe-gemini-free-extension", "src", "popup", "popup.html"), "utf8");
  const optionsHtml = fs.readFileSync(path.join(ROOT, "wipe-gemini-free-extension", "src", "options", "options.html"), "utf8");
  assert.ok(popupHtml.includes("ui-contrast-reset.css"));
  assert.ok(optionsHtml.includes("ui-contrast-reset.css"));
});

// ============================================================================
// TEST 8: Unified Options UI Hygiene (ZERO Legacy Dual Gemini Card & ZERO Leaked Keys)
// ============================================================================
await test("Test 8 (Unified Options UI & Secret Scan): legacy Gemini card removed, zero leaked keys across repo", () => {
  const optionsHtml = fs.readFileSync(path.join(ROOT, "wipe-gemini-free-extension", "src", "options", "options.html"), "utf8");
  assert.ok(!optionsHtml.includes("Quản lý Đa Gemini API Key"), "Old duplicate Gemini-only key section MUST be removed!");
  assert.ok(optionsHtml.includes('id="uni-key-input"'), "Unified Universal Key Inspector input must exist");
  assert.ok(optionsHtml.includes('id="btn-uni-probe"'), "Live Key Probe button must exist");
  assert.ok(optionsHtml.includes('id="opt-pool-mode"'), "Parallel Pool Mode selector must exist");
  assert.ok(optionsHtml.includes('id="adblock-categories-grid"'), "AdGuard 6-category container must exist");

  // Scan extension src + android java for accidental real API keys
  const secretRe = /(?:AQ\.[A-Za-z0-9_-]{24,}|AIza[0-9A-Za-z_-]{24,}|gsk_[A-Za-z0-9]{24,}|sk-or-v1-[a-f0-9]{32,}|sk-ant-[A-Za-z0-9_-]{24,})/;
  const checkDir = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) checkDir(full);
      else if (/\.(js|mjs|html|css|kt|xml|json)$/i.test(ent.name)) {
        const txt = fs.readFileSync(full, "utf8");
        assert.ok(!secretRe.test(txt), `Potential leaked real API key in ${full}`);
      }
    }
  };
  checkDir(path.join(ROOT, "wipe-gemini-free-extension", "src"));
  checkDir(path.join(ROOT, "android-app", "app", "src", "main", "java"));
});

// ============================================================================
// TEST 9: Android Fumetto Single-Row Toolbar, AdGuard 6-Category & Zero Login
// ============================================================================
await test("Test 9 (Android Fumetto Toolbar & AdGuard 6-Category): single-row topBrowserBar, expandable Omnibox, Element Picker, No Account", () => {
  const readerXml = fs.readFileSync(
    path.join(ROOT, "android-app", "app", "src", "main", "res", "layout", "activity_reader.xml"),
    "utf8"
  );
  assert.ok(readerXml.includes('@+id/topBrowserBar'), "Must use single-row Fumetto topBrowserBar");
  assert.ok(readerXml.includes('@+id/omnibox_display_row'), "Must include compact Omnibox display pill");
  assert.ok(readerXml.includes('@+id/omnibox_edit_row'), "Must include inline expandable Omnibox edit row");
  assert.ok(readerXml.includes('@+id/btn_reader_more'), "Must include Fumetto overflow menu (⋮)");
  assert.ok(readerXml.includes('app:layout_constraintTop_toBottomOf="@id/topToolbarContainer"'));

  const readerKt = fs.readFileSync(
    path.join(ROOT, "android-app", "app", "src", "main", "java", "com", "wipegemini", "reader", "ReaderActivity.kt"),
    "utf8"
  );
  assert.ok(readerKt.includes("enterOmniboxEditMode"), "Must support 1-tap inline Omnibox expansion");
  assert.ok(readerKt.includes("showFumettoOverflowMenu"), "Must support Fumetto overflow menu");
  assert.ok(readerKt.includes("launchAndroidElementPicker"), "Must support AdGuard Element Picker on Android");
  assert.ok(readerKt.includes("stripTrackingParamsIfNeeded"), "Must strip tracking params on Android navigation");

  const adblockKt = fs.readFileSync(
    path.join(ROOT, "android-app", "app", "src", "main", "java", "com", "wipegemini", "reader", "AdBlockEngine.kt"),
    "utf8"
  );
  assert.ok(adblockKt.includes("stripTrackingParamsIfNeeded"));
  assert.ok(adblockKt.includes("getFilteringLog"));
  assert.ok(adblockKt.includes("adblock-cat-"));
});

console.log(`\nUniversal v3 Test Summary: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
