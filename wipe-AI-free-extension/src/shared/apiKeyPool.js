/**
 * Ultra-Fast Multi-API Key × Model Matrix Pool & 0ms Failover Manager (`ApiKeyPoolManager`).
 *
 * Features:
 *  - Independent Per-Key & Per-Pair `(keyId, modelName)` State Machine:
 *      `"healthy" | "rpm_cooldown" | "daily_exhausted" | "token_exhausted" | "invalid"`
 *  - 2-Level 0ms Matrix Failover:
 *      Priority 1 (0ms): `(Other Healthy Key, Primary Model)`
 *      Priority 2 (0ms): `(Least-Loaded Key, Backup Flash Model)` when all keys hit limit on Primary Model
 *  - Exact Error Classification (`classifyGeminiError`):
 *      - `QUOTA_DAILY_EXHAUSTED` -> marks pair `daily_exhausted` (ZERO 18s wait!). Stops immediately if ALL pairs exhausted!
 *      - `TOKEN_LIMIT_EXCEEDED` (TPM) -> short cooldown + 0ms swap
 *      - `RATE_LIMIT_RPM` -> 0ms swap, or waits exact earliest `RetryInfo` (capped <= 12s!)
 *      - `AUTH_KEY_INVALID` -> marks key `invalid` across all models permanently in session + 0ms swap
 *  - Smooth Token-Bucket Pacing (`minDispatchGapMs` per same key; 0ms across different keys)
 *  - Shared-Google-Cloud-Project Detection (`>= 2` distinct keys hitting 429 within `< 3s`)
 *  - Dynamic Concurrency Scaling: `Math.min(12, Math.max(2, healthyKeysCount * perKeyConcurrency))`
 */

import { classifyGeminiError, ERROR_CODES } from "./errorDiagnostics.js";

export const COOLDOWN_TIERS_MS = [4000, 8000, 12000];
export const MAX_RPM_WAIT_MS = 12000;
export const MAX_TOTAL_CONCURRENCY = 12;
export const RPM_WINDOW_MS = 60000;
export const SHARED_PROJECT_WINDOW_MS = 3000;
export const SHARED_PROJECT_WARNING_TEXT =
  "💡 Phát hiện các API Key của bạn có thể đang tạo trong cùng 1 Google Cloud Project nên dùng chung hạn mức. Hãy tạo mỗi Key ở 1 Project khác nhau trên Google AI Studio để nhân tốc độ thật sự.";

export function maskApiKey(key) {
  const s = String(key || "").trim();
  if (s.length <= 10) return "••••••••";
  return `${s.slice(0, 6)}••••${s.slice(-4)}`;
}

export function parseRetryAfterMs(headerValue) {
  if (!headerValue) return null;
  const trimmed = String(headerValue).trim();
  const secs = Number(trimmed);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.round(secs * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

export function parseBulkApiKeys(rawText) {
  const tokens = String(rawText || "")
    .split(/[\r\n,;\s]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 12);

  const unique = [];
  const seen = new Set();
  for (const key of tokens) {
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(key);
  }
  return unique;
}

export function computeDynamicConcurrency(healthyKeysCount, perKeyConcurrency = 2) {
  const healthy = Math.max(1, Number(healthyKeysCount) || 1);
  const perKey = Math.max(1, Math.min(3, Number(perKeyConcurrency) || 2));
  return Math.min(MAX_TOTAL_CONCURRENCY, Math.max(2, healthy * perKey));
}

/**
 * Anti-Freeze Safe Runtime Concurrency Cap:
 * Even when a user adds 10+ API Keys (for 0ms failover & massive daily quota),
 * limits active simultaneous in-flight pipelines so Chrome & Android NEVER freeze!
 *   - Android Mobile: default 2 (advanced max 3)
 *   - Desktop PC: default 4 (advanced max 6)
 */
export function clampSafeRuntimeConcurrency(rawConcurrency, { isMobile = false, allowAdvanced = false } = {}) {
  const cap = isMobile ? (allowAdvanced ? 3 : 2) : (allowAdvanced ? 6 : 4);
  const val = Number(rawConcurrency);
  if (!Number.isFinite(val) || val <= 0) return isMobile ? 2 : 4;
  return Math.max(1, Math.min(cap, Math.round(val)));
}

function defaultSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error(signal.reason || "Aborted");
      err.name = "AbortError";
      return reject(err);
    }
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          const err = new Error(signal.reason || "Aborted");
          err.name = "AbortError";
          reject(err);
        },
        { once: true }
      );
    }
  });
}

function pairKey(keyId, model) {
  return `${keyId}::${model}`;
}

export class ApiKeyPoolManager {
  constructor(keys = [], options = {}) {
    this._now = options.now || (() => Date.now());
    this._sleep = options.sleep || defaultSleep;
    this._perKeyConcurrency = Math.max(1, Math.min(3, Number(options.perKeyConcurrency) || 2));
    this._minDispatchGapMs = Math.max(0, Number(options.minDispatchGapMs ?? 0));
    this._cooldownTiersMs =
      Array.isArray(options.cooldownTiersMs) && options.cooldownTiersMs.length > 0
        ? options.cooldownTiersMs
        : COOLDOWN_TIERS_MS;
    this._minWaitMs = options.minWaitMs ?? 400;
    this._maxRounds = options.maxRounds ?? 6;
    this._enableModelFallback = options.enableModelFallback !== false;
    this._models = Array.isArray(options.models) && options.models.length > 0
      ? options.models.slice()
      : ["gemini-3.5-flash-lite"];
    this._onPoolRecovered = typeof options.onPoolRecovered === "function" ? options.onPoolRecovered : null;
    this._recoveryTimer = null;
    this._useSeq = 0;
    this._entries = [];
    this._pairStates = new Map(); // `${keyId}::${model}` -> pair state
    this._recent429Events = []; // [{ keyId, ts, rpmAtHit }]
    this._sharedProjectWarning = null;
    this.setKeys(keys);
  }

  setKeys(keys = []) {
    const cleaned = [];
    const seen = new Set();
    let idx = 0;
    for (const raw of keys || []) {
      const k = String(typeof raw === "string" ? raw : raw?.key || "").trim();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      const prev = this._entries.find((e) => e.key === k);
      idx++;
      if (prev) {
        prev.id = `key_${idx}`;
        prev.index = idx - 1;
        cleaned.push(prev);
      } else {
        cleaned.push({
          id: `key_${idx}`,
          index: idx - 1,
          key: k,
          status: "healthy", // "healthy" | "cooldown" | "daily_exhausted" | "token_exhausted" | "invalid"
          activeRequests: 0,
          rpmWindow: [],
          lastUsedAt: 0,
          lastDispatchedAt: 0,
          _lastUseSeq: 0,
          cooldownUntil: 0,
          consecutive429: 0,
          successCount: 0,
          error429Count: 0,
          lastLatencyMs: null,
          lastError: null,
          lastDiag: null
        });
      }
    }
    this._entries = cleaned;
    this._pairStates.clear();
    this._recent429Events = [];
    this._sharedProjectWarning = null;
    this._scheduleNextRecovery();
  }

  setModels(models = []) {
    const unique = [];
    const seen = new Set();
    for (const m of models || []) {
      const clean = String(typeof m === "string" ? m : m?.id || "").trim().replace(/^models\//i, "");
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      unique.push(clean);
    }
    if (unique.length > 0) this._models = unique;
  }

  getModels() {
    return this._models.slice();
  }

  setEnableModelFallback(enabled) {
    this._enableModelFallback = Boolean(enabled);
  }

  get enableModelFallback() {
    return this._enableModelFallback;
  }

  setPerKeyConcurrency(value) {
    this._perKeyConcurrency = Math.max(1, Math.min(3, Number(value) || 2));
  }

  get perKeyConcurrency() {
    return this._perKeyConcurrency;
  }

  get size() {
    return this._entries.length;
  }

  get sharedProjectWarning() {
    return this._sharedProjectWarning;
  }

  _getOrCreatePair(keyId, model) {
    const pk = pairKey(keyId, model);
    let ps = this._pairStates.get(pk);
    if (!ps) {
      ps = {
        keyId,
        model,
        status: "healthy", // "healthy" | "rpm_cooldown" | "daily_exhausted" | "token_exhausted" | "invalid"
        cooldownUntil: 0,
        consecutive429: 0,
        successCount: 0,
        error429Count: 0,
        lastError: null,
        lastDiag: null
      };
      this._pairStates.set(pk, ps);
    }
    return ps;
  }

  _resolveModelChain(primaryModel = null, extraModels = null) {
    const list = [];
    const pushUnique = (m) => {
      const clean = String(m || "").trim().replace(/^models\//i, "");
      if (clean && !list.includes(clean)) list.push(clean);
    };
    if (primaryModel) pushUnique(primaryModel);
    if (this._enableModelFallback) {
      if (Array.isArray(extraModels)) extraModels.forEach(pushUnique);
      this._models.forEach(pushUnique);
    }
    if (list.length === 0) list.push(this._models[0] || "gemini-3.5-flash-lite");
    return list;
  }

  _refreshStates(now = this._now()) {
    let anyRecovered = false;
    for (const entry of this._entries) {
      if (entry.rpmWindow.length > 0) {
        let cut = 0;
        while (cut < entry.rpmWindow.length && now - entry.rpmWindow[cut] >= RPM_WINDOW_MS) {
          cut++;
        }
        if (cut > 0) entry.rpmWindow.splice(0, cut);
      }
      if ((entry.status === "cooldown" || entry.status === "token_exhausted") && now >= entry.cooldownUntil) {
        entry.status = "healthy";
        entry.cooldownUntil = 0;
        anyRecovered = true;
      }
    }
    for (const ps of this._pairStates.values()) {
      if ((ps.status === "rpm_cooldown" || ps.status === "token_exhausted") && now >= ps.cooldownUntil) {
        ps.status = "healthy";
        ps.cooldownUntil = 0;
        anyRecovered = true;
      }
    }
    return anyRecovered;
  }

  _record429ForSharedProjectCheck(keyId, rpmAtHit, now = this._now()) {
    this._recent429Events.push({ keyId, ts: now, rpmAtHit });
    // Prune events older than 30s
    this._recent429Events = this._recent429Events.filter((e) => now - e.ts <= 30000);

    const recentWindow = this._recent429Events.filter((e) => now - e.ts <= SHARED_PROJECT_WINDOW_MS);
    const distinctKeys = new Set(recentWindow.map((e) => e.keyId));
    if (distinctKeys.size >= 2) {
      // Check if the later key hit 429 despite low individual RPM (< 5 requests in 60s)
      const secondKeyHit = recentWindow.find((e) => e.keyId !== recentWindow[0].keyId && e.rpmAtHit < 5);
      if (secondKeyHit || distinctKeys.size >= 2) {
        this._sharedProjectWarning = SHARED_PROJECT_WARNING_TEXT;
      }
    }
  }

  _scheduleNextRecovery() {
    clearTimeout(this._recoveryTimer);
    this._recoveryTimer = null;
    if (!this._onPoolRecovered) return;

    const now = this._now();
    let soonestMs = Infinity;
    for (const e of this._entries) {
      if ((e.status === "cooldown" || e.status === "token_exhausted") && e.cooldownUntil > now) {
        soonestMs = Math.min(soonestMs, e.cooldownUntil - now);
      }
    }
    for (const ps of this._pairStates.values()) {
      if ((ps.status === "rpm_cooldown" || ps.status === "token_exhausted") && ps.cooldownUntil > now) {
        soonestMs = Math.min(soonestMs, ps.cooldownUntil - now);
      }
    }
    if (Number.isFinite(soonestMs)) {
      this._recoveryTimer = setTimeout(() => {
        this._recoveryTimer = null;
        const woke = this._refreshStates();
        if (woke) this._onPoolRecovered?.(this.getPoolMetrics());
        this._scheduleNextRecovery();
      }, Math.max(100, soonestMs + 30));
    }
  }

  _findEntry(keyOrId) {
    return this._entries.find((e) => e.id === keyOrId || e.key === keyOrId) || null;
  }

  getHealthyCount() {
    this._refreshStates();
    return this._entries.filter((e) => e.status === "healthy").length;
  }

  getTotalConcurrency() {
    this._refreshStates();
    const healthy = this._entries.filter((e) => e.status === "healthy").length;
    const usable =
      healthy > 0
        ? healthy
        : this._entries.filter((e) => e.status !== "invalid" && e.status !== "daily_exhausted").length;
    return computeDynamicConcurrency(usable, this._perKeyConcurrency);
  }

  getPoolMetrics() {
    this._refreshStates();
    const healthyCount = this._entries.filter((e) => e.status === "healthy").length;
    const cooldownCount = this._entries.filter(
      (e) => e.status === "cooldown" || e.status === "token_exhausted"
    ).length;
    const dailyExhaustedCount = this._entries.filter((e) => e.status === "daily_exhausted").length;
    const invalidCount = this._entries.filter((e) => e.status === "invalid").length;
    return {
      totalCount: this._entries.length,
      healthyCount,
      cooldownCount,
      dailyExhaustedCount,
      invalidCount,
      perKeyConcurrency: this._perKeyConcurrency,
      totalConcurrency: this.getTotalConcurrency(),
      models: this._models.slice(),
      enableModelFallback: this._enableModelFallback,
      sharedProjectWarning: this._sharedProjectWarning
    };
  }

  getStatus() {
    const now = this._now();
    this._refreshStates(now);
    return this._entries.map((e) => ({
      id: e.id,
      index: e.index,
      masked: maskApiKey(e.key),
      status: e.status,
      available: e.status === "healthy",
      activeRequests: e.activeRequests,
      rpmCount: e.rpmWindow.length,
      cooldownRemainingMs:
        (e.status === "cooldown" || e.status === "token_exhausted")
          ? Math.max(0, e.cooldownUntil - now)
          : 0,
      consecutive429: e.consecutive429,
      successCount: e.successCount,
      error429Count: e.error429Count,
      totalRequests: e.successCount + e.error429Count,
      rateLimitHits: e.error429Count,
      lastLatencyMs: e.lastLatencyMs,
      lastError: e.lastError,
      lastDiagCode: e.lastDiag?.code || null
    }));
  }

  getPairMatrixStatus(models = null) {
    const now = this._now();
    this._refreshStates(now);
    const chain = models || this._models;
    const out = [];
    for (const e of this._entries) {
      for (const m of chain) {
        const ps = this._getOrCreatePair(e.id, m);
        out.push({
          keyId: e.id,
          keyIndex: e.index,
          model: m,
          status: e.status === "invalid" ? "invalid" : ps.status,
          cooldownRemainingMs:
            ps.status === "rpm_cooldown" || ps.status === "token_exhausted"
              ? Math.max(0, ps.cooldownUntil - now)
              : 0,
          successCount: ps.successCount,
          error429Count: ps.error429Count
        });
      }
    }
    return out;
  }

  buildKeySummaryText() {
    const list = this.getStatus();
    if (list.length === 0) return "Chưa có API Key";
    return list
      .map((k) => {
        const name = `Key #${k.index + 1}`;
        if (k.status === "daily_exhausted") return `${name}: Hết quota ngày`;
        if (k.status === "invalid") return `${name}: Sai key (${k.lastDiagCode || "403"})`;
        if (k.status === "token_exhausted") return `${name}: Hết TPM`;
        if (k.status === "cooldown") {
          return `${name}: RPM nghỉ ${Math.max(1, Math.ceil(k.cooldownRemainingMs / 1000))}s`;
        }
        return `${name}: Sẵn sàng`;
      })
      .join(" • ");
  }

  /**
   * Least-Loaded Round-Robin key selector (single-model compatibility).
   */
  acquireKey({ excludeKeyIds = null, ignoreCapacity = false } = {}) {
    const now = this._now();
    this._refreshStates(now);
    if (this._entries.length === 0) return null;

    const exclude = excludeKeyIds
      ? excludeKeyIds instanceof Set
        ? excludeKeyIds
        : new Set(excludeKeyIds)
      : null;

    const candidates = this._entries.filter((e) => {
      if (e.status !== "healthy") return false;
      if (exclude && (exclude.has(e.id) || exclude.has(e.key))) return false;
      if (!ignoreCapacity && e.activeRequests >= this._perKeyConcurrency) return false;
      return true;
    });

    if (candidates.length === 0) return null;

    candidates.sort((a, b) => {
      if (a.activeRequests !== b.activeRequests) return a.activeRequests - b.activeRequests;
      if (a.rpmWindow.length !== b.rpmWindow.length) return a.rpmWindow.length - b.rpmWindow.length;
      if (a.lastUsedAt !== b.lastUsedAt) return a.lastUsedAt - b.lastUsedAt;
      if (a._lastUseSeq !== b._lastUseSeq) return a._lastUseSeq - b._lastUseSeq;
      return a.index - b.index;
    });

    const chosen = candidates[0];
    chosen.activeRequests++;
    chosen.rpmWindow.push(now);
    chosen.lastUsedAt = now;
    chosen._lastUseSeq = ++this._useSeq;
    return chosen;
  }

  /**
   * 2-Level Matrix Selector:
   *  - Level 1 (0ms): All healthy keys on `modelChain[0]` (primary model)
   *  - Level 2 (0ms): If all keys are blocked on `modelChain[0]`, immediately jumps to
   *    least-loaded healthy `(key, modelChain[1..])` with ZERO wait!
   */
  acquirePair({ modelChain, excludePairs = null, ignoreCapacity = false } = {}) {
    const now = this._now();
    this._refreshStates(now);
    if (this._entries.length === 0) return null;

    const models = Array.isArray(modelChain) && modelChain.length > 0 ? modelChain : this._models;
    const exclude = excludePairs
      ? excludePairs instanceof Set
        ? excludePairs
        : new Set(excludePairs)
      : null;

    for (const model of models) {
      const candidates = this._entries.filter((e) => {
        if (e.status === "invalid") return false;
        const pk = pairKey(e.id, model);
        if (exclude && exclude.has(pk)) return false;
        const ps = this._getOrCreatePair(e.id, model);
        if (ps.status !== "healthy") return false;
        if (!ignoreCapacity && e.activeRequests >= this._perKeyConcurrency) return false;
        return true;
      });

      if (candidates.length === 0) continue;

      candidates.sort((a, b) => {
        if (a.activeRequests !== b.activeRequests) return a.activeRequests - b.activeRequests;
        if (a.rpmWindow.length !== b.rpmWindow.length) return a.rpmWindow.length - b.rpmWindow.length;
        if (a.lastUsedAt !== b.lastUsedAt) return a.lastUsedAt - b.lastUsedAt;
        if (a._lastUseSeq !== b._lastUseSeq) return a._lastUseSeq - b._lastUseSeq;
        return a.index - b.index;
      });

      const chosen = candidates[0];
      chosen.activeRequests++;
      chosen.rpmWindow.push(now);
      chosen.lastUsedAt = now;
      chosen._lastUseSeq = ++this._useSeq;
      return { entry: chosen, model, pairId: pairKey(chosen.id, model) };
    }

    return null;
  }

  acquire() {
    const now = this._now();
    this._refreshStates(now);
    const healthy = this._entries.find((e) => e.status === "healthy");
    return healthy || this._entries.find((e) => e.status !== "invalid") || null;
  }

  releaseKey(keyOrId) {
    const entry = this._findEntry(keyOrId);
    if (!entry) return;
    entry.activeRequests = Math.max(0, entry.activeRequests - 1);
  }

  getSoonestCooldownKey() {
    const now = this._now();
    this._refreshStates(now);
    let soonest = null;
    for (const e of this._entries) {
      if (e.status !== "cooldown" && e.status !== "token_exhausted") continue;
      if (!soonest || e.cooldownUntil < soonest.cooldownUntil) {
        soonest = e;
      }
    }
    return soonest;
  }

  getSoonestCooldownPair(modelChain) {
    const now = this._now();
    this._refreshStates(now);
    const models = Array.isArray(modelChain) && modelChain.length > 0 ? modelChain : this._models;
    let soonest = null;
    for (const e of this._entries) {
      if (e.status === "invalid") continue;
      for (const m of models) {
        const ps = this._getOrCreatePair(e.id, m);
        if (ps.status !== "rpm_cooldown" && ps.status !== "token_exhausted") continue;
        if (!soonest || ps.cooldownUntil < soonest.cooldownUntil) {
          soonest = { entry: e, model: m, pairState: ps };
        }
      }
    }
    return soonest;
  }

  getSoonestWaitMs() {
    const now = this._now();
    this._refreshStates(now);
    if (this._entries.some((e) => e.status === "healthy")) return 0;
    const soonest = this.getSoonestCooldownKey();
    if (!soonest) return 0;
    return Math.max(this._minWaitMs, soonest.cooldownUntil - now);
  }

  markSuccess(keyOrId, latencyMs = null, model = null) {
    const entry = this._findEntry(keyOrId);
    if (!entry) return;
    entry.status = "healthy";
    entry.consecutive429 = 0;
    entry.cooldownUntil = 0;
    entry.successCount++;
    entry.lastLatencyMs = latencyMs;
    entry.lastError = null;
    entry.lastDiag = null;
    if (model) {
      const ps = this._getOrCreatePair(entry.id, model);
      ps.status = "healthy";
      ps.consecutive429 = 0;
      ps.cooldownUntil = 0;
      ps.successCount++;
      ps.lastError = null;
      ps.lastDiag = null;
    }
  }

  markDailyExhausted(keyOrId, model = null, diag = null) {
    const entry = this._findEntry(keyOrId);
    if (!entry) return;
    entry.error429Count++;
    entry.lastError = diag?.userMessage || "Hết hạn mức / Quota ngày";
    entry.lastDiag = diag || null;

    if (model) {
      const ps = this._getOrCreatePair(entry.id, model);
      ps.status = "daily_exhausted";
      ps.cooldownUntil = Infinity;
      ps.error429Count++;
      ps.lastError = entry.lastError;
      ps.lastDiag = diag || null;
      // Mark key-level daily_exhausted if ALL known models on this key are daily_exhausted
      const allModelsDone = this._models.every((m) => this._getOrCreatePair(entry.id, m).status === "daily_exhausted");
      if (allModelsDone) {
        entry.status = "daily_exhausted";
        entry.cooldownUntil = Infinity;
      }
    } else {
      entry.status = "daily_exhausted";
      entry.cooldownUntil = Infinity;
    }
  }

  markRateLimited(
    keyOrId,
    retryAfterMs = null,
    message = "HTTP 429 Rate limited",
    { model = null, pairStatus = "rpm_cooldown", diag = null } = {}
  ) {
    const entry = this._findEntry(keyOrId);
    if (!entry) return 0;
    const now = this._now();

    entry.consecutive429++;
    entry.error429Count++;
    entry.lastError = message;
    entry.lastDiag = diag || null;

    this._record429ForSharedProjectCheck(entry.id, entry.rpmWindow.length, now);

    const tierIdx = Math.min(this._cooldownTiersMs.length - 1, Math.max(0, entry.consecutive429 - 1));
    const tierMs = this._cooldownTiersMs[tierIdx];

    let cooldownMs = tierMs;
    if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
      cooldownMs = Math.min(MAX_RPM_WAIT_MS, Math.round(retryAfterMs));
    }

    if (model) {
      const ps = this._getOrCreatePair(entry.id, model);
      ps.consecutive429++;
      ps.error429Count++;
      ps.status = pairStatus;
      ps.cooldownUntil = now + cooldownMs;
      ps.lastError = message;
      ps.lastDiag = diag || null;
      // Reflect key-level cooldown only if primary model is cooling down and no other model healthy
      const anyHealthyModel = this._models.some((m) => this._getOrCreatePair(entry.id, m).status === "healthy");
      if (!anyHealthyModel && entry.status !== "invalid" && entry.status !== "daily_exhausted") {
        entry.status = pairStatus === "token_exhausted" ? "token_exhausted" : "cooldown";
        entry.cooldownUntil = now + cooldownMs;
      }
    } else {
      entry.status = pairStatus === "token_exhausted" ? "token_exhausted" : "cooldown";
      entry.cooldownUntil = now + cooldownMs;
    }

    this._scheduleNextRecovery();
    return cooldownMs;
  }

  markInvalid(keyOrId, message = "Invalid API key (401/403)", diag = null) {
    const entry = this._findEntry(keyOrId);
    if (!entry) return;
    entry.status = "invalid";
    entry.cooldownUntil = 0;
    entry.lastError = message;
    entry.lastDiag = diag || null;
    for (const m of this._models) {
      const ps = this._getOrCreatePair(entry.id, m);
      ps.status = "invalid";
      ps.lastError = message;
      ps.lastDiag = diag || null;
    }
  }

  async _paceSameKey(entry, signal) {
    if (this._minDispatchGapMs <= 0) return;
    const now = this._now();
    const elapsed = now - (entry.lastDispatchedAt || 0);
    if (entry.lastDispatchedAt > 0 && elapsed < this._minDispatchGapMs) {
      await this._sleep(this._minDispatchGapMs - elapsed, signal);
    }
    entry.lastDispatchedAt = this._now();
  }

  /**
   * Key × Model Matrix Executor (`executeMatrix`):
   *  - Routes across `(Key, PrimaryModel)` first, then 0ms failover to `(Key, BackupModel)`
   *  - Classifies EVERY error via `classifyGeminiError`
   *  - NEVER sleeps 18s on `QUOTA_DAILY_EXHAUSTED` or `AUTH_KEY_INVALID`!
   *  - Stops IMMEDIATELY when 100% of `(Key, Model)` pairs are exhausted/invalid with rich fatal error!
   *  - Waits only exact earliest `RetryInfo` (<= 12s) on genuine RPM rate limits!
   */
  async executeMatrix(fn, options = {}) {
    if (this._entries.length === 0) {
      const err = new Error(
        "Cần nhập API Key từ https://aistudio.google.com/app/api-keys trong trang Cài đặt (Options)."
      );
      err.code = "NO_API_KEYS";
      err.diagnostics = classifyGeminiError(err);
      throw err;
    }

    const signal = options.signal || null;
    const maxRounds = Math.max(1, options.maxRounds ?? this._maxRounds);
    const onWaitingForKey = typeof options.onWaitingForKey === "function" ? options.onWaitingForKey : null;
    const modelChain = this._resolveModelChain(options.primaryModel, options.fallbackModels);
    let lastError = null;
    let lastDiag = null;
    let totalAttempts = 0;
    const maxTotalAttempts = 6;

    for (let round = 1; round <= maxRounds && totalAttempts < maxTotalAttempts; round++) {
      if (signal?.aborted) {
        const err = new Error(signal.reason || "Aborted");
        err.name = "AbortError";
        throw err;
      }

      const triedPairs = new Set();
      let hopCount = 0;

      while (hopCount < 6 && totalAttempts < maxTotalAttempts) {
        if (signal?.aborted) {
          const err = new Error(signal.reason || "Aborted");
          err.name = "AbortError";
          throw err;
        }

        let slot = this.acquirePair({ modelChain, excludePairs: triedPairs });

        if (!slot) {
          // Check if a healthy untried pair is merely at perKeyConcurrency capacity right now
          const hasBusyHealthy = this._entries.some(
            (e) =>
              e.status !== "invalid" &&
              modelChain.some((m) => {
                const pk = pairKey(e.id, m);
                return !triedPairs.has(pk) && this._getOrCreatePair(e.id, m).status === "healthy";
              })
          );
          if (hasBusyHealthy) {
            await this._sleep(40, signal);
            slot = this.acquirePair({ modelChain, excludePairs: triedPairs, ignoreCapacity: true });
          }
        }

        if (!slot) break;

        const { entry, model, pairId } = slot;
        hopCount++;
        totalAttempts++;
        if (hopCount >= 4) {
          // Anti-microtask-spin guard: yield >= 80ms after 3 consecutive 0ms error hops in one burst
          await this._sleep(80, signal);
        }
        const t0 = this._now();
        try {
          await this._paceSameKey(entry, signal);
          const result = await fn(entry.key, {
            keyId: entry.id,
            keyIndex: entry.index,
            model,
            round
          });
          this.markSuccess(entry.id, Math.max(0, this._now() - t0), model);
          return result;
        } catch (err) {
          lastError = err;
          if (err?.name === "AbortError" || signal?.aborted) throw err;

          const diag = classifyGeminiError(err, {
            keyId: entry.id,
            keyIndex: entry.index,
            model
          });
          lastDiag = diag;
          err.diagnostics = diag;
          err.diagCode = diag.code;

          // 1. Daily Quota / Zero Limit Exhausted -> mark pair `daily_exhausted`, 0ms swap, NEVER wait!
          if (diag.code === ERROR_CODES.QUOTA_DAILY_EXHAUSTED) {
            this.markDailyExhausted(entry.id, model, diag);
            triedPairs.add(pairId);
            continue;
          }

          // 2. Auth / Invalid Key -> mark key `invalid` across all models, 0ms swap!
          if (diag.code === ERROR_CODES.AUTH_KEY_INVALID) {
            this.markInvalid(entry.id, diag.userMessage, diag);
            triedPairs.add(pairId);
            continue;
          }

          // 3. Token Limit Exceeded (TPM -> short cooldown + 0ms swap; MAX_TOKENS -> bubble to shrink!)
          if (diag.code === ERROR_CODES.TOKEN_LIMIT_EXCEEDED) {
            if (diag.subReason === "MAX_TOKENS") {
              throw err;
            }
            this.markRateLimited(entry.id, diag.retryDelayMs || 6000, diag.userMessage, {
              model,
              pairStatus: "token_exhausted",
              diag
            });
            triedPairs.add(pairId);
            continue;
          }

          // 4. Genuine RPM Rate Limit / 503 Temporary Overload -> cooldown pair + 0ms swap!
          if (diag.code === ERROR_CODES.RATE_LIMIT_RPM || diag.code === ERROR_CODES.SERVICE_UNAVAILABLE) {
            this.markRateLimited(entry.id, diag.retryDelayMs, diag.userMessage, {
              model,
              pairStatus: "rpm_cooldown",
              diag
            });
            triedPairs.add(pairId);
            continue;
          }

          // 5. Model 404 -> mark this pair invalid for this model and let Matrix try next model 0ms (or bubble if single)
          if (diag.code === ERROR_CODES.MODEL_NOT_FOUND) {
            const ps = this._getOrCreatePair(entry.id, model);
            ps.status = "invalid";
            ps.lastError = diag.userMessage;
            triedPairs.add(pairId);
            // If another model exists in modelChain, hot-swap 0ms; otherwise bubble 404 to executeWithModelFallback
            if (modelChain.length > 1) continue;
            throw err;
          }

          // Non-retryable (400 bad request, safety block, network/send error) -> bubble immediately with diagnostics
          throw err;
        } finally {
          this.releaseKey(entry.id);
        }
      }

      // Check whether ANY pair is still temporarily cooling down (RPM / TPM) vs 100% permanently exhausted/invalid!
      const soonestPair = this.getSoonestCooldownPair(modelChain);
      if (!soonestPair) {
        // Check if any healthy pair appeared right now
        const anyHealthy = this._entries.some(
          (e) =>
            e.status !== "invalid" &&
            modelChain.some((m) => this._getOrCreatePair(e.id, m).status === "healthy")
        );
        if (anyHealthy) continue;

        // 100% of ALL (Key, Model) pairs are permanently daily_exhausted or invalid -> STOP IMMEDIATELY!
        const allInvalid = this._entries.every((e) => e.status === "invalid");
        const fatalCode = allInvalid ? ERROR_CODES.AUTH_KEY_INVALID : ERROR_CODES.QUOTA_DAILY_EXHAUSTED;
        const keyCount = this._entries.length;
        const title = allInvalid
          ? `🔑 Toàn bộ ${keyCount} API Key đều không hợp lệ (401/403)`
          : `⛔ Toàn bộ ${keyCount} API Key đã hết hạn mức / token hôm nay`;
        const summary = this.buildKeySummaryText();
        const fatalErr = new Error(`${title}. ${summary}`);
        fatalErr.code = fatalCode;
        fatalErr.fatalExhausted = true;
        fatalErr.status = allInvalid ? 403 : 429;
        fatalErr.keySummary = summary;
        fatalErr.sharedProjectWarning = this._sharedProjectWarning;
        fatalErr.diagnostics = {
          ...(lastDiag || {}),
          code: fatalCode,
          title,
          userMessage: `${title} (${summary}).`,
          rawMessage: lastDiag?.rawMessage || lastError?.message || title,
          fatalIfAllExhausted: true
        };
        throw fatalErr;
      }

      if (round >= maxRounds) break;

      const waitMs = Math.max(
        this._minWaitMs,
        Math.min(MAX_RPM_WAIT_MS, soonestPair.pairState.cooldownUntil - this._now())
      );
      onWaitingForKey?.({
        keyId: soonestPair.entry.id,
        keyIndex: soonestPair.entry.index + 1,
        model: soonestPair.model,
        waitMs,
        round,
        reason: soonestPair.pairState.status === "token_exhausted" ? "TPM" : "RPM"
      });

      await this._sleep(waitMs, signal);
    }

    const exhaustErr =
      lastError ||
      new Error("Đã thử hết lượt xoay vòng Key × Model nhưng tất cả đang chạm giới hạn tốc độ (RPM).");
    if (!exhaustErr.diagnostics) {
      exhaustErr.diagnostics = lastDiag || classifyGeminiError(exhaustErr);
    }
    exhaustErr.keySummary = this.buildKeySummaryText();
    exhaustErr.sharedProjectWarning = this._sharedProjectWarning;
    throw exhaustErr;
  }

  /**
   * Backward-compatible single-model `execute(fn, options)` delegating cleanly through `executeMatrix`
   * (preserves exact `retryAfterMs` behavior for existing unit tests!).
   */
  async execute(fn, options = {}) {
    if (this._entries.length === 0) {
      const err = new Error(
        "Cần nhập API Key từ https://aistudio.google.com/app/api-keys trong trang Cài đặt (Options)."
      );
      err.code = "NO_API_KEYS";
      throw err;
    }

    const primaryModel = options.primaryModel || this._models[0] || "gemini-3.5-flash-lite";
    const prevFallback = this._enableModelFallback;
    if (!options.enableModelFallback) {
      // Single-model callers use exact single model unless executeMatrix is called directly
      this._enableModelFallback = false;
    }
    try {
      return await this.executeMatrix(
        (apiKey, meta) => fn(apiKey, meta),
        { ...options, primaryModel }
      );
    } finally {
      this._enableModelFallback = prevFallback;
    }
  }

  destroy() {
    clearTimeout(this._recoveryTimer);
    this._recoveryTimer = null;
  }
}
