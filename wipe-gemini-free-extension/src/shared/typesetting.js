/**
 * Pro Manga Auto-Typesetting Engine:
 * - Balanced Greedy / Knuth-style dynamic programming line wrapping
 *   (oval/diamond silhouette matching speech bubbles, avoiding 1-word columns & orphan lines)
 * - Binary-search optimal font sizing (11px–32px, lineHeight 1.22)
 * - WCAG luminance & color contrast helpers
 */

export function defaultMeasureText(text, fontSize) {
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === " ") width += fontSize * 0.28;
    else if (/[ilI1!.,;:'|]/.test(ch)) width += fontSize * 0.3;
    else if (/[mwMW]/.test(ch)) width += fontSize * 0.84;
    else if (/[A-ZĐÂĂÊÔƠƯÁÀẢÃẠ]/.test(ch)) width += fontSize * 0.66;
    else if (ch.charCodeAt(0) > 0x2e00) width += fontSize * 0.98;
    else width += fontSize * 0.56;
  }
  return width;
}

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
 * Simple greedy wrap (used as fast baseline & minimum-line-count lower bound).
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
 * Knuth-Plass-inspired Balanced Line Wrapping for Manga speech bubbles.
 *
 * Splits words into balanced lines of near-equal width (oval/diamond shape)
 * while heavily penalizing:
 *  - 1-word vertical columns when multiple words can fit
 *  - orphan single short words dangling on the last line
 */
export function wrapTextLinesBalanced(text, maxWidth, fontSize, measure = defaultMeasureText) {
  const safeMax = Math.max(12, maxWidth);
  const paragraphs = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const allLines = [];

  for (const para of paragraphs) {
    const rawWords = para.trim().split(/\s+/).filter(Boolean);
    if (rawWords.length === 0) continue;

    // Pre-split any super-long token that alone exceeds safeMax
    const words = [];
    for (const w of rawWords) {
      if (measure(w, fontSize) <= safeMax) {
        words.push(w);
      } else {
        words.push(...splitLongWord(w, safeMax, fontSize, measure));
      }
    }

    const n = words.length;
    if (n <= 1) {
      allLines.push(words[0]);
      continue;
    }

    const fullWidth = measure(words.join(" "), fontSize);
    if (fullWidth <= safeMax) {
      allLines.push(words.join(" "));
      continue;
    }

    // Estimate target line count from greedy minimum lines
    const greedyLines = wrapTextLines(words.join(" "), safeMax, fontSize, measure);
    const k = Math.max(2, greedyLines.length);
    const idealWidth = Math.min(safeMax, fullWidth / k);

    // Precompute line widths for subarrays [i..j]
    const dp = new Float64Array(n + 1).fill(Infinity);
    const lineCount = new Int32Array(n + 1).fill(0);
    const nextBreak = new Int32Array(n + 1).fill(n);
    dp[n] = 0;

    for (let i = n - 1; i >= 0; i--) {
      let lineStr = "";
      for (let j = i; j < n; j++) {
        lineStr = j === i ? words[j] : `${lineStr} ${words[j]}`;
        const w = measure(lineStr, fontSize);
        if (j > i && w > safeMax) break;

        const wordsOnLine = j - i + 1;
        const isLastLine = j === n - 1;
        const diff = idealWidth - w;
        let cost = diff * diff;

        // Penalize unnecessary extra lines beyond minimum greedy line count
        const totalLinesFromHere = 1 + lineCount[j + 1];
        if (totalLinesFromHere > k) {
          cost += safeMax * safeMax * 1.4;
        }

        // Strongly penalize 1-word lines (prevents ugly 1-word vertical columns & orphans)
        if (wordsOnLine === 1 && w < safeMax * 0.62 && n >= 3) {
          cost += safeMax * safeMax * (isLastLine ? 0.95 : 0.65);
        }

        // Mildly prefer middle lines slightly wider than top/bottom (classic oval bubble!)
        if (isLastLine && w > idealWidth * 1.15) {
          cost += (w - idealWidth) * (w - idealWidth) * 0.4;
        }

        const totalCost = cost + dp[j + 1];
        if (totalCost < dp[i]) {
          dp[i] = totalCost;
          nextBreak[i] = j + 1;
          lineCount[i] = totalLinesFromHere;
        }
      }
    }

    let idx = 0;
    while (idx < n) {
      const end = Math.max(idx + 1, nextBreak[idx]);
      allLines.push(words.slice(idx, end).join(" "));
      idx = end;
    }
  }

  return allLines.length > 0 ? allLines : [String(text ?? "").trim()];
}

/**
 * Counts how many lines have only 1 short word (quality metric used during font fitting).
 */
function countAwkwardSingleWordLines(lines, maxWidth, fontSize, measure) {
  if (lines.length <= 1) return 0;
  let bad = 0;
  for (const line of lines) {
    if (!line.includes(" ") && measure(line, fontSize) < maxWidth * 0.55) {
      bad++;
    }
  }
  return bad;
}

/**
 * Uses binary search to find the largest font size between [minFontSize, maxFontSize]
 * (default 11px–32px, lineHeight 1.22) with balanced line wrapping so text fills the
 * speech bubble cleanly without awkward 1-word vertical columns.
 */
export function fitTextToBox(text, boxWidth, boxHeight, options = {}) {
  const cleanText = String(text ?? "").trim();
  const preferredMin = Math.max(8, options.minFontSize ?? 11);
  const hardFloor = Math.max(7, Math.min(preferredMin, 9));
  const paddingX = options.paddingX ?? Math.max(4, Math.min(14, boxWidth * 0.08));
  const paddingY = options.paddingY ?? Math.max(4, Math.min(14, boxHeight * 0.08));
  const lineHeightFactor = options.lineHeight ?? 1.22;
  const maxFontSize = Math.max(
    preferredMin,
    Math.min(options.maxFontSize ?? 32, Math.floor(boxHeight * 0.65))
  );
  const measure = options.measureText || defaultMeasureText;

  const availW = Math.max(18, boxWidth - paddingX * 2);
  const availH = Math.max(14, boxHeight - paddingY * 2);

  if (!cleanText) {
    return { fontSize: preferredMin, lines: [], lineHeight: preferredMin * lineHeightFactor, fits: true };
  }

  const wordCount = cleanText.split(/\s+/).filter(Boolean).length;

  const evaluateSize = (size) => {
    const lines = wrapTextLinesBalanced(cleanText, availW, size, measure);
    const totalHeight = lines.length * size * lineHeightFactor;
    if (totalHeight > availH + 0.5) return null;
    for (const line of lines) {
      if (measure(line, size) > availW + 1) return null;
    }
    // Reject ugly 1-word vertical column layouts when we still have room to shrink slightly
    if (wordCount >= 3 && lines.length >= 3) {
      const awkward = countAwkwardSingleWordLines(lines, availW, size, measure);
      if (awkward >= Math.ceil(lines.length * 0.65) && size > preferredMin + 1) {
        return null;
      }
    }
    return lines;
  };

  let lo = preferredMin;
  let hi = maxFontSize;
  let bestSize = 0;
  let bestLines = null;

  while (lo <= hi) {
    const mid = Math.floor((lo + hi) * 2) / 4;
    const lines = evaluateSize(mid);
    if (lines) {
      bestSize = mid;
      bestLines = lines;
      lo = mid + 0.5;
    } else {
      hi = mid - 0.5;
    }
  }

  if (bestLines) {
    const rounded = Math.max(preferredMin, Math.round(bestSize * 2) / 2);
    return {
      fontSize: rounded,
      lines: bestLines,
      lineHeight: rounded * lineHeightFactor,
      fits: true
    };
  }

  // Softly step down to hardFloor (9px) for very cramped bubbles
  for (let sz = preferredMin - 0.5; sz >= hardFloor; sz -= 0.5) {
    const lines = wrapTextLinesBalanced(cleanText, availW, sz, measure);
    const fitsH = lines.length * sz * lineHeightFactor <= availH + 0.5;
    const fitsW = lines.every((l) => measure(l, sz) <= availW + 1);
    if (fitsH && fitsW) {
      return { fontSize: sz, lines, lineHeight: sz * lineHeightFactor, fits: true };
    }
  }

  const fallbackLines = wrapTextLinesBalanced(cleanText, availW, hardFloor, measure);
  return {
    fontSize: hardFloor,
    lines: fallbackLines,
    lineHeight: hardFloor * lineHeightFactor,
    fits: fallbackLines.length * hardFloor * lineHeightFactor <= availH + 1
  };
}

export function hexToRgb(hex) {
  const clean = String(hex || "#ffffff").replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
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

export function computeMedianColor(samples) {
  if (!samples || samples.length === 0) return { r: 255, g: 255, b: 255 };
  const rs = samples.map((s) => s.r).sort((a, b) => a - b);
  const gs = samples.map((s) => s.g).sort((a, b) => a - b);
  const bs = samples.map((s) => s.b).sort((a, b) => a - b);
  const mid = Math.floor(samples.length / 2);
  return { r: rs[mid], g: gs[mid], b: bs[mid] };
}
