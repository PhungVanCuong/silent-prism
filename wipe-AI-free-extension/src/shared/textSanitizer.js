/**
 * Mandatory Bubble Text Sanitizer & Multilingual TTS Speech Normalizer (`textSanitizer.js`)
 *
 * Runs BEFORE both Canvas rendering and Audio TTS on 100% of text received from any AI provider:
 *  1. `sanitizeBubbleText`: Eliminates literal `\N`, `\\N`, `\n`, `\\n`, `\r\n`, `\"`, `\'`, `\t`,
 *     HTML entities (`&quot;`, `&amp;`, `&#39;`, `&lt;`, `&gt;`), and stray HTML tags (`<br>`, `<b>`).
 *     Converts escaped line breaks cleanly to real `\n` so the word-locked typesetter wraps naturally
 *     and NEVER displays literal `\N` (e.g. `HẢ?\NỪM` -> `HẢ?\nỪM`).
 *  2. `prepareTextForSpeech`: Strips bracket noise (`【】`, `『』`, `「」`), expands common game/comic
 *     abbreviations (`EXP`, `Lv.10`, `HP`, `MP`, `CEO`, `OK`, `S-Rank`, `NPC`, `VIP`) for natural
 *     Vietnamese speech synthesis.
 *  3. `segmentMultilingualSpeech`: Automatically splits mixed-script / mixed-language phrases
 *     (`vi`, `en`, `ja`, `ko`, `zh-CN`, `ru`, `th`) so Google TTS / Android TTS speaks foreign
 *     proper names & terms in their native accent!
 */

const HTML_ENTITY_MAP = {
  "&quot;": '"',
  "&apos;": "'",
  "&#39;": "'",
  "&#x27;": "'",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&nbsp;": " ",
  "&hellip;": "…",
  "&mdash;": "—",
  "&ndash;": "–"
};

function decodeHtmlEntities(str) {
  return str
    .replace(/&(?:quot|apos|#39|#x27|amp|lt|gt|nbsp|hellip|mdash|ndash);/gi, (m) => {
      return HTML_ENTITY_MAP[m.toLowerCase()] ?? m;
    })
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    });
}

/**
 * Cleans raw AI bubble text before BOTH Canvas typesetting and Audio TTS.
 * Zero literal `\N` or `\n` or HTML entities ever survive!
 */
export function sanitizeBubbleText(raw, { collapseNewlines = false } = {}) {
  let text = String(raw ?? "");
  if (!text) return "";

  // 1. Decode HTML tags & entities first
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/?(?:b|i|u|em|strong|span|div|p|font|small|big|sup|sub)(?:\s[^>]*)?>/gi, "");
  text = decodeHtmlEntities(text);

  // 2. Iteratively unescape single/double/triple-escaped line breaks & tabs:
  //    `\\r\\n`, `\\n`, `\\N`, `\r\n`, `\n`, `\N`, `\\t`, `\t`, `\"`, `\'`
  for (let pass = 0; pass < 3; pass++) {
    const prev = text;
    text = text
      .replace(/\\+r\\+n/gi, "\n")
      .replace(/\\+r/gi, "\n")
      .replace(/\\+[nN]/g, "\n")
      .replace(/\\+t/gi, " ")
      .replace(/\\+"/g, '"')
      .replace(/\\+'/g, "'");
    if (text === prev) break;
  }

  // Normalize actual CRLF / CR / Unicode line separators
  text = text.replace(/\r\n|\r|\u2028|\u2029/g, "\n");
  // Strip invisible control characters (except \n)
  text = text.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, " ");

  if (collapseNewlines) {
    text = text.replace(/\n+/g, " ");
  }

  // Collapse extra horizontal whitespace per line while keeping clean intentional line breaks
  const lines = text
    .split("\n")
    .map((line) => line.replace(/[ \t\u00A0]+/g, " ").trim())
    .filter(Boolean);

  return lines.join("\n").trim();
}

/**
 * Normalizes comic dialogue for natural TTS pronunciation (Chị Google / Web Speech / Android TTS):
 *  - Runs `sanitizeBubbleText` so `\N` / HTML never gets read literally
 *  - Removes decorative brackets (`【Toyota】` -> `Toyota`) so TTS doesn't say "ngoặc vuông"
 *  - Expands game/slang/life abbreviations cleanly for Vietnamese listeners
 */
export function prepareTextForSpeech(rawText, targetLang = "vi") {
  let text = sanitizeBubbleText(rawText, { collapseNewlines: false });
  if (!text) return "";

  // Convert line breaks into gentle clause pauses
  text = text.replace(/\s*\n+\s*/g, ", ");

  // Strip decorative CJK / RPG brackets while preserving inner names/labels
  text = text.replace(/[【】『』「」《》〈〉\[\]]/g, " ");

  const lang = String(targetLang || "vi").toLowerCase().split("-")[0];
  if (lang === "vi") {
    text = text
      // Game stats & RPG abbreviations
      .replace(/\bEXP\s*(\d+)/gi, "kinh nghiệm $1")
      .replace(/\bEXP\b/gi, "kinh nghiệm")
      .replace(/\b(?:Lv|Lvl)\.?\s*(\d+)\b/gi, "cấp $1")
      .replace(/\bHP\s*(\d+)/gi, "máu $1")
      .replace(/\bHP\b/gi, "máu")
      .replace(/\bMP\s*(\d+)/gi, "năng lượng $1")
      .replace(/\bMP\b/gi, "năng lượng")
      .replace(/\b(?:S-Rank|Rank\s*S)\b/gi, "hạng ét")
      .replace(/\b([A-F])-Rank\b/gi, "hạng $1")
      // Everyday / business / internet abbreviations
      .replace(/\bCEO\b/g, "si i âu")
      .replace(/\bVIP\b/g, "víp")
      .replace(/\bNPC\b/g, "en pi xi")
      .replace(/\bOK\b/gi, "ô kê")
      .replace(/\bOMG\b/gi, "ôi trời ơi")
      .replace(/\bIDK\b/gi, "không biết nữa")
      .replace(/\bBRB\b/gi, "quay lại ngay")
      .replace(/\bWTF\b/gi, "cái quái gì thế");
  }

  // Collapse repeated punctuation so speech stays crisp and natural
  text = text
    .replace(/\.{2,}|…+/g, ", ")
    .replace(/!{2,}/g, "!")
    .replace(/\?{2,}/g, "?")
    .replace(/[!?]{3,}/g, "!?")
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/^[,\s]+|[,\s]+$/g, "")
    .trim();

  return text;
}

// Script classification for multilingual code-switching in Audio TTS
const HAS_JAPANESE_KANA_RE = /[\u3040-\u30ff]/;
const HAS_KOREAN_HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff]/;
const HAS_CJK_HAN_RE = /[\u4e00-\u9fff]/;
const HAS_THAI_RE = /[\u0e00-\u0e7f]/;
const HAS_CYRILLIC_RE = /[\u0400-\u04ff]/;
const HAS_VIET_DIACRITICS_RE = /[ăâđêôơưàáạảãèéẹẻẽìíịỉĩòóọỏõùúụủũỳýỵỷỹ]/i;
const LATIN_WORD_RE = /^[A-Za-z][A-Za-z0-9'-]{1,}$/;

const VIET_COMMON_UNACCENTED = new Set([
  "anh", "em", "con", "cha", "me", "ong", "ba", "co", "chu", "chi", "toi", "tao", "may",
  "nguoi", "khong", "nhung", "cung", "duoc", "nhu", "khi", "noi", "lam", "hay", "xem",
  "cho", "voi", "nha", "nay", "kia", "day", "sao", "dau", "nao", "nhieu", "rat", "qua",
  "can", "phai", "muon", "biet", "thay", "nghe", "di", "ra", "vao", "len", "xuong",
  "trong", "ngoai", "tren", "duoi", "truoc", "sau", "giua", "ben", "canh", "cua",
  "la", "va", "ma", "thi", "neu", "vi", "nen", "do", "tu", "den", "ve", "lai", "nua",
  "van", "dang", "da", "se", "roi", "chua", "het", "xong", "ngay", "gio", "nam", "thang",
  "luc", "hoi", "cau", "to", "minh", "ban", "han", "ta", "huynh", "de", "cap", "mau",
  "su", "phu", "ton", "mon", "phai", "kiem", "dao", "linh", "khi", "than", "yeu",
  "kinh", "nghiem", "nang", "luong", "hang", "troi", "quay", "quai", "the", "khong"
]);

// Known foreign proper names & manga/manhwa terms that should use English/native voice cleanly
const KNOWN_ENGLISH_OR_FOREIGN_NAMES = new Set([
  "toyota", "suzuki", "honda", "yamaha", "brook", "luffy", "zoro", "nami", "sanji", "shuri",
  "saturn", "daniel", "gun", "goo", "jinwoo", "sung", "solo", "leveling", "guild", "boss",
  "dungeon", "hunter", "quest", "system", "skill", "status", "mana", "shield", "sword",
  "king", "queen", "prince", "princess", "lord", "master", "knight", "shadow", "dragon",
  "level", "rank", "item", "drop", "critical", "damage", "attack", "defense", "magic",
  "pokemon", "naruto", "sasuke", "goku", "vegeta", "ichigo", "gojo", "sukuna", "frieren"
]);

function detectTokenLang(token, primaryLang = "vi") {
  if (HAS_JAPANESE_KANA_RE.test(token)) return "ja";
  if (HAS_KOREAN_HANGUL_RE.test(token)) return "ko";
  if (HAS_CJK_HAN_RE.test(token)) return "zh-CN";
  if (HAS_THAI_RE.test(token)) return "th";
  if (HAS_CYRILLIC_RE.test(token)) return "ru";
  if (HAS_VIET_DIACRITICS_RE.test(token)) return "vi";

  if (primaryLang !== "vi") return primaryLang;

  const clean = token.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9'-]+$/g, "");
  if (!clean || /^\d+$/.test(clean)) return "vi";
  const lower = clean.toLowerCase();
  if (VIET_COMMON_UNACCENTED.has(lower)) return "vi";
  if (KNOWN_ENGLISH_OR_FOREIGN_NAMES.has(lower)) return "en";

  if (LATIN_WORD_RE.test(clean)) {
    // Non-Vietnamese letters (f, j, w, z) or distinctive English clusters/suffixes
    if (/[fjwz]/i.test(clean)) return "en";
    if (/(?:sh|ck|wh|tion|sion|ment|ness|ing|ed|ly|oo|ee|ll|ss|tt|rr|pp|bb|dd|gg|ff|zz|x)/i.test(clean) && clean.length >= 4) {
      return "en";
    }
  }
  return "vi";
}

/**
 * Splits a normalized speech string into language-tagged segments (`vi`, `en`, `ja`, `ko`, `zh-CN`, `ru`, `th`)
 * so mixed-language comic lines (e.g. `Kinh nghiệm 1 Toyota`, `Chiêu Shadow Monarch`) sound crisp & native!
 */
export function segmentMultilingualSpeech(rawText, primaryLang = "vi", enabled = true) {
  const normPrimary = String(primaryLang || "vi").trim() || "vi";
  const clean = String(rawText || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (!enabled) return [{ text: clean, lang: normPrimary }];

  // Tokenize preserving CJK/Hangul/Kana runs separated from Latin/Vietnamese runs
  const rawTokens = clean
    .replace(/([\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]+)/g, " $1 ")
    .split(/\s+/)
    .filter(Boolean);

  const tagged = rawTokens.map((tok) => ({
    tok,
    lang: detectTokenLang(tok, normPrimary)
  }));

  const segments = [];
  for (const item of tagged) {
    const prev = segments[segments.length - 1];
    if (prev && prev.lang === item.lang) {
      prev.text += " " + item.tok;
    } else {
      segments.push({ text: item.tok, lang: item.lang });
    }
  }

  // Merge overly short ambiguous English singletons unless explicitly foreign/non-Vietnamese
  const merged = [];
  for (const seg of segments) {
    const cleanWord = seg.text.replace(/[^A-Za-z]/g, "").toLowerCase();
    if (
      normPrimary === "vi" &&
      seg.lang === "en" &&
      !seg.text.includes(" ") &&
      seg.text.length < 5 &&
      !/[fjwz]/i.test(seg.text) &&
      !KNOWN_ENGLISH_OR_FOREIGN_NAMES.has(cleanWord)
    ) {
      seg.lang = "vi";
    }
    const prev = merged[merged.length - 1];
    if (prev && prev.lang === seg.lang) {
      prev.text += " " + seg.text;
    } else {
      merged.push(seg);
    }
  }

  return merged;
}
