/**
 * Complete Multi-AI Models Catalog & Smart 1-Click Presets (`aiModelsCatalog.js`)
 * Single Source of Truth shared across `./wipe-AI-free-extension` (PC) and `./android-app` (APK).
 *
 * Every provider includes:
 *  - Explicit tier (`free` | `freemium` | `paid`), ultra-short pill (`FREE` | `MIX` | `PAID`) that NEVER overflows
 *  - Complete curated model list with `recommended: true` default, grouped badges & 1-line Vietnamese advice
 *  - Direct `keyUrl` (Get API Key) & `usageUrl` (Check Usage / Balance)
 *  - Smart 1-Click Presets (`free_turbo`, `token_saver`, `manhua_ancient`, `max_quality`, `local_proxy`)
 */

export const PRICING_TIERS = Object.freeze({
  FREE: "free",
  FREEMIUM: "freemium",
  PAID: "paid"
});

export const MODEL_GROUPS = Object.freeze([
  { id: "recommended", label: "⭐ Đề xuất dịch truyện" },
  { id: "free", label: "🆓 Model Miễn phí" },
  { id: "vision_fast", label: "👁 Vision tốc độ cao" },
  { id: "vision_hq", label: "🧠 Vision chất lượng cao" },
  { id: "text_2step", label: "📝 Chuyên Text 2-Step" }
]);

export const AI_MODELS_CATALOG = [
  {
    id: "gemini",
    name: "Google Gemini",
    shortName: "Gemini",
    recommendedOrder: 1,
    pricingTier: PRICING_TIERS.FREE,
    shortBadge: "FREE",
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
      {
        id: "gemini-3.5-flash-lite",
        label: "Gemini 3.5 Flash Lite (⭐ Đề xuất • ⚡ Siêu tốc • 🆓 Free)",
        shortLabel: "⭐ 3.5 Flash Lite",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "⚡ Siêu tốc", "🆓 Free", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "Dịch mọi loại Manga / Manhwa / Webtoon siêu tốc miễn phí",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "gemini-2.5-flash-lite",
        label: "Gemini 2.5 Flash Lite (⚡ Nhanh • 🆓 Free • 👁 Vision)",
        shortLabel: "⚡ 2.5 Flash Lite",
        recommended: false,
        group: "free",
        tags: ["⚡ Nhanh", "🆓 Free", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "Model dự phòng tốc độ cao khi 3.5 chạm RPM",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "gemini-2.5-flash",
        label: "Gemini 2.5 Flash (🧠 Cân bằng • 👁 Vision)",
        shortLabel: "🧠 2.5 Flash",
        recommended: false,
        group: "vision_fast",
        tags: ["🧠 Cân bằng", "👁 Vision"],
        speed: "Nhanh",
        advice: "Cân bằng tốt giữa tọa độ bóng thoại và ngữ cảnh truyện",
        free: true,
        vision: true,
        inputPer1M: 0.15,
        outputPer1M: 0.6
      },
      {
        id: "gemini-2.5-pro",
        label: "Gemini 2.5 Pro (💎 Chất lượng cao • 👁 Vision)",
        shortLabel: "💎 2.5 Pro",
        recommended: false,
        group: "vision_hq",
        tags: ["💎 Chất lượng cao", "👁 Vision"],
        speed: "Trung bình",
        advice: "Dịch văn phong sâu sắc cho truyện nhiều thoại phức tạp",
        free: false,
        vision: true,
        inputPer1M: 1.25,
        outputPer1M: 10.0
      },
      {
        id: "gemini-2.0-flash",
        label: "Gemini 2.0 Flash (Dự phòng • 👁 Vision)",
        shortLabel: "2.0 Flash",
        recommended: false,
        group: "vision_fast",
        tags: ["Dự phòng", "👁 Vision"],
        speed: "Nhanh",
        advice: "Model dự phòng ổn định cho tài khoản cũ",
        free: true,
        vision: true,
        inputPer1M: 0.1,
        outputPer1M: 0.4
      }
    ]
  },
  {
    id: "groq",
    name: "Groq",
    shortName: "Groq",
    recommendedOrder: 2,
    pricingTier: PRICING_TIERS.FREE,
    shortBadge: "FREE",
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
      {
        id: "meta-llama/llama-4-scout-17b-16e-instruct",
        label: "Llama 4 Scout 17B Vision (⭐ Đề xuất • ⚡ Siêu tốc • 🆓 Free)",
        shortLabel: "⭐ Llama 4 Scout",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "⚡ Siêu tốc", "🆓 Free", "👁 Vision"],
        speed: "Cực nhanh",
        advice: "Phản hồi siêu nhanh (~150ms), lý tưởng chạy song song cùng Gemini",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "meta-llama/llama-4-maverick-17b-128e-instruct",
        label: "Llama 4 Maverick 17B Vision (🧠 Chất lượng cao • 🆓 Free)",
        shortLabel: "🧠 Llama 4 Maverick",
        recommended: false,
        group: "vision_hq",
        tags: ["🧠 Chất lượng cao", "🆓 Free", "👁 Vision"],
        speed: "Nhanh",
        advice: "Hiểu thoại dài và ngữ cảnh truyện chính xác hơn Scout",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "llama-3.3-70b-versatile",
        label: "Llama 3.3 70B Versatile (📝 Text 2-Step • 🆓 Free)",
        shortLabel: "📝 Llama 3.3 70B",
        recommended: false,
        group: "text_2step",
        tags: ["📝 Dịch 2 bước", "🆓 Free"],
        speed: "Rất nhanh",
        advice: "Dịch lại thoại tiếng Việt cực mượt ở bước 2",
        free: true,
        vision: false,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "qwen/qwen3-32b",
        label: "Qwen 3 32B (📝 Text 2-Step • 🆓 Free)",
        shortLabel: "📝 Qwen 3 32B",
        recommended: false,
        group: "text_2step",
        tags: ["📝 Dịch 2 bước", "🆓 Free"],
        speed: "Nhanh",
        advice: "Mạnh dịch truyện Trung / Nhật sang tiếng Việt ở bước 2",
        free: true,
        vision: false,
        inputPer1M: 0,
        outputPer1M: 0
      }
    ]
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    shortName: "OpenRouter",
    recommendedOrder: 3,
    pricingTier: PRICING_TIERS.FREEMIUM,
    shortBadge: "MIX",
    pricingBadge: "🆓 MODEL FREE / 💳 TRẢ PHÍ",
    pricingDesc: "Nhiều model đuôi :free miễn phí 100% + kiểm tra số dư trực tiếp",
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
      {
        id: "qwen/qwen2.5-vl-72b-instruct:free",
        label: "Qwen 2.5 VL 72B :free (⭐ Đề xuất • 🆓 Free • 👁 Vision)",
        shortLabel: "⭐ Qwen2.5 VL :free",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "🆓 Free", "👁 Vision"],
        speed: "Nhanh",
        advice: "Model Vision 72B miễn phí mạnh nhất cho Nhật/Hàn/Trung/Anh",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "meta-llama/llama-4-maverick:free",
        label: "Llama 4 Maverick :free (⚡ Nhanh • 🆓 Free • 👁 Vision)",
        shortLabel: "⚡ Maverick :free",
        recommended: false,
        group: "free",
        tags: ["⚡ Nhanh", "🆓 Free", "👁 Vision"],
        speed: "Nhanh",
        advice: "Model Vision miễn phí dự phòng siêu ổn định",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "google/gemini-2.0-flash-exp:free",
        label: "Gemini 2.0 Flash Exp :free (🆓 Free • 👁 Vision)",
        shortLabel: "🆓 Gemini 2.0 :free",
        recommended: false,
        group: "free",
        tags: ["🆓 Free", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "Tọa độ khung thoại chính xác, miễn phí qua OpenRouter",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "mistralai/mistral-small-3.1-24b-instruct:free",
        label: "Mistral Small 3.1 24B :free (🆓 Free • 👁 Vision)",
        shortLabel: "🆓 Mistral 3.1 :free",
        recommended: false,
        group: "free",
        tags: ["🆓 Free", "👁 Vision"],
        speed: "Nhanh",
        advice: "Hỗ trợ tốt tiếng Anh / Pháp / Âu Mỹ miễn phí",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "google/gemini-2.5-flash",
        label: "Gemini 2.5 Flash (💳 Rẻ • 👁 Vision)",
        shortLabel: "💳 Gemini 2.5",
        recommended: false,
        group: "vision_fast",
        tags: ["💳 Trả phí", "⚡ Nhanh", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "Giá siêu rẻ, không giới hạn RPM khắt khe như gói Free",
        free: false,
        vision: true,
        inputPer1M: 0.15,
        outputPer1M: 0.6
      },
      {
        id: "openai/gpt-4.1-mini",
        label: "GPT-4.1 Mini (💳 Chuẩn • 👁 Vision)",
        shortLabel: "💳 GPT-4.1 Mini",
        recommended: false,
        group: "vision_fast",
        tags: ["💳 Trả phí", "👁 Vision"],
        speed: "Nhanh",
        advice: "Đọc chữ nhỏ và dịch tiếng Việt rất tự nhiên",
        free: false,
        vision: true,
        inputPer1M: 0.4,
        outputPer1M: 1.6
      },
      {
        id: "anthropic/claude-sonnet-4",
        label: "Claude Sonnet 4 (💎 Cao cấp • 👁 Vision)",
        shortLabel: "💎 Claude Sonnet 4",
        recommended: false,
        group: "vision_hq",
        tags: ["💳 Trả phí", "💎 Chất lượng cao", "👁 Vision"],
        speed: "Trung bình",
        advice: "Văn phong truyện tranh mượt bậc nhất",
        free: false,
        vision: true,
        inputPer1M: 3.0,
        outputPer1M: 15.0
      }
    ]
  },
  {
    id: "github",
    name: "GitHub Models",
    shortName: "GitHub",
    recommendedOrder: 4,
    pricingTier: PRICING_TIERS.FREE,
    shortBadge: "FREE",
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
      {
        id: "gpt-4o-mini",
        label: "GPT-4o Mini (⭐ Đề xuất • ⚡ Nhanh • 🆓 Free • 👁 Vision)",
        shortLabel: "⭐ GPT-4o Mini",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "⚡ Nhanh", "🆓 Free", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "Dùng GPT-4o Mini Vision miễn phí bằng GitHub Token",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "gpt-4o",
        label: "GPT-4o Vision (🧠 Xịn • 🆓 Free • 👁 Vision)",
        shortLabel: "🧠 GPT-4o",
        recommended: false,
        group: "vision_hq",
        tags: ["🧠 Chất lượng cao", "🆓 Free", "👁 Vision"],
        speed: "Nhanh",
        advice: "Chất lượng dịch cao nhất trong gói GitHub Models Free",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "Llama-3.2-90B-Vision-Instruct",
        label: "Llama 3.2 90B Vision (🆓 Free • 👁 Vision)",
        shortLabel: "🆓 Llama 3.2 90B",
        recommended: false,
        group: "free",
        tags: ["🆓 Free", "👁 Vision"],
        speed: "Trung bình",
        advice: "Model Vision 90B dự phòng miễn phí",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "Phi-4-multimodal-instruct",
        label: "Phi-4 Multimodal (⚡ Nhẹ • 🆓 Free • 👁 Vision)",
        shortLabel: "⚡ Phi-4 Vision",
        recommended: false,
        group: "free",
        tags: ["⚡ Siêu tốc", "🆓 Free", "👁 Vision"],
        speed: "Cực nhanh",
        advice: "Model nhẹ phản hồi nhanh cho truyện ít thoại",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      }
    ]
  },
  {
    id: "mistral",
    name: "Mistral AI",
    shortName: "Mistral",
    recommendedOrder: 5,
    pricingTier: PRICING_TIERS.FREEMIUM,
    shortBadge: "MIX",
    pricingBadge: "🆓 GÓI FREE / 💳 TRẢ PHÍ",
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
      {
        id: "pixtral-12b-2409",
        label: "Pixtral 12B Vision (⭐ Đề xuất • ⚡ Nhanh • 🆓 Free tier)",
        shortLabel: "⭐ Pixtral 12B",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "⚡ Nhanh", "🆓 Free", "👁 Vision"],
        speed: "Nhanh",
        advice: "Dịch nhanh truyện Anh/Pháp/Nhật trên gói Experiment miễn phí",
        free: true,
        vision: true,
        inputPer1M: 0.15,
        outputPer1M: 0.15
      },
      {
        id: "mistral-small-latest",
        label: "Mistral Small Latest (⚡ Nhanh • 👁 Vision)",
        shortLabel: "⚡ Mistral Small",
        recommended: false,
        group: "vision_fast",
        tags: ["⚡ Nhanh", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "Phiên bản Small mới nhất hỗ trợ đa phương thức",
        free: true,
        vision: true,
        inputPer1M: 0.1,
        outputPer1M: 0.3
      },
      {
        id: "pixtral-large-latest",
        label: "Pixtral Large Latest (💎 Cao cấp • 👁 Vision)",
        shortLabel: "💎 Pixtral Large",
        recommended: false,
        group: "vision_hq",
        tags: ["💎 Chất lượng cao", "👁 Vision"],
        speed: "Trung bình",
        advice: "Độ chính xác OCR cao trên trang truyện nhiều chi tiết",
        free: false,
        vision: true,
        inputPer1M: 2.0,
        outputPer1M: 6.0
      },
      {
        id: "mistral-medium-latest",
        label: "Mistral Medium Latest (🧠 Cân bằng • 👁 Vision)",
        shortLabel: "🧠 Mistral Medium",
        recommended: false,
        group: "vision_hq",
        tags: ["🧠 Cân bằng", "👁 Vision"],
        speed: "Nhanh",
        advice: "Cân bằng giữa tốc độ và ngữ nghĩa tự nhiên",
        free: false,
        vision: true,
        inputPer1M: 0.4,
        outputPer1M: 2.0
      }
    ]
  },
  {
    id: "qwen",
    name: "Qwen (Alibaba)",
    shortName: "Qwen",
    recommendedOrder: 6,
    pricingTier: PRICING_TIERS.FREEMIUM,
    shortBadge: "MIX",
    pricingBadge: "🆓 FREE QUOTA / 💳 TRẢ PHÍ",
    pricingDesc: "Có Free Quota cho tài khoản mới, cực mạnh truyện Trung (Manhua)",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    keyUrl: "https://modelstudio.console.alibabacloud.com/?tab=playground#/api-key",
    usageUrl: "https://modelstudio.console.alibabacloud.com/?tab=dashboard#/usage",
    liveQuotaType: "headers",
    defaultModel: "qwen-vl-plus",
    models: [
      {
        id: "qwen-vl-plus",
        label: "Qwen VL Plus (⭐ Đề xuất • ⚡ Nhanh • Mạnh tiếng Trung)",
        shortLabel: "⭐ Qwen VL Plus",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "⚡ Nhanh", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "OCR chữ Hoa/Nhật/Hàn cực chuẩn, chi phí thấp",
        free: true,
        vision: true,
        inputPer1M: 0.2,
        outputPer1M: 0.6
      },
      {
        id: "qwen2.5-vl-72b-instruct",
        label: "Qwen 2.5 VL 72B (🧠 Chính xác cao • 👁 Vision)",
        shortLabel: "🧠 Qwen2.5 VL 72B",
        recommended: false,
        group: "vision_hq",
        tags: ["🧠 Chất lượng cao", "👁 Vision"],
        speed: "Nhanh",
        advice: "Bắt tọa độ bong bóng & đọc chữ dọc cực kỳ chính xác",
        free: false,
        vision: true,
        inputPer1M: 0.4,
        outputPer1M: 1.2
      },
      {
        id: "qwen-vl-max",
        label: "Qwen VL Max (💎 Cao cấp • 👁 Vision)",
        shortLabel: "💎 Qwen VL Max",
        recommended: false,
        group: "vision_hq",
        tags: ["💎 Chất lượng cao", "👁 Vision"],
        speed: "Trung bình",
        advice: "Dịch Manhua cổ trang & tu tiên sắc nét nhất của Alibaba",
        free: false,
        vision: true,
        inputPer1M: 0.8,
        outputPer1M: 2.4
      },
      {
        id: "qwen-plus",
        label: "Qwen Plus (📝 Text 2-Step • Chuẩn cổ trang)",
        shortLabel: "📝 Qwen Plus",
        recommended: false,
        group: "text_2step",
        tags: ["📝 Dịch 2 bước"],
        speed: "Rất nhanh",
        advice: "Chuyên chuyển Hán-Việt mượt cho truyện tu tiên bước 2",
        free: false,
        vision: false,
        inputPer1M: 0.15,
        outputPer1M: 0.45
      }
    ]
  },
  {
    id: "together",
    name: "Together AI",
    shortName: "Together",
    recommendedOrder: 7,
    pricingTier: PRICING_TIERS.FREEMIUM,
    shortBadge: "MIX",
    pricingBadge: "🆓 MODEL FREE / 💳 TRẢ PHÍ",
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
      {
        id: "meta-llama/Llama-Vision-Free",
        label: "Llama Vision Free (⭐ Đề xuất • 🆓 Free • 👁 Vision)",
        shortLabel: "⭐ Llama Vision Free",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "🆓 Free", "👁 Vision"],
        speed: "Nhanh",
        advice: "Model Vision miễn phí 0đ chạy ổn định trên Together AI",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "meta-llama/Llama-4-Scout-17B-16E-Instruct",
        label: "Llama 4 Scout 17B (⚡ Nhanh • 👁 Vision)",
        shortLabel: "⚡ Llama 4 Scout",
        recommended: false,
        group: "vision_fast",
        tags: ["⚡ Nhanh", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "Tốc độ cao cho Manhwa/Webtoon nhiều ảnh",
        free: false,
        vision: true,
        inputPer1M: 0.18,
        outputPer1M: 0.59
      },
      {
        id: "Qwen/Qwen2.5-VL-72B-Instruct",
        label: "Qwen 2.5 VL 72B (🧠 Cao cấp • 👁 Vision)",
        shortLabel: "🧠 Qwen2.5 VL 72B",
        recommended: false,
        group: "vision_hq",
        tags: ["🧠 Chất lượng cao", "👁 Vision"],
        speed: "Trung bình",
        advice: "Độ chính xác chữ châu Á cao",
        free: false,
        vision: true,
        inputPer1M: 1.2,
        outputPer1M: 1.2
      }
    ]
  },
  {
    id: "siliconflow",
    name: "SiliconFlow",
    shortName: "SiliconFlow",
    recommendedOrder: 8,
    pricingTier: PRICING_TIERS.FREEMIUM,
    shortBadge: "MIX",
    pricingBadge: "🆓 MODEL FREE / 💳 TRẢ PHÍ",
    pricingDesc: "Tặng credit + nhiều model Qwen2.5-VL / GLM-4.1V / DeepSeek siêu rẻ",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.siliconflow.cn/v1",
    keyUrl: "https://cloud.siliconflow.cn/account/ak",
    usageUrl: "https://cloud.siliconflow.cn/expensebill",
    liveQuotaType: "headers",
    defaultModel: "Qwen/Qwen2.5-VL-72B-Instruct",
    models: [
      {
        id: "Qwen/Qwen2.5-VL-72B-Instruct",
        label: "Qwen 2.5 VL 72B (⭐ Đề xuất • 👁 Vision)",
        shortLabel: "⭐ Qwen2.5 VL 72B",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "👁 Vision"],
        speed: "Nhanh",
        advice: "Mạnh OCR truyện Trung/Nhật/Hàn giá tiết kiệm",
        free: false,
        vision: true,
        inputPer1M: 0.55,
        outputPer1M: 0.55
      },
      {
        id: "THUDM/GLM-4.1V-9B-Thinking",
        label: "GLM-4.1V 9B Thinking (🆓 Free • 👁 Vision)",
        shortLabel: "🆓 GLM-4.1V 9B",
        recommended: false,
        group: "free",
        tags: ["🆓 Free", "👁 Vision"],
        speed: "Nhanh",
        advice: "Model Vision miễn phí hiểu khung thoại tốt",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "deepseek-ai/DeepSeek-V3",
        label: "DeepSeek V3 (📝 Text 2-Step)",
        shortLabel: "📝 DeepSeek V3",
        recommended: false,
        group: "text_2step",
        tags: ["📝 Dịch 2 bước"],
        speed: "Nhanh",
        advice: "Dịch lại cổ trang / kiếm hiệp mượt ở bước 2",
        free: false,
        vision: false,
        inputPer1M: 0.27,
        outputPer1M: 1.1
      }
    ]
  },
  {
    id: "zhipu",
    name: "Zhipu GLM",
    shortName: "Zhipu GLM",
    recommendedOrder: 9,
    pricingTier: PRICING_TIERS.FREEMIUM,
    shortBadge: "MIX",
    pricingBadge: "🆓 GLM-4V-FLASH / 💳 TRẢ PHÍ",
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
      {
        id: "glm-4v-flash",
        label: "GLM-4V-Flash Vision (⭐ Đề xuất • 🆓 Miễn phí 0đ)",
        shortLabel: "⭐ GLM-4V Flash",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "🆓 Free", "⚡ Nhanh", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "Miễn phí 100%, mạnh dịch Manhua Trung & Manga Nhật",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "glm-4v-plus",
        label: "GLM-4V-Plus Vision (🧠 Cao cấp • 👁 Vision)",
        shortLabel: "🧠 GLM-4V Plus",
        recommended: false,
        group: "vision_hq",
        tags: ["🧠 Chất lượng cao", "👁 Vision"],
        speed: "Nhanh",
        advice: "Phiên bản nâng cao cho trang truyện chữ nhỏ",
        free: false,
        vision: true,
        inputPer1M: 0.7,
        outputPer1M: 0.7
      }
    ]
  },
  {
    id: "cohere",
    name: "Cohere Aya",
    shortName: "Cohere",
    recommendedOrder: 10,
    pricingTier: PRICING_TIERS.FREEMIUM,
    shortBadge: "MIX",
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
      {
        id: "c4ai-aya-vision-8b",
        label: "Aya Vision 8B (⭐ Đề xuất • 🆓 Trial Free • 👁 Vision)",
        shortLabel: "⭐ Aya Vision 8B",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "🆓 Free", "👁 Vision"],
        speed: "Nhanh",
        advice: "Hỗ trợ tốt tiếng Việt và 23 ngôn ngữ phổ biến",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "c4ai-aya-vision-32b",
        label: "Aya Vision 32B (🧠 Cao cấp • 👁 Vision)",
        shortLabel: "🧠 Aya Vision 32B",
        recommended: false,
        group: "vision_hq",
        tags: ["🧠 Chất lượng cao", "👁 Vision"],
        speed: "Trung bình",
        advice: "Độ chính xác ngôn ngữ cao hơn bản 8B",
        free: false,
        vision: true,
        inputPer1M: 0.5,
        outputPer1M: 1.5
      }
    ]
  },
  {
    id: "openai",
    name: "ChatGPT (OpenAI)",
    shortName: "ChatGPT",
    recommendedOrder: 11,
    pricingTier: PRICING_TIERS.PAID,
    shortBadge: "PAID",
    pricingBadge: "💳 TRẢ PHÍ",
    pricingDesc: "Nạp credit trên OpenAI Platform • Văn phong tiếng Việt cực ổn định",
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
      {
        id: "gpt-4.1-mini",
        label: "GPT-4.1 Mini (⭐ Đề xuất • ⚡ Nhanh & Rẻ • 👁 Vision)",
        shortLabel: "⭐ GPT-4.1 Mini",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "⚡ Nhanh", "💳 Trả phí", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "Tối ưu nhất giữa chất lượng dịch mượt và chi phí của OpenAI",
        free: false,
        vision: true,
        inputPer1M: 0.4,
        outputPer1M: 1.6
      },
      {
        id: "gpt-4.1-nano",
        label: "GPT-4.1 Nano (🪙 Siêu tiết kiệm • 👁 Vision)",
        shortLabel: "🪙 GPT-4.1 Nano",
        recommended: false,
        group: "vision_fast",
        tags: ["⚡ Siêu tốc", "💳 Trả phí", "👁 Vision"],
        speed: "Cực nhanh",
        advice: "Chi phí siêu rẻ cho chap dài Webtoon/Manhwa",
        free: false,
        vision: true,
        inputPer1M: 0.1,
        outputPer1M: 0.4
      },
      {
        id: "gpt-4o-mini",
        label: "GPT-4o Mini (⚡ Ổn định • 👁 Vision)",
        shortLabel: "⚡ GPT-4o Mini",
        recommended: false,
        group: "vision_fast",
        tags: ["⚡ Nhanh", "💳 Trả phí", "👁 Vision"],
        speed: "Nhanh",
        advice: "Model phổ biến ổn định cao",
        free: false,
        vision: true,
        inputPer1M: 0.15,
        outputPer1M: 0.6
      },
      {
        id: "gpt-4.1",
        label: "GPT-4.1 (💎 Chất lượng cao • 👁 Vision)",
        shortLabel: "💎 GPT-4.1",
        recommended: false,
        group: "vision_hq",
        tags: ["💎 Chất lượng cao", "💳 Trả phí", "👁 Vision"],
        speed: "Trung bình",
        advice: "Dịch cực sắc nét truyện nhiều chữ & chơi chữ",
        free: false,
        vision: true,
        inputPer1M: 2.0,
        outputPer1M: 8.0
      },
      {
        id: "gpt-4o",
        label: "GPT-4o (🧠 Cao cấp • 👁 Vision)",
        shortLabel: "🧠 GPT-4o",
        recommended: false,
        group: "vision_hq",
        tags: ["🧠 Chất lượng cao", "💳 Trả phí", "👁 Vision"],
        speed: "Trung bình",
        advice: "Model flagship cổ điển mạnh về ngữ cảnh",
        free: false,
        vision: true,
        inputPer1M: 2.5,
        outputPer1M: 10.0
      }
    ]
  },
  {
    id: "anthropic",
    name: "Claude (Anthropic)",
    shortName: "Claude",
    recommendedOrder: 12,
    pricingTier: PRICING_TIERS.PAID,
    shortBadge: "PAID",
    pricingBadge: "💳 TRẢ PHÍ",
    pricingDesc: "Nạp credit Anthropic • Văn phong truyện tranh tự nhiên hàng đầu",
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
      {
        id: "claude-3-5-haiku-latest",
        label: "Claude 3.5 Haiku (⭐ Đề xuất • ⚡ Nhanh & Rẻ • 👁 Vision)",
        shortLabel: "⭐ Claude 3.5 Haiku",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "⚡ Nhanh", "💳 Trả phí", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "Nhanh, tiết kiệm mà giữ nguyên giọng dịch tự nhiên của Claude",
        free: false,
        vision: true,
        inputPer1M: 0.8,
        outputPer1M: 4.0
      },
      {
        id: "claude-sonnet-4-20250514",
        label: "Claude Sonnet 4 (💎 Dịch văn cực mượt • 👁 Vision)",
        shortLabel: "💎 Sonnet 4",
        recommended: false,
        group: "vision_hq",
        tags: ["💎 Chất lượng cao", "💳 Trả phí", "👁 Vision"],
        speed: "Trung bình",
        advice: "Văn phong truyện tranh tiếng Việt cực kỳ giàu cảm xúc",
        free: false,
        vision: true,
        inputPer1M: 3.0,
        outputPer1M: 15.0
      },
      {
        id: "claude-3-7-sonnet-latest",
        label: "Claude 3.7 Sonnet (🧠 Cao cấp • 👁 Vision)",
        shortLabel: "🧠 Sonnet 3.7",
        recommended: false,
        group: "vision_hq",
        tags: ["🧠 Chất lượng cao", "💳 Trả phí", "👁 Vision"],
        speed: "Trung bình",
        advice: "Xử lý tốt truyện tâm lý, trinh thám nhiều thoại",
        free: false,
        vision: true,
        inputPer1M: 3.0,
        outputPer1M: 15.0
      },
      {
        id: "claude-opus-4-20250514",
        label: "Claude Opus 4 (👑 Tối đa • 👁 Vision)",
        shortLabel: "👑 Opus 4",
        recommended: false,
        group: "vision_hq",
        tags: ["💎 Chất lượng cao", "💳 Trả phí", "👁 Vision"],
        speed: "Chậm hơn",
        advice: "Chất lượng văn học tối đa cho các bộ yêu thích",
        free: false,
        vision: true,
        inputPer1M: 15.0,
        outputPer1M: 75.0
      }
    ]
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    shortName: "DeepSeek",
    recommendedOrder: 13,
    pricingTier: PRICING_TIERS.PAID,
    shortBadge: "PAID",
    pricingBadge: "💳 TRẢ PHÍ (SIÊU RẺ)",
    pricingDesc: "Giá siêu rẻ • Dịch 2 bước (OCR Vision → DeepSeek chuẩn Manhua cổ trang)",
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
      {
        id: "deepseek-chat",
        label: "DeepSeek Chat V3 (⭐ Đề xuất • 📝 2-Step • Chuẩn cổ trang)",
        shortLabel: "⭐ DeepSeek V3",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "📝 Dịch 2 bước", "💳 Trả phí"],
        speed: "Nhanh",
        advice: "Dịch Manhua / Tu tiên Hán-Việt cực hay với chi phí siêu rẻ",
        free: false,
        vision: false,
        inputPer1M: 0.27,
        outputPer1M: 1.1
      },
      {
        id: "deepseek-reasoner",
        label: "DeepSeek Reasoner R1 (🧠 2-Step Suy luận sâu)",
        shortLabel: "🧠 DeepSeek R1",
        recommended: false,
        group: "text_2step",
        tags: ["🧠 Chất lượng cao", "📝 Dịch 2 bước", "💳 Trả phí"],
        speed: "Trung bình",
        advice: "Suy luận sâu ngữ cảnh, phù hợp truyện trinh thám/cổ trang khó",
        free: false,
        vision: false,
        inputPer1M: 0.55,
        outputPer1M: 2.19
      }
    ]
  },
  {
    id: "grok",
    name: "Grok (xAI)",
    shortName: "Grok",
    recommendedOrder: 14,
    pricingTier: PRICING_TIERS.PAID,
    shortBadge: "PAID",
    pricingBadge: "💳 TRẢ PHÍ",
    pricingDesc: "Nạp credit trên xAI Console • Hỗ trợ Vision trực tiếp",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.x.ai/v1",
    keyUrl: "https://console.x.ai/",
    usageUrl: "https://console.x.ai/team/default/billing/usage",
    liveQuotaType: "headers",
    defaultModel: "grok-2-vision-1212",
    models: [
      {
        id: "grok-2-vision-1212",
        label: "Grok 2 Vision 1212 (⭐ Đề xuất • 👁 Vision trực tiếp)",
        shortLabel: "⭐ Grok 2 Vision",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "💳 Trả phí", "👁 Vision"],
        speed: "Nhanh",
        advice: "Dịch thoại thẳng thắn, ít kiểm duyệt cho truyện hành động",
        free: false,
        vision: true,
        inputPer1M: 2.0,
        outputPer1M: 10.0
      },
      {
        id: "grok-4",
        label: "Grok 4 (💎 Cao cấp • 👁 Vision)",
        shortLabel: "💎 Grok 4",
        recommended: false,
        group: "vision_hq",
        tags: ["💎 Chất lượng cao", "💳 Trả phí", "👁 Vision"],
        speed: "Trung bình",
        advice: "Model cao cấp nhất của xAI",
        free: false,
        vision: true,
        inputPer1M: 3.0,
        outputPer1M: 15.0
      },
      {
        id: "grok-3-mini",
        label: "Grok 3 Mini (📝 Text 2-Step • Nhanh)",
        shortLabel: "📝 Grok 3 Mini",
        recommended: false,
        group: "text_2step",
        tags: ["⚡ Nhanh", "📝 Dịch 2 bước", "💳 Trả phí"],
        speed: "Rất nhanh",
        advice: "Chi phí thấp cho bước dịch text 2-step",
        free: false,
        vision: false,
        inputPer1M: 0.3,
        outputPer1M: 0.5
      }
    ]
  },
  {
    id: "perplexity",
    name: "Perplexity",
    shortName: "Perplexity",
    recommendedOrder: 15,
    pricingTier: PRICING_TIERS.PAID,
    shortBadge: "PAID",
    pricingBadge: "💳 TRẢ PHÍ",
    pricingDesc: "Credit API / gói Pro • Dịch 2 bước (OCR Vision → Sonar)",
    adapter: "openai",
    supportsVision: false,
    hybridTwoStep: true,
    baseUrl: "https://api.perplexity.ai",
    keyUrl: "https://www.perplexity.ai/settings/api",
    usageUrl: "https://www.perplexity.ai/settings/api",
    liveQuotaType: "headers",
    defaultModel: "sonar",
    models: [
      {
        id: "sonar",
        label: "Sonar (⭐ Đề xuất • ⚡ Nhanh • 📝 Text 2-Step)",
        shortLabel: "⭐ Sonar",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "⚡ Nhanh", "📝 Dịch 2 bước", "💳 Trả phí"],
        speed: "Nhanh",
        advice: "Dịch mượt thuật ngữ hiện đại và tên riêng quốc tế ở bước 2",
        free: false,
        vision: false,
        inputPer1M: 1.0,
        outputPer1M: 1.0
      },
      {
        id: "sonar-pro",
        label: "Sonar Pro (🧠 Nâng cao • 📝 Text 2-Step)",
        shortLabel: "🧠 Sonar Pro",
        recommended: false,
        group: "text_2step",
        tags: ["🧠 Chất lượng cao", "📝 Dịch 2 bước", "💳 Trả phí"],
        speed: "Trung bình",
        advice: "Hiểu sâu thuật ngữ chuyên ngành / văn hóa",
        free: false,
        vision: false,
        inputPer1M: 3.0,
        outputPer1M: 15.0
      }
    ]
  },
  {
    id: "fireworks",
    name: "Fireworks AI",
    shortName: "Fireworks",
    recommendedOrder: 16,
    pricingTier: PRICING_TIERS.PAID,
    shortBadge: "PAID",
    pricingBadge: "💳 TRẢ PHÍ",
    pricingDesc: "Tặng credit thử ban đầu • Hạ tầng suy luận Vision cực nhanh",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.fireworks.ai/inference/v1",
    keyUrl: "https://fireworks.ai/account/api-keys",
    usageUrl: "https://fireworks.ai/account/billing",
    liveQuotaType: "headers",
    defaultModel: "accounts/fireworks/models/qwen2p5-vl-32b-instruct",
    models: [
      {
        id: "accounts/fireworks/models/qwen2p5-vl-32b-instruct",
        label: "Qwen 2.5 VL 32B (⭐ Đề xuất • ⚡ Nhanh • 👁 Vision)",
        shortLabel: "⭐ Qwen2.5 VL 32B",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "⚡ Nhanh", "💳 Trả phí", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "Cân bằng tốc độ và độ nét chữ Hoa/Nhật/Hàn",
        free: false,
        vision: true,
        inputPer1M: 0.9,
        outputPer1M: 0.9
      },
      {
        id: "accounts/fireworks/models/llama4-scout-instruct-basic",
        label: "Llama 4 Scout Vision (⚡ Nhanh • 👁 Vision)",
        shortLabel: "⚡ Llama 4 Scout",
        recommended: false,
        group: "vision_fast",
        tags: ["⚡ Siêu tốc", "💳 Trả phí", "👁 Vision"],
        speed: "Cực nhanh",
        advice: "Giá siêu rẻ, tốc độ cao cho Webtoon",
        free: false,
        vision: true,
        inputPer1M: 0.15,
        outputPer1M: 0.6
      },
      {
        id: "accounts/fireworks/models/llama4-maverick-instruct-basic",
        label: "Llama 4 Maverick Vision (🧠 Cao cấp • 👁 Vision)",
        shortLabel: "🧠 Llama 4 Maverick",
        recommended: false,
        group: "vision_hq",
        tags: ["🧠 Chất lượng cao", "💳 Trả phí", "👁 Vision"],
        speed: "Nhanh",
        advice: "Độ chính xác ngữ nghĩa cao hơn Scout",
        free: false,
        vision: true,
        inputPer1M: 0.22,
        outputPer1M: 0.88
      }
    ]
  },
  {
    id: "ollama",
    name: "Ollama / Local",
    shortName: "Ollama",
    recommendedOrder: 17,
    pricingTier: PRICING_TIERS.FREE,
    shortBadge: "FREE",
    pricingBadge: "🆓 MIỄN PHÍ 100% (LOCAL)",
    pricingDesc: "Chạy model Vision cục bộ (Ollama / LM Studio) không giới hạn lượt",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "http://localhost:11434/v1",
    keyUrl: "https://ollama.com/",
    usageUrl: "https://ollama.com/library",
    liveQuotaType: "headers",
    defaultModel: "qwen2.5vl:7b",
    models: [
      {
        id: "qwen2.5vl:7b",
        label: "Ollama Qwen2.5-VL 7B (⭐ Đề xuất • 🆓 Local Free • 👁 Vision)",
        shortLabel: "⭐ Qwen2.5-VL 7B",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "🆓 Free", "👁 Vision"],
        speed: "Phụ thuộc GPU",
        advice: "Chạy offline 0đ, mạnh OCR chữ Nhật/Hàn/Trung/Anh",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      },
      {
        id: "llama3.2-vision:11b",
        label: "Ollama Llama 3.2 Vision 11B (🆓 Local Free • 👁 Vision)",
        shortLabel: "🆓 Llama 3.2 11B",
        recommended: false,
        group: "free",
        tags: ["🆓 Free", "👁 Vision"],
        speed: "Phụ thuộc GPU",
        advice: "Mạnh truyện tiếng Anh & Comic Âu Mỹ offline",
        free: true,
        vision: true,
        inputPer1M: 0,
        outputPer1M: 0
      }
    ]
  },
  {
    id: "custom",
    name: "Proxy / Mua ngoài",
    shortName: "Proxy/Custom",
    recommendedOrder: 18,
    pricingTier: PRICING_TIERS.FREEMIUM,
    shortBadge: "MIX",
    pricingBadge: "⚙ KEY MUA NGOÀI / PROXY",
    pricingDesc: "Hỗ trợ OneAPI / NewAPI / LM Studio / OpenAI / Gemini / Claude Proxy + check số dư",
    adapter: "openai",
    supportsVision: true,
    hybridTwoStep: false,
    baseUrl: "https://api.openai.com/v1",
    keyUrl: "https://openrouter.ai/keys",
    usageUrl: "https://openrouter.ai/activity",
    liveQuotaType: "proxy",
    defaultModel: "gpt-4o-mini",
    models: [
      {
        id: "gpt-4o-mini",
        label: "GPT-4o Mini Proxy (⭐ Đề xuất • 👁 Vision)",
        shortLabel: "⭐ GPT-4o Mini",
        recommended: true,
        group: "recommended",
        tags: ["⭐ Đề xuất", "👁 Vision"],
        speed: "Nhanh",
        advice: "Tương thích hầu hết mọi sàn bán Key OneAPI / NewAPI",
        free: false,
        vision: true,
        inputPer1M: 0.15,
        outputPer1M: 0.6
      },
      {
        id: "gemini-2.5-flash",
        label: "Gemini 2.5 Flash Proxy (⚡ Nhanh • 👁 Vision)",
        shortLabel: "⚡ Gemini 2.5",
        recommended: false,
        group: "vision_fast",
        tags: ["⚡ Nhanh", "👁 Vision"],
        speed: "Rất nhanh",
        advice: "Dành cho Key Proxy hỗ trợ Gemini Flash",
        free: false,
        vision: true,
        inputPer1M: 0.15,
        outputPer1M: 0.6
      },
      {
        id: "claude-3-5-haiku-latest",
        label: "Claude 3.5 Haiku Proxy (🧠 Mượt • 👁 Vision)",
        shortLabel: "🧠 Claude Haiku",
        recommended: false,
        group: "vision_hq",
        tags: ["🧠 Chất lượng cao", "👁 Vision"],
        speed: "Nhanh",
        advice: "Dành cho Key Proxy hỗ trợ Claude",
        free: false,
        vision: true,
        inputPer1M: 0.8,
        outputPer1M: 4.0
      }
    ]
  }
];

export const LOCAL_PROXY_TEMPLATES = Object.freeze([
  {
    id: "ollama",
    label: "Ollama Local",
    providerId: "ollama",
    adapter: "openai",
    baseUrl: "http://localhost:11434/v1",
    model: "qwen2.5vl:7b"
  },
  {
    id: "lmstudio",
    label: "LM Studio Local",
    providerId: "custom",
    adapter: "openai",
    baseUrl: "http://localhost:1234/v1",
    model: "qwen2.5-vl-7b-instruct"
  },
  {
    id: "oneapi",
    label: "OneAPI / NewAPI Proxy",
    providerId: "custom",
    adapter: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini"
  }
]);

// ============================================================================
// SMART 1-CLICK AI PRESETS & OPTION CHIP PRESETS
// ============================================================================
export const SMART_AI_PRESETS = Object.freeze([
  {
    id: "free_turbo",
    label: "⭐ Free Siêu Tốc",
    badge: "Đề xuất",
    desc: "Auto Pool kết hợp Gemini + Groq + OpenRouter :free, gộp 4 lát Manhwa, tiết kiệm Token, Temp 0.25",
    patch: {
      activeAiPreset: "free_turbo",
      poolMode: "parallel_all",
      enableModelFallback: true,
      enableCrossProviderFallback: true,
      perKeyConcurrency: 2,
      maxImageWidth: 860,
      jpegQuality: 0.72,
      enableTurboManhwaBatch: true,
      manhwaBatchSize: 4,
      smartTokenSaver: true,
      temperature: 0.25,
      contextWindowSize: 10,
      maxOutputTokens: 2048,
      safetyMode: "relaxed",
      comicStyle: "auto"
    }
  },
  {
    id: "token_saver",
    label: "🪙 Siêu Tiết Kiệm Token",
    badge: "-65% tok",
    desc: "Nén ảnh 768px, bỏ trường 'o' khi không nghe song ngữ, gộp 4 ảnh/request, ngữ cảnh gọn 5 câu",
    patch: {
      activeAiPreset: "token_saver",
      poolMode: "parallel_all",
      maxImageWidth: 768,
      jpegQuality: 0.66,
      enableTurboManhwaBatch: true,
      manhwaBatchSize: 4,
      smartTokenSaver: true,
      temperature: 0.2,
      contextWindowSize: 5,
      maxOutputTokens: 1024,
      safetyMode: "relaxed"
    }
  },
  {
    id: "manhua_ancient",
    label: "⚔ Cổ Trang / Manhua",
    badge: "Hán-Việt",
    desc: "Bật Hybrid 2-Step (OCR Vision → DeepSeek/Qwen), văn phong Cổ trang & khóa xưng hô ta/ngươi",
    patch: {
      activeAiPreset: "manhua_ancient",
      enableHybridTwoStep: true,
      comicStyle: "manhua",
      pronounRule: "ta_nguoi",
      temperature: 0.3,
      contextWindowSize: 12,
      maxOutputTokens: 2048,
      customSystemPrompt:
        "Dịch chuẩn văn phong Manhua cổ trang / tu tiên Hán-Việt mượt mà, giữ đúng xưng hô ta/ngươi, huynh/đệ, sư tôn, đạo hữu và thuật ngữ tu luyện."
    }
  },
  {
    id: "max_quality",
    label: "💎 Chất Lượng Cao",
    badge: "Nét nhất",
    desc: "Ảnh nét 1080px, giữ đầy đủ ngữ cảnh 15 câu, giữ màu nhấn gốc fg, output 4096 tokens",
    patch: {
      activeAiPreset: "max_quality",
      maxImageWidth: 1080,
      jpegQuality: 0.82,
      enableTurboManhwaBatch: false,
      manhwaBatchSize: 1,
      smartTokenSaver: false,
      preserveAccentColor: true,
      temperature: 0.25,
      contextWindowSize: 15,
      maxOutputTokens: 4096,
      safetyMode: "relaxed"
    }
  },
  {
    id: "local_proxy",
    label: "🏠 Local / Key Proxy",
    badge: "Custom",
    desc: "Chuyển sang chế độ Thủ công khóa cứng Custom Proxy (OneAPI/NewAPI) hoặc Ollama / LM Studio cục bộ",
    patch: {
      activeAiPreset: "local_proxy",
      poolMode: "manual",
      activeProvider: "custom",
      manualProviderId: "custom",
      enableCrossProviderFallback: false,
      maxImageWidth: 860,
      jpegQuality: 0.72,
      temperature: 0.25,
      contextWindowSize: 10,
      maxOutputTokens: 2048
    }
  }
]);

export const IMAGE_COMPRESSION_PRESETS = Object.freeze([
  { id: "save", label: "🪙 Tiết kiệm 768px", maxImageWidth: 768, jpegQuality: 0.66 },
  { id: "balanced", label: "⭐ Cân bằng 860px", maxImageWidth: 860, jpegQuality: 0.72, recommended: true },
  { id: "hd", label: "💎 Nét cao 1080px", maxImageWidth: 1080, jpegQuality: 0.82 }
]);

export const MANHWA_BATCH_PRESETS = Object.freeze([
  { value: 1, label: "Tắt (1)" },
  { value: 2, label: "2 ảnh" },
  { value: 3, label: "3 ảnh" },
  { value: 4, label: "⭐ 4 ảnh (4×)", recommended: true }
]);

export const TEMPERATURE_PRESETS = Object.freeze([
  { value: 0.1, label: "0.10 Sát nghĩa" },
  { value: 0.25, label: "⭐ 0.25 Tự nhiên", recommended: true },
  { value: 0.45, label: "0.45 Văn học" }
]);

export const CONTEXT_WINDOW_PRESETS = Object.freeze([
  { value: 5, label: "5 câu (Tiết kiệm)" },
  { value: 10, label: "⭐ 10 câu (Chuẩn)", recommended: true },
  { value: 15, label: "15 câu (Sâu)" }
]);

export const OUTPUT_TOKEN_PRESETS = Object.freeze([
  { value: 1024, label: "1024" },
  { value: 2048, label: "⭐ 2048", recommended: true },
  { value: 4096, label: "4096" }
]);

export const SAFETY_THRESHOLD_PRESETS = Object.freeze([
  { id: "standard", label: "Tiêu chuẩn" },
  { id: "relaxed", label: "⭐ Ít chặn (Hành động)", recommended: true }
]);

export const PRONOUN_PRESETS = Object.freeze([
  { id: "auto", label: "⭐ Tự động", hint: "" },
  { id: "minh_cau", label: "Mình / Cậu", hint: "Ưu tiên xưng hô học đường thân thiện mình / cậu." },
  { id: "toi_cau", label: "Tôi / Cậu", hint: "Ưu tiên xưng hô lịch sự hiện đại tôi / cậu." },
  { id: "anh_em", label: "Anh / Em", hint: "Ưu tiên xưng hô tình cảm / gia đình anh / em." },
  { id: "ta_nguoi", label: "Ta / Ngươi", hint: "Ưu tiên xưng hô cổ trang / tiên hiệp ta / ngươi, huynh / đệ." },
  { id: "tao_may", label: "Tao / Mày", hint: "Ưu tiên xưng hô chiến đấu / hành động gay gắt tao / mày." }
]);

export const DEFAULT_SYSTEM_PROMPT_SAMPLE =
  "Dịch tự nhiên, ngắn gọn, sắc nét đúng ngữ cảnh truyện tranh Việt Nam; giữ nhất quán tên riêng và xưng hô nhân vật xuyên suốt chương.";

export const SAMPLE_GLOSSARY_PACK = Object.freeze([
  { source: "EXP", target: "KN (EXP)", note: "Điểm kinh nghiệm" },
  { source: "HP", target: "HP (Máu)", note: "Sinh lực" },
  { source: "MP", target: "MP (Năng lượng)", note: "Ma lực" },
  { source: "Lv.", target: "Cấp", note: "Cấp độ" },
  { source: "S-Rank", target: "Hạng S", note: "Xếp hạng thợ săn" },
  { source: "Qi", target: "Linh khí", note: "Tu tiên Hán-Việt" },
  { source: "Sect", target: "Tông môn", note: "Môn phái cổ trang" },
  { source: "Guild", target: "Bang hội", note: "Hội nhóm RPG" }
]);

export function getRecommendedModelForProvider(providerId) {
  const prov =
    AI_MODELS_CATALOG.find((p) => p.id === String(providerId || "gemini").toLowerCase()) ||
    AI_MODELS_CATALOG[0];
  return (prov.models || []).find((m) => m.recommended) || prov.models[0];
}

export function getQuickRecommendedModels(providerId) {
  const prov =
    AI_MODELS_CATALOG.find((p) => p.id === String(providerId || "gemini").toLowerCase()) ||
    AI_MODELS_CATALOG[0];
  return (prov.models || []).slice(0, 3);
}

/**
 * Applies one of the 5 Smart 1-Click AI Presets cleanly onto current settings without losing API keys!
 */
export function applySmartAiPreset(presetId, currentSettings = {}) {
  const preset = SMART_AI_PRESETS.find((p) => p.id === presetId);
  if (!preset) return null;
  const next = {
    ...structuredClone(currentSettings || {}),
    ...structuredClone(preset.patch)
  };
  // For `free_turbo`, automatically keep Gemini/Groq/OpenRouter keys pointing at their recommended fast models
  if (presetId === "free_turbo" && Array.isArray(next.universalKeys)) {
    next.universalKeys = next.universalKeys.map((k) => {
      if (!k) return k;
      const rec = getRecommendedModelForProvider(k.providerId);
      if (rec && rec.free) {
        return { ...k, model: rec.id };
      }
      return k;
    });
  }
  return {
    preset,
    settings: next,
    patch: {
      ...structuredClone(preset.patch),
      ...(presetId === "free_turbo" && Array.isArray(next.universalKeys)
        ? { universalKeys: next.universalKeys }
        : {})
    }
  };
}
