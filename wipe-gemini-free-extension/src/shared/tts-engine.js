/**
 * 2-Tier Pro Bilingual "Chị Google" Audio Engine (100% Free, 1.0x – 3.0x):
 *
 * Tier 1 (Primary): Real Google Translate Voice ("Chị Google" MP3) proxied via Service Worker
 *   (`https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=...&q=...`)
 *   - Chunks text cleanly <= 160 chars on sentence/clause boundaries
 *   - Pre-fetches the next 2–3 speech bubbles in background for 0ms gapless transitions
 *   - Plays via `HTMLAudioElement` with `preservesPitch = true` + `webkitPreservesPitch = true`
 *     so 2x–3x playback remains crystal clear without chipmunk distortion!
 *
 * Tier 2 (Seamless Automatic Fallback): Browser `window.speechSynthesis` selecting
 *   `Google Tiếng Việt`, `Google US English`, `Google UK English Female`, `Microsoft HoaiMy`, `Microsoft Aria`.
 *
 * Supports 4 Bilingual Audio Modes + Vietnamese-English Code-Switching:
 *   - `vi`      : Tiếng Việt (Default)
 *   - `orig_vi` : Song ngữ Gốc -> nghỉ 220ms -> Tiếng Việt
 *   - `vi_orig` : Song ngữ Tiếng Việt -> nghỉ 220ms -> Gốc
 *   - `orig`    : Chỉ ngôn ngữ gốc (en, ja, ko, zh-CN, fr, es...)
 */

import { sendMessageSafe } from "./runtime-bridge.js";

export const TTS_MIN_RATE = 1.0;
export const TTS_MAX_RATE = 3.0;
export const TTS_QUICK_RATES = [1.0, 1.25, 1.5, 2.0, 2.5, 3.0];
export const BILINGUAL_PAUSE_MS = 220;

const LANG_ALIASES = {
  jp: "ja",
  japanese: "ja",
  kr: "ko",
  korean: "ko",
  cn: "zh-CN",
  zh: "zh-CN",
  "zh-cn": "zh-CN",
  "zh-tw": "zh-TW",
  "zh-hk": "zh-TW",
  english: "en",
  "en-us": "en",
  "en-gb": "en",
  vietnamese: "vi",
  "vi-vn": "vi",
  vn: "vi",
  french: "fr",
  spanish: "es",
  german: "de",
  russian: "ru",
  thai: "th"
};

export function clampTtsRate(rate) {
  const num = Number(rate);
  if (!Number.isFinite(num)) return 1.25;
  return Math.round(Math.max(TTS_MIN_RATE, Math.min(TTS_MAX_RATE, num)) * 100) / 100;
}

export function normalizeGoogleTtsLang(langCode, fallback = "vi") {
  const raw = String(langCode || "").trim();
  if (!raw || raw.toLowerCase() === "auto") return fallback;
  const lower = raw.toLowerCase();
  if (LANG_ALIASES[lower]) return LANG_ALIASES[lower];
  if (/^[a-z]{2}(?:-[a-z]{2})?$/i.test(raw)) {
    const parts = raw.split("-");
    return parts.length === 2 ? `${parts[0].toLowerCase()}-${parts[1].toUpperCase()}` : parts[0].toLowerCase();
  }
  return fallback;
}

/**
 * Heuristic language guess when Gemini omitted `l` on a bubble's original text.
 */
export function inferLangFromText(text, fallback = "en") {
  const s = String(text || "");
  if (/[\u3040-\u30ff]/.test(s)) return "ja";
  if (/[\uac00-\ud7af]/.test(s)) return "ko";
  if (/[\u4e00-\u9fff]/.test(s)) return "zh-CN";
  if (/[\u0e00-\u0e7f]/.test(s)) return "th";
  if (/[\u0400-\u04ff]/.test(s)) return "ru";
  if (/[ăâđêôơưàáạảãèéẹẻẽìíịỉĩòóọỏõùúụủũỳýỵỷỹ]/i.test(s)) return "vi";
  return fallback;
}

/**
 * Builds the official Google Translate TTS endpoint URL for a chunk (<= 160 chars).
 */
export function buildGoogleTtsUrl(text, langCode = "vi") {
  const tl = normalizeGoogleTtsLang(langCode, "vi");
  const clean = String(text || "").replace(/\s+/g, " ").trim().slice(0, 200);
  return `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(clean)}`;
}

/**
 * Splits long text into safe <= maxLen (160) chunks on sentence/clause boundaries
 * so neither Google TTS nor Chrome speechSynthesis ever cuts off mid-sentence.
 */
export function splitLongSpeechChunks(text, maxLen = 160) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks = [];
  const sentences = clean.split(/(?<=[.!?…;:。！？\n])\s*/).filter(Boolean);

  let current = "";
  const pushOrSplit = (piece) => {
    if (piece.length <= maxLen) {
      if (!current) current = piece;
      else if (current.length + 1 + piece.length <= maxLen) current += " " + piece;
      else {
        chunks.push(current);
        current = piece;
      }
      return;
    }

    if (current) {
      chunks.push(current);
      current = "";
    }

    const clauses = piece.split(/(?<=[,、，—–])\s*/).filter(Boolean);
    for (const clause of clauses) {
      if (clause.length <= maxLen) {
        if (!current) current = clause;
        else if (current.length + 1 + clause.length <= maxLen) current += " " + clause;
        else {
          chunks.push(current);
          current = clause;
        }
      } else {
        if (current) {
          chunks.push(current);
          current = "";
        }
        const words = clause.split(/\s+/);
        for (const w of words) {
          if (w.length > maxLen) {
            // CJK or unbroken string fallback: slice cleanly
            for (let i = 0; i < w.length; i += maxLen) {
              if (current) {
                chunks.push(current);
                current = "";
              }
              chunks.push(w.slice(i, i + maxLen));
            }
          } else if (!current) {
            current = w;
          } else if (current.length + 1 + w.length <= maxLen) {
            current += " " + w;
          } else {
            chunks.push(current);
            current = w;
          }
        }
      }
    }
  };

  for (const s of sentences) pushOrSplit(s);
  if (current) chunks.push(current);
  return chunks;
}

// Common English words/tech/comic terms that shouldn't be misread in Vietnamese accents
const ENGLISH_WORD_RE = /^[A-Za-z][A-Za-z'-]{2,}$/;
const VIET_COMMON_UNACCENTED = new Set([
  "anh", "em", "con", "cha", "me", "ong", "ba", "co", "chu", "chi", "toi", "tao", "may",
  "nguoi", "khong", "nhung", "cung", "duoc", "nhu", "khi", "noi", "lam", "hay", "xem",
  "cho", "voi", "nha", "nay", "kia", "day", "sao", "dau", "nao", "nhieu", "rat", "qua",
  "can", "phai", "muon", "biet", "thay", "nghe", "di", "ra", "vao", "len", "xuong",
  "trong", "ngoai", "tren", "duoi", "truoc", "sau", "giua", "ben", "canh", "cua", "cho",
  "la", "va", "ma", "thi", "neu", "vi", "nen", "do", "tu", "den", "ve", "lai", "nua",
  "van", "dang", "da", "se", "roi", "chua", "het", "xong", "ngay", "gio", "nam", "thang",
  "luc", "hoi", "cau", "to", "minh", "ban", "han", "y", "ta", "nguoi", "huynh", "de",
  "su", "phu", "ton", "mon", "phai", "kiem", "dao", "linh", "khi", "than", "ma", "yeu"
]);

function isLikelyEnglishToken(token) {
  const clean = token.replace(/^[^A-Za-z]+|[^A-Za-z'-]+$/g, "");
  if (!ENGLISH_WORD_RE.test(clean)) return false;
  if (VIET_COMMON_UNACCENTED.has(clean.toLowerCase())) return false;
  // Clear English consonant clusters / suffixes / double letters / non-Vietnamese letters (f, j, w, z)
  return /[fjwz]|sh|ch|th|ck|gh|wh|tion|sion|ment|ness|ing$|ed$|ly$|er$|est$|oo|ee|ll|ss|tt|rr|pp|bb|dd|gg|ff|zz|x/i.test(clean);
}

/**
 * Smart Vietnamese-English Code-Switching segmenter:
 * Splits embedded English phrases inside Vietnamese dialogue (e.g. skill names, RPG terms, English names)
 * so Google TTS pronounces English phrases in crisp English while keeping Vietnamese silky smooth!
 */
export function segmentBilingualCodeSwitch(text, primaryLang = "vi", enabled = true) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return [];
  if (!enabled || normalizeGoogleTtsLang(primaryLang) !== "vi") {
    return [{ text: clean, lang: normalizeGoogleTtsLang(primaryLang, "vi") }];
  }

  const tokens = clean.split(/\s+/);
  // Count English runs; only split if there is a multi-word English phrase (>=2 consecutive words)
  // OR a clear standalone English word surrounded by Vietnamese
  const tagged = tokens.map((tok) => ({
    tok,
    isEn: isLikelyEnglishToken(tok)
  }));

  const hasEnglish = tagged.some((t) => t.isEn);
  if (!hasEnglish) return [{ text: clean, lang: "vi" }];

  const segments = [];
  for (let i = 0; i < tagged.length; i++) {
    const lang = tagged[i].isEn ? "en" : "vi";
    const last = segments[segments.length - 1];
    if (last && last.lang === lang) {
      last.text += " " + tagged[i].tok;
    } else {
      segments.push({ text: tagged[i].tok, lang });
    }
  }

  // Avoid over-fragmenting tiny 1-word ambiguous switches unless truly English-specific (f/j/w/z or >=6 chars)
  const merged = [];
  for (const seg of segments) {
    if (
      seg.lang === "en" &&
      !seg.text.includes(" ") &&
      seg.text.length < 6 &&
      !/[fjwz]/i.test(seg.text)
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

/**
 * Builds the exact sequence of `{ text, lang, pauseAfterMs }` chunks (every chunk <= 160 chars)
 * for a comic bubble according to `audioMode` (`vi` | `orig_vi` | `vi_orig` | `orig`).
 */
export function buildUtteranceSegments(
  item,
  { audioMode = "vi", targetLang = "vi", enableCodeSwitch = true } = {}
) {
  const translated = String(item?.translated ?? item?.text ?? "").trim();
  const original = String(item?.original ?? "").trim();
  const tgtLang = normalizeGoogleTtsLang(targetLang, "vi");
  const origLang = normalizeGoogleTtsLang(
    item?.sourceLang || inferLangFromText(original, "en"),
    "en"
  );

  const expandText = (str, lang, codeSwitch) => {
    const subSegs = segmentBilingualCodeSwitch(str, lang, codeSwitch);
    const out = [];
    for (const s of subSegs) {
      const pieces = splitLongSpeechChunks(s.text, 160);
      for (const p of pieces) {
        out.push({ text: p, lang: s.lang, pauseAfterMs: 0 });
      }
    }
    return out;
  };

  if (audioMode === "orig") {
    if (original) return expandText(original, origLang, false);
    return expandText(translated, tgtLang, enableCodeSwitch);
  }

  if (audioMode === "orig_vi") {
    const parts = [];
    if (original && original.toLowerCase() !== translated.toLowerCase()) {
      const origParts = expandText(original, origLang, false);
      if (origParts.length > 0) origParts[origParts.length - 1].pauseAfterMs = BILINGUAL_PAUSE_MS;
      parts.push(...origParts);
    }
    if (translated) parts.push(...expandText(translated, tgtLang, enableCodeSwitch));
    return parts;
  }

  if (audioMode === "vi_orig") {
    const parts = [];
    if (translated) {
      const viParts = expandText(translated, tgtLang, enableCodeSwitch);
      if (viParts.length > 0 && original) viParts[viParts.length - 1].pauseAfterMs = BILINGUAL_PAUSE_MS;
      parts.push(...viParts);
    }
    if (original && original.toLowerCase() !== translated.toLowerCase()) {
      parts.push(...expandText(original, origLang, false));
    }
    return parts;
  }

  // Default: "vi" (Tiếng Việt Chị Google)
  return expandText(translated || original, tgtLang, enableCodeSwitch);
}

/**
 * Band-Clustered Reading Order (100% full-page reading without skipping any bubble):
 *  - Groups bubbles into horizontal bands when Y-overlap >= 35% of the shorter bubble
 *    OR `|yminA - yminB| < 40` (< 4% of normalized 0..1000 page height).
 *  - Orders bands strictly TOP -> BOTTOM (`band.minY` ascending).
 *  - Inside each band:
 *      - `direction === "ltr"` (T→P: Manhwa/Webtoon/Comic): `xmin` ascending (`a.box_2d[1] - b.box_2d[1]`)
 *      - `direction === "rtl"` (P→T: Manga): `xmax` descending (`b.box_2d[3] - a.box_2d[3]`)
 */
export function sortBubblesForReading(bubbles, direction = "ltr", options = {}) {
  const list = (bubbles || []).filter((b) => (b?.translated || b?.original) && Array.isArray(b?.box_2d));
  if (list.length <= 1) return list.slice();

  const overlapThreshold = Number(options.overlapThreshold ?? 0.35);
  const topDeltaThreshold = Number(options.topDeltaThreshold ?? 40); // 4% of 0..1000

  const byTop = list.slice().sort((a, b) => a.box_2d[0] - b.box_2d[0] || a.box_2d[1] - b.box_2d[1]);
  const bands = [];

  for (const item of byTop) {
    const [ymin, , ymax] = item.box_2d;
    const itemH = Math.max(1, ymax - ymin);
    let placed = false;

    for (const band of bands) {
      const fitsBand = band.items.some((ref) => {
        const [ry0, , ry1] = ref.box_2d;
        const refH = Math.max(1, ry1 - ry0);
        const overlapY = Math.min(ymax, ry1) - Math.max(ymin, ry0);
        const overlapRatio = overlapY / Math.min(itemH, refH);
        const topDelta = Math.abs(ymin - ry0);
        return overlapRatio >= overlapThreshold || topDelta < topDeltaThreshold;
      });

      if (fitsBand) {
        band.items.push(item);
        band.minY = Math.min(band.minY, ymin);
        band.maxY = Math.max(band.maxY, ymax);
        placed = true;
        break;
      }
    }

    if (!placed) {
      bands.push({ minY: ymin, maxY: ymax, items: [item] });
    }
  }

  bands.sort((a, b) => a.minY - b.minY);
  const out = [];
  for (const band of bands) {
    band.items.sort((a, b) => {
      if (direction === "rtl") {
        const dx = b.box_2d[3] - a.box_2d[3]; // xmax descending (P -> T)
        return Math.abs(dx) > 4 ? dx : a.box_2d[0] - b.box_2d[0];
      }
      const dx = a.box_2d[1] - b.box_2d[1]; // xmin ascending (T -> P)
      return Math.abs(dx) > 4 ? dx : a.box_2d[0] - b.box_2d[0];
    });
    out.push(...band.items);
  }
  return out;
}

/**
 * Selects the best browser fallback voice for any language code (vi, en, ja, ko, zh-CN...).
 */
export function pickBestVoiceForLang(voices = [], langCode = "vi") {
  const list = Array.isArray(voices) ? voices : [];
  if (list.length === 0) return null;
  const targetPrefix = normalizeGoogleTtsLang(langCode, "vi").toLowerCase().split("-")[0];

  const matching = list.filter((v) => String(v?.lang || "").toLowerCase().startsWith(targetPrefix));
  if (matching.length === 0) return null;

  const preferredOrder = [
    /google\s*tiếng\s*việt|google.*vietnam/i,
    /google\s*us\s*english|google\s*uk\s*english\s*female/i,
    /google/i,
    /hoaimy|aria|nanami|sunhi|xiaoxiao/i,
    /namminh|natural|online|neural/i,
    /microsoft/i
  ];
  for (const re of preferredOrder) {
    const hit = matching.find((v) => re.test(String(v.name || "")));
    if (hit) return hit;
  }
  return matching[0];
}

export const pickBestVietnameseVoice = pickBestVoiceForLang;

/**
 * 2-Tier Pro Bilingual "Chị Google" Audio Controller with 2–3 Bubble Background Pre-Fetching.
 */
export class BilingualGoogleTtsController {
  constructor(options = {}) {
    this._rate = clampTtsRate(options.rate ?? 1.25);
    this._lang = options.lang || "vi";
    this._audioMode = options.audioMode || "vi";
    this._codeSwitch = options.codeSwitch !== false;
    this._prefetchAhead = options.prefetchAhead ?? 3;
    this._items = [];
    this._index = -1;
    this._playing = false;
    this._paused = false;
    this._engine = "google"; // "google" | "speechSynthesis"
    this._runToken = 0;
    this._currentAudio = null;
    this._pauseTimer = null;
    this._audioCache = new Map(); // `${lang}:${text}` -> Promise<string|null>
    this._fetchAudioDataUrl =
      options.fetchAudioDataUrl ||
      (async (text, lang) => {
        const res = await sendMessageSafe(
          { type: "FETCH_GOOGLE_TTS", text, lang },
          { retries: 1, timeoutMs: 10000 }
        );
        if (res?.ok && res.dataUrl) return res.dataUrl;
        throw new Error(res?.error || "Google TTS unavailable");
      });
    this._createAudio = options.createAudio || ((src) => new Audio(src));
    this._getSpeechSynthesis =
      options.getSpeechSynthesis ||
      (() => (typeof window !== "undefined" ? window.speechSynthesis : null));
    this._sleep =
      options.sleep ||
      ((ms) => new Promise((r) => { this._pauseTimer = setTimeout(r, ms); }));
    this._onStateChange = typeof options.onStateChange === "function" ? options.onStateChange : () => {};
  }

  get state() {
    return {
      playing: this._playing,
      paused: this._paused,
      rate: this._rate,
      audioMode: this._audioMode,
      engine: this._engine,
      index: this._index,
      total: this._items.length
    };
  }

  setRate(rate) {
    this._rate = clampTtsRate(rate);
    if (this._currentAudio) {
      try {
        this._currentAudio.playbackRate = this._rate;
        this._currentAudio.preservesPitch = true;
        this._currentAudio.webkitPreservesPitch = true;
      } catch {
        // ignore
      }
    }
    this._emit();
  }

  setAudioMode(mode) {
    if (!["vi", "orig_vi", "vi_orig", "orig"].includes(mode)) return;
    this._audioMode = mode;
    this._emit();
    if (this._playing && !this._paused && this._index >= 0) {
      this.jumpTo(this._index);
    }
  }

  setCodeSwitch(enabled) {
    this._codeSwitch = Boolean(enabled);
  }

  setLang(lang) {
    this._lang = lang || "vi";
  }

  setPlaylist(items, startIndex = 0) {
    this.stop();
    this._items = Array.isArray(items) ? items : [];
    if (this._items.length > 0) {
      this.jumpTo(Math.max(0, Math.min(this._items.length - 1, startIndex)));
    }
  }

  /**
   * Live-updates the chapter playlist as newly translated pages finish streaming,
   * so reading flows seamlessly across page boundaries without ever stopping!
   */
  updatePlaylistKeepPosition(items) {
    const curId = this._items[this._index]?.id;
    this._items = Array.isArray(items) ? items : [];
    if (curId) {
      const idx = this._items.findIndex((x) => x.id === curId);
      if (idx !== -1) this._index = idx;
    }
    if (this._playing && this._index >= 0) {
      this._prefetchUpcoming(this._index);
    }
    this._emit();
  }

  togglePlayPause() {
    if (this._playing && !this._paused) {
      this._paused = true;
      if (this._currentAudio) {
        try { this._currentAudio.pause(); } catch { /* ignore */ }
      }
      try { this._getSpeechSynthesis()?.pause?.(); } catch { /* ignore */ }
      this._emit();
    } else if (this._playing && this._paused) {
      this._paused = false;
      if (this._currentAudio) {
        try { this._currentAudio.play?.().catch?.(() => {}); } catch { /* ignore */ }
      }
      try { this._getSpeechSynthesis()?.resume?.(); } catch { /* ignore */ }
      this._emit();
    } else if (this._items.length > 0) {
      this.jumpTo(Math.max(0, this._index));
    }
  }

  next() {
    if (this._items.length === 0) return;
    this.jumpTo(Math.min(this._items.length - 1, this._index + 1));
  }

  prev() {
    if (this._items.length === 0) return;
    this.jumpTo(Math.max(0, this._index - 1));
  }

  jumpTo(index) {
    if (index < 0 || index >= this._items.length) {
      this.stop();
      return;
    }
    this._stopActiveAudio();
    this._clearHighlight();
    this._runToken++;

    this._index = index;
    this._playing = true;
    this._paused = false;
    this._emit();
    this._prefetchUpcoming(index);
    this._playItem(index, this._runToken);
  }

  stop() {
    this._runToken++;
    this._stopActiveAudio();
    this._clearHighlight();
    this._playing = false;
    this._paused = false;
    this._index = -1;
    this._emit();
  }

  _stopActiveAudio() {
    clearTimeout(this._pauseTimer);
    this._pauseTimer = null;
    if (this._currentAudio) {
      try {
        this._currentAudio.onended = null;
        this._currentAudio.onerror = null;
        this._currentAudio.pause?.();
        this._currentAudio.src = "";
      } catch {
        // ignore
      }
      this._currentAudio = null;
    }
    try {
      this._getSpeechSynthesis()?.cancel?.();
    } catch {
      // ignore
    }
  }

  _clearHighlight() {
    const cur = this._items[this._index];
    if (cur?.onClear) {
      try { cur.onClear(); } catch { /* ignore */ }
    }
  }

  _getOrFetchSegmentAudio(text, lang) {
    const key = `${lang}:${text}`;
    if (this._audioCache.has(key)) {
      return this._audioCache.get(key);
    }
    // Keep cache bounded at 120 segments (~3-5 MB max)
    if (this._audioCache.size >= 120) {
      const oldestKey = this._audioCache.keys().next().value;
      if (oldestKey) this._audioCache.delete(oldestKey);
    }
    const promise = Promise.resolve()
      .then(() => this._fetchAudioDataUrl(text, lang))
      .catch(() => null);
    this._audioCache.set(key, promise);
    return promise;
  }

  _prefetchUpcoming(currentIndex) {
    for (let offset = 1; offset <= this._prefetchAhead; offset++) {
      const upcoming = this._items[currentIndex + offset];
      if (!upcoming) break;
      const segs = buildUtteranceSegments(upcoming, {
        audioMode: this._audioMode,
        targetLang: this._lang,
        enableCodeSwitch: this._codeSwitch
      });
      for (const seg of segs) {
        this._getOrFetchSegmentAudio(seg.text, seg.lang);
      }
    }
  }

  async _playItem(idx, token) {
    if (token !== this._runToken) return;
    const item = this._items[idx];
    if (!item) {
      this.stop();
      return;
    }

    try {
      item.onHighlight?.();
      item.onFocusCamera?.();
    } catch {
      // ignore
    }

    this._prefetchUpcoming(idx);

    const segments = buildUtteranceSegments(item, {
      audioMode: this._audioMode,
      targetLang: this._lang,
      enableCodeSwitch: this._codeSwitch
    });

    for (const seg of segments) {
      if (token !== this._runToken) return;

      // Tier 1: Chị Google MP3 Audio
      const dataUrl = await this._getOrFetchSegmentAudio(seg.text, seg.lang);
      if (token !== this._runToken) return;

      let playedByGoogle = false;
      if (dataUrl) {
        this._engine = "google";
        playedByGoogle = await this._playHtmlAudio(dataUrl, token);
      }

      // Tier 2: Seamless fallback to browser speechSynthesis
      if (!playedByGoogle && token === this._runToken) {
        this._engine = "speechSynthesis";
        await this._playSpeechSynthesisFallback(seg.text, seg.lang, token);
      }

      if (token !== this._runToken) return;
      if (seg.pauseAfterMs > 0) {
        await this._sleep(seg.pauseAfterMs);
      }
    }

    if (token !== this._runToken) return;
    this._advanceAfter(idx, token);
  }

  _playHtmlAudio(dataUrl, token) {
    return new Promise((resolve) => {
      if (token !== this._runToken) return resolve(false);
      try {
        const audio = this._createAudio(dataUrl);
        this._currentAudio = audio;
        audio.playbackRate = this._rate;
        audio.preservesPitch = true;
        audio.webkitPreservesPitch = true;
        audio.mozPreservesPitch = true;

        const finish = (ok) => {
          if (this._currentAudio === audio) this._currentAudio = null;
          audio.onended = null;
          audio.onerror = null;
          resolve(ok);
        };

        audio.onended = () => finish(true);
        audio.onerror = () => finish(false);

        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(() => finish(false));
        }
      } catch {
        resolve(false);
      }
    });
  }

  _playSpeechSynthesisFallback(text, lang, token) {
    return new Promise((resolve) => {
      if (token !== this._runToken) return resolve();
      const synth = this._getSpeechSynthesis();
      if (!synth || typeof SpeechSynthesisUtterance === "undefined") {
        return resolve();
      }
      try {
        const utter = new SpeechSynthesisUtterance(text);
        const voices = synth.getVoices?.() || [];
        const voice = pickBestVoiceForLang(voices, lang);
        if (voice) utter.voice = voice;
        utter.lang = voice?.lang || (lang === "vi" ? "vi-VN" : lang);
        utter.rate = this._rate;
        utter.onend = () => resolve();
        utter.onerror = () => resolve();
        synth.speak(utter);
      } catch {
        resolve();
      }
    });
  }

  _advanceAfter(idx, token) {
    if (token !== this._runToken) return;
    this._clearHighlight();
    const nextIdx = idx + 1;
    if (nextIdx < this._items.length) {
      this._index = nextIdx;
      this._emit();
      this._playItem(nextIdx, token);
    } else {
      this.stop();
    }
  }

  _emit() {
    this._onStateChange(this.state);
  }
}

export const VietnameseTtsController = BilingualGoogleTtsController;
