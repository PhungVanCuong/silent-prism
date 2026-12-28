/**
 * Multi-API Key Parallel Pool & 0ms Transparent Failover Manager (`ApiKeyPoolManager`).
 *
 * Features:
 *  - Independent Per-Key State Machine: `healthy` | `cooldown` | `invalid`
 *  - Least-Loaded Round-Robin (`activeRequests` -> 60s `rpmWindow.length` -> `lastUsedAt`)
 *  - Dynamic Concurrency Scaling: `Math.min(12, Math.max(2, healthyKeysCount * perKeyConcurrency))`
 *  - 0ms Hot-Swap Failover on HTTP 429 / 503 (tiered cooldown 5s -> 10s -> 18s, or Retry-After)
 *  - Immediate `invalid` marking on HTTP 401 / 403 + 0ms switch to next healthy key
 *  - Exact earliest-wake countdown when 100% of keys are cooling down (never hardcoded 15s!)
 *  - Automatic recovery wakeup callback (`onPoolRecovered`) when a cooled-down key wakes up
 *  - Supports both new `AQ.` and legacy `AIza` Gemini API Key formats (zero prefix filter!)
 */

export const COOLDOWN_TIERS_MS = [5000, 10000, 18000];
export const MAX_TOTAL_CONCURRENCY = 12;
export const RPM_WINDOW_MS = 60000;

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

/**
 * Parses 1–20+ Gemini API keys pasted in bulk (separated by newlines, commas, semicolons, or whitespace).
 * Trims, deduplicates, and preserves both `AQ.` and `AIza...` formats cleanly.
 */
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

/**
 * Dynamic total concurrency formula:
 * `totalConcurrency = Math.min(12, Math.max(2, healthyKeysCount * perKeyConcurrency))`
 */
export function computeDynamicConcurrency(healthyKeysCount, perKeyConcurrency = 2) {
  const healthy = Math.max(1, Number(healthyKeysCount) || 1);
  const perKey = Math.max(1, Math.min(3, Number(perKeyConcurrency) || 2));
  return Math.min(MAX_TOTAL_CONCURRENCY, Math.max(2, healthy * perKey));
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

export class ApiKeyPoolManager {
  constructor(keys = [], options = {}) {
    this._now = options.now || (() => Date.now());
    this._sleep = options.sleep || defaultSleep;
    this._perKeyConcurrency = Math.max(1, Math.min(3, Number(options.perKeyConcurrency) || 2));
    this._cooldownTiersMs = Array.isArray(options.cooldownTiersMs) && options.cooldownTiersMs.length > 0
      ? options.cooldownTiersMs
      : COOLDOWN_TIERS_MS;
    this._minWaitMs = options.minWaitMs ?? 400;
    this._maxRounds = options.maxRounds ?? 6;
    this._onPoolRecovered = typeof options.onPoolRecovered === "function" ? options.onPoolRecovered : null;
    this._recoveryTimer = null;
    this._useSeq = 0;
    this._entries = [];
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
          status: "healthy", // "healthy" | "cooldown" | "invalid"
          activeRequests: 0,
          rpmWindow: [],
          lastUsedAt: 0,
          _lastUseSeq: 0,
          cooldownUntil: 0,
          consecutive429: 0,
          successCount: 0,
          error429Count: 0,
          lastLatencyMs: null,
          lastError: null
        });
      }
    }
    this._entries = cleaned;
    this._scheduleNextRecovery();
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

  _refreshStates(now = this._now()) {
    let anyRecovered = false;
    for (const entry of this._entries) {
      // Prune timestamps outside the 60s rolling RPM window
      if (entry.rpmWindow.length > 0) {
        let cut = 0;
        while (cut < entry.rpmWindow.length && now - entry.rpmWindow[cut] >= RPM_WINDOW_MS) {
          cut++;
        }
        if (cut > 0) entry.rpmWindow.splice(0, cut);
      }
      // Auto-unlock cooled-down key when cooldownUntil elapsed
      if (entry.status === "cooldown" && now >= entry.cooldownUntil) {
        entry.status = "healthy";
        entry.cooldownUntil = 0;
        anyRecovered = true;
      }
    }
    return anyRecovered;
  }

  _scheduleNextRecovery() {
    clearTimeout(this._recoveryTimer);
    this._recoveryTimer = null;
    if (!this._onPoolRecovered) return;

    const now = this._now();
    let soonestMs = Infinity;
    for (const e of this._entries) {
      if (e.status === "cooldown" && e.cooldownUntil > now) {
        soonestMs = Math.min(soonestMs, e.cooldownUntil - now);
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
    const usable = healthy > 0 ? healthy : this._entries.filter((e) => e.status !== "invalid").length;
    return computeDynamicConcurrency(usable, this._perKeyConcurrency);
  }

  getPoolMetrics() {
    this._refreshStates();
    const healthyCount = this._entries.filter((e) => e.status === "healthy").length;
    const cooldownCount = this._entries.filter((e) => e.status === "cooldown").length;
    const invalidCount = this._entries.filter((e) => e.status === "invalid").length;
    return {
      totalCount: this._entries.length,
      healthyCount,
      cooldownCount,
      invalidCount,
      perKeyConcurrency: this._perKeyConcurrency,
      totalConcurrency: this.getTotalConcurrency()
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
      cooldownRemainingMs: e.status === "cooldown" ? Math.max(0, e.cooldownUntil - now) : 0,
      consecutive429: e.consecutive429,
      successCount: e.successCount,
      error429Count: e.error429Count,
      totalRequests: e.successCount + e.error429Count,
      rateLimitHits: e.error429Count,
      lastLatencyMs: e.lastLatencyMs,
      lastError: e.lastError
    }));
  }

  /**
   * Least-Loaded Round-Robin selector:
   *  1. `status === "healthy"` (auto-unlocked if `now >= cooldownUntil`)
   *  2. Not in `excludeKeyIds`
   *  3. `activeRequests < perKeyConcurrency` (unless `ignoreCapacity: true`)
   *  4. Lowest `activeRequests` -> lowest 60s `rpmWindow.length` -> oldest `lastUsedAt` / `_lastUseSeq`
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

  /** Backward-compatible read-only acquire helper for single-shot checks (e.g. model list). */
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
      if (e.status !== "cooldown") continue;
      if (!soonest || e.cooldownUntil < soonest.cooldownUntil) {
        soonest = e;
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

  markSuccess(keyOrId, latencyMs = null) {
    const entry = this._findEntry(keyOrId);
    if (!entry) return;
    entry.status = "healthy";
    entry.consecutive429 = 0;
    entry.cooldownUntil = 0;
    entry.successCount++;
    entry.lastLatencyMs = latencyMs;
    entry.lastError = null;
  }

  /**
   * Places a key in smart tiered cooldown: 5s -> 10s -> 18s.
   * If `retryAfterMs` is provided (> 0), respects it (clamped <= 20s) when shorter than tier
   * or when explicitly specified by caller (`useExactRetryAfter`).
   */
  markRateLimited(keyOrId, retryAfterMs = null, message = "HTTP 429 Rate limited", { exactCooldown = false } = {}) {
    const entry = this._findEntry(keyOrId);
    if (!entry) return 0;
    entry.consecutive429++;
    entry.error429Count++;
    entry.lastError = message;
    entry.status = "cooldown";

    const tierIdx = Math.min(this._cooldownTiersMs.length - 1, Math.max(0, entry.consecutive429 - 1));
    const tierMs = this._cooldownTiersMs[tierIdx];

    let cooldownMs = tierMs;
    if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
      if (exactCooldown) {
        cooldownMs = Math.round(retryAfterMs);
      } else {
        // Respect explicit Retry-After (always use if smaller than tier, or up to 20s cap)
        cooldownMs = Math.min(20000, Math.round(retryAfterMs));
      }
    }

    entry.cooldownUntil = this._now() + cooldownMs;
    this._scheduleNextRecovery();
    return cooldownMs;
  }

  markInvalid(keyOrId, message = "Invalid API key (401/403)") {
    const entry = this._findEntry(keyOrId);
    if (!entry) return;
    entry.status = "invalid";
    entry.cooldownUntil = 0;
    entry.lastError = message;
  }

  /**
   * Executes `fn(apiKey, meta)` with:
   *  - Least-Loaded Round-Robin key selection
   *  - 0ms immediate failover to another healthy key on HTTP 429 / 503 / 401 / 403
   *  - Exact earliest-wake waiting (never hardcoded 15s!) when 100% of keys are cooling down
   *  - Up to 6 automatic retry rounds so chapters never drop images mid-flight
   *  - Guaranteed `releaseKey()` in `finally`
   */
  async execute(fn, options = {}) {
    if (this._entries.length === 0) {
      const err = new Error(
        "Cần nhập API Key từ https://aistudio.google.com/app/api-keys trong trang Cài đặt (Options)."
      );
      err.code = "NO_API_KEYS";
      throw err;
    }

    const signal = options.signal || null;
    const maxRounds = Math.max(1, options.maxRounds ?? this._maxRounds);
    const onWaitingForKey = typeof options.onWaitingForKey === "function" ? options.onWaitingForKey : null;
    let lastError = null;

    for (let round = 1; round <= maxRounds; round++) {
      if (signal?.aborted) {
        const err = new Error(signal.reason || "Aborted");
        err.name = "AbortError";
        throw err;
      }

      const triedKeyIds = new Set();

      while (true) {
        if (signal?.aborted) {
          const err = new Error(signal.reason || "Aborted");
          err.name = "AbortError";
          throw err;
        }

        let entry = this.acquireKey({ excludeKeyIds: triedKeyIds });

        // If all untried healthy keys are momentarily at perKeyConcurrency, allow acquiring least-loaded healthy
        // or wait briefly if no untried healthy key has spare slot
        if (!entry) {
          const hasBusyHealthy = this._entries.some(
            (e) => e.status === "healthy" && !triedKeyIds.has(e.id)
          );
          if (hasBusyHealthy) {
            await this._sleep(40, signal);
            entry = this.acquireKey({ excludeKeyIds: triedKeyIds, ignoreCapacity: true });
          }
        }

        if (!entry) {
          // No healthy untried keys left in this round -> check whether any non-invalid key exists
          const nonInvalid = this._entries.filter((e) => e.status !== "invalid");
          if (nonInvalid.length === 0) {
            throw lastError || new Error("Tất cả Gemini API Key đều không hợp lệ (HTTP 401/403).");
          }
          break;
        }

        const t0 = this._now();
        try {
          const result = await fn(entry.key, {
            keyId: entry.id,
            keyIndex: entry.index,
            round
          });
          this.markSuccess(entry.id, Math.max(0, this._now() - t0));
          return result;
        } catch (err) {
          lastError = err;
          if (err?.name === "AbortError" || signal?.aborted) throw err;

          const status = Number(err?.status) || 0;
          if (status === 429 || status === 503 || status === 500 || status === 502 || status === 504) {
            this.markRateLimited(
              entry.id,
              err.retryAfterMs || null,
              err.message || `HTTP ${status}`
            );
            triedKeyIds.add(entry.id);
            // 0ms instant hot-swap to the next free healthy key!
            continue;
          }

          if (
            status === 401 ||
            status === 403 ||
            (status === 400 && /api[_\s]?key/i.test(err.message || ""))
          ) {
            this.markInvalid(entry.id, err.message || `HTTP ${status}`);
            triedKeyIds.add(entry.id);
            if (this._entries.some((e) => e.status !== "invalid")) {
              // 0ms instant failover off invalid key!
              continue;
            }
            throw err;
          }

          // Non-retryable error (e.g. HTTP 404 model missing, safety block, invalid image)
          throw err;
        } finally {
          this.releaseKey(entry.id);
        }
      }

      // All keys are currently cooling down -> wait strictly for the EARLIEST waking key!
      if (round >= maxRounds) break;

      const soonest = this.getSoonestCooldownKey();
      if (!soonest) {
        const hasHealthyNow = this._entries.some((e) => e.status === "healthy");
        if (hasHealthyNow) continue;
        throw lastError || new Error("Không còn Gemini API Key khả dụng.");
      }

      const waitMs = Math.max(this._minWaitMs, soonest.cooldownUntil - this._now());
      onWaitingForKey?.({
        keyId: soonest.id,
        keyIndex: soonest.index + 1,
        waitMs,
        round
      });

      await this._sleep(waitMs, signal);
    }

    throw (
      lastError ||
      new Error("Đã thử hết 6 vòng xoay vòng Gemini API Key nhưng tất cả đều quá tải (HTTP 429).")
    );
  }

  destroy() {
    clearTimeout(this._recoveryTimer);
    this._recoveryTimer = null;
  }
}
