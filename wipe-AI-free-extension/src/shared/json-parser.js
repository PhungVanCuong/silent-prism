import { sanitizeBubbleText } from "./textSanitizer.js";

/**
 * Fault-tolerant JSON parser for Gemini structured outputs.
 * Handles markdown fences, leading/trailing chatter, trailing commas,
 * and truncated JSON arrays (recovering all complete trailing objects).
 */

export function stripCodeFences(raw) {
  let text = String(raw ?? "").trim();
  const fenced = text.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fenced) {
    text = fenced[1].trim();
  } else if (text.startsWith("```")) {
    text = text.replace(/^```(?:json|JSON)?\s*/, "").replace(/```\s*$/, "").trim();
  }
  return text;
}

export function removeTrailingCommas(jsonText) {
  let out = "";
  let inStr = false;
  let escape = false;
  for (let i = 0; i < jsonText.length; i++) {
    const ch = jsonText[i];
    if (inStr) {
      out += ch;
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < jsonText.length && /\s/.test(jsonText[j])) j++;
      if (jsonText[j] === "]" || jsonText[j] === "}") {
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function findBalancedContainer(text) {
  const arrIdx = text.indexOf("[");
  const objIdx = text.indexOf("{");
  let start = -1;
  if (arrIdx === -1 && objIdx === -1) return null;
  if (arrIdx === -1) start = objIdx;
  else if (objIdx === -1) start = arrIdx;
  else start = Math.min(arrIdx, objIdx);

  const openChar = text[start];
  const closeChar = openChar === "[" ? "]" : "}";
  let depth = 0;
  let inStr = false;
  let escape = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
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
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return text.slice(start);
}

/**
 * Recovers complete JSON objects from a truncated array like:
 * `[{"box_2d":[1,2,3,4],"translated":"Hi"}, {"box_2d":[5,6,7`
 */
export function recoverTruncatedArray(text) {
  const start = text.indexOf("[");
  if (start === -1) return null;
  const items = [];
  let inStr = false;
  let escape = false;
  let objDepth = 0;
  let objStart = -1;

  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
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
      if (objDepth === 0) objStart = i;
      objDepth++;
    } else if (ch === "}") {
      objDepth--;
      if (objDepth === 0 && objStart !== -1) {
        const candidate = removeTrailingCommas(text.slice(objStart, i + 1));
        try {
          items.push(JSON.parse(candidate));
        } catch {
          // Skip malformed item and keep searching
        }
        objStart = -1;
      }
    }
  }
  return items.length > 0 ? items : null;
}

export function parseJsonLenient(raw, fallbackValue = null) {
  if (raw && typeof raw === "object") return raw;
  const cleaned = stripCodeFences(raw);
  if (!cleaned) return fallbackValue;

  // Attempt 1: direct parse
  try {
    return JSON.parse(cleaned);
  } catch {
    // continue
  }

  // Attempt 2: remove trailing commas
  const noTrailing = removeTrailingCommas(cleaned);
  try {
    return JSON.parse(noTrailing);
  } catch {
    // continue
  }

  // Attempt 3: extract first balanced container
  const slice = findBalancedContainer(noTrailing);
  if (slice) {
    try {
      return JSON.parse(removeTrailingCommas(slice));
    } catch {
      // continue
    }
  }

  // Attempt 4: recover complete objects from a truncated array
  const recovered = recoverTruncatedArray(noTrailing);
  if (recovered) return recovered;

  return fallbackValue;
}

export function normalizeHexColor(value, fallback) {
  const s = String(value || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    const [, r, g, b] = s;
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return fallback;
}

/**
 * Validates and normalizes Gemini Vision comic bubble items.
 * Ensures box_2d is strictly [ymin, xmin, ymax, xmax] within [0..1000] and non-degenerate.
 */
export function normalizeVisionBlocks(parsed, includeSfx = true) {
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.blocks)
      ? parsed.blocks
      : Array.isArray(parsed?.items)
        ? parsed.items
        : [];

  const validTypes = new Set(["speech", "thought", "narration", "floating", "sfx"]);
  const shortMap = { s: "speech", th: "thought", n: "narration", f: "floating" };
  const out = [];

  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const translated = sanitizeBubbleText(item.t ?? item.translated ?? item.text ?? "");
    const original = sanitizeBubbleText(item.o ?? item.original ?? "");
    const sourceLang = String(item.l ?? item.sourceLang ?? item.lang ?? "")
      .trim()
      .toLowerCase();
    if (!translated) continue;

    const rawType = String(item.k ?? item.type ?? "speech").toLowerCase().trim();
    const mapped = shortMap[rawType] || rawType;
    const type = validTypes.has(mapped) ? mapped : "speech";
    if (type === "sfx" && !includeSfx) continue;

    const box = item.b ?? item.box_2d ?? item.box ?? item.bbox;
    if (!Array.isArray(box) || box.length !== 4) continue;
    const nums = box.map((n) => Number(n));
    if (nums.some((n) => !Number.isFinite(n))) continue;

    const ymin = Math.max(0, Math.min(1000, Math.min(nums[0], nums[2])));
    const ymax = Math.max(0, Math.min(1000, Math.max(nums[0], nums[2])));
    const xmin = Math.max(0, Math.min(1000, Math.min(nums[1], nums[3])));
    const xmax = Math.max(0, Math.min(1000, Math.max(nums[1], nums[3])));

    if (ymax - ymin < 6 || xmax - xmin < 6) continue;

    const darkBg = item.d === 1 || item.d === true || item.darkBg === true;
    const rawScale = Number(item.s ?? item.fontScale ?? 2);
    const fontScale = Number.isFinite(rawScale) ? Math.max(1, Math.min(4, Math.round(rawScale))) : 2;
    const rawFg = String(item.fg ?? item.accentColor ?? "").trim();
    const fgColor = /^#[0-9a-f]{6}$/i.test(rawFg) ? rawFg.toUpperCase() : null;

    out.push({
      box_2d: [Math.round(ymin), Math.round(xmin), Math.round(ymax), Math.round(xmax)],
      type,
      original,
      sourceLang,
      translated,
      darkBg,
      fontScale,
      fgColor,
      bgColor: normalizeHexColor(item.bgColor, darkBg ? "#111111" : "#ffffff"),
      textColor: normalizeHexColor(item.textColor, darkBg ? "#f8faf9" : "#111111")
    });
  }

  // Sort top-to-bottom reading order
  out.sort((a, b) => a.box_2d[0] - b.box_2d[0] || a.box_2d[1] - b.box_2d[1]);
  return out;
}

/**
 * Validates Gemini text batch translation response, aligning by index/id.
 */
export function normalizeTextBatchResponse(parsed, expectedCount) {
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.translations)
      ? parsed.translations
      : Array.isArray(parsed?.items)
        ? parsed.items
        : [];

  const result = new Array(expectedCount).fill(null);

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (typeof item === "string") {
      if (i < expectedCount) result[i] = item.trim();
    } else if (item && typeof item === "object") {
      const idx = Number.isInteger(item.id) ? item.id : i;
      const text = String(item.translated ?? item.t ?? item.text ?? "").trim();
      if (idx >= 0 && idx < expectedCount && text) {
        result[idx] = text;
      }
    }
  }
  return result;
}
