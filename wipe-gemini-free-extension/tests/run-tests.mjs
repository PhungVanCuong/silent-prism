import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  TARGET_LANGUAGES,
  COMIC_STYLE_PRESETS,
  WEB_STYLE_PRESETS,
  SUPPORTED_PLATFORMS,
  getEffectiveModel
} from "../src/shared/constants.js";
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
  fitTextToBox,
  pickReadableTextColor,
  computeMedianColor,
  defaultMeasureText
} from "../src/shared/typesetting.js";
import { PriorityConcurrencyQueue } from "../src/shared/queue.js";
import { buildTextBatches, RollingContextBuffer } from "../src/shared/batching.js";
import { GeminiKeyPool, parseRetryAfterMs } from "../src/shared/key-pool.js";
import {
  buildComicVisionPrompt,
  buildTextBatchPrompt,
  translateComicImageWithPool,
  translateTextBatchWithPool
} from "../src/shared/gemini-client.js";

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
await test("Constants provide 100+ target languages, presets, and 16 platforms", () => {
  assert.ok(TARGET_LANGUAGES.length >= 100, `Expected >=100 target languages, got ${TARGET_LANGUAGES.length}`);
  assert.equal(new Set(TARGET_LANGUAGES.map((l) => l.code)).size, TARGET_LANGUAGES.length);
  assert.ok(COMIC_STYLE_PRESETS.length >= 5);
  assert.ok(WEB_STYLE_PRESETS.length >= 4);
  assert.equal(SUPPORTED_PLATFORMS.length, 16);
  assert.equal(getEffectiveModel({ model: "custom", customModel: "gemini-2.5-pro" }), "gemini-2.5-pro");
  assert.equal(getEffectiveModel({ model: "gemini-2.5-flash" }), "gemini-2.5-flash");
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

// 10. Gemini Client integration with x-goog-api-key header
await test("Gemini client sends x-goog-api-key header and parses Vision & Text batch responses", async () => {
  const seenRequests = [];
  const mockFetch = async (url, init) => {
    seenRequests.push({ url, headers: init.headers, body: JSON.parse(init.body) });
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
    return {
      ok: true,
      json: async () => ({
        candidates: [
          { content: { parts: [{ text: JSON.stringify([{ id: 0, translated: "Xin chào thế giới" }]) }] } }
        ]
      })
    };
  };

  const pool = new GeminiKeyPool(["TEST_PLACEHOLDER_KEY"]);
  const visionPrompt = buildComicVisionPrompt({
    targetLang: "vi",
    comicStyle: "manhua",
    seriesProfile: { title: "Demo", characters: [{ name: "Lâm Phong", pronoun: "ta/ngươi" }] },
    contextText: '1. "Who?" -> "Ai đó?"'
  });
  assert.ok(visionPrompt.includes("Lâm Phong") && visionPrompt.includes("ta/ngươi"));
  assert.ok(buildTextBatchPrompt({ texts: ["Hi"], pageTitle: "Docs" }).includes("Docs"));

  const blocks = await translateComicImageWithPool(pool, {
    model: "gemini-2.5-flash",
    base64Data: "AAAA",
    mimeType: "image/jpeg",
    targetLang: "vi",
    fetchImpl: mockFetch
  });
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].translated, "Chạy mau!");
  assert.equal(seenRequests[0].headers["x-goog-api-key"], "TEST_PLACEHOLDER_KEY");
  assert.ok(!seenRequests[0].url.includes("TEST_PLACEHOLDER_KEY"), "Key must NOT be in URL query string");

  const texts = await translateTextBatchWithPool(pool, {
    model: "gemini-2.5-flash-lite",
    texts: ["Hello world"],
    targetLang: "vi",
    fetchImpl: mockFetch
  });
  assert.deepEqual(texts, ["Xin chào thế giới"]);
  assert.ok(seenRequests[1].url.includes("gemini-2.5-flash-lite:generateContent"));
});

console.log(`\nALL ${passed} TESTS PASSED!\n`);
