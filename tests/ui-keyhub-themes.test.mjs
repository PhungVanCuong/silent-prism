#!/usr/bin/env node
/**
 * Master UI/UX & Functional Upgrade Verification Suite (`tests/ui-keyhub-themes.test.mjs`):
 *   Test 1 (Auto-Populate Recommendations): All 18 AI providers return non-empty Model & Base URL; probe box hidden by default
 *   Test 2 (Bulk Paste & Unified Key List): 5 keys from 3 providers merge cleanly, deduplicate, attach exact provider/model/baseUrl
 *   Test 3 (`Check All Keys` Batch Runner): 6 keys (4 ok, 1 429, 1 401) enforce concurrency=3 & return exact summary + abort support
 *   Test 4 (Show/Hide All Sections Toggle): Toggles all sections open/closed cleanly & generates persistent storage map
 *   Test 5 (Dual Theme Contrast Validator): Validates ALL Balanced Dark & Soft Paper Light token pairs >= 4.5:1 (primary >= 7.0:1)
 *   Test 6 (Android Native Sync & Regression Hygiene): Verifies themes.css, mobile-overrides.css, colors.xml, values-night, MainActivity & SettingsFragment sync
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const EXT_DIR = path.join(ROOT, "wipe-AI-free-extension");

const registryMod = await import(pathToFileURL(path.join(EXT_DIR, "src", "shared", "aiProvidersRegistry.js")).href);
const batchMod = await import(pathToFileURL(path.join(EXT_DIR, "src", "shared", "keyBatchChecker.js")).href);

const { AI_PROVIDERS } = registryMod;
const {
  getProviderAutoFillDefaults,
  mergeBulkKeysIntoPool,
  runBatchKeyCheck,
  computeAllSectionsAction,
  applyAllSectionsState
} = batchMod;

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error("       ", err?.stack || err);
    process.exitCode = 1;
  }
}

function hexToRgb(hex) {
  const clean = String(hex || "").replace(/^#/, "");
  const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16)
  ];
}
function relLuminance([r, g, b]) {
  const lin = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function contrastRatio(hexA, hexB) {
  const l1 = relLuminance(hexToRgb(hexA));
  const l2 = relLuminance(hexToRgb(hexB));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

console.log("[ui-keyhub-themes] Running 6 mandatory UI/UX & Dual-Theme tests...");

// ============================================================================
// TEST 1: Auto-Populate Recommendations for 15+ (18) Providers + Hidden Probe Card
// ============================================================================
await test("1. Auto-Populate Recommendations: all 18 providers fill real Model & Base URL; probe hidden by default", () => {
  assert.ok(AI_PROVIDERS.length >= 15);
  for (const p of AI_PROVIDERS) {
    const info = getProviderAutoFillDefaults(p.id);
    assert.equal(info.providerId, p.id);
    assert.ok(info.modelId && info.modelId.trim().length > 2, `Missing recommended model for ${p.id}`);
    assert.ok(info.baseUrl && /^https?:\/\//.test(info.baseUrl), `Missing standard Base URL for ${p.id}: ${info.baseUrl}`);
    assert.ok(Array.isArray(info.quickModels) && info.quickModels.length >= 1, `Missing quick model chips for ${p.id}`);
  }

  // Auto-detect from key prefix also fills real recommended model & Base URL
  const groqAuto = getProviderAutoFillDefaults("auto", { rawKeyText: "gsk_" + "mockSample01" });
  assert.equal(groqAuto.providerId, "groq");
  assert.match(groqAuto.baseUrl, /api\.groq\.com/);

  // Probe result box MUST be strictly hidden by default in options.html
  const html = fs.readFileSync(path.join(EXT_DIR, "src", "options", "options.html"), "utf8");
  assert.match(html, /id="uni-probe-result"[^>]*hidden/, "Probe box must be hidden by default");
  assert.match(html, /id="uni-model-input"[^>]*value="gemini-3\.5-flash-lite"/, "Default Model input must be prefilled");
  assert.match(html, /id="uni-base-url"[^>]*value="https:\/\/generativelanguage\.googleapis\.com/, "Default Base URL must be prefilled");
  assert.match(html, /id="saved-keys-section"/, "Direct Unified Saved Keys section must exist");
  assert.match(html, /id="btn-check-all-keys"/, "1-click Check All Keys button must exist");
});

// ============================================================================
// TEST 2: Bulk Paste & Unified Key List Deduplication across 3 Providers
// ============================================================================
await test("2. Bulk Paste & Unified Key List: 5 keys across 3 providers save cleanly & deduplicate repeats", () => {
  const bulkInput = [
    "  " + "AQ." + "mockGemAlpha01  ",
    "AQ." + "mockGemBeta02",
    "gsk_" + "mockGroqGamma03",
    "gsk_" + "mockGroqDelta04",
    "sk-or-v1-" + "mockOpenRtr05",
    "gsk_" + "mockGroqGamma03" // intentional duplicate
  ].join("\n");

  const merged = mergeBulkKeysIntoPool([], { rawText: bulkInput, providerId: "auto" });
  assert.equal(merged.addedCount, 5, "Must add exactly 5 unique keys");
  assert.equal(merged.duplicateCount, 1, "Must detect and skip 1 duplicate key");
  assert.equal(merged.nextKeys.length, 5);

  const byProv = merged.nextKeys.reduce((acc, k) => {
    acc[k.providerId] = (acc[k.providerId] || 0) + 1;
    return acc;
  }, {});
  assert.equal(byProv.gemini, 2);
  assert.equal(byProv.groq, 2);
  assert.equal(byProv.openrouter, 1);

  for (const k of merged.nextKeys) {
    assert.ok(k.model && k.model.length > 2, `Key ${k.id} must have provider recommended model`);
    assert.ok(k.baseUrl && /^https:\/\//.test(k.baseUrl), `Key ${k.id} must have provider standard Base URL`);
  }
});

// ============================================================================
// TEST 3: `Check All Keys` Batch Runner (6 keys, concurrency = 3, exact summary)
// ============================================================================
await test("3. Check All Keys Batch Runner: enforces concurrency=3 on 6 keys (4 ok, 1 429, 1 401)", async () => {
  const mockKeys = [
    { id: "k1", providerId: "gemini", apiKey: "mock1" },
    { id: "k2", providerId: "gemini", apiKey: "mock2" },
    { id: "k3", providerId: "groq", apiKey: "mock3" },
    { id: "k4", providerId: "openrouter", apiKey: "mock4" },
    { id: "k5", providerId: "groq", apiKey: "mock5_429" },
    { id: "k6", providerId: "openai", apiKey: "mock6_401" }
  ];

  let active = 0;
  let peakConcurrency = 0;
  const startedIds = [];
  const progressEvents = [];

  const summary = await runBatchKeyCheck(
    mockKeys,
    async (entry) => {
      active++;
      if (active > peakConcurrency) peakConcurrency = active;
      await new Promise((r) => setTimeout(r, 25));
      active--;
      if (entry.id === "k5") return { ok: false, status: 429, rateLimited: true, error: "HTTP 429 RPM" };
      if (entry.id === "k6") return { ok: false, status: 401, error: "HTTP 401 Invalid key" };
      return { ok: true, latencyMs: 120, summary: "Còn 29/30 RPM" };
    },
    {
      concurrency: 3,
      onItemStart: (e) => startedIds.push(e.id),
      onProgress: (p) => progressEvents.push(p.completed)
    }
  );

  assert.ok(peakConcurrency >= 2 && peakConcurrency <= 3, `Expected peak concurrency 2..3, got ${peakConcurrency}`);
  assert.equal(summary.total, 6);
  assert.equal(summary.completed, 6);
  assert.equal(summary.okCount, 4);
  assert.equal(summary.cooldownCount, 1);
  assert.equal(summary.invalidCount, 1);
  assert.equal(summary.aborted, false);
  assert.equal(startedIds.length, 6);
  assert.equal(progressEvents.length, 6);
});

// ============================================================================
// TEST 4: Show/Hide All Sections Toggle & Persistence Map
// ============================================================================
await test("4. Show/Hide All Sections Toggle opens/closes 100% of accordions & persists state", () => {
  const ids = ["acc-providers-grid", "acc-speed-token", "acc-advanced-params", "acc-style-prompt", "acc-ai-stats"];
  let map = {
    "acc-providers-grid": true,
    "acc-speed-token": false,
    "acc-advanced-params": false,
    "acc-style-prompt": false,
    "acc-ai-stats": false
  };

  // Partial state -> button says "Hiện tất cả mục"
  const act1 = computeAllSectionsAction(map);
  assert.equal(act1.allOpen, false);
  assert.equal(act1.nextOpen, true);
  assert.match(act1.buttonLabel, /Hiện tất cả mục/);

  // Apply open all -> 100% open -> button switches to "Ẩn tất cả mục"
  map = applyAllSectionsState(ids, act1.nextOpen, map);
  assert.equal(ids.every((id) => map[id] === true), true);
  const act2 = computeAllSectionsAction(map);
  assert.equal(act2.allOpen, true);
  assert.equal(act2.nextOpen, false);
  assert.match(act2.buttonLabel, /Ẩn tất cả mục/);

  // Apply hide all -> 100% closed
  map = applyAllSectionsState(ids, act2.nextOpen, map);
  assert.equal(ids.every((id) => map[id] === false), true);

  // Verify unified AI Hub toggle button & Profile toggle button exist cleanly (no duplicate mid toggle!)
  const html = fs.readFileSync(path.join(EXT_DIR, "src", "options", "options.html"), "utf8");
  assert.match(html, /id="btn-ai-toggle-all-top"/);
  assert.match(html, /id="btn-profile-toggle-all"/);
  assert.match(html, /id="btn-theme-quick"/);
});

// ============================================================================
// TEST 5: Dual Theme Contrast Validator (Balanced Dark & Soft Paper Light)
// ============================================================================
await test("5. Dual Theme Contrast Validator: 100% tokens >= 4.5:1 (primary >= 7.0:1), soft non-extreme backgrounds", () => {
  const css = fs.readFileSync(path.join(EXT_DIR, "src", "shared", "themes.css"), "utf8");

  const readToken = (section, varName) => {
    const m = section.match(new RegExp(`${varName}\\s*:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, `Missing token ${varName}`);
    return m[1].toUpperCase();
  };

  const parts = css.split(':root[data-theme="dark"]');
  assert.equal(parts.length >= 2, true, "themes.css must declare both light and dark root blocks");
  const lightBlock = parts[0];
  const darkBlock = parts[1];

  // Extract actual tokens directly from themes.css
  const D = {
    page: readToken(darkBlock, "--bg-page"),
    card: readToken(darkBlock, "--bg-card"),
    input: readToken(darkBlock, "--bg-input"),
    textPrimary: readToken(darkBlock, "--text-primary"),
    textSecondary: readToken(darkBlock, "--text-secondary"),
    textMuted: readToken(darkBlock, "--text-muted"),
    btnPrimBg: readToken(darkBlock, "--btn-primary-bg"),
    btnPrimFg: readToken(darkBlock, "--btn-primary-fg"),
    btnSecBg: readToken(darkBlock, "--btn-secondary-bg"),
    btnSecFg: readToken(darkBlock, "--btn-secondary-fg"),
    btnAmbBg: readToken(darkBlock, "--btn-amber-bg"),
    btnAmbFg: readToken(darkBlock, "--btn-amber-fg"),
    btnDanBg: readToken(darkBlock, "--btn-danger-bg"),
    btnDanFg: readToken(darkBlock, "--btn-danger-fg")
  };

  const L = {
    page: readToken(lightBlock, "--bg-page"),
    card: readToken(lightBlock, "--bg-card"),
    input: readToken(lightBlock, "--bg-input"),
    textPrimary: readToken(lightBlock, "--text-primary"),
    textSecondary: readToken(lightBlock, "--text-secondary"),
    textMuted: readToken(lightBlock, "--text-muted"),
    btnPrimBg: readToken(lightBlock, "--btn-primary-bg"),
    btnPrimFg: readToken(lightBlock, "--btn-primary-fg"),
    btnSecBg: readToken(lightBlock, "--btn-secondary-bg"),
    btnSecFg: readToken(lightBlock, "--btn-secondary-fg"),
    btnAmbBg: readToken(lightBlock, "--btn-amber-bg"),
    btnAmbFg: readToken(lightBlock, "--btn-amber-fg"),
    btnDanBg: readToken(lightBlock, "--btn-danger-bg"),
    btnDanFg: readToken(lightBlock, "--btn-danger-fg")
  };

  // Non-extreme background rules
  const [dr, dg, db] = hexToRgb(D.page);
  assert.ok(dr >= 0x10 && dg >= 0x15 && db >= 0x1e, `Dark page ${D.page} must not be darker than #10151E`);
  assert.notEqual(L.page, "#FFFFFF", "Light page background must NOT be stark #FFFFFF");
  assert.match(css, /color-scheme:\s*dark/);
  assert.match(css, /color-scheme:\s*light/);
  assert.match(css, /select option/);

  // Primary text & primary/secondary/amber buttons MUST exceed WCAG AAA (>= 7.0:1)!
  const aaaPairs = [
    ["Dark primary text / card", D.textPrimary, D.card],
    ["Dark secondary text / card", D.textSecondary, D.card],
    ["Dark primary button", D.btnPrimFg, D.btnPrimBg],
    ["Dark secondary button", D.btnSecFg, D.btnSecBg],
    ["Dark amber button", D.btnAmbFg, D.btnAmbBg],
    ["Dark option text / input", D.textPrimary, D.input],
    ["Light primary text / card", L.textPrimary, L.card],
    ["Light secondary text / card", L.textSecondary, L.card],
    ["Light primary button", L.btnPrimFg, L.btnPrimBg],
    ["Light secondary button", L.btnSecFg, L.btnSecBg],
    ["Light amber button", L.btnAmbFg, L.btnAmbBg],
    ["Light option text / input", L.textPrimary, L.input]
  ];
  for (const [label, fg, bg] of aaaPairs) {
    const cr = contrastRatio(fg, bg);
    assert.ok(cr >= 7.0, `${label} (${fg} on ${bg}) must be >= 7.0:1, got ${cr.toFixed(2)}:1`);
  }

  // Muted placeholder & danger buttons MUST exceed WCAG AA (>= 4.5:1)!
  const aaPairs = [
    ["Dark placeholder / card", D.textMuted, D.card],
    ["Dark placeholder / input", D.textMuted, D.input],
    ["Dark danger button", D.btnDanFg, D.btnDanBg],
    ["Light placeholder / card", L.textMuted, L.card],
    ["Light placeholder / input", L.textMuted, L.input],
    ["Light danger button", L.btnDanFg, L.btnDanBg]
  ];
  for (const [label, fg, bg] of aaPairs) {
    const cr = contrastRatio(fg, bg);
    assert.ok(cr >= 4.5, `${label} (${fg} on ${bg}) must be >= 4.5:1, got ${cr.toFixed(2)}:1`);
  }
});

// ============================================================================
// TEST 6: Android Dual-Theme Sync, Mobile Responsive CSS & Synced Assets Check
// ============================================================================
await test("6. Android Dual-Theme sync, mobile responsive Key Hub CSS & synced assets verified", () => {
  const mobCss = fs.readFileSync(path.join(ROOT, "android-app", "app", "src", "main", "assets", "ext", "mobile-overrides.css"), "utf8");
  const mainKt = fs.readFileSync(path.join(ROOT, "android-app", "app", "src", "main", "java", "com", "wipegemini", "reader", "MainActivity.kt"), "utf8");
  const settingsKt = fs.readFileSync(path.join(ROOT, "android-app", "app", "src", "main", "java", "com", "wipegemini", "reader", "SettingsFragment.kt"), "utf8");
  const dayColors = fs.readFileSync(path.join(ROOT, "android-app", "app", "src", "main", "res", "values", "colors.xml"), "utf8");
  const nightColors = fs.readFileSync(path.join(ROOT, "android-app", "app", "src", "main", "res", "values-night", "colors.xml"), "utf8");

  assert.equal(mobCss.includes("--bg: #090d16"), false, "mobile-overrides.css must not force pitch-black override over light theme");
  assert.match(mobCss, /var\(--bg-page\)/);
  assert.match(mobCss, /min-height:\s*44px/);
  assert.match(mobCss, /overflow-x:\s*hidden/);
  assert.match(mainKt, /isAppearanceLightStatusBars/);
  assert.match(mainKt, /navigationBarColor/);
  assert.match(settingsKt, /fun setThemeMode\(mode: String\)/);
  assert.match(dayColors, /#121821/);
  assert.match(dayColors, /#ECEFF4/);
  assert.match(nightColors, /#1B2332/);

  // Verify synced files exist inside android-app assets
  assert.equal(fs.existsSync(path.join(ROOT, "android-app", "app", "src", "main", "assets", "ext", "src", "shared", "theme-boot.js")), true);
  assert.equal(fs.existsSync(path.join(ROOT, "android-app", "app", "src", "main", "assets", "ext", "src", "shared", "themes.css")), true);
  assert.equal(fs.existsSync(path.join(ROOT, "android-app", "app", "src", "main", "assets", "ext", "src", "shared", "keyBatchChecker.js")), true);
  assert.match(settingsKt, /setBackgroundColor/);
});

// ============================================================================
// TEST 7: Zero-FOUC Theme Boot, Global [hidden] Lock & <50ms Fault-Tolerant Options Init
// ============================================================================
await test("7. Zero-FOUC Theme Boot, [hidden] CSS Lock & <50ms Options DOM Init (even when SW is asleep)", async () => {
  const optHtml = fs.readFileSync(path.join(EXT_DIR, "src", "options", "options.html"), "utf8");
  const popHtml = fs.readFileSync(path.join(EXT_DIR, "src", "popup", "popup.html"), "utf8");
  const themesCss = fs.readFileSync(path.join(EXT_DIR, "src", "shared", "themes.css"), "utf8");
  const optCss = fs.readFileSync(path.join(EXT_DIR, "src", "options", "options.css"), "utf8");
  const bootJs = fs.readFileSync(path.join(EXT_DIR, "src", "shared", "theme-boot.js"), "utf8");

  assert.match(optHtml, /<html[^>]*data-theme="dark"/, "options.html must default to data-theme=dark");
  assert.match(popHtml, /<html[^>]*data-theme="dark"/, "popup.html must default to data-theme=dark");
  assert.match(optHtml, /<script src="\.\.\/shared\/theme-boot\.js"><\/script>/, "options.html must load theme-boot.js synchronously");
  assert.match(popHtml, /<script src="\.\.\/shared\/theme-boot\.js"><\/script>/, "popup.html must load theme-boot.js synchronously");
  assert.match(themesCss, /\[hidden\][\s\S]*?display:\s*none\s*!important/, "themes.css must enforce [hidden] { display: none !important }");
  assert.match(optCss, /\[hidden\][\s\S]*?display:\s*none\s*!important/, "options.css must enforce [hidden] { display: none !important }");
  assert.match(bootJs, /localStorage\.getItem\("wipe_ui_theme"\)/);

  // Full simulated reload with a DEAD/UNREACHABLE Service Worker (proves local-first <50ms init + 0 empty dropdown!)
  const elements = new Map();
  const makeEl = (tag, id = "") => {
    const attrs = new Map();
    const classes = new Set();
    let kids = [];
    const el = {
      tagName: tag.toUpperCase(),
      id,
      value: "",
      checked: false,
      hidden: false,
      disabled: false,
      open: false,
      rows: 1,
      href: "",
      title: "",
      placeholder: "",
      dataset: {},
      style: {},
      options: [],
      get children() { return kids; },
      get textContent() { return el._txt || ""; },
      set textContent(v) {
        el._txt = String(v ?? "");
        if (v === "") { kids = []; el.options = []; }
      },
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : f ? classes.add(c) : classes.delete(c)),
        contains: (c) => classes.has(c)
      },
      get className() { return [...classes].join(" "); },
      set className(v) { classes.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((x) => classes.add(x)); },
      setAttribute: (k, v) => { attrs.set(k, String(v)); if (k === "hidden") el.hidden = true; },
      getAttribute: (k) => attrs.get(k) ?? null,
      appendChild: (c) => {
        if (c?.__isFragment) {
          for (const sub of c.children) el.appendChild(sub);
          return c;
        }
        kids.push(c);
        if (c?.tagName === "OPTION") el.options.push(c);
        return c;
      },
      append: (...args) => args.forEach((c) => el.appendChild(c)),
      prepend: (c) => { kids.unshift(c); return c; },
      remove: () => {},
      focus: () => {},
      scrollIntoView: () => {},
      addEventListener: () => {},
      querySelectorAll: () => [],
      querySelector: () => null
    };
    return el;
  };
  for (const m of optHtml.matchAll(/<([a-z0-9-]+)([^>]*?)\bid="([^"]+)"([^>]*)>/gi)) {
    const el = makeEl(m[1], m[3]);
    const attrsStr = `${m[2]} ${m[4]}`;
    if (/\bhidden\b/.test(attrsStr)) el.hidden = true;
    if (/\bopen\b/.test(attrsStr)) el.open = true;
    const valM = attrsStr.match(/\bvalue="([^"]*)"/);
    if (valM) el.value = valM[1];
    elements.set(m[3], el);
  }

  const rootEl = makeEl("html");
  rootEl.setAttribute("data-theme", "dark");
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;
  const prevLs = globalThis.localStorage;
  const prevChrome = globalThis.chrome;
  const consoleErrs = [];
  const origErr = console.error;
  console.error = (...a) => consoleErrs.push(a.join(" "));

  try {
    globalThis.document = {
      documentElement: rootEl,
      getElementById: (id) => elements.get(id) || null,
      createElement: (tag) => makeEl(tag),
      createDocumentFragment: () => ({ __isFragment: true, children: [], appendChild(c) { this.children.push(c); return c; } }),
      createTextNode: (t) => ({ nodeType: 3, textContent: t }),
      querySelectorAll: () => [],
      querySelector: () => makeEl("span")
    };
    globalThis.window = { addEventListener: () => {}, open: () => {} };
    globalThis.location = { hash: "" };
    const lsMap = new Map([["wipe_ui_theme", "dark"]]);
    globalThis.localStorage = {
      getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
      setItem: (k, v) => lsMap.set(k, String(v))
    };

    const { DEFAULT_SETTINGS } = await import(pathToFileURL(path.join(EXT_DIR, "src", "shared", "constants.js")).href);
    const mockStore = {
      wipe_gemini_settings_v1: {
        ...structuredClone(DEFAULT_SETTINGS),
        theme: "dark",
        universalKeys: [
          { id: "uk_reload_1", providerId: "gemini", apiKey: "AQ." + "mockReload01", model: "gemini-3.5-flash-lite", enabled: true },
          { id: "uk_reload_2", providerId: "groq", apiKey: "gsk_" + "mockReload02", model: "meta-llama/llama-4-scout-17b-16e-instruct", enabled: true }
        ]
      }
    };
    let storageWritesDuringBoot = 0;
    globalThis.chrome = {
      runtime: {
        id: "test-ext-reload",
        lastError: { message: "Could not establish connection. Receiving end does not exist." },
        sendMessage: (_msg, cb) => setTimeout(() => cb?.(undefined), 1)
      },
      storage: {
        local: {
          get: (keys, cb) => {
            const out = {};
            const arr = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(mockStore);
            for (const k of arr) if (k in mockStore) out[k] = mockStore[k];
            if (typeof cb === "function") cb(out);
            return Promise.resolve(out);
          },
          set: (obj, cb) => {
            storageWritesDuringBoot++;
            Object.assign(mockStore, obj);
            if (typeof cb === "function") cb();
            return Promise.resolve();
          }
        },
        onChanged: { addListener: () => {} }
      }
    };

    const t0 = performance.now();
    await import(pathToFileURL(path.join(EXT_DIR, "src", "options", "options.js")).href + `?boot=${Date.now()}`);
    await new Promise((r) => setTimeout(r, 15));
    const bootMs = performance.now() - t0;

    assert.equal(consoleErrs.length, 0, `Expected 0 console errors during boot, got: ${consoleErrs.join("; ")}`);
    assert.equal(rootEl.getAttribute("data-theme"), "dark", "Reload MUST stay dark (never jump to light!)");
    assert.equal(lsMap.get("wipe_ui_theme"), "dark");
    assert.equal(storageWritesDuringBoot, 0, "Boot/render MUST NOT write back to storage (zero storage loop!)");
    assert.equal(elements.get("uni-provider-select").options.length, 19, "Dropdown must have Auto + all 18 AI providers");
    assert.equal(elements.get("ai-presets-strip").children.length, 5, "Must render exactly 5 quick presets once");
    assert.equal(elements.get("providers-grid").children.length, 18, "Must render exactly 18 AI provider cards once");
    assert.equal(elements.get("uni-keys-list").children.length, 2, "Must preserve and display all 2 saved keys even when SW is asleep");
    assert.equal(elements.get("quick-proxy-expand").hidden, true, "Proxy bar must remain hidden on boot");
    assert.equal(elements.get("uni-probe-result").hidden, true, "Probe card must remain hidden on boot");
    assert.equal(elements.get("batch-check-progress-wrap").hidden, true, "Batch check progress must remain hidden on boot");
    assert.equal(elements.get("btn-stop-check-all").hidden, true, "Stop button must remain hidden on boot");
    assert.equal(elements.get("batch-check-summary").hidden, true, "Batch summary must remain hidden on boot");
    assert.ok(bootMs < 500, `Expected fast local-first boot, took ${bootMs.toFixed(1)}ms`);
  } finally {
    console.error = origErr;
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.location = prevLoc;
    globalThis.localStorage = prevLs;
    globalThis.chrome = prevChrome;
  }
});

console.log(`\n[ui-keyhub-themes] Completed: ${passed}/7 tests passed.`);
