import { normalizeHexColor, removeTrailingCommas } from "./json-parser.js";
import { sanitizeBubbleText } from "./textSanitizer.js";

const KIND_MAP = {
  s: "speech",
  speech: "speech",
  th: "thought",
  thought: "thought",
  n: "narration",
  narration: "narration",
  f: "floating",
  floating: "floating",
  sfx: "sfx"
};

/**
 * Normalizes compact bilingual Fast-Scan NDJSON items:
 *   {"b":[ymin,xmin,ymax,xmax],"t":"Bản dịch","o":"Original","l":"ko","k":"s","d":0,"s":2}
 * and legacy full-schema items.
 * Strictly orders ymin < ymax, xmin < xmax and clamps to [0, 1000].
 */
export function normalizeStreamBubble(item, includeSfx = true) {
  if (!item || typeof item !== "object") return null;

  const translated = sanitizeBubbleText(item.t ?? item.translated ?? item.text ?? "");
  if (!translated || /^NONE$/i.test(translated)) return null;

  const rawKind = String(item.k ?? item.type ?? "s").toLowerCase().trim();
  const type = KIND_MAP[rawKind] || "speech";
  if ((type === "sfx" || (type === "floating" && translated.length <= 4 && !/[a-zA-ZÀ-ỹ]{2}/.test(translated))) && !includeSfx) {
    return null;
  }

  const box = item.b ?? item.box_2d ?? item.box ?? item.bbox;
  if (!Array.isArray(box) || box.length !== 4) return null;
  const nums = box.map((n) => Number(n));
  if (nums.some((n) => !Number.isFinite(n))) return null;

  const ymin = Math.max(0, Math.min(1000, Math.min(nums[0], nums[2])));
  const ymax = Math.max(0, Math.min(1000, Math.max(nums[0], nums[2])));
  const xmin = Math.max(0, Math.min(1000, Math.min(nums[1], nums[3])));
  const xmax = Math.max(0, Math.min(1000, Math.max(nums[1], nums[3])));
  if (ymax - ymin < 6 || xmax - xmin < 6) return null;

  const darkBg = item.d === 1 || item.d === true || item.darkBg === true;
  const defaultBg = darkBg ? "#111111" : "#ffffff";
  const defaultText = darkBg ? "#f8faf9" : "#111814";
  const original = sanitizeBubbleText(item.o ?? item.original ?? "");
  const sourceLang = String(item.l ?? item.sourceLang ?? item.lang ?? "")
    .trim()
    .toLowerCase();
  const rawScale = Number(item.s ?? item.fontScale ?? 2);
  const fontScale = Number.isFinite(rawScale) ? Math.max(1, Math.min(4, Math.round(rawScale))) : 2;

  const rawFg = String(item.fg ?? item.accentColor ?? "").trim();
  const fgColor = /^#[0-9a-f]{6}$/i.test(rawFg) ? rawFg.toUpperCase() : null;

  return {
    box_2d: [Math.round(ymin), Math.round(xmin), Math.round(ymax), Math.round(xmax)],
    type,
    original,
    sourceLang,
    translated,
    darkBg,
    fontScale,
    fgColor,
    bgColor: normalizeHexColor(item.bgColor, defaultBg),
    textColor: normalizeHexColor(item.textColor, defaultText)
  };
}

/**
 * Stateful incremental NDJSON parser that extracts complete JSON objects
 * immediately as text deltas arrive across arbitrarily split network chunks.
 * Tolerates markdown fences, array wrappers, whitespace, and malformed lines.
 */
const MAX_STREAM_BUFFER_BYTES = 512 * 1024;
const MAX_SSE_LOOP_GUARD = 2000;

export class IncrementalNdjsonParser {
  constructor({ includeSfx = true, onBubble = null } = {}) {
    this._includeSfx = includeSfx;
    this._onBubble = onBubble;
    this._buffer = "";
    this._emitted = [];
  }

  get bubbles() {
    return this._emitted.slice();
  }

  pushText(delta) {
    if (!delta) return [];
    this._buffer += String(delta);
    if (this._buffer.length > MAX_STREAM_BUFFER_BYTES) {
      const keepFrom = this._buffer.indexOf("{", this._buffer.length - MAX_STREAM_BUFFER_BYTES);
      this._buffer = keepFrom === -1 ? "" : this._buffer.slice(keepFrom);
    }
    return this._extractCompleteObjects(false);
  }

  flush() {
    return this._extractCompleteObjects(true);
  }

  _extractCompleteObjects(isFinal) {
    const newlyEmitted = [];
    // Scan for top-level balanced `{ ... }` objects so even multi-object lines
    // or array-wrapped responses stream bubble-by-bubble immediately!
    let inStr = false;
    let escape = false;
    let depth = 0;
    let objStart = -1;
    let consumedUpTo = 0;

    const buf = this._buffer;
    for (let i = 0; i < buf.length; i++) {
      const ch = buf[i];
      if (inStr) {
        if (escape) escape = false;
        else if (ch === "\\") escape = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') {
        inStr = true;
        continue;
      }
      if (ch === "{") {
        if (depth === 0) objStart = i;
        depth++;
      } else if (ch === "}") {
        if (depth > 0) {
          depth--;
          if (depth === 0 && objStart !== -1) {
            const rawObj = buf.slice(objStart, i + 1);
            consumedUpTo = i + 1;
            objStart = -1;
            const parsed = this._tryParseObject(rawObj);
            if (parsed) {
              this._emitted.push(parsed);
              newlyEmitted.push(parsed);
              this._onBubble?.(parsed);
            }
          }
        }
      }
    }

    if (consumedUpTo > 0) {
      this._buffer = buf.slice(consumedUpTo);
    } else if (depth === 0 && buf.length > 2048) {
      // Discard non-JSON preamble / markdown fence chatter
      const nextBrace = buf.indexOf("{");
      this._buffer = nextBrace === -1 ? "" : buf.slice(nextBrace);
    }

    if (isFinal) {
      this._buffer = "";
    }
    return newlyEmitted;
  }

  _tryParseObject(rawObj) {
    try {
      const cleaned = removeTrailingCommas(rawObj.trim());
      const obj = JSON.parse(cleaned);
      return normalizeStreamBubble(obj, this._includeSfx);
    } catch {
      return null;
    }
  }
}

/**
 * Parses Gemini `streamGenerateContent?alt=sse` raw text chunks into text deltas,
 * handling arbitrary chunk boundaries across SSE `data:` frames.
 */
export class GeminiSseStreamDecoder {
  constructor({ includeSfx = true, onBubble = null, onSafetyBlock = null } = {}) {
    this._sseBuffer = "";
    this._ndjson = new IncrementalNdjsonParser({ includeSfx, onBubble });
    this._onSafetyBlock = onSafetyBlock;
    this.safetyBlocked = false;
    this.noText = false;
    this.rawText = "";
  }

  get bubbles() {
    return this._ndjson.bubbles;
  }

  pushChunk(chunkText) {
    if (!chunkText) return [];
    this._sseBuffer += String(chunkText).replace(/\r\n/g, "\n");
    if (this._sseBuffer.length > MAX_STREAM_BUFFER_BYTES) {
      const nl = this._sseBuffer.indexOf("\n\n", this._sseBuffer.length - MAX_STREAM_BUFFER_BYTES);
      this._sseBuffer = nl === -1 ? this._sseBuffer.slice(-MAX_STREAM_BUFFER_BYTES) : this._sseBuffer.slice(nl + 2);
    }
    const emitted = [];

    let sepIdx;
    let guard = 0;
    while ((sepIdx = this._sseBuffer.indexOf("\n\n")) !== -1 && ++guard < MAX_SSE_LOOP_GUARD) {
      const eventBlock = this._sseBuffer.slice(0, sepIdx);
      const nextStart = sepIdx + 2;
      if (nextStart <= 0) break;
      this._sseBuffer = this._sseBuffer.slice(nextStart);
      emitted.push(...this._processSseEvent(eventBlock));
    }
    return emitted;
  }

  flush() {
    const emitted = [];
    if (this._sseBuffer.trim()) {
      emitted.push(...this._processSseEvent(this._sseBuffer));
      this._sseBuffer = "";
    }
    emitted.push(...this._ndjson.flush());
    if (this.bubbles.length === 0 && /^\s*(?:NONE|NO_TEXT|\[\])\s*$/i.test(this.rawText.trim())) {
      this.noText = true;
    }
    return emitted;
  }

  _processSseEvent(block) {
    const dataLines = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return [];
    const payload = dataLines.join("\n").trim();
    if (!payload || payload === "[DONE]") return [];

    try {
      const json = JSON.parse(payload);
      const candidate = json?.candidates?.[0];
      const finishReason = candidate?.finishReason;
      if (finishReason === "SAFETY" || finishReason === "RECITATION" || json?.promptFeedback?.blockReason) {
        this.safetyBlocked = true;
        this._onSafetyBlock?.(finishReason || json.promptFeedback.blockReason);
      }
      const parts = candidate?.content?.parts || [];
      const delta = parts
        .filter((p) => typeof p?.text === "string" && !p.thought)
        .map((p) => p.text)
        .join("");
      if (!delta) return [];
      if (this.rawText.length < MAX_STREAM_BUFFER_BYTES) {
        this.rawText += delta;
      }
      return this._ndjson.pushText(delta);
    } catch {
      return [];
    }
  }
}
