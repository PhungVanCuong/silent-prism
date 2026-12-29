/**
 * Key Hub Helpers, Auto-Populate Recommendations, Batch Key Checker & Accordion State
 * (`src/shared/keyBatchChecker.js`) — pure ES module shared by UI and Unit Tests.
 */
import { getProviderById, autoDetectKeyProvider, getModelInfo } from "./aiProvidersRegistry.js";
import { getRecommendedModelForProvider, getQuickRecommendedModels } from "./aiModelsCatalog.js";
import { parseBulkApiKeys } from "./apiKeyPool.js";
import { normalizeUniversalKeyRecord } from "./universalKeyPool.js";

export const ACCORDION_STORAGE_KEY = "wipe_ui_accordions_v1";

/**
 * Resolves real, non-empty Recommended Model & Standard Base URL for any selected provider
 * (or auto-detected provider from raw pasted key text).
 */
export function getProviderAutoFillDefaults(selectedProviderId = "auto", { rawKeyText = "", customBaseUrl = "" } = {}) {
  let resolvedId = String(selectedProviderId || "auto").toLowerCase();
  let detectedLabel = "";

  if (resolvedId === "auto") {
    const keys = parseBulkApiKeys(rawKeyText);
    if (keys.length > 0 || customBaseUrl) {
      const det = autoDetectKeyProvider(keys[0] || "", customBaseUrl);
      resolvedId = det.providerId || "gemini";
      detectedLabel = det.reason || "";
    } else {
      resolvedId = "gemini";
    }
  }

  const provider = getProviderById(resolvedId);
  const recModel = getRecommendedModelForProvider(provider.id);
  const quickModels = getQuickRecommendedModels(provider.id);
  const modelId = recModel?.id || provider.defaultModel;
  const baseUrl = provider.baseUrl || "https://api.openai.com/v1";

  return {
    selectedMode: selectedProviderId,
    providerId: provider.id,
    provider,
    modelId,
    modelInfo: getModelInfo(provider.id, modelId),
    quickModels,
    baseUrl,
    keyUrl: provider.keyUrl,
    usageUrl: provider.usageUrl,
    pricingTier: provider.pricingTier,
    pricingBadge: provider.pricingBadge,
    shortBadge: provider.shortBadge || "FREE",
    detectedLabel,
    isCustomOrLocal: provider.id === "custom" || provider.id === "ollama"
  };
}

/**
 * Merges 1 or multiple newline/comma-separated API Keys cleanly into `existingKeys`.
 * Supports automatic per-key provider detection when `providerId === "auto"`,
 * deduplicates against existing keys & within the pasted batch, and preserves exact model + baseUrl.
 */
export function mergeBulkKeysIntoPool(
  existingKeys = [],
  { rawText = "", providerId = "auto", modelId = "", baseUrl = "", apiFormat = "openai" } = {}
) {
  const existing = Array.isArray(existingKeys) ? existingKeys.slice() : [];
  const rawTokens = String(rawText || "")
    .split(/[\r\n,;]+/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("#"));
  const parsed = parseBulkApiKeys(rawText);
  const keysToProcess = parsed.length > 0 ? parsed : providerId === "ollama" ? ["ollama-local"] : [];

  const seen = new Set(existing.map((k) => `${k.providerId}::${String(k.apiKey || "").trim()}`));
  const addedEntries = [];
  let duplicateCount = Math.max(0, rawTokens.length - parsed.length);

  for (const rawKey of keysToProcess) {
    const cleanKey = String(rawKey || "").trim();
    if (!cleanKey) continue;

    let effProviderId = providerId;
    if (!effProviderId || effProviderId === "auto") {
      effProviderId = autoDetectKeyProvider(cleanKey, baseUrl).providerId || "gemini";
    }
    const prov = getProviderById(effProviderId);
    const rec = getRecommendedModelForProvider(prov.id);

    // If user picked "auto" and pasted keys from DIFFERENT providers in one go,
    // use each provider's own recommended model & baseUrl instead of forcing Gemini's onto Groq!
    const useOverrideModel = providerId !== "auto" && Boolean(String(modelId || "").trim());
    const useOverrideBase = providerId !== "auto" && Boolean(String(baseUrl || "").trim());

    const effModel = useOverrideModel ? String(modelId).trim() : rec?.id || prov.defaultModel;
    const effBaseUrl = useOverrideBase ? String(baseUrl).trim() : prov.baseUrl;

    const dedupKey = `${prov.id}::${cleanKey}`;
    if (seen.has(dedupKey)) {
      duplicateCount++;
      continue;
    }
    seen.add(dedupKey);

    const record = normalizeUniversalKeyRecord(
      {
        providerId: prov.id,
        providerName: prov.name,
        apiKey: cleanKey,
        model: effModel,
        baseUrl: effBaseUrl,
        apiFormat: prov.id === "custom" ? apiFormat : prov.adapter,
        enabled: true
      },
      existing.length
    );
    existing.push(record);
    addedEntries.push(record);
  }

  return {
    nextKeys: existing,
    addedCount: addedEntries.length,
    duplicateCount,
    addedEntries
  };
}

/**
 * Classifies a probe response cleanly into UI status bucket:
 *   "ok" | "cooldown" | "exhausted" | "invalid"
 */
export function classifyProbeOutcome(probe) {
  if (!probe) {
    return { bucket: "invalid", icon: "🔴", label: "Lỗi kiểm tra", detail: "Không nhận được phản hồi" };
  }
  if (probe.ok) {
    const lat = Number(probe.latencyMs) > 0 ? `${Math.round(probe.latencyMs)}ms` : "nhanh";
    const extra = probe.summary || probe.quotaSummary || "Sẵn sàng";
    return {
      bucket: "ok",
      icon: "🟢",
      label: "Hoạt động",
      detail: `${lat} • ${extra}`
    };
  }
  const status = Number(probe.status || 0);
  const msg = String(probe.error || probe.summary || "");
  if (
    probe.code === "QUOTA_DAILY_EXHAUSTED" ||
    /daily|per[_\s-]?day|rpd|quota.*exhaust|insufficient_quota|limit:\s*0/i.test(msg)
  ) {
    return {
      bucket: "exhausted",
      icon: "⛔",
      label: "Hết hạn mức ngày",
      detail: msg.slice(0, 80) || "Hết quota ngày (RPD)"
    };
  }
  if (status === 429 || probe.rateLimited || /429|rate[_\s-]?limit|rpm|too many requests/i.test(msg)) {
    return {
      bucket: "cooldown",
      icon: "🟡",
      label: "Quá tải 429",
      detail: msg.slice(0, 80) || "Đang tạm giới hạn RPM"
    };
  }
  return {
    bucket: "invalid",
    icon: "🔴",
    label: status === 401 || status === 403 ? `Sai Key ${status}` : "Key lỗi",
    detail: msg.slice(0, 90) || "Key không hợp lệ hoặc bị thu hồi"
  };
}

/**
 * Concurrency-limited batch runner (`concurrency = 3`) for checking ALL saved API Keys
 * across all providers with live progress, abort support, and structured summary.
 */
export async function runBatchKeyCheck(
  keys = [],
  probeFn,
  { concurrency = 3, signal = null, onItemStart = null, onItemDone = null, onProgress = null } = {}
) {
  const list = Array.isArray(keys) ? keys : [];
  const total = list.length;
  const maxConc = Math.max(1, Math.min(6, Number(concurrency) || 3));
  const results = new Array(total);
  let cursor = 0;
  let completed = 0;
  let okCount = 0;
  let cooldownCount = 0;
  let exhaustedCount = 0;
  let invalidCount = 0;
  let aborted = false;

  if (total === 0) {
    return { results: [], total: 0, completed: 0, okCount: 0, cooldownCount: 0, exhaustedCount: 0, invalidCount: 0, aborted: false };
  }

  async function worker() {
    while (true) {
      if (signal?.aborted) {
        aborted = true;
        return;
      }
      const idx = cursor++;
      if (idx >= total) return;

      const entry = list[idx];
      onItemStart?.(entry, idx, total);

      let probe;
      try {
        probe = await probeFn(entry, idx);
      } catch (err) {
        probe = { ok: false, status: err?.status || 0, error: err?.message || String(err) };
      }

      if (signal?.aborted) {
        aborted = true;
        return;
      }

      const classified = classifyProbeOutcome(probe);
      if (classified.bucket === "ok") okCount++;
      else if (classified.bucket === "cooldown") cooldownCount++;
      else if (classified.bucket === "exhausted") exhaustedCount++;
      else invalidCount++;

      const itemResult = {
        id: entry.id,
        providerId: entry.providerId,
        probe,
        classified
      };
      results[idx] = itemResult;
      completed++;
      onItemDone?.(itemResult, idx, total);
      onProgress?.({ completed, total, okCount, cooldownCount, exhaustedCount, invalidCount });
    }
  }

  const workers = Array.from({ length: Math.min(maxConc, total) }, () => worker());
  await Promise.all(workers);

  return {
    results: results.filter(Boolean),
    total,
    completed,
    okCount,
    cooldownCount,
    exhaustedCount,
    invalidCount,
    aborted
  };
}

/**
 * Pure collapsible-section controller for `[ 📂 Hiện tất cả mục ]` / `[ 📁 Ẩn tất cả mục ]`
 * with persistence helpers (`chrome.storage.local` / Android SharedPreferences).
 */
export function computeAllSectionsAction(statesById = {}) {
  const values = Object.values(statesById);
  const allOpen = values.length > 0 && values.every(Boolean);
  return {
    allOpen,
    nextOpen: !allOpen,
    buttonLabel: allOpen ? "📁 Ẩn tất cả mục" : "📂 Hiện tất cả mục"
  };
}

export function applyAllSectionsState(ids = [], openBoolean = true, currentMap = {}) {
  const next = { ...(currentMap || {}) };
  for (const id of ids) {
    next[id] = Boolean(openBoolean);
  }
  return next;
}
