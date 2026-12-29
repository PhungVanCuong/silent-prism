import {
  APP_VERSION,
  COMIC_STYLE_PRESETS,
  OVERLAY_MODES,
  COMIC_FONTS,
  TTS_AUDIO_MODES,
  TTS_READING_DIRECTIONS,
  DARK_BG_TEXT_COLORS,
  LANGUAGES,
  TARGET_LANGUAGES,
  SUPPORTED_PLATFORMS,
  AI_STUDIO_API_KEYS_URL
} from "../shared/constants.js";
import { parseBulkApiKeys, maskApiKey } from "../shared/apiKeyPool.js";
import {
  AI_PROVIDERS,
  getProviderById,
  autoDetectKeyProvider,
  filterProvidersByTier,
  getModelInfo
} from "../shared/aiProvidersRegistry.js";
import {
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
} from "../shared/aiModelsCatalog.js";
import { normalizeUniversalKeyRecord } from "../shared/universalKeyPool.js";
import {
  ACCORDION_STORAGE_KEY,
  getProviderAutoFillDefaults,
  mergeBulkKeysIntoPool,
  classifyProbeOutcome,
  runBatchKeyCheck,
  computeAllSectionsAction,
  applyAllSectionsState
} from "../shared/keyBatchChecker.js";
import { formatCompactNumber } from "../shared/aiUsageTracker.js";
import { ADBLOCK_CATEGORY_META, DEFAULT_ADBLOCK_CATEGORIES, normalizeHost } from "../shared/adblockRules.js";
import {
  COLOR_PRESETS,
  buildSolidZoneFromHex,
  resolveAdaptiveTextStyle
} from "../shared/colorContrastEngine.js";
import {
  BOOKSHELF_TAGS,
  groupBookmarksBySeries,
  filterAndSortSeries,
  groupHistoryByTimeBucket,
  buildUnifiedBackupPayload,
  parseUnifiedBackupPayload,
  loadBookshelfState,
  saveBookshelfState,
  loadGlobalAnalytics,
  saveGlobalAnalytics,
  listOfflineSnapshots,
  deleteOfflineSnapshot,
  GlobalAnalyticsTracker
} from "../shared/bookshelfAndAnalytics.js";
import { clampTtsRate } from "../shared/tts-engine.js";
import { sendMessageSafe } from "../shared/runtime-bridge.js";
import { loadSettings, saveSettings as saveSettingsLocal } from "../shared/storage.js";

let settings = null;
let universalKeyStatus = [];
let poolMetrics = null;
let aiUsageState = null;
let bookshelfState = { bookmarks: [], history: [] };
let offlineSnapshots = [];
let globalAnalytics = null;
let providerFilter = "all";
let providerSearchQuery = "";
let activeDrawerProviderId = null;
let drawerFetchedModels = [];
let homeGenreFilter = "all";
let bsActiveTab = "saved";
let bsTagFilter = "all";
let bsSortBy = "recent";
let lastProbeResult = null;
let savedKeyFilter = "all";
let revealRawKeys = false;
let editingKeyId = null;
let pendingDeleteKeyId = null;
let batchCheckAbortController = null;
let liveCheckOutcomes = new Map(); // keyId -> { checking, bucket, icon, label, detail }
let lastBatchSummary = null;
let accordionStates = {};
let isHydrating = false;
let lastSelfWriteTs = 0;
let activeSectionId = "sec-keys";
const renderedTabs = new Set();
const hydratedAccordions = new Set();
let secondaryDataLoaded = false;
const AI_ACCORDION_IDS = [
  "acc-providers-grid",
  "acc-speed-token",
  "acc-advanced-params",
  "acc-style-prompt",
  "acc-ai-stats"
];
const $ = (id) => document.getElementById(id);

function safeInit(name, fn) {
  try {
    return fn();
  } catch (err) {
    console.error(`[Wipe AI Options] ${name} failed:`, err);
    return undefined;
  }
}

function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.hidden = true;
  }, 2500);
}

function applyTheme(theme) {
  const mode = theme === "light" ? "light" : "dark";
  const root = document.documentElement;
  root.setAttribute("data-theme", mode);
  if (root.style) {
    root.style.colorScheme = mode;
    root.style.backgroundColor = mode === "light" ? "#eceff4" : "#121821";
  }
  try {
    localStorage.setItem("wipe_ui_theme", mode);
  } catch {
    // Ignore storage quota / private mode errors
  }
  const quickLbl = mode === "dark" ? "☀️ Sáng êm" : "🌙 Tối dịu";
  if ($("btn-theme-quick")) $("btn-theme-quick").textContent = quickLbl;
  if ($("btn-profile-theme-quick")) $("btn-profile-theme-quick").textContent = quickLbl;
  if ($("btn-theme")) $("btn-theme").textContent = mode === "dark" ? "☀️ Chuyển Sáng êm" : "🌙 Chuyển Tối dịu";
  try {
    if (globalThis.AndroidBridge && typeof globalThis.AndroidBridge.setThemeMode === "function") {
      globalThis.AndroidBridge.setThemeMode(mode);
    }
  } catch {
    // Ignore outside Android WebView
  }
}

function populateSelect(sel, list, val, labelFn, valueFn) {
  if (!sel) return;
  sel.textContent = "";
  for (const item of list) {
    const opt = document.createElement("option");
    opt.value = valueFn(item);
    opt.textContent = labelFn(item);
    if (opt.value === val) opt.selected = true;
    sel.appendChild(opt);
  }
}

function formatBytes(bytes) {
  if (!bytes) return "0 KB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// ============================================================================
// PHẦN 1: KHUNG DÁN ĐA API KEY CÓ ĐỀ XUẤT SẴN (AUTO-POPULATE MODEL & BASE URL)
// ============================================================================
function renderInspectorProviderSelect() {
  const sel = $("uni-provider-select");
  if (!sel) return;
  const prev = sel.value || "auto";
  const frag = document.createDocumentFragment ? document.createDocumentFragment() : null;
  sel.textContent = "";
  const autoOpt = document.createElement("option");
  autoOpt.value = "auto";
  autoOpt.textContent = "✨ Tự nhận diện tự động theo tiền tố Key";
  if (frag) frag.appendChild(autoOpt);
  else sel.appendChild(autoOpt);
  for (const p of AI_PROVIDERS) {
    const opt = document.createElement("option");
    opt.value = p.id;
    const tierTag = p.pricingTier === "free" ? "🆓 FREE" : p.pricingTier === "paid" ? "💳 PAID" : "🆓 MIX";
    opt.textContent = `${p.name} — ${tierTag}`;
    if (frag) frag.appendChild(opt);
    else sel.appendChild(opt);
  }
  if (frag) sel.appendChild(frag);
  sel.value = prev;
  applyInspectorProviderDefaults({ forceReplaceFields: true });
}

function applyInspectorProviderDefaults({ forceReplaceFields = false } = {}) {
  const selectedProv = $("uni-provider-select")?.value || "auto";
  const raw = $("uni-key-input")?.value || "";
  const curBase = $("uni-base-url")?.value?.trim() || "";
  const info = getProviderAutoFillDefaults(selectedProv, {
    rawKeyText: raw,
    customBaseUrl: selectedProv === "custom" ? curBase : ""
  });
  const prov = info.provider;

  // 1. Pricing badge + 2 Quick Links
  const chip = $("uni-inline-chip");
  if (chip) {
    chip.hidden = false;
    chip.className = `mini-pill ${prov.pricingTier}`;
    chip.textContent = prov.pricingBadge;
  }
  if ($("uni-quick-key-link")) {
    $("uni-quick-key-link").href = info.keyUrl;
    $("uni-quick-key-link").textContent = `🔑 Lấy Key ${prov.shortName} ↗`;
  }
  if ($("uni-quick-usage-link")) {
    $("uni-quick-usage-link").href = info.usageUrl;
    $("uni-quick-usage-link").textContent = "📊 Hạn mức ↗";
  }

  // 2. Auto-populate Model AI đề xuất & Datalist + Quick Chips (2-3 chips)
  const modelInp = $("uni-model-input");
  const modelList = $("uni-model-datalist");
  if (modelInp && (forceReplaceFields || !modelInp.value.trim() || modelInp.dataset.autoProvider !== prov.id)) {
    modelInp.value = info.modelId;
    modelInp.dataset.autoProvider = prov.id;
  }
  if (modelList) {
    modelList.textContent = "";
    for (const m of prov.models || []) {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.label = m.label || m.id;
      modelList.appendChild(opt);
    }
  }
  const chipsWrap = $("uni-quick-model-chips");
  if (chipsWrap) {
    chipsWrap.textContent = "";
    for (const m of info.quickModels) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `option-chip${modelInp?.value === m.id ? " active" : ""}`;
      b.textContent = m.shortLabel || m.id;
      b.title = m.advice || m.label;
      b.addEventListener("click", () => {
        if (modelInp) {
          modelInp.value = m.id;
          modelInp.dataset.autoProvider = prov.id;
        }
        chipsWrap.querySelectorAll(".option-chip").forEach((x) => x.classList.toggle("active", x === b));
        const mi = getModelInfo(prov.id, m.id);
        if ($("uni-model-advice-line")) {
          $("uni-model-advice-line").textContent =
            `${mi.vision ? "👁 Vision trực tiếp" : "📝 Dịch 2 bước"} • ⚡ ${mi.speed || "Nhanh"} • ${mi.free ? "🆓 Miễn phí" : "💳 Trả phí"} • ${mi.advice || ""}`;
        }
      });
      chipsWrap.appendChild(b);
    }
  }

  // 3. Auto-populate Base URL đề xuất & Advice line
  const baseInp = $("uni-base-url");
  if (baseInp && (forceReplaceFields || !baseInp.value.trim() || baseInp.dataset.autoProvider !== prov.id)) {
    baseInp.value = info.baseUrl;
    baseInp.dataset.autoProvider = prov.id;
  }
  if ($("uni-model-advice-line")) {
    const mi = info.modelInfo;
    $("uni-model-advice-line").textContent =
      `${mi.vision ? "👁 Vision trực tiếp" : "📝 Dịch 2 bước"} • ⚡ ${mi.speed || "Nhanh"} • ${mi.free ? "🆓 Miễn phí" : "💳 Trả phí"} • ${mi.advice || prov.pricingDesc}`;
  }

  // 4. Show Local/Proxy templates bar ONLY when Custom / Ollama is selected
  const proxyBar = $("quick-proxy-expand");
  const tplWrap = $("uni-proxy-templates");
  if (proxyBar) {
    proxyBar.hidden = !info.isCustomOrLocal;
    if (info.isCustomOrLocal && tplWrap) {
      tplWrap.textContent = "";
      for (const tpl of LOCAL_PROXY_TEMPLATES) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "option-chip";
        b.textContent = `⚡ ${tpl.label}`;
        b.addEventListener("click", () => {
          if ($("uni-base-url")) $("uni-base-url").value = tpl.baseUrl;
          if ($("uni-model-input")) $("uni-model-input").value = tpl.model;
          if ($("uni-api-format")) $("uni-api-format").value = tpl.adapter || "openai";
          showToast(`Đã điền mẫu ${tpl.label} ✓`);
        });
        tplWrap.appendChild(b);
      }
    }
  }
}

function updateLiveAutoDetectHint() {
  const inputEl = $("uni-key-input");
  const raw = inputEl?.value || "";
  const explicitProv = $("uni-provider-select")?.value || "auto";
  const keys = parseBulkApiKeys(raw);

  // Smoothly auto-expand bulk textarea from 3 to 6 rows when pasting multiple keys
  if (inputEl) {
    const lineCount = raw.split(/\r?\n/).length;
    inputEl.rows = Math.max(3, Math.min(6, Math.max(lineCount, keys.length)));
  }

  if (explicitProv === "auto" && keys.length > 0) {
    applyInspectorProviderDefaults({ forceReplaceFields: false });
  }

  const badgeEl = $("uni-detect-badge");
  if (!badgeEl) return;

  if (keys.length === 0) {
    badgeEl.textContent = "Đã nhận: 0 Key • Tự lọc trùng & bỏ khoảng trắng";
    return;
  }

  if (explicitProv === "auto") {
    const detectedNames = [...new Set(keys.map((k) => getProviderById(autoDetectKeyProvider(k).providerId).shortName))];
    badgeEl.textContent = `Đã nhận: ${keys.length} Key (${detectedNames.join(", ")}) • Tự lọc trùng & bỏ khoảng trắng`;
  } else {
    const prov = getProviderById(explicitProv);
    badgeEl.textContent = `Đã nhận: ${keys.length} Key cho ${prov.shortName} • Tự lọc trùng & bỏ khoảng trắng`;
  }
}

async function runLiveKeyProbe() {
  const raw = $("uni-key-input")?.value || "";
  const keys = parseBulkApiKeys(raw);
  const apiKey = keys[0] || "";
  const baseUrl = $("uni-base-url")?.value?.trim() || "";
  const providerId = $("uni-provider-select")?.value || "auto";
  const model = $("uni-model-input")?.value?.trim() || "";

  if (!apiKey && providerId !== "ollama") {
    showToast("Hãy dán ít nhất 1 API Key vào ô phía trên trước khi kiểm tra nhanh");
    return;
  }

  const btn = $("btn-uni-probe");
  btn.disabled = true;
  btn.textContent = "⏳ Đang kiểm tra…";
  if ($("uni-add-status")) {
    $("uni-add-status").textContent = "";
    $("uni-add-status").hidden = true;
  }

  try {
    const res = await sendMessageSafe({
      type: "PROBE_UNIVERSAL_KEY",
      apiKey,
      providerId,
      baseUrl,
      model
    });
    lastProbeResult = { ...res, apiKey };
    if (res?.usage) aiUsageState = res.usage;

    const card = $("uni-probe-result");
    card.hidden = false;
    $("probe-title").textContent = `${res.providerName || "AI"} · ${res.latencyMs || 0}ms · ${
      res.supportsVision ? "👁 Vision" : "📝 2-Step"
    }`;
    const badge = $("probe-badge");
    badge.className = `mini-pill ${res.ok ? "free" : res.rateLimited ? "freemium" : "paid"}`;
    badge.textContent = res.ok ? "🟢 OK" : res.rateLimited ? "🟡 RPM" : "🔴 Lỗi";
    $("probe-summary").textContent = res.summary || res.error || res.detectionReason || "";

    const models =
      Array.isArray(res.models) && res.models.length > 0
        ? res.models
        : [{ id: res.recommendedModel || model || "default", displayName: res.recommendedModel || "Mặc định" }];
    populateSelect(
      $("probe-model-select"),
      models,
      res.recommendedModel || models[0]?.id,
      (m) => m.displayName || m.id,
      (m) => m.id
    );
    if ($("probe-key-link") && res.keyUrl) $("probe-key-link").href = res.keyUrl;
    if ($("probe-usage-link") && res.usageUrl) $("probe-usage-link").href = res.usageUrl;
    renderProvidersHub();
  } finally {
    btn.disabled = false;
    btn.textContent = "🔍 Kiểm tra nhanh";
  }
}

async function addKeysFromInspector({ overrideProbe = null } = {}) {
  const raw = overrideProbe?.apiKey || $("uni-key-input")?.value || "";
  const explicitProv = overrideProbe?.detectedProviderId || $("uni-provider-select")?.value || "auto";
  const baseUrl = overrideProbe?.baseUrl || $("uni-base-url")?.value?.trim() || "";
  const customModel =
    (overrideProbe ? $("probe-model-select")?.value : $("uni-model-input")?.value?.trim()) || "";
  const apiFormat = $("uni-api-format")?.value || "openai";

  const merged = mergeBulkKeysIntoPool(settings.universalKeys || [], {
    rawText: raw,
    providerId: explicitProv,
    modelId: customModel,
    baseUrl,
    apiFormat
  });

  if (merged.addedCount === 0 && merged.duplicateCount === 0) {
    showToast("Hãy dán ít nhất 1 API Key vào ô phía trên");
    return;
  }

  const res = await sendMessageSafe({
    type: "SAVE_UNIVERSAL_KEYS",
    universalKeys: merged.nextKeys,
    poolMode: $("opt-pool-mode")?.value || settings.poolMode || "parallel_all"
  });
  if (res?.ok) {
    settings = res.settings;
    universalKeyStatus = res.universalKeyStatus || [];
    poolMetrics = res.poolMetrics || null;
    if (res.usage) aiUsageState = res.usage;
    if ($("uni-key-input")) $("uni-key-input").value = "";
    if ($("uni-probe-result")) $("uni-probe-result").hidden = true;
    if ($("uni-add-status")) {
      $("uni-add-status").hidden = false;
      $("uni-add-status").textContent =
        merged.addedCount > 0
          ? `✓ Đã lưu ${merged.addedCount} Key vào danh sách chạy song song${merged.duplicateCount > 0 ? ` (bỏ qua ${merged.duplicateCount} Key trùng)` : ""}!`
          : `Tất cả ${merged.duplicateCount} Key vừa dán đã tồn tại trong danh sách.`;
    }
    renderUniversalPoolList();
    renderProvidersHub();
    renderProfileDynamicWidgets();
    updateLiveAutoDetectHint();
    showToast(merged.addedCount > 0 ? `Đã lưu ${merged.addedCount} Key mới ✓` : "Key đã có trong danh sách");
  }
}

// ============================================================================
// PHẦN 2: DANH SÁCH TOÀN BỘ API KEY ĐÃ LƯU + BATCH CHECK TẤT CẢ KEY (CONCURRENCY=3)
// ============================================================================
function updateConcurrencySummary() {
  const perKey = Math.max(1, Math.min(3, Number($("opt-per-key-concurrency")?.value) || 2));
  const allKeys = settings?.universalKeys || [];
  const enabledKeys = allKeys.filter((k) => k && k.enabled !== false);
  const healthyCount = poolMetrics?.healthyCount ?? enabledKeys.length;
  const provCount = poolMetrics?.providerCount ?? new Set(enabledKeys.map((k) => k.providerId)).size;
  const totalConc = Math.min(14, Math.max(2, Math.max(1, healthyCount || enabledKeys.length) * perKey));

  if ($("saved-keys-heading")) $("saved-keys-heading").textContent = `🔑 Danh sách Key đã lưu (${allKeys.length})`;
  if ($("val-per-key-concurrency")) $("val-per-key-concurrency").textContent = String(perKey);
  if ($("val-total-concurrency")) {
    $("val-total-concurrency").textContent =
      `Tổng tốc độ song song hiện tại: ${totalConc} ảnh cùng lúc (${enabledKeys.length} Key đang bật × ${perKey} luồng/Key, tối đa 14)`;
  }
  if ($("pool-summary-line")) {
    $("pool-summary-line").textContent =
      allKeys.length === 0
        ? "Chưa có Key nào — hãy dán 1 hoặc nhiều Key từ bất kỳ hãng AI nào ở khung phía trên."
        : `⚡ ${healthyCount}/${enabledKeys.length} Key đang bật khỏe • ${provCount} hãng AI • ${totalConc} luồng song song (Failover 0ms)`;
  }
  const sharedBanner = $("shared-project-banner");
  if (sharedBanner) {
    const warn = poolMetrics?.sharedProjectWarning || "";
    sharedBanner.textContent = warn;
    sharedBanner.hidden = !warn;
  }
}

function getEffectiveKeyBucket(entry, statusById) {
  const liveCheck = liveCheckOutcomes.get(entry.id);
  if (liveCheck && !liveCheck.checking) return liveCheck.bucket;
  const live = statusById.get(entry.id);
  const st = live?.status || "healthy";
  if (st === "invalid") return "invalid";
  if (st === "daily_exhausted") return "exhausted";
  if (st === "cooldown") return "cooldown";
  return "ok";
}

function renderSavedKeysFilters(keys, statusById) {
  const row = $("saved-keys-filter-row");
  if (!row) return;
  row.textContent = "";

  let okCnt = 0;
  let errCnt = 0;
  const byProv = new Map();
  for (const k of keys) {
    const bucket = getEffectiveKeyBucket(k, statusById);
    if (k.enabled !== false && (bucket === "ok" || bucket === "cooldown")) okCnt++;
    if (bucket === "invalid" || bucket === "exhausted") errCnt++;
    byProv.set(k.providerId, (byProv.get(k.providerId) || 0) + 1);
  }

  const chips = [
    { id: "all", label: `Tất cả (${keys.length})` },
    { id: "ok", label: `🟢 Hoạt động (${okCnt})` },
    { id: "error", label: `🔴 Lỗi / Hết hạn (${errCnt})` }
  ];
  for (const [pid, cnt] of byProv.entries()) {
    chips.push({ id: `prov:${pid}`, label: `${getProviderById(pid).shortName} (${cnt})` });
  }

  if (!chips.some((c) => c.id === savedKeyFilter)) savedKeyFilter = "all";

  for (const ch of chips) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `filter-pill compact-chip${savedKeyFilter === ch.id ? " active" : ""}`;
    b.textContent = ch.label;
    b.addEventListener("click", () => {
      savedKeyFilter = ch.id;
      renderUniversalPoolList();
    });
    row.appendChild(b);
  }
}

function renderUniversalPoolList() {
  const wrap = $("uni-keys-list");
  if (!wrap) return;
  wrap.textContent = "";
  updateConcurrencySummary();

  const keys = settings?.universalKeys || [];
  const statusById = new Map((universalKeyStatus || []).map((s) => [s.id, s]));
  renderSavedKeysFilters(keys, statusById);

  if (keys.length === 0) {
    const empty = document.createElement("p");
    empty.className = "desc";
    empty.style.margin = "4px 0 0";
    const link = document.createElement("a");
    link.href = AI_STUDIO_API_KEYS_URL;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "🔑 Lấy API Key Gemini miễn phí tại Google AI Studio ↗";
    empty.append(
      document.createTextNode("Danh sách đang trống. Dán 1 hoặc nhiều Key ở khung phía trên để lưu ngay, hoặc "),
      link
    );
    wrap.appendChild(empty);
    return;
  }

  const filtered = keys
    .map((entry, idx) => ({ entry, idx, bucket: getEffectiveKeyBucket(entry, statusById) }))
    .filter(({ entry, bucket }) => {
      if (savedKeyFilter === "all") return true;
      if (savedKeyFilter === "ok") return entry.enabled !== false && (bucket === "ok" || bucket === "cooldown");
      if (savedKeyFilter === "error") return bucket === "invalid" || bucket === "exhausted";
      if (savedKeyFilter.startsWith("prov:")) return entry.providerId === savedKeyFilter.slice(5);
      return true;
    });

  if (filtered.length === 0) {
    const p = document.createElement("p");
    p.className = "desc";
    p.style.margin = "4px 0 0";
    p.textContent = "Không có Key nào khớp với bộ lọc đang chọn.";
    wrap.appendChild(p);
    return;
  }

  for (const { entry, idx, bucket } of filtered) {
    const prov = getProviderById(entry.providerId);
    const live = statusById.get(entry.id);
    const outcome = liveCheckOutcomes.get(entry.id);
    const masked = maskApiKey(entry.apiKey || "local");
    const keyStats = aiUsageState?.providers?.[entry.providerId]?.keys?.[masked];
    const td = keyStats?.today || { imagesTranslated: 0, requestsTotal: 0, totalTokens: 0, estimatedCostUsd: 0 };

    const row = document.createElement("div");
    const rowStateCls = outcome?.checking
      ? "checking"
      : entry.enabled === false
        ? "st-disabled"
        : bucket === "invalid"
          ? "st-invalid"
          : bucket === "exhausted"
            ? "st-exhausted"
            : "st-ok";
    row.className = `sk-row ${rowStateCls}`;
    row.dataset.keyId = entry.id;

    // CỤM 1: Brand Badge + Mini FREE/MIX/PAID Pill
    const brandCol = document.createElement("div");
    brandCol.className = "sk-brand-col";
    const provBadge = document.createElement("span");
    provBadge.className = `prov-badge prov-${prov.id}`;
    provBadge.textContent = prov.shortName;
    const tierPill = document.createElement("span");
    tierPill.className = `mini-pill ${prov.pricingTier}`;
    tierPill.textContent = prov.shortBadge || "FREE";
    brandCol.append(provBadge, tierPill);

    // CỤM 2: Key Code + Copy + Model + Live Health & Usage
    const infoCol = document.createElement("div");
    infoCol.className = "sk-info-col";

    const line1 = document.createElement("div");
    line1.className = "sk-line-1";
    const codeEl = document.createElement("span");
    codeEl.className = "sk-key-code";
    codeEl.textContent = revealRawKeys ? entry.apiKey || "local" : masked;

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "sk-copy-btn";
    copyBtn.title = "Sao chép mã Key";
    copyBtn.textContent = "📋";
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(entry.apiKey || "");
        showToast("Đã sao chép API Key ✓");
      } catch {
        showToast("Không sao chép được vào Clipboard");
      }
    });

    const modelTag = document.createElement("span");
    modelTag.className = "sk-model-tag";
    let proxyHost = "";
    if (entry.providerId === "custom" && entry.baseUrl) {
      try {
        proxyHost = ` • ${new URL(entry.baseUrl).host}`;
      } catch {
        proxyHost = "";
      }
    }
    modelTag.textContent = `${entry.model || prov.defaultModel}${proxyHost}`;
    modelTag.title = modelTag.textContent;
    line1.append(codeEl, copyBtn, modelTag);

    const line2 = document.createElement("div");
    line2.className = "sk-line-2";
    const statusTxt = document.createElement("span");
    statusTxt.className = "sk-status-txt";
    if (outcome?.checking) {
      statusTxt.textContent = "⏳ Đang kiểm tra trực tiếp…";
    } else if (outcome) {
      statusTxt.textContent = `${outcome.icon} ${outcome.label} • ${outcome.detail}`;
    } else if (entry.enabled === false) {
      statusTxt.textContent = "⚪ Đang tạm tắt (không chạy trong Pool)";
    } else if (live?.status === "cooldown") {
      statusTxt.textContent = `🟡 Nghỉ ${Math.max(1, Math.ceil((live.cooldownRemainingMs || 3000) / 1000))}s (RPM)`;
    } else if (live?.status === "daily_exhausted") {
      statusTxt.textContent = "⛔ Hết hạn mức ngày";
    } else if (live?.status === "invalid") {
      statusTxt.textContent = "🔴 Key lỗi / không hợp lệ";
    } else {
      const snap = keyStats?.lastQuotaSnapshot?.summary;
      statusTxt.textContent = snap ? `🟢 Hoạt động • ${snap}` : "🟢 Sẵn sàng chạy song song";
    }

    const usageTxt = document.createElement("span");
    usageTxt.className = "sk-usage-txt";
    usageTxt.textContent = `🖼 ${td.imagesTranslated} ảnh • ${formatCompactNumber(td.totalTokens)} tok`;
    line2.append(statusTxt, usageTxt);

    infoCol.append(line1, line2);

    // Inline quick edit drawer inside row when user taps ✎
    if (editingKeyId === entry.id) {
      const editBox = document.createElement("div");
      editBox.className = "sk-inline-edit";
      const lblIn = document.createElement("input");
      lblIn.placeholder = "Ghi chú / tên Key";
      lblIn.value = entry.label || "";
      const modIn = document.createElement("input");
      modIn.placeholder = `Model (${prov.defaultModel})`;
      modIn.value = entry.model || prov.defaultModel;
      const saveB = document.createElement("button");
      saveB.type = "button";
      saveB.className = "btn primary compact-btn";
      saveB.textContent = "Lưu";
      saveB.addEventListener("click", async () => {
        settings.universalKeys[idx].label = lblIn.value.trim() || `${prov.shortName} #${idx + 1}`;
        settings.universalKeys[idx].model = modIn.value.trim() || prov.defaultModel;
        editingKeyId = null;
        await persistUniversalKeys();
        showToast("Đã cập nhật Key ✓");
      });
      const cancelB = document.createElement("button");
      cancelB.type = "button";
      cancelB.className = "btn ghost compact-btn";
      cancelB.textContent = "Hủy";
      cancelB.addEventListener("click", () => {
        editingKeyId = null;
        renderUniversalPoolList();
      });
      editBox.append(lblIn, modIn, saveB, cancelB);
      infoCol.appendChild(editBox);
    }

    // CỤM 3: On/Off Switch + Check + ✎ + 🗑
    const actsCol = document.createElement("div");
    actsCol.className = "sk-actions-col";

    const sw = document.createElement("label");
    sw.className = "mini-switch";
    sw.title = "Bật / tắt tham gia Pool";
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = entry.enabled !== false;
    chk.addEventListener("change", async () => {
      settings.universalKeys[idx].enabled = chk.checked;
      await persistUniversalKeys();
    });
    const sl = document.createElement("span");
    sl.className = "mini-slider";
    sw.append(chk, sl);

    const btnCheck = document.createElement("button");
    btnCheck.type = "button";
    btnCheck.className = "btn ghost compact-btn";
    btnCheck.textContent = outcome?.checking ? "⏳" : "Check";
    btnCheck.disabled = Boolean(outcome?.checking);
    btnCheck.addEventListener("click", async () => {
      liveCheckOutcomes.set(entry.id, { checking: true });
      renderUniversalPoolList();
      try {
        const r = await sendMessageSafe({
          type: "PROBE_UNIVERSAL_KEY",
          apiKey: entry.apiKey,
          providerId: entry.providerId,
          baseUrl: entry.baseUrl,
          model: entry.model || prov.defaultModel
        });
        if (r?.usage) aiUsageState = r.usage;
        liveCheckOutcomes.set(entry.id, { checking: false, ...classifyProbeOutcome(r) });
      } catch (err) {
        liveCheckOutcomes.set(entry.id, {
          checking: false,
          ...classifyProbeOutcome({ ok: false, error: err?.message || String(err) })
        });
      }
      renderUniversalPoolList();
      renderProvidersHub();
    });

    const btnEdit = document.createElement("button");
    btnEdit.type = "button";
    btnEdit.className = "btn ghost compact-btn";
    btnEdit.title = "Đổi nhanh Model / Ghi chú";
    btnEdit.textContent = "✎";
    btnEdit.addEventListener("click", () => {
      editingKeyId = editingKeyId === entry.id ? null : entry.id;
      renderUniversalPoolList();
    });

    const btnDel = document.createElement("button");
    btnDel.type = "button";
    btnDel.className = "btn danger compact-btn";
    btnDel.title = "Xóa Key này";
    btnDel.textContent = pendingDeleteKeyId === entry.id ? "Xóa?" : "🗑";
    btnDel.addEventListener("click", async () => {
      if (pendingDeleteKeyId !== entry.id) {
        pendingDeleteKeyId = entry.id;
        renderUniversalPoolList();
        setTimeout(() => {
          if (pendingDeleteKeyId === entry.id) {
            pendingDeleteKeyId = null;
            renderUniversalPoolList();
          }
        }, 3500);
        return;
      }
      pendingDeleteKeyId = null;
      liveCheckOutcomes.delete(entry.id);
      settings.universalKeys.splice(idx, 1);
      await persistUniversalKeys();
      showToast("Đã xóa Key khỏi danh sách");
    });

    actsCol.append(sw, btnCheck, btnEdit, btnDel);
    row.append(brandCol, infoCol, actsCol);
    wrap.appendChild(row);
  }
}

async function runCheckAllKeysBatch() {
  const keys = settings?.universalKeys || [];
  if (keys.length === 0) {
    showToast("Chưa có Key nào trong danh sách để kiểm tra");
    return;
  }
  if (batchCheckAbortController) {
    batchCheckAbortController.abort();
  }
  batchCheckAbortController = new AbortController();
  const signal = batchCheckAbortController.signal;

  const btnStart = $("btn-check-all-keys");
  const btnStop = $("btn-stop-check-all");
  const progWrap = $("batch-check-progress-wrap");
  const progFill = $("batch-check-progress-fill");
  const progText = $("batch-check-progress-text");
  const sumBar = $("batch-check-summary");

  if (btnStart) {
    btnStart.disabled = true;
    btnStart.textContent = `⏳ Đang check 0/${keys.length} Key…`;
  }
  if (btnStop) btnStop.hidden = false;
  if (progWrap) progWrap.hidden = false;
  if (progFill) progFill.style.width = "4%";
  if (progText) progText.textContent = `⏳ Đang kiểm tra song song 0/${keys.length} Key (tối đa 3 luồng)…`;
  if (sumBar) sumBar.hidden = true;

  try {
    const summary = await runBatchKeyCheck(
      keys,
      async (entry) => {
        const prov = getProviderById(entry.providerId);
        const r = await sendMessageSafe({
          type: "PROBE_UNIVERSAL_KEY",
          apiKey: entry.apiKey,
          providerId: entry.providerId,
          baseUrl: entry.baseUrl,
          model: entry.model || prov.defaultModel
        });
        if (r?.usage) aiUsageState = r.usage;
        return r;
      },
      {
        concurrency: 3,
        signal,
        onItemStart: (entry) => {
          liveCheckOutcomes.set(entry.id, { checking: true });
          renderUniversalPoolList();
        },
        onItemDone: (itemRes) => {
          liveCheckOutcomes.set(itemRes.id, { checking: false, ...itemRes.classified });
          renderUniversalPoolList();
        },
        onProgress: ({ completed, total }) => {
          const pct = Math.round((completed / Math.max(1, total)) * 100);
          if (progFill) progFill.style.width = `${pct}%`;
          if (progText) progText.textContent = `⏳ Đang check ${completed}/${total} Key (${pct}%)…`;
          if (btnStart) btnStart.textContent = `⏳ Đang check ${completed}/${total}…`;
        }
      }
    );

    lastBatchSummary = summary;
    const deadCount = summary.invalidCount + summary.exhaustedCount;
    if (sumBar && $("batch-summary-text")) {
      sumBar.hidden = false;
      $("batch-summary-text").textContent = summary.aborted
        ? `⏹ Đã dừng (${summary.completed}/${summary.total}): ${summary.okCount} sống • ${summary.cooldownCount} cooldown • ${deadCount} lỗi`
        : `✅ Xong: ${summary.okCount} Key sống • ${summary.cooldownCount} Key cooldown • ${deadCount} Key lỗi/hết hạn`;
      if ($("batch-summary-actions")) $("batch-summary-actions").hidden = deadCount === 0;
    }
    renderUniversalPoolList();
    renderProvidersHub();
    showToast(`Đã kiểm tra xong ${summary.completed}/${summary.total} Key ✓`);
  } finally {
    batchCheckAbortController = null;
    if (btnStart) {
      btnStart.disabled = false;
      btnStart.textContent = "⚡ Check tất cả Key";
    }
    if (btnStop) btnStop.hidden = true;
    if (progWrap) progWrap.hidden = true;
  }
}

// ============================================================================
// PHẦN 3: BỘ ĐIỀU KHIỂN HIỆN / ẨN TẤT CẢ MỤC (CÓ LƯU TRẠNG THÁI BỀN VỮNG)
// ============================================================================
async function loadAccordionStatesFromStorage() {
  try {
    const raw = await new Promise((resolve) => chrome.storage.local.get([ACCORDION_STORAGE_KEY], resolve));
    const saved = raw?.[ACCORDION_STORAGE_KEY];
    if (saved && typeof saved === "object") {
      accordionStates = { ...saved };
      for (const id of AI_ACCORDION_IDS) {
        const el = $(id);
        if (el && typeof accordionStates[id] === "boolean") el.open = accordionStates[id];
      }
      document.querySelectorAll("#sec-profile details.profile-item").forEach((el) => {
        const pid = `profile_${el.dataset.profileItem}`;
        if (typeof accordionStates[pid] === "boolean") el.open = accordionStates[pid];
      });
    }
  } catch {
    // Ignore storage read error
  }
  syncToggleAllButtons();
}

function saveAccordionStatesToStorage() {
  try {
    chrome.storage.local.set({ [ACCORDION_STORAGE_KEY]: accordionStates });
  } catch {
    // Ignore
  }
}

function readCurrentAiAccordionMap() {
  const map = {};
  for (const id of AI_ACCORDION_IDS) {
    const el = $(id);
    if (el) map[id] = Boolean(el.open);
  }
  return map;
}

function readCurrentProfileAccordionMap() {
  const map = {};
  document.querySelectorAll("#sec-profile details.profile-item").forEach((el) => {
    map[`profile_${el.dataset.profileItem}`] = Boolean(el.open);
  });
  return map;
}

function syncToggleAllButtons() {
  const aiAct = computeAllSectionsAction(readCurrentAiAccordionMap());
  if ($("btn-ai-toggle-all-top")) $("btn-ai-toggle-all-top").textContent = aiAct.buttonLabel;
  if ($("btn-ai-toggle-all-mid")) $("btn-ai-toggle-all-mid").textContent = aiAct.buttonLabel;

  const profAct = computeAllSectionsAction(readCurrentProfileAccordionMap());
  if ($("btn-profile-toggle-all")) $("btn-profile-toggle-all").textContent = profAct.buttonLabel;
}

function toggleAllAiSections() {
  const act = computeAllSectionsAction(readCurrentAiAccordionMap());
  accordionStates = applyAllSectionsState(AI_ACCORDION_IDS, act.nextOpen, accordionStates);
  for (const id of AI_ACCORDION_IDS) {
    const el = $(id);
    if (el) {
      el.open = act.nextOpen;
      if (act.nextOpen) hydrateAccordionContent(id);
    }
  }
  saveAccordionStatesToStorage();
  syncToggleAllButtons();
  showToast(act.nextOpen ? "Đã mở tất cả các mục AI 📂" : "Đã thu gọn tất cả các mục phụ 📁");
}

function toggleAllProfileSections() {
  const curMap = readCurrentProfileAccordionMap();
  const ids = Object.keys(curMap);
  const act = computeAllSectionsAction(curMap);
  accordionStates = applyAllSectionsState(ids, act.nextOpen, accordionStates);
  document.querySelectorAll("#sec-profile details.profile-item").forEach((el) => {
    el.open = act.nextOpen;
  });
  saveAccordionStatesToStorage();
  syncToggleAllButtons();
  showToast(act.nextOpen ? "Đã mở toàn bộ 11 mục Cài đặt 📂" : "Đã thu gọn toàn bộ 11 mục 📁");
}

async function persistUniversalKeys() {
  lastSelfWriteTs = Date.now();
  const payload = {
    universalKeys: settings.universalKeys || [],
    poolMode: $("opt-pool-mode")?.value || settings.poolMode || "parallel_all",
    perKeyConcurrency: Math.max(1, Math.min(3, Number($("opt-per-key-concurrency")?.value) || 2))
  };
  let res = null;
  try {
    res = await sendMessageSafe({ type: "SAVE_UNIVERSAL_KEYS", ...payload }, { retries: 1, timeoutMs: 5000 });
  } catch {
    res = null;
  }
  if (res?.ok) {
    settings = res.settings;
    universalKeyStatus = res.universalKeyStatus || [];
    poolMetrics = res.poolMetrics || null;
    if (res.usage) aiUsageState = res.usage;
  } else {
    settings = await saveSettingsLocal(payload).catch(() => settings);
  }
  renderUniversalPoolList();
  renderProvidersHub();
}

async function refreshPoolStatus() {
  const res = await sendMessageSafe({ type: "GET_UNIVERSAL_POOL_STATE" }).catch(() => null);
  if (res?.ok) {
    settings.universalKeys = res.universalKeys || settings.universalKeys || [];
    universalKeyStatus = res.universalKeyStatus || [];
    poolMetrics = res.poolMetrics || null;
    if (res.usage) aiUsageState = res.usage;
    renderUniversalPoolList();
    renderProvidersHub();
  }
}

// ============================================================================
// 4-TIER COMPACT AI HUB: STICKY STRIP, 1-CLICK PRESETS, COMPACT GRID, DRAWER & 4 ACCORDIONS
// ============================================================================
function renderStickyStripAndAccordionsMeta() {
  if (!settings) return;
  const isManual = settings.poolMode === "manual";
  $("btn-mode-auto")?.classList.toggle("active", !isManual);
  $("btn-mode-manual")?.classList.toggle("active", isManual);

  const uniKeys = settings.universalKeys || [];
  const enabledKeys = uniKeys.filter((k) => k && k.enabled !== false);
  const provCount = new Set(enabledKeys.map((k) => k.providerId)).size;
  const perKey = Math.max(1, Math.min(3, Number(settings.perKeyConcurrency) || 2));
  const totalThreads = isManual
    ? Math.max(1, Math.min(12, Number(settings.manualMaxConcurrency) || 3))
    : Math.min(14, Math.max(2, Math.max(1, enabledKeys.length) * perKey));

  let todayImages = 0;
  let todayTokens = 0;
  let todayCost = 0;
  if (aiUsageState?.providers) {
    for (const pRec of Object.values(aiUsageState.providers)) {
      todayImages += Number(pRec?.today?.imagesTranslated || 0);
      todayTokens += Number(pRec?.today?.totalTokens || 0);
      todayCost += Number(pRec?.today?.estimatedCostUsd || 0);
    }
  }

  if ($("kpi-chip-keys")) $("kpi-chip-keys").textContent = `🟢 ${enabledKeys.length} Key • ${provCount} Hãng`;
  if ($("kpi-chip-threads")) $("kpi-chip-threads").textContent = `⚡ ${totalThreads} luồng`;
  if ($("kpi-chip-images")) $("kpi-chip-images").textContent = `🖼 ${todayImages} ảnh`;

  // Accordion summary badges
  if ($("acc-speed-meta")) {
    const batchN = settings.enableTurboManhwaBatch === false ? 1 : Number(settings.manhwaBatchSize) || 4;
    $("acc-speed-meta").textContent =
      `Gộp ${batchN} ảnh • Tiết kiệm Token: ${settings.smartTokenSaver !== false ? "Bật" : "Tắt"} • ${perKey} luồng/Key`;
  }
  if ($("acc-params-meta")) {
    $("acc-params-meta").textContent =
      `Temp ${Number(settings.temperature ?? 0.25).toFixed(2)} • Ngữ cảnh ${settings.contextWindowSize ?? 10} câu • ${settings.maxOutputTokens ?? 2048} tok`;
  }
  if ($("acc-style-meta")) {
    const styleObj = COMIC_STYLE_PRESETS.find((c) => c.id === (settings.comicStyle || "auto")) || COMIC_STYLE_PRESETS[0];
    $("acc-style-meta").textContent = `${styleObj.label.split("(")[0].trim()} • ${(settings.glossary || []).length} thuật ngữ`;
  }
  if ($("acc-stats-meta")) {
    $("acc-stats-meta").textContent = `Hôm nay: ${todayImages} ảnh • ${formatCompactNumber(todayTokens)} tok • $${todayCost.toFixed(2)}`;
  }
}

function renderSmartAiPresetsStrip() {
  const strip = $("ai-presets-strip");
  if (!strip || !settings) return;
  strip.textContent = "";
  for (const preset of SMART_AI_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `preset-chip${settings.activeAiPreset === preset.id ? " active" : ""}`;
    btn.dataset.presetId = preset.id;
    btn.title = preset.desc;
    btn.textContent = preset.label;
    btn.addEventListener("click", async () => {
      const applied = applySmartAiPreset(preset.id, settings);
      if (!applied) return;
      await saveSettings(applied.patch);
      populateForm();
      showToast(`Đã áp dụng đề xuất "${preset.label}" ✓`);
    });
    strip.appendChild(btn);
  }
}

function renderAiAccordionChips() {
  if (!settings) return;

  // 1. Image compression chips
  const compWrap = $("chips-img-compress");
  if (compWrap) {
    compWrap.textContent = "";
    const curW = Number(settings.maxImageWidth) || 860;
    for (const c of IMAGE_COMPRESSION_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `option-chip${curW === c.maxImageWidth ? " active" : ""}`;
      b.textContent = c.label;
      b.addEventListener("click", async () => {
        await saveSettings({ maxImageWidth: c.maxImageWidth, jpegQuality: c.jpegQuality });
        populateForm();
        showToast(`Mức nén ảnh: ${c.label}`);
      });
      compWrap.appendChild(b);
    }
  }

  // 2. Manhwa batch chips
  const batchWrap = $("chips-manhwa-batch");
  if (batchWrap) {
    batchWrap.textContent = "";
    const curB = settings.enableTurboManhwaBatch === false ? 1 : Number(settings.manhwaBatchSize) || 4;
    for (const m of MANHWA_BATCH_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `option-chip${curB === m.value ? " active" : ""}`;
      b.textContent = m.label;
      b.addEventListener("click", async () => {
        await saveSettings({ manhwaBatchSize: m.value, enableTurboManhwaBatch: m.value > 1 });
        populateForm();
      });
      batchWrap.appendChild(b);
    }
  }

  // 3. Hybrid OCR helper dropdown
  populateSelect(
    $("opt-hybrid-ocr-provider"),
    AI_PROVIDERS.filter((p) => p.supportsVision),
    settings.hybridVisionHelperProvider || "gemini",
    (p) => `${p.name} (${p.shortBadge})`,
    (p) => p.id
  );

  // 4. Temperature chips + slider
  const tempWrap = $("chips-temperature");
  const curTemp = Number(settings.temperature ?? 0.25);
  if ($("opt-temperature")) $("opt-temperature").value = String(curTemp);
  if ($("val-temperature")) $("val-temperature").textContent = curTemp.toFixed(2);
  if (tempWrap) {
    tempWrap.textContent = "";
    for (const t of TEMPERATURE_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `option-chip${Math.abs(curTemp - t.value) < 0.03 ? " active" : ""}`;
      b.textContent = t.label;
      b.addEventListener("click", async () => {
        await saveSettings({ temperature: t.value });
        renderAiAccordionChips();
        renderStickyStripAndAccordionsMeta();
      });
      tempWrap.appendChild(b);
    }
  }

  // 5. Rolling context window chips
  const ctxWrap = $("chips-context-window");
  if (ctxWrap) {
    ctxWrap.textContent = "";
    const curCtx = Number(settings.contextWindowSize ?? 10);
    for (const c of CONTEXT_WINDOW_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `option-chip${curCtx === c.value ? " active" : ""}`;
      b.textContent = c.label;
      b.addEventListener("click", async () => {
        await saveSettings({ contextWindowSize: c.value });
        renderAiAccordionChips();
        renderStickyStripAndAccordionsMeta();
      });
      ctxWrap.appendChild(b);
    }
  }

  // 6. Output tokens chips
  const tokWrap = $("chips-output-tokens");
  if (tokWrap) {
    tokWrap.textContent = "";
    const curTok = Number(settings.maxOutputTokens ?? 2048);
    for (const o of OUTPUT_TOKEN_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `option-chip${curTok === o.value ? " active" : ""}`;
      b.textContent = o.label;
      b.addEventListener("click", async () => {
        await saveSettings({ maxOutputTokens: o.value });
        renderAiAccordionChips();
        renderStickyStripAndAccordionsMeta();
      });
      tokWrap.appendChild(b);
    }
  }

  // 7. Safety threshold chips
  const safWrap = $("chips-safety-mode");
  if (safWrap) {
    safWrap.textContent = "";
    const curSaf = settings.safetyMode || "relaxed";
    for (const s of SAFETY_THRESHOLD_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `option-chip${curSaf === s.id ? " active" : ""}`;
      b.textContent = s.label;
      b.addEventListener("click", async () => {
        await saveSettings({ safetyMode: s.id });
        renderAiAccordionChips();
      });
      safWrap.appendChild(b);
    }
  }

  // 8. Comic Style chips (6 presets)
  const styleWrap = $("chips-comic-style");
  if (styleWrap) {
    styleWrap.textContent = "";
    const curStyle = settings.comicStyle || "auto";
    for (const st of COMIC_STYLE_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `option-chip${curStyle === st.id ? " active" : ""}`;
      b.textContent = st.id === "auto" ? "⭐ Tự động" : st.label.split("(")[0].trim();
      b.addEventListener("click", async () => {
        await saveSettings({ comicStyle: st.id });
        if ($("opt-comic-style")) $("opt-comic-style").value = st.id;
        renderAiAccordionChips();
        renderStickyStripAndAccordionsMeta();
      });
      styleWrap.appendChild(b);
    }
  }

  // 9. Pronoun Rule chips
  const proWrap = $("chips-pronoun-rule");
  if (proWrap) {
    proWrap.textContent = "";
    const curPro = settings.pronounRule || "auto";
    for (const pr of PRONOUN_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `option-chip${curPro === pr.id ? " active" : ""}`;
      b.textContent = pr.label;
      b.addEventListener("click", async () => {
        await saveSettings({ pronounRule: pr.id });
        renderAiAccordionChips();
      });
      proWrap.appendChild(b);
    }
  }

  // 10. Provider Priority Reorder List (↑ / ↓)
  const prioWrap = $("provider-priority-list");
  if (prioWrap) {
    prioWrap.textContent = "";
    const order = (settings.providerFallbackOrder || []).slice(0, 8);
    order.forEach((pid, idx) => {
      const p = getProviderById(pid);
      const item = document.createElement("div");
      item.className = "priority-item";
      const lbl = document.createElement("span");
      lbl.textContent = `${idx + 1}. ${p.shortName}`;
      const up = document.createElement("button");
      up.type = "button";
      up.textContent = "↑";
      up.disabled = idx === 0;
      up.addEventListener("click", async () => {
        const next = [...(settings.providerFallbackOrder || [])];
        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
        await saveSettings({ providerFallbackOrder: next });
        renderAiAccordionChips();
      });
      const down = document.createElement("button");
      down.type = "button";
      down.textContent = "↓";
      down.disabled = idx === order.length - 1;
      down.addEventListener("click", async () => {
        const next = [...(settings.providerFallbackOrder || [])];
        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
        await saveSettings({ providerFallbackOrder: next });
        renderAiAccordionChips();
      });
      item.append(lbl, up, down);
      prioWrap.appendChild(item);
    });
  }
}

function renderAiStatsTable() {
  const tbody = $("ai-stats-tbody");
  if (!tbody || !settings) return;
  tbody.textContent = "";
  for (const p of AI_PROVIDERS) {
    const pStats = aiUsageState?.providers?.[p.id];
    const td = pStats?.today || { imagesTranslated: 0, requestsTotal: 0, requestsSuccess: 0, requestsError429: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, estimatedCostUsd: 0 };
    const all = pStats?.allTime || { imagesTranslated: 0 };
    const keyCount = (settings.universalKeys || []).filter((k) => k.providerId === p.id && k.enabled !== false).length;
    if (keyCount === 0 && td.requestsTotal === 0 && all.imagesTranslated === 0) continue;

    const tr = document.createElement("tr");
    const cells = [
      `${p.shortName} (${keyCount} Key)`,
      p.shortBadge || "FREE",
      `${td.imagesTranslated} / ${all.imagesTranslated}`,
      `${td.requestsSuccess || td.requestsTotal} / ${td.requestsError429 || 0}`,
      `${formatCompactNumber(td.inputTokens || 0)} / ${formatCompactNumber(td.outputTokens || 0)}`,
      pStats?.lastQuotaSnapshot?.summary || (p.pricingTier === "free" ? "Free Tier" : "Theo Credit"),
      p.pricingTier === "free" || td.estimatedCostUsd === 0 ? "$0.00" : `$${td.estimatedCostUsd.toFixed(4)}`
    ];
    for (const txt of cells) {
      const cell = document.createElement("td");
      cell.textContent = txt;
      tr.appendChild(cell);
    }
    tbody.appendChild(tr);
  }
  if (tbody.children.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.textContent = "Chưa có Key đang hoạt động hoặc dữ liệu dịch trong phiên này.";
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
}

function renderProvidersHub() {
  const grid = $("providers-grid");
  if (!grid || !settings) return;
  renderStickyStripAndAccordionsMeta();
  if ($("acc-ai-stats")?.open) renderAiStatsTable();

  const uniKeys = settings.universalKeys || [];
  const statusById = new Map((universalKeyStatus || []).map((s) => [s.id, s]));

  const keysByProv = new Map();
  for (const k of uniKeys) {
    if (!keysByProv.has(k.providerId)) keysByProv.set(k.providerId, []);
    keysByProv.get(k.providerId).push(k);
  }

  const enabledKeys = uniKeys.filter((k) => k.enabled !== false);
  const pooledProviders = new Set(enabledKeys.map((k) => k.providerId)).size;
  if ($("ai-hub-active-summary")) {
    $("ai-hub-active-summary").textContent =
      `${enabledKeys.length} Key đang bật từ ${pooledProviders}/${AI_PROVIDERS.length} nền tảng • Chạm thẻ hãng bất kỳ để chọn Model & quản lý Key`;
  }

  const list = filterProvidersByTier(providerFilter, settings.providerConfigs || {}, uniKeys, providerSearchQuery);
  const frag = document.createDocumentFragment ? document.createDocumentFragment() : null;
  grid.textContent = "";

  for (const p of list) {
    const pKeys = keysByProv.get(p.id) || [];
    const activePKeys = pKeys.filter((k) => k.enabled !== false);
    const hasKeys = pKeys.length > 0;
    const anyHealthy = activePKeys.some((k) => (statusById.get(k.id)?.status || "healthy") === "healthy");
    const anyCooldown = activePKeys.some((k) => statusById.get(k.id)?.status === "cooldown");

    const pStats = aiUsageState?.providers?.[p.id];
    const tdImgs = pStats?.today?.imagesTranslated || 0;
    const curModel = activePKeys[0]?.model || pKeys[0]?.model || p.defaultModel;

    const card = document.createElement("div");
    card.className = `cp-card${activePKeys.length > 0 ? " has-keys" : ""}`;
    card.dataset.providerId = p.id;

    // ROW 1: Dot + Truncated Name + Short Pill (FREE/MIX/PAID) + Mini Switch (ZERO OVERFLOW!)
    const row1 = document.createElement("div");
    row1.className = "cp-row-1";

    const dot = document.createElement("span");
    dot.className = `cp-dot ${
      activePKeys.length > 0 ? (anyHealthy ? "ok" : anyCooldown ? "warn" : "err") : ""
    }`;

    const nameEl = document.createElement("span");
    nameEl.className = "cp-name";
    nameEl.textContent = p.name;
    nameEl.title = p.name;

    const pill = document.createElement("span");
    pill.className = `mini-pill ${p.pricingTier}`;
    pill.textContent = p.shortBadge || (p.pricingTier === "free" ? "FREE" : p.pricingTier === "paid" ? "PAID" : "MIX");

    const sw = document.createElement("label");
    sw.className = "mini-switch";
    sw.title = hasKeys ? "Bật/tắt hãng này trong Auto Pool" : "Chưa có Key — chạm thẻ để thêm";
    sw.addEventListener("click", (e) => e.stopPropagation());
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = activePKeys.length > 0;
    chk.disabled = !hasKeys;
    chk.addEventListener("change", async () => {
      for (const k of settings.universalKeys || []) {
        if (k.providerId === p.id) k.enabled = chk.checked;
      }
      await persistUniversalKeys();
      showToast(`${chk.checked ? "Đã bật" : "Đã tắt"} ${p.shortName} trong Pool`);
    });
    const sl = document.createElement("span");
    sl.className = "mini-slider";
    sw.append(chk, sl);

    row1.append(dot, nameEl, pill, sw);

    // ROW 2: Crisp 1-line truncated summary
    const row2 = document.createElement("div");
    row2.className = "cp-row-2";
    if (hasKeys) {
      const shortModel = curModel.split("/").pop();
      row2.textContent = `${pKeys.length} Key • ${shortModel} • ${tdImgs} ảnh`;
    } else if (p.recommendedOrder <= 4) {
      row2.textContent = "⭐ Đề xuất Free • Chạm để thêm";
    } else {
      row2.textContent = p.hybridTwoStep ? "📝 Dịch 2 bước • Chạm gắn Key" : "Chạm để gắn Key";
    }
    row2.title = row2.textContent;

    card.append(row1, row2);
    card.addEventListener("click", () => openProviderDrawer(p.id));
    if (frag) frag.appendChild(card);
    else grid.appendChild(card);
  }
  if (frag) grid.appendChild(frag);
}

// ============================================================================
// FOCUSED PROVIDER DETAIL DRAWER (PC SIDE DRAWER / ANDROID BOTTOM SHEET)
// ============================================================================
function renderDrawerModelDropdown(provider, selectedModelId) {
  const sel = $("drawer-model-select");
  if (!sel) return;
  sel.textContent = "";

  const catalogModels = provider.models || [];
  const merged = [...catalogModels];
  for (const apiM of drawerFetchedModels || []) {
    const id = apiM?.id || apiM;
    if (id && !merged.some((m) => m.id === id)) {
      merged.push({
        id,
        label: `${apiM.displayName || id} (Từ API)`,
        group: "vision_fast",
        free: provider.pricingTier === "free" || id.endsWith(":free"),
        vision: provider.supportsVision,
        speed: "API Live",
        advice: "Model lấy trực tiếp từ tài khoản API của bạn"
      });
    }
  }

  for (const grp of MODEL_GROUPS) {
    const groupItems = merged.filter((m) => (m.group || (m.recommended ? "recommended" : "vision_fast")) === grp.id);
    if (groupItems.length === 0) continue;
    const og = document.createElement("optgroup");
    og.label = grp.label;
    for (const m of groupItems) {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = m.label || m.id;
      if (m.id === selectedModelId) opt.selected = true;
      og.appendChild(opt);
    }
    sel.appendChild(og);
  }

  if (selectedModelId && ![...sel.options].some((o) => o.value === selectedModelId)) {
    const customOpt = document.createElement("option");
    customOpt.value = selectedModelId;
    customOpt.textContent = `${selectedModelId} (Tùy chỉnh)`;
    customOpt.selected = true;
    sel.prepend(customOpt);
  }

  updateDrawerModelAdvice(provider, sel.value || selectedModelId || provider.defaultModel);
}

function updateDrawerModelAdvice(provider, modelId) {
  const el = $("drawer-model-advice");
  if (!el) return;
  const info = getModelInfo(provider.id, modelId);
  const visTxt = info.vision ? "👁 Vision trực tiếp" : "📝 Dịch 2 bước (Text)";
  const freeTxt = info.free ? "🆓 Miễn phí" : "💳 Trả phí";
  el.textContent = `${visTxt} • ⚡ Tốc độ: ${info.speed || "Nhanh"} • ${freeTxt} • ${info.advice || provider.pricingDesc}`;
}

function openProviderDrawer(providerId) {
  activeDrawerProviderId = providerId;
  drawerFetchedModels = [];
  const p = getProviderById(providerId);
  const backdrop = $("provider-drawer-backdrop");
  if (!backdrop) return;
  backdrop.hidden = false;

  $("drawer-provider-title").textContent = p.name;
  const badge = $("drawer-tier-badge");
  badge.className = `mini-pill ${p.pricingTier}`;
  badge.textContent = p.pricingBadge;
  $("drawer-key-link").href = p.keyUrl;
  $("drawer-usage-link").href = p.usageUrl;

  const pKeys = (settings.universalKeys || []).filter((k) => k.providerId === p.id);
  const activeModel = pKeys[0]?.model || settings.providerConfigs?.[p.id]?.model || getRecommendedModelForProvider(p.id)?.id || p.defaultModel;
  const activeBase = pKeys[0]?.baseUrl || settings.providerConfigs?.[p.id]?.baseUrl || p.baseUrl;

  // 1-Click Quick Recommended Model Chips (2–3 chips)
  const quickWrap = $("drawer-quick-models");
  if (quickWrap) {
    quickWrap.textContent = "";
    for (const m of getQuickRecommendedModels(p.id)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `option-chip${m.id === activeModel ? " active" : ""}`;
      b.textContent = m.shortLabel || m.id;
      b.title = m.advice || m.label;
      b.addEventListener("click", () => {
        if ($("drawer-model-select")) $("drawer-model-select").value = m.id;
        if ($("drawer-custom-model")) $("drawer-custom-model").value = "";
        quickWrap.querySelectorAll(".option-chip").forEach((x) => x.classList.toggle("active", x === b));
        updateDrawerModelAdvice(p, m.id);
      });
      quickWrap.appendChild(b);
    }
  }

  renderDrawerModelDropdown(p, activeModel);
  if ($("drawer-custom-model")) $("drawer-custom-model").value = "";
  if ($("drawer-base-url")) $("drawer-base-url").value = activeBase;

  // Local / Proxy 1-click templates for ollama & custom
  const tplWrap = $("drawer-proxy-templates");
  if (tplWrap) {
    tplWrap.hidden = !(p.id === "custom" || p.id === "ollama");
    tplWrap.textContent = "";
    if (!tplWrap.hidden) {
      for (const tpl of LOCAL_PROXY_TEMPLATES) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "option-chip";
        b.textContent = `⚡ ${tpl.label}`;
        b.addEventListener("click", () => {
          $("drawer-base-url").value = tpl.baseUrl;
          $("drawer-custom-model").value = tpl.model;
          showToast(`Đã nạp mẫu ${tpl.label}`);
        });
        tplWrap.appendChild(b);
      }
    }
  }

  renderDrawerKeysList(p);

  const pStats = aiUsageState?.providers?.[p.id]?.today || { imagesTranslated: 0, totalTokens: 0, estimatedCostUsd: 0 };
  if ($("drawer-mini-stats")) {
    $("drawer-mini-stats").textContent =
      `Hôm nay: ${pStats.imagesTranslated} ảnh • ${formatCompactNumber(pStats.totalTokens)} tok • $${(pStats.estimatedCostUsd || 0).toFixed(3)}`;
  }
}

function renderDrawerKeysList(provider) {
  const wrap = $("drawer-keys-list");
  if (!wrap) return;
  wrap.textContent = "";
  const statusById = new Map((universalKeyStatus || []).map((s) => [s.id, s]));
  const allKeys = settings.universalKeys || [];
  const indices = [];
  allKeys.forEach((k, idx) => {
    if (k.providerId === provider.id) indices.push(idx);
  });

  if (indices.length === 0) {
    const empty = document.createElement("div");
    empty.className = "profile-meta";
    empty.textContent = `Chưa có API Key cho ${provider.name}. Bấm "🔑 Lấy Key ↗" ở góc trên rồi dán vào ô bên dưới.`;
    wrap.appendChild(empty);
    return;
  }

  for (const idx of indices) {
    const entry = allKeys[idx];
    const masked = maskApiKey(entry.apiKey || "local");
    const live = statusById.get(entry.id);
    const kStats = aiUsageState?.providers?.[provider.id]?.keys?.[masked]?.today || { imagesTranslated: 0 };

    const row = document.createElement("div");
    row.className = "dk-row";

    const kEl = document.createElement("span");
    kEl.className = "dk-key";
    kEl.textContent = masked;

    const meta = document.createElement("span");
    meta.className = "dk-meta";
    const stIcon = !entry.enabled ? "⚪" : live?.status === "invalid" ? "🔴" : live?.status === "cooldown" ? "🟡" : "🟢";
    meta.textContent = `${stIcon} ${kStats.imagesTranslated} ảnh • ${(entry.model || provider.defaultModel).split("/").pop()}`;

    const btnChk = document.createElement("button");
    btnChk.type = "button";
    btnChk.className = "btn ghost compact-btn";
    btnChk.textContent = "Check";
    btnChk.addEventListener("click", async () => {
      btnChk.disabled = true;
      btnChk.textContent = "⏳";
      try {
        const r = await sendMessageSafe({
          type: "PROBE_UNIVERSAL_KEY",
          apiKey: entry.apiKey,
          providerId: provider.id,
          baseUrl: entry.baseUrl,
          model: entry.model || provider.defaultModel
        });
        if (r?.usage) aiUsageState = r.usage;
        meta.textContent = `${r.ok ? "🟢" : "🔴"} ${r.latencyMs || 0}ms • ${r.summary || r.error || ""}`;
      } finally {
        btnChk.disabled = false;
        btnChk.textContent = "Check";
      }
    });

    const sw = document.createElement("label");
    sw.className = "mini-switch";
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = entry.enabled !== false;
    chk.addEventListener("change", async () => {
      settings.universalKeys[idx].enabled = chk.checked;
      await persistUniversalKeys();
      renderDrawerKeysList(provider);
    });
    const sl = document.createElement("span");
    sl.className = "mini-slider";
    sw.append(chk, sl);

    const btnDel = document.createElement("button");
    btnDel.type = "button";
    btnDel.className = "btn warn compact-btn";
    btnDel.textContent = "🗑";
    btnDel.addEventListener("click", async () => {
      settings.universalKeys.splice(idx, 1);
      await persistUniversalKeys();
      renderDrawerKeysList(provider);
      showToast("Đã xóa Key");
    });

    row.append(kEl, meta, btnChk, sw, btnDel);
    wrap.appendChild(row);
  }
}

function closeProviderDrawer() {
  activeDrawerProviderId = null;
  if ($("provider-drawer-backdrop")) $("provider-drawer-backdrop").hidden = true;
}

// ============================================================================
// ADGUARD 6-CATEGORY UI + FILTERING LOG
// ============================================================================
function renderAdblockCategories() {
  const wrap = $("adblock-categories-grid");
  if (!wrap) return;
  const cats = { ...DEFAULT_ADBLOCK_CATEGORIES, ...(settings?.adblockCategories || {}) };
  wrap.textContent = "";

  for (const cat of ADBLOCK_CATEGORY_META) {
    const card = document.createElement("div");
    card.className = "adcat-card";
    const lbl = document.createElement("label");
    lbl.className = "chk";
    const inp = document.createElement("input");
    inp.type = "checkbox";
    inp.id = `adblock-cat-${cat.id}`;
    inp.checked = cats[cat.id] !== false;
    inp.addEventListener("change", async () => {
      const next = { ...(settings.adblockCategories || DEFAULT_ADBLOCK_CATEGORIES), [cat.id]: inp.checked };
      const r = await sendMessageSafe({ type: "ADBLOCK_SET_CATEGORIES", categories: next });
      if (r?.ok) {
        settings.adblockCategories = r.categories;
        showToast(`Đã ${inp.checked ? "bật" : "tắt"} nhóm ${cat.name}`);
      }
    });
    const textWrap = document.createElement("span");
    const strong = document.createElement("strong");
    strong.textContent = cat.name;
    const sub = document.createElement("div");
    sub.className = "profile-meta";
    sub.textContent = cat.desc;
    textWrap.append(strong, sub);
    lbl.append(inp, textWrap);
    card.appendChild(lbl);
    wrap.appendChild(card);
  }
}

async function refreshAdblockLog() {
  const box = $("adblock-log-list");
  if (!box) return;
  const res = await sendMessageSafe({ type: "ADBLOCK_GET_LOG" }).catch(() => null);
  const log = res?.log || [];
  if (log.length === 0) {
    box.textContent = "Chưa có mục nào trong nhật ký lọc phiên này.";
    return;
  }
  box.textContent = log
    .map((e) => {
      const t = new Date(e.ts || Date.now()).toLocaleTimeString("vi-VN");
      return `[${t}] [${e.category || "base"}] ${e.url || e.rule}`;
    })
    .join("\n");
}

// ============================================================================
// COLOR PREVIEW SANDBOX, GLOSSARY, PROFILES, CACHE & BACKUP
// ============================================================================
const PREVIEW_SCENARIOS = [
  { label: "1. Nền trắng", sample: "TÔI ĐÃ HIỂU RỒI!", zone: () => buildSolidZoneFromHex("#FFFFFF"), type: "speech" },
  { label: "2. Nền đen tuyền", sample: "KẾT THÚC RỒI!", zone: () => buildSolidZoneFromHex("#0A0A0A"), type: "speech", darkBgHint: true },
  { label: "3. Bóng gai ruột trắng", sample: "CHỈ LÀ MƠ SAO?!", zone: () => buildSolidZoneFromHex("#FFFFFF", { isSpikyWhiteCore: true }), type: "speech", stageCls: "spiky" },
  { label: "4. RPG Xanh tối", sample: "[HỆ THỐNG] THĂNG CẤP!", zone: () => buildSolidZoneFromHex("#0B192C"), type: "narration", darkBgHint: true },
  { label: "5. Nền vàng/be", sample: "CẨN THẬN PHÍA SAU!", zone: () => buildSolidZoneFromHex("#FACC15"), type: "narration" },
  { label: "6. Hồng pastel", sample: "Cảm ơn cậu nhiều lắm…", zone: () => buildSolidZoneFromHex("#FCE7F3"), type: "thought" },
  {
    label: "7. Gradient Trắng→Đen",
    sample: "BÓNG TỐI TRÀN VỀ",
    zone: () =>
      buildSolidZoneFromHex("#808080", {
        isGradient: true,
        gradientStops: { top: [255, 255, 255], mid: [130, 130, 130], bottom: [15, 15, 18] }
      }),
    type: "speech",
    bgCss: "linear-gradient(180deg, #FFFFFF 0%, #828282 50%, #0F0F12 100%)"
  },
  {
    label: "8. SFX + Màu nhấn đỏ",
    sample: "BỤP!! SÁT KHÍ!",
    zone: () => buildSolidZoneFromHex("#7F1D1D", { bgStdDev: 72 }),
    type: "sfx",
    stageCls: "sfx-bg",
    fgColorHint: "#DC2626"
  }
];

function renderColorPreviewSandbox() {
  const grid = $("color-preview-grid");
  if (!grid) return;
  const preset = $("opt-color-preset")?.value || settings?.colorPreset || "standard";
  const customDarkBgTextColor = $("opt-dark-bg-color")?.value || settings?.darkBgTextColor || "#FFE600";
  const preserveAccentColor = $("opt-preserve-accent")?.checked !== false;

  grid.textContent = "";
  for (const sc of PREVIEW_SCENARIOS) {
    const z = sc.zone();
    const st = resolveAdaptiveTextStyle(z, {
      type: sc.type,
      darkBgHint: Boolean(sc.darkBgHint),
      fgColorHint: sc.fgColorHint || null,
      text: sc.sample,
      fontSize: 14,
      preset,
      customDarkBgTextColor,
      preserveAccentColor
    });

    const tile = document.createElement("div");
    tile.className = "preview-tile";
    const stage = document.createElement("div");
    stage.className = `preview-stage ${sc.stageCls || ""}`;
    if (sc.bgCss) stage.style.background = sc.bgCss;
    else if (!sc.stageCls) stage.style.background = st.backdropHex || "#FFFFFF";

    const span = document.createElement("span");
    span.textContent = sc.sample;
    span.style.color = st.fillColor;
    if (st.strokeColor && st.strokeWidth > 0) {
      const sw = Math.max(1.5, Math.min(3, st.strokeWidth * 0.6));
      span.style.webkitTextStroke = `${sw}px ${st.strokeColor}`;
      span.style.paintOrder = "stroke fill";
    }
    stage.appendChild(span);

    const meta = document.createElement("div");
    meta.className = "preview-meta";
    const lbl = document.createElement("span");
    lbl.textContent = sc.label;
    const cr = document.createElement("strong");
    cr.textContent = st.backdropMode === "NONE" ? "NO-BOX" : `${st.contrast}:1`;
    meta.append(lbl, cr);
    tile.append(stage, meta);
    grid.appendChild(tile);
  }
}

function renderGlossary() {
  const wrap = $("glossary-list");
  wrap.textContent = "";
  const list = settings.glossary || [];
  if (list.length === 0) appendGlossaryRow({ source: "", target: "", note: "" });
  else list.forEach((g) => appendGlossaryRow(g));
}

function appendGlossaryRow(g = { source: "", target: "", note: "" }) {
  const row = document.createElement("div");
  row.className = "glossary-row";
  const src = document.createElement("input");
  src.placeholder = "Từ gốc (VD: Qi)";
  src.value = g.source || "";
  const tgt = document.createElement("input");
  tgt.placeholder = "Bản dịch (VD: Linh khí)";
  tgt.value = g.target || "";
  const note = document.createElement("input");
  note.placeholder = "Ghi chú (tùy chọn)";
  note.value = g.note || "";
  const del = document.createElement("button");
  del.className = "btn warn";
  del.type = "button";
  del.textContent = "×";
  del.addEventListener("click", () => row.remove());
  row.append(src, tgt, note, del);
  $("glossary-list").appendChild(row);
}

function renderProfiles() {
  const wrap = $("profiles-list");
  wrap.textContent = "";
  const entries = Object.entries(settings.seriesProfiles || {});
  if (entries.length === 0) {
    const p = document.createElement("p");
    p.className = "desc";
    p.textContent = "Chưa có hồ sơ bộ truyện nào. Hãy mở tab 'Hồ sơ NV' trong Popup hoặc nút 'NV' trên thanh Dock khi đọc truyện để thêm.";
    wrap.appendChild(p);
    return;
  }
  for (const [seriesId, prof] of entries) {
    const card = document.createElement("div");
    card.className = "profile-card";
    const info = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = prof.title || seriesId;
    const meta = document.createElement("div");
    meta.className = "profile-meta";
    meta.textContent = `${seriesId} · ${(prof.characters || []).length} nhân vật khóa xưng hô`;
    info.append(title, meta);
    const del = document.createElement("button");
    del.className = "btn warn";
    del.type = "button";
    del.textContent = "Xóa";
    del.addEventListener("click", async () => {
      const res = await sendMessageSafe({ type: "DELETE_SERIES_PROFILE", seriesId });
      if (res?.ok) {
        settings = res.settings;
        renderProfiles();
        showToast("Đã xóa hồ sơ bộ truyện");
      }
    });
    card.append(info, del);
    wrap.appendChild(card);
  }
}

async function saveSettings(partial) {
  lastSelfWriteTs = Date.now();
  let res = null;
  try {
    res = await sendMessageSafe({ type: "SAVE_SETTINGS", partial }, { retries: 1, timeoutMs: 5000 });
  } catch {
    res = null;
  }
  if (res?.ok) {
    settings = res.settings;
    if (res.universalKeyStatus) universalKeyStatus = res.universalKeyStatus;
    if (res.poolMetrics) poolMetrics = res.poolMetrics;
    return res;
  }
  // Local fallback ensures zero data loss if Service Worker is momentarily restarting
  settings = await saveSettingsLocal(partial).catch(() => ({ ...settings, ...partial }));
  return { ok: true, settings };
}

async function refreshCacheStats() {
  const res = await sendMessageSafe({ type: "GET_CACHE_STATS" }).catch(() => null);
  const st = res?.stats || { comicCount: 0, totalBytes: 0 };
  offlineSnapshots = await listOfflineSnapshots().catch(() => []);
  const snapBytes = JSON.stringify(offlineSnapshots || []).length * 2;
  const totalBytes = (st.totalBytes || 0) + snapBytes;
  const comicPct = totalBytes > 0 ? Math.max(10, Math.round(((st.totalBytes || 0) / totalBytes) * 100)) : 65;
  const offPct = totalBytes > 0 ? Math.max(5, Math.min(85, Math.round((snapBytes / totalBytes) * 100))) : 20;
  const ttsPct = Math.max(5, 100 - comicPct - offPct);

  if ($("storage-bar-comic")) $("storage-bar-comic").style.width = `${comicPct}%`;
  if ($("storage-bar-offline")) $("storage-bar-offline").style.width = `${offPct}%`;
  if ($("storage-bar-tts")) $("storage-bar-tts").style.width = `${ttsPct}%`;
  if ($("cache-stats-text")) {
    $("cache-stats-text").textContent =
      `Cache ảnh truyện: ${st.comicCount} ảnh (~${formatBytes(st.totalBytes)}) · Offline Chap: ${offlineSnapshots.length} chap (~${formatBytes(snapBytes)}) · Tổng: ~${formatBytes(totalBytes)}.`;
  }
}

// ============================================================================
// TAB 1 (HOME DISCOVER), TAB 2 (BOOKSHELF), MANUAL MODE & 11 PROFILE ITEMS
// ============================================================================
function renderHomeDiscoverTab() {
  // 1. Continue Reading Carousel
  const carousel = $("home-continue-carousel");
  if (carousel) {
    carousel.textContent = "";
    const recent = (bookshelfState.history || []).slice(0, 8);
    if (recent.length === 0) {
      const empty = document.createElement("div");
      empty.className = "profile-meta";
      empty.textContent = "Chưa có chương đọc gần đây — bấm chọn một nguồn truyện bên dưới hoặc dán link ở thanh Omnibox!";
      carousel.appendChild(empty);
    } else {
      for (const item of recent) {
        const card = document.createElement("div");
        card.className = "continue-card";
        const title = document.createElement("strong");
        title.textContent = item.title || item.domain || item.url;
        const meta = document.createElement("small");
        meta.textContent = `${item.domain || ""}${item.translatedImages ? ` · Đã dịch ${item.translatedImages} ảnh` : ""}`;
        const go = document.createElement("a");
        go.className = "btn primary sm";
        go.href = item.url;
        go.target = "_blank";
        go.rel = "noopener noreferrer";
        go.textContent = "Đọc tiếp ▶";
        card.append(title, meta, go);
        carousel.appendChild(card);
      }
    }
  }

  // 2. Featured Platforms filtered by genre chip
  const grid = $("home-featured-grid");
  if (grid) {
    const filtered = SUPPORTED_PLATFORMS.filter(
      (p) => homeGenreFilter === "all" || p.genre === homeGenreFilter
    );
    if ($("home-platform-count")) $("home-platform-count").textContent = `${filtered.length} nền tảng`;
    grid.textContent = "";
    for (const p of filtered) {
      const a = document.createElement("a");
      a.className = "featured-card";
      a.href = p.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      const head = document.createElement("div");
      head.className = "featured-card-head";
      const nm = document.createElement("strong");
      nm.textContent = p.name;
      const bd = document.createElement("span");
      bd.className = "featured-badge";
      bd.textContent = (p.genre || "comic").toUpperCase();
      head.append(nm, bd);
      const tg = document.createElement("span");
      tg.className = "featured-tag";
      tg.textContent = p.tag;
      a.append(head, tg);
      grid.appendChild(a);
    }
  }

  // 3. Custom Pinned Shortcuts
  const scWrap = $("home-shortcuts-list");
  if (scWrap) {
    scWrap.textContent = "";
    const list = settings?.customShortcuts || [];
    if (list.length === 0) {
      const p = document.createElement("span");
      p.className = "profile-meta";
      p.textContent = "Chưa có lối tắt tự ghim. Thêm trang truyện yêu thích của bạn ở ô phía trên.";
      scWrap.appendChild(p);
    } else {
      list.forEach((sc, idx) => {
        const chip = document.createElement("span");
        chip.className = "shortcut-chip";
        const a = document.createElement("a");
        a.href = sc.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = `📌 ${sc.name || sc.url}`;
        const del = document.createElement("button");
        del.type = "button";
        del.textContent = "×";
        del.title = "Bỏ ghim";
        del.addEventListener("click", async () => {
          const next = (settings.customShortcuts || []).filter((_, i) => i !== idx);
          await saveSettings({ customShortcuts: next });
          renderHomeDiscoverTab();
        });
        chip.append(a, del);
        scWrap.appendChild(chip);
      });
    }
  }
}

function renderBookshelfTab() {
  const query = $("bs-search-input")?.value || "";
  const offlineSet = new Set((offlineSnapshots || []).map((s) => s.url));

  // Sub-panel 1: Saved Series Grouping
  const savedWrap = $("bs-saved-list");
  if (savedWrap) {
    const grouped = groupBookmarksBySeries(bookshelfState.bookmarks || [], offlineSet);
    const list = filterAndSortSeries(grouped, {
      query,
      tag: bsTagFilter === "offline" ? "all" : bsTagFilter,
      offlineOnly: bsTagFilter === "offline",
      sortBy: bsSortBy
    });
    savedWrap.textContent = "";
    if (list.length === 0) {
      const p = document.createElement("p");
      p.className = "desc";
      p.textContent = "Chưa có bộ truyện phù hợp trong mục Lưu trữ.";
      savedWrap.appendChild(p);
    } else {
      for (const s of list) {
        const row = document.createElement("div");
        row.className = "bs-row";
        const main = document.createElement("div");
        main.className = "bs-row-main";
        const t = document.createElement("strong");
        t.textContent = `${s.pinned ? "📌 " : ""}${s.seriesTitle}`;
        const tagObj = BOOKSHELF_TAGS.find((x) => x.id === s.tag) || BOOKSHELF_TAGS[0];
        const meta = document.createElement("span");
        meta.className = "profile-meta";
        meta.textContent = `${s.domain}${s.highestChapter !== null ? ` · Chap ${s.highestChapter}` : ""} · [${tagObj.label}]${s.hasOffline ? " · 💾 Offline" : ""}`;
        main.append(t, meta);

        const acts = document.createElement("div");
        acts.className = "btn-row";
        const openA = document.createElement("a");
        openA.className = "btn primary sm";
        openA.href = s.latestUrl;
        openA.target = "_blank";
        openA.rel = "noopener noreferrer";
        openA.textContent = "Đọc tiếp ▶";

        const pinBtn = document.createElement("button");
        pinBtn.className = "btn ghost sm";
        pinBtn.type = "button";
        pinBtn.textContent = s.pinned ? "Bỏ ghim" : "📌 Ghim";
        pinBtn.addEventListener("click", async () => {
          for (const b of bookshelfState.bookmarks) {
            if (b.url === s.latestUrl) b.pinned = !s.pinned;
          }
          await saveBookshelfState(bookshelfState);
          renderBookshelfTab();
        });

        const delBtn = document.createElement("button");
        delBtn.className = "btn warn sm";
        delBtn.type = "button";
        delBtn.textContent = "Xóa";
        delBtn.addEventListener("click", async () => {
          const urls = new Set(s.chapters.map((c) => c.url));
          bookshelfState.bookmarks = bookshelfState.bookmarks.filter((b) => !urls.has(b.url));
          await saveBookshelfState(bookshelfState);
          renderBookshelfTab();
        });

        acts.append(openA, pinBtn, delBtn);
        row.append(main, acts);
        savedWrap.appendChild(row);
      }
    }
  }

  // Sub-panel 2: Time-Bucketed History
  const histWrap = $("bs-history-buckets");
  if (histWrap) {
    const q = query.trim().toLowerCase();
    const filteredHist = (bookshelfState.history || []).filter(
      (h) => !q || `${h.title || ""} ${h.domain || ""} ${h.url || ""}`.toLowerCase().includes(q)
    );
    if ($("bs-history-count")) $("bs-history-count").textContent = `${filteredHist.length} mục lịch sử`;
    const buckets = groupHistoryByTimeBucket(filteredHist);
    histWrap.textContent = "";
    if (buckets.length === 0) {
      const p = document.createElement("p");
      p.className = "desc";
      p.textContent = "Chưa có lịch sử đọc truyện nào.";
      histWrap.appendChild(p);
    } else {
      for (const bucket of buckets) {
        const hdr = document.createElement("div");
        hdr.className = "bs-bucket-title";
        hdr.textContent = `${bucket.label} (${bucket.items.length})`;
        histWrap.appendChild(hdr);
        for (const item of bucket.items) {
          const row = document.createElement("div");
          row.className = "bs-row";
          const main = document.createElement("div");
          main.className = "bs-row-main";
          const t = document.createElement("strong");
          t.textContent = item.title || item.domain || item.url;
          const m = document.createElement("span");
          m.className = "profile-meta";
          const tsStr = item.timestamp ? new Date(item.timestamp).toLocaleString("vi-VN") : "";
          m.textContent = `${item.domain || ""}${tsStr ? ` · ${tsStr}` : ""}${item.translatedImages ? ` · Đã dịch ${item.translatedImages} ảnh` : ""}`;
          main.append(t, m);

          const acts = document.createElement("div");
          acts.className = "btn-row";
          const openA = document.createElement("a");
          openA.className = "btn ghost sm";
          openA.href = item.url;
          openA.target = "_blank";
          openA.rel = "noopener noreferrer";
          openA.textContent = "Mở ↗";
          const del = document.createElement("button");
          del.className = "btn warn sm";
          del.type = "button";
          del.textContent = "×";
          del.addEventListener("click", async () => {
            bookshelfState.history = bookshelfState.history.filter((x) => x.url !== item.url);
            await saveBookshelfState(bookshelfState);
            renderBookshelfTab();
            renderHomeDiscoverTab();
          });
          acts.append(openA, del);
          row.append(main, acts);
          histWrap.appendChild(row);
        }
      }
    }
  }
}

function renderManualControlPanel() {
  const panel = $("manual-control-panel");
  if (!panel || !settings) return;
  const isManual = ($("opt-pool-mode")?.value || settings.poolMode) === "manual";
  panel.hidden = !isManual;

  populateSelect(
    $("opt-manual-provider"),
    AI_PROVIDERS,
    settings.manualProviderId || settings.activeProvider || "gemini",
    (p) => `${p.name} (${p.pricingBadge})`,
    (p) => p.id
  );

  const keySel = $("opt-manual-key");
  if (keySel) {
    keySel.textContent = "";
    const autoOpt = document.createElement("option");
    autoOpt.value = "";
    autoOpt.textContent = "Tự chọn Key khỏe nhất của hãng đã ghim";
    keySel.appendChild(autoOpt);
    for (const k of settings.universalKeys || []) {
      const opt = document.createElement("option");
      opt.value = k.id;
      opt.textContent = `${k.label} (${k.providerName} · ${k.model})`;
      if (k.id === settings.manualPinnedKeyId) opt.selected = true;
      keySel.appendChild(opt);
    }
  }

  if ($("opt-manual-model")) $("opt-manual-model").value = settings.manualModel || "";
  if ($("opt-manual-fallback")) $("opt-manual-fallback").checked = settings.manualFallbackOnError !== false;
  const mc = Math.max(1, Math.min(12, Number(settings.manualMaxConcurrency) || 3));
  if ($("opt-manual-concurrency")) $("opt-manual-concurrency").value = String(mc);
  if ($("val-manual-concurrency")) $("val-manual-concurrency").textContent = String(mc);
}

function renderProfileDynamicWidgets() {
  // Compact AI Summary Jump Card inside Tab 4
  const enabledKeys = (settings?.universalKeys || []).filter((k) => k && k.enabled !== false);
  const provCount = new Set(enabledKeys.map((k) => k.providerId)).size;
  const modeLabel =
    settings?.poolMode === "manual"
      ? `Thủ công (${getProviderById(settings.manualProviderId || settings.activeProvider).shortName})`
      : "Tự động Auto Pool";
  if ($("profile-ai-summary-title")) {
    $("profile-ai-summary-title").textContent = `🤖 Nền tảng AI: ${enabledKeys.length} Key từ ${provCount} hãng · ${modeLabel}`;
  }

  // Item 4: Auto-Translate Sites chips
  const autoWrap = $("auto-sites-chips");
  if (autoWrap) {
    autoWrap.textContent = "";
    const sites = settings?.autoTranslateSites || [];
    if (sites.length === 0) {
      const sp = document.createElement("span");
      sp.className = "profile-meta";
      sp.textContent = "Danh sách đang trống (Strict Opt-In 100% — chỉ dịch khi bạn bấm bật).";
      autoWrap.appendChild(sp);
    } else {
      sites.forEach((host, idx) => {
        const chip = document.createElement("span");
        chip.className = "shortcut-chip";
        const lbl = document.createElement("span");
        lbl.textContent = `⚡ ${host}`;
        const del = document.createElement("button");
        del.type = "button";
        del.textContent = "×";
        del.addEventListener("click", async () => {
          const next = (settings.autoTranslateSites || []).filter((_, i) => i !== idx);
          await saveSettings({ autoTranslateSites: next });
          renderProfileDynamicWidgets();
        });
        chip.append(lbl, del);
        autoWrap.appendChild(chip);
      });
    }
  }

  // Item 6: Allowlist chips
  const wlWrap = $("allowlist-chips");
  if (wlWrap) {
    wlWrap.textContent = "";
    const wl = settings?.adblockWhitelist || [];
    if (wl.length === 0) {
      const sp = document.createElement("span");
      sp.className = "profile-meta";
      sp.textContent = "Chưa có trang nào trong danh sách bỏ qua chặn quảng cáo.";
      wlWrap.appendChild(sp);
    } else {
      wl.forEach((host, idx) => {
        const chip = document.createElement("span");
        chip.className = "shortcut-chip";
        const lbl = document.createElement("span");
        lbl.textContent = `✅ ${host}`;
        const del = document.createElement("button");
        del.type = "button";
        del.textContent = "×";
        del.addEventListener("click", async () => {
          const next = (settings.adblockWhitelist || []).filter((_, i) => i !== idx);
          await saveSettings({ adblockWhitelist: next });
          if ($("opt-adblock-whitelist")) $("opt-adblock-whitelist").value = next.join("\n");
          renderProfileDynamicWidgets();
        });
        chip.append(lbl, del);
        wlWrap.appendChild(chip);
      });
    }
  }

  // Item 10: All-in-One Analytics Dashboard
  const kpiGrid = $("analytics-kpi-grid");
  const shareBox = $("analytics-ai-shares");
  if (kpiGrid) {
    const tracker = new GlobalAnalyticsTracker(globalAnalytics || null);
    const sum = tracker.getSummary();
    // Merge live AI usage totals when larger so analytics always reflect real activity
    let aiTotalImages = 0;
    let aiTotalTokens = 0;
    const byProv = { ...(sum.byProviderImages || {}) };
    if (aiUsageState?.providers) {
      for (const [pid, pRec] of Object.entries(aiUsageState.providers)) {
        const imgs = Number(pRec?.allTime?.imagesTranslated || 0);
        const toks = Number(pRec?.allTime?.totalTokens || 0);
        aiTotalImages += imgs;
        aiTotalTokens += toks;
        if (imgs > (byProv[pid] || 0)) byProv[pid] = imgs;
      }
    }
    const effImages = Math.max(sum.imagesTranslated, aiTotalImages);
    const effTokens = Math.max(sum.tokensUsed, aiTotalTokens);
    const effBlocked = Math.max(sum.totalBlocked, Number(settings?.adblockBlockedTotal || 0));
    const estMb = Number(((effBlocked * 85) / 1024).toFixed(2));

    const kpis = [
      { v: `${sum.chaptersTranslated}`, l: "Tổng chương đã dịch" },
      { v: `${formatCompactNumber(effImages)} ảnh`, l: `Ảnh dịch (Hôm nay: ${sum.todayImages})` },
      { v: `${formatCompactNumber(sum.bubblesTranslated)} ô`, l: "Bóng thoại đã dịch" },
      { v: sum.avgSecPerImage > 0 ? `${sum.avgSecPerImage}s/ảnh` : "Siêu tốc", l: "Tốc độ dịch trung bình" },
      { v: `${formatCompactNumber(effBlocked)}`, l: `QC & Tracker chặn (~${estMb} MB)` },
      { v: `${formatCompactNumber(effTokens)} tok`, l: `Tiết kiệm ~${sum.tokenSavedPercent}% nhờ Cache/Batch` }
    ];
    kpiGrid.textContent = "";
    for (const k of kpis) {
      const card = document.createElement("div");
      card.className = "kpi-card";
      const st = document.createElement("strong");
      st.textContent = k.v;
      const sp = document.createElement("span");
      sp.textContent = k.l;
      card.append(st, sp);
      kpiGrid.appendChild(card);
    }
    if (shareBox) {
      const totalP = Object.values(byProv).reduce((a, b) => a + b, 0);
      if (totalP === 0) {
        shareBox.textContent = "Tỷ trọng đóng góp các nền tảng AI: Chưa có dữ liệu dịch trong phiên.";
      } else {
        const parts = Object.entries(byProv)
          .filter(([, c]) => c > 0)
          .sort((a, b) => b[1] - a[1])
          .map(([pid, c]) => `${getProviderById(pid).shortName} ${Math.round((c / totalP) * 100)}%`);
        shareBox.textContent = `🤖 Tỷ trọng đóng góp các nền tảng AI: ${parts.join(" • ")}`;
      }
    }
  }

  // Item 11: About version title
  if ($("about-version-title")) {
    $("about-version-title").textContent = `Wipe AI Free v${APP_VERSION}`;
  }
}

function collectFormPartial() {
  const glossary = [...document.querySelectorAll("#glossary-list .glossary-row")]
    .map((row) => {
      const ins = row.querySelectorAll("input");
      return { source: ins[0].value.trim(), target: ins[1].value.trim(), note: ins[2].value.trim() };
    })
    .filter((g) => g.source && g.target);

  const perKeyConc = Math.max(1, Math.min(3, Number($("opt-per-key-concurrency")?.value) || 2));
  const adblockCategories = {};
  for (const cat of ADBLOCK_CATEGORY_META) {
    const el = $(`adblock-cat-${cat.id}`);
    adblockCategories[cat.id] = el ? el.checked : true;
  }
  if ($("opt-privacy-strip-params")) {
    adblockCategories.privacy = $("opt-privacy-strip-params").checked;
  }

  return {
    universalKeys: settings.universalKeys || [],
    activeAiPreset: settings.activeAiPreset || "free_turbo",
    poolMode: $("opt-pool-mode")?.value || "parallel_all",
    manualProviderId: $("opt-manual-provider")?.value || settings.activeProvider || "gemini",
    manualPinnedKeyId: $("opt-manual-key")?.value || "",
    manualModel: $("opt-manual-model")?.value?.trim() || "",
    manualFallbackOnError: $("opt-manual-fallback")?.checked !== false,
    manualMaxConcurrency: Math.max(1, Math.min(12, Number($("opt-manual-concurrency")?.value) || 3)),
    enableHybridTwoStep: $("opt-hybrid-twostep")?.checked !== false,
    hybridVisionHelperProvider: $("opt-hybrid-ocr-provider")?.value || settings.hybridVisionHelperProvider || "gemini",
    temperature: Number($("opt-temperature")?.value ?? settings.temperature ?? 0.25),
    contextWindowSize: Number(settings.contextWindowSize ?? 10),
    maxOutputTokens: Number(settings.maxOutputTokens ?? 2048),
    safetyMode: settings.safetyMode || "relaxed",
    pronounRule: settings.pronounRule || "auto",
    manhwaBatchSize: Number(settings.manhwaBatchSize ?? 4),
    comicStyle: $("opt-comic-style")?.value || "auto",
    customSystemPrompt: $("opt-custom-system-prompt")?.value?.trim() || "",
    enableModelFallback: $("opt-model-fallback")?.checked !== false,
    enableCrossProviderFallback: $("opt-cross-provider-fallback")?.checked !== false,
    perKeyConcurrency: perKeyConc,
    overlayMode: $("opt-overlay-mode")?.value || "auto",
    comicFont: $("opt-comic-font")?.value || "wipe-baloo2",
    fontScale: Number($("opt-font-scale")?.value) || 1.0,
    colorPreset: $("opt-color-preset")?.value || "standard",
    preserveAccentColor: $("opt-preserve-accent")?.checked !== false,
    darkBgTextColor: $("opt-dark-bg-color")?.value || "#FFE600",
    sourceLang: $("opt-source-lang")?.value || "auto",
    targetLang: $("opt-target-lang")?.value || "vi",
    uiLang: $("opt-ui-lang")?.value || "vi",
    maxImageWidth: Number($("opt-max-width")?.value) || 860,
    jpegQuality: Number($("opt-quality")?.value) || 0.72,
    minImageSize: Number($("opt-min-size")?.value) || 180,
    nightDimLevel: Number($("opt-night-dim")?.value) || 0,
    showYellowIndicator: $("opt-yellow-indicator")?.checked !== false,
    autoSpaDetect: $("opt-auto-spa")?.checked !== false,
    autoRetryFailed: $("opt-auto-retry-failed")?.checked !== false,
    centerTapHud: $("opt-center-tap-hud")?.checked !== false,
    volumeKeyScroll: Boolean($("opt-volume-key-scroll")?.checked),
    keepScreenOn: $("opt-keep-screen-on")?.checked !== false,
    privacyNoHistory: Boolean($("opt-privacy-no-history")?.checked),
    showFpsHud: Boolean($("opt-show-fps-hud")?.checked),
    ttsAudioMode: $("opt-tts-mode")?.value || "vi",
    ttsReadingDirection: $("opt-tts-direction")?.value || "auto",
    ttsRate: clampTtsRate($("opt-tts-rate")?.value),
    smartTokenSaver: $("opt-smart-token-saver")?.checked !== false,
    ttsAutoFollowCamera: $("opt-tts-camera")?.checked !== false,
    ttsCodeSwitch: $("opt-tts-codeswitch")?.checked !== false,
    enableTurboManhwaBatch: $("opt-turbo-manhwa")?.checked !== false,
    mangaUppercase: $("opt-manga-uppercase")?.checked !== false,
    includeSfx: $("opt-include-sfx")?.checked !== false,
    adblockEnabled: $("opt-adblock-enabled")?.checked !== false,
    adblockCategories,
    adblockWhitelist: String($("opt-adblock-whitelist")?.value || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
    adblockCustomRules: String($("opt-adblock-custom")?.value || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
    autoTranslateSites: settings.autoTranslateSites || [],
    customShortcuts: settings.customShortcuts || [],
    glossary
  };
}

function hydrateAiHubFields() {
  if (!settings) return;
  if ($("opt-pool-mode")) $("opt-pool-mode").value = settings.poolMode || "parallel_all";
  if ($("opt-per-key-concurrency")) {
    $("opt-per-key-concurrency").value = String(Math.max(1, Math.min(3, Number(settings.perKeyConcurrency) || 2)));
  }
  if ($("opt-model-fallback")) $("opt-model-fallback").checked = settings.enableModelFallback !== false;
  if ($("opt-cross-provider-fallback")) $("opt-cross-provider-fallback").checked = settings.enableCrossProviderFallback !== false;
  if ($("opt-hybrid-twostep")) $("opt-hybrid-twostep").checked = settings.enableHybridTwoStep !== false;
  if ($("opt-smart-token-saver")) $("opt-smart-token-saver").checked = settings.smartTokenSaver !== false;
  if ($("opt-turbo-manhwa")) $("opt-turbo-manhwa").checked = settings.enableTurboManhwaBatch !== false;
  populateSelect($("opt-comic-style"), COMIC_STYLE_PRESETS, settings.comicStyle || "auto", (c) => c.label, (c) => c.id);
  if ($("opt-custom-system-prompt")) $("opt-custom-system-prompt").value = settings.customSystemPrompt || "";

  safeInit("renderInspectorProviderSelect", renderInspectorProviderSelect);
  safeInit("renderStickyStripAndAccordionsMeta", renderStickyStripAndAccordionsMeta);
  safeInit("renderSmartAiPresetsStrip", renderSmartAiPresetsStrip);
  safeInit("renderUniversalPoolList", renderUniversalPoolList);
  safeInit("renderProvidersHub", renderProvidersHub);

  // Lazy-hydrate only secondary accordions that are currently open (providers grid already rendered above!)
  for (const id of AI_ACCORDION_IDS) {
    if (id !== "acc-providers-grid" && $(id)?.open) hydrateAccordionContent(id);
  }
  renderedTabs.add("sec-keys");
}

function hydrateAccordionContent(accId) {
  if (!settings) return;
  if (accId === "acc-speed-token" || accId === "acc-advanced-params") {
    safeInit("renderManualControlPanel", renderManualControlPanel);
    safeInit("renderAiAccordionChips", renderAiAccordionChips);
  } else if (accId === "acc-style-prompt") {
    safeInit("renderAiAccordionChips", renderAiAccordionChips);
    safeInit("renderGlossary", renderGlossary);
    safeInit("renderProfiles", renderProfiles);
  } else if (accId === "acc-ai-stats") {
    safeInit("renderAiStatsTable", renderAiStatsTable);
  } else if (accId === "acc-providers-grid") {
    safeInit("renderProvidersHub", renderProvidersHub);
  }
  hydratedAccordions.add(accId);
}

function hydrateProfileTab() {
  if (!settings) return;
  populateSelect($("opt-overlay-mode"), OVERLAY_MODES, settings.overlayMode, (m) => m.label, (m) => m.id);
  populateSelect($("opt-comic-font"), COMIC_FONTS, settings.comicFont, (f) => f.label, (f) => f.id);
  const fScale = Number(settings.fontScale) || 1.0;
  if ($("opt-font-scale")) $("opt-font-scale").value = String(fScale);
  if ($("val-font-scale")) $("val-font-scale").textContent = `${fScale}x`;

  populateSelect($("opt-color-preset"), COLOR_PRESETS, settings.colorPreset || "standard", (p) => p.label, (p) => p.id);
  if ($("opt-preserve-accent")) $("opt-preserve-accent").checked = settings.preserveAccentColor !== false;
  populateSelect($("opt-dark-bg-color"), DARK_BG_TEXT_COLORS, settings.darkBgTextColor || "#FFE600", (c) => c.label, (c) => c.hex);
  safeInit("renderColorPreviewSandbox", renderColorPreviewSandbox);

  populateSelect($("opt-source-lang"), LANGUAGES, settings.sourceLang || "auto", (l) => l.name, (l) => l.code);
  populateSelect($("opt-target-lang"), TARGET_LANGUAGES, settings.targetLang || "vi", (l) => l.name, (l) => l.code);
  if ($("opt-ui-lang")) $("opt-ui-lang").value = settings.uiLang || "vi";

  populateSelect($("opt-tts-mode"), TTS_AUDIO_MODES, settings.ttsAudioMode || "vi", (m) => m.label, (m) => m.id);
  populateSelect(
    $("opt-tts-direction"),
    TTS_READING_DIRECTIONS,
    settings.ttsReadingDirection || "auto",
    (d) => `${d.label}${d.id === "ltr" ? " (Manhwa/Webtoon)" : d.id === "rtl" ? " (Manga Nhật)" : " (Tự động)"}`,
    (d) => d.id
  );
  if ($("opt-max-width")) $("opt-max-width").value = settings.maxImageWidth ?? 860;
  if ($("val-max-width")) $("val-max-width").textContent = String(settings.maxImageWidth ?? 860);
  if ($("opt-quality")) $("opt-quality").value = settings.jpegQuality ?? 0.72;
  if ($("val-quality")) $("val-quality").textContent = String(settings.jpegQuality ?? 0.72);
  if ($("opt-min-size")) $("opt-min-size").value = settings.minImageSize ?? 180;
  if ($("opt-night-dim")) $("opt-night-dim").value = String(settings.nightDimLevel ?? 0);
  if ($("opt-yellow-indicator")) $("opt-yellow-indicator").checked = settings.showYellowIndicator !== false;
  if ($("opt-auto-spa")) $("opt-auto-spa").checked = settings.autoSpaDetect !== false;
  if ($("opt-auto-retry-failed")) $("opt-auto-retry-failed").checked = settings.autoRetryFailed !== false;
  if ($("opt-center-tap-hud")) $("opt-center-tap-hud").checked = settings.centerTapHud !== false;
  if ($("opt-volume-key-scroll")) $("opt-volume-key-scroll").checked = Boolean(settings.volumeKeyScroll);
  if ($("opt-keep-screen-on")) $("opt-keep-screen-on").checked = settings.keepScreenOn !== false;
  if ($("opt-privacy-strip-params")) $("opt-privacy-strip-params").checked = settings.adblockCategories?.privacy !== false;
  if ($("opt-privacy-no-history")) $("opt-privacy-no-history").checked = Boolean(settings.privacyNoHistory);
  if ($("opt-show-fps-hud")) $("opt-show-fps-hud").checked = Boolean(settings.showFpsHud);

  const ttsRate = clampTtsRate(settings.ttsRate ?? 1.25);
  if ($("opt-tts-rate")) $("opt-tts-rate").value = String(ttsRate);
  if ($("val-tts-rate")) $("val-tts-rate").textContent = `${ttsRate}x`;
  if ($("opt-tts-camera")) $("opt-tts-camera").checked = settings.ttsAutoFollowCamera !== false;
  if ($("opt-tts-codeswitch")) $("opt-tts-codeswitch").checked = settings.ttsCodeSwitch !== false;
  if ($("opt-manga-uppercase")) $("opt-manga-uppercase").checked = settings.mangaUppercase !== false;
  if ($("opt-include-sfx")) $("opt-include-sfx").checked = settings.includeSfx !== false;

  if ($("opt-adblock-enabled")) $("opt-adblock-enabled").checked = settings.adblockEnabled !== false;
  safeInit("renderAdblockCategories", renderAdblockCategories);
  if ($("opt-adblock-whitelist")) $("opt-adblock-whitelist").value = (settings.adblockWhitelist || []).join("\n");
  if ($("opt-adblock-custom")) $("opt-adblock-custom").value = (settings.adblockCustomRules || []).join("\n");

  safeInit("renderProfileDynamicWidgets", renderProfileDynamicWidgets);
  renderedTabs.add("sec-profile");
}

async function ensureSecondaryDataLoaded() {
  if (secondaryDataLoaded) return;
  secondaryDataLoaded = true;
  const [bsLoaded, analyticsLoaded, snapsLoaded] = await Promise.all([
    loadBookshelfState().catch(() => ({ bookmarks: [], history: [] })),
    loadGlobalAnalytics().catch(() => null),
    listOfflineSnapshots().catch(() => [])
  ]);
  bookshelfState = bsLoaded;
  globalAnalytics = analyticsLoaded;
  offlineSnapshots = snapsLoaded;
}

function populateForm() {
  applyTheme(settings.theme);
  hydrateAiHubFields();
  if (renderedTabs.has("sec-profile")) hydrateProfileTab();
  if (renderedTabs.has("sec-home")) safeInit("renderHomeDiscoverTab", renderHomeDiscoverTab);
  if (renderedTabs.has("sec-bookshelf")) safeInit("renderBookshelfTab", renderBookshelfTab);
}

async function renderSectionLazily(secId) {
  activeSectionId = secId;
  if (secId === "sec-keys") {
    hydrateAiHubFields();
  } else if (secId === "sec-home") {
    await ensureSecondaryDataLoaded();
    safeInit("renderHomeDiscoverTab", renderHomeDiscoverTab);
    renderedTabs.add("sec-home");
  } else if (secId === "sec-bookshelf") {
    await ensureSecondaryDataLoaded();
    safeInit("renderBookshelfTab", renderBookshelfTab);
    renderedTabs.add("sec-bookshelf");
  } else if (secId === "sec-profile") {
    await ensureSecondaryDataLoaded();
    hydrateProfileTab();
    refreshCacheStats().catch(() => {});
    refreshAdblockLog().catch(() => {});
  }
}

async function init() {
  const normalizeSectionHash = (rawId) => {
    if (rawId === "sec-comic" || rawId === "sec-data") return "sec-profile";
    if (rawId === "sec-context") return "sec-keys";
    return rawId;
  };
  const activateSectionById = (rawId) => {
    const secId = normalizeSectionHash(rawId);
    if (!secId || !$(secId)) return;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.sec === secId));
    document.querySelectorAll(".section").forEach((s) => s.classList.toggle("active", s.id === secId));
    renderSectionLazily(secId);
  };

  isHydrating = true;
  try {
    // 1. FAST LOCAL-FIRST HYDRATION (< 5ms, NEVER blocks on MV3 Service Worker cold start!)
    settings = await loadSettings().catch(() => null);
    if (!settings) {
      const swRes = await sendMessageSafe({ type: "GET_SETTINGS" }, { retries: 1, timeoutMs: 4000 }).catch(() => null);
      settings = swRes?.settings || {};
      universalKeyStatus = swRes?.universalKeyStatus || [];
      poolMetrics = swRes?.poolMetrics || null;
    }

    const brandSub = document.querySelector(".brand span");
    if (brandSub && APP_VERSION) brandSub.textContent = `v${APP_VERSION} • FREE 0 XU · 18 AI Pool`;

    // 2. Immediately apply saved theme (0ms match with theme-boot.js -> ZERO flash!)
    applyTheme(settings.theme);

    const initialSec =
      location.hash && location.hash.startsWith("#sec-")
        ? normalizeSectionHash(location.hash.slice(1))
        : "sec-keys";

    // 3. Render ONLY active tab immediately (< 30ms First Interactive — zero wasted DOM work!)
    await loadAccordionStatesFromStorage();
    activateSectionById(initialSec);
    window.addEventListener("hashchange", () => {
      if (location.hash && location.hash.startsWith("#sec-")) activateSectionById(location.hash.slice(1));
    });
  } finally {
    isHydrating = false;
  }

  // 4. Non-blocking background SW enrichment (only re-renders if live status/usage actually has data!)
  Promise.all([
    sendMessageSafe({ type: "GET_SETTINGS" }, { retries: 0, timeoutMs: 3500 }).catch(() => null),
    sendMessageSafe({ type: "GET_AI_USAGE" }, { retries: 0, timeoutMs: 3500 }).catch(() => null)
  ]).then(([swRes, usageRes]) => {
    let dirty = false;
    if (swRes?.ok) {
      if (Array.isArray(swRes.universalKeyStatus) && swRes.universalKeyStatus.length > 0) {
        universalKeyStatus = swRes.universalKeyStatus;
        dirty = true;
      }
      if (swRes.poolMetrics && swRes.poolMetrics.totalCount > 0) {
        poolMetrics = swRes.poolMetrics;
        dirty = true;
      }
    }
    if (usageRes?.usage?.providers && Object.keys(usageRes.usage.providers).length > 0) {
      aiUsageState = usageRes.usage;
      dirty = true;
    }
    if (dirty && activeSectionId === "sec-keys") {
      safeInit("renderStickyStripAndAccordionsMeta", renderStickyStripAndAccordionsMeta);
      safeInit("renderUniversalPoolList", renderUniversalPoolList);
      safeInit("renderProvidersHub", renderProvidersHub);
    }
  });

  // 5. External storage sync with self-write + debounce guard (ZERO infinite storage loop!)
  if (typeof chrome !== "undefined" && chrome.storage?.onChanged?.addListener) {
    let syncTimer = null;
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "local" || !changes.wipe_gemini_settings_v1) return;
      if (isHydrating || Date.now() - lastSelfWriteTs < 450) return;
      clearTimeout(syncTimer);
      syncTimer = setTimeout(async () => {
        isHydrating = true;
        try {
          settings = await loadSettings();
          applyTheme(settings.theme);
          renderSectionLazily(activeSectionId);
        } finally {
          isHydrating = false;
        }
      }, 120);
    });
  }

  // Tab 1 Home Discover listeners
  const openOmnibox = () => {
    const q = $("home-omnibox-input")?.value?.trim();
    if (!q) return;
    const url = /^https?:\/\//i.test(q)
      ? q
      : q.includes(".") && !q.includes(" ")
        ? `https://${q}`
        : `https://www.google.com/search?q=${encodeURIComponent(q)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };
  $("btn-home-go")?.addEventListener("click", openOmnibox);
  $("home-omnibox-input")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") openOmnibox();
  });
  $("btn-home-open-bookshelf")?.addEventListener("click", () => activateSectionById("sec-bookshelf"));
  document.querySelectorAll("#home-genre-chips .filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      homeGenreFilter = btn.dataset.genre || "all";
      document.querySelectorAll("#home-genre-chips .filter-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderHomeDiscoverTab();
    });
  });
  $("btn-add-shortcut")?.addEventListener("click", async () => {
    const name = $("shortcut-name-input")?.value?.trim();
    let url = $("shortcut-url-input")?.value?.trim();
    if (!url) return showToast("Hãy nhập đường dẫn trang truyện");
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    const next = [...(settings.customShortcuts || []), { name: name || normalizeHost(url), url }];
    await saveSettings({ customShortcuts: next });
    $("shortcut-name-input").value = "";
    $("shortcut-url-input").value = "";
    renderHomeDiscoverTab();
    showToast("Đã ghim lối tắt vào Trang chủ ✓");
  });

  // Tab 2 Bookshelf listeners
  document.querySelectorAll("[data-bs-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      bsActiveTab = btn.dataset.bsTab || "saved";
      document.querySelectorAll("[data-bs-tab]").forEach((b) => b.classList.toggle("active", b === btn));
      if ($("bs-panel-saved")) $("bs-panel-saved").hidden = bsActiveTab !== "saved";
      if ($("bs-panel-history")) $("bs-panel-history").hidden = bsActiveTab !== "history";
      renderBookshelfTab();
    });
  });
  $("bs-search-input")?.addEventListener("input", renderBookshelfTab);
  $("bs-sort-select")?.addEventListener("change", () => {
    bsSortBy = $("bs-sort-select").value || "recent";
    renderBookshelfTab();
  });
  document.querySelectorAll("#bs-tag-filters .filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      bsTagFilter = btn.dataset.tag || "all";
      document.querySelectorAll("#bs-tag-filters .filter-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderBookshelfTab();
    });
  });
  $("btn-bs-add-bookmark")?.addEventListener("click", async () => {
    const title = $("bs-add-title")?.value?.trim();
    let url = $("bs-add-url")?.value?.trim();
    const tag = $("bs-add-tag")?.value || "reading";
    if (!url) return showToast("Hãy nhập đường dẫn truyện cần lưu");
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    const domain = normalizeHost(url);
    bookshelfState.bookmarks.unshift({
      url,
      title: title || domain,
      domain,
      tag,
      pinned: false,
      timestamp: Date.now()
    });
    await saveBookshelfState(bookshelfState);
    $("bs-add-title").value = "";
    $("bs-add-url").value = "";
    renderBookshelfTab();
    showToast("Đã lưu vào Tủ sách ✓");
  });
  $("btn-bs-clear-history")?.addEventListener("click", async () => {
    bookshelfState.history = [];
    await saveBookshelfState(bookshelfState);
    renderBookshelfTab();
    renderHomeDiscoverTab();
    showToast("Đã xóa toàn bộ lịch sử đọc");
  });

  // Tab 3 AI Hub — Tier 1 (Sticky Strip Auto/Manual + KPI Jump + Focus Add)
  const setPoolModeQuick = async (mode) => {
    settings.poolMode = mode;
    if ($("opt-pool-mode")) $("opt-pool-mode").value = mode;
    renderManualControlPanel();
    renderStickyStripAndAccordionsMeta();
    await persistUniversalKeys();
    renderProfileDynamicWidgets();
    if (mode === "manual" && $("acc-advanced-params")) {
      $("acc-advanced-params").open = true;
    }
    showToast(mode === "manual" ? "Đã chuyển sang chế độ Thủ công (Manual) 🎯" : "Đã chuyển sang chế độ Tự động (Auto Pool) ⚡");
  };
  $("btn-mode-auto")?.addEventListener("click", () => setPoolModeQuick("parallel_all"));
  $("btn-mode-manual")?.addEventListener("click", () => setPoolModeQuick("manual"));
  const jumpToStatsAccordion = () => {
    const acc = $("acc-ai-stats");
    if (acc) {
      acc.open = true;
      acc.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };
  $("kpi-chip-keys")?.addEventListener("click", () => {
    $("saved-keys-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $("kpi-chip-threads")?.addEventListener("click", () => {
    const acc = $("acc-speed-token");
    if (acc) {
      acc.open = true;
      acc.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
  $("kpi-chip-images")?.addEventListener("click", jumpToStatsAccordion);
  $("btn-focus-add-key")?.addEventListener("click", () => {
    const inp = $("uni-key-input");
    if (inp) {
      inp.scrollIntoView({ behavior: "smooth", block: "center" });
      inp.focus();
    }
  });

  // Phần 3: Hiện / Ẩn tất cả mục (Nút thống nhất + Profile + Lazy Hydrate + lưu bền vững storage)
  $("btn-ai-toggle-all-top")?.addEventListener("click", toggleAllAiSections);
  $("btn-profile-toggle-all")?.addEventListener("click", toggleAllProfileSections);
  for (const id of AI_ACCORDION_IDS) {
    $(id)?.addEventListener("toggle", () => {
      const isOpen = Boolean($(id)?.open);
      accordionStates[id] = isOpen;
      if (isOpen) hydrateAccordionContent(id);
      saveAccordionStatesToStorage();
      syncToggleAllButtons();
    });
  }
  document.querySelectorAll("#sec-profile details.profile-item").forEach((el) => {
    el.addEventListener("toggle", () => {
      accordionStates[`profile_${el.dataset.profileItem}`] = Boolean(el.open);
      saveAccordionStatesToStorage();
      syncToggleAllButtons();
    });
  });

  // Phần 1: Multi-Key Add Card (Auto-Populate Model & Base URL + Fetch Models + Reset BaseURL)
  $("uni-provider-select")?.addEventListener("change", () => {
    applyInspectorProviderDefaults({ forceReplaceFields: true });
    updateLiveAutoDetectHint();
  });
  $("btn-uni-reset-baseurl")?.addEventListener("click", () => {
    const info = getProviderAutoFillDefaults($("uni-provider-select")?.value || "auto", {
      rawKeyText: $("uni-key-input")?.value || ""
    });
    if ($("uni-base-url")) {
      $("uni-base-url").value = info.baseUrl;
      $("uni-base-url").dataset.autoProvider = info.providerId;
    }
    showToast(`Đã khôi phục Base URL chuẩn của ${info.provider.shortName} ✓`);
  });
  $("btn-uni-fetch-models")?.addEventListener("click", async () => {
    const info = getProviderAutoFillDefaults($("uni-provider-select")?.value || "auto", {
      rawKeyText: $("uni-key-input")?.value || ""
    });
    const keys = parseBulkApiKeys($("uni-key-input")?.value || "");
    const existingForProv = (settings.universalKeys || []).find((k) => k.providerId === info.providerId);
    const apiKey = keys[0] || existingForProv?.apiKey || "";
    const baseUrl = $("uni-base-url")?.value?.trim() || info.baseUrl;
    const btn = $("btn-uni-fetch-models");
    btn.disabled = true;
    btn.textContent = "⏳ Đang tải…";
    try {
      const r = await sendMessageSafe({
        type: "LIST_PROVIDER_MODELS",
        providerId: info.providerId,
        apiKey,
        baseUrl
      });
      if (r?.ok && Array.isArray(r.models) && r.models.length > 0) {
        const dl = $("uni-model-datalist");
        if (dl) {
          dl.textContent = "";
          for (const m of r.models) {
            const opt = document.createElement("option");
            opt.value = m.id || m;
            opt.label = m.displayName || m.id || m;
            dl.appendChild(opt);
          }
        }
        showToast(`Đã nạp ${r.models.length} Model từ API ${info.provider.shortName} ✓`);
      } else {
        showToast(r?.error || `Đang dùng danh mục chuẩn có sẵn của ${info.provider.shortName}`);
      }
    } catch (err) {
      showToast(`Không tải được Model từ API: ${err?.message || err}`);
    } finally {
      btn.disabled = false;
      btn.textContent = "↻ Tải model";
    }
  });
  $("btn-probe-close")?.addEventListener("click", () => {
    if ($("uni-probe-result")) $("uni-probe-result").hidden = true;
  });
  $("uni-key-input")?.addEventListener("input", updateLiveAutoDetectHint);
  $("uni-base-url")?.addEventListener("input", updateLiveAutoDetectHint);

  $("btn-uni-probe")?.addEventListener("click", runLiveKeyProbe);
  $("btn-uni-add")?.addEventListener("click", () => addKeysFromInspector());
  $("btn-probe-add")?.addEventListener("click", () => addKeysFromInspector({ overrideProbe: lastProbeResult }));

  // Phần 2: Check tất cả Key (concurrency=3) + Dừng + Hiện/Ẩn mã Key + Tắt/Xóa Key lỗi
  $("btn-check-all-keys")?.addEventListener("click", runCheckAllKeysBatch);
  $("btn-stop-check-all")?.addEventListener("click", () => {
    batchCheckAbortController?.abort();
    showToast("Đã gửi lệnh dừng kiểm tra hàng loạt ⏹");
  });
  $("btn-toggle-mask-keys")?.addEventListener("click", () => {
    revealRawKeys = !revealRawKeys;
    if ($("btn-toggle-mask-keys")) {
      $("btn-toggle-mask-keys").textContent = revealRawKeys ? "🙈 Ẩn mã Key" : "👁 Hiện mã Key";
    }
    renderUniversalPoolList();
  });
  $("btn-disable-failed-keys")?.addEventListener("click", async () => {
    const statusById = new Map((universalKeyStatus || []).map((s) => [s.id, s]));
    let cnt = 0;
    for (const k of settings.universalKeys || []) {
      const b = getEffectiveKeyBucket(k, statusById);
      if ((b === "invalid" || b === "exhausted") && k.enabled !== false) {
        k.enabled = false;
        cnt++;
      }
    }
    if (cnt > 0) {
      await persistUniversalKeys();
      showToast(`Đã tạm tắt ${cnt} Key lỗi / hết hạn ⏸`);
    }
  });
  $("btn-delete-failed-keys")?.addEventListener("click", async () => {
    const statusById = new Map((universalKeyStatus || []).map((s) => [s.id, s]));
    const before = (settings.universalKeys || []).length;
    settings.universalKeys = (settings.universalKeys || []).filter((k) => {
      const b = getEffectiveKeyBucket(k, statusById);
      return b !== "invalid" && b !== "exhausted";
    });
    const removed = before - settings.universalKeys.length;
    if (removed > 0) {
      if ($("batch-summary-actions")) $("batch-summary-actions").hidden = true;
      await persistUniversalKeys();
      showToast(`Đã xóa ${removed} Key chết / sai Key 🗑`);
    }
  });

  // Tab 3 AI Hub — Tier 3 (Search + Focused Provider Detail Drawer)
  $("ai-provider-search")?.addEventListener("input", (e) => {
    providerSearchQuery = e.target.value || "";
    renderProvidersHub();
  });
  $("btn-drawer-close")?.addEventListener("click", closeProviderDrawer);
  $("provider-drawer-backdrop")?.addEventListener("click", (e) => {
    if (e.target === $("provider-drawer-backdrop")) closeProviderDrawer();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && activeDrawerProviderId) closeProviderDrawer();
  });
  $("drawer-model-select")?.addEventListener("change", () => {
    if (!activeDrawerProviderId) return;
    const p = getProviderById(activeDrawerProviderId);
    const modelId = $("drawer-model-select").value;
    updateDrawerModelAdvice(p, modelId);
    document.querySelectorAll("#drawer-quick-models .option-chip").forEach((btn) => {
      btn.classList.toggle("active", btn.title && modelId && btn.textContent && getModelInfo(p.id, modelId).shortLabel === btn.textContent);
    });
  });
  $("btn-drawer-fetch-models")?.addEventListener("click", async () => {
    if (!activeDrawerProviderId) return;
    const p = getProviderById(activeDrawerProviderId);
    const pKeys = (settings.universalKeys || []).filter((k) => k.providerId === p.id);
    const apiKey = pKeys[0]?.apiKey || "";
    const baseUrl = $("drawer-base-url")?.value?.trim() || p.baseUrl;
    const btn = $("btn-drawer-fetch-models");
    btn.disabled = true;
    btn.textContent = "⏳ Đang tải…";
    try {
      const r = await sendMessageSafe({
        type: "LIST_PROVIDER_MODELS",
        providerId: p.id,
        apiKey,
        baseUrl
      });
      if (r?.ok && Array.isArray(r.models) && r.models.length > 0) {
        drawerFetchedModels = r.models;
        renderDrawerModelDropdown(p, $("drawer-model-select")?.value || p.defaultModel);
        showToast(`Đã nạp ${r.models.length} model từ API ${p.shortName} ✓`);
      } else {
        showToast(r?.error || `Đang dùng danh mục chuẩn có sẵn của ${p.shortName}`);
      }
    } catch (err) {
      showToast(`Không tải được từ API: ${err?.message || err}`);
    } finally {
      btn.disabled = false;
      btn.textContent = "↻ Tải từ API";
    }
  });
  $("btn-drawer-add-keys")?.addEventListener("click", async () => {
    if (!activeDrawerProviderId) return;
    const p = getProviderById(activeDrawerProviderId);
    const raw = $("drawer-add-key-input")?.value || "";
    const parsed = parseBulkApiKeys(raw);
    if (parsed.length === 0 && p.id !== "ollama") {
      return showToast("Hãy dán ít nhất 1 API Key vào ô bên cạnh");
    }
    const keysToAdd = parsed.length > 0 ? parsed : ["ollama-local"];
    const chosenModel =
      $("drawer-custom-model")?.value?.trim() ||
      $("drawer-model-select")?.value ||
      getRecommendedModelForProvider(p.id)?.id ||
      p.defaultModel;
    const chosenBaseUrl = $("drawer-base-url")?.value?.trim() || p.baseUrl;
    const existing = settings.universalKeys || [];
    let added = 0;
    for (const key of keysToAdd) {
      const dup = existing.some((k) => k.providerId === p.id && k.apiKey === key);
      if (dup) continue;
      existing.push(
        normalizeUniversalKeyRecord(
          {
            providerId: p.id,
            providerName: p.name,
            apiKey: key,
            model: chosenModel,
            baseUrl: chosenBaseUrl,
            enabled: true
          },
          existing.length
        )
      );
      added++;
    }
    settings.universalKeys = existing;
    if ($("drawer-add-key-input")) $("drawer-add-key-input").value = "";
    await persistUniversalKeys();
    renderDrawerKeysList(p);
    showToast(added > 0 ? `Đã thêm ${added} Key ${p.shortName} (${chosenModel}) ✓` : "Key đã tồn tại trong Pool");
  });
  $("btn-drawer-test-all")?.addEventListener("click", async () => {
    if (!activeDrawerProviderId) return;
    const p = getProviderById(activeDrawerProviderId);
    const pKeys = (settings.universalKeys || []).filter((k) => k.providerId === p.id);
    if (pKeys.length === 0) return showToast(`Chưa có Key nào của ${p.shortName}`);
    const btn = $("btn-drawer-test-all");
    btn.disabled = true;
    btn.textContent = `⏳ Test ${pKeys.length}…`;
    try {
      const r = await sendMessageSafe({ type: "TEST_ALL_UNIVERSAL_KEYS", universalKeys: pKeys });
      if (r?.ok) {
        if (r.universalKeyStatus) universalKeyStatus = r.universalKeyStatus;
        if (r.usage) aiUsageState = r.usage;
        renderDrawerKeysList(p);
        renderProvidersHub();
        const okCount = (r.results || []).filter((x) => x.ok).length;
        showToast(`${p.shortName}: ${okCount}/${pKeys.length} Key hoạt động tốt ✓`);
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "⚡ Test tất cả Key";
    }
  });
  $("btn-drawer-save")?.addEventListener("click", async () => {
    if (!activeDrawerProviderId) return;
    const p = getProviderById(activeDrawerProviderId);
    const chosenModel =
      $("drawer-custom-model")?.value?.trim() ||
      $("drawer-model-select")?.value ||
      getRecommendedModelForProvider(p.id)?.id ||
      p.defaultModel;
    const chosenBaseUrl = $("drawer-base-url")?.value?.trim() || p.baseUrl;
    for (const k of settings.universalKeys || []) {
      if (k.providerId === p.id) {
        k.model = chosenModel;
        k.baseUrl = chosenBaseUrl;
      }
    }
    const nextProvCfg = {
      ...(settings.providerConfigs || {}),
      [p.id]: {
        ...(settings.providerConfigs?.[p.id] || {}),
        model: chosenModel,
        baseUrl: chosenBaseUrl
      }
    };
    await saveSettings({ universalKeys: settings.universalKeys, providerConfigs: nextProvCfg });
    renderProvidersHub();
    renderUniversalPoolList();
    renderProfileDynamicWidgets();
    closeProviderDrawer();
    showToast(`Đã lưu cấu hình ${p.shortName} (${chosenModel}) ✓`);
  });

  // Tab 3 AI Hub — Tier 4 (Advanced Accordion Controls)
  $("opt-temperature")?.addEventListener("input", (e) => {
    if ($("val-temperature")) $("val-temperature").textContent = Number(e.target.value).toFixed(2);
  });
  $("opt-temperature")?.addEventListener("change", async (e) => {
    await saveSettings({ temperature: Number(e.target.value) });
    renderAiAccordionChips();
    renderStickyStripAndAccordionsMeta();
  });
  $("opt-hybrid-ocr-provider")?.addEventListener("change", async (e) => {
    await saveSettings({ hybridVisionHelperProvider: e.target.value });
    showToast(`Đã đổi Vision OCR phụ trợ sang ${getProviderById(e.target.value).shortName}`);
  });
  $("btn-reset-prompt")?.addEventListener("click", async () => {
    if ($("opt-custom-system-prompt")) $("opt-custom-system-prompt").value = DEFAULT_SYSTEM_PROMPT_SAMPLE;
    await saveSettings({ customSystemPrompt: DEFAULT_SYSTEM_PROMPT_SAMPLE });
    showToast("Đã nạp lại System Prompt mẫu chuẩn ✓");
  });
  $("btn-load-sample-glossary")?.addEventListener("click", async () => {
    const cur = settings.glossary || [];
    const existingSet = new Set(cur.map((g) => String(g.source || "").toLowerCase()));
    let added = 0;
    for (const item of SAMPLE_GLOSSARY_PACK) {
      if (!existingSet.has(item.source.toLowerCase())) {
        cur.push({ ...item });
        added++;
      }
    }
    settings.glossary = cur;
    await saveSettings({ glossary: cur });
    renderGlossary();
    renderStickyStripAndAccordionsMeta();
    showToast(added > 0 ? `Đã nạp ${added} thuật ngữ mẫu Game / Cổ trang ✓` : "Bộ thuật ngữ mẫu đã có đủ");
  });
  $("btn-export-stats-csv")?.addEventListener("click", () => {
    const rows = [["Provider", "Tier", "ImagesToday", "ImagesTotal", "ReqOK", "Req429", "TokensIn", "TokensOut", "EstCostUSD"]];
    for (const p of AI_PROVIDERS) {
      const pStats = aiUsageState?.providers?.[p.id];
      const td = pStats?.today || { imagesTranslated: 0, requestsSuccess: 0, requestsError429: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };
      const all = pStats?.allTime || { imagesTranslated: 0 };
      rows.push([
        p.name,
        p.shortBadge || "FREE",
        td.imagesTranslated || 0,
        all.imagesTranslated || 0,
        td.requestsSuccess || 0,
        td.requestsError429 || 0,
        td.inputTokens || 0,
        td.outputTokens || 0,
        (td.estimatedCostUsd || 0).toFixed(4)
      ]);
    }
    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `wipe-ai-stats-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Đã xuất báo cáo thống kê AI (.CSV) ✓");
  });

  $("opt-pool-mode")?.addEventListener("change", async () => {
    await setPoolModeQuick($("opt-pool-mode").value);
  });
  $("opt-manual-concurrency")?.addEventListener("input", (e) => {
    if ($("val-manual-concurrency")) $("val-manual-concurrency").textContent = e.target.value;
  });
  $("opt-per-key-concurrency")?.addEventListener("input", updateConcurrencySummary);
  $("opt-per-key-concurrency")?.addEventListener("change", persistUniversalKeys);

  // Tab 4 Profile 11-item interactive helpers
  $("btn-jump-ai-hub")?.addEventListener("click", () => activateSectionById("sec-keys"));
  $("opt-font-scale")?.addEventListener("input", (e) => {
    if ($("val-font-scale")) $("val-font-scale").textContent = `${e.target.value}x`;
  });
  $("btn-add-auto-site")?.addEventListener("click", async () => {
    const host = normalizeHost($("auto-site-input")?.value || "");
    if (!host) return showToast("Nhập tên miền hợp lệ (VD: mangadex.org)");
    const next = Array.from(new Set([...(settings.autoTranslateSites || []), host]));
    await saveSettings({ autoTranslateSites: next });
    $("auto-site-input").value = "";
    renderProfileDynamicWidgets();
    showToast(`Đã thêm ${host} vào Trang web luôn dịch ✓`);
  });
  $("btn-add-allowlist")?.addEventListener("click", async () => {
    const host = normalizeHost($("allowlist-quick-input")?.value || "");
    if (!host) return showToast("Nhập tên miền hợp lệ");
    const next = Array.from(new Set([...(settings.adblockWhitelist || []), host]));
    await saveSettings({ adblockWhitelist: next });
    if ($("opt-adblock-whitelist")) $("opt-adblock-whitelist").value = next.join("\n");
    $("allowlist-quick-input").value = "";
    renderProfileDynamicWidgets();
    showToast(`Đã thêm ${host} vào Trang không chặn ✓`);
  });
  $("btn-clear-offline-snaps")?.addEventListener("click", async () => {
    for (const snap of offlineSnapshots) {
      await deleteOfflineSnapshot(snap.url).catch(() => {});
    }
    await refreshCacheStats();
    renderBookshelfTab();
    showToast("Đã dọn sạch Cache Offline Chap");
  });
  $("btn-privacy-clear-history")?.addEventListener("click", async () => {
    bookshelfState.history = [];
    await saveBookshelfState(bookshelfState);
    renderBookshelfTab();
    renderHomeDiscoverTab();
    showToast("Đã xóa toàn bộ lịch sử duyệt ✓");
  });
  $("btn-privacy-clear-cookies")?.addEventListener("click", async () => {
    await sendMessageSafe({ type: "CLEAR_CACHE" }).catch(() => {});
    await refreshCacheStats();
    showToast("Đã dọn phiên tạm & bộ nhớ đệm ✓");
  });
  $("btn-refresh-analytics")?.addEventListener("click", async () => {
    globalAnalytics = await loadGlobalAnalytics().catch(() => globalAnalytics);
    renderProfileDynamicWidgets();
    showToast("Đã cập nhật thống kê tổng quát");
  });
  $("btn-reset-analytics")?.addEventListener("click", async () => {
    const empty = new GlobalAnalyticsTracker().reset();
    globalAnalytics = empty;
    await saveGlobalAnalytics(empty).catch(() => {});
    renderProfileDynamicWidgets();
    showToast("Đã đặt lại thống kê tổng quát về 0 ✓");
  });

  $("btn-refresh-pool")?.addEventListener("click", async () => {
    await refreshPoolStatus();
    showToast("Đã cập nhật trạng thái Universal Pool");
  });

  $("btn-test-all-keys")?.addEventListener("click", runCheckAllKeysBatch);

  document.querySelectorAll("#provider-filter-row .filter-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      providerFilter = btn.dataset.filter || "all";
      document.querySelectorAll("#provider-filter-row .filter-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderProvidersHub();
    });
  });

  $("btn-reset-today-usage")?.addEventListener("click", async () => {
    const r = await sendMessageSafe({ type: "RESET_AI_USAGE_TODAY" });
    if (r?.ok) {
      aiUsageState = r.usage;
      renderUniversalPoolList();
      renderProvidersHub();
      showToast("Đã đặt lại thống kê sử dụng hôm nay về 0 ✓");
    }
  });

  $("btn-refresh-adlog")?.addEventListener("click", refreshAdblockLog);
  $("btn-clear-adlog")?.addEventListener("click", async () => {
    await sendMessageSafe({ type: "ADBLOCK_CLEAR_LOG" });
    await refreshAdblockLog();
    showToast("Đã xóa nhật ký lọc");
  });

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      activateSectionById(btn.dataset.sec);
    });
  });

  const toggleDualTheme = async () => {
    const next = settings.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    await saveSettings({ theme: next });
    showToast(next === "dark" ? "Đã chuyển sang Giao diện Tối dịu 🌙" : "Đã chuyển sang Giao diện Sáng êm ☀️");
  };
  $("btn-theme")?.addEventListener("click", toggleDualTheme);
  $("btn-theme-quick")?.addEventListener("click", toggleDualTheme);
  $("btn-profile-theme-quick")?.addEventListener("click", toggleDualTheme);

  const applyInstantColorChange = async () => {
    renderColorPreviewSandbox();
    await saveSettings({
      colorPreset: $("opt-color-preset").value || "standard",
      darkBgTextColor: $("opt-dark-bg-color").value || "#FFE600",
      preserveAccentColor: $("opt-preserve-accent").checked
    });
  };
  $("opt-color-preset").addEventListener("change", applyInstantColorChange);
  $("opt-dark-bg-color").addEventListener("change", applyInstantColorChange);
  $("opt-preserve-accent").addEventListener("change", applyInstantColorChange);
  $("opt-max-width").addEventListener("input", (e) => ($("val-max-width").textContent = e.target.value));
  $("opt-quality").addEventListener("input", (e) => ($("val-quality").textContent = e.target.value));
  $("opt-tts-rate").addEventListener("input", (e) => {
    $("val-tts-rate").textContent = `${clampTtsRate(e.target.value)}x`;
  });

  $("btn-add-glossary").addEventListener("click", () => appendGlossaryRow());
  $("btn-save-all").addEventListener("click", async () => {
    await saveSettings(collectFormPartial());
    showToast("Đã lưu toàn bộ cài đặt ✓");
  });

  $("btn-refresh-cache").addEventListener("click", refreshCacheStats);
  $("btn-clear-cache").addEventListener("click", async () => {
    await sendMessageSafe({ type: "CLEAR_CACHE" });
    await refreshCacheStats();
    showToast("Đã xóa toàn bộ Cache IndexedDB");
  });

  $("btn-export-json").addEventListener("click", () => {
    const includeKeys = Boolean($("chk-export-keys")?.checked);
    const payload = buildUnifiedBackupPayload({
      settings,
      bookshelf: bookshelfState,
      analytics: globalAnalytics,
      includeApiKeys: includeKeys,
      appVersion: APP_VERSION
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `wipe-gemini-sync-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(includeKeys ? "Đã xuất Sync JSON (kèm API Key) ✓" : "Đã xuất Sync JSON an toàn (ẩn API Key) ✓");
  });

  $("import-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const imported = parseUnifiedBackupPayload(await file.text(), settings);
      await saveSettings(imported.settings);
      if (imported.bookshelf) {
        bookshelfState = imported.bookshelf;
        await saveBookshelfState(bookshelfState);
      }
      if (imported.analytics) {
        globalAnalytics = imported.analytics;
        await saveGlobalAnalytics(globalAnalytics);
      }
      populateForm();
      showToast("Đã nhập đồng bộ cấu hình PC ↔ Android thành công ✓");
    } catch (err) {
      showToast(`Lỗi nhập JSON: ${err.message}`);
    }
    e.target.value = "";
  });
}

init();
