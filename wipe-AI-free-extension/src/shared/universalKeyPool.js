/**
 * Universal Multi-AI Parallel Key Pool (`universalKeyPool.js`):
 *
 * Replaces the old Gemini-only key pool so EVERY API key from EVERY AI platform
 * (Google Gemini, Groq, OpenRouter, ChatGPT, Claude, Qwen, Mistral, GitHub Models,
 * Zhipu GLM, SiliconFlow, Cohere, Grok, Together, Fireworks, DeepSeek, Perplexity,
 * Ollama, and Custom Third-Party Proxies) runs TOGETHER in ONE unified parallel pool!
 *
 * Key Guarantees:
 *  - Auto-migrates legacy `settings.apiKeys` & `settings.providerConfigs` with ZERO data loss
 *  - Cross-Provider Parallel Pooling (`poolMode: "parallel_all"` default):
 *      Image #1 -> Gemini Key 1, Image #2 -> Groq Key 1, Image #3 -> OpenRouter Key 1, ...
 *      `totalConcurrency = Math.min(14, Math.max(2, healthyVisionKeys * perKeyConcurrency))`
 *  - 0ms Hot-Swap Failover across BOTH keys AND providers on 429 / 401 / 403 / 503 / timeout / 400
 *  - Never freezes for a hardcoded 15s wait when any key from any provider is healthy!
 *  - Hybrid 2-Step auto-borrows ANY idle Vision key in the pool for DeepSeek / Perplexity OCR!
 */

import { getProviderById, autoDetectKeyProvider } from "./aiProvidersRegistry.js";
import { maskApiKey, parseRetryAfterMs } from "./apiKeyPool.js";
import { classifyGeminiError, ERROR_CODES } from "./errorDiagnostics.js";

const COOLDOWN_STEPS_MS = [5000, 10000, 18000];
const MAX_UNIVERSAL_CONCURRENCY = 14;

export function makeUniversalKeyId(providerId, apiKey, baseUrl = "") {
  const cleanP = String(providerId || "gemini").toLowerCase();
  const cleanK = String(apiKey || "").trim();
  const cleanB = String(baseUrl || "").trim().toLowerCase().replace(/\/+$/, "");
  let h = 2166136261;
  const sig = `${cleanP}|${cleanB}|${cleanK}`;
  for (let i = 0; i < sig.length; i++) {
    h ^= sig.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `uk_${cleanP}_${(h >>> 0).toString(36)}`;
}

export function normalizeUniversalKeyRecord(raw, fallbackIdx = 0) {
  const apiKey = String(raw?.apiKey || "").trim();
  const customBaseUrl = String(raw?.baseUrl || "").trim();
  const detected = !raw?.providerId ? autoDetectKeyProvider(apiKey, customBaseUrl).providerId : raw.providerId;
  const provider = getProviderById(detected);
  const baseUrl = customBaseUrl || provider.baseUrl;
  const model = String(raw?.model || provider.defaultModel).trim() || provider.defaultModel;
  const id = String(raw?.id || makeUniversalKeyId(provider.id, apiKey, baseUrl));
  const supportsVision = typeof raw?.supportsVision === "boolean" ? raw.supportsVision : provider.supportsVision;

  return {
    id,
    providerId: provider.id,
    providerName: provider.name,
    shortName: provider.shortName,
    label: String(raw?.label || `${provider.shortName} #${fallbackIdx + 1}`).trim(),
    apiKey,
    maskedKey: maskApiKey(apiKey || "local"),
    baseUrl,
    model,
    adapter: raw?.adapter || provider.adapter,
    pricingTier: raw?.pricingTier || provider.pricingTier,
    pricingBadge: provider.pricingBadge,
    supportsVision,
    hybridTwoStep: Boolean(provider.hybridTwoStep),
    enabled: raw?.enabled !== false,
    quotaInfo: raw?.quotaInfo || null,
    createdAt: Number(raw?.createdAt) || Date.now()
  };
}

/**
 * Seamless Auto-Migration from legacy `settings.apiKeys` & `settings.providerConfigs`
 * into the single unified `universalKeys` array (deduplicated, zero key loss!).
 */
export function migrateLegacySettingsToUniversalKeys(settings = {}) {
  const bySig = new Map();
  const result = [];
  const countsByProvider = new Map();

  const pushRecord = (raw) => {
    const rec = normalizeUniversalKeyRecord(raw, countsByProvider.get(raw?.providerId || "gemini") || 0);
    if (!rec.apiKey && rec.providerId !== "ollama" && rec.providerId !== "custom") return;
    const sig = `${rec.providerId}|${rec.baseUrl.replace(/\/+$/, "").toLowerCase()}|${rec.apiKey}`;
    if (bySig.has(sig)) return;
    const idx = countsByProvider.get(rec.providerId) || 0;
    countsByProvider.set(rec.providerId, idx + 1);
    if (!raw?.label) rec.label = `${rec.shortName} #${idx + 1}`;
    bySig.set(sig, rec);
    result.push(rec);
  };

  // 1. Existing universalKeys take highest priority (preserves custom labels, models, enabled flags)
  if (Array.isArray(settings.universalKeys)) {
    for (const k of settings.universalKeys) pushRecord(k);
  }

  // 2. Migrate providerConfigs[pid].apiKeys
  if (settings.providerConfigs && typeof settings.providerConfigs === "object") {
    for (const [pid, cfg] of Object.entries(settings.providerConfigs)) {
      if (!cfg || typeof cfg !== "object") continue;
      const keys = Array.isArray(cfg.apiKeys) ? cfg.apiKeys : [];
      const model = String(cfg.customModel || cfg.model || "").trim();
      const baseUrl = String(cfg.baseUrl || "").trim();
      for (const k of keys) {
        if (!String(k || "").trim()) continue;
        pushRecord({ providerId: pid, apiKey: k, model, baseUrl, enabled: true });
      }
    }
  }

  // 3. Migrate legacy top-level `settings.apiKeys` (Gemini)
  if (Array.isArray(settings.apiKeys)) {
    const geminiModel =
      settings.model === "custom" && settings.customModel
        ? settings.customModel
        : settings.model || "gemini-3.5-flash-lite";
    for (const k of settings.apiKeys) {
      if (!String(k || "").trim()) continue;
      pushRecord({ providerId: "gemini", apiKey: k, model: geminiModel, enabled: true });
    }
  }

  return result;
}

/**
 * Projects `universalKeys` back into legacy `apiKeys` (Gemini) & `providerConfigs`
 * so legacy components and Android Kotlin helpers stay 100% synchronized.
 */
export function syncLegacyFieldsFromUniversalKeys(universalKeys = [], currentProviderConfigs = {}) {
  const nextConfigs = structuredClone(currentProviderConfigs || {});
  const byProv = new Map();
  for (const raw of universalKeys || []) {
    const rec = normalizeUniversalKeyRecord(raw);
    if (!byProv.has(rec.providerId)) byProv.set(rec.providerId, []);
    byProv.get(rec.providerId).push(rec);
  }
  for (const [pid, list] of byProv.entries()) {
    const enabledFirst = list.filter((k) => k.enabled !== false);
    const activeList = enabledFirst.length > 0 ? enabledFirst : list;
    nextConfigs[pid] = {
      ...(nextConfigs[pid] || {}),
      apiKeys: list.map((k) => k.apiKey).filter(Boolean),
      model: activeList[0]?.model || nextConfigs[pid]?.model || getProviderById(pid).defaultModel,
      baseUrl: activeList[0]?.baseUrl || nextConfigs[pid]?.baseUrl || getProviderById(pid).baseUrl
    };
  }
  // Clear keys for providers whose keys were all removed
  for (const pid of Object.keys(nextConfigs)) {
    if (!byProv.has(pid)) {
      nextConfigs[pid] = { ...(nextConfigs[pid] || {}), apiKeys: [] };
    }
  }
  const geminiKeys = (byProv.get("gemini") || [])
    .filter((k) => k.enabled !== false && k.apiKey)
    .map((k) => k.apiKey);

  return {
    apiKeys: geminiKeys,
    providerConfigs: nextConfigs
  };
}

export class UniversalKeyPoolManager {
  constructor(records = [], options = {}) {
    this._now = options.now || (() => Date.now());
    this._sleep = options.sleep || ((ms, signal) => sleepWithSignal(ms, signal));
    this._perKeyConcurrency = Math.max(1, Math.min(3, Number(options.perKeyConcurrency) || 2));
    this._minDispatchGapMs = Math.max(0, Number(options.minDispatchGapMs ?? 120));
    this._poolMode = this._normalizePoolMode(options.poolMode);
    this._primaryProviderId = String(options.primaryProviderId || "gemini").toLowerCase();
    // Explicit Manual Control configuration
    this._manualPinnedKeyId = String(options.manualPinnedKeyId || "").trim();
    this._manualProviderId = String(options.manualProviderId || options.primaryProviderId || "").toLowerCase();
    this._manualModel = String(options.manualModel || "").trim();
    this._manualFallbackOnError = options.manualFallbackOnError !== false;
    this._manualPriorityOrder = Array.isArray(options.manualPriorityOrder) ? options.manualPriorityOrder.slice() : [];
    this._manualMaxConcurrency = Math.max(1, Math.min(12, Number(options.manualMaxConcurrency) || 3));
    this._onPoolRecovered = typeof options.onPoolRecovered === "function" ? options.onPoolRecovered : null;
    this._entries = [];
    this._timers = new Map();
    this.setRecords(records);
  }

  _normalizePoolMode(mode) {
    if (mode === "manual") return "manual";
    if (mode === "primary_with_fallback") return "primary_with_fallback";
    return "parallel_all"; // "auto" and "parallel_all" both map to unified Auto Pool
  }

  get poolMode() {
    return this._poolMode;
  }

  get isManualMode() {
    return this._poolMode === "manual";
  }

  setPoolMode(mode) {
    this._poolMode = this._normalizePoolMode(mode);
  }

  setManualConfig({
    pinnedKeyId = undefined,
    providerId = undefined,
    model = undefined,
    fallbackOnError = undefined,
    priorityOrder = undefined,
    maxConcurrency = undefined
  } = {}) {
    if (pinnedKeyId !== undefined) this._manualPinnedKeyId = String(pinnedKeyId || "").trim();
    if (providerId !== undefined) this._manualProviderId = String(providerId || "").toLowerCase();
    if (model !== undefined) this._manualModel = String(model || "").trim();
    if (fallbackOnError !== undefined) this._manualFallbackOnError = Boolean(fallbackOnError);
    if (Array.isArray(priorityOrder)) this._manualPriorityOrder = priorityOrder.slice();
    if (maxConcurrency !== undefined) {
      this._manualMaxConcurrency = Math.max(1, Math.min(12, Number(maxConcurrency) || 3));
    }
  }

  setPrimaryProvider(providerId) {
    this._primaryProviderId = String(providerId || "gemini").toLowerCase();
  }

  setPerKeyConcurrency(n) {
    this._perKeyConcurrency = Math.max(1, Math.min(3, Number(n) || 2));
  }

  setRecords(records = []) {
    const prevById = new Map(this._entries.map((e) => [e.id, e]));
    this._clearTimers();
    this._entries = [];

    (records || []).forEach((raw, idx) => {
      const norm = normalizeUniversalKeyRecord(raw, idx);
      if (!norm.apiKey && norm.providerId !== "ollama" && norm.providerId !== "custom") return;
      const prev = prevById.get(norm.id);
      this._entries.push({
        ...norm,
        status: prev?.status === "invalid" && prev.apiKey === norm.apiKey ? "invalid" : prev?.status || "healthy",
        activeRequests: prev?.activeRequests || 0,
        rpmWindow: prev?.rpmWindow || [],
        lastUsedAt: prev?.lastUsedAt || 0,
        lastDispatchAt: prev?.lastDispatchAt || 0,
        cooldownUntil: prev?.cooldownUntil || 0,
        consecutive429: prev?.consecutive429 || 0,
        successCount: prev?.successCount || 0,
        error429Count: prev?.error429Count || 0,
        lastError: prev?.lastError || null
      });
    });
  }

  get size() {
    return this._entries.length;
  }

  getEnabledEntries({ requireVision = false } = {}) {
    return this._entries.filter((e) => {
      if (!e.enabled) return false;
      if (requireVision && !e.supportsVision) return false;
      return true;
    });
  }

  getEnabledVisionKeys() {
    return this.getEnabledEntries({ requireVision: true });
  }

  _refreshStates() {
    const t = this._now();
    for (const e of this._entries) {
      e.rpmWindow = e.rpmWindow.filter((ts) => t - ts < 60000);
      if ((e.status === "cooldown" || e.status === "token_exhausted") && e.cooldownUntil <= t) {
        e.status = "healthy";
        e.cooldownUntil = 0;
      }
    }
  }

  getTotalConcurrency() {
    this._refreshStates();
    if (this._poolMode === "manual") {
      return Math.max(1, Math.min(12, this._manualMaxConcurrency));
    }
    const eligible = this._entries.filter((e) => {
      if (!e.enabled) return false;
      if (e.status !== "healthy") return false;
      // Only Vision keys (or text keys when at least 1 vision helper exists) drive image concurrency
      return e.supportsVision || (e.hybridTwoStep && this.getEnabledVisionKeys().length > 0);
    });
    if (eligible.length === 0) return 2;
    return Math.min(MAX_UNIVERSAL_CONCURRENCY, Math.max(2, eligible.length * this._perKeyConcurrency));
  }

  /**
   * Least-Loaded Cross-Provider Round-Robin Selector (`Auto` vs `Manual`):
   *  - `parallel_all` ("auto"): distributes across ALL healthy enabled keys across ALL AI providers simultaneously!
   *  - `primary_with_fallback`: prefers `preferredProviderId` first, fails over 0ms to any other healthy provider!
   *  - `manual`: locks strictly to user's pinned Key / Provider / Model (and custom priority order).
   *    If `manualFallbackOnError === false`, NEVER falls back to another key or provider!
   */
  acquireKey({ excludeIds = null, requireVision = false, preferredProviderId = null } = {}) {
    this._refreshStates();
    const exclude = excludeIds instanceof Set ? excludeIds : new Set(excludeIds || []);
    const pref = String(preferredProviderId || this._primaryProviderId || "").toLowerCase();

    const pool = this._entries.filter((e) => {
      if (!e.enabled) return false;
      if (exclude.has(e.id)) return false;
      if (e.status !== "healthy") return false;
      if (requireVision && !e.supportsVision) return false;
      // Text-only provider requires at least 1 other healthy Vision helper key to run 2-step
      if (!requireVision && e.hybridTwoStep) {
        const hasHelper = this._entries.some(
          (h) => h.enabled && h.supportsVision && h.status === "healthy" && h.id !== e.id
        );
        if (!hasHelper) return false;
      }
      return true;
    });

    if (pool.length === 0) return null;

    if (this._poolMode === "manual") {
      // 1. Exact pinned key match first
      const matchesPin = (e) => {
        if (this._manualPinnedKeyId) return e.id === this._manualPinnedKeyId;
        if (this._manualProviderId) return e.providerId === this._manualProviderId;
        return true;
      };

      const pinnedMatches = pool.filter(matchesPin);
      let chosen = null;
      if (pinnedMatches.length > 0) {
        pinnedMatches.sort((a, b) => a.activeRequests - b.activeRequests || a.lastUsedAt - b.lastUsedAt);
        chosen = pinnedMatches[0];
      } else if (!this._manualFallbackOnError) {
        // Strict manual lock: NEVER fail over to another provider/key when disabled!
        return null;
      } else {
        // Manual fallback enabled: follow explicit user-defined priority order!
        const orderIndex = (e) => {
          const idx = this._manualPriorityOrder.indexOf(e.id);
          return idx === -1 ? 9999 : idx;
        };
        pool.sort((a, b) => orderIndex(a) - orderIndex(b) || a.activeRequests - b.activeRequests || a.lastUsedAt - b.lastUsedAt);
        chosen = pool[0];
      }

      if (!chosen) return null;
      const nowTs = this._now();
      chosen.activeRequests += 1;
      chosen.lastUsedAt = nowTs;
      chosen.rpmWindow.push(nowTs);
      // Apply manual model override if pinned to that provider
      if (this._manualModel && (!this._manualProviderId || chosen.providerId === this._manualProviderId)) {
        chosen.model = this._manualModel;
      }
      return chosen;
    }

    // Prefer entries under perKeyConcurrency cap
    const underCap = pool.filter((e) => e.activeRequests < this._perKeyConcurrency);
    let candidates = underCap.length > 0 ? underCap : pool;

    if (this._poolMode === "primary_with_fallback" && pref) {
      const primaryOnly = candidates.filter((e) => e.providerId === pref);
      if (primaryOnly.length > 0) candidates = primaryOnly;
    }

    // Least-loaded Round-Robin across ALL providers:
    // 1. Lowest activeRequests (guarantees Image #1 -> Gemini, #2 -> Groq, #3 -> OpenRouter simultaneously!)
    // 2. Lowest rpmWindow.length
    // 3. Oldest lastUsedAt
    candidates.sort(
      (a, b) =>
        a.activeRequests - b.activeRequests ||
        a.rpmWindow.length - b.rpmWindow.length ||
        a.lastUsedAt - b.lastUsedAt
    );

    const chosen = candidates[0];
    const nowTs = this._now();
    chosen.activeRequests += 1;
    chosen.lastUsedAt = nowTs;
    chosen.rpmWindow.push(nowTs);
    return chosen;
  }

  /**
   * Acquires ANY idle healthy Vision key across the pool for Hybrid 2-Step OCR (DeepSeek / Perplexity).
   */
  acquireVisionHelperKey({ excludeIds = null, preferredProviderId = "gemini" } = {}) {
    const exclude = excludeIds instanceof Set ? excludeIds : new Set(excludeIds || []);
    this._refreshStates();
    const visionKeys = this._entries.filter(
      (e) => e.enabled && e.supportsVision && e.status === "healthy" && !exclude.has(e.id)
    );
    if (visionKeys.length === 0) return null;

    visionKeys.sort((a, b) => {
      const aPref = a.providerId === preferredProviderId ? 0 : 1;
      const bPref = b.providerId === preferredProviderId ? 0 : 1;
      return a.activeRequests - b.activeRequests || aPref - bPref || a.lastUsedAt - b.lastUsedAt;
    });
    return visionKeys[0];
  }

  releaseKey(entry) {
    if (!entry) return;
    entry.activeRequests = Math.max(0, entry.activeRequests - 1);
  }

  markSuccess(entry) {
    if (!entry) return;
    entry.status = "healthy";
    entry.consecutive429 = 0;
    entry.cooldownUntil = 0;
    entry.successCount += 1;
    entry.lastError = null;
  }

  markCooldown(entry, retryAfterMs = null, reason = "RPM 429") {
    if (!entry) return;
    entry.consecutive429 += 1;
    entry.error429Count += 1;
    entry.lastError = reason;
    const stepMs = COOLDOWN_STEPS_MS[Math.min(entry.consecutive429 - 1, COOLDOWN_STEPS_MS.length - 1)];
    const duration =
      Number.isFinite(retryAfterMs) && retryAfterMs > 0
        ? Math.min(Math.max(1500, retryAfterMs), 22000)
        : stepMs;
    entry.status = "cooldown";
    entry.cooldownUntil = this._now() + duration;
    this._scheduleRecoveryTimer(entry.id, duration);
  }

  markDailyExhausted(entry, reason = "Hết hạn mức ngày") {
    if (!entry) return;
    entry.status = "daily_exhausted";
    entry.cooldownUntil = this._now() + 3600000;
    entry.lastError = reason;
  }

  markInvalid(entry, reason = "Key sai / bị thu hồi") {
    if (!entry) return;
    entry.status = "invalid";
    entry.cooldownUntil = Infinity;
    entry.lastError = reason;
  }

  getNextRecoveryWaitMs({ requireVision = false } = {}) {
    this._refreshStates();
    const nowTs = this._now();
    const waiting = this._entries.filter(
      (e) =>
        e.enabled &&
        (!requireVision || e.supportsVision) &&
        (e.status === "cooldown" || e.status === "token_exhausted") &&
        Number.isFinite(e.cooldownUntil) &&
        e.cooldownUntil > nowTs
    );
    if (waiting.length === 0) return null;
    waiting.sort((a, b) => a.cooldownUntil - b.cooldownUntil);
    return {
      entry: waiting[0],
      waitMs: Math.max(400, waiting[0].cooldownUntil - nowTs)
    };
  }

  /**
   * Executes an AI task across the Universal Multi-AI Pool with:
   *  - True Cross-Provider Parallel Dispatch
   *  - 0ms Hot-Swap Failover across keys AND across providers!
   *  - Exact cooldown wait ONLY if 100% of enabled keys across ALL providers are cooling down
   *  - Instant stop on total exhaustion (`QUOTA_DAILY_EXHAUSTED` / `AUTH_KEY_INVALID`)
   */
  async executeUniversal(runWithEntry, options = {}) {
    const {
      signal = null,
      requireVision = false,
      preferredProviderId = null,
      maxRounds = 6,
      onWaitingForKey = null
    } = options;

    const enabled = this.getEnabledEntries({ requireVision });
    if (enabled.length === 0) {
      const err = new Error("Chưa bật API Key nào trong Universal AI Pool. Hãy thêm ít nhất 1 Key (Gemini, Groq, OpenRouter, ChatGPT, Claude…) trong Cài đặt.");
      err.code = "NO_API_KEYS";
      err.fatalExhausted = true;
      throw err;
    }

    let lastErr = null;
    let totalAttempts = 0;
    const maxTotalAttempts = 6;
    for (let round = 0; round < maxRounds && totalAttempts < maxTotalAttempts; round++) {
      const triedIds = new Set();
      let burstHopCount = 0;

      while (totalAttempts < maxTotalAttempts) {
        if (signal?.aborted) {
          throw Object.assign(new Error(signal.reason || "Aborted"), { name: "AbortError" });
        }

        const entry = this.acquireKey({
          excludeIds: triedIds,
          requireVision,
          preferredProviderId
        });
        if (!entry) break;
        triedIds.add(entry.id);
        totalAttempts++;
        burstHopCount++;

        if (burstHopCount >= 4) {
          // Anti-spin circuit breaker: prevent tight 0ms async error loops across many misconfigured keys
          await this._sleep(80, signal);
        }

        // Gentle per-key dispatch spacing (0ms between different keys/providers!)
        if (this._minDispatchGapMs > 0 && entry.lastDispatchAt > 0) {
          const gapWait = this._minDispatchGapMs - (this._now() - entry.lastDispatchAt);
          if (gapWait > 12) await this._sleep(gapWait, signal);
        }
        entry.lastDispatchAt = this._now();

        try {
          const result = await runWithEntry(entry);
          this.markSuccess(entry);
          if (result && typeof result === "object") {
            result.usedProviderId = entry.providerId;
            result.usedKeyId = entry.id;
            result.usedModel = entry.model;
          }
          return result;
        } catch (err) {
          lastErr = err;
          if (err?.name === "AbortError") throw err;

          const diag = err?.diagnostics || classifyGeminiError(err, { model: entry.model });
          err.diagnostics = diag;
          err.providerId = entry.providerId;
          const st = Number(err?.status || diag.httpStatus) || 0;

          if (diag.code === ERROR_CODES.AUTH_KEY_INVALID || st === 401 || st === 403) {
            this.markInvalid(entry, diag.userMessage || err.message);
            continue; // 0ms instant hot-swap to next key/provider!
          }
          if (diag.code === ERROR_CODES.QUOTA_DAILY_EXHAUSTED) {
            this.markDailyExhausted(entry, diag.userMessage || err.message);
            continue; // 0ms instant hot-swap!
          }
          if (st === 429 || st === 503 || st === 500 || diag.code === ERROR_CODES.RATE_LIMIT_RPM || diag.code === ERROR_CODES.TOKEN_LIMIT_EXCEEDED) {
            const retryMs = err?.retryAfterMs ?? parseRetryAfterMs(err?.retryAfter);
            this.markCooldown(entry, retryMs, diag.userMessage || err.message);
            continue; // 0ms instant hot-swap to next key/provider!
          }
          // Strict manual lock without fallback: surface error immediately instead of hopping keys
          if (this._poolMode === "manual" && !this._manualFallbackOnError) {
            throw err;
          }
          // Non-fatal provider-specific error (e.g. model 404/400 on one provider) -> fail over to another provider if available!
          const otherHealthy = this._entries.some(
            (e) => e.enabled && e.status === "healthy" && !triedIds.has(e.id) && (!requireVision || e.supportsVision)
          );
          if (otherHealthy) {
            this.markCooldown(entry, 4000, err?.message || "Provider error");
            continue;
          }
          throw err;
        } finally {
          this.releaseKey(entry);
        }
      }

      if (this._poolMode === "manual" && !this._manualFallbackOnError && lastErr) {
        throw lastErr;
      }

      // Check if 100% of enabled keys across ALL providers are permanently exhausted or invalid
      this._refreshStates();
      const allNow = this.getEnabledEntries({ requireVision });
      const anyPermanentOnly =
        allNow.length > 0 &&
        allNow.every((e) => e.status === "daily_exhausted" || e.status === "invalid");
      if (anyPermanentOnly) {
        const allInvalid = allNow.every((e) => e.status === "invalid");
        const fatal = new Error(
          allInvalid
            ? "🔴 Tất cả API Key trong Pool đều không hợp lệ hoặc bị thu hồi. Hãy kiểm tra lại Key trong Cài đặt."
            : "⛔ Toàn bộ API Key của các hãng AI trong Pool đều đã hết hạn mức ngày / hết số dư."
        );
        fatal.code = allInvalid ? ERROR_CODES.AUTH_KEY_INVALID : ERROR_CODES.QUOTA_DAILY_EXHAUSTED;
        fatal.status = allInvalid ? 401 : 429;
        fatal.fatalExhausted = true;
        fatal.keySummary = this.buildSummaryText();
        throw fatal;
      }

      // Every enabled key is temporarily in RPM cooldown -> wait exact min remaining time
      const nextRecovery = this.getNextRecoveryWaitMs({ requireVision });
      if (!nextRecovery || round === maxRounds - 1) {
        throw lastErr || new Error("Tất cả API Key đều đang bận.");
      }

      onWaitingForKey?.({
        keyIndex: Math.max(1, this._entries.indexOf(nextRecovery.entry) + 1),
        keyLabel: nextRecovery.entry.label,
        providerName: nextRecovery.entry.shortName,
        waitMs: nextRecovery.waitMs,
        reason: `Chờ ${nextRecovery.entry.label}`
      });
      await this._sleep(nextRecovery.waitMs, signal);
    }

    throw lastErr || new Error("Không thể hoàn thành yêu cầu trên Universal Key Pool.");
  }

  getMetrics() {
    this._refreshStates();
    const enabled = this._entries.filter((e) => e.enabled);
    const healthy = enabled.filter((e) => e.status === "healthy");
    const providersActive = new Set(enabled.map((e) => e.providerId));
    return {
      poolMode: this._poolMode,
      totalCount: enabled.length,
      allRecordsCount: this._entries.length,
      healthyCount: healthy.length,
      providerCount: providersActive.size,
      activeProviders: [...providersActive],
      perKeyConcurrency: this._perKeyConcurrency,
      totalConcurrency: this.getTotalConcurrency()
    };
  }

  getStatusList() {
    this._refreshStates();
    const nowTs = this._now();
    return this._entries.map((e, idx) => ({
      id: e.id,
      index: idx,
      providerId: e.providerId,
      providerName: e.providerName,
      shortName: e.shortName,
      label: e.label,
      maskedKey: e.maskedKey,
      model: e.model,
      baseUrl: e.baseUrl,
      pricingTier: e.pricingTier,
      pricingBadge: e.pricingBadge,
      supportsVision: e.supportsVision,
      hybridTwoStep: e.hybridTwoStep,
      enabled: e.enabled,
      status: e.status,
      available: e.enabled && e.status === "healthy",
      activeRequests: e.activeRequests,
      rpmLast60s: e.rpmWindow.length,
      cooldownRemainingMs:
        Number.isFinite(e.cooldownUntil) && e.cooldownUntil > nowTs ? e.cooldownUntil - nowTs : 0,
      successCount: e.successCount,
      error429Count: e.error429Count,
      lastError: e.lastError,
      quotaInfo: e.quotaInfo
    }));
  }

  buildSummaryText() {
    const list = this.getStatusList().filter((k) => k.enabled);
    return list
      .map((k) => {
        const icon =
          k.status === "healthy" ? "🟢" : k.status === "cooldown" ? "🟡" : k.status === "daily_exhausted" ? "⛔" : "🔴";
        return `${icon} ${k.label} (${k.shortName}/${k.model})`;
      })
      .join(" · ");
  }

  _scheduleRecoveryTimer(keyId, delayMs) {
    if (!this._onPoolRecovered) return;
    const prev = this._timers.get(keyId);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      this._timers.delete(keyId);
      this._refreshStates();
      this._onPoolRecovered?.();
    }, Math.max(200, delayMs + 40));
    this._timers.set(keyId, t);
  }

  _clearTimers() {
    for (const t of this._timers.values()) clearTimeout(t);
    this._timers.clear();
  }
}

function sleepWithSignal(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(Object.assign(new Error(signal.reason || "Aborted"), { name: "AbortError" }));
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, Math.max(0, ms));
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(Object.assign(new Error(signal.reason || "Aborted"), { name: "AbortError" }));
    };
    const cleanup = () => signal?.removeEventListener?.("abort", onAbort);
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
}
