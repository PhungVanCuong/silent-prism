/**
 * Multi-Provider AI Registry (`aiProvidersRegistry.js`) — Single Source of Truth powered by `aiModelsCatalog.js`
 * Complete metadata for 18 AI platforms: Free vs Paid tiers, compact non-overflow badges (`FREE` / `MIX` / `PAID`),
 * recommended models, key-prefix auto-detector (`autoDetectKeyProvider`), smart sorting & filtering.
 */

import {
  PRICING_TIERS,
  AI_MODELS_CATALOG,
  getRecommendedModelForProvider
} from "./aiModelsCatalog.js";

export { PRICING_TIERS, getRecommendedModelForProvider };

export const AI_PROVIDERS = AI_MODELS_CATALOG;

export const AI_PROVIDERS_MAP = Object.freeze(
  Object.fromEntries(AI_PROVIDERS.map((p) => [p.id, p]))
);

export const DEFAULT_FALLBACK_ORDER = [
  "gemini",
  "groq",
  "openrouter",
  "github",
  "mistral",
  "qwen",
  "together",
  "siliconflow",
  "zhipu",
  "cohere",
  "openai",
  "anthropic",
  "grok",
  "fireworks",
  "ollama",
  "custom"
];

export function getProviderById(providerId) {
  return AI_PROVIDERS_MAP[String(providerId || "gemini").toLowerCase()] || AI_PROVIDERS_MAP.gemini;
}

/**
 * Automatically detects the AI provider from an API key prefix & optional Custom Base URL.
 * Supports 100% of major formats AND third-party bought proxy keys!
 */
export function autoDetectKeyProvider(apiKey, customBaseUrl = "") {
  const key = String(apiKey || "").trim();
  const base = String(customBaseUrl || "").trim().toLowerCase();

  // 1. Explicit custom Base URL takes priority for Local/Proxy routing
  if (base) {
    if (/localhost|127\.0\.0\.1|192\.168\.|10\.\d+\./.test(base)) {
      return { providerId: "ollama", confidence: "high", reason: "Localhost Ollama/LM Studio URL", ambiguousCandidates: [] };
    }
    if (base.includes("generativelanguage.googleapis.com")) {
      return { providerId: "gemini", confidence: "high", reason: "Google Gemini endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("api.groq.com")) {
      return { providerId: "groq", confidence: "high", reason: "Groq endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("openrouter.ai")) {
      return { providerId: "openrouter", confidence: "high", reason: "OpenRouter endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("api.deepseek.com")) {
      return { providerId: "deepseek", confidence: "high", reason: "DeepSeek endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("api.anthropic.com")) {
      return { providerId: "anthropic", confidence: "high", reason: "Anthropic endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("api.x.ai")) {
      return { providerId: "grok", confidence: "high", reason: "xAI Grok endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("api.mistral.ai")) {
      return { providerId: "mistral", confidence: "high", reason: "Mistral endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("dashscope")) {
      return { providerId: "qwen", confidence: "high", reason: "Alibaba Qwen endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("siliconflow")) {
      return { providerId: "siliconflow", confidence: "high", reason: "SiliconFlow endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("bigmodel.cn")) {
      return { providerId: "zhipu", confidence: "high", reason: "Zhipu GLM endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("api.cohere")) {
      return { providerId: "cohere", confidence: "high", reason: "Cohere endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("api.perplexity.ai")) {
      return { providerId: "perplexity", confidence: "high", reason: "Perplexity endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("api.together.xyz")) {
      return { providerId: "together", confidence: "high", reason: "Together AI endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("api.fireworks.ai")) {
      return { providerId: "fireworks", confidence: "high", reason: "Fireworks AI endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("models.inference.ai.azure.com")) {
      return { providerId: "github", confidence: "high", reason: "GitHub Models endpoint", ambiguousCandidates: [] };
    }
    if (base.includes("api.openai.com")) {
      return { providerId: "openai", confidence: "high", reason: "OpenAI endpoint", ambiguousCandidates: [] };
    }
    return { providerId: "custom", confidence: "high", reason: "Custom Base URL / Key mua ngoài (Proxy)", ambiguousCandidates: [] };
  }

  // 2. Prefix-based deterministic detection (no custom Base URL)
  if (/^(?:AQ\.|AIza)/i.test(key)) {
    return { providerId: "gemini", confidence: "high", reason: "Tiền tố Google Gemini (AQ. / AIza)", ambiguousCandidates: [] };
  }
  if (/^gsk_/i.test(key)) {
    return { providerId: "groq", confidence: "high", reason: "Tiền tố Groq (gsk_)", ambiguousCandidates: [] };
  }
  if (/^sk-or-(?:v1-)?/i.test(key)) {
    return { providerId: "openrouter", confidence: "high", reason: "Tiền tố OpenRouter (sk-or-v1-)", ambiguousCandidates: [] };
  }
  if (/^sk-ant-/i.test(key)) {
    return { providerId: "anthropic", confidence: "high", reason: "Tiền tố Claude Anthropic (sk-ant-)", ambiguousCandidates: [] };
  }
  if (/^xai-/i.test(key)) {
    return { providerId: "grok", confidence: "high", reason: "Tiền tố Grok xAI (xai-)", ambiguousCandidates: [] };
  }
  if (/^pplx-/i.test(key)) {
    return { providerId: "perplexity", confidence: "high", reason: "Tiền tố Perplexity (pplx-)", ambiguousCandidates: [] };
  }
  if (/^(?:ghp_|github_pat_)/i.test(key)) {
    return { providerId: "github", confidence: "high", reason: "Tiền tố GitHub Models Token (ghp_ / github_pat_)", ambiguousCandidates: [] };
  }
  if (/^fw_/i.test(key)) {
    return { providerId: "fireworks", confidence: "high", reason: "Tiền tố Fireworks AI (fw_)", ambiguousCandidates: [] };
  }
  if (/^[a-f0-9]{24,}\.[A-Za-z0-9_-]{8,}$/i.test(key)) {
    return { providerId: "zhipu", confidence: "high", reason: "Định dạng Zhipu GLM (<id>.<secret>)", ambiguousCandidates: [] };
  }
  if (/^sk-(?:proj|svcacct|admin)-/i.test(key)) {
    return { providerId: "openai", confidence: "high", reason: "Tiền tố ChatGPT OpenAI (sk-proj-)", ambiguousCandidates: [] };
  }
  if (/^sk-/i.test(key)) {
    return {
      providerId: "openai",
      confidence: "medium",
      reason: "Tiền tố sk- (ChatGPT / DeepSeek / Qwen / SiliconFlow / Proxy)",
      ambiguousCandidates: ["openai", "deepseek", "siliconflow", "qwen", "together"]
    };
  }
  if (/^tgp_v1_/i.test(key)) {
    return { providerId: "together", confidence: "high", reason: "Tiền tố Together AI (tgp_v1_)", ambiguousCandidates: [] };
  }
  if (/^[A-Za-z0-9]{32}$/.test(key)) {
    return {
      providerId: "mistral",
      confidence: "medium",
      reason: "Chuỗi 32 ký tự (Mistral AI / Cohere)",
      ambiguousCandidates: ["mistral", "cohere"]
    };
  }
  return {
    providerId: "custom",
    confidence: "low",
    reason: "Chưa nhận diện tiền tố — chọn hãng AI hoặc nhập Base URL",
    ambiguousCandidates: ["gemini", "openai", "groq", "openrouter"]
  };
}

export function getModelInfo(providerId, modelId) {
  const provider = getProviderById(providerId);
  const clean = String(modelId || "").trim();
  const found = (provider.models || []).find((m) => m.id === clean);
  if (found) return found;
  const looksFree =
    provider.pricingTier === PRICING_TIERS.FREE ||
    clean.endsWith(":free") ||
    /vision-free|4v-flash/i.test(clean);
  return {
    id: clean || provider.defaultModel,
    label: clean || provider.defaultModel,
    shortLabel: clean || provider.defaultModel,
    recommended: false,
    speed: "Nhanh",
    advice: provider.pricingDesc,
    free: looksFree,
    vision: provider.supportsVision,
    inputPer1M: looksFree ? 0 : 0.5,
    outputPer1M: looksFree ? 0 : 1.5
  };
}

export function filterProvidersByTier(filter = "all", providerConfigs = {}, universalKeys = [], searchQuery = "") {
  const q = String(searchQuery || "").trim().toLowerCase();
  const keyCountMap = new Map();
  for (const k of universalKeys || []) {
    if (!k) continue;
    const pid = String(k.providerId || "").toLowerCase();
    if (String(k.apiKey || "").trim() || pid === "ollama" || pid === "custom") {
      keyCountMap.set(pid, (keyCountMap.get(pid) || 0) + 1);
    }
  }

  const hasConfiguredKey = (p) => {
    if ((keyCountMap.get(p.id) || 0) > 0) return true;
    const cfg = providerConfigs?.[p.id];
    return Boolean(cfg && Array.isArray(cfg.apiKeys) && cfg.apiKeys.some((k) => String(k || "").trim()));
  };

  const filtered = AI_PROVIDERS.filter((p) => {
    if (filter === "free") {
      if (!(p.pricingTier === PRICING_TIERS.FREE || p.pricingTier === PRICING_TIERS.FREEMIUM)) return false;
    } else if (filter === "paid") {
      if (p.pricingTier !== PRICING_TIERS.PAID) return false;
    } else if (filter === "configured" || filter === "pooled") {
      if (!hasConfiguredKey(p)) return false;
    } else if (filter === "vision") {
      if (!p.supportsVision) return false;
    } else if (filter === "twostep") {
      if (!p.hybridTwoStep) return false;
    }

    if (q) {
      const modelMatch = (p.models || []).some(
        (m) => m.id.toLowerCase().includes(q) || (m.label || "").toLowerCase().includes(q)
      );
      const textMatch =
        p.name.toLowerCase().includes(q) ||
        p.shortName.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q);
      if (!modelMatch && !textMatch) return false;
    }
    return true;
  });

  // Smart default sort: configured providers first, then top recommended Free providers, then catalog order!
  filtered.sort((a, b) => {
    const aHas = hasConfiguredKey(a) ? 0 : 1;
    const bHas = hasConfiguredKey(b) ? 0 : 1;
    if (aHas !== bHas) return aHas - bHas;
    return (a.recommendedOrder || 99) - (b.recommendedOrder || 99);
  });

  return filtered;
}
