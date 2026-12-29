/**
 * Multi-Provider AI Registry (`aiProvidersRegistry.js`) — 18+ Chat AI Platforms
 * Complete metadata: Free vs Paid tier badges, Vietnamese explanation, Vision vs 2-Step support,
 * direct API Key signup links (`keyUrl`), Billing/Usage dashboard links (`usageUrl`),
 * key-prefix auto-detector (`autoDetectKeyProvider`), and reference per-1M token pricing.
 */

export const PRICING_TIERS = Object.freeze({
  FREE: "free",
  FREEMIUM: "freemium",
  PAID: "paid"
});

export const AI_PROVIDERS = [
  {
    id: "gemini",
    name: "Google Gemini",
    shortName: "Gemini",
    pricingTier: PRICING_TIERS.FREE,
    pricingBadge: "🆓 MIỄN PHÍ",
    pricingDesc: "Gói Free theo phút/ngày không cần thẻ • Có gói trả phí",
    adapter: "gemini",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/models",
    keyUrl: "https://aistudio.google.com/app/api-keys",
    usageUrl: "https://aistudio.google.com/usage",
    liveQuotaType: "gemini",
    defaultModel: "gemini-3.5-flash-lite",
    models: [
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite (Mặc định · Siêu tốc)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 },
      { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash (Chất lượng cao)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 },
      { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash Lite (Dự phòng)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 }
    ]
  },
  {
    id: "groq",
    name: "Groq",
    shortName: "Groq",
    pricingTier: PRICING_TIERS.FREE,
    pricingBadge: "🆓 MIỄN PHÍ",
    pricingDesc: "Gói Free siêu tốc có giới hạn phút/ngày không cần thẻ",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    usageUrl: "https://console.groq.com/dashboard/usage",
    liveQuotaType: "headers",
    defaultModel: "meta-llama/llama-4-scout-17b-16e-instruct",
    models: [
      { id: "meta-llama/llama-4-scout-17b-16e-instruct", label: "Llama 4 Scout 17B Vision (Free)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 },
      { id: "meta-llama/llama-4-maverick-17b-128e-instruct", label: "Llama 4 Maverick 17B Vision (Free)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 }
    ]
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    shortName: "OpenRouter",
    pricingTier: PRICING_TIERS.FREEMIUM,
    pricingBadge: "🆓 CÓ MODEL FREE / 💳 TRẢ PHÍ",
    pricingDesc: "Nhiều model đuôi :free miễn phí 100% + hỗ trợ check số dư trực tiếp",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/keys",
    usageUrl: "https://openrouter.ai/activity",
    creditsUrl: "https://openrouter.ai/credits",
    liveQuotaType: "openrouter",
    defaultModel: "qwen/qwen2.5-vl-72b-instruct:free",
    models: [
      { id: "qwen/qwen2.5-vl-72b-instruct:free", label: "Qwen 2.5 VL 72B (:free · 0đ)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 },
      { id: "meta-llama/llama-4-maverick:free", label: "Llama 4 Maverick (:free · 0đ)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 },
      { id: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash (Trả phí)", free: false, vision: true, inputPer1M: 0.15, outputPer1M: 0.60 },
      { id: "openai/gpt-4o-mini", label: "GPT-4o Mini (Trả phí)", free: false, vision: true, inputPer1M: 0.15, outputPer1M: 0.60 }
    ]
  },
  {
    id: "github",
    name: "GitHub Models",
    shortName: "GitHub",
    pricingTier: PRICING_TIERS.FREE,
    pricingBadge: "🆓 MIỄN PHÍ",
    pricingDesc: "Dùng GitHub Personal Access Token miễn phí, giới hạn lượt/ngày",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://models.inference.ai.azure.com",
    keyUrl: "https://github.com/settings/tokens",
    usageUrl: "https://github.com/marketplace/models",
    liveQuotaType: "headers",
    defaultModel: "gpt-4o-mini",
    models: [
      { id: "gpt-4o-mini", label: "GPT-4o Mini (Free GitHub)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 },
      { id: "gpt-4o", label: "GPT-4o Vision (Free GitHub)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 },
      { id: "Llama-3.2-90B-Vision-Instruct", label: "Llama 3.2 90B Vision (Free)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 }
    ]
  },
  {
    id: "zhipu",
    name: "Zhipu GLM (BigModel)",
    shortName: "Zhipu GLM",
    pricingTier: PRICING_TIERS.FREEMIUM,
    pricingBadge: "🆓 GLM-4V-FLASH FREE / 💳 TRẢ PHÍ",
    pricingDesc: "Model GLM-4V-Flash Vision miễn phí 100%, đọc chữ Hoa/Nhật/Hàn cực chuẩn",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    keyUrl: "https://open.bigmodel.cn/usercenter/apikeys",
    usageUrl: "https://open.bigmodel.cn/finance/overview",
    liveQuotaType: "headers",
    defaultModel: "glm-4v-flash",
    models: [
      { id: "glm-4v-flash", label: "GLM-4V-Flash Vision (🆓 Miễn phí 0đ)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 },
      { id: "glm-4v-plus", label: "GLM-4V-Plus Vision", free: false, vision: true, inputPer1M: 0.7, outputPer1M: 0.7 }
    ]
  },
  {
    id: "siliconflow",
    name: "SiliconFlow",
    shortName: "SiliconFlow",
    pricingTier: PRICING_TIERS.FREEMIUM,
    pricingBadge: "🆓 CÓ MODEL FREE / 💳 TRẢ PHÍ",
    pricingDesc: "Tặng credit miễn phí + nhiều model Qwen2.5-VL / DeepSeek giá siêu rẻ",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.siliconflow.cn/v1",
    keyUrl: "https://cloud.siliconflow.cn/account/ak",
    usageUrl: "https://cloud.siliconflow.cn/expensebill",
    liveQuotaType: "headers",
    defaultModel: "Qwen/Qwen2.5-VL-72B-Instruct",
    models: [
      { id: "Qwen/Qwen2.5-VL-72B-Instruct", label: "Qwen 2.5 VL 72B Vision", free: false, vision: true, inputPer1M: 0.55, outputPer1M: 0.55 },
      { id: "Pro/Qwen/Qwen2.5-VL-7B-Instruct", label: "Qwen 2.5 VL 7B (Nhanh · Rẻ)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 }
    ]
  },
  {
    id: "mistral",
    name: "Mistral AI",
    shortName: "Mistral",
    pricingTier: PRICING_TIERS.FREEMIUM,
    pricingBadge: "🆓 CÓ GÓI FREE / 💳 TRẢ PHÍ",
    pricingDesc: "Gói Experiment miễn phí có giới hạn tốc độ RPM",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.mistral.ai/v1",
    keyUrl: "https://console.mistral.ai/api-keys",
    usageUrl: "https://console.mistral.ai/usage",
    liveQuotaType: "headers",
    defaultModel: "pixtral-12b-2409",
    models: [
      { id: "pixtral-12b-2409", label: "Pixtral 12B Vision (Free tier)", free: true, vision: true, inputPer1M: 0.15, outputPer1M: 0.15 },
      { id: "pixtral-large-latest", label: "Pixtral Large Vision", free: false, vision: true, inputPer1M: 2.0, outputPer1M: 6.0 },
      { id: "mistral-small-latest", label: "Mistral Small Latest", free: true, vision: true, inputPer1M: 0.1, outputPer1M: 0.3 }
    ]
  },
  {
    id: "qwen",
    name: "Qwen (Alibaba Model Studio)",
    shortName: "Qwen",
    pricingTier: PRICING_TIERS.FREEMIUM,
    pricingBadge: "🆓 CÓ GÓI FREE / 💳 TRẢ PHÍ",
    pricingDesc: "Có Free Quota cho tài khoản mới, cực mạnh truyện Trung (Manhua)",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    keyUrl: "https://modelstudio.console.alibabacloud.com/?tab=playground#/api-key",
    usageUrl: "https://modelstudio.console.alibabacloud.com/?tab=dashboard#/usage",
    liveQuotaType: "headers",
    defaultModel: "qwen2.5-vl-72b-instruct",
    models: [
      { id: "qwen2.5-vl-72b-instruct", label: "Qwen 2.5 VL 72B (Cực chuẩn OCR Hoa/Nhật/Hàn)", free: false, vision: true, inputPer1M: 0.4, outputPer1M: 1.2 },
      { id: "qwen-vl-max", label: "Qwen VL Max", free: false, vision: true, inputPer1M: 0.8, outputPer1M: 2.4 },
      { id: "qwen-vl-plus", label: "Qwen VL Plus (Giá rẻ)", free: false, vision: true, inputPer1M: 0.2, outputPer1M: 0.6 }
    ]
  },
  {
    id: "together",
    name: "Together AI",
    shortName: "Together",
    pricingTier: PRICING_TIERS.FREEMIUM,
    pricingBadge: "🆓 CÓ MODEL FREE / 💳 TRẢ PHÍ",
    pricingDesc: "Có model Vision Free & credit dùng thử ban đầu",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.together.xyz/v1",
    keyUrl: "https://api.together.xyz/settings/api-keys",
    usageUrl: "https://api.together.xyz/settings/billing",
    liveQuotaType: "headers",
    defaultModel: "meta-llama/Llama-Vision-Free",
    models: [
      { id: "meta-llama/Llama-Vision-Free", label: "Llama Vision Free (0đ)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 },
      { id: "Qwen/Qwen2.5-VL-72B-Instruct", label: "Qwen 2.5 VL 72B Instruct", free: false, vision: true, inputPer1M: 1.2, outputPer1M: 1.2 }
    ]
  },
  {
    id: "cohere",
    name: "Cohere (Aya Vision)",
    shortName: "Cohere",
    pricingTier: PRICING_TIERS.FREEMIUM,
    pricingBadge: "🆓 TRIAL FREE / 💳 TRẢ PHÍ",
    pricingDesc: "Gói Trial Key miễn phí (giới hạn RPM), hỗ trợ Aya Vision đa ngôn ngữ",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.cohere.ai/compatibility/v1",
    keyUrl: "https://dashboard.cohere.com/api-keys",
    usageUrl: "https://dashboard.cohere.com/billing",
    liveQuotaType: "headers",
    defaultModel: "c4ai-aya-vision-8b",
    models: [
      { id: "c4ai-aya-vision-8b", label: "Aya Vision 8B (Trial Free · Đa ngôn ngữ)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 },
      { id: "c4ai-aya-vision-32b", label: "Aya Vision 32B", free: false, vision: true, inputPer1M: 0.5, outputPer1M: 1.5 }
    ]
  },
  {
    id: "openai",
    name: "ChatGPT (OpenAI)",
    shortName: "ChatGPT",
    pricingTier: PRICING_TIERS.PAID,
    pricingBadge: "💳 TRẢ PHÍ",
    pricingDesc: "Bắt buộc nạp credit / gắn thẻ thanh toán trên OpenAI Platform",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.openai.com/v1",
    keyUrl: "https://platform.openai.com/api-keys",
    usageUrl: "https://platform.openai.com/usage",
    billingUrl: "https://platform.openai.com/settings/organization/billing/overview",
    liveQuotaType: "headers",
    defaultModel: "gpt-4.1-mini",
    models: [
      { id: "gpt-4.1-mini", label: "GPT-4.1 Mini (Nhanh · Tối ưu giá)", free: false, vision: true, inputPer1M: 0.4, outputPer1M: 1.6 },
      { id: "gpt-4.1-nano", label: "GPT-4.1 Nano (Siêu rẻ)", free: false, vision: true, inputPer1M: 0.1, outputPer1M: 0.4 },
      { id: "gpt-4o-mini", label: "GPT-4o Mini", free: false, vision: true, inputPer1M: 0.15, outputPer1M: 0.6 },
      { id: "gpt-4o", label: "GPT-4o (Chất lượng cao)", free: false, vision: true, inputPer1M: 2.5, outputPer1M: 10.0 }
    ]
  },
  {
    id: "anthropic",
    name: "Claude (Anthropic)",
    shortName: "Claude",
    pricingTier: PRICING_TIERS.PAID,
    pricingBadge: "💳 TRẢ PHÍ",
    pricingDesc: "Bắt buộc nạp credit • Dịch văn phong truyện cực tự nhiên",
    adapter: "anthropic",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.anthropic.com/v1",
    keyUrl: "https://console.anthropic.com/settings/keys",
    usageUrl: "https://console.anthropic.com/settings/usage",
    billingUrl: "https://console.anthropic.com/settings/billing",
    liveQuotaType: "headers",
    defaultModel: "claude-3-5-haiku-latest",
    models: [
      { id: "claude-3-5-haiku-latest", label: "Claude 3.5 Haiku (Nhanh · Tiết kiệm)", free: false, vision: true, inputPer1M: 0.8, outputPer1M: 4.0 },
      { id: "claude-sonnet-4-20250514", label: "Claude Sonnet 4 (Văn phong đỉnh)", free: false, vision: true, inputPer1M: 3.0, outputPer1M: 15.0 },
      { id: "claude-3-7-sonnet-latest", label: "Claude 3.7 Sonnet", free: false, vision: true, inputPer1M: 3.0, outputPer1M: 15.0 }
    ]
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    shortName: "DeepSeek",
    pricingTier: PRICING_TIERS.PAID,
    pricingBadge: "💳 TRẢ PHÍ",
    pricingDesc: "Nạp credit giá siêu rẻ • Dịch 2 bước (OCR Vision → DeepSeek chuẩn cổ trang/Manhua)",
    adapter: "openai",
    supportsVision: false,
    hybridTwoStep: true,
    baseUrl: "https://api.deepseek.com/v1",
    balanceUrl: "https://api.deepseek.com/user/balance",
    keyUrl: "https://platform.deepseek.com/api_keys",
    usageUrl: "https://platform.deepseek.com/usage",
    liveQuotaType: "deepseek",
    defaultModel: "deepseek-chat",
    models: [
      { id: "deepseek-chat", label: "DeepSeek Chat V3 (📝 Dịch 2 bước · Siêu mượt Hán-Việt)", free: false, vision: false, inputPer1M: 0.27, outputPer1M: 1.1 },
      { id: "deepseek-reasoner", label: "DeepSeek Reasoner R1 (📝 Dịch 2 bước)", free: false, vision: false, inputPer1M: 0.55, outputPer1M: 2.19 }
    ]
  },
  {
    id: "grok",
    name: "Grok (xAI)",
    shortName: "Grok",
    pricingTier: PRICING_TIERS.PAID,
    pricingBadge: "💳 TRẢ PHÍ",
    pricingDesc: "Bắt buộc nạp credit trên xAI Console",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.x.ai/v1",
    keyUrl: "https://console.x.ai/",
    usageUrl: "https://console.x.ai/team/default/billing/usage",
    liveQuotaType: "headers",
    defaultModel: "grok-2-vision-latest",
    models: [
      { id: "grok-2-vision-latest", label: "Grok 2 Vision Latest", free: false, vision: true, inputPer1M: 2.0, outputPer1M: 10.0 },
      { id: "grok-4", label: "Grok 4", free: false, vision: true, inputPer1M: 3.0, outputPer1M: 15.0 },
      { id: "grok-3-mini", label: "Grok 3 Mini", free: false, vision: false, inputPer1M: 0.3, outputPer1M: 0.5 }
    ]
  },
  {
    id: "perplexity",
    name: "Perplexity",
    shortName: "Perplexity",
    pricingTier: PRICING_TIERS.PAID,
    pricingBadge: "💳 TRẢ PHÍ",
    pricingDesc: "Nạp credit API hoặc kèm credit gói Pro • Dịch 2 bước (Vision OCR → Sonar)",
    adapter: "openai",
    supportsVision: false,
    hybridTwoStep: true,
    baseUrl: "https://api.perplexity.ai",
    keyUrl: "https://www.perplexity.ai/settings/api",
    usageUrl: "https://www.perplexity.ai/settings/api",
    liveQuotaType: "headers",
    defaultModel: "sonar",
    models: [
      { id: "sonar", label: "Sonar (📝 Dịch 2 bước)", free: false, vision: false, inputPer1M: 1.0, outputPer1M: 1.0 },
      { id: "sonar-pro", label: "Sonar Pro (📝 Dịch 2 bước)", free: false, vision: false, inputPer1M: 3.0, outputPer1M: 15.0 }
    ]
  },
  {
    id: "fireworks",
    name: "Fireworks AI",
    shortName: "Fireworks",
    pricingTier: PRICING_TIERS.PAID,
    pricingBadge: "💳 TRẢ PHÍ",
    pricingDesc: "Có credit dùng thử ban đầu, sau đó tính phí theo token",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.fireworks.ai/inference/v1",
    keyUrl: "https://fireworks.ai/account/api-keys",
    usageUrl: "https://fireworks.ai/account/billing",
    liveQuotaType: "headers",
    defaultModel: "accounts/fireworks/models/qwen2p5-vl-32b-instruct",
    models: [
      { id: "accounts/fireworks/models/qwen2p5-vl-32b-instruct", label: "Qwen 2.5 VL 32B Vision", free: false, vision: true, inputPer1M: 0.9, outputPer1M: 0.9 },
      { id: "accounts/fireworks/models/llama4-scout-instruct-basic", label: "Llama 4 Scout Vision", free: false, vision: true, inputPer1M: 0.15, outputPer1M: 0.6 }
    ]
  },
  {
    id: "ollama",
    name: "Ollama / LM Studio (Local)",
    shortName: "Ollama",
    pricingTier: PRICING_TIERS.FREE,
    pricingBadge: "🆓 MIỄN PHÍ 100% (OFFLINE)",
    pricingDesc: "Chạy model Vision cục bộ trên máy tính không tốn xu nào, không giới hạn lượt",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "http://localhost:11434/v1",
    keyUrl: "https://ollama.com/",
    usageUrl: "https://ollama.com/library",
    liveQuotaType: "headers",
    defaultModel: "qwen2.5vl:7b",
    models: [
      { id: "qwen2.5vl:7b", label: "Ollama Qwen2.5-VL 7B (Local Free)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 },
      { id: "llama3.2-vision:11b", label: "Ollama Llama 3.2 Vision 11B (Local Free)", free: true, vision: true, inputPer1M: 0, outputPer1M: 0 }
    ]
  },
  {
    id: "custom",
    name: "Custom / Key Mua Ngoài (Proxy)",
    shortName: "Proxy/Custom",
    pricingTier: PRICING_TIERS.FREEMIUM,
    pricingBadge: "⚙ KEY MUA NGOÀI / PROXY",
    pricingDesc: "Hỗ trợ mọi Key mua ngoài OneAPI / NewAPI / OpenAI / Gemini / Claude Proxy + kiểm tra số dư",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.openai.com/v1",
    keyUrl: "https://openrouter.ai/keys",
    usageUrl: "https://openrouter.ai/activity",
    liveQuotaType: "proxy",
    defaultModel: "gpt-4o-mini",
    models: [
      { id: "gpt-4o-mini", label: "GPT-4o Mini (Proxy)", free: false, vision: true, inputPer1M: 0.15, outputPer1M: 0.6 },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash (Proxy)", free: false, vision: true, inputPer1M: 0.15, outputPer1M: 0.6 },
      { id: "claude-3-5-haiku-latest", label: "Claude 3.5 Haiku (Proxy)", free: false, vision: true, inputPer1M: 0.8, outputPer1M: 4.0 }
    ]
  }
];

export const AI_PROVIDERS_MAP = Object.freeze(
  Object.fromEntries(AI_PROVIDERS.map((p) => [p.id, p]))
);

export const DEFAULT_FALLBACK_ORDER = [
  "gemini",
  "groq",
  "openrouter",
  "github",
  "zhipu",
  "siliconflow",
  "mistral",
  "qwen",
  "together",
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
    // Any other custom URL -> Third-Party Proxy / Key mua ngoài!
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
    free: looksFree,
    vision: provider.supportsVision,
    inputPer1M: looksFree ? 0 : 0.5,
    outputPer1M: looksFree ? 0 : 1.5
  };
}

export function filterProvidersByTier(filter = "all", providerConfigs = {}, universalKeys = []) {
  const activePoolSet = new Set(
    (universalKeys || [])
      .filter((k) => k && k.enabled !== false && String(k.apiKey || "").trim())
      .map((k) => String(k.providerId || "").toLowerCase())
  );
  return AI_PROVIDERS.filter((p) => {
    if (filter === "free") return p.pricingTier === PRICING_TIERS.FREE || p.pricingTier === PRICING_TIERS.FREEMIUM;
    if (filter === "paid") return p.pricingTier === PRICING_TIERS.PAID;
    if (filter === "configured" || filter === "pooled") {
      if (activePoolSet.has(p.id)) return true;
      const cfg = providerConfigs?.[p.id];
      return Boolean(cfg && Array.isArray(cfg.apiKeys) && cfg.apiKeys.some((k) => String(k || "").trim()));
    }
    return true;
  });
}
