/**
 * Multi-key Gemini API rotation pool with per-key cooldown tracking,
 * HTTP 429/503 Retry-After support, and Exponential Backoff + Jitter.
 */
export class GeminiKeyPool {
  constructor(keys = [], options = {}) {
    this._now = options.now || (() => Date.now());
    this._random = options.random || Math.random;
    this._sleep =
      options.sleep ||
      ((ms, signal) =>
        new Promise((resolve, reject) => {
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
        }));
    this._baseBackoffMs = options.baseBackoffMs ?? 1200;
    this._maxBackoffMs = options.maxBackoffMs ?? 20000;
    this._cursor = 0;
    this._entries = [];
    this.setKeys(keys);
  }

  setKeys(keys = []) {
    const cleaned = [];
    const seen = new Set();
    for (const raw of keys || []) {
      const k = String(typeof raw === "string" ? raw : raw?.key || "").trim();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      const prev = this._entries.find((e) => e.key === k);
      cleaned.push(
        prev || {
          key: k,
          cooldownUntil: 0,
          consecutiveErrors: 0,
          totalRequests: 0,
          rateLimitHits: 0,
          lastUsedAt: 0,
          lastLatencyMs: null,
          lastError: null
        }
      );
    }
    this._entries = cleaned;
    if (this._cursor >= this._entries.length) this._cursor = 0;
  }

  get size() {
    return this._entries.length;
  }

  getStatus() {
    const now = this._now();
    return this._entries.map((e, i) => ({
      index: i,
      masked: maskApiKey(e.key),
      available: e.cooldownUntil <= now,
      cooldownRemainingMs: Math.max(0, e.cooldownUntil - now),
      totalRequests: e.totalRequests,
      rateLimitHits: e.rateLimitHits,
      lastLatencyMs: e.lastLatencyMs,
      lastError: e.lastError
    }));
  }

  /**
   * Returns the next available key in round-robin order,
   * or null if all keys are currently cooling down.
   */
  acquire() {
    const n = this._entries.length;
    if (n === 0) return null;
    const now = this._now();

    for (let offset = 0; offset < n; offset++) {
      const idx = (this._cursor + offset) % n;
      const entry = this._entries[idx];
      if (entry.cooldownUntil <= now) {
        this._cursor = (idx + 1) % n;
        entry.lastUsedAt = now;
        entry.totalRequests++;
        return entry;
      }
    }
    return null;
  }

  getSoonestWaitMs() {
    if (this._entries.length === 0) return 0;
    const now = this._now();
    let minWait = Infinity;
    for (const e of this._entries) {
      const wait = Math.max(0, e.cooldownUntil - now);
      if (wait < minWait) minWait = wait;
    }
    return Number.isFinite(minWait) ? minWait : 0;
  }

  markSuccess(key, latencyMs = null) {
    const entry = this._entries.find((e) => e.key === key);
    if (!entry) return;
    entry.consecutiveErrors = 0;
    entry.cooldownUntil = 0;
    entry.lastLatencyMs = latencyMs;
    entry.lastError = null;
  }

  markRateLimited(key, retryAfterMs = null, message = "HTTP 429 Rate limited") {
    const entry = this._entries.find((e) => e.key === key);
    if (!entry) return 0;
    entry.consecutiveErrors++;
    entry.rateLimitHits++;
    entry.lastError = message;

    const exp = Math.min(
      this._maxBackoffMs,
      this._baseBackoffMs * Math.pow(2, Math.min(5, entry.consecutiveErrors - 1))
    );
    const jitter = Math.round(exp * (0.2 + this._random() * 0.3));
    const waitMs = Math.max(retryAfterMs || 0, exp + jitter);
    entry.cooldownUntil = this._now() + waitMs;
    return waitMs;
  }

  markInvalid(key, message = "Invalid API key") {
    const entry = this._entries.find((e) => e.key === key);
    if (!entry) return;
    entry.consecutiveErrors++;
    entry.lastError = message;
    entry.cooldownUntil = this._now() + 5 * 60 * 1000;
  }

  /**
   * Executes `fn(apiKey)` with automatic rotation across free keys on 429/503
   * and exponential backoff + jitter when every key is cooling down.
   */
  async execute(fn, options = {}) {
    if (this._entries.length === 0) {
      const err = new Error(
        "Chưa có Gemini API Key. Hãy mở trang Cài đặt (Options) để nhập 1 hoặc nhiều key miễn phí từ Google AI Studio."
      );
      err.code = "NO_API_KEYS";
      throw err;
    }

    const maxAttempts = Math.max(this._entries.length * 2, options.maxAttempts ?? 6);
    const signal = options.signal;
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal?.aborted) {
        const err = new Error(signal.reason || "Aborted");
        err.name = "AbortError";
        throw err;
      }

      let entry = this.acquire();
      if (!entry) {
        const waitMs = Math.max(250, this.getSoonestWaitMs());
        const jitterMs = Math.round(this._random() * 250);
        await this._sleep(Math.min(this._maxBackoffMs, waitMs + jitterMs), signal);
        entry = this.acquire();
        if (!entry) continue;
      }

      const t0 = this._now();
      try {
        const result = await fn(entry.key, attempt);
        this.markSuccess(entry.key, Math.max(0, this._now() - t0));
        return result;
      } catch (err) {
        lastError = err;
        if (err?.name === "AbortError" || signal?.aborted) throw err;

        const status = Number(err?.status) || 0;
        if (status === 429 || status === 503 || status === 500 || status === 502 || status === 504) {
          this.markRateLimited(entry.key, err.retryAfterMs || null, err.message || `HTTP ${status}`);
          // If another key is free immediately, continue with zero sleep!
          continue;
        }
        if (status === 401 || status === 403 || (status === 400 && /api[_\s]?key/i.test(err.message || ""))) {
          this.markInvalid(entry.key, err.message || `HTTP ${status}`);
          if (this._entries.some((e) => e.cooldownUntil <= this._now())) {
            continue;
          }
          throw err;
        }
        // Non-retryable error (e.g. safety block, bad request)
        throw err;
      }
    }

    throw lastError || new Error("Đã thử hết lượt Gemini API nhưng không thành công (HTTP 429 / quá tải).");
  }
}

export function computeAdaptiveConcurrency(apiKeyCount, userSetting = 2) {
  const keys = Math.max(1, Number(apiKeyCount) || 1);
  const keyCap = Math.min(4, keys * 2);
  const requested = Math.max(1, Math.min(6, Number(userSetting) || 2));
  return keys === 1 ? Math.min(requested, 2) : Math.min(4, Math.max(requested, keyCap));
}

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
