/**
 * Auto-typesetting helpers: line wrapping, binary-search font fitting,
 * and WCAG/luminance contrast helpers for Smart Wipe overlays.
 */

export function defaultMeasureText(text, fontSize) {
  // Deterministic fallback estimator usable in Node.js tests without Canvas
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === " ") width += fontSize * 0.28;
    else if (/[ilI1!.,;:'|]/.test(ch)) width += fontSize * 0.3;
    else if (/[mwMW]/.test(ch)) width += fontSize * 0.84;
    else if (/[A-ZĐÂĂÊÔƠƯÁÀẢÃẠ]/.test(ch)) width += fontSize * 0.66;
    else if (ch.charCodeAt(0) > 0x2e00) width += fontSize * 0.98; // CJK wide glyph
    else width += fontSize * 0.56;
  }
  return width;
}

/**
 * Breaks a single overlong token so no word overflows the box width.
 */
function splitLongWord(word, maxWidth, fontSize, measure) {
  const parts = [];
  let current = "";
  for (const ch of word) {
    const next = current + ch;
    if (current && measure(next, fontSize) > maxWidth) {
      parts.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/**
 * Wraps text into lines that fit within `maxWidth` at `fontSize`.
 * Preserves explicit newlines.
 */
export function wrapTextLines(text, maxWidth, fontSize, measure = defaultMeasureText) {
  const safeMax = Math.max(8, maxWidth);
  const paragraphs = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const lines = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measure(candidate, fontSize) <= safeMax) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          current = "";
        }
        if (measure(word, fontSize) <= safeMax) {
          current = word;
        } else {
          const pieces = splitLongWord(word, safeMax, fontSize, measure);
          for (let i = 0; i < pieces.length - 1; i++) {
            lines.push(pieces[i]);
          }
          current = pieces[pieces.length - 1] || "";
        }
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [String(text ?? "").trim()];
}

/**
 * Uses binary search to find the largest font size between [minFontSize, maxFontSize]
 * such that wrapped text fits cleanly inside (boxWidth - padding*2) x (boxHeight - padding*2).
 */
export function fitTextToBox(text, boxWidth, boxHeight, options = {}) {
  const cleanText = String(text ?? "").trim();
  const minFontSize = Math.max(6, options.minFontSize ?? 9);
  const paddingX = options.paddingX ?? Math.max(3, Math.min(12, boxWidth * 0.08));
  const paddingY = options.paddingY ?? Math.max(3, Math.min(12, boxHeight * 0.08));
  const lineHeightFactor = options.lineHeight ?? 1.22;
  const maxFontSize = Math.max(
    minFontSize,
    Math.min(options.maxFontSize ?? 42, Math.floor(boxHeight * 0.72))
  );
  const measure = options.measureText || defaultMeasureText;

  const availW = Math.max(12, boxWidth - paddingX * 2);
  const availH = Math.max(12, boxHeight - paddingY * 2);

  if (!cleanText) {
    return { fontSize: minFontSize, lines: [], lineHeight: minFontSize * lineHeightFactor, fits: true };
  }

  const fitsAt = (size) => {
    const lines = wrapTextLines(cleanText, availW, size, measure);
    const totalHeight = lines.length * size * lineHeightFactor;
    if (totalHeight > availH + 0.5) return null;
    for (const line of lines) {
      if (measure(line, size) > availW + 1) return null;
    }
    return lines;
  };

  let lo = minFontSize;
  let hi = maxFontSize;
  let bestSize = minFontSize;
  let bestLines = null;

  // Binary search with 0.5px precision steps
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) * 2) / 4; // 0.25-0.5 granularity
    const lines = fitsAt(mid);
    if (lines) {
      bestSize = mid;
      bestLines = lines;
      lo = mid + 0.5;
    } else {
      hi = mid - 0.5;
    }
  }

  const rounded = Math.max(minFontSize, Math.round(bestSize * 2) / 2);
  if (bestLines) {
    return {
      fontSize: rounded,
      lines: bestLines,
      lineHeight: rounded * lineHeightFactor,
      fits: true
    };
  }

  // Fallback at minimum font size
  const fallbackLines = wrapTextLines(cleanText, availW, minFontSize, measure);
  return {
    fontSize: minFontSize,
    lines: fallbackLines,
    lineHeight: minFontSize * lineHeightFactor,
    fits: fallbackLines.length * minFontSize * lineHeightFactor <= availH + 1
  };
}

export function hexToRgb(hex) {
  const clean = String(hex || "#ffffff").replace("#", "").trim();
  const full = clean.length === 3
    ? clean.split("").map((c) => c + c).join("")
    : clean.padEnd(6, "0").slice(0, 6);
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return { r: 255, g: 255, b: 255 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255
  };
}

export function rgbToHex(r, g, b) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    "#" +
    clamp(r).toString(16).padStart(2, "0") +
    clamp(g).toString(16).padStart(2, "0") +
    clamp(b).toString(16).padStart(2, "0")
  );
}

export function relativeLuminance({ r, g, b }) {
  const channel = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function pickReadableTextColor(bgHex, preferredHex = null) {
  const bgLum = relativeLuminance(hexToRgb(bgHex));
  if (preferredHex) {
    const prefLum = relativeLuminance(hexToRgb(preferredHex));
    const ratio = (Math.max(bgLum, prefLum) + 0.05) / (Math.min(bgLum, prefLum) + 0.05);
    if (ratio >= 4.2) return preferredHex;
  }
  return bgLum > 0.48 ? "#111814" : "#f8faf9";
}

export function colorDistance(c1, c2) {
  const dr = c1.r - c2.r;
  const dg = c1.g - c2.g;
  const db = c1.b - c2.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Estimates the median border color from sampled RGBA border pixels.
 */
export function computeMedianColor(samples) {
  if (!samples || samples.length === 0) return { r: 255, g: 255, b: 255 };
  const rs = samples.map((s) => s.r).sort((a, b) => a - b);
  const gs = samples.map((s) => s.g).sort((a, b) => a - b);
  const bs = samples.map((s) => s.b).sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  return { r: rs[mid], g: gs[mid], b: bs[mid] };
}
