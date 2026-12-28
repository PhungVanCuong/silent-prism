export const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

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

export const WEB_STYLE_PRESETS = [
  {
    id: "natural",
    label: "Nhanh gọn & Tự nhiên",
    promptHint: "Dịch tự nhiên, mạch lạc, sát nghĩa, dễ đọc như người bản xứ viết."
  },
  {
    id: "tech",
    label: "Kỹ thuật / IT",
    promptHint: "Văn phong kỹ thuật chính xác, giữ nguyên thuật ngữ chuyên ngành phổ biến (API, hook, cache, async/await, commit, PR...)."
  },
  {
    id: "academic",
    label: "Học thuật",
    promptHint: "Văn phong học thuật trang trọng, logic, nhất quán thuật ngữ khoa học."
  },
  {
    id: "news",
    label: "Tin tức",
    promptHint: "Văn phong báo chí ngắn gọn, khách quan, rõ ràng thông tin chính."
  }
];

export const OVERLAY_MODES = [
  { id: "auto", label: "Auto" },
  { id: "wipe", label: "Wipe" },
  { id: "classic", label: "Cổ điển" },
  { id: "subtitle", label: "Gọn" }
];

export const COMIC_FONTS = [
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
  { name: "MangaDex", url: "https://mangadex.org/", type: "comic", tag: "Wipe" },
  { name: "MangaPlus", url: "https://mangaplus.shueisha.co.jp/", type: "comic", tag: "Wipe" },
  { name: "Webtoons", url: "https://www.webtoons.com/en/", type: "comic", tag: "Webtoon" },
  { name: "NamiComi", url: "https://namicomi.com/", type: "comic", tag: "Wipe" },
  { name: "Tapas", url: "https://tapas.io/", type: "comic", tag: "Comic & Novel" },
  { name: "Comikey", url: "https://comikey.com/", type: "comic", tag: "Wipe" },
  { name: "KakaoPage", url: "https://page.kakao.com/", type: "comic", tag: "Webtoon" },
  { name: "Naver Comic", url: "https://comic.naver.com/", type: "comic", tag: "Webtoon" },
  { name: "Shonen Jump+", url: "https://shonenjumpplus.com/", type: "comic", tag: "Manga" },
  { name: "ComicWalker", url: "https://comic-walker.com/", type: "comic", tag: "Manga" },
  { name: "Pixiv Comic", url: "https://comic.pixiv.net/", type: "comic", tag: "Manga" },
  { name: "Qidian", url: "https://www.qidian.com/", type: "novel", tag: "Song ngữ" },
  { name: "Royal Road", url: "https://www.royalroad.com/", type: "novel", tag: "Song ngữ" },
  { name: "Webnovel", url: "https://www.webnovel.com/", type: "novel", tag: "Song ngữ" },
  { name: "Syosetu", url: "https://ncode.syosetu.com/", type: "novel", tag: "Song ngữ" },
  { name: "Kakuyomu", url: "https://kakuyomu.jp/", type: "novel", tag: "Song ngữ" }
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
  { code: "pt-BR", name: "Tiếng Bồ Đào Nha Brazil", native: "Português (Brasil)" },
  { code: "ru", name: "Tiếng Nga (Russian)", native: "Русский" },
  { code: "uk", name: "Tiếng Ukraine (Ukrainian)", native: "Українська" },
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
  { code: "hr", name: "Tiếng Croatia (Croatian)", native: "Hrvatski" },
  { code: "sr", name: "Tiếng Serbia (Serbian)", native: "Српски" },
  { code: "sl", name: "Tiếng Slovenia (Slovenian)", native: "Slovenščina" },
  { code: "el", name: "Tiếng Hy Lạp (Greek)", native: "Ελληνικά" },
  { code: "tr", name: "Tiếng Thổ Nhĩ Kỳ (Turkish)", native: "Türkçe" },
  { code: "ar", name: "Tiếng Ả Rập (Arabic)", native: "العربية" },
  { code: "he", name: "Tiếng Do Thái (Hebrew)", native: "עברית" },
  { code: "fa", name: "Tiếng Ba Tư (Persian)", native: "فارسی" },
  { code: "ur", name: "Tiếng Urdu", native: "اردو" },
  { code: "hi", name: "Tiếng Hindi", native: "हिन्दी" },
  { code: "bn", name: "Tiếng Bengal (Bengali)", native: "বাংলা" },
  { code: "pa", name: "Tiếng Punjab (Punjabi)", native: "ਪੰਜਾਬੀ" },
  { code: "gu", name: "Tiếng Gujarat (Gujarati)", native: "ગુજરાતી" },
  { code: "mr", name: "Tiếng Marathi", native: "मराठी" },
  { code: "ta", name: "Tiếng Tamil", native: "தமிழ்" },
  { code: "te", name: "Tiếng Telugu", native: "తెలుగు" },
  { code: "kn", name: "Tiếng Kannada", native: "ಕನ್ನಡ" },
  { code: "ml", name: "Tiếng Malayalam", native: "മലയാളം" },
  { code: "si", name: "Tiếng Sinhala", native: "සිංහල" },
  { code: "ne", name: "Tiếng Nepal (Nepali)", native: "नेपाली" },
  { code: "my", name: "Tiếng Myanmar (Burmese)", native: "မြန်မာ" },
  { code: "km", name: "Tiếng Khmer (Campuchia)", native: "ភាសាខ្មែរ" },
  { code: "lo", name: "Tiếng Lào (Lao)", native: "ລາວ" },
  { code: "mn", name: "Tiếng Mông Cổ (Mongolian)", native: "Монгол" },
  { code: "kk", name: "Tiếng Kazakh", native: "Қазақ" },
  { code: "uz", name: "Tiếng Uzbek", native: "Oʻzbek" },
  { code: "az", name: "Tiếng Azerbaijan", native: "Azərbaycan" },
  { code: "ka", name: "Tiếng Georgia", native: "ქართული" },
  { code: "hy", name: "Tiếng Armenia", native: "Հայերեն" },
  { code: "et", name: "Tiếng Estonia", native: "Eesti" },
  { code: "lv", name: "Tiếng Latvia", native: "Latviešu" },
  { code: "lt", name: "Tiếng Lithuania", native: "Lietuvių" },
  { code: "is", name: "Tiếng Iceland", native: "Íslenska" },
  { code: "ga", name: "Tiếng Ireland (Irish)", native: "Gaeilge" },
  { code: "cy", name: "Tiếng Wales (Welsh)", native: "Cymraeg" },
  { code: "eu", name: "Tiếng Basque", native: "Euskara" },
  { code: "ca", name: "Tiếng Catalonia (Catalan)", native: "Català" },
  { code: "gl", name: "Tiếng Galicia", native: "Galego" },
  { code: "sq", name: "Tiếng Albania", native: "Shqip" },
  { code: "mk", name: "Tiếng Macedonia", native: "Македонски" },
  { code: "bs", name: "Tiếng Bosnia", native: "Bosanski" },
  { code: "mt", name: "Tiếng Malta", native: "Malti" },
  { code: "be", name: "Tiếng Belarus", native: "Беларуская" },
  { code: "af", name: "Tiếng Afrikaans", native: "Afrikaans" },
  { code: "sw", name: "Tiếng Swahili", native: "Kiswahili" },
  { code: "am", name: "Tiếng Amharic", native: "አማርኛ" },
  { code: "zu", name: "Tiếng Zulu", native: "isiZulu" },
  { code: "xh", name: "Tiếng Xhosa", native: "isiXhosa" },
  { code: "yo", name: "Tiếng Yoruba", native: "Yorùbá" },
  { code: "ig", name: "Tiếng Igbo", native: "Igbo" },
  { code: "ha", name: "Tiếng Hausa", native: "Hausa" },
  { code: "so", name: "Tiếng Somali", native: "Soomaali" },
  { code: "mg", name: "Tiếng Malagasy", native: "Malagasy" },
  { code: "rw", name: "Tiếng Kinyarwanda", native: "Kinyarwanda" },
  { code: "ny", name: "Tiếng Chichewa", native: "Chichewa" },
  { code: "st", name: "Tiếng Sesotho", native: "Sesotho" },
  { code: "sn", name: "Tiếng Shona", native: "chiShona" },
  { code: "ceb", name: "Tiếng Cebuano", native: "Cebuano" },
  { code: "jv", name: "Tiếng Java (Javanese)", native: "Basa Jawa" },
  { code: "su", name: "Tiếng Sunda (Sundanese)", native: "Basa Sunda" },
  { code: "hmn", name: "Tiếng Hmong", native: "Hmoob" },
  { code: "haw", name: "Tiếng Hawaii", native: "ʻŌlelo Hawaiʻi" },
  { code: "mi", name: "Tiếng Maori", native: "Māori" },
  { code: "sm", name: "Tiếng Samoa", native: "Gagana Samoa" },
  { code: "to", name: "Tiếng Tonga", native: "Lea fakatonga" },
  { code: "eo", name: "Tiếng Quốc tế ngữ (Esperanto)", native: "Esperanto" },
  { code: "la", name: "Tiếng Latin", native: "Latina" },
  { code: "lb", name: "Tiếng Luxembourg", native: "Lëtzebuergesch" },
  { code: "fy", name: "Tiếng Frisia", native: "Frysk" },
  { code: "gd", name: "Tiếng Scotland Gaelic", native: "Gàidhlig" },
  { code: "yi", name: "Tiếng Yiddish", native: "ייִדיש" },
  { code: "ku", name: "Tiếng Kurd (Kurmanji)", native: "Kurmancî" },
  { code: "ps", name: "Tiếng Pashto", native: "پښتو" },
  { code: "sd", name: "Tiếng Sindhi", native: "سنڌي" },
  { code: "tg", name: "Tiếng Tajik", native: "Тоҷикӣ" },
  { code: "ky", name: "Tiếng Kyrgyz", native: "Кыргызча" },
  { code: "tk", name: "Tiếng Turkmen", native: "Türkmençe" },
  { code: "tt", name: "Tiếng Tatar", native: "Татарча" },
  { code: "ug", name: "Tiếng Uyghur", native: "ئۇيغۇرچە" },
  { code: "or", name: "Tiếng Odia", native: "ଓଡ଼ିଆ" },
  { code: "as", name: "Tiếng Assam", native: "অসমীয়া" },
  { code: "sa", name: "Tiếng Phạn (Sanskrit)", native: "संस्कृतम्" },
  { code: "bo", name: "Tiếng Tây Tạng (Tibetan)", native: "བོད་ཡིག" },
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
  webStyle: "natural",
  webDisplayMode: "bilingual", // bilingual | replace
  overlayMode: "auto", // auto | wipe | classic | subtitle
  includeSfx: true,
  concurrency: 2,
  preloadCount: 3,
  maxImageWidth: 900,
  jpegQuality: 0.75,
  comicFont: "wipe-nunito",
  minImageSize: 250,
  theme: "light", // light | dark
  enableSelectionTranslate: true,
  enableHoverTranslate: true,
  enableInputTranslate: true,
  bilingualStyle: {
    borderColor: "#0f7657",
    bgLight: "rgba(15, 118, 87, 0.06)",
    bgDark: "rgba(16, 185, 129, 0.12)",
    fontSizePercent: 95,
    italic: false
  },
  glossary: [], // [{ source, target, note }]
  seriesProfiles: {}, // { [seriesId]: { title, notes, characters: [{ name, pronoun, note }] } }
  whitelistComic: [],
  whitelistWeb: [],
  blacklist: [],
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

export function getWebStyleHint(styleId) {
  return (WEB_STYLE_PRESETS.find((s) => s.id === styleId) || WEB_STYLE_PRESETS[0]).promptHint;
}
