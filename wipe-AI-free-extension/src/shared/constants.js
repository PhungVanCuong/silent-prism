export const APP_VERSION = "2.5.0";
export const APP_VERSION_CODE = 250;
export const GITHUB_REPO = "PhungVanCuong/silent-prism";

export const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export const AI_STUDIO_API_KEYS_URL = "https://aistudio.google.com/app/api-keys";
export const AI_STUDIO_LINK_LABEL = "🔑 Lấy API Key Gemini miễn phí tại Google AI Studio ↗";
export const WARP_DNS_URL = "https://one.one.one.one/";

export const DEFAULT_MODEL = "gemini-3.5-flash-lite";

export const DEPRECATED_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-1.5-flash",
  "gemini-1.5-pro"
];

export const MODEL_PRESETS = [
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite (Mặc định · Siêu tốc)" },
  { id: "gemini-3.5-flash", label: "Gemini 3.5 Flash (Cân bằng chất lượng cao)" },
  { id: "custom", label: "Tùy chỉnh tên model..." }
];

export function stripModelPrefix(name) {
  return String(name || "").trim().replace(/^models\//i, "");
}

export function migrateDeprecatedModel(modelName) {
  const clean = stripModelPrefix(modelName);
  if (!clean || DEPRECATED_MODELS.includes(clean.toLowerCase())) {
    return { model: DEFAULT_MODEL, migrated: clean !== DEFAULT_MODEL };
  }
  return { model: clean, migrated: false };
}

export const COMIC_STYLE_PRESETS = [
  {
    id: "auto",
    label: "Tự động nhận diện",
    promptHint: "Tự nhận diện thể loại (Manga, Manhwa, Manhua, Webtoon, Comic) từ nét vẽ, ngôn ngữ và khung cảnh để chọn xưng hô và giọng văn tự nhiên nhất."
  },
  {
    id: "manga",
    label: "Manga Nhật (Đời thường / Shonen)",
    promptHint: "Văn phong Manga Nhật trẻ trung, dứt khoát, giữ sắc thái cảm xúc (senpai/kouhai -> tiền bối/đàn em hoặc anh/chị/em tùy ngữ cảnh), thoại gọn tự nhiên như truyện xuất bản."
  },
  {
    id: "manhwa",
    label: "Manhwa Hàn (Hiện đại / Học đường / Hunter)",
    promptHint: "Văn phong Manhwa Hàn hiện đại, trau chuốt, đúng vai vế xã hội/học đường/hệ thống game RPG (thợ săn, guild, chỉ số ngắn gọn)."
  },
  {
    id: "manhua",
    label: "Manhua Trung (Tu tiên / Cổ trang)",
    promptHint: "Văn phong Manhua Trung cổ trang/tiên hiệp mượt mà, giữ thuật ngữ Hán Việt chuẩn (ta/ngươi, huynh/đệ, sư tôn, linh khí, cảnh giới), không dịch word-by-word."
  },
  {
    id: "comic",
    label: "Comic Âu Mỹ",
    promptHint: "Văn phong Comic Âu Mỹ năng động, tự nhiên, xử lý thành ngữ/tiếng lóng thông minh, tránh dịch cứng kiểu máy."
  }
];

export const OVERLAY_MODES = [
  { id: "auto", label: "Auto" },
  { id: "wipe", label: "Wipe" },
  { id: "classic", label: "Cổ điển" },
  { id: "subtitle", label: "Gọn" }
];

export const TTS_AUDIO_MODES = [
  { id: "vi", label: "Tiếng Việt (Chị Google)" },
  { id: "orig_vi", label: "Song ngữ: Gốc → Việt" },
  { id: "vi_orig", label: "Song ngữ: Việt → Gốc" },
  { id: "orig", label: "Chỉ ngôn ngữ gốc" }
];

export const TTS_READING_DIRECTIONS = [
  { id: "auto", label: "Auto" },
  { id: "ltr", label: "T→P" },
  { id: "rtl", label: "P→T" }
];

export const DARK_BG_TEXT_COLORS = [
  { hex: "#FFE600", label: "Vàng sáng nổi bật (#FFE600 · Mặc định)" },
  { hex: "#FFD166", label: "Vàng kem dịu mắt (#FFD166)" },
  { hex: "#38BDF8", label: "Xanh lam sáng (#38BDF8)" }
];

export const COMIC_FONTS = [
  {
    id: "wipe-baloo2",
    label: "Baloo 2 ExtraBold (Nhúng sẵn · Chuẩn Manga Việt)",
    family: "'WipeBaloo2', 'Baloo 2', 'WipeNunito', 'Nunito', 'Segoe UI', sans-serif"
  },
  {
    id: "wipe-nunito",
    label: "Nunito Pro Manga (Nhúng sẵn · Sắc nét chuẩn Việt)",
    family: "'WipeNunito', 'Nunito', 'Be Vietnam Pro', 'Segoe UI', system-ui, sans-serif"
  },
  {
    id: "wipe-mali",
    label: "Mali Comic (Nhúng sẵn · Mềm mại viết tay)",
    family: "'WipeMali', 'Mali', 'Comic Sans MS', 'Segoe Print', sans-serif"
  },
  {
    id: "be-vietnam",
    label: "Be Vietnam Pro (Hiện đại · Manhwa)",
    family: "'Be Vietnam Pro', 'WipeNunito', 'Segoe UI', system-ui, sans-serif"
  },
  {
    id: "serif-classic",
    label: "Serif Cổ điển (Tu tiên / Narration)",
    family: "'Noto Serif', Georgia, 'Times New Roman', serif"
  },
  {
    id: "system",
    label: "System Sans (Nhẹ nhất)",
    family: "system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif"
  }
];

export const SUPPORTED_PLATFORMS = [
  { name: "MANGA Plus", url: "https://mangaplus.shueisha.co.jp/", type: "comic", genre: "manga", featured: true, tag: "Wipe mượt · Audio" },
  { name: "Shonen Jump+", url: "https://shonenjumpplus.com/", type: "comic", genre: "manga", featured: true, tag: "Wipe · Raw tốc độ cao" },
  { name: "MangaDex", url: "https://mangadex.org/", type: "comic", genre: "manga", featured: true, tag: "Wipe · WARP" },
  { name: "WEBTOON", url: "https://www.webtoons.com/en/", type: "comic", genre: "webtoon", featured: true, tag: "Gộp 4 ảnh · Audio" },
  { name: "Bato.to", url: "https://bato.to/", type: "comic", genre: "manhwa", featured: true, tag: "Wipe mượt · Manhwa" },
  { name: "ComicK", url: "https://comick.io/", type: "comic", genre: "manga", featured: true, tag: "Wipe · Audio" },
  { name: "Rawkuma", url: "https://rawkuma.com/", type: "comic", genre: "raw", featured: false, tag: "Raw tốc độ cao" },
  { name: "Naver Webtoon", url: "https://comic.naver.com/", type: "comic", genre: "manhwa", featured: true, tag: "Gộp 4 ảnh · Hàn" },
  { name: "KakaoPage", url: "https://page.kakao.com/", type: "comic", genre: "manhwa", featured: false, tag: "Manhwa · Audio" },
  { name: "Asura Scans", url: "https://asuracomic.net/", type: "comic", genre: "manhwa", featured: true, tag: "Gộp 4 ảnh · Anh" },
  { name: "LuaComic", url: "https://luacomic.org/", type: "comic", genre: "manhwa", featured: false, tag: "Manhwa · Audio" },
  { name: "Pixiv Comic", url: "https://comic.pixiv.net/", type: "comic", genre: "manga", featured: false, tag: "Wipe · Manga" },
  { name: "Bilibili Comics", url: "https://manga.bilibili.com/", type: "comic", genre: "manhua", featured: false, tag: "Manhua · Trung" },
  { name: "Kuaikan Manhua", url: "https://www.kuaikanmanhua.com/", type: "comic", genre: "manhua", featured: false, tag: "Gộp 4 ảnh · Trung" },
  { name: "Syosetu (Novel)", url: "https://syosetu.com/", type: "novel", genre: "novel", featured: false, tag: "Tiểu thuyết · Có TTS" },
  { name: "Qidian / 69Shuba", url: "https://www.qidian.com/", type: "novel", genre: "novel", featured: false, tag: "Tiểu thuyết · Hán-Việt" }
];

// 100+ languages with Vietnamese labels and native/English names for fast search
export const LANGUAGES = [
  { code: "auto", name: "Tự động nhận diện (Auto-detect)", native: "Auto" },
  { code: "vi", name: "Tiếng Việt (Vietnamese)", native: "Tiếng Việt" },
  { code: "en", name: "Tiếng Anh (English)", native: "English" },
  { code: "ja", name: "Tiếng Nhật (Japanese)", native: "日本語" },
  { code: "ko", name: "Tiếng Hàn (Korean)", native: "한국어" },
  { code: "zh-CN", name: "Tiếng Trung Giản thể (Chinese Simplified)", native: "简体中文" },
  { code: "zh-TW", name: "Tiếng Trung Phồn thể (Chinese Traditional)", native: "繁體中文" },
  { code: "th", name: "Tiếng Thái (Thai)", native: "ไทย" },
  { code: "id", name: "Tiếng Indonesia (Indonesian)", native: "Bahasa Indonesia" },
  { code: "ms", name: "Tiếng Mã Lai (Malay)", native: "Bahasa Melayu" },
  { code: "tl", name: "Tiếng Filipino / Tagalog", native: "Tagalog" },
  { code: "fr", name: "Tiếng Pháp (French)", native: "Français" },
  { code: "es", name: "Tiếng Tây Ban Nha (Spanish)", native: "Español" },
  { code: "de", name: "Tiếng Đức (German)", native: "Deutsch" },
  { code: "it", name: "Tiếng Ý (Italian)", native: "Italiano" },
  { code: "pt", name: "Tiếng Bồ Đào Nha (Portuguese)", native: "Português" },
  { code: "ru", name: "Tiếng Nga (Russian)", native: "Русский" },
  { code: "uk", name: "Tiếng Ukraina (Ukrainian)", native: "Українська" },
  { code: "pl", name: "Tiếng Ba Lan (Polish)", native: "Polski" },
  { code: "nl", name: "Tiếng Hà Lan (Dutch)", native: "Nederlands" },
  { code: "sv", name: "Tiếng Thụy Điển (Swedish)", native: "Svenska" },
  { code: "no", name: "Tiếng Na Uy (Norwegian)", native: "Norsk" },
  { code: "da", name: "Tiếng Đan Mạch (Danish)", native: "Dansk" },
  { code: "fi", name: "Tiếng Phần Lan (Finnish)", native: "Suomi" },
  { code: "cs", name: "Tiếng Séc (Czech)", native: "Čeština" },
  { code: "sk", name: "Tiếng Slovakia (Slovak)", native: "Slovenčina" },
  { code: "hu", name: "Tiếng Hungary (Hungarian)", native: "Magyar" },
  { code: "ro", name: "Tiếng Romania (Romanian)", native: "Română" },
  { code: "bg", name: "Tiếng Bulgaria (Bulgarian)", native: "Български" },
  { code: "el", name: "Tiếng Hy Lạp (Greek)", native: "Ελληνικά" },
  { code: "tr", name: "Tiếng Thổ Nhĩ Kỳ (Turkish)", native: "Türkçe" },
  { code: "ar", name: "Tiếng Ả Rập (Arabic)", native: "العربية" },
  { code: "he", name: "Tiếng Do Thái (Hebrew)", native: "עברית" },
  { code: "fa", name: "Tiếng Ba Tư (Persian)", native: "فارسی" },
  { code: "hi", name: "Tiếng Hindi", native: "हिन्दी" },
  { code: "bn", name: "Tiếng Bengal (Bengali)", native: "বাংলা" },
  { code: "ur", name: "Tiếng Urdu", native: "اردو" },
  { code: "pa", name: "Tiếng Punjab (Punjabi)", native: "ਪੰਜਾਬੀ" },
  { code: "ta", name: "Tiếng Tamil", native: "தமிழ்" },
  { code: "te", name: "Tiếng Telugu", native: "తెలుగు" },
  { code: "mr", name: "Tiếng Marathi", native: "मराठी" },
  { code: "gu", name: "Tiếng Gujarati", native: "ગુજરાતી" },
  { code: "kn", name: "Tiếng Kannada", native: "ಕನ್ನಡ" },
  { code: "ml", name: "Tiếng Malayalam", native: "മലയാളം" },
  { code: "si", name: "Tiếng Sinhala", native: "සිංහල" },
  { code: "ne", name: "Tiếng Nepal (Nepali)", native: "नेपाली" },
  { code: "my", name: "Tiếng Miến Điện (Burmese)", native: "မြန်မာ" },
  { code: "km", name: "Tiếng Khmer (Campuchia)", native: "ខ្មែរ" },
  { code: "lo", name: "Tiếng Lào (Lao)", native: "ລາວ" },
  { code: "mn", name: "Tiếng Mông Cổ (Mongolian)", native: "Монгол" },
  { code: "kk", name: "Tiếng Kazakhstan (Kazakh)", native: "Қазақ" },
  { code: "uz", name: "Tiếng Uzbekistan (Uzbek)", native: "Oʻzbek" },
  { code: "az", name: "Tiếng Azerbaijan", native: "Azərbaycan" },
  { code: "ka", name: "Tiếng Gruzia (Georgian)", native: "ქართული" },
  { code: "hy", name: "Tiếng Armenia", native: "Հայերեն" },
  { code: "hr", name: "Tiếng Croatia", native: "Hrvatski" },
  { code: "sr", name: "Tiếng Serbia", native: "Српски" },
  { code: "sl", name: "Tiếng Slovenia", native: "Slovenščina" },
  { code: "bs", name: "Tiếng Bosnia", native: "Bosanski" },
  { code: "mk", name: "Tiếng Macedonia", native: "Македонски" },
  { code: "sq", name: "Tiếng Albania", native: "Shqip" },
  { code: "lt", name: "Tiếng Litva (Lithuanian)", native: "Lietuvių" },
  { code: "lv", name: "Tiếng Latvia", native: "Latviešu" },
  { code: "et", name: "Tiếng Estonia", native: "Eesti" },
  { code: "is", name: "Tiếng Iceland", native: "Íslenska" },
  { code: "ga", name: "Tiếng Ireland (Irish)", native: "Gaeilge" },
  { code: "cy", name: "Tiếng Wales (Welsh)", native: "Cymraeg" },
  { code: "gd", name: "Tiếng Scotland Gaelic", native: "Gàidhlig" },
  { code: "ca", name: "Tiếng Catalan", native: "Català" },
  { code: "eu", name: "Tiếng Basque", native: "Euskara" },
  { code: "gl", name: "Tiếng Galicia", native: "Galego" },
  { code: "mt", name: "Tiếng Malta", native: "Malti" },
  { code: "be", name: "Tiếng Belarus", native: "Беларуская" },
  { code: "af", name: "Tiếng Afrikaans", native: "Afrikaans" },
  { code: "sw", name: "Tiếng Swahili", native: "Kiswahili" },
  { code: "am", name: "Tiếng Amhara", native: "አማርኛ" },
  { code: "ha", name: "Tiếng Hausa", native: "Hausa" },
  { code: "yo", name: "Tiếng Yoruba", native: "Yorùbá" },
  { code: "ig", name: "Tiếng Igbo", native: "Igbo" },
  { code: "zu", name: "Tiếng Zulu", native: "isiZulu" },
  { code: "xh", name: "Tiếng Xhosa", native: "isiXhosa" },
  { code: "so", name: "Tiếng Somali", native: "Soomaali" },
  { code: "mg", name: "Tiếng Malagasy", native: "Malagasy" },
  { code: "ny", name: "Tiếng Chichewa", native: "Chichewa" },
  { code: "st", name: "Tiếng Sesotho", native: "Sesotho" },
  { code: "sn", name: "Tiếng Shona", native: "ChiShona" },
  { code: "rw", name: "Tiếng Kinyarwanda", native: "Ikinyarwanda" },
  { code: "tg", name: "Tiếng Tajik", native: "Тоҷикӣ" },
  { code: "ky", name: "Tiếng Kyrgyz", native: "Кыргызча" },
  { code: "tk", name: "Tiếng Turkmen", native: "Türkmen" },
  { code: "ps", name: "Tiếng Pashto", native: "پښتو" },
  { code: "ku", name: "Tiếng Kurd (Kurdish)", native: "Kurdî" },
  { code: "sd", name: "Tiếng Sindhi", native: "سنڌي" },
  { code: "or", name: "Tiếng Odia", native: "ଓଡ଼ିଆ" },
  { code: "as", name: "Tiếng Assam", native: "অসমীয়া" },
  { code: "jv", name: "Tiếng Java", native: "Basa Jawa" },
  { code: "su", name: "Tiếng Sunda", native: "Basa Sunda" },
  { code: "ceb", name: "Tiếng Cebuano", native: "Cebuano" },
  { code: "haw", name: "Tiếng Hawaii", native: "ʻŌlelo Hawaiʻi" },
  { code: "mi", name: "Tiếng Maori", native: "Te Reo Māori" },
  { code: "sm", name: "Tiếng Samoa", native: "Gagana Sāmoa" },
  { code: "eo", name: "Tiếng Quốc tế ngữ (Esperanto)", native: "Esperanto" },
  { code: "la", name: "Tiếng Latin", native: "Latina" },
  { code: "ht", name: "Tiếng Haiti Creole", native: "Kreyòl Ayisyen" },
  { code: "yi", name: "Tiếng Yiddish", native: "ייִדיש" },
  { code: "lb", name: "Tiếng Luxembourg", native: "Lëtzebuergesch" },
  { code: "fy", name: "Tiếng Frisia", native: "Frysk" },
  { code: "co", name: "Tiếng Corsica", native: "Corsu" },
  { code: "tt", name: "Tiếng Tatar", native: "Татар" },
  { code: "ug", name: "Tiếng Duy Ngô Nhĩ (Uyghur)", native: "ئۇيغۇرچە" },
  { code: "bo", name: "Tiếng Tây Tạng (Tibetan)", native: "བོད་སྐད" },
  { code: "ti", name: "Tiếng Tigrinya", native: "ትግርኛ" },
  { code: "om", name: "Tiếng Oromo", native: "Oromoo" }
];

export const TARGET_LANGUAGES = LANGUAGES.filter((l) => l.code !== "auto");

export const DEFAULT_SETTINGS = {
  apiKeys: [],
  model: DEFAULT_MODEL,
  customModel: "",
  cachedModels: [],
  sourceLang: "auto",
  targetLang: "vi",
  comicStyle: "auto",
  overlayMode: "auto", // auto | wipe | classic | subtitle
  includeSfx: true,
  mangaUppercase: true,
  enableTurboManhwaBatch: true,
  ttsRate: 1.25,
  ttsAudioMode: "vi", // vi | orig_vi | vi_orig | orig
  ttsReadingDirection: "auto", // auto | ltr (T→P) | rtl (P→T)
  ttsAutoFollowCamera: true,
  ttsCodeSwitch: true,
  enableModelFallback: true, // Auto-switch to backup flash model on Key×Model Matrix when hitting limit
  enableCrossProviderFallback: true, // Auto-switch 0ms to next configured AI provider on daily quota exhaustion
  smartTokenSaver: true, // Omit original `"o"` field when in VI-only audio mode (~45% token savings)
  poolMode: "parallel_all", // "parallel_all" (Auto Pool) | "manual" (Manual Control) | "primary_with_fallback"
  manualPinnedKeyId: "",
  manualProviderId: "gemini",
  manualModel: "",
  manualFallbackOnError: true,
  manualMaxConcurrency: 3,
  manualPriorityOrder: [],
  enableHybridTwoStep: true,
  activeAiPreset: "free_turbo",
  temperature: 0.25,
  contextWindowSize: 10,
  maxOutputTokens: 2048,
  safetyMode: "relaxed", // "standard" | "relaxed"
  pronounRule: "auto",
  manhwaBatchSize: 4, // 1 | 2 | 3 | 4
  customSystemPrompt: "",
  universalKeys: [], // Unified multi-AI key pool records across all 18+ providers
  activeProvider: "gemini",
  hybridVisionHelperProvider: "gemini",
  providerConfigs: {}, // { [providerId]: { apiKeys: [], model: "", customModel: "", baseUrl: "", cachedModels: [] } }
  providerFallbackOrder: ["gemini", "groq", "openrouter", "github", "zhipu", "siliconflow", "mistral", "qwen", "together", "cohere", "openai", "anthropic", "grok", "fireworks", "ollama", "custom"],
  // 11-Item Fumetto Profile Settings extensions
  fontScale: 1.0, // 0.8x - 1.5x
  uiLang: "vi",
  showYellowIndicator: true,
  autoSpaDetect: true,
  autoRetryFailed: true,
  centerTapHud: true,
  volumeKeyScroll: false,
  keepScreenOn: true,
  nightDimLevel: 0, // 0..3
  autoTranslateSites: [], // Empty by default (Strict Opt-In!)
  privacyNoHistory: false,
  showFpsHud: false,
  customShortcuts: [], // User-pinned quick shortcuts on Home tab
  adblockEnabled: true,
  adblockCategories: {
    base: true,
    vietnam: true,
    privacy: true,
    annoyances: true,
    popunder: true,
    custom: true
  },
  adblockWhitelist: [],
  adblockCustomRules: [],
  adblockBlockedTotal: 0,
  perKeyConcurrency: 2, // 1..3 concurrent requests per healthy key
  concurrency: 3,
  colorPreset: "standard", // standard | high_contrast | night_soft | custom
  preserveAccentColor: true, // Preserve story accent `fg` color when WCAG-safe
  darkBgTextColor: "#FFE600",
  maxImageWidth: 860,
  jpegQuality: 0.72,
  comicFont: "wipe-baloo2",
  minImageSize: 180,
  showQuickGuide: true,
  theme: "dark", // dark (Balanced Dark default) | light (Soft Paper Light)
  glossary: [], // [{ source, target, note }]
  seriesProfiles: {}, // { [seriesId]: { title, notes, characters: [{ name, pronoun, note }] } }
  dockPosition: { right: 18, bottom: 24 },
  dockCollapsed: false
};

export function getLanguageName(code) {
  const found = LANGUAGES.find((l) => l.code === code);
  return found ? found.name : code;
}

export function getEffectiveModel(settings) {
  if (settings?.model === "custom" && settings.customModel?.trim()) {
    return stripModelPrefix(settings.customModel.trim());
  }
  if (settings?.model && settings.model !== "custom") {
    return migrateDeprecatedModel(settings.model).model;
  }
  return DEFAULT_MODEL;
}

export function getComicFontFamily(fontId) {
  return (COMIC_FONTS.find((f) => f.id === fontId) || COMIC_FONTS[0]).family;
}

export function getComicStyleHint(styleId) {
  return (COMIC_STYLE_PRESETS.find((s) => s.id === styleId) || COMIC_STYLE_PRESETS[0]).promptHint;
}
