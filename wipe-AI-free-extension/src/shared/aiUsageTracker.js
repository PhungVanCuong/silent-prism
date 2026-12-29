/**
 * Live Quota & Per-AI / Per-Key Usage Tracker (`aiUsageTracker.js`):
 *  - Live API checks:
 *      * OpenRouter: `GET https://openrouter.ai/api/v1/auth/key` -> exact balance, usage, limit, is_free_tier
 *      * DeepSeek  : `GET https://api.deepseek.com/user/balance` -> exact USD/CNY balance & availability
 *      * OpenAI / Groq / Claude / Mistral / Grok / Together / GitHub / Gemini -> rate-limit header parser
 *  - Detailed Usage Stats per Provider & per Key (Today auto-reset at 00:00 + All-Time):
 *      requestsTotal, requestsSuccess, requestsError429, imagesTranslated,
 *      inputTokens, outputTokens, totalTokens, estimatedCostUsd, lastUsedAt, lastQuotaSnapshot
 */

import { getProviderById, getModelInfo, PRICING_TIERS } from "./aiProvidersRegistry.js";
import { maskApiKey } from "./apiKeyPool.js";

export const USAGE_STORAGE_KEY = "wipe_ai_usage_v1";

export function getTodayKey(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function createEmptyCounters() {
  return {
    requestsTotal: 0,
    requestsSuccess: 0,
    requestsError429: 0,
    imagesTranslated: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0
  };
}

export function estimateCostUsd(providerId, modelId, inputTokens = 0, outputTokens = 0) {
  const provider = getProviderById(providerId);
  const model = getModelInfo(providerId, modelId);
  if (model.free || provider.pricingTier === PRICING_TIERS.FREE) return 0;
  const inCost = (Math.max(0, Number(inputTokens) || 0) / 1_000_000) * (Number(model.inputPer1M) || 0);
  const outCost = (Math.max(0, Number(outputTokens) || 0) / 1_000_000) * (Number(model.outputPer1M) || 0);
  return Math.round((inCost + outCost) * 1_000_000) / 1_000_000;
}

/**
 * Extracts rate-limit snapshots from standard OpenAI / Groq / Mistral / Anthropic HTTP headers.
 */
export function parseRateLimitHeaders(headers, providerId = "openai") {
  if (!headers) return null;
  const get = (name) => {
    if (typeof headers.get === "function") return headers.get(name);
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === lower) return v;
    }
    return null;
  };

  const isClaude = providerId === "anthropic";
  const remReq = get(isClaude ? "anthropic-ratelimit-requests-remaining" : "x-ratelimit-remaining-requests");
  const limReq = get(isClaude ? "anthropic-ratelimit-requests-limit" : "x-ratelimit-limit-requests");
  const remTok = get(isClaude ? "anthropic-ratelimit-tokens-remaining" : "x-ratelimit-remaining-tokens");
  const limTok = get(isClaude ? "anthropic-ratelimit-tokens-limit" : "x-ratelimit-limit-tokens");
  const resetReq = get(isClaude ? "anthropic-ratelimit-requests-reset" : "x-ratelimit-reset-requests");

  if (remReq === null && limReq === null && remTok === null && limTok === null) {
    return null;
  }

  const remainingRequests = remReq !== null ? Number(remReq) : null;
  const limitRequests = limReq !== null ? Number(limReq) : null;
  const remainingTokens = remTok !== null ? Number(remTok) : null;
  const limitTokens = limTok !== null ? Number(limTok) : null;

  const parts = [];
  if (Number.isFinite(remainingRequests)) {
    parts.push(
      Number.isFinite(limitRequests)
        ? `Còn ${remainingRequests}/${limitRequests} req/phút`
        : `Còn ${remainingRequests} req`
    );
  }
  if (Number.isFinite(remainingTokens)) {
    parts.push(
      Number.isFinite(limitTokens)
        ? `${formatCompactNumber(remainingTokens)}/${formatCompactNumber(limitTokens)} tok`
        : `${formatCompactNumber(remainingTokens)} tok`
    );
  }
  if (resetReq) parts.push(`Reset: ${resetReq}`);

  return {
    type: "headers",
    remainingRequests: Number.isFinite(remainingRequests) ? remainingRequests : null,
    limitRequests: Number.isFinite(limitRequests) ? limitRequests : null,
    remainingTokens: Number.isFinite(remainingTokens) ? remainingTokens : null,
    limitTokens: Number.isFinite(limitTokens) ? limitTokens : null,
    resetAt: resetReq || "",
    summary: parts.join(" • ") || "Đang hoạt động",
    checkedAt: Date.now()
  };
}

/**
 * Live OpenRouter Quota Check (`GET https://openrouter.ai/api/v1/auth/key`).
 */
export async function checkOpenRouterQuota(apiKey, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const key = String(apiKey || "").trim();
  if (!key) return { ok: false, error: "Chưa có API Key OpenRouter." };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort("timeout"), timeoutMs);
  try {
    const res = await fetchImpl("https://openrouter.ai/api/v1/auth/key", {
      method: "GET",
      headers: { Authorization: `Bearer ${key}` },
      signal: ctrl.signal
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: res.status === 401 || res.status === 403 ? "🔴 Key OpenRouter sai hoặc bị thu hồi" : `HTTP ${res.status}`
      };
    }
    const json = await res.json();
    const d = json?.data || json || {};
    const usageUsd = Number(d.usage ?? 0);
    const limitUsd = d.limit !== null && d.limit !== undefined ? Number(d.limit) : null;
    const remainingUsd = limitUsd !== null ? Math.max(0, limitUsd - usageUsd) : null;
    const isFreeTier = Boolean(d.is_free_tier);
    const rl = d.rate_limit ? `${d.rate_limit.requests}/${d.rate_limit.interval}` : "";
    const remLabel = remainingUsd !== null ? `$${remainingUsd.toFixed(4)}` : "Không giới hạn";
    const summary = `Gói: ${isFreeTier ? "Free" : "Paid"} • Đã dùng: $${usageUsd.toFixed(4)} • Còn lại: ${remLabel}${rl ? ` • ${rl}` : ""}`;
    return {
      ok: true,
      type: "openrouter",
      isFreeTier,
      usageUsd,
      limitUsd,
      remainingUsd,
      rateLimit: rl,
      statusBadge: remainingUsd !== null && remainingUsd <= 0 ? "⛔ Đã cạn limit" : "🟢 Còn hạn & hoạt động",
      summary,
      checkedAt: Date.now()
    };
  } catch (err) {
    return { ok: false, error: err?.message || "Lỗi kiểm tra OpenRouter" };
  } finally {
    clearTimeout(t);
  }
}

/**
 * Live DeepSeek Balance Check (`GET https://api.deepseek.com/user/balance`).
 */
export async function checkDeepSeekBalance(apiKey, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const key = String(apiKey || "").trim();
  if (!key) return { ok: false, error: "Chưa có API Key DeepSeek." };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort("timeout"), timeoutMs);
  try {
    const res = await fetchImpl("https://api.deepseek.com/user/balance", {
      method: "GET",
      headers: { Authorization: `Bearer ${key}` },
      signal: ctrl.signal
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: res.status === 401 || res.status === 403 ? "🔴 Key DeepSeek sai hoặc hết hiệu lực" : `HTTP ${res.status}`
      };
    }
    const json = await res.json();
    const isAvailable = Boolean(json?.is_available);
    const infos = Array.isArray(json?.balance_infos) ? json.balance_infos : [];
    const primary = infos.find((b) => b.currency === "USD") || infos[0] || { currency: "USD", total_balance: "0.00" };
    const totalBal = Number(primary.total_balance || 0);
    const currency = primary.currency || "USD";
    const summary = `Số dư khả dụng: ${currency === "USD" ? "$" : ""}${totalBal.toFixed(2)} ${currency} (${isAvailable ? "Còn hiệu lực" : "Đã cạn"})`;
    return {
      ok: true,
      type: "deepseek",
      isAvailable,
      currency,
      totalBalance: totalBal,
      balances: infos,
      statusBadge: isAvailable ? "🟢 Còn số dư" : "⛔ Hết số dư",
      summary,
      checkedAt: Date.now()
    };
  } catch (err) {
    return { ok: false, error: err?.message || "Lỗi kiểm tra DeepSeek" };
  } finally {
    clearTimeout(t);
  }
}

export async function checkProxyBilling(baseUrl, apiKey, { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const root = String(baseUrl || "").trim().replace(/\/+$/, "").replace(/\/v1$/i, "");
  const key = String(apiKey || "").trim();
  if (!root || !/^https?:\/\//i.test(root)) return null;
  const headers = key ? { Authorization: `Bearer ${key}` } : {};

  // Try OneAPI / NewAPI / OpenAI-proxy standard billing endpoints gracefully
  const tryJson = async (url) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort("timeout"), timeoutMs);
    try {
      const res = await fetchImpl(url, { method: "GET", headers, signal: ctrl.signal });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  };

  // 1. `/v1/dashboard/billing/credit_grants`
  const grants = await tryJson(`${root}/v1/dashboard/billing/credit_grants`);
  if (grants && (Number.isFinite(Number(grants.total_available)) || Number.isFinite(Number(grants.total_granted)))) {
    const granted = Number(grants.total_granted ?? 0);
    const used = Number(grants.total_used ?? 0);
    const avail = Number(grants.total_available ?? Math.max(0, granted - used));
    return {
      ok: true,
      type: "proxy_credit_grants",
      totalGranted: granted,
      totalUsed: used,
      remainingUsd: avail,
      statusBadge: avail > 0 ? "🟢 Còn số dư Proxy" : "⛔ Hết số dư Proxy",
      summary: `Số dư Proxy: $${avail.toFixed(4)} (Đã dùng: $${used.toFixed(4)} / $${granted.toFixed(4)})`,
      checkedAt: Date.now()
    };
  }

  // 2. `/v1/dashboard/billing/subscription` + `/v1/dashboard/billing/usage` (OneAPI / NewAPI standard)
  const sub = await tryJson(`${root}/v1/dashboard/billing/subscription`);
  if (sub && Number.isFinite(Number(sub.hard_limit_usd ?? sub.system_hard_limit_usd))) {
    const limit = Number(sub.hard_limit_usd ?? sub.system_hard_limit_usd ?? 0);
    const today = new Date();
    const startDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;
    const endDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const usageData = await tryJson(`${root}/v1/dashboard/billing/usage?start_date=${startDate}&end_date=${endDate}`);
    const usedUsd = Number(usageData?.total_usage ?? 0) / 100;
    const remUsd = Math.max(0, limit - usedUsd);
    return {
      ok: true,
      type: "proxy_subscription",
      limitUsd: limit,
      usageUsd: usedUsd,
      remainingUsd: remUsd,
      statusBadge: remUsd > 0 ? "🟢 Còn hạn mức Proxy" : "⛔ Đã chạm hạn mức Proxy",
      summary: `Hạn mức Proxy: $${limit.toFixed(2)} • Đã dùng: $${usedUsd.toFixed(4)} • Còn: $${remUsd.toFixed(4)}`,
      checkedAt: Date.now()
    };
  }

  return null;
}

export function formatCompactNumber(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(Math.round(num));
}

export class AiUsageTracker {
  constructor(initialState = null, { now = () => Date.now() } = {}) {
    this._now = now;
    this._state = this._normalizeState(initialState);
  }

  _normalizeState(raw) {
    const today = getTodayKey(this._now());
    const base = raw && typeof raw === "object" ? structuredClone(raw) : {};
    if (base.dateKey !== today) {
      // Auto-reset daily counters at midnight while preserving allTime & quota snapshots!
      base.dateKey = today;
      if (base.providers && typeof base.providers === "object") {
        for (const p of Object.values(base.providers)) {
          if (p) {
            p.today = createEmptyCounters();
            if (p.keys) {
              for (const k of Object.values(p.keys)) {
                if (k) k.today = createEmptyCounters();
              }
            }
          }
        }
      }
    }
    if (!base.providers || typeof base.providers !== "object") base.providers = {};
    return base;
  }

  _ensureMidnightReset() {
    const today = getTodayKey(this._now());
    if (this._state.dateKey !== today) {
      this._state = this._normalizeState(this._state);
    }
  }

  _ensureProvider(providerId) {
    this._ensureMidnightReset();
    const id = String(providerId || "gemini").toLowerCase();
    if (!this._state.providers[id]) {
      this._state.providers[id] = {
        providerId: id,
        today: createEmptyCounters(),
        allTime: createEmptyCounters(),
        lastUsedAt: 0,
        lastQuotaSnapshot: null,
        keys: {}
      };
    }
    return this._state.providers[id];
  }

  _ensureKey(providerRec, apiKey) {
    const masked = maskApiKey(apiKey || "default");
    if (!providerRec.keys[masked]) {
      providerRec.keys[masked] = {
        maskedKey: masked,
        today: createEmptyCounters(),
        allTime: createEmptyCounters(),
        lastUsedAt: 0,
        lastStatus: "healthy",
        lastQuotaSnapshot: null
      };
    }
    return providerRec.keys[masked];
  }

  recordEvent({
    providerId = "gemini",
    modelId = "",
    apiKey = "",
    success = true,
    is429 = false,
    imagesCount = 0,
    inputTokens = 0,
    outputTokens = 0,
    quotaSnapshot = null,
    keyStatus = null
  }) {
    const prov = this._ensureProvider(providerId);
    const keyRec = apiKey ? this._ensureKey(prov, apiKey) : null;
    const nowTs = this._now();

    const inTok = Math.max(0, Math.round(Number(inputTokens) || 0));
    const outTok = Math.max(0, Math.round(Number(outputTokens) || 0));
    const totTok = inTok + outTok;
    const cost = estimateCostUsd(providerId, modelId, inTok, outTok);
    const imgs = Math.max(0, Math.round(Number(imagesCount) || 0));

    const applyTo = (bucket) => {
      bucket.requestsTotal += 1;
      if (success) bucket.requestsSuccess += 1;
      if (is429) bucket.requestsError429 += 1;
      bucket.imagesTranslated += imgs;
      bucket.inputTokens += inTok;
      bucket.outputTokens += outTok;
      bucket.totalTokens += totTok;
      bucket.estimatedCostUsd = Math.round((bucket.estimatedCostUsd + cost) * 1_000_000) / 1_000_000;
    };

    applyTo(prov.today);
    applyTo(prov.allTime);
    prov.lastUsedAt = nowTs;
    if (quotaSnapshot) prov.lastQuotaSnapshot = quotaSnapshot;

    if (keyRec) {
      applyTo(keyRec.today);
      applyTo(keyRec.allTime);
      keyRec.lastUsedAt = nowTs;
      if (quotaSnapshot) keyRec.lastQuotaSnapshot = quotaSnapshot;
      if (keyStatus) keyRec.lastStatus = keyStatus;
      else if (success) keyRec.lastStatus = "healthy";
      else if (is429) keyRec.lastStatus = "cooldown";
    }

    return this.getSnapshot();
  }

  setQuotaSnapshot(providerId, apiKey, snapshot, status = null) {
    const prov = this._ensureProvider(providerId);
    prov.lastQuotaSnapshot = snapshot;
    if (apiKey) {
      const keyRec = this._ensureKey(prov, apiKey);
      keyRec.lastQuotaSnapshot = snapshot;
      if (status) keyRec.lastStatus = status;
    }
    return this.getSnapshot();
  }

  resetToday(providerId = null) {
    this._ensureMidnightReset();
    if (providerId) {
      const prov = this._state.providers[String(providerId).toLowerCase()];
      if (prov) {
        prov.today = createEmptyCounters();
        for (const k of Object.values(prov.keys || {})) k.today = createEmptyCounters();
      }
    } else {
      for (const prov of Object.values(this._state.providers)) {
        prov.today = createEmptyCounters();
        for (const k of Object.values(prov.keys || {})) k.today = createEmptyCounters();
      }
    }
    return this.getSnapshot();
  }

  getProviderStats(providerId) {
    const prov = this._ensureProvider(providerId);
    return structuredClone(prov);
  }

  getSnapshot() {
    this._ensureMidnightReset();
    return structuredClone(this._state);
  }
}

export async function loadUsageState() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return new AiUsageTracker().getSnapshot();
  }
  const stored = await chrome.storage.local.get(USAGE_STORAGE_KEY);
  return new AiUsageTracker(stored?.[USAGE_STORAGE_KEY] || null).getSnapshot();
}

export async function saveUsageState(snapshot) {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return;
  await chrome.storage.local.set({ [USAGE_STORAGE_KEY]: snapshot }).catch(() => {});
}
