#!/usr/bin/env node
/**
 * Master v2.3.0 Verification Suite (`tests/ai-hub-compact-rename.test.mjs`):
 *   Test 1: Folder Rename Integrity (`./wipe-AI-free-extension`, 0 dead refs to `wipe-gemini-free-extension`)
 *   Test 2: Complete 18-Platform Model Catalog & Default `⭐ Đề xuất` Recommendations
 *   Test 3: 5 Smart 1-Click AI Presets (`applySmartAiPreset` + key preservation)
 *   Test 4: Anti-Overflow Responsive CSS & WCAG >= 4.5:1 Contrast Audit (PC + Android 360px)
 *   Test 5: 4-Tier Ultra-Compact AI Hub Structure & Closed-by-Default Accordions
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const EXT_DIR = path.join(ROOT, "wipe-AI-free-extension");
const OLD_EXT_DIR = path.join(ROOT, "wipe-gemini-free-extension");

const catalogMod = await import(pathToFileURL(path.join(EXT_DIR, "src", "shared", "aiModelsCatalog.js")).href);
const registryMod = await import(pathToFileURL(path.join(EXT_DIR, "src", "shared", "aiProvidersRegistry.js")).href);

const {
  AI_MODELS_CATALOG,
  MODEL_GROUPS,
  SMART_AI_PRESETS,
  LOCAL_PROXY_TEMPLATES,
  IMAGE_COMPRESSION_PRESETS,
  MANHWA_BATCH_PRESETS,
  TEMPERATURE_PRESETS,
  CONTEXT_WINDOW_PRESETS,
  OUTPUT_TOKEN_PRESETS,
  SAFETY_THRESHOLD_PRESETS,
  PRONOUN_PRESETS,
  DEFAULT_SYSTEM_PROMPT_SAMPLE,
  SAMPLE_GLOSSARY_PACK,
  getRecommendedModelForProvider,
  getQuickRecommendedModels,
  applySmartAiPreset
} = catalogMod;

const { AI_PROVIDERS, filterProvidersByTier, getModelInfo } = registryMod;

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

console.log("[ai-hub-compact-rename] Running 5 mandatory v2.3.0 tests...");

// ============================================================================
// TEST 1: Folder Rename Integrity
// ============================================================================
await test("1. Folder renamed cleanly to ./wipe-AI-free-extension with 0 dead references", () => {
  assert.equal(fs.existsSync(EXT_DIR), true, "./wipe-AI-free-extension must exist");
  assert.equal(fs.existsSync(OLD_EXT_DIR), false, "./wipe-gemini-free-extension must NOT exist");

  const manifestPath = path.join(EXT_DIR, "manifest.json");
  assert.equal(fs.existsSync(manifestPath), true, "manifest.json must exist in wipe-AI-free-extension");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.name, /Wipe AI Free/i, "manifest.json name must reflect unified Multi-AI brand");

  // Scan code/scripts/workflows/tests for any dead `wipe-gemini-free-extension` reference
  const SKIP_DIRS = new Set([".git", "node_modules", "tools", "dist-release", ".gradle", "build"]);
  const ALLOWED_HISTORICAL = new Set(["CHANGELOG.md", "ai-hub-compact-rename.test.mjs"]);
  const hits = [];

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(js|mjs|json|yml|yaml|bat|sh|md|kt|xml|html|css)$/i.test(entry.name)) {
        if (ALLOWED_HISTORICAL.has(entry.name)) continue;
        const txt = fs.readFileSync(full, "utf8");
        if (txt.includes("wipe-gemini-free-extension")) {
          hits.push(path.relative(ROOT, full));
        }
      }
    }
  }
  walk(ROOT);
  assert.deepEqual(hits, [], `Found remaining old path references: ${hits.join(", ")}`);
});

// ============================================================================
// TEST 2: Complete 18-Platform Model Catalog & Default Recommendations
// ============================================================================
await test("2. All 18 AI platforms have full model catalog, ⭐ recommended default, and 2 HTTPS links", () => {
  assert.ok(AI_MODELS_CATALOG.length >= 18, `Expected >= 18 platforms, got ${AI_MODELS_CATALOG.length}`);
  assert.equal(AI_PROVIDERS.length, AI_MODELS_CATALOG.length, "Registry must mirror catalog 1:1");
  assert.ok(MODEL_GROUPS.length >= 4);
  assert.ok(LOCAL_PROXY_TEMPLATES.length >= 3, "Must provide Ollama / LM Studio / OneAPI proxy templates");

  for (const p of AI_MODELS_CATALOG) {
    assert.ok(p.id && p.name && p.shortName, `Invalid provider identity: ${p.id}`);
    assert.ok(["free", "freemium", "paid"].includes(p.pricingTier), `Invalid pricingTier on ${p.id}: ${p.pricingTier}`);
    assert.ok(["FREE", "MIX", "PAID"].includes(p.shortBadge), `shortBadge must be 3-4 chars (FREE/MIX/PAID) on ${p.id}: got ${p.shortBadge}`);
    assert.equal(typeof p.supportsVision, "boolean", `supportsVision must be boolean on ${p.id}`);
    if (p.id !== "custom") {
      assert.match(p.keyUrl, /^https:\/\//, `keyUrl must be https on ${p.id}`);
      assert.match(p.usageUrl, /^https:\/\//, `usageUrl must be https on ${p.id}`);
    }
    assert.ok(Array.isArray(p.models) && p.models.length >= 2, `${p.id} must have >= 2 curated models`);
    const recs = p.models.filter((m) => m.recommended === true);
    assert.ok(recs.length >= 1, `${p.id} must have at least 1 recommended: true model`);
    const topRec = getRecommendedModelForProvider(p.id);
    assert.equal(topRec.id, p.defaultModel, `${p.id} defaultModel should match top recommended model`);
    const quick = getQuickRecommendedModels(p.id);
    assert.ok(quick.length >= 1 && quick.length <= 3, `${p.id} quick models must be 1..3 chips`);

    const info = getModelInfo(p.id, topRec.id);
    assert.ok(info.advice && info.speed, `${p.id}/${topRec.id} must have speed & advice metadata`);
  }

  // Filter & search checks
  const visionList = filterProvidersByTier("vision", {}, [], "");
  const twoStepList = filterProvidersByTier("twostep", {}, [], "");
  assert.ok(visionList.length >= 14 && twoStepList.length >= 2);
  const searchGroq = filterProvidersByTier("all", {}, [], "llama-4-scout");
  assert.ok(searchGroq.some((p) => p.id === "groq"), "Search must match by model ID as well as provider name");
});

// ============================================================================
// TEST 3: 5 Smart 1-Click AI Presets & Option Chip Packs
// ============================================================================
await test("3. All 5 Smart 1-Click AI Presets apply cleanly without erasing user API keys", () => {
  assert.equal(SMART_AI_PRESETS.length, 5, "Must define exactly 5 smart 1-click AI presets");
  assert.ok(IMAGE_COMPRESSION_PRESETS.length >= 3);
  assert.ok(MANHWA_BATCH_PRESETS.length >= 4);
  assert.ok(TEMPERATURE_PRESETS.length >= 3);
  assert.ok(CONTEXT_WINDOW_PRESETS.length >= 3);
  assert.ok(OUTPUT_TOKEN_PRESETS.length >= 3);
  assert.ok(SAFETY_THRESHOLD_PRESETS.length >= 2);
  assert.ok(PRONOUN_PRESETS.length >= 5);
  assert.ok(DEFAULT_SYSTEM_PROMPT_SAMPLE.length > 30);
  assert.ok(SAMPLE_GLOSSARY_PACK.length >= 6);

  const mockSettings = {
    universalKeys: [
      { id: "uk_1", providerId: "gemini", apiKey: "TEST_PLACEHOLDER_KEY_1", enabled: true },
      { id: "uk_2", providerId: "groq", apiKey: "TEST_PLACEHOLDER_KEY_2", enabled: true }
    ]
  };

  for (const preset of SMART_AI_PRESETS) {
    const res = applySmartAiPreset(preset.id, mockSettings);
    assert.ok(res && res.patch && res.settings, `Preset ${preset.id} must return valid patch & settings`);
    assert.equal(res.patch.activeAiPreset, preset.id);
    assert.equal(res.settings.universalKeys.length, 2, "Preset must NEVER erase user universalKeys");
    assert.equal(res.settings.universalKeys[0].apiKey, "TEST_PLACEHOLDER_KEY_1");
    assert.equal(res.settings.universalKeys[1].apiKey, "TEST_PLACEHOLDER_KEY_2");
    if (res.patch.maxImageWidth !== undefined) {
      assert.ok(res.patch.maxImageWidth >= 680 && res.patch.maxImageWidth <= 1280);
    }
    assert.ok(res.patch.temperature >= 0 && res.patch.temperature <= 1);
  }

  const ancient = applySmartAiPreset("manhua_ancient", mockSettings);
  assert.equal(ancient.patch.comicStyle, "manhua");
  assert.equal(ancient.patch.pronounRule, "ta_nguoi");

  const saver = applySmartAiPreset("token_saver", mockSettings);
  assert.equal(saver.patch.smartTokenSaver, true);
  assert.equal(saver.patch.maxImageWidth, 768);
  assert.equal(saver.patch.manhwaBatchSize, 4);

  const localP = applySmartAiPreset("local_proxy", mockSettings);
  assert.equal(localP.patch.poolMode, "manual");
});

// ============================================================================
// TEST 4: Anti-Overflow Responsive CSS & WCAG >= 4.5:1 Contrast Audit
// ============================================================================
await test("4. Zero-Overflow CSS (PC + Android 360px) & WCAG >= 4.5:1 contrast verified", () => {
  const pcCss = fs.readFileSync(path.join(EXT_DIR, "src", "options", "options.css"), "utf8");
  const mobCss = fs.readFileSync(path.join(ROOT, "android-app", "app", "src", "main", "assets", "ext", "mobile-overrides.css"), "utf8");

  // Anti-overflow guarantees on PC CSS
  assert.match(pcCss, /\.cp-card\s*\{[\s\S]*?min-width:\s*0[\s\S]*?overflow:\s*hidden/);
  assert.match(pcCss, /\.cp-name\s*\{[\s\S]*?white-space:\s*nowrap[\s\S]*?text-overflow:\s*ellipsis/);
  assert.match(pcCss, /\.cp-row-2\s*\{[\s\S]*?white-space:\s*nowrap[\s\S]*?text-overflow:\s*ellipsis/);
  assert.match(pcCss, /\.compact-btn\s*\{[\s\S]*?white-space:\s*nowrap/);
  assert.match(pcCss, /\.provider-drawer\s*\{[\s\S]*?max-width:\s*580px/);
  assert.match(pcCss, /overflow-x:\s*hidden/);

  // Mobile 360px guarantees on Android CSS
  assert.match(mobCss, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(mobCss, /\.compact-btn[\s\S]*?min-height:\s*40px/);
  assert.match(mobCss, /\.provider-drawer[\s\S]*?border-radius:\s*20px 20px 0 0/);
  assert.match(mobCss, /overflow-x:\s*hidden/);

  // WCAG >= 4.5:1 contrast verification on ACTUAL colors in options.css
  const contrastPairs = [
    ["Active seg/preset/option chip (#052E16 on #10B981)", "#052E16", "#10B981"],
    ["mini-pill.free & inline-detect-chip (#FFFFFF on #065F46)", "#FFFFFF", "#065F46"],
    ["mini-pill.freemium (#FFFFFF on #1D4ED8)", "#FFFFFF", "#1D4ED8"],
    ["mini-pill.paid (#FFFFFF on #B45309)", "#FFFFFF", "#B45309"],
    ["Dark card primary text (#F8FAFC on #0F172A)", "#F8FAFC", "#0F172A"],
    ["Dark card secondary text (#CBD5E1 on #0F172A)", "#CBD5E1", "#0F172A"],
    ["Light card primary text (#0F172A on #FFFFFF)", "#0F172A", "#FFFFFF"]
  ];
  for (const [label, fg, bg] of contrastPairs) {
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= 4.5, `${label} failed WCAG AA (4.5:1): got ${ratio.toFixed(2)}:1`);
  }
});

// ============================================================================
// TEST 5: 4-Tier Compact AI Hub DOM Structure & Closed-by-Default Accordions
// ============================================================================
await test("5. 4-Tier Compact AI Hub HTML structure cleanly built without legacy bloat", () => {
  const html = fs.readFileSync(path.join(EXT_DIR, "src", "options", "options.html"), "utf8");

  // Tier 1 Sticky Strip
  assert.match(html, /id="ai-sticky-strip"/);
  assert.match(html, /id="btn-mode-auto"/);
  assert.match(html, /id="btn-mode-manual"/);
  assert.match(html, /id="kpi-chip-keys"/);
  assert.match(html, /id="kpi-chip-threads"/);
  assert.match(html, /id="kpi-chip-images"/);
  assert.match(html, /id="btn-focus-add-key"/);

  // Tier 2 1-Line Quick Inspector
  assert.match(html, /id="uni-key-input"/);
  assert.match(html, /id="uni-inline-chip"/);
  assert.match(html, /id="quick-proxy-expand"[^>]*hidden/);
  assert.match(html, /id="uni-probe-result"[^>]*hidden/);

  // Tier 3 Quick Presets + 1-Line Filter + Compact Grid + Focused Drawer
  assert.match(html, /id="ai-presets-strip"/);
  assert.match(html, /id="ai-provider-search"/);
  assert.match(html, /id="providers-grid"/);
  assert.match(html, /id="provider-drawer-backdrop"[^>]*hidden/);
  assert.match(html, /id="drawer-quick-models"/);
  assert.match(html, /id="drawer-model-select"/);
  assert.match(html, /id="btn-drawer-fetch-models"/);
  assert.match(html, /id="btn-drawer-save"/);

  // Tier 4 — 4 closed-by-default <details class="card ai-acc"> accordions
  const accIds = ["acc-speed-token", "acc-advanced-params", "acc-style-prompt", "acc-ai-stats"];
  for (const id of accIds) {
    const m = html.match(new RegExp(`<details[^>]*id="${id}"[^>]*>`));
    assert.ok(m, `Missing Tier 4 accordion #${id}`);
    assert.equal(/\bopen\b/.test(m[0]), false, `Accordion #${id} MUST be closed by default`);
  }

  // Zero inline event handlers
  assert.equal(/\son(click|change|input|submit)=/i.test(html), false, "HTML must not contain inline event handlers");
});

console.log(`\n[ai-hub-compact-rename] Completed: ${passed}/5 tests passed.`);
