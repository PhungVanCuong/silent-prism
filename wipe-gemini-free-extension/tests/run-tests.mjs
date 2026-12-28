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
  WEB_STYLE_PRESETS,
  SUPPORTED_PLATFORMS,
  getEffectiveModel,
  migrateDeprecatedModel
} from "../src/shared/constants.js";
import { loadSettings } from "../src/shared/storage.js";
import {
  hashString,
  buildComicCacheKey,
  buildTextCacheKey,
  deriveSeriesId,
  matchesDomainRule
} from "../src/shared/hash.js";
import {
  parseJsonLenient,
  normalizeVisionBlocks,
  normalizeTextBatchResponse
} from "../src/shared/json-parser.js";
import {
  computeSlices,
  remapBoxFromSlice,
  computeIoU,
  mergeSliceResults,
  computeScaledDimensions
} from "../src/shared/slicing.js";
import {
  wrapTextLines,
  wrapTextLinesBalanced,
  fitTextToBox,
  pickReadableTextColor,
  computeMedianColor,
  defaultMeasureText
} from "../src/shared/typesetting.js";
import { PriorityConcurrencyQueue } from "../src/shared/queue.js";
import { buildTextBatches, RollingContextBuffer } from "../src/shared/batching.js";
import { GeminiKeyPool, parseRetryAfterMs, computeAdaptiveConcurrency } from "../src/shared/key-pool.js";
import {
  createRuntimeBridge,
  CONTEXT_INVALIDATED_MESSAGE
} from "../src/shared/runtime-bridge.js";
import { computePaintedImageRect } from "../src/shared/geometry.js";
import {
  IncrementalNdjsonParser,
  GeminiSseStreamDecoder,
  normalizeStreamBubble
} from "../src/shared/stream-parser.js";
import {
  buildBubbleWipePatch,
  buildEdgeInterpolatedPatch
} from "../src/shared/inpainting.js";
import {
  stripBase64DataUrlPrefix,
  extractSuggestedModelFromError,
  fetchAvailableModels,
  executeWithModelFallback,
  buildComicVisionPrompt,
  buildComicStreamPrompt,
  buildTextBatchPrompt,
  streamComicImageWithPool,
  translateComicImageWithPool,
  translateTextBatchWithPool
} from "../src/shared/gemini-client.js";
import { acquireUntaintedImage } from "../src/content/image-fetcher.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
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

console.log("\n=== Wipe Gemini Free — Automated Verification Suite ===\n");

// 1. Manifest V3 & static hygiene checks
await test("manifest.json valid MV3 schema, permissions, CSP & files exist", () => {
  const raw = fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8");
  const m = JSON.parse(raw);
  assert.equal(m.manifest_version, 3);
  for (const perm of ["storage", "activeTab", "scripting", "contextMenus", "unlimitedStorage"]) {
    assert.ok(m.permissions.includes(perm), `Missing permission: ${perm}`);
  }
  assert.ok(m.host_permissions.includes("<all_urls>"));
  assert.ok(m.host_permissions.includes("https://generativelanguage.googleapis.com/*"));
  assert.equal(m.background.type, "module");
  assert.ok(fs.existsSync(path.join(ROOT, m.background.service_worker)));
  assert.ok(fs.existsSync(path.join(ROOT, m.action.default_popup)));
  assert.ok(fs.existsSync(path.join(ROOT, m.options_ui.page)));
  for (const iconPath of Object.values(m.icons)) {
    const full = path.join(ROOT, iconPath);
    assert.ok(fs.existsSync(full), `Missing icon: ${iconPath}`);
    assert.ok(fs.statSync(full).size > 100, `Icon too small: ${iconPath}`);
  }
  assert.ok(!m.content_security_policy.extension_pages.includes("unsafe-eval"));
  assert.ok(!m.content_security_policy.extension_pages.includes("unsafe-inline"));
});

await test("All JS files pass `node --check` syntax validation", () => {
  const jsFiles = walkFiles(path.join(ROOT, "src"), [".js", ".mjs"]);
  assert.ok(jsFiles.length >= 16);
  for (const file of jsFiles) {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  }
});

await test("No TODOs, eval(), inline scripts/handlers, or hardcoded API keys", () => {
  const srcFiles = walkFiles(path.join(ROOT, "src"), [".js", ".html", ".css"]);
  const docFiles = [
    path.join(ROOT, "ANALYSIS.md"),
    path.join(ROOT, "README.md")
  ];
  for (const file of [...srcFiles, ...docFiles]) {
    const content = fs.readFileSync(file, "utf8");
    assert.ok(!/AQ\.[A-Za-z0-9_-]{20,}/.test(content), `Possible AQ. secret leaked in ${file}`);
    assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(content), `Possible AIza secret leaked in ${file}`);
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
});

// 2. Constants & language coverage
await test("Constants default to gemini-3.5-flash-lite, 100+ languages, presets, and 16 platforms", () => {
  assert.equal(DEFAULT_MODEL, "gemini-3.5-flash-lite");
  assert.ok(TARGET_LANGUAGES.length >= 100, `Expected >=100 target languages, got ${TARGET_LANGUAGES.length}`);
  assert.equal(new Set(TARGET_LANGUAGES.map((l) => l.code)).size, TARGET_LANGUAGES.length);
  assert.ok(COMIC_STYLE_PRESETS.length >= 5);
  assert.ok(WEB_STYLE_PRESETS.length >= 4);
  assert.equal(SUPPORTED_PLATFORMS.length, 16);
  assert.equal(getEffectiveModel({ model: "custom", customModel: "gemini-3.5-flash" }), "gemini-3.5-flash");
  assert.equal(getEffectiveModel({ model: "gemini-3.5-flash-lite" }), "gemini-3.5-flash-lite");
  assert.equal(getEffectiveModel({ model: "gemini-2.5-flash" }), "gemini-3.5-flash-lite");
});

await test("No legacy gemini-2.5-flash remains as default in src/ or README.md", () => {
  const srcFiles = walkFiles(path.join(ROOT, "src"), [".js", ".html"]);
  for (const file of [...srcFiles, path.join(ROOT, "README.md")]) {
    const content = fs.readFileSync(file, "utf8");
    if (file.endsWith(path.join("shared", "constants.js"))) {
      const withoutDeprecatedBlock = content.replace(/export const DEPRECATED_MODELS = \[[\s\S]*?\];/, "");
      assert.ok(!withoutDeprecatedBlock.includes("gemini-2.5-flash"), `Unexpected default gemini-2.5-flash in ${file}`);
    } else {
      assert.ok(!content.includes("gemini-2.5-flash"), `Unexpected gemini-2.5-flash in ${file}`);
    }
  }
});

await test("Auto-migration upgrades deprecated models in chrome.storage automatically", async () => {
  for (const oldModel of DEPRECATED_MODELS) {
    const res = migrateDeprecatedModel(oldModel);
    assert.equal(res.model, "gemini-3.5-flash-lite");
    assert.equal(res.migrated, true);
  }
  assert.equal(migrateDeprecatedModel("gemini-3.5-flash-lite").migrated, false);

  const backing = { wipe_gemini_settings_v1: { model: "gemini-2.5-flash", apiKeys: ["AQ.mock_short"] } };
  let writes = 0;
  const prevChrome = globalThis.chrome;
  globalThis.chrome = {
    storage: {
      local: {
        get: async (k) => ({ [k]: backing[k] }),
        set: async (obj) => {
          writes++;
          Object.assign(backing, obj);
        }
      }
    }
  };
  try {
    const loaded = await loadSettings();
    assert.equal(loaded.model, "gemini-3.5-flash-lite");
    assert.equal(backing.wipe_gemini_settings_v1.model, "gemini-3.5-flash-lite");
    assert.equal(writes, 1, "Migrated model must be persisted back to chrome.storage.local");
  } finally {
    globalThis.chrome = prevChrome;
  }
});

// 3. Hashing & series ID derivation
await test("Deterministic cache keys, series ID normalization, and domain matching", () => {
  const k1 = buildComicCacheKey({ imageUrl: "https://cdn.example/1.jpg#top", targetLang: "vi", comicStyle: "auto", includeSfx: true });
  const k2 = buildComicCacheKey({ imageUrl: "https://cdn.example/1.jpg", targetLang: "vi", comicStyle: "auto", includeSfx: true });
  const k3 = buildComicCacheKey({ imageUrl: "https://cdn.example/1.jpg", targetLang: "en", comicStyle: "auto", includeSfx: true });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  assert.notEqual(hashString("abc"), hashString("abd"));
  assert.equal(buildTextCacheKey({ text: "hi", targetLang: "vi", webStyle: "natural" }).startsWith("text:"), true);

  assert.equal(deriveSeriesId("https://www.mangadex.org/title/solo-leveling/chapter-10"), "mangadex.org/title/solo-leveling");
  assert.equal(deriveSeriesId("https://www.mangadex.org/title/solo-leveling/chapter-11"), "mangadex.org/title/solo-leveling");
  assert.equal(deriveSeriesId("https://ncode.syosetu.com/n9669bk/42/"), "ncode.syosetu.com/n9669bk");
  assert.equal(matchesDomainRule("sub.mangadex.org", ["mangadex.org"]), true);
  assert.equal(matchesDomainRule("notmangadex.org", ["mangadex.org"]), false);
});

// 4. Webtoon Smart Slicing & box_2d merge/dedup
await test("Smart Slicing keeps standard page intact and slices tall Webtoon with overlap", () => {
  const normal = computeSlices(800, 1200);
  assert.equal(normal.length, 1);
  assert.equal(normal[0].height, 1200);

  const webtoon = computeSlices(720, 4200);
  assert.ok(webtoon.length >= 3, `Expected >=3 slices, got ${webtoon.length}`);
  for (let i = 1; i < webtoon.length; i++) {
    const prevEnd = webtoon[i - 1].y + webtoon[i - 1].height;
    assert.ok(prevEnd > webtoon[i].y, "Slices must overlap");
    assert.ok(prevEnd - webtoon[i].y >= 100, "Overlap should cover speech bubbles");
  }
  const last = webtoon[webtoon.length - 1];
  assert.equal(last.y + last.height, 4200, "Last slice must reach exact bottom");

  const ratioTall = computeSlices(400, 1500);
  assert.ok(ratioTall.length >= 2, "Tall aspect ratio (>2.2) should slice");

  const scaled = computeScaledDimensions(2400, 3600, 1200);
  assert.equal(scaled.width, 1200);
  assert.equal(scaled.height, 1800);
});

await test("remapBoxFromSlice and mergeSliceResults accurately merge seams and dedup duplicates", () => {
  const slices = computeSlices(800, 3600);
  const s0 = slices[0]; // y=0..1350
  const s1 = slices[1]; // y=1230..2580

  // Bubble centered at y=1260..1340 lies in overlap seam of both s0 and s1
  const s0Box = [Math.round((1260 / s0.height) * 1000), 200, Math.round((1340 / s0.height) * 1000), 600];
  const s1Box = [Math.round(((1260 - s1.y) / s1.height) * 1000), 200, Math.round(((1340 - s1.y) / s1.height) * 1000), 600];

  const mapped0 = remapBoxFromSlice(s0Box, s0);
  const mapped1 = remapBoxFromSlice(s1Box, s1);
  assert.ok(computeIoU(mapped0, mapped1) > 0.85, "Remapped seam boxes should closely align");

  const merged = mergeSliceResults([
    {
      slice: s0,
      blocks: [
        { box_2d: [100, 100, 200, 400], type: "speech", original: "Hello", translated: "Xin chào", bgColor: "#fff", textColor: "#111" },
        { box_2d: s0Box, type: "speech", original: "Watch", translated: "Coi chừng", bgColor: "#fff", textColor: "#111" }
      ]
    },
    {
      slice: s1,
      blocks: [
        { box_2d: s1Box, type: "speech", original: "Watch out!", translated: "Coi chừng kìa!", bgColor: "#fff", textColor: "#111" },
        { box_2d: [500, 300, 620, 700], type: "narration", original: "Later", translated: "Sau đó", bgColor: "#fff", textColor: "#111" }
      ]
    }
  ]);

  assert.equal(merged.length, 3, "Duplicate seam bubble must collapse into 1");
  assert.equal(merged[1].translated, "Coi chừng kìa!", "More complete non-edge bubble should win");
  assert.ok(merged[0].box_2d[0] < merged[1].box_2d[0] && merged[1].box_2d[0] < merged[2].box_2d[0]);
});

// 5. Auto-Typesetting & Contrast
await test("fitTextToBox binary search wraps Vietnamese text cleanly inside bubble bounds", () => {
  const sample = "Ngươi nghĩ chỉ bằng chiêu thức cỏn con này mà thắng được ta sao?!";
  const fit = fitTextToBox(sample, 160, 110, { minFontSize: 8, maxFontSize: 36 });
  assert.equal(fit.fits, true);
  assert.ok(fit.fontSize >= 8 && fit.fontSize <= 36);
  const totalH = fit.lines.length * fit.lineHeight;
  assert.ok(totalH <= 110, `Height ${totalH} exceeded box 110`);
  for (const line of fit.lines) {
    assert.ok(defaultMeasureText(line, fit.fontSize) <= 160, `Line overflowed: ${line}`);
  }

  const tiny = fitTextToBox("Siêu dài không khoảng trắng: AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", 90, 90);
  assert.ok(tiny.lines.length >= 2);
  assert.equal(wrapTextLines("Một\nHai ba", 200, 12).length, 2);

  assert.equal(pickReadableTextColor("#ffffff", "#fafafa"), "#111814", "Low-contrast light-on-light must be corrected");
  assert.equal(pickReadableTextColor("#111111", "#222222"), "#f8faf9", "Low-contrast dark-on-dark must be corrected");
  assert.deepEqual(computeMedianColor([{ r: 0, g: 0, b: 0 }, { r: 250, g: 248, b: 252 }, { r: 255, g: 255, b: 255 }]), { r: 250, g: 248, b: 252 });
});

// 6. Priority Concurrency Queue
await test("PriorityConcurrencyQueue respects priority, concurrency limit, reprioritization & cancel", async () => {
  const order = [];
  let running = 0;
  let maxRunning = 0;
  const q = new PriorityConcurrencyQueue({ concurrency: 2 });

  const makeTask = (label, delayMs) => async (signal) => {
    running++;
    maxRunning = Math.max(maxRunning, running);
    order.push(`start:${label}`);
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, delayMs);
      signal.addEventListener("abort", () => {
        clearTimeout(t);
        reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      });
    });
    running--;
    order.push(`end:${label}`);
    return label;
  };

  const p1 = q.enqueue({ id: "t1", priority: 2, run: makeTask("bg1", 30) });
  const p2 = q.enqueue({ id: "t2", priority: 2, run: makeTask("bg2", 30) });
  const p3 = q.enqueue({ id: "t3", priority: 2, run: makeTask("late", 10) });
  const p4 = q.enqueue({ id: "t4", priority: 0, run: makeTask("crit", 10) });
  const p5 = q.enqueue({ id: "t5", priority: 2, run: makeTask("dropped", 10) });

  q.reprioritize("t3", 1);
  const cancelledCount = q.cancelPendingWhere((t) => t.id === "t5");
  assert.equal(cancelledCount, 1);

  await assert.rejects(p5, { name: "AbortError" });
  const res = await Promise.all([p1, p2, p3, p4]);
  assert.deepEqual(res, ["bg1", "bg2", "late", "crit"]);
  assert.equal(maxRunning, 2);

  const critIdx = order.indexOf("start:crit");
  const lateIdx = order.indexOf("start:late");
  assert.ok(critIdx < lateIdx, "Priority 0 (crit) must launch before priority 1 (late)");
});

// 7. Key Pool Rotation + 429 Exponential Backoff + Jitter
await test("GeminiKeyPool rotates keys on 429 immediately and backs off when all keys cool down", async () => {
  let fakeNow = 1000;
  const sleeps = [];
  const pool = new GeminiKeyPool(["key-A", "key-B", "key-C"], {
    now: () => fakeNow,
    random: () => 0.5,
    baseBackoffMs: 500,
    maxBackoffMs: 5000,
    sleep: async (ms) => {
      sleeps.push(ms);
      fakeNow += ms;
    }
  });

  // Scenario A: key-A gets 429 -> key-B succeeds with zero sleep
  const callsA = [];
  const outA = await pool.execute(async (k) => {
    callsA.push(k);
    if (k === "key-A") throw Object.assign(new Error("429"), { status: 429 });
    return `ok:${k}`;
  });
  assert.equal(outA, "ok:key-B");
  assert.deepEqual(callsA, ["key-A", "key-B"]);
  assert.equal(sleeps.length, 0, "Should rotate with zero sleep when another key is ready");

  // Scenario B: all keys hit 429 once -> backoff sleep triggers -> succeeds on retry
  const seen = new Set();
  const outB = await pool.execute(async (k) => {
    if (!seen.has(k)) {
      seen.add(k);
      throw Object.assign(new Error("429"), { status: 429 });
    }
    return `recovered:${k}`;
  }, { maxAttempts: 10 });
  assert.ok(outB.startsWith("recovered:"));
  assert.ok(sleeps.length >= 1 && sleeps[0] >= 250, "Must sleep with backoff + jitter when all keys cooled down");

  // Scenario C: empty pool raises NO_API_KEYS
  const emptyPool = new GeminiKeyPool([]);
  await assert.rejects(() => emptyPool.execute(async () => "x"), (err) => err.code === "NO_API_KEYS");

  assert.equal(parseRetryAfterMs("3"), 3000);
});

// 8. Smart Text Batching & Rolling Context Buffer
await test("buildTextBatches respects char caps & RollingContextBuffer retains latest 14 lines", () => {
  const items = Array.from({ length: 12 }, (_, i) => ({
    id: i,
    text: `Đoạn văn số ${i} `.padEnd(350, "a")
  }));
  const batches = buildTextBatches(items, { maxChars: 1500, maxItems: 20 });
  assert.ok(batches.length >= 3);
  for (const b of batches) {
    const sum = b.reduce((s, x) => s + x.text.length, 0);
    assert.ok(sum <= 1500 || b.length === 1);
  }

  const buf = new RollingContextBuffer(14);
  for (let i = 1; i <= 20; i++) {
    buf.pushLines([{ original: `orig ${i}`, translated: `dịch ${i}`, type: "speech" }]);
  }
  // Noise SFX should be skipped
  buf.pushLines([{ original: "ドン", translated: "ĐOÀNG", type: "sfx" }]);
  const lines = buf.getLines();
  assert.equal(lines.length, 14);
  assert.equal(lines[0].translated, "dịch 7");
  assert.equal(lines[13].translated, "dịch 20");
  assert.ok(buf.formatForPrompt().includes("orig 20"));
});

// 9. Fault-tolerant JSON Parser (Text & Vision)
await test("Fault-tolerant JSON parser handles fences, trailing commas & truncated arrays", () => {
  const fenced = 'Here you go:\n```json\n[{"box_2d":[10,20,100,200],"type":"speech","original":"Hi","translated":"Chào",},]\n```';
  const parsed = parseJsonLenient(fenced, []);
  const blocks = normalizeVisionBlocks(parsed, true);
  assert.equal(blocks.length, 1);
  assert.deepEqual(blocks[0].box_2d, [10, 20, 100, 200]);

  const truncated = `[{"box_2d":[10,10,100,200],"type":"speech","original":"A","translated":"Một"},{"box_2d":[200,10,300,200],"type":"sfx","original":"BOOM","translated":"BÙM"},{"box_2d":[400,20,500`;
  const rec = normalizeVisionBlocks(parseJsonLenient(truncated, []), true);
  assert.equal(rec.length, 2, "Must recover all complete objects before truncation");
  const noSfx = normalizeVisionBlocks(parseJsonLenient(truncated, []), false);
  assert.equal(noSfx.length, 1, "Must filter out SFX when includeSfx=false");

  const clamped = normalizeVisionBlocks([{ box_2d: [500, -10, 1200, 400], type: "thought", translated: "Ừm", bgColor: "#fff", textColor: "#000" }]);
  assert.deepEqual(clamped[0].box_2d, [500, 0, 1000, 400]);
  assert.equal(clamped[0].bgColor, "#ffffff");
  assert.equal(clamped[0].textColor, "#000000");

  const batch = normalizeTextBatchResponse([{ id: 1, translated: "Hai" }, { id: 0, translated: "Một" }], 2);
  assert.deepEqual(batch, ["Một", "Hai"]);
});

// 10. Gemini Client integration with x-goog-api-key header (AQ. key), base64 strip, and SAFETY handling
await test("Gemini client supports AQ. keys, strips data URL prefix, and handles SAFETY cleanly", async () => {
  const seenRequests = [];
  const mockFetch = async (url, init) => {
    seenRequests.push({ url, headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
    if (seenRequests.length === 1) {
      return {
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify([
                      { box_2d: [50, 60, 180, 400], type: "speech", original: "Run!", translated: "Chạy mau!", bgColor: "#ffffff", textColor: "#111111" }
                    ])
                  }
                ]
              }
            }
          ]
        })
      };
    }
    if (seenRequests.length === 2) {
      return {
        ok: true,
        json: async () => ({
          candidates: [{ finishReason: "SAFETY", content: { parts: [] } }]
        })
      };
    }
    return {
      ok: true,
      json: async () => ({
        candidates: [
          { content: { parts: [{ text: JSON.stringify([{ id: 0, translated: "Xin chào thế giới" }]) }] } }
        ]
      })
    };
  };

  assert.equal(stripBase64DataUrlPrefix("data:image/jpeg;base64,QUFB"), "QUFB");
  assert.equal(stripBase64DataUrlPrefix("QUFB"), "QUFB");

  const aqDemoKey = "AQ.DEMO_TEST_NOT_REAL";
  const pool = new GeminiKeyPool([aqDemoKey]);
  const visionPrompt = buildComicVisionPrompt({
    targetLang: "vi",
    comicStyle: "manhua",
    seriesProfile: { title: "Demo", characters: [{ name: "Lâm Phong", pronoun: "ta/ngươi" }] },
    contextText: '1. "Who?" -> "Ai đó?"'
  });
  assert.ok(visionPrompt.includes("Lâm Phong") && visionPrompt.includes("ta/ngươi"));
  assert.ok(buildTextBatchPrompt({ texts: ["Hi"], pageTitle: "Docs" }).includes("Docs"));

  const blocks = await translateComicImageWithPool(pool, {
    model: "gemini-3.5-flash-lite",
    base64Data: "data:image/jpeg;base64,AAAA",
    mimeType: "image/jpeg",
    targetLang: "vi",
    fetchImpl: mockFetch
  });
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].translated, "Chạy mau!");
  assert.equal(seenRequests[0].headers["x-goog-api-key"], aqDemoKey);
  assert.ok(!seenRequests[0].url.includes(aqDemoKey), "Key must NOT be in URL query string");
  assert.equal(
    seenRequests[0].body.contents[0].parts[1].inline_data.data,
    "AAAA",
    "inline_data.data must be stripped of data:image/...;base64, prefix"
  );

  // SAFETY finishReason returns empty array cleanly without throwing
  const safetyBlocks = await translateComicImageWithPool(pool, {
    model: "gemini-3.5-flash-lite",
    base64Data: "BBBB",
    mimeType: "image/jpeg",
    targetLang: "vi",
    fetchImpl: mockFetch
  });
  assert.deepEqual(safetyBlocks, []);

  const texts = await translateTextBatchWithPool(pool, {
    model: "gemini-3.5-flash-lite",
    texts: ["Hello world"],
    targetLang: "vi",
    fetchImpl: mockFetch
  });
  assert.deepEqual(texts, ["Xin chào thế giới"]);
  assert.ok(seenRequests[2].url.includes("gemini-3.5-flash-lite:generateContent"));
});

// 11. HTTP 404 Auto-Fallback & Dynamic Model Loader
await test("Auto-fallback on HTTP 404 switches to suggested model and dynamic /v1beta/models loader filters correctly", async () => {
  const errMsg = "HTTP 404: This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite for the latest features and improvements.";
  assert.equal(extractSuggestedModelFromError(errMsg, "gemini-2.5-flash"), "gemini-3.5-flash-lite");

  // Step A: suggested model retry
  const triedA = [];
  const switchedA = [];
  const outA = await executeWithModelFallback({
    initialModel: "gemini-2.5-flash",
    keyPool: new GeminiKeyPool(["AQ.DEMO"]),
    onModelAutoSwitched: async (next, prev) => switchedA.push([prev, next]),
    runWithModel: async (m) => {
      triedA.push(m);
      if (m === "gemini-2.5-flash") throw Object.assign(new Error(errMsg), { status: 404 });
      return `ok:${m}`;
    }
  });
  assert.equal(outA, "ok:gemini-3.5-flash-lite");
  assert.deepEqual(triedA, ["gemini-2.5-flash", "gemini-3.5-flash-lite"]);
  assert.deepEqual(switchedA, [["gemini-2.5-flash", "gemini-3.5-flash-lite"]]);

  // Step B: no suggested model -> fetches /v1beta/models dynamically
  const mockModelsFetch = async () => ({
    ok: true,
    json: async () => ({
      models: [
        { name: "models/text-embedding-004", displayName: "Embedding", supportedGenerationMethods: ["embedContent"] },
        { name: "models/gemini-3.5-pro", displayName: "Gemini 3.5 Pro", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-3.5-flash", displayName: "Gemini 3.5 Flash", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-3.5-flash-lite", displayName: "Gemini 3.5 Flash Lite", supportedGenerationMethods: ["generateContent"] }
      ]
    })
  });
  const list = await fetchAvailableModels({ apiKey: "AQ.DEMO", fetchImpl: mockModelsFetch });
  assert.equal(list.length, 3);
  assert.equal(list[0].id, "gemini-3.5-flash-lite", "flash-lite must rank first");

  const switchedB = [];
  const outB = await executeWithModelFallback({
    initialModel: "gemini-9.9-removed",
    keyPool: new GeminiKeyPool(["AQ.DEMO"]),
    fetchImpl: mockModelsFetch,
    onModelAutoSwitched: async (next) => switchedB.push(next),
    runWithModel: async (m) => {
      if (m === "gemini-9.9-removed") throw Object.assign(new Error("HTTP 404: Model not found"), { status: 404 });
      return `ok:${m}`;
    }
  });
  assert.equal(outB, "ok:gemini-3.5-flash-lite");
  assert.deepEqual(switchedB, ["gemini-3.5-flash-lite"]);
});

// 12. Content-Script-First image extraction (MangaPlus blob: / canvas / tainted cross-origin fallback)
await test("acquireUntaintedImage prefers Content Script for canvas/blob and only calls SW on cross-origin SecurityError", async () => {
  let swCalls = 0;
  let fetchCalls = 0;
  const mockSend = async (msg) => {
    swCalls++;
    assert.ok(!msg.imageUrl.startsWith("blob:"), "Service Worker must NEVER be asked to fetch blob: URLs");
    return { ok: true, dataUrl: "data:image/jpeg;base64,QUFB" };
  };
  const mockFetch = async () => {
    fetchCalls++;
    throw new Error("Should not call fetch for direct canvas/img draw");
  };

  // Case 1: <canvas> direct
  const canvasEl = { tagName: "CANVAS", width: 800, height: 1200 };
  const r1 = await acquireUntaintedImage(canvasEl, "canvas:800x1200:c1", {
    sendMessage: mockSend,
    fetchImpl: mockFetch,
    probeUntainted: () => true
  });
  assert.equal(r1.method, "canvas-direct");
  assert.equal(swCalls, 0);
  assert.equal(fetchCalls, 0);

  // Case 2: MangaPlus <img src="blob:..."> direct draw -> zero fetch(), zero SW call!
  const blobImgEl = { tagName: "IMG", complete: true, naturalWidth: 780, naturalHeight: 1120 };
  const r2 = await acquireUntaintedImage(blobImgEl, "blob:https://mangaplus.shueisha.co.jp/abc-123", {
    sendMessage: mockSend,
    fetchImpl: mockFetch,
    probeUntainted: () => true
  });
  assert.equal(r2.method, "img-canvas-direct");
  assert.equal(swCalls, 0);
  assert.equal(fetchCalls, 0);

  // Case 3: Cross-origin <img> throws SecurityError -> falls back to SW and decodes via Image (not fetch(dataUrl))
  const corsImgEl = { tagName: "IMG", complete: true, naturalWidth: 800, naturalHeight: 1200 };
  let decodedSrc = "";
  const r3 = await acquireUntaintedImage(corsImgEl, "https://cdn.example.com/page1.jpg", {
    sendMessage: mockSend,
    fetchImpl: mockFetch,
    probeUntainted: () => {
      const e = new Error("Tainted canvas");
      e.name = "SecurityError";
      throw e;
    },
    decodeImage: async (src) => {
      decodedSrc = src;
      return { naturalWidth: 800, naturalHeight: 1200 };
    }
  });
  assert.equal(r3.method, "sw-fetch-fallback");
  assert.equal(swCalls, 1);
  assert.equal(fetchCalls, 0);
  assert.equal(decodedSrc, "data:image/jpeg;base64,QUFB");

  // Case 4: blob: fallback when direct draw fails (non-SecurityError) uses CS fetch ONLY, never SW!
  let csBlobFetched = 0;
  let swBlobAttempted = 0;
  const r4 = await acquireUntaintedImage(
    { tagName: "IMG", complete: true, naturalWidth: 780, naturalHeight: 1120 },
    "blob:https://mangaplus.shueisha.co.jp/xyz-456",
    {
      sendMessage: async () => {
        swBlobAttempted++;
        throw new Error("Must NEVER send blob: URL to Service Worker");
      },
      fetchImpl: async (u) => {
        csBlobFetched++;
        assert.ok(u.startsWith("blob:"));
        return { ok: true, blob: async () => new Blob(["fake"]) };
      },
      probeUntainted: () => {
        throw new Error("Canvas draw failed temporarily");
      },
      decodeImage: async () => ({ naturalWidth: 780, naturalHeight: 1120 })
    }
  );
  assert.equal(r4.method, "blob-cs-fetch");
  assert.equal(csBlobFetched, 1);
  assert.equal(swBlobAttempted, 0);
});

// 13. NDJSON SSE Streaming Parser (split packets, fences, bad lines, compact keys, thinkingConfig fallback)
await test("GeminiSseStreamDecoder parses fragmented SSE NDJSON chunks incrementally and skips bad lines", async () => {
  const live = [];
  const dec = new GeminiSseStreamDecoder({
    includeSfx: true,
    onBubble: (b) => live.push(b)
  });

  // Fragment 1: incomplete SSE data line & split JSON mid-object
  const sse1 = 'data: {"candidates":[{"content":{"parts":[{"text":"```ndjson\\n{\\"b\\":[100,120,240,380],\\"t\\":\\"Nhìn cách "}]}}]}\n\n';
  const sse2 = 'data: {"candidates":[{"content":{"parts":[{"text":"cậu xoay xở kìa!\\",\\"k\\":\\"s\\",\\"d\\":0}\\nINVALID_LINE_HERE\\n{\\"b\\":[300"}]}}]}\n\n';
  const sse3 = 'data: {"candidates":[{"content":{"parts":[{"text":",400,450,700],\\"t\\":\\"Cứ như bật công tắc vậy…\\",\\"k\\":\\"th\\",\\"d\\":0}\\n  {\\"b\\":[500,50,620,250],\\"t\\":\\"BÙM!\\",\\"k\\":\\"f\\",\\"d\\":1}\\n```"}]}}]}\n\n';

  // Feed byte-level awkward splits across packets
  dec.pushChunk(sse1.slice(0, 35));
  assert.equal(live.length, 0);
  dec.pushChunk(sse1.slice(35) + sse2.slice(0, 80));
  assert.equal(live.length, 0);
  dec.pushChunk(sse2.slice(80));
  // First bubble MUST be emitted immediately before sse3 arrives!
  assert.equal(live.length, 1);
  assert.equal(live[0].translated, "Nhìn cách cậu xoay xở kìa!");
  assert.equal(live[0].type, "speech");
  assert.equal(live[0].darkBg, false);

  dec.pushChunk(sse3);
  dec.flush();
  assert.equal(live.length, 3);
  assert.equal(live[1].type, "thought");
  assert.equal(live[2].type, "floating");
  assert.equal(live[2].darkBg, true);
  assert.deepEqual(live[2].box_2d, [500, 50, 620, 250]);

  // Verify direct IncrementalNdjsonParser & normalizeStreamBubble
  const nd = new IncrementalNdjsonParser();
  nd.pushText('{"b":[10,10,80,90],"t":"Này!","k":"n","d":1}\n');
  assert.equal(nd.bubbles.length, 1);
  assert.equal(nd.bubbles[0].type, "narration");
  assert.equal(normalizeStreamBubble({ b: [10, 10, 80, 90], t: "OK", k: "s", d: 0 }).type, "speech");

  // Verify streamComicImageWithPool hits streamGenerateContent?alt=sse and auto-retries without thinkingConfig on HTTP 400
  const reqs = [];
  const sseBody = 'data: {"candidates":[{"content":{"parts":[{"text":"{\\"b\\":[20,30,120,220],\\"t\\":\\"Chào cậu nhé!\\",\\"k\\":\\"s\\",\\"d\\":0}\\n"}]}}]}\n\n';
  const mockStreamFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    reqs.push({ url, body });
    if (reqs.length === 1) {
      assert.equal(body.generationConfig.thinkingConfig.thinkingBudget, 0);
      return {
        ok: false,
        status: 400,
        headers: new Map(),
        clone() { return this; },
        text: async () => JSON.stringify({ error: { message: "Unknown name 'thinkingConfig' in generationConfig" } })
      };
    }
    assert.equal(body.generationConfig.thinkingConfig, undefined, "Retry must omit unsupported thinkingConfig");
    const encoder = new TextEncoder();
    const bytes = encoder.encode(sseBody);
    let sent = false;
    return {
      ok: true,
      body: {
        getReader: () => ({
          read: async () => {
            if (sent) return { done: true, value: undefined };
            sent = true;
            return { done: false, value: bytes };
          },
          releaseLock: () => {}
        })
      }
    };
  };

  const streamedBubbles = [];
  const all = await streamComicImageWithPool(new GeminiKeyPool(["AQ.DEMO_KEY"]), {
    model: "gemini-3.5-flash-lite",
    base64Data: "AAAA",
    mimeType: "image/jpeg",
    fetchImpl: mockStreamFetch,
    onBubble: (b) => streamedBubbles.push(b)
  });
  assert.ok(reqs[0].url.includes(":streamGenerateContent?alt=sse"));
  assert.equal(reqs.length, 2);
  assert.equal(streamedBubbles.length, 1);
  assert.equal(all[0].translated, "Chào cậu nhé!");
  assert.ok(buildComicStreamPrompt({ targetLang: "vi" }).includes("xoay xở"));
});

// 14. Painted Image Rect geometry (object-fit: contain / cover / scale-down + padding/border)
await test("computePaintedImageRect calculates exact offset & size for object-fit: contain/cover/padding", () => {
  // Tall manga page (800x1200, ratio 0.667) inside wide box (1000x900) with object-fit: contain -> pillarboxed
  const pillar = computePaintedImageRect({
    boxWidth: 1000,
    boxHeight: 900,
    naturalWidth: 800,
    naturalHeight: 1200,
    objectFit: "contain"
  });
  assert.equal(Math.round(pillar.renderedHeight), 900);
  assert.equal(Math.round(pillar.renderedWidth), 600);
  assert.equal(Math.round(pillar.offsetX), 200);
  assert.equal(Math.round(pillar.offsetY), 0);

  // Wide panel (1600x800, ratio 2.0) inside square box (600x600) with object-fit: contain -> letterboxed
  const letter = computePaintedImageRect({
    boxWidth: 600,
    boxHeight: 600,
    naturalWidth: 1600,
    naturalHeight: 800,
    objectFit: "contain"
  });
  assert.equal(Math.round(letter.renderedWidth), 600);
  assert.equal(Math.round(letter.renderedHeight), 300);
  assert.equal(Math.round(letter.offsetX), 0);
  assert.equal(Math.round(letter.offsetY), 150);

  // Contain with padding & border + top-left object-position
  const padded = computePaintedImageRect({
    boxWidth: 520,
    boxHeight: 520,
    naturalWidth: 800,
    naturalHeight: 400,
    paddingLeft: 10,
    paddingRight: 10,
    paddingTop: 10,
    paddingBottom: 10,
    objectFit: "contain",
    objectPosition: "left top"
  });
  assert.equal(Math.round(padded.renderedWidth), 500);
  assert.equal(Math.round(padded.renderedHeight), 250);
  assert.equal(Math.round(padded.offsetX), 10);
  assert.equal(Math.round(padded.offsetY), 10);

  // Cover marks clipped = true
  const cover = computePaintedImageRect({
    boxWidth: 400,
    boxHeight: 600,
    naturalWidth: 1200,
    naturalHeight: 600,
    objectFit: "cover"
  });
  assert.equal(cover.clipped, true);
  assert.equal(Math.round(cover.renderedHeight), 600);
  assert.equal(Math.round(cover.renderedWidth), 1200);
});

// 15. Balanced Manga Line Wrapping (no 1-word vertical columns or dangling orphans)
await test("wrapTextLinesBalanced produces balanced oval lines without 1-word vertical columns", () => {
  const dialogue = "Cứ như vừa thấy một mặt khác của cậu vậy";
  const lines = wrapTextLinesBalanced(dialogue, 125, 13);
  assert.ok(lines.length >= 2 && lines.length <= 4);
  for (const line of lines) {
    assert.ok(line.includes(" "), `Should not produce awkward 1-word column line: "${line}"`);
  }

  // Fit inside typical manga bubble: must choose readable font 11-32px and balanced multi-word lines
  const fitted = fitTextToBox("Tự dưng trong lòng mình như bật công tắc vậy đấy!", 145, 115);
  assert.equal(fitted.fits, true);
  assert.ok(fitted.fontSize >= 11 && fitted.fontSize <= 32);
  const singleWordLines = fitted.lines.filter((l) => !l.includes(" "));
  assert.ok(singleWordLines.length <= 1, `Too many 1-word lines: ${JSON.stringify(fitted.lines)}`);
});

// 16. Smart Pixel-Aware Inpainting (Bounded Flood-Fill preserves bubble outline & erases 100% interior text)
await test("buildBubbleWipePatch wipes 100% interior text pixels while leaving black bubble border untouched", () => {
  const W = 60, H = 60;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const setPx = (x, y, r, g, b) => {
    const i = (y * W + x) * 4;
    rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = 255;
  };
  // Draw comic panel background (gray 180)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) setPx(x, y, 180, 180, 180);
  // Draw closed speech bubble at x=10..50, y=10..50: 2px black border, white interior
  for (let y = 10; y <= 50; y++) {
    for (let x = 10; x <= 50; x++) {
      const isBorder = x <= 11 || x >= 49 || y <= 11 || y >= 49;
      setPx(x, y, isBorder ? 10 : 252, isBorder ? 10 : 252, isBorder ? 10 : 252);
    }
  }
  // Draw black original text glyph inside bubble at x=24..36, y=24..34
  for (let y = 24; y <= 34; y++) {
    for (let x = 24; x <= 36; x++) {
      setPx(x, y, 12, 12, 12);
    }
  }

  const res = buildBubbleWipePatch({
    srcRgba: rgba,
    patchW: W,
    patchH: H,
    coreLocal: { x0: 16, y0: 16, x1: 44, y1: 44 },
    darkBg: false
  });

  assert.equal(res.enclosed, true, "Closed speech bubble must be detected as enclosed");
  // Interior black text pixel (30, 30) MUST be wiped to near-white with alpha 255
  const textIdx = (30 * W + 30) * 4;
  assert.equal(res.outRgba[textIdx + 3], 255, "Interior text pixel must be 100% wiped");
  assert.ok(res.outRgba[textIdx] >= 245, "Interior text pixel must be filled with bubble white");
  // Outer black speech bubble border pixel (10, 30) MUST remain untouched (alpha 0)
  const borderIdx = (30 * W + 10) * 4;
  assert.equal(res.outRgba[borderIdx + 3], 0, "Speech bubble border outline must stay untouched");

  // Floating text on dark blue artwork -> edge interpolation matches dark blue, not white
  const art = new Uint8ClampedArray(30 * 30 * 4);
  for (let i = 0; i < 30 * 30; i++) {
    art[i * 4] = 20; art[i * 4 + 1] = 35; art[i * 4 + 2] = 70; art[i * 4 + 3] = 255;
  }
  const edgeRes = buildEdgeInterpolatedPatch(art, 30, 30);
  assert.equal(edgeRes.bgHex, "#142346");
});

// 17. Full-Chapter Priority Queue + Scroll Reprioritization + Multi-Key Scaling
await test("Full-chapter queue translates all pages, promotes jumped-to page, and scales concurrency with multi-key", async () => {
  assert.equal(computeAdaptiveConcurrency(1, 2), 2);
  assert.equal(computeAdaptiveConcurrency(2, 2), 4);
  assert.equal(computeAdaptiveConcurrency(4, 2), 4, "Must cap auto multi-key scaling at 4");

  const q = new PriorityConcurrencyQueue({ concurrency: 2 });
  const started = [];
  const tasks = [];

  for (let i = 1; i <= 7; i++) {
    tasks.push(
      q.enqueue({
        id: `page_${i}`,
        priority: i,
        run: async () => {
          started.push(i);
          await new Promise((r) => setTimeout(r, 18));
          return i;
        }
      })
    );
  }

  q.reprioritize("page_7", 0);

  const results = await Promise.all(tasks);
  assert.deepEqual(results, [1, 2, 3, 4, 5, 6, 7], "All 7/7 chapter pages must complete");
  assert.equal(started[2], 7, "Jumped-to page 7 must execute immediately next after pages 1 & 2");
});

// 18. Static IPC safety check (zero bare sendMessage/connect outside runtime-bridge; zero bare port.postMessage in SW)
await test("Zero bare chrome.runtime.sendMessage/connect outside runtime-bridge & safePostMessage enforced in SW", () => {
  const jsFiles = walkFiles(path.join(ROOT, "src"), [".js"]);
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
      assert.equal(matches.length, 1, `Expected only 1 port.postMessage inside safePostMessage, found ${matches.length}`);
    }
  }
});

// 19. Test 1: Service Worker dies mid-chapter at image #6 -> auto-wakeup & complete 21/21 pages
await test("Test 1: SW crash/hibernation at page 7-8 auto-recovers via wake-up PING and completes 21/21 pages", async () => {
  let swDownUntilPings = 0;
  let pingCalls = 0;
  let connectCount = 0;
  const sleepLog = [];

  const mockRuntime = {
    id: "mock-ext-id",
    lastError: null,
    sendMessage: (msg, cb) => {
      if (msg.type === "PING" || msg.type === "KEEP_ALIVE_PING") {
        pingCalls++;
        if (swDownUntilPings > 0) {
          swDownUntilPings--;
          mockRuntime.lastError = { message: "Could not establish connection. Receiving end does not exist." };
          cb(undefined);
          mockRuntime.lastError = null;
          return;
        }
        cb({ ok: true });
        return;
      }
      cb({ ok: true, blocks: [{ box_2d: [10, 10, 90, 90], type: "speech", translated: `Fallback ${msg.pageIndex}` }] });
    },
    connect: () => {
      connectCount++;
      let msgListener = null;
      let discListener = null;
      const port = {
        onMessage: { addListener: (fn) => (msgListener = fn) },
        onDisconnect: { addListener: (fn) => (discListener = fn) },
        disconnect: () => {},
        postMessage: (payload) => {
          const idx = payload.pageIndex;
          if ((idx === 7 || idx === 8) && !payload._injectedFailDone) {
            payload._injectedFailDone = true;
            swDownUntilPings = 2;
            setTimeout(() => {
              mockRuntime.lastError = { message: "Could not establish connection. Receiving end does not exist." };
              discListener?.();
              mockRuntime.lastError = null;
            }, 2);
            return;
          }
          setTimeout(() => {
            const bubble = { box_2d: [10, 10, 90, 90], type: "speech", translated: `Trang ${idx}` };
            msgListener?.({ type: "BUBBLE", bubble });
            msgListener?.({ type: "DONE", ok: true, blocks: [bubble] });
          }, 2);
        }
      };
      return port;
    }
  };

  const bridge = createRuntimeBridge({
    getRuntime: () => mockRuntime,
    wakeupDelays: [5, 10, 15, 20],
    keepAliveIntervalMs: 0,
    sleep: async (ms) => {
      sleepLog.push(ms);
    }
  });

  const q = new PriorityConcurrencyQueue({ concurrency: 2, staggerMs: 1, jobTimeoutMs: 5000 });
  const statuses = new Map();
  const jobs = [];
  for (let i = 1; i <= 21; i++) {
    jobs.push(
      q.enqueue({
        id: `p_${i}`,
        priority: i,
        run: async (signal) => {
          const payload = { pageIndex: i, base64Data: "AAAA" };
          const res = await bridge.streamComicSliceWithRecovery(payload, { signal });
          statuses.set(i, res.blocks[0]?.translated);
          return res;
        }
      })
    );
  }

  await Promise.all(jobs);
  assert.equal(statuses.size, 21, "All 21/21 pages must finish cleanly without stalling at 6/21");
  assert.equal(q.activeCount, 0, "Zero leaked worker slots");
  assert.equal(q.size, 0, "Queue must be completely drained");
  assert.ok(sleepLog.length >= 2, "Auto-wakeup backoff must have fired on SW outage");
  assert.ok(pingCalls >= 21 && connectCount >= 23, "Reconnect attempts must have executed");
});

// 20. Test 2: Port disconnects mid-SSE stream twice -> zero slot leak, watchdog works, automatic non-streaming fallback succeeds
await test("Test 2: Repeated mid-SSE port disconnects fall back to non-streaming sendMessage and never leak slots", async () => {
  let portAttempts = 0;
  let fallbackCalls = 0;
  const statusEvents = [];

  const mockRuntime = {
    id: "mock-ext-id",
    lastError: null,
    sendMessage: (msg, cb) => {
      if (msg.type === "PING") return cb({ ok: true });
      if (msg.type === "TRANSLATE_COMIC_SLICE") {
        fallbackCalls++;
        return cb({
          ok: true,
          blocks: [{ box_2d: [20, 20, 120, 220], type: "speech", translated: "Dự phòng thành công!" }]
        });
      }
      cb({ ok: true });
    },
    connect: () => {
      portAttempts++;
      let discListener = null;
      return {
        onMessage: { addListener: () => {} },
        onDisconnect: { addListener: (fn) => (discListener = fn) },
        disconnect: () => {},
        postMessage: () => {
          setTimeout(() => {
            mockRuntime.lastError = { message: "The message port closed before a response was received." };
            discListener?.();
            mockRuntime.lastError = null;
          }, 3);
        }
      };
    }
  };

  const bridge = createRuntimeBridge({
    getRuntime: () => mockRuntime,
    wakeupDelays: [1, 2, 3, 4],
    keepAliveIntervalMs: 0,
    sleep: async () => {}
  });

  const q = new PriorityConcurrencyQueue({ concurrency: 2, jobTimeoutMs: 5000 });
  const receivedBubbles = [];
  const result = await q.enqueue({
    id: "fallback_img",
    priority: 0,
    run: (signal) =>
      bridge.streamComicSliceWithRecovery(
        { base64Data: "AAAA" },
        {
          signal,
          onStatus: (s) => statusEvents.push(s),
          onBubble: (b) => receivedBubbles.push(b)
        }
      )
  });

  assert.equal(portAttempts, 2, "Must try streaming Port twice before non-streaming fallback");
  assert.equal(fallbackCalls, 1, "Must invoke non-streaming TRANSLATE_COMIC_SLICE on 3rd attempt");
  assert.equal(result.usedFallback, true);
  assert.equal(receivedBubbles[0].translated, "Dự phòng thành công!");
  assert.equal(q.activeCount, 0, "Slot count must return to 0");
  assert.ok(statusEvents.includes("Đang kết nối lại..."));

  // Hard watchdog timeout releases worker slot cleanly!
  const qWatch = new PriorityConcurrencyQueue({ concurrency: 1, jobTimeoutMs: 35 });
  const pHang = qWatch.enqueue({
    id: "hang_task",
    priority: 0,
    run: () => new Promise(() => {})
  });
  await assert.rejects(pHang, (err) => err.code === "JOB_TIMEOUT");
  assert.equal(qWatch.activeCount, 0, "Watchdog timeout must release slot cleanly");
  const afterHang = await qWatch.enqueue({ id: "next_ok", priority: 0, run: async () => "alive" });
  assert.equal(afterHang, "alive", "Queue must keep running after a watchdog timeout");

  // Chunk idle watchdog (18s default, tested at 30ms) aborts stalled SSE stream cleanly!
  await assert.rejects(
    () =>
      streamComicImageWithPool(new GeminiKeyPool(["AQ.DEMO"]), {
        model: "gemini-3.5-flash-lite",
        base64Data: "AAAA",
        chunkIdleTimeoutMs: 30,
        timeoutMs: 1000,
        fetchImpl: async () => ({
          ok: true,
          body: {
            getReader: () => ({
              read: () => new Promise(() => {}), // stalled mid-stream
              cancel: async () => {},
              releaseLock: () => {}
            })
          }
        })
      }),
    (err) => err.code === "CHUNK_IDLE_TIMEOUT"
  );
});

// 21. Test 3: 21-image queue + interleaved HTTP 429 errors + Auto-Sweep completes all 21/21
await test("Test 3: 21-image queue with interleaved HTTP 429 errors & Auto-Sweep finishes 21/21 with 0 stuck tasks", async () => {
  const pool = new GeminiKeyPool(["key-1", "key-2"], {
    baseBackoffMs: 5,
    maxBackoffMs: 15,
    random: () => 0.5,
    sleep: async () => {}
  });

  const pageState = new Map();
  let autoSwept = false;
  let idleResolve;
  const allDonePromise = new Promise((r) => (idleResolve = r));

  const q = new PriorityConcurrencyQueue({
    concurrency: 2,
    staggerMs: 1,
    jobTimeoutMs: 3000,
    onIdle: () => {
      const failed = [...pageState.entries()].filter(([, s]) => s === "error").map(([id]) => id);
      if (failed.length > 0 && !autoSwept) {
        autoSwept = true;
        q.setConcurrency(1);
        for (const pageNum of failed) {
          enqueuePage(pageNum, true);
        }
        return;
      }
      idleResolve();
    }
  });

  function enqueuePage(pageNum, isSweep = false) {
    pageState.set(pageNum, "queued");
    q.enqueue({
      id: `ch_${pageNum}`,
      priority: pageNum,
      run: async () => {
        pageState.set(pageNum, "processing");
        try {
          await pool.execute(async (key, attempt) => {
            if (!isSweep && pageNum % 6 === 0 && attempt === 1) {
              throw Object.assign(new Error("HTTP 429 Too Many Requests"), { status: 429 });
            }
            if (!isSweep && pageNum === 15) {
              throw new Error("Transient fetch hiccup");
            }
            return `${key}:ok`;
          });
          pageState.set(pageNum, "done");
        } catch {
          pageState.set(pageNum, "error");
        }
      }
    }).catch(() => {});
  }

  for (let i = 1; i <= 21; i++) enqueuePage(i, false);
  await allDonePromise;

  assert.equal(autoSwept, true, "Auto-Sweep must trigger for page 15 transient failure");
  assert.equal(q.activeCount, 0);
  assert.equal(q.size, 0);
  const doneCount = [...pageState.values()].filter((s) => s === "done").length;
  assert.equal(doneCount, 21, `Expected 21/21 pages done, got ${doneCount}`);
});

// 22. Test 4: Extension context invalidated stops retry immediately with clear F5 message
await test("Test 4: Extension context invalidated halts retries immediately and surfaces F5 message", async () => {
  let sendCalls = 0;
  let sleepCalls = 0;
  const mockRuntime = {
    id: "mock-ext-id",
    lastError: null,
    sendMessage: (_msg, cb) => {
      sendCalls++;
      mockRuntime.lastError = { message: "Extension context invalidated." };
      cb(undefined);
      mockRuntime.lastError = null;
    },
    connect: () => {
      throw new Error("Extension context invalidated.");
    }
  };

  const bridge = createRuntimeBridge({
    getRuntime: () => mockRuntime,
    wakeupDelays: [10, 20, 30, 40],
    keepAliveIntervalMs: 0,
    sleep: async () => {
      sleepCalls++;
    }
  });

  await assert.rejects(
    () => bridge.streamComicSliceWithRecovery({ base64Data: "AAAA" }),
    (err) => err.code === "CONTEXT_INVALIDATED" && err.message === CONTEXT_INVALIDATED_MESSAGE
  );
  assert.equal(sendCalls, 1, "Must stop immediately on first context invalidated error (zero retries)");
  assert.equal(sleepCalls, 0, "Must never sleep/backoff on context invalidated");
  assert.equal(bridge.isContextInvalidated(), true);
});

console.log(`\nALL ${passed} TESTS PASSED!\n`);
