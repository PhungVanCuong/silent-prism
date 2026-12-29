import {
  APP_VERSION,
  OVERLAY_MODES,
  COMIC_FONTS,
  TTS_AUDIO_MODES,
  TTS_READING_DIRECTIONS,
  DARK_BG_TEXT_COLORS,
  AI_STUDIO_API_KEYS_URL
} from "../shared/constants.js";
import { parseBulkApiKeys, maskApiKey } from "../shared/apiKeyPool.js";
import {
  AI_PROVIDERS,
  getProviderById,
  autoDetectKeyProvider,
  filterProvidersByTier
} from "../shared/aiProvidersRegistry.js";
import { normalizeUniversalKeyRecord } from "../shared/universalKeyPool.js";
import { formatCompactNumber } from "../shared/aiUsageTracker.js";
import { ADBLOCK_CATEGORY_META, DEFAULT_ADBLOCK_CATEGORIES } from "../shared/adblockRules.js";
import {
  COLOR_PRESETS,
  buildSolidZoneFromHex,
  resolveAdaptiveTextStyle
} from "../shared/colorContrastEngine.js";
import { clampTtsRate } from "../shared/tts-engine.js";
import { sendMessageSafe } from "../shared/runtime-bridge.js";

let settings = null;
let universalKeyStatus = [];
let poolMetrics = null;
let aiUsageState = null;
let providerFilter = "all";
let lastProbeResult = null;
const $ = (id) => document.getElementById(id);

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
  document.documentElement.setAttribute("data-theme", theme === "dark" ? "dark" : "light");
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
// UNIVERSAL KEY INSPECTOR & AUTO-DETECTOR (18+ AI PROVIDERS + PROXY KEYS)
// ============================================================================
function renderInspectorProviderSelect() {
  const sel = $("uni-provider-select");
  if (!sel) return;
  sel.textContent = "";
  const autoOpt = document.createElement("option");
  autoOpt.value = "auto";
  autoOpt.textContent = "✨ Tự nhận diện theo tiền tố Key / Base URL";
  sel.appendChild(autoOpt);
  for (const p of AI_PROVIDERS) {
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = `${p.name} (${p.pricingBadge})`;
    sel.appendChild(opt);
  }
}

function updateLiveAutoDetectHint() {
  const raw = $("uni-key-input")?.value || "";
  const baseUrl = $("uni-base-url")?.value?.trim() || "";
  const explicitProv = $("uni-provider-select")?.value || "auto";
  const keys = parseBulkApiKeys(raw);

  const badgeEl = $("uni-detect-badge");
  const keyLink = $("uni-quick-key-link");
  const usageLink = $("uni-quick-usage-link");

  if (keys.length === 0 && !baseUrl) {
    if (badgeEl) {
      badgeEl.textContent =
        "Dán 1 Key để kiểm tra hạn mức/số dư trực tiếp, hoặc dán nhiều Key (mỗi dòng 1 Key) để thêm hàng loạt vào Pool.";
    }
    if (explicitProv !== "auto") {
      const p = getProviderById(explicitProv);
      if (keyLink) keyLink.href = p.keyUrl;
      if (usageLink) usageLink.href = p.usageUrl;
    }
    return;
  }

  const firstKey = keys[0] || "";
  const det = autoDetectKeyProvider(firstKey, baseUrl);
  const effectiveId = explicitProv !== "auto" ? explicitProv : det.providerId;
  const prov = getProviderById(effectiveId);

  if (keyLink) {
    keyLink.href = prov.keyUrl;
    keyLink.textContent = `🔑 Lấy Key ${prov.shortName} ↗`;
  }
  if (usageLink) {
    usageLink.href = prov.usageUrl;
    usageLink.textContent = `📊 Hạn mức ${prov.shortName} ↗`;
  }
  if (badgeEl) {
    const multiNote = keys.length > 1 ? ` · Đã phát hiện ${keys.length} Key dán hàng loạt!` : "";
    badgeEl.textContent = `🎯 Nhận diện: ${prov.name} (${prov.pricingBadge}) — ${det.reason}${multiNote}`;
  }
}

async function runLiveKeyProbe() {
  const raw = $("uni-key-input")?.value || "";
  const keys = parseBulkApiKeys(raw);
  const apiKey = keys[0] || "";
  const baseUrl = $("uni-base-url")?.value?.trim() || "";
  const providerId = $("uni-provider-select")?.value || "auto";
  const model = $("uni-model-input")?.value?.trim() || "";

  if (!apiKey && !baseUrl) {
    showToast("Hãy dán ít nhất 1 API Key (hoặc nhập URL Ollama local) trước khi kiểm tra");
    return;
  }

  const btn = $("btn-uni-probe");
  btn.disabled = true;
  btn.textContent = "⏳ Đang kiểm tra trực tiếp…";
  $("uni-add-status").textContent = "";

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
    $("probe-title").textContent = `${res.providerName || "AI Provider"} · ${res.pricingBadge || ""} · ${
      res.supportsVision ? "👁 Vision trực tiếp" : "📝 Dịch 2 bước (Text)"
    } · ${res.latencyMs || 0}ms`;
    const badge = $("probe-badge");
    badge.className = `tier-badge ${res.ok ? "free" : res.rateLimited ? "freemium" : "paid"}`;
    badge.textContent = res.statusBadge || (res.ok ? "🟢 Hoạt động tốt" : "🔴 Lỗi Key");
    $("probe-summary").textContent = `${res.summary || res.error || ""} (${res.detectionReason || ""})`;

    const models = Array.isArray(res.models) && res.models.length > 0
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
    btn.textContent = "⚡ Kiểm tra trực tiếp Key này";
  }
}

async function addKeysFromInspector({ overrideProbe = null } = {}) {
  const raw = $("uni-key-input")?.value || "";
  const parsedKeys = overrideProbe?.apiKey ? [overrideProbe.apiKey] : parseBulkApiKeys(raw);
  const explicitProv = overrideProbe?.detectedProviderId || $("uni-provider-select")?.value || "auto";
  const baseUrl = overrideProbe?.baseUrl || $("uni-base-url")?.value?.trim() || "";
  const customModel =
    (overrideProbe ? $("probe-model-select")?.value : $("uni-model-input")?.value?.trim()) || "";

  if (parsedKeys.length === 0 && !baseUrl) {
    showToast("Hãy dán ít nhất 1 API Key vào ô phía trên");
    return;
  }

  const list = structuredClone(settings.universalKeys || []);
  const existingSig = new Set(
    list.map((k) => `${k.providerId}|${String(k.baseUrl || "").replace(/\/+$/, "").toLowerCase()}|${k.apiKey}`)
  );

  const keysToProcess = parsedKeys.length > 0 ? parsedKeys : [""];
  let added = 0;
  for (const key of keysToProcess) {
    const pid = explicitProv !== "auto" ? explicitProv : autoDetectKeyProvider(key, baseUrl).providerId;
    const prov = getProviderById(pid);
    const effBase = baseUrl || prov.baseUrl;
    const sig = `${prov.id}|${effBase.replace(/\/+$/, "").toLowerCase()}|${key}`;
    if (existingSig.has(sig)) continue;
    existingSig.add(sig);

    const rec = normalizeUniversalKeyRecord(
      {
        providerId: prov.id,
        apiKey: key,
        baseUrl: effBase,
        model: customModel || prov.defaultModel,
        enabled: true,
        quotaInfo: overrideProbe?.quotaInfo || null
      },
      list.filter((k) => k.providerId === prov.id).length
    );
    list.push(rec);
    added++;
  }

  const res = await sendMessageSafe({
    type: "SAVE_UNIVERSAL_KEYS",
    universalKeys: list,
    poolMode: $("opt-pool-mode")?.value || settings.poolMode || "parallel_all"
  });
  if (res?.ok) {
    settings = res.settings;
    universalKeyStatus = res.universalKeyStatus || [];
    poolMetrics = res.poolMetrics || null;
    if (res.usage) aiUsageState = res.usage;
    $("uni-key-input").value = "";
    $("uni-probe-result").hidden = true;
    const skipped = keysToProcess.length - added;
    $("uni-add-status").textContent =
      added > 0
        ? `✓ Đã thêm ${added} Key vào Universal Pool chạy song song${skipped > 0 ? ` (bỏ qua ${skipped} trùng)` : ""}!`
        : "Các Key này đã có sẵn trong Pool.";
    renderUniversalPoolList();
    renderProvidersHub();
    updateLiveAutoDetectHint();
    showToast(added > 0 ? `Đã thêm ${added} Key vào Pool chạy song song ⚡` : "Key đã có trong Pool");
  }
}

// ============================================================================
// UNIFIED MULTI-AI KEY POOL LIST & CONCURRENCY SUMMARY
// ============================================================================
function updateConcurrencySummary() {
  const perKey = Math.max(1, Math.min(3, Number($("opt-per-key-concurrency")?.value) || 2));
  const enabledKeys = (settings?.universalKeys || []).filter((k) => k && k.enabled !== false);
  const healthyCount = poolMetrics?.healthyCount ?? enabledKeys.length;
  const provCount = poolMetrics?.providerCount ?? new Set(enabledKeys.map((k) => k.providerId)).size;
  const totalConc = Math.min(14, Math.max(2, Math.max(1, healthyCount || enabledKeys.length) * perKey));

  if ($("val-per-key-concurrency")) $("val-per-key-concurrency").textContent = String(perKey);
  if ($("val-total-concurrency")) {
    $("val-total-concurrency").textContent =
      `Tổng tốc độ song song hiện tại: ${totalConc} ảnh cùng lúc (${enabledKeys.length} Key đang bật × ${perKey} luồng/Key, tối đa 14)`;
  }
  if ($("pool-summary-line")) {
    $("pool-summary-line").textContent =
      enabledKeys.length === 0
        ? "Chưa có Key nào trong Pool — hãy dán 1 hoặc nhiều Key từ bất kỳ hãng AI nào ở ô phía trên."
        : `⚡ ${healthyCount}/${enabledKeys.length} Key khỏe • ${provCount} hãng AI chạy song song • ${totalConc} luồng (Failover 0ms)`;
  }
  const sharedBanner = $("shared-project-banner");
  if (sharedBanner) {
    const warn = poolMetrics?.sharedProjectWarning || "";
    sharedBanner.textContent = warn;
    sharedBanner.hidden = !warn;
  }
}

function renderUniversalPoolList() {
  const wrap = $("uni-keys-list");
  if (!wrap) return;
  wrap.textContent = "";
  updateConcurrencySummary();

  const keys = settings?.universalKeys || [];
  if (keys.length === 0) {
    const empty = document.createElement("p");
    empty.className = "desc";
    empty.style.margin = "0";
    const link = document.createElement("a");
    link.href = AI_STUDIO_API_KEYS_URL;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "🔑 Lấy API Key Gemini miễn phí tại Google AI Studio ↗";
    empty.append(
      document.createTextNode("Pool đang trống. Bạn có thể dán Key Gemini, Groq, OpenRouter, ChatGPT, Claude… ở ô trên hoặc "),
      link
    );
    wrap.appendChild(empty);
    return;
  }

  const statusById = new Map((universalKeyStatus || []).map((s) => [s.id, s]));

  keys.forEach((entry, idx) => {
    const prov = getProviderById(entry.providerId);
    const live = statusById.get(entry.id);
    const masked = maskApiKey(entry.apiKey || "local");
    const keyStats = aiUsageState?.providers?.[entry.providerId]?.keys?.[masked];
    const td = keyStats?.today || { imagesTranslated: 0, requestsTotal: 0, totalTokens: 0, estimatedCostUsd: 0 };

    const row = document.createElement("div");
    row.className = "uni-key-row";

    const top = document.createElement("div");
    top.className = "uni-key-top";

    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = entry.enabled !== false;
    chk.title = "Bật / tắt Key này trong Pool song song";
    chk.style.width = "17px";
    chk.style.height = "17px";
    chk.addEventListener("change", async () => {
      settings.universalKeys[idx].enabled = chk.checked;
      await persistUniversalKeys();
    });

    const provTag = document.createElement("strong");
    provTag.textContent = `${entry.label || `${prov.shortName} #${idx + 1}`}`;

    const tierBadge = document.createElement("span");
    tierBadge.className = `tier-badge ${prov.pricingTier}`;
    tierBadge.textContent = prov.pricingBadge;

    const capTag = document.createElement("span");
    capTag.className = "profile-meta";
    capTag.textContent = `${masked} · ${entry.supportsVision ? "👁 Vision" : "📝 2 Bước"}`;

    const healthBadge = document.createElement("span");
    const st = live?.status || "healthy";
    healthBadge.className = `key-health-badge ${
      st === "healthy" ? "healthy" : st === "cooldown" ? "cooldown" : "invalid"
    }`;
    healthBadge.textContent =
      !entry.enabled
        ? "⚪ Đang tắt"
        : st === "healthy"
          ? "🟢 Sẵn sàng"
          : st === "cooldown"
            ? `🟡 Nghỉ ${Math.max(1, Math.ceil((live?.cooldownRemainingMs || 3000) / 1000))}s`
            : st === "daily_exhausted"
              ? "⛔ Hết quota ngày"
              : "🔴 Key lỗi";

    top.append(chk, provTag, tierBadge, capTag, healthBadge);

    const ctrl = document.createElement("div");
    ctrl.className = "uni-key-controls";

    const modelInp = document.createElement("input");
    modelInp.type = "text";
    modelInp.value = entry.model || prov.defaultModel;
    modelInp.placeholder = `Model (${prov.defaultModel})`;
    modelInp.addEventListener("change", async () => {
      settings.universalKeys[idx].model = modelInp.value.trim() || prov.defaultModel;
      await persistUniversalKeys();
      showToast(`Đã cập nhật model cho ${entry.label} ✓`);
    });

    const btnTest = document.createElement("button");
    btnTest.className = "btn ghost";
    btnTest.type = "button";
    btnTest.textContent = "⚡ Test";

    const btnDel = document.createElement("button");
    btnDel.className = "btn warn";
    btnDel.type = "button";
    btnDel.textContent = "Xóa";
    btnDel.addEventListener("click", async () => {
      settings.universalKeys.splice(idx, 1);
      await persistUniversalKeys();
      showToast("Đã xóa Key khỏi Pool");
    });

    ctrl.append(modelInp, btnTest, btnDel);

    const statsLine = document.createElement("div");
    statsLine.className = "uni-key-stats";
    const costStr = prov.pricingTier === "free" || td.estimatedCostUsd === 0 ? "$0.00" : `$${td.estimatedCostUsd.toFixed(4)}`;
    statsLine.textContent = `Hôm nay: ${td.imagesTranslated} ảnh • ${td.requestsTotal} req • ${formatCompactNumber(td.totalTokens)} tok • ${costStr}${
      keyStats?.lastQuotaSnapshot?.summary ? ` | ${keyStats.lastQuotaSnapshot.summary}` : ""
    }`;

    btnTest.addEventListener("click", async () => {
      btnTest.disabled = true;
      btnTest.textContent = "⏳…";
      statsLine.textContent = `Đang kiểm tra trực tiếp ${prov.name} (${modelInp.value})…`;
      try {
        const r = await sendMessageSafe({
          type: "PROBE_UNIVERSAL_KEY",
          apiKey: entry.apiKey,
          providerId: entry.providerId,
          baseUrl: entry.baseUrl,
          model: modelInp.value.trim() || prov.defaultModel
        });
        if (r?.usage) aiUsageState = r.usage;
        statsLine.textContent = `${r.statusBadge || (r.ok ? "🟢" : "🔴")} ${r.summary || r.error || ""} (${r.latencyMs || 0}ms)`;
        healthBadge.className = `key-health-badge ${r.ok ? "healthy" : r.rateLimited ? "cooldown" : "invalid"}`;
        healthBadge.textContent = r.ok ? "🟢 Sẵn sàng" : r.rateLimited ? "🟡 RPM Limit" : "🔴 Key lỗi";
        renderProvidersHub();
      } finally {
        btnTest.disabled = false;
        btnTest.textContent = "⚡ Test";
      }
    });

    row.append(top, ctrl, statsLine);
    wrap.appendChild(row);
  });
}

async function persistUniversalKeys() {
  const res = await sendMessageSafe({
    type: "SAVE_UNIVERSAL_KEYS",
    universalKeys: settings.universalKeys || [],
    poolMode: $("opt-pool-mode")?.value || settings.poolMode || "parallel_all",
    perKeyConcurrency: Math.max(1, Math.min(3, Number($("opt-per-key-concurrency")?.value) || 2))
  });
  if (res?.ok) {
    settings = res.settings;
    universalKeyStatus = res.universalKeyStatus || [];
    poolMetrics = res.poolMetrics || null;
    if (res.usage) aiUsageState = res.usage;
    renderUniversalPoolList();
    renderProvidersHub();
  }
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
// 18+ AI PROVIDERS CATALOG & USAGE DASHBOARD
// ============================================================================
function renderProvidersHub() {
  const grid = $("providers-grid");
  if (!grid || !settings) return;
  const uniKeys = settings.universalKeys || [];
  const activeId = settings.activeProvider || "gemini";
  const activeProv = getProviderById(activeId);

  const countByProv = new Map();
  for (const k of uniKeys) {
    if (k.enabled === false) continue;
    countByProv.set(k.providerId, (countByProv.get(k.providerId) || 0) + 1);
  }
  const pooledProviders = countByProv.size;

  if ($("ai-hub-active-summary")) {
    $("ai-hub-active-summary").textContent =
      `Chế độ: ${settings.poolMode === "primary_with_fallback" ? `Ưu tiên ${activeProv.shortName}` : "Hợp lực song song mọi hãng"} · Đang chạy: ${uniKeys.filter((k) => k.enabled !== false).length} Key từ ${pooledProviders}/${AI_PROVIDERS.length} hãng AI`;
  }

  const list = filterProvidersByTier(providerFilter, settings.providerConfigs || {}, uniKeys);
  grid.textContent = "";
  for (const p of list) {
    const keyCount = countByProv.get(p.id) || 0;
    const pStats = aiUsageState?.providers?.[p.id];
    const td = pStats?.today || { imagesTranslated: 0, requestsTotal: 0, totalTokens: 0, estimatedCostUsd: 0 };
    const all = pStats?.allTime || { imagesTranslated: 0, totalTokens: 0, estimatedCostUsd: 0 };
    const costLabel =
      p.pricingTier === "free" || td.estimatedCostUsd === 0
        ? "$0.00 (Free)"
        : `$${td.estimatedCostUsd.toFixed(4)}`;

    const card = document.createElement("div");
    card.className = `provider-card${keyCount > 0 ? " selected" : ""}`;

    const head = document.createElement("div");
    head.className = "provider-card-head";
    const nameEl = document.createElement("span");
    nameEl.className = "provider-name";
    nameEl.textContent = `${p.id === activeId ? "★ " : ""}${p.name}`;
    const badge = document.createElement("span");
    badge.className = `tier-badge ${p.pricingTier}`;
    badge.textContent = p.pricingBadge;
    head.append(nameEl, badge);

    const keyLine = document.createElement("div");
    keyLine.className = "provider-usage-line";
    keyLine.textContent =
      keyCount > 0
        ? `🟢 ${keyCount} Key đang chạy song song • ${p.hybridTwoStep ? "📝 Dịch 2 bước" : "👁 Vision trực tiếp"}`
        : `⚪ Chưa thêm Key • ${p.hybridTwoStep ? "📝 Dịch 2 bước" : "👁 Vision trực tiếp"}`;

    const usageLine = document.createElement("div");
    usageLine.className = "provider-usage-line";
    usageLine.textContent =
      `Hôm nay: ${td.imagesTranslated} ảnh • ${td.requestsTotal} req • ${formatCompactNumber(td.totalTokens)} tok • ${costLabel} | Tổng: ${all.imagesTranslated} ảnh`;

    const links = document.createElement("div");
    links.className = "provider-card-links";
    const aKey = document.createElement("a");
    aKey.href = p.keyUrl;
    aKey.target = "_blank";
    aKey.rel = "noopener noreferrer";
    aKey.textContent = "🔑 Lấy Key ↗";
    aKey.addEventListener("click", (e) => e.stopPropagation());

    const aUsage = document.createElement("a");
    aUsage.href = p.usageUrl;
    aUsage.target = "_blank";
    aUsage.rel = "noopener noreferrer";
    aUsage.textContent = "📊 Hạn mức/Số dư ↗";
    aUsage.addEventListener("click", (e) => e.stopPropagation());

    links.append(aKey, aUsage);
    card.append(head, keyLine, usageLine, links);

    card.addEventListener("click", () => {
      if ($("uni-provider-select")) $("uni-provider-select").value = p.id;
      if ($("uni-model-input")) $("uni-model-input").placeholder = `VD: ${p.defaultModel}`;
      if ($("uni-base-url")) $("uni-base-url").placeholder = p.baseUrl;
      updateLiveAutoDetectHint();
      $("uni-key-input")?.focus();
      showToast(`Đã chọn ${p.name} — hãy dán API Key vào ô Kiểm tra ở trên`);
    });
    grid.appendChild(card);
  }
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
  const res = await sendMessageSafe({ type: "SAVE_SETTINGS", partial });
  if (res?.ok) {
    settings = res.settings;
    if (res.universalKeyStatus) universalKeyStatus = res.universalKeyStatus;
    if (res.poolMetrics) poolMetrics = res.poolMetrics;
  }
  return res;
}

async function refreshCacheStats() {
  const res = await sendMessageSafe({ type: "GET_CACHE_STATS" });
  if (!res?.ok) return;
  const st = res.stats;
  $("cache-stats-text").textContent = `Đã lưu ${st.comicCount} ảnh truyện trong IndexedDB (~${formatBytes(st.totalBytes)}).`;
}

function collectFormPartial() {
  const glossary = [...document.querySelectorAll("#glossary-list .glossary-row")]
    .map((row) => {
      const ins = row.querySelectorAll("input");
      return { source: ins[0].value.trim(), target: ins[1].value.trim(), note: ins[2].value.trim() };
    })
    .filter((g) => g.source && g.target);

  const perKeyConc = Math.max(1, Math.min(3, Number($("opt-per-key-concurrency").value) || 2));
  const adblockCategories = {};
  for (const cat of ADBLOCK_CATEGORY_META) {
    const el = $(`adblock-cat-${cat.id}`);
    adblockCategories[cat.id] = el ? el.checked : true;
  }

  return {
    universalKeys: settings.universalKeys || [],
    poolMode: $("opt-pool-mode").value || "parallel_all",
    enableModelFallback: $("opt-model-fallback").checked,
    enableCrossProviderFallback: $("opt-cross-provider-fallback").checked,
    perKeyConcurrency: perKeyConc,
    overlayMode: $("opt-overlay-mode").value,
    comicFont: $("opt-comic-font").value,
    colorPreset: $("opt-color-preset").value || "standard",
    preserveAccentColor: $("opt-preserve-accent").checked,
    darkBgTextColor: $("opt-dark-bg-color").value || "#FFE600",
    maxImageWidth: Number($("opt-max-width").value) || 860,
    jpegQuality: Number($("opt-quality").value) || 0.72,
    minImageSize: Number($("opt-min-size").value) || 180,
    ttsAudioMode: $("opt-tts-mode").value || "vi",
    ttsReadingDirection: $("opt-tts-direction").value || "auto",
    ttsRate: clampTtsRate($("opt-tts-rate").value),
    smartTokenSaver: $("opt-smart-token-saver").checked,
    ttsAutoFollowCamera: $("opt-tts-camera").checked,
    ttsCodeSwitch: $("opt-tts-codeswitch").checked,
    enableTurboManhwaBatch: $("opt-turbo-manhwa").checked,
    mangaUppercase: $("opt-manga-uppercase").checked,
    includeSfx: $("opt-include-sfx").checked,
    adblockEnabled: $("opt-adblock-enabled").checked,
    adblockCategories,
    adblockWhitelist: String($("opt-adblock-whitelist").value || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
    adblockCustomRules: String($("opt-adblock-custom").value || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean),
    glossary
  };
}

function populateForm() {
  applyTheme(settings.theme);
  renderInspectorProviderSelect();

  $("opt-pool-mode").value = settings.poolMode || "parallel_all";
  $("opt-per-key-concurrency").value = String(Math.max(1, Math.min(3, Number(settings.perKeyConcurrency) || 2)));
  $("opt-model-fallback").checked = settings.enableModelFallback !== false;
  $("opt-cross-provider-fallback").checked = settings.enableCrossProviderFallback !== false;

  populateSelect($("opt-overlay-mode"), OVERLAY_MODES, settings.overlayMode, (m) => m.label, (m) => m.id);
  populateSelect($("opt-comic-font"), COMIC_FONTS, settings.comicFont, (f) => f.label, (f) => f.id);
  populateSelect($("opt-color-preset"), COLOR_PRESETS, settings.colorPreset || "standard", (p) => p.label, (p) => p.id);
  $("opt-preserve-accent").checked = settings.preserveAccentColor !== false;
  populateSelect($("opt-dark-bg-color"), DARK_BG_TEXT_COLORS, settings.darkBgTextColor || "#FFE600", (c) => c.label, (c) => c.hex);
  renderColorPreviewSandbox();

  populateSelect($("opt-tts-mode"), TTS_AUDIO_MODES, settings.ttsAudioMode || "vi", (m) => m.label, (m) => m.id);
  populateSelect(
    $("opt-tts-direction"),
    TTS_READING_DIRECTIONS,
    settings.ttsReadingDirection || "auto",
    (d) => `${d.label}${d.id === "ltr" ? " (Manhwa/Webtoon)" : d.id === "rtl" ? " (Manga Nhật)" : " (Tự động)"}`,
    (d) => d.id
  );
  $("opt-max-width").value = settings.maxImageWidth ?? 860;
  $("val-max-width").textContent = String(settings.maxImageWidth ?? 860);
  $("opt-quality").value = settings.jpegQuality ?? 0.72;
  $("val-quality").textContent = String(settings.jpegQuality ?? 0.72);
  $("opt-min-size").value = settings.minImageSize ?? 180;
  const ttsRate = clampTtsRate(settings.ttsRate ?? 1.25);
  $("opt-tts-rate").value = String(ttsRate);
  $("val-tts-rate").textContent = `${ttsRate}x`;
  $("opt-smart-token-saver").checked = settings.smartTokenSaver !== false;
  $("opt-tts-camera").checked = settings.ttsAutoFollowCamera !== false;
  $("opt-tts-codeswitch").checked = settings.ttsCodeSwitch !== false;
  $("opt-turbo-manhwa").checked = settings.enableTurboManhwaBatch !== false;
  $("opt-manga-uppercase").checked = settings.mangaUppercase !== false;
  $("opt-include-sfx").checked = settings.includeSfx !== false;

  $("opt-adblock-enabled").checked = settings.adblockEnabled !== false;
  renderAdblockCategories();
  $("opt-adblock-whitelist").value = (settings.adblockWhitelist || []).join("\n");
  $("opt-adblock-custom").value = (settings.adblockCustomRules || []).join("\n");

  renderUniversalPoolList();
  renderProvidersHub();
  renderGlossary();
  renderProfiles();
}

async function init() {
  const res = await sendMessageSafe({ type: "GET_SETTINGS" });
  settings = res.settings;
  const brandSub = document.querySelector(".brand span");
  if (brandSub && APP_VERSION) brandSub.textContent = `v${APP_VERSION} • FREE 0 XU · 18+ AI Pool`;
  universalKeyStatus = res.universalKeyStatus || [];
  poolMetrics = res.poolMetrics || null;
  const usageRes = await sendMessageSafe({ type: "GET_AI_USAGE" }).catch(() => null);
  aiUsageState = usageRes?.usage || null;
  populateForm();
  await refreshCacheStats();
  await refreshAdblockLog();

  const activateSectionById = (secId) => {
    if (!secId || !$(secId)) return;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.sec === secId));
    document.querySelectorAll(".section").forEach((s) => s.classList.toggle("active", s.id === secId));
  };
  if (location.hash && location.hash.startsWith("#sec-")) activateSectionById(location.hash.slice(1));
  window.addEventListener("hashchange", () => {
    if (location.hash && location.hash.startsWith("#sec-")) activateSectionById(location.hash.slice(1));
  });

  $("uni-key-input")?.addEventListener("input", updateLiveAutoDetectHint);
  $("uni-base-url")?.addEventListener("input", updateLiveAutoDetectHint);
  $("uni-provider-select")?.addEventListener("change", updateLiveAutoDetectHint);

  $("btn-uni-probe")?.addEventListener("click", runLiveKeyProbe);
  $("btn-uni-add")?.addEventListener("click", () => addKeysFromInspector());
  $("btn-probe-add")?.addEventListener("click", () => addKeysFromInspector({ overrideProbe: lastProbeResult }));

  $("opt-pool-mode")?.addEventListener("change", async () => {
    settings.poolMode = $("opt-pool-mode").value;
    await persistUniversalKeys();
    showToast("Đã cập nhật chế độ điều phối Pool ✓");
  });
  $("opt-per-key-concurrency")?.addEventListener("input", updateConcurrencySummary);
  $("opt-per-key-concurrency")?.addEventListener("change", persistUniversalKeys);

  $("btn-refresh-pool")?.addEventListener("click", async () => {
    await refreshPoolStatus();
    showToast("Đã cập nhật trạng thái Universal Pool");
  });

  $("btn-test-all-keys")?.addEventListener("click", async () => {
    const keys = settings.universalKeys || [];
    if (keys.length === 0) {
      showToast("Chưa có Key nào trong Pool để kiểm tra");
      return;
    }
    const btn = $("btn-test-all-keys");
    btn.disabled = true;
    btn.textContent = `⏳ Đang test ${keys.length} Key…`;
    try {
      const r = await sendMessageSafe({ type: "TEST_ALL_UNIVERSAL_KEYS", universalKeys: keys });
      if (r?.ok) {
        universalKeyStatus = r.universalKeyStatus || [];
        poolMetrics = r.poolMetrics || null;
        if (r.usage) aiUsageState = r.usage;
        renderUniversalPoolList();
        renderProvidersHub();
        const okCount = (r.results || []).filter((x) => x.ok).length;
        showToast(`Đã test xong: ${okCount}/${keys.length} Key hoạt động tốt ✓`);
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "🧪 Test tất cả Key trong Pool";
    }
  });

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
      document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".section").forEach((s) => s.classList.remove("active"));
      btn.classList.add("active");
      $(btn.dataset.sec).classList.add("active");
    });
  });

  $("btn-theme").addEventListener("click", async () => {
    const next = settings.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    await saveSettings({ theme: next });
  });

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
    const includeKeys = $("chk-export-keys").checked;
    const payload = structuredClone(settings);
    if (!includeKeys) {
      delete payload.apiKeys;
      delete payload.universalKeys;
      if (payload.providerConfigs) {
        for (const cfg of Object.values(payload.providerConfigs)) {
          if (cfg && typeof cfg === "object") cfg.apiKeys = [];
        }
      }
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `wipe-gemini-config-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  $("import-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object") throw new Error("JSON không hợp lệ");
      await saveSettings(parsed);
      populateForm();
      showToast("Đã nhập cấu hình thành công ✓");
    } catch (err) {
      showToast(`Lỗi nhập JSON: ${err.message}`);
    }
    e.target.value = "";
  });
}

init();
