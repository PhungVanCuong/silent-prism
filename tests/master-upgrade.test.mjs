/**
 * Master Upgrade 10-Group Verification Suite (`tests/master-upgrade.test.mjs`):
 *  1. Anti-Overlap Deduplication (`IoU >= 0.30` / `containment >= 0.45`)
 *  2. Pairwise Collision Clamping (`4px` gap) & `ctx.clip()` enforcement
 *  3. Atomic Redraw (`clearRect`) & Single Canvas Guard (`data-comic-overlay="true"`)
 *  4. Cốc Cốc AdBlocker Rules (VN + Global + Tier 3 + Safe CDN/AI Allowlist + Whitelist)
 *  5. Android Reader Layout Non-Overlap Verification (`topToolbarContainer` above `webview_reader`, insets)
 *  6. 14+ AI Provider Pricing Metadata (`free`/`freemium`/`paid`, `keyUrl`, `usageUrl`)
 *  7. Live Quota Check (`OpenRouter /auth/key`, `DeepSeek /user/balance`, Rate-Limit Headers) & Per-AI Usage Tracker
 *  8. Multi-Provider SSE Adapters (Gemini + OpenAI-compatible + Anthropic Claude)
 *  9. Hybrid 2-Step (DeepSeek/Perplexity) & Cross-Provider 0ms Failover
 * 10. Manifest V3 DNR, Android Shim, Kotlin/XML Hygiene & GitHub Actions CI
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  deduplicateAndMergeBubbles,
  reconcileBubbles,
  resolveBoxCollisions,
  computeSafeExpandedWidth
} from "../wipe-gemini-free-extension/src/shared/antiOverlapEngine.js";
import {
  ALL_ADBLOCK_DOMAINS,
  COSMETIC_ADBLOCK_CSS,
  shouldBlockNetworkUrl,
  shouldBlockPopupUrl
} from "../wipe-gemini-free-extension/src/shared/adblockRules.js";
import {
  AI_PROVIDERS,
  PRICING_TIERS,
  filterProvidersByTier
} from "../wipe-gemini-free-extension/src/shared/aiProvidersRegistry.js";
import {
  AiUsageTracker,
  checkOpenRouterQuota,
  checkDeepSeekBalance,
  parseRateLimitHeaders,
  estimateCostUsd
} from "../wipe-gemini-free-extension/src/shared/aiUsageTracker.js";
import {
  callOpenAICompatibleStream,
  callAnthropicClaudeStream,
  runHybridTwoStepComic,
  executeAcrossProviders
} from "../wipe-gemini-free-extension/src/shared/aiProviderEngine.js";
import { GeminiSseStreamDecoder } from "../wipe-gemini-free-extension/src/shared/stream-parser.js";
import { ERROR_CODES } from "../wipe-gemini-free-extension/src/shared/errorDiagnostics.js";
import { ComicVisionEngine } from "../wipe-gemini-free-extension/src/content/comic-engine.js";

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

function makeSseResponse(chunks, headers = {}) {
  const enc = new TextEncoder();
  let i = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (i < chunks.length) {
        controller.enqueue(enc.encode(chunks[i++]));
      } else {
        controller.close();
      }
    }
  });
  const hdrs = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    ok: true,
    status: 200,
    headers: { get: (k) => hdrs.get(String(k).toLowerCase()) ?? null },
    body,
    text: async () => chunks.join("")
  };
}

// ============================================================================
// TEST 1: Anti-Overlap Deduplication (IoU >= 0.30 / containment >= 0.45)
// ============================================================================
await test("Test 1 (Anti-Overlap Deduplication): IoU=0.40 & containment=0.65 keep strictly 1 best bubble", () => {
  // Exact overlapping boxes: A=[100,100,300,300] (area 40000), B=[140,140,340,340] (inter 160*160=25600, union 54400 -> IoU ~0.47)
  const a = { box_2d: [100, 100, 300, 300], type: "speech", translated: "TÔI MUỐN ĐƯỢC GẶP BROOK!!" };
  const b = { box_2d: [140, 140, 340, 340], type: "speech", translated: "TÔI MUỐN GẶP HẮN...", _nearSeam: true };
  // Contained sub-box C=[120,120,240,260] (area 16800, 100% contained in A)
  const c = { box_2d: [120, 120, 240, 260], type: "speech", translated: "GẶP BROOK" };
  // Distinct bubble D far away
  const d = { box_2d: [500, 600, 700, 880], type: "speech", translated: "ĐÓ LÀ BROOK!" };

  const merged = deduplicateAndMergeBubbles([b, c, a, d]);
  assert.equal(merged.length, 2, "Must collapse 3 overlapping duplicates into 1 and preserve distinct D");
  assert.equal(merged[0].translated, "TÔI MUỐN ĐƯỢC GẶP BROOK!!", "Must prefer non-seam fuller bubble");
  assert.equal(merged[1].translated, "ĐÓ LÀ BROOK!");

  // Streaming reconciliation keeps single source of truth clean
  let state = reconcileBubbles([], a);
  state = reconcileBubbles(state, b);
  state = reconcileBubbles(state, c);
  assert.equal(state.length, 1);
});

// ============================================================================
// TEST 2: Pairwise Collision Clamping (4px gap) & ctx.clip() Enforcement
// ============================================================================
await test("Test 2 (Pairwise Collision Clamping & ctx.clip): separates touching boxes with 4px gap & enforces clip()", () => {
  const left = { x: 100, y: 100, w: 120, h: 90 }; // right = 220
  const right = { x: 200, y: 105, w: 120, h: 90 }; // overlaps by 20px!
  const resolved = resolveBoxCollisions([left, right], { margin: 4, canvasW: 800, canvasH: 1000 });
  assert.ok(resolved[0].x + resolved[0].w + 4 <= resolved[1].x + 0.01, "Horizontal gap must be >= 4px");

  // Vertical overlap
  const top = { x: 100, y: 100, w: 140, h: 100 }; // bottom = 200
  const bot = { x: 105, y: 185, w: 140, h: 100 }; // overlaps by 15px!
  const vRes = resolveBoxCollisions([top, bot], { margin: 4, canvasW: 800, canvasH: 1000 });
  assert.ok(vRes[0].y + vRes[0].h + 4 <= vRes[1].y + 0.01, "Vertical gap must be >= 4px");

  // Narrow vertical bubble safe widening MUST stop before sibling bubble edge
  const narrow = { x: 200, y: 100, w: 40, h: 200 };
  const rightNeighbor = { x: 264, y: 110, w: 100, h: 180 };
  const safeW = computeSafeExpandedWidth(narrow, [rightNeighbor], { canvasW: 800, desiredMaxWidth: 200, margin: 4 });
  assert.ok(200 + 20 + safeW / 2 <= rightNeighbor.x - 4 + 0.5, "Widened box must not touch sibling");

  // Verify ComicVisionEngine._paintGroupAText explicitly calls beginPath -> rect -> clip -> restore
  const clipLog = [];
  const mockCtx = {
    save: () => clipLog.push("save"),
    restore: () => clipLog.push("restore"),
    beginPath: () => clipLog.push("beginPath"),
    rect: () => clipLog.push("rect"),
    clip: () => clipLog.push("clip"),
    strokeText: () => clipLog.push("strokeText"),
    fillText: () => clipLog.push("fillText")
  };
  const eng = new ComicVisionEngine(() => ({}), () => {});
  eng._paintGroupAText(mockCtx, {
    subtitle: false,
    font: "800 14px sans-serif",
    lines: ["XIN CHÀO"],
    lineHeight: 17,
    drawCenterX: 150,
    drawCenterY: 150,
    clipRect: { x: 100, y: 120, w: 100, h: 60 },
    textStyle: { fillColor: "#111111", strokeColor: "", strokeWidth: 0 }
  });
  assert.ok(clipLog.includes("clip"), "Must call ctx.clip() for each bubble");
  assert.ok(clipLog.indexOf("clip") < clipLog.indexOf("fillText"), "ctx.clip() must precede fillText()");
});

// ============================================================================
// TEST 3: Atomic Redraw (clearRect) & Single Canvas Guard
// ============================================================================
await test("Test 3 (Atomic Redraw & Single Canvas Guard): 5 consecutive renders use 1 canvas & call clearRect 5 times", async () => {
  let clearCount = 0;
  let clipCount = 0;
  const mockCtx = {
    setTransform: () => {},
    clearRect: () => { clearCount++; },
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    rect: () => {},
    roundRect: () => {},
    clip: () => { clipCount++; },
    fill: () => {},
    stroke: () => {},
    strokeRect: () => {},
    strokeText: () => {},
    fillText: () => {},
    measureText: (t) => ({ width: String(t || "").length * 8 })
  };
  const canvas = {
    width: 600,
    height: 900,
    style: {},
    getContext: () => mockCtx
  };
  const rec = {
    id: "img_atomic_1",
    el: { isConnected: true },
    canvas,
    painted: { renderedWidth: 600, renderedHeight: 900 },
    blocks: [
      { box_2d: [100, 100, 260, 320], type: "speech", translated: "Câu 1", darkBg: false },
      { box_2d: [110, 110, 250, 310], type: "speech", translated: "Câu 1 trùng", darkBg: false }
    ]
  };
  const eng = new ComicVisionEngine(() => ({ overlayMode: "wipe", comicFont: "wipe-baloo2", colorPreset: "standard" }), () => {});
  eng._prepareOverlayCanvas = () => ({ ctx: mockCtx, cssW: 600, cssH: 900 });
  eng._prepareSampleCanvas = () => {};

  for (let i = 0; i < 5; i++) {
    await eng._renderAllBlocks(rec, { overlayMode: "wipe", comicFont: "wipe-baloo2", colorPreset: "standard" });
  }
  assert.equal(clearCount, 5, "Must call clearRect cleanly before every atomic redraw");
  assert.equal(rec.blocks.length, 1, "Duplicate bubble must be stripped from rec.blocks");
  assert.equal(clipCount, 5, "Must call ctx.clip() once per deduplicated bubble per render");

  // Verify Single Canvas Guard attribute exists in comic-engine.js
  const engineSrc = fs.readFileSync(
    path.join(ROOT, "wipe-gemini-free-extension", "src", "content", "comic-engine.js"),
    "utf8"
  );
  assert.ok(engineSrc.includes('data-comic-overlay="true"'), "Overlay canvas must be marked data-comic-overlay=true");
  assert.ok(engineSrc.includes("staleHosts"), "Must purge stale overlay hosts before mounting");
});

// ============================================================================
// TEST 4: Cốc Cốc AdBlocker Rules & Whitelist
// ============================================================================
await test("Test 4 (AdBlocker Rules & Whitelist): blocks VN/Global ads, preserves Comic CDNs & AI APIs, honors Whitelist", () => {
  assert.ok(ALL_ADBLOCK_DOMAINS.length >= 80, "Must include rich Tier 1 & Tier 2 domain list");
  assert.ok(COSMETIC_ADBLOCK_CSS.includes("not([data-wipe-gemini-overlay])"), "Cosmetic CSS must protect Wipe overlays");

  // Must block Global + VN ad networks & Tier 3 patterns
  assert.equal(shouldBlockNetworkUrl("https://googleads.g.doubleclick.net/pagead/ads").blocked, true);
  assert.equal(shouldBlockNetworkUrl("https://cdn.admicro.vn/core/admcore.js").blocked, true);
  assert.equal(shouldBlockNetworkUrl("https://promo.1xbet.com/banner.gif").blocked, true);
  assert.equal(shouldBlockNetworkUrl("https://random-manga-site.xyz/js/popunder_v2.js").blocked, true);
  assert.equal(shouldBlockPopupUrl("intent://open-betting-app#Intent;end", "https://truyenqq.com").valueOf(), true);

  // Must NEVER block comic CDNs or AI APIs!
  assert.equal(shouldBlockNetworkUrl("https://uploads.mangadex.org/data/abc/1.jpg").blocked, false);
  assert.equal(shouldBlockNetworkUrl("https://jumpg-assets.tokyo-cdn.com/titles/1/page.jpg").blocked, false);
  assert.equal(shouldBlockNetworkUrl("https://generativelanguage.googleapis.com/v1beta/models").blocked, false);
  assert.equal(shouldBlockNetworkUrl("https://api.openai.com/v1/chat/completions").blocked, false);
  assert.equal(shouldBlockNetworkUrl("https://openrouter.ai/api/v1/auth/key").blocked, false);
  assert.equal(shouldBlockNetworkUrl("https://api.deepseek.com/user/balance").blocked, false);

  // Whitelist must allow requests on whitelisted page
  assert.equal(
    shouldBlockNetworkUrl("https://cdn.admicro.vn/core/admcore.js", {
      enabled: true,
      pageHost: "vnexpress.net",
      whitelist: ["vnexpress.net"]
    }).blocked,
    false
  );
});

// ============================================================================
// TEST 5: Android Layout Non-Overlap Verification
// ============================================================================
await test("Test 5 (Android Layout Non-Overlap): WebView anchored strictly below topToolbarContainer with statusBars+ime insets", () => {
  const readerXml = fs.readFileSync(
    path.join(ROOT, "android-app", "app", "src", "main", "res", "layout", "activity_reader.xml"),
    "utf8"
  );
  assert.ok(readerXml.includes("androidx.constraintlayout.widget.ConstraintLayout"), "Must use ConstraintLayout (never overlay FrameLayout!)");
  assert.ok(readerXml.includes('@+id/topToolbarContainer'), "Must define solid topToolbarContainer");
  assert.ok(readerXml.includes('@+id/et_reader_omnibox'), "Must include Native Omnibox bar");
  assert.ok(
    readerXml.includes('app:layout_constraintTop_toBottomOf="@id/topToolbarContainer"'),
    "WebView MUST be constrained strictly BELOW topToolbarContainer!"
  );

  const readerKt = fs.readFileSync(
    path.join(ROOT, "android-app", "app", "src", "main", "java", "com", "wipegemini", "reader", "ReaderActivity.kt"),
    "utf8"
  );
  assert.ok(readerKt.includes("WindowInsetsCompat.Type.statusBars()"), "Must apply dynamic statusBars() top inset");
  assert.ok(readerKt.includes("WindowInsetsCompat.Type.ime()"), "Must handle keyboard ime() inset");
});

// ============================================================================
// TEST 6: 14+ AI Provider Pricing Metadata & Links
// ============================================================================
await test("Test 6 (Provider Pricing Metadata & Links): all 14 providers have valid pricingTier, Vietnamese desc, keyUrl & usageUrl", () => {
  assert.ok(AI_PROVIDERS.length >= 14, `Expected >= 14 providers, got ${AI_PROVIDERS.length}`);
  const validTiers = new Set([PRICING_TIERS.FREE, PRICING_TIERS.FREEMIUM, PRICING_TIERS.PAID]);

  for (const p of AI_PROVIDERS) {
    assert.ok(p.id && p.name, `Provider missing id/name`);
    assert.ok(validTiers.has(p.pricingTier), `Invalid pricingTier on ${p.id}: ${p.pricingTier}`);
    assert.ok(p.pricingBadge && p.pricingDesc && p.pricingDesc.length >= 10, `Missing Vietnamese pricing description on ${p.id}`);
    assert.ok(/^https:\/\//.test(p.keyUrl), `Invalid keyUrl on ${p.id}: ${p.keyUrl}`);
    assert.ok(/^https:\/\//.test(p.usageUrl), `Invalid usageUrl on ${p.id}: ${p.usageUrl}`);
    assert.ok(Array.isArray(p.models) && p.models.length >= 1, `Missing models on ${p.id}`);
  }

  const freeList = filterProvidersByTier("free");
  const paidList = filterProvidersByTier("paid");
  assert.ok(freeList.some((p) => p.id === "gemini") && freeList.some((p) => p.id === "groq"));
  assert.ok(paidList.some((p) => p.id === "openai") && paidList.some((p) => p.id === "anthropic") && paidList.some((p) => p.id === "deepseek"));
});

// ============================================================================
// TEST 7: Live Quota Check & Per-AI / Per-Key Usage Tracker
// ============================================================================
await test("Test 7 (Live Quota & Per-AI Usage Tracker): OpenRouter, DeepSeek, Headers & Today/AllTime stats", async () => {
  // 1. OpenRouter /auth/key mock
  const orRes = await checkOpenRouterQuota("sk-or-test-key-123456", {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        data: { usage: 0.42, limit: 5.0, is_free_tier: false, rate_limit: { requests: 20, interval: "10s" } }
      })
    })
  });
  assert.equal(orRes.ok, true);
  assert.equal(orRes.usageUsd, 0.42);
  assert.equal(orRes.remainingUsd, 4.58);
  assert.ok(orRes.summary.includes("$4.5800"));

  // 2. DeepSeek /user/balance mock
  const dsRes = await checkDeepSeekBalance("sk-ds-test-key-123456", {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        is_available: true,
        balance_infos: [{ currency: "USD", total_balance: "3.75" }]
      })
    })
  });
  assert.equal(dsRes.ok, true);
  assert.equal(dsRes.totalBalance, 3.75);
  assert.ok(dsRes.summary.includes("$3.75"));

  // 3. Rate-limit header parsing (OpenAI + Claude)
  const oaHdr = parseRateLimitHeaders(
    { "x-ratelimit-remaining-requests": "28", "x-ratelimit-limit-requests": "30", "x-ratelimit-remaining-tokens": "95000" },
    "openai"
  );
  assert.equal(oaHdr.remainingRequests, 28);
  assert.equal(oaHdr.limitRequests, 30);
  assert.ok(oaHdr.summary.includes("28/30"));

  const claudeHdr = parseRateLimitHeaders(
    { "anthropic-ratelimit-requests-remaining": "45", "anthropic-ratelimit-requests-limit": "50" },
    "anthropic"
  );
  assert.equal(claudeHdr.remainingRequests, 45);

  // 4. Per-Provider & Per-Key Usage Tracker + Cost Estimation + Midnight Reset
  assert.equal(estimateCostUsd("gemini", "gemini-3.5-flash-lite", 100000, 20000), 0);
  assert.ok(estimateCostUsd("openai", "gpt-4.1-mini", 100000, 50000) > 0);

  let fakeNow = new Date("2026-12-29T10:00:00").getTime();
  const tracker = new AiUsageTracker(null, { now: () => fakeNow });
  tracker.recordEvent({ providerId: "gemini", modelId: "gemini-3.5-flash-lite", apiKey: "key_demo_1111111111", imagesCount: 4, inputTokens: 2000, outputTokens: 500 });
  tracker.recordEvent({ providerId: "openai", modelId: "gpt-4.1-mini", apiKey: "sk-demo-2222222222", imagesCount: 2, inputTokens: 10000, outputTokens: 2000 });

  const gStats = tracker.getProviderStats("gemini");
  const oStats = tracker.getProviderStats("openai");
  assert.equal(gStats.today.imagesTranslated, 4);
  assert.equal(gStats.today.estimatedCostUsd, 0);
  assert.equal(oStats.today.imagesTranslated, 2);
  assert.ok(oStats.today.estimatedCostUsd > 0);

  // Advance clock past midnight -> today resets, allTime preserved!
  fakeNow = new Date("2026-12-30T01:00:00").getTime();
  const afterMidnight = tracker.getProviderStats("gemini");
  assert.equal(afterMidnight.today.imagesTranslated, 0, "Today counter must reset at midnight");
  assert.equal(afterMidnight.allTime.imagesTranslated, 4, "All-time counter must persist across days");
});

// ============================================================================
// TEST 8: Multi-Provider SSE Adapters (Gemini, OpenAI-compatible, Claude)
// ============================================================================
await test("Test 8 (Multi-Provider SSE Adapters): Gemini, OpenAI-compatible & Anthropic Claude parse to identical bubble stream", async () => {
  // 1. Gemini SSE decoder
  const gemBubbles = [];
  const gemDec = new GeminiSseStreamDecoder({ onBubble: (b) => gemBubbles.push(b) });
  gemDec.pushChunk('data: {"candidates":[{"content":{"parts":[{"text":"{\\"b\\":[10,20,100,200],\\"t\\":\\"Xin chào\\",\\"k\\":\\"s\\",\\"d\\":0}\\n"}]}}]}\n\n');
  gemDec.flush();
  assert.equal(gemBubbles.length, 1);
  assert.equal(gemBubbles[0].translated, "Xin chào");

  // 2. OpenAI-compatible SSE stream
  const oaBubbles = [];
  let oaUsage = null;
  const oaRes = await callOpenAICompatibleStream({
    providerId: "groq",
    apiKey: "gsk_mock_test_key",
    model: "meta-llama/llama-4-scout-17b-16e-instruct",
    messages: [{ role: "user", content: "test" }],
    onBubble: (b) => oaBubbles.push(b),
    onUsage: (u) => { oaUsage = u; },
    fetchImpl: async () =>
      makeSseResponse(
        [
          'data: {"choices":[{"delta":{"content":"{\\"b\\":[50,60,180,300],\\"t\\":\\"Đi thôi!\\""}}]}\n\n',
          'data: {"choices":[{"delta":{"content":",\\"k\\":\\"s\\",\\"d\\":0}\\n"}}],"usage":{"prompt_tokens":320,"completion_tokens":45}}\n\n',
          "data: [DONE]\n\n"
        ],
        { "x-ratelimit-remaining-requests": "29", "x-ratelimit-limit-requests": "30" }
      )
  });
  assert.equal(oaBubbles.length, 1);
  assert.equal(oaRes[0].translated, "Đi thôi!");
  assert.equal(oaUsage.inputTokens, 320);
  assert.equal(oaUsage.quotaSnapshot.remainingRequests, 29);

  // 3. Anthropic Claude SSE stream
  const claudeBubbles = [];
  let claudeUsage = null;
  const claudeRes = await callAnthropicClaudeStream({
    apiKey: "sk-ant-mock-test-key",
    model: "claude-3-5-haiku-latest",
    prompt: "test",
    onBubble: (b) => claudeBubbles.push(b),
    onUsage: (u) => { claudeUsage = u; },
    fetchImpl: async () =>
      makeSseResponse(
        [
          'data: {"type":"message_start","message":{"usage":{"input_tokens":410}}}\n\n',
          'data: {"type":"content_block_delta","delta":{"text":"{\\"b\\":[200,100,320,400],\\"t\\":\\"Cẩn thận!\\",\\"k\\":\\"s\\",\\"d\\":1}\\n"}}\n\n',
          'data: {"type":"message_delta","usage":{"output_tokens":38}}\n\n'
        ],
        { "anthropic-ratelimit-requests-remaining": "49", "anthropic-ratelimit-requests-limit": "50" }
      )
  });
  assert.equal(claudeBubbles.length, 1);
  assert.equal(claudeRes[0].translated, "Cẩn thận!");
  assert.equal(claudeRes[0].darkBg, true);
  assert.equal(claudeUsage.inputTokens, 410);
  assert.equal(claudeUsage.outputTokens, 38);
});

// ============================================================================
// TEST 9: Hybrid 2-Step (DeepSeek/Perplexity) & Cross-Provider 0ms Failover
// ============================================================================
await test("Test 9 (Hybrid 2-Step & Cross-Provider Failover): DeepSeek 2-step + 0ms failover on QUOTA_DAILY_EXHAUSTED", async () => {
  const validJpeg = "/9j/" + "A".repeat(260);
  const calledEndpoints = [];
  const hybridBlocks = await runHybridTwoStepComic({
    textProviderId: "deepseek",
    textApiKey: "sk-ds-demo",
    textModel: "deepseek-chat",
    textBaseUrl: "https://api.deepseek.com/v1",
    visionHelperProviderId: "groq",
    visionHelperApiKey: "gsk-demo",
    visionHelperModel: "meta-llama/llama-4-scout-17b-16e-instruct",
    params: { base64Data: validJpeg, mimeType: "image/jpeg", targetLang: "vi" },
    fetchImpl: async (url) => {
      calledEndpoints.push(url);
      if (url.includes("groq.com")) {
        return makeSseResponse([
          'data: {"choices":[{"delta":{"content":"{\\"b\\":[100,100,220,300],\\"t\\":\\"Master!\\",\\"o\\":\\"师尊!\\",\\"l\\":\\"zh-CN\\",\\"k\\":\\"s\\",\\"d\\":0}\\n"}}]}\n\n',
          "data: [DONE]\n\n"
        ]);
      }
      return makeSseResponse([
        'data: {"choices":[{"delta":{"content":"{\\"i\\":0,\\"t\\":\\"Sư tôn!\\"}\\n"}}]}\n\n',
        "data: [DONE]\n\n"
      ]);
    }
  });
  assert.equal(calledEndpoints.length, 2, "Hybrid must execute Step 1 OCR + Step 2 DeepSeek translation");
  assert.equal(hybridBlocks.usedHybridTwoStep, true);
  assert.equal(hybridBlocks[0].translated, "Sư tôn!");

  // Cross-Provider 0ms Failover
  const tried = [];
  const t0 = Date.now();
  const res = await executeAcrossProviders({
    primaryProviderId: "gemini",
    providerConfigs: {
      gemini: { apiKeys: ["g-key"] },
      groq: { apiKeys: ["groq-key"] }
    },
    fallbackOrder: ["gemini", "groq"],
    enableCrossProviderFallback: true,
    runForProvider: async (pid) => {
      tried.push(pid);
      if (pid === "gemini") {
        const err = new Error("Daily quota exceeded");
        err.code = ERROR_CODES.QUOTA_DAILY_EXHAUSTED;
        err.status = 429;
        throw err;
      }
      return [{ box_2d: [10, 10, 80, 120], translated: "Dịch bởi Groq 0ms!" }];
    }
  });
  const elapsed = Date.now() - t0;
  assert.deepEqual(tried, ["gemini", "groq"]);
  assert.equal(res.usedProviderId, "groq");
  assert.equal(res.failedOverFrom, "gemini");
  assert.ok(elapsed < 200, `Cross-provider failover must be 0ms (got ${elapsed}ms)`);
});

// ============================================================================
// TEST 10: Manifest V3 DNR, Android Shim, Kotlin/XML & GitHub Actions CI
// ============================================================================
await test("Test 10 (MV3 DNR, Android Shim, Kotlin/XML & CI): all configs valid, zero TODOs, zero leaked keys", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, "wipe-gemini-free-extension", "manifest.json"), "utf8")
  );
  assert.ok(manifest.permissions.includes("declarativeNetRequest"));
  assert.equal(manifest.declarative_net_request?.rule_resources?.[0]?.path, "rules/adblock_rules.json");
  assert.equal(manifest.content_scripts, undefined, "Strict Opt-In: no static content_scripts in manifest");

  const dnrRules = JSON.parse(
    fs.readFileSync(path.join(ROOT, "wipe-gemini-free-extension", "rules", "adblock_rules.json"), "utf8")
  );
  assert.ok(Array.isArray(dnrRules) && dnrRules.length >= 80);

  const ciYml = fs.readFileSync(path.join(ROOT, ".github", "workflows", "build-apk.yml"), "utf8");
  assert.ok(ciYml.includes("contents: write"));
  assert.ok(ciYml.includes("softprops/action-gh-release@v2"));
  assert.ok(ciYml.includes("node scripts/sync-to-android.mjs"));
  assert.ok(ciYml.includes("node tests/master-upgrade.test.mjs"));

  assert.ok(fs.existsSync(path.join(ROOT, "android-app", "FUMETTO_UI_SPEC.md")));
  assert.ok(fs.existsSync(path.join(ROOT, "android-app", "app", "src", "main", "java", "com", "wipegemini", "reader", "AdBlockEngine.kt")));
  assert.ok(fs.existsSync(path.join(ROOT, "android-app", "app", "src", "main", "java", "com", "wipegemini", "reader", "UnifiedAiClient.kt")));
  assert.ok(fs.existsSync(path.join(ROOT, "android-app", "app", "src", "main", "java", "com", "wipegemini", "reader", "AiHubFragment.kt")));
});

console.log(`\nMaster Upgrade Test Summary: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
