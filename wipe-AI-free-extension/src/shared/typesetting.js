import { sanitizeBubbleText } from "./textSanitizer.js";

/**
 * Zero Mid-Word Breaking Vietnamese Comic Typesetter & Original-Scale Font Matcher:
 *
 * IRON RULE: NEVER splits a Vietnamese (or Latin) word across lines!
 * - Strict whitespace tokenization (`tokenizeVietnameseWords`), gluing punctuation onto the
 *   preceding word so punctuation never starts a new line.
 * - Smart Aspect Adaptation for narrow vertical Manga boxes (e.g. 32x240px Japanese columns):
 *   expands usable horizontal width cleanly while binary-searching fontSize so 100% of words
 *   stay intact and readable.
 * - Original-Scale Font Matching (`computeOriginalScaleFontSize`): scales font proportionally
 *   to Gemini's `s` (1..4), real box dimensions, and display resolution.
 * - Balanced DP multi-line layout (no 1-word vertical columns or dangling orphans).
 */

export function defaultMeasureText(text, fontSize) {
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === " ") width += fontSize * 0.28;
    else if (/[ilI1!.,;:'|]/.test(ch)) width += fontSize * 0.31;
    else if (/[mwMW]/.test(ch)) width += fontSize * 0.84;
    else if (/[A-ZĐÂĂÊÔƠƯÁÀẢÃẠẤẦẨẪẬẮẰẲẴẶÉÈẺẼẸẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌỐỒỔỖỘỚỜỞỠỢÚÙỦŨỤỨỪỬỮỰÝỲỶỸỴ]/.test(ch)) {
      width += fontSize * 0.68;
    } else if (ch.charCodeAt(0) > 0x2e00) {
      width += fontSize * 0.98;
    } else {
      width += fontSize * 0.56;
    }
  }
  return width;
}

/**
 * Strict word-level tokenizer:
 * - Splits ONLY at whitespace.
 * - Glues standalone trailing punctuation tokens (`...`, `?`, `!`, `,`, `.`, `:`, `;`, `”`, `)`, `>`)
 *   to the preceding word so punctuation never falls alone onto a new line.
 * - Glues standalone opening brackets (`<`, `(`, `“`, `「`, `『`) to the following word.
 */
export function tokenizeVietnameseWords(text) {
  const raw = String(text ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (raw.length <= 1) return raw;

  const glued = [];
  for (let i = 0; i < raw.length; i++) {
    const tok = raw[i];
    const isTrailingPunct = /^[.,!?;:…'"”’)\]}>]+$/.test(tok);
    if (isTrailingPunct && glued.length > 0) {
      glued[glued.length - 1] += tok;
      continue;
    }
    const isOpeningPunct = /^[(\[{<“‘「『]+$/.test(tok);
    if (isOpeningPunct && i + 1 < raw.length) {
      raw[i + 1] = tok + raw[i + 1];
      continue;
    }
    glued.push(tok);
  }
  return glued;
}

/**
 * Estimates the ideal starting `targetFontSize` matching the original lettering scale:
 * - `fontScale` (`s` from Gemini): 1 = small/footnote, 2 = normal dialogue, 3 = large/emphatic, 4 = huge shout/title
 * - Adapts to rendered display width (`renderedWidth / 800`) and box area.
 */
export function computeOriginalScaleFontSize({
  boxWidth = 140,
  boxHeight = 100,
  fontScale = 2,
  renderedWidth = 800,
  isManhwa = false,
  type = "speech",
  originalLineHeightPx = null,
  textLength = 0
} = {}) {
  const s = Math.max(1, Math.min(4, Math.round(Number(fontScale) || 2)));
  const scaleFactors = { 1: 0.78, 2: 1.0, 3: 1.3, 4: 1.62 };
  const displayScale = Math.max(0.75, Math.min(1.65, (Number(renderedWidth) || 800) / 800));
  const basePx = isManhwa ? 17.5 : 15;

  // Box-area hint prevents giant font in tiny boxes or microscopic font in huge game/shout boxes
  const diag = Math.sqrt(Math.max(100, boxWidth * boxHeight));
  const boxHint = Math.max(12, Math.min(48, diag * 0.165));

  let target = basePx * displayScale * scaleFactors[s];
  if (type === "sfx" || type === "floating") target *= 1.15;
  if (type === "narration") target *= 0.96;

  // ProportionalScaleEngine: when real pixel-measured `originalLineHeightPx` is available,
  // anchor strongly toward the TRUE original lettering height so game UI boxes (`EXP1 【Toyota】`)
  // and bold speech bubbles render at accurate proportional scale!
  let blended;
  const measured = Number(originalLineHeightPx);
  if (Number.isFinite(measured) && measured >= 8 && measured <= 68) {
    const pixelTarget = measured * 0.94 * (s === 4 ? 1.12 : s === 3 ? 1.05 : s === 1 ? 0.9 : 1.0);
    blended = pixelTarget * 0.65 + target * 0.25 + boxHint * 0.1;
  } else {
    blended = target * 0.62 + boxHint * 0.38;
  }

  // Short concise labels inside spacious boxes (e.g. game boxes `EXP1 【Toyota】`) scale up cleanly
  if (textLength > 0 && textLength <= 24 && boxWidth >= 110 && boxHeight >= 46) {
    const spaciousHint = Math.min(36, Math.max(16, Math.min(boxHeight * 0.42, (boxWidth / Math.max(6, textLength)) * 1.45)));
    blended = Math.max(blended, spaciousHint * 0.85);
  }

  const minClamp = s === 1 ? 10 : s === 2 ? 13 : s === 3 ? 17 : 22;
  const maxClamp = s === 1 ? 20 : s === 2 ? 32 : s === 3 ? 42 : 56;
  return Math.round(Math.max(minClamp, Math.min(maxClamp, blended)) * 2) / 2;
}

/**
 * Strict word-only greedy line wrapper — NEVER splits any word mid-word!
 */
export function wrapTextLines(text, maxWidth, fontSize, measure = defaultMeasureText) {
  const safeMax = Math.max(12, maxWidth);
  const paragraphs = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const lines = [];

  for (const para of paragraphs) {
    const words = tokenizeVietnameseWords(para);
    if (words.length === 0) continue;

    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (!current || measure(candidate, fontSize) <= safeMax) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [String(text ?? "").trim()];
}

const REAL_CTX_MEASURE_CACHE = new Map();
const MAX_MEASURE_CACHE_ENTRIES = 4096;

/**
 * Pure Word-Level Balanced DP Line Wrapping (Zero Mid-Word Breaking!):
 * Every token stays 100% intact. Precomputes word prefix widths in O(N) so the DP
 * inner loop uses O(1) arithmetic (ZERO O(N^2) `ctx.measureText` / HarfBuzz shaping calls!).
 */
export function wrapTextLinesBalanced(text, maxWidth, fontSize, measure = defaultMeasureText) {
  const safeMax = Math.max(12, maxWidth);
  const paragraphs = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const allLines = [];

  for (const para of paragraphs) {
    const words = tokenizeVietnameseWords(para);
    const n = words.length;
    if (n === 0) continue;
    if (n === 1) {
      allLines.push(words[0]);
      continue;
    }

    const spaceW = Math.max(1, measure(" ", fontSize));
    const wordW = new Float64Array(n);
    const prefixW = new Float64Array(n + 1);
    for (let t = 0; t < n; t++) {
      const ww = measure(words[t], fontSize);
      wordW[t] = ww;
      prefixW[t + 1] = prefixW[t] + ww;
    }

    const fullWidth = prefixW[n] + (n - 1) * spaceW;
    if (fullWidth <= safeMax) {
      allLines.push(words.join(" "));
      continue;
    }

    // Fast O(N) greedy line count using pre-measured word widths (0 extra measureText calls!)
    let greedyCount = 1;
    let curW = wordW[0];
    for (let t = 1; t < n; t++) {
      if (curW + spaceW + wordW[t] <= safeMax) {
        curW += spaceW + wordW[t];
      } else {
        greedyCount++;
        curW = wordW[t];
      }
    }
    const k = Math.max(2, greedyCount);
    const idealWidth = Math.min(safeMax, fullWidth / k);

    const dp = new Float64Array(n + 1).fill(Infinity);
    const lineCount = new Int32Array(n + 1).fill(0);
    const nextBreak = new Int32Array(n + 1).fill(n);
    dp[n] = 0;

    for (let i = n - 1; i >= 0; i--) {
      for (let j = i; j < n; j++) {
        const w = prefixW[j + 1] - prefixW[i] + (j - i) * spaceW;
        if (j > i && w > safeMax) break;

        const wordsOnLine = j - i + 1;
        const isLastLine = j === n - 1;
        const diff = idealWidth - w;
        let cost = diff * diff;

        const totalLinesFromHere = 1 + lineCount[j + 1];
        if (totalLinesFromHere > k) {
          cost += safeMax * safeMax * 1.45;
        }

        // Strongly discourage lonely 1-word lines when balancing multiple words
        if (wordsOnLine === 1 && w < safeMax * 0.62 && n >= 3) {
          cost += safeMax * safeMax * (isLastLine ? 1.15 : 0.72);
        }

        // Gentle oval/diamond shaping for 3+ lines
        if (k >= 3) {
          const isTop = i === 0;
          if ((isTop || isLastLine) && w > idealWidth * 1.12) {
            cost += (w - idealWidth) * (w - idealWidth) * 0.45;
          } else if (!isTop && !isLastLine && w < idealWidth * 0.78) {
            cost += (idealWidth - w) * (idealWidth - w) * 0.35;
          }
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
    let lineGuard = 0;
    while (idx < n && ++lineGuard <= 30) {
      const end = Math.max(idx + 1, nextBreak[idx]);
      allLines.push(words.slice(idx, end).join(" "));
      idx = end;
    }
    if (idx < n && allLines.length > 0) {
      allLines[allLines.length - 1] += " " + words.slice(idx).join(" ");
    }
  }

  if (allLines.length > 30) allLines.length = 30;
  return allLines.length > 0 ? allLines : [String(text ?? "").trim()];
}

function makeMeasurer(ctxOrMeasure, options = {}) {
  if (typeof ctxOrMeasure === "function") return ctxOrMeasure;
  if (ctxOrMeasure && typeof ctxOrMeasure.measureText === "function") {
    const fontFamily = options.fontFamily || "'WipeBaloo2', 'WipeNunito', sans-serif";
    const fontWeight = options.fontWeight || "700";
    const fontStyle = options.fontStyle || "";
    const isRealBrowserCtx =
      typeof CanvasRenderingContext2D !== "undefined" &&
      ctxOrMeasure instanceof CanvasRenderingContext2D;
    let lastFontSpec = "";

    return (str, sz) => {
      const fontSpec = `${fontStyle}${fontWeight} ${sz}px ${fontFamily}`;
      if (isRealBrowserCtx) {
        const cacheKey = `${fontSpec}\0${str}`;
        const hit = REAL_CTX_MEASURE_CACHE.get(cacheKey);
        if (hit !== undefined) return hit;
        if (lastFontSpec !== fontSpec) {
          ctxOrMeasure.font = fontSpec;
          lastFontSpec = fontSpec;
        }
        const width = ctxOrMeasure.measureText(str).width;
        if (REAL_CTX_MEASURE_CACHE.size >= MAX_MEASURE_CACHE_ENTRIES) {
          REAL_CTX_MEASURE_CACHE.clear();
        }
        REAL_CTX_MEASURE_CACHE.set(cacheKey, width);
        return width;
      }
      if (lastFontSpec !== fontSpec) {
        ctxOrMeasure.font = fontSpec;
        lastFontSpec = fontSpec;
      }
      return ctxOrMeasure.measureText(str).width;
    };
  }
  return options.measureText || defaultMeasureText;
}

/**
 * Primary Zero-Mid-Word-Break Vietnamese Layout Engine (`layoutVietnameseText`):
 *
 * 1) Tokenizes strictly by whole words (never breaks a single Vietnamese word!).
 * 2) Detects narrow vertical Japanese/Chinese boxes (`boxWidth / boxHeight < 0.55`) and
 *    automatically computes an adapted safe width (`layoutWidth`) large enough to hold the
 *    longest Vietnamese word cleanly + readable multi-word lines without grotesque narrow columns.
 * 3) Binary-searches `fontSize` up to `targetFontSize` (or `maxFontSize`) so EVERY word fits
 *    intact (`longestWordWidth <= availW`) and `lines.length * lineHeight <= availH`, targeting
 *    ~75–88% box fill matching original comic font scale.
 */
export function layoutVietnameseText(ctxOrMeasure, text, boxWidth, boxHeight, targetFontSize = null, options = {}) {
  const cleanText = sanitizeBubbleText(text ?? "");
  const measure = makeMeasurer(ctxOrMeasure, options);
  const lineHeightFactor = options.lineHeight ?? 1.22;
  const preferredMin = Math.max(9, options.minFontSize ?? 10);
  const hardFloor = Math.max(8, Math.min(preferredMin, 8.5));

  const rawW = Math.max(16, Math.min(4096, Number.isFinite(Number(boxWidth)) ? Number(boxWidth) : 60));
  const rawH = Math.max(16, Math.min(4096, Number.isFinite(Number(boxHeight)) ? Number(boxHeight) : 40));

  if (!cleanText) {
    return {
      fontSize: preferredMin,
      lines: [],
      lineHeight: preferredMin * lineHeightFactor,
      layoutWidth: rawW,
      layoutHeight: rawH,
      maxLineWidth: 0,
      fits: true
    };
  }

  const words = tokenizeVietnameseWords(cleanText);
  const longestWord = words.reduce((a, b) => (measure(b, 16) > measure(a, 16) ? b : a), words[0] || "");

  // Smart Aspect Adaptation for narrow vertical Japanese/Chinese speech columns (e.g., 32x240px)
  const isVerticalNarrow = rawW / rawH < 0.55;
  const maxAllowedW = Math.max(
    rawW,
    options.maxExpandedWidth ??
      (isVerticalNarrow
        ? Math.min(Math.max(rawW * 2.8, 128), Math.max(140, rawH * 0.72))
        : rawW * 1.12)
  );

  // Target ideal font size (from original-scale estimator or box bounds)
  const desiredMax = Math.max(
    preferredMin,
    Math.min(
      options.maxFontSize ?? (targetFontSize ? Math.max(targetFontSize * 1.18, 28) : 34),
      Math.max(preferredMin, Math.floor(rawH * 0.65))
    )
  );
  const idealTarget = targetFontSize
    ? Math.max(preferredMin, Math.min(desiredMax, Number(targetFontSize)))
    : desiredMax;

  // Determine adapted box width: widen narrow vertical boxes enough for intact readable words
  const padXFor = (w) => options.paddingX ?? Math.max(4, Math.min(12, w * 0.07));
  const padYFor = (h) => options.paddingY ?? Math.max(4, Math.min(12, h * 0.06));

  let effectiveW = rawW;
  if (isVerticalNarrow) {
    // At a readable 13px target, give vertical Manga columns enough width for ~2-3 Vietnamese words per line
    const minWordW = measure(longestWord, Math.min(13, idealTarget));
    const desiredVerticalW = Math.max(minWordW + 18, Math.sqrt(rawW * rawH) * 0.88, 92);
    effectiveW = Math.min(maxAllowedW, Math.max(rawW, desiredVerticalW));
  } else {
    // Even on normal boxes, ensure the longest word can fit at hardFloor without EVER splitting
    const minNeededForLongest = measure(longestWord, preferredMin) + padXFor(rawW) * 2 + 2;
    if (minNeededForLongest > effectiveW) {
      effectiveW = Math.min(Math.max(maxAllowedW, minNeededForLongest), minNeededForLongest);
    }
  }

  const paddingX = padXFor(effectiveW);
  const paddingY = padYFor(rawH);
  const availW = Math.max(16, effectiveW - paddingX * 2);
  const availH = Math.max(14, rawH - paddingY * 2);

  const trySize = (size, maxW) => {
    // STRICT INVARIANT: longest single word MUST fit intact on 1 line!
    if (measure(longestWord, size) > maxW + 0.5) return null;
    const lines = wrapTextLinesBalanced(cleanText, maxW, size, measure);
    const totalH = lines.length * size * lineHeightFactor;
    if (totalH > availH + 0.5) return null;
    for (const line of lines) {
      if (measure(line, size) > maxW + 1) return null;
    }
    return lines;
  };

  // Hard-capped binary search (<= 12 steps, guaranteed finite bounds, zero infinite loop risk!)
  const searchRange = (loInit, hiInit, maxW) => {
    let lo = Number.isFinite(loInit) ? Math.max(hardFloor, loInit) : preferredMin;
    let hi = Number.isFinite(hiInit) ? Math.min(96, hiInit) : preferredMin;
    let bestSize = 0;
    let bestLines = null;
    let steps = 0;
    while (lo <= hi && ++steps <= 12) {
      const mid = Math.round(((lo + hi) / 2) * 4) / 4;
      const lines = trySize(mid, maxW);
      if (lines) {
        bestSize = mid;
        bestLines = lines;
        const nextLo = mid + 0.5;
        if (nextLo <= lo) break;
        lo = nextLo;
      } else {
        const nextHi = mid - 0.5;
        if (nextHi >= hi) break;
        hi = nextHi;
      }
    }
    return bestLines ? { size: Math.round(bestSize * 2) / 2, lines: bestLines.slice(0, 30) } : null;
  };

  let hit = searchRange(preferredMin, idealTarget, availW);

  // If still room to fill nicely (when targetFontSize wasn't explicitly constrained low), allow slight upscale up to desiredMax
  if (!hit && effectiveW < maxAllowedW) {
    effectiveW = maxAllowedW;
    const expandedAvailW = Math.max(16, effectiveW - padXFor(effectiveW) * 2);
    hit = searchRange(preferredMin, idealTarget, expandedAvailW);
  }

  // Softly step down to hardFloor (8.5px) while strictly keeping every word intact
  if (!hit) {
    const finalAvailW = Math.max(16, effectiveW - padXFor(effectiveW) * 2);
    for (let sz = preferredMin - 0.5; sz >= hardFloor; sz -= 0.5) {
      const lines = trySize(sz, finalAvailW);
      if (lines) {
        hit = { size: sz, lines };
        break;
      }
    }
  }

  // Final guaranteed word-intact fallback (expands effectiveW to fit longestWord at hardFloor — NEVER splits a word!)
  if (!hit) {
    const sz = hardFloor;
    const neededW = Math.max(effectiveW - padXFor(effectiveW) * 2, measure(longestWord, sz) + 2);
    const lines = wrapTextLinesBalanced(cleanText, neededW, sz, measure);
    const maxLineW = Math.max(...lines.map((l) => measure(l, sz)), 0);
    const layoutW = Math.max(effectiveW, Math.ceil(maxLineW + padXFor(effectiveW) * 2));
    const layoutH = Math.max(rawH, Math.ceil(lines.length * sz * lineHeightFactor + paddingY * 2));
    return {
      fontSize: sz,
      lines,
      lineHeight: sz * lineHeightFactor,
      layoutWidth: layoutW,
      layoutHeight: layoutH,
      maxLineWidth: maxLineW,
      fits: lines.length * sz * lineHeightFactor <= availH + 1
    };
  }

  const maxLineW = Math.max(...hit.lines.map((l) => measure(l, hit.size)), 0);
  // Tighten adapted width nicely around actual text width when expanded on vertical columns (never narrower than rawW)
  const finalLayoutW = isVerticalNarrow
    ? Math.max(rawW, Math.ceil(maxLineW + padXFor(effectiveW) * 2))
    : Math.max(rawW, Math.ceil(maxLineW + padXFor(rawW) * 2));
  const finalLayoutH = Math.max(rawH, Math.ceil(hit.lines.length * hit.size * lineHeightFactor + paddingY * 2));

  return {
    fontSize: hit.size,
    lines: hit.lines,
    lineHeight: hit.size * lineHeightFactor,
    layoutWidth: finalLayoutW,
    layoutHeight: finalLayoutH,
    maxLineWidth: maxLineW,
    fits: true
  };
}

/**
 * Compatibility wrapper delegating directly to `layoutVietnameseText` (100% word-locked).
 */
export function fitTextToBox(text, boxWidth, boxHeight, options = {}) {
  const res = layoutVietnameseText(
    options.measureText || defaultMeasureText,
    text,
    boxWidth,
    boxHeight,
    options.targetFontSize ?? options.maxFontSize ?? null,
    options
  );
  return res;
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
  return 0.2126 * channel(r) + 0.587 * channel(g) + 0.114 * channel(b);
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
