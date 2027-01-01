import { colorDistance, computeMedianColor, hexToRgb, rgbToHex } from "./typesetting.js";
import { computeIoU, computeBoxIntersection, computeBoxArea } from "./slicing.js";

/**
 * Pure pixel-level Comic Inpainting, No-Box SFX Guard, Collision Avoidance,
 * Full-Bubble Bounded Interior Flood-Fill, and White-Margin Adjacent-Line Eraser.
 */

export const YELLOW_INDICATOR_COLOR = "#FACC15";
export const YELLOW_INDICATOR_GLOW = "rgba(250, 204, 21, 0.85)";
export const ERROR_INDICATOR_COLOR = "#EF4444";
export const DEFAULT_DARK_BG_TEXT_COLOR = "#FFE600";
export const DARK_BG_TEXT_STROKE_COLOR = "#09090B";

export function pixelLuminance(r, g, b) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Measures the TRUE original lettering line thickness (`originalLineHeightPx`) inside a box
 * BEFORE wiping using ink projection profiles (supports both horizontal English/Korean/Vietnamese
 * lines and vertical Japanese/Chinese columns!).
 * Used by `ProportionalScaleEngine` so game boxes like `EXP1 【Toyota】` match the original
 * bold lettering size instead of shrinking microscopic!
 */
export function measureOriginalInkLineHeightPx(srcRgba, width, height, darkBg = false) {
  if (!srcRgba || width < 10 || height < 10) return null;
  const x0 = Math.floor(width * 0.08);
  const x1 = Math.max(x0 + 2, Math.ceil(width * 0.92));
  const y0 = Math.floor(height * 0.08);
  const y1 = Math.max(y0 + 2, Math.ceil(height * 0.92));
  const spanW = Math.max(1, x1 - x0);
  const spanH = Math.max(1, y1 - y0);

  const isInk = (idx) => {
    const lum = pixelLuminance(srcRgba[idx], srcRgba[idx + 1], srcRgba[idx + 2]);
    return darkBg ? lum >= 165 : lum <= 135;
  };

  // Horizontal row projection -> detects horizontal lines of text
  const rowCounts = new Int32Array(spanH);
  const colCounts = new Int32Array(spanW);
  for (let y = y0; y < y1; y++) {
    let rc = 0;
    for (let x = x0; x < x1; x++) {
      const idx = (y * width + x) * 4;
      if (isInk(idx)) {
        rc++;
        colCounts[x - x0]++;
      }
    }
    rowCounts[y - y0] = rc;
  }

  const extractBands = (counts, orthSpan) => {
    const minPx = Math.max(2, Math.floor(orthSpan * 0.025));
    const maxPx = Math.ceil(orthSpan * 0.88);
    const bands = [];
    let run = 0;
    for (let i = 0; i < counts.length; i++) {
      if (counts[i] >= minPx && counts[i] <= maxPx) {
        run++;
      } else {
        if (run >= 5) bands.push(run);
        run = 0;
      }
    }
    if (run >= 5) bands.push(run);
    return bands;
  };

  const hBands = extractBands(rowCounts, spanW);
  const vBands = extractBands(colCounts, spanH);

  // Pick horizontal bands if aspect >= 0.65 or horizontal clearly segmented; else vertical columns
  const useVertical = width / height < 0.62 && vBands.length > hBands.length;
  const chosen = useVertical ? vBands : hBands.length > 0 ? hBands : vBands;
  if (chosen.length === 0) return null;

  chosen.sort((a, b) => a - b);
  const medianBand = chosen[Math.floor(chosen.length * 0.5)];
  // Guard against solid artwork fills returning 90% of box height
  const maxReasonable = Math.min(height, width) * 0.68;
  if (medianBand < 5 || medianBand > maxReasonable) return null;
  return {
    lineHeightPx: medianBand,
    lineCount: chosen.length,
    orientation: useVertical ? "vertical" : "horizontal"
  };
}

/**
 * Classifies the TRUE interior polarity of a speech/thought bubble by measuring pixel brightness
 * strictly inside the inner 56% core (ignoring any spiky black outer aura!):
 *  - Spiky black halo with WHITE center (`centerCleanLum >= 165` & >=25% white core)
 *    -> `effectiveDarkBg: false` (wipe ONLY white center, keep black spikes 100% intact, draw `#111111` text!)
 *  - Solid dark / black bubble (`centerCleanLum < 115` or `darkBgHint && centerCleanLum < 165`)
 *    -> `effectiveDarkBg: true` (clean `#111111` fill + bright `#FFE600` text with `#09090B` outline!)
 */
export function classifyBubbleInterior({
  srcRgba = null,
  patchW = 0,
  patchH = 0,
  darkBgHint = false,
  darkBgTextColor = DEFAULT_DARK_BG_TEXT_COLOR
} = {}) {
  const safeYellow = /^#[0-9a-f]{6}$/i.test(String(darkBgTextColor || ""))
    ? darkBgTextColor
    : DEFAULT_DARK_BG_TEXT_COLOR;

  if (!srcRgba || patchW < 6 || patchH < 6) {
    const effDark = Boolean(darkBgHint);
    return {
      effectiveDarkBg: effDark,
      isSpikyWhiteCenter: false,
      centerLum: effDark ? 20 : 250,
      textColor: effDark ? safeYellow : "#111111",
      strokeColor: effDark ? DARK_BG_TEXT_STROKE_COLOR : null
    };
  }

  const x0 = Math.floor(patchW * 0.22);
  const x1 = Math.max(x0 + 1, Math.ceil(patchW * 0.78));
  const y0 = Math.floor(patchH * 0.22);
  const y1 = Math.max(y0 + 1, Math.ceil(patchH * 0.78));
  const stepX = Math.max(1, Math.floor((x1 - x0) / 16));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 16));

  const lums = [];
  let whiteCount = 0;
  for (let y = y0; y < y1; y += stepY) {
    for (let x = x0; x < x1; x += stepX) {
      const i = (y * patchW + x) * 4;
      const lum = pixelLuminance(srcRgba[i], srcRgba[i + 1], srcRgba[i + 2]);
      lums.push(lum);
      if (lum >= 185) whiteCount++;
    }
  }

  if (lums.length === 0) {
    const effDark = Boolean(darkBgHint);
    return {
      effectiveDarkBg: effDark,
      isSpikyWhiteCenter: false,
      centerLum: effDark ? 20 : 250,
      textColor: effDark ? safeYellow : "#111111",
      strokeColor: effDark ? DARK_BG_TEXT_STROKE_COLOR : null
    };
  }

  lums.sort((a, b) => a - b);
  // 78th-percentile luminance cleanly ignores dark original text strokes inside a white bubble
  const p78Lum = lums[Math.min(lums.length - 1, Math.floor(lums.length * 0.78))];
  const whiteRatio = whiteCount / lums.length;

  // White interior (including spiky black-halo bubbles with white core!)
  if (p78Lum >= 165 && whiteRatio >= 0.25) {
    return {
      effectiveDarkBg: false,
      isSpikyWhiteCenter: Boolean(darkBgHint),
      centerLum: p78Lum,
      textColor: "#111111",
      strokeColor: null
    };
  }

  // Truly solid black / dark background bubble
  if (p78Lum < 115 || (darkBgHint && p78Lum < 165)) {
    return {
      effectiveDarkBg: true,
      isSpikyWhiteCenter: false,
      centerLum: p78Lum,
      textColor: safeYellow,
      strokeColor: DARK_BG_TEXT_STROKE_COLOR
    };
  }

  return {
    effectiveDarkBg: false,
    isSpikyWhiteCenter: false,
    centerLum: p78Lum,
    textColor: "#111111",
    strokeColor: null
  };
}

/**
 * Resolves exact canvas fill + stroke parameters for Group A bubbles:
 *  - Dark/Black background -> bright yellow (`#FFE600` / user color) + `#09090B` outline `max(3, fontSize * 0.18)`
 *  - Light/White background -> crisp `#111111` bold ink (no muddy halo)
 */
export function resolveBubbleTextStyle({
  effectiveDarkBg = false,
  darkBgTextColor = DEFAULT_DARK_BG_TEXT_COLOR,
  fontSize = 16
} = {}) {
  if (effectiveDarkBg) {
    const fillColor = /^#[0-9a-f]{6}$/i.test(String(darkBgTextColor || ""))
      ? darkBgTextColor
      : DEFAULT_DARK_BG_TEXT_COLOR;
    return {
      fillColor,
      strokeColor: DARK_BG_TEXT_STROKE_COLOR,
      strokeWidth: Math.max(3, fontSize * 0.18),
      lineJoin: "round"
    };
  }
  return {
    fillColor: "#111111",
    strokeColor: null,
    strokeWidth: 0,
    lineJoin: "round"
  };
}

/**
 * Auto-Guard (Section 1.2):
 * Decides whether a block MUST render as No-Box Overlay (text + thick outline stroke ONLY,
 * ZERO background box/blur/gradient) to prevent covering artwork or character faces.
 *
 * Triggers whenever:
 *  - `type` is `"sfx"` or `"floating"`
 *  - `box_2d` covers > 25% of the entire page area (abnormal giant box over artwork)
 *  - Interior pixels have high multi-color artwork variance (not a solid light/dark bubble)
 */
export function shouldForceNoBoxOverlay({
  box2d,
  srcRgba = null,
  patchW = 0,
  patchH = 0,
  type = "speech"
}) {
  if (type === "sfx" || type === "floating") return true;

  if (Array.isArray(box2d) && box2d.length === 4) {
    const areaFrac =
      (Math.abs(box2d[2] - box2d[0]) * Math.abs(box2d[3] - box2d[1])) / 1_000_000;
    if (areaFrac > 0.25) return true;
  }

  if (srcRgba && patchW >= 8 && patchH >= 8) {
    const stepX = Math.max(1, Math.floor(patchW / 24));
    const stepY = Math.max(1, Math.floor(patchH / 24));
    let count = 0;
    let sumLum = 0;
    let sumLumSq = 0;
    let colorfulCount = 0;
    let uniformWhiteCount = 0;
    let uniformDarkCount = 0;

    for (let y = 0; y < patchH; y += stepY) {
      for (let x = 0; x < patchW; x += stepX) {
        const i = (y * patchW + x) * 4;
        const r = srcRgba[i], g = srcRgba[i + 1], b = srcRgba[i + 2];
        const lum = pixelLuminance(r, g, b);
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const chroma = maxC - minC;
        count++;
        sumLum += lum;
        sumLumSq += lum * lum;
        if (chroma >= 28) colorfulCount++;
        if (lum >= 215 && chroma < 24) uniformWhiteCount++;
        if (lum <= 55 && chroma < 24) uniformDarkCount++;
      }
    }

    if (count >= 16) {
      const mean = sumLum / count;
      const stdDev = Math.sqrt(Math.max(0, sumLumSq / count - mean * mean));
      const colorfulRatio = colorfulCount / count;
      const uniformRatio = Math.max(uniformWhiteCount, uniformDarkCount) / count;
      // Detailed multi-color artwork/faces with very little uniform speech-bubble background
      if (colorfulRatio > 0.35 && uniformRatio < 0.38 && stdDev > 36) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Collision Avoidance (Section 1.3):
 * Prevents SFX / floating text from overlapping Group A speech/thought/narration bubbles.
 * Shifts colliding SFX cleanly to the nearest free margin outside the bubble (or hides it
 * if completely engulfed inside bubbles).
 */
export function resolveSfxBubbleCollisions(sfxBlocks, speechBlocks) {
  const speeches = (speechBlocks || []).filter((b) => Array.isArray(b?.box_2d));
  return (sfxBlocks || []).map((sfx) => {
    const box = sfx.box_2d;
    if (!Array.isArray(box) || speeches.length === 0) return { ...sfx, hidden: false };

    const collides = (candidate) => {
      const cy = (candidate[0] + candidate[2]) / 2;
      const cx = (candidate[1] + candidate[3]) / 2;
      const candArea = Math.max(1, computeBoxArea(candidate));
      return speeches.find((sp) => {
        const sb = sp.box_2d;
        const centerInside = cy >= sb[0] - 8 && cy <= sb[2] + 8 && cx >= sb[1] - 8 && cx <= sb[3] + 8;
        if (centerInside) return true;
        if (computeIoU(candidate, sb) > 0.05) return true;
        return computeBoxIntersection(candidate, sb) / candArea > 0.18;
      });
    };

    const hit = collides(box);
    if (!hit) return { ...sfx, hidden: false };

    const h = Math.max(24, box[2] - box[0]);
    const w = Math.max(36, box[3] - box[1]);
    const origCy = (box[0] + box[2]) / 2;
    const origCx = (box[1] + box[3]) / 2;
    const sb = hit.box_2d;
    const gap = 14;

    const clampBox = (y0, x0) => {
      const cy0 = Math.max(10, Math.min(990 - h, Math.round(y0)));
      const cx0 = Math.max(10, Math.min(990 - w, Math.round(x0)));
      return [cy0, cx0, cy0 + h, cx0 + w];
    };

    const candidates = [
      clampBox(sb[0] - h - gap, origCx - w / 2), // above bubble
      clampBox(sb[2] + gap, origCx - w / 2),     // below bubble
      clampBox(origCy - h / 2, sb[1] - w - gap), // left of bubble
      clampBox(origCy - h / 2, sb[3] + gap)      // right of bubble
    ];

    let best = null;
    let bestDist = Infinity;
    for (const cand of candidates) {
      if (collides(cand)) continue;
      const dist = Math.hypot((cand[1] + cand[3]) / 2 - origCx, (cand[0] + cand[2]) / 2 - origCy);
      if (dist < bestDist) {
        bestDist = dist;
        best = cand;
      }
    }

    if (best) {
      return { ...sfx, box_2d: best, shiftedFromCollision: true, hidden: false };
    }
    return { ...sfx, hidden: true };
  });
}

/**
 * White-Margin Adjacent-Line Scanner (Section 2, Layer 3):
 * When a narration/caption block sits on a clean white inter-panel strip (e.g.
 * `MY MOM AND IT WAS THE FIRST TIME` above `I'D EVER SEEN HER SO ANGRY.`),
 * scans upward & downward (up to ±1.5x box height) to detect contiguous horizontal text lines
 * surrounded by clean white background, expanding the wipe box so 0 original lines survive!
 */
export function expandAdjacentWhiteBgLines({
  sampleRgba,
  sampleW,
  sampleH,
  boxRectPx,
  maxGapPx = 26
}) {
  const x0 = Math.max(0, Math.floor(boxRectPx.x0));
  const y0 = Math.max(0, Math.floor(boxRectPx.y0));
  const x1 = Math.min(sampleW, Math.ceil(boxRectPx.x1));
  const y1 = Math.min(sampleH, Math.ceil(boxRectPx.y1));
  const bw = Math.max(1, x1 - x0);
  const bh = Math.max(1, y1 - y0);

  if (!sampleRgba || sampleW < 16 || sampleH < 16) {
    return { expanded: false, rect: { x0, y0, x1, y1 } };
  }

  // Scan horizontal span wider than box to capture wider top/bottom adjacent lines without clipping
  const scanX0 = Math.max(0, Math.floor(x0 - Math.min(180, Math.round(bw * 0.45))));
  const scanX1 = Math.min(sampleW, Math.ceil(x1 + Math.min(180, Math.round(bw * 0.45))));
  const scanW = Math.max(1, scanX1 - scanX0);

  // Confirm surrounding margins on left/right of the text strip are clean white (>= 230 lum)
  const checkWhiteStrip = (yStart, yEnd) => {
    let whitePx = 0;
    let totalPx = 0;
    for (let y = Math.max(0, yStart); y < Math.min(sampleH, yEnd); y += 2) {
      for (const mx of [scanX0 + 1, scanX0 + 4, scanX1 - 2, scanX1 - 5]) {
        if (mx < 0 || mx >= sampleW) continue;
        const i = (y * sampleW + mx) * 4;
        const r = sampleRgba[i], g = sampleRgba[i + 1], b = sampleRgba[i + 2];
        totalPx++;
        if (pixelLuminance(r, g, b) >= 225 && Math.max(r, g, b) - Math.min(r, g, b) < 22) whitePx++;
      }
    }
    return totalPx >= 4 && whitePx / totalPx >= 0.72;
  };

  if (!checkWhiteStrip(y0, y1)) {
    return { expanded: false, rect: { x0, y0, x1, y1 } };
  }

  const analyzeRow = (y) => {
    let darkInk = 0;
    let colored = 0;
    let minInkX = sampleW;
    let maxInkX = 0;
    for (let x = scanX0; x < scanX1; x++) {
      const i = (y * sampleW + x) * 4;
      const r = sampleRgba[i], g = sampleRgba[i + 1], b = sampleRgba[i + 2];
      const lum = pixelLuminance(r, g, b);
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (chroma >= 32 && lum < 220) colored++;
      if (lum < 185) {
        darkInk++;
        if (x < minInkX) minInkX = x;
        if (x > maxInkX) maxInkX = x;
      }
    }
    const darkRatio = darkInk / scanW;
    const colorRatio = colored / scanW;
    // Solid panel border or colored artwork -> STOP!
    if (darkRatio > 0.62 || colorRatio > 0.06) return { kind: "barrier" };
    if (darkInk >= 2 && darkRatio >= 0.006 && darkRatio <= 0.48) {
      return { kind: "text", minInkX, maxInkX };
    }
    return { kind: "white" };
  };

  const maxReach = Math.min(140, Math.max(48, Math.round(bh * 1.65)));
  let nextY0 = y0;
  let nextY1 = y1;
  let nextX0 = x0;
  let nextX1 = x1;
  let expanded = false;

  // Scan UPWARD from y0 - 1
  let gap = 0;
  let lastTextY = y0;
  let foundUpMinX = nextX0;
  let foundUpMaxX = nextX1;
  for (let y = y0 - 1; y >= Math.max(0, y0 - maxReach); y--) {
    const row = analyzeRow(y);
    if (row.kind === "barrier") break;
    if (row.kind === "text") {
      gap = 0;
      lastTextY = y;
      foundUpMinX = Math.min(foundUpMinX, row.minInkX);
      foundUpMaxX = Math.max(foundUpMaxX, row.maxInkX + 1);
    } else {
      gap++;
      if (gap > maxGapPx) break;
    }
  }
  if (lastTextY < y0) {
    nextY0 = Math.max(0, lastTextY - 4);
    nextX0 = Math.min(nextX0, Math.max(0, foundUpMinX - 5));
    nextX1 = Math.max(nextX1, Math.min(sampleW, foundUpMaxX + 5));
    expanded = true;
  }

  // Scan DOWNWARD from y1
  gap = 0;
  let lastDownY = y1;
  let foundDownMinX = nextX0;
  let foundDownMaxX = nextX1;
  for (let y = y1; y < Math.min(sampleH, y1 + maxReach); y++) {
    const row = analyzeRow(y);
    if (row.kind === "barrier") break;
    if (row.kind === "text") {
      gap = 0;
      lastDownY = y + 1;
      foundDownMinX = Math.min(foundDownMinX, row.minInkX);
      foundDownMaxX = Math.max(foundDownMaxX, row.maxInkX + 1);
    } else {
      gap++;
      if (gap > maxGapPx) break;
    }
  }
  if (lastDownY > y1) {
    nextY1 = Math.min(sampleH, lastDownY + 4);
    nextX0 = Math.min(nextX0, Math.max(0, foundDownMinX - 5));
    nextX1 = Math.max(nextX1, Math.min(sampleW, foundDownMaxX + 5));
    expanded = true;
  }

  return {
    expanded,
    rect: { x0: nextX0, y0: nextY0, x1: nextX1, y1: nextY1 }
  };
}

/**
 * Guaranteed Opaque Backdrop Planner (Group A only — NEVER used on Group B SFX/floating!):
 */
export function planGuaranteedBackdrop({
  boxRect,
  layoutWidth = null,
  layoutHeight = null,
  canvasW = 1000,
  canvasH = 1000,
  darkBg = false,
  sampledBgHex = null,
  type = "speech",
  floodEnclosed = false
}) {
  const bx = Number(boxRect?.x) || 0;
  const by = Number(boxRect?.y) || 0;
  const bw = Math.max(12, Number(boxRect?.w) || 40);
  const bh = Math.max(12, Number(boxRect?.h) || 30);

  const padX = Math.max(5, Math.min(14, Math.round(bw * 0.065)));
  const padY = Math.max(5, Math.min(14, Math.round(bh * 0.065)));

  const targetW = Math.max(bw + padX * 2, (Number(layoutWidth) || bw) + 8);
  const targetH = Math.max(bh + padY * 2, (Number(layoutHeight) || bh) + 6);

  const cx = bx + bw / 2;
  const cy = by + bh / 2;

  const x = Math.max(1, Math.min(Math.max(1, canvasW - targetW - 1), cx - targetW / 2));
  const y = Math.max(1, Math.min(Math.max(1, canvasH - targetH - 1), cy - targetH / 2));
  const w = Math.min(Math.max(12, canvasW - 2), targetW);
  const h = Math.min(Math.max(12, canvasH - 2), targetH);

  let fillHex = darkBg ? "#111111" : "#ffffff";
  if (sampledBgHex && /^#[0-9a-f]{6}$/i.test(sampledBgHex)) {
    const rgb = hexToRgb(sampledBgHex);
    const lum = pixelLuminance(rgb.r, rgb.g, rgb.b);
    if (!darkBg && lum >= 232) fillHex = sampledBgHex.toLowerCase();
    else if (darkBg && lum <= 85) fillHex = sampledBgHex.toLowerCase();
  }

  const isNarration = type === "narration";
  const radius = isNarration ? 4 : Math.min(22, Math.round(Math.min(w, h) * 0.28));

  return {
    mustPaintOpaque: true,
    opacity: 1.0,
    fillHex,
    shape: isNarration ? "rect" : "roundRect",
    x,
    y,
    w,
    h,
    radius,
    centerX: x + w / 2,
    centerY: y + h / 2,
    floodEnclosed: Boolean(floodEnclosed)
  };
}

export function expandBoxPixels(box2d, imgW, imgH, padRatio = 0.05) {
  const [rawY0, rawX0, rawY1, rawX1] = box2d;
  const ymin = Math.min(rawY0, rawY1);
  const ymax = Math.max(rawY0, rawY1);
  const xmin = Math.min(rawX0, rawX1);
  const xmax = Math.max(rawX0, rawX1);
  const x0 = (xmin / 1000) * imgW;
  const y0 = (ymin / 1000) * imgH;
  const x1 = (xmax / 1000) * imgW;
  const y1 = (ymax / 1000) * imgH;
  const w = Math.max(4, x1 - x0);
  const h = Math.max(4, y1 - y0);

  const padX = Math.max(2, Math.min(14, Math.round(w * padRatio)));
  const padY = Math.max(2, Math.min(14, Math.round(h * padRatio)));

  const ex0 = Math.max(0, Math.floor(x0 - padX));
  const ey0 = Math.max(0, Math.floor(y0 - padY));
  const ex1 = Math.min(imgW, Math.ceil(x1 + padX));
  const ey1 = Math.min(imgH, Math.ceil(y1 + padY));

  return {
    core: { x0: Math.floor(x0), y0: Math.floor(y0), x1: Math.ceil(x1), y1: Math.ceil(y1) },
    expanded: {
      x0: ex0,
      y0: ey0,
      x1: ex1,
      y1: ey1,
      width: Math.max(1, ex1 - ex0),
      height: Math.max(1, ey1 - ey0)
    }
  };
}

function pickInteriorTone(samples, darkBg = false) {
  if (!samples || samples.length === 0) return { r: 255, g: 255, b: 255 };
  if (samples.length < 4) return computeMedianColor(samples);
  const sorted = samples
    .slice()
    .sort((a, b) => pixelLuminance(a.r, a.g, a.b) - pixelLuminance(b.r, b.g, b.b));
  const idx = darkBg
    ? Math.floor(sorted.length * 0.22)
    : Math.min(sorted.length - 1, Math.floor(sorted.length * 0.82));
  return sorted[idx];
}

export function sampleCleanBackgroundRgb(rgba, width, height, darkBg = false, fallbackHex = "#ffffff") {
  const crispBright = [];
  const brightClean = [];
  const clean = [];
  const all = [];
  const stepX = Math.max(1, Math.floor(width / 22));
  const stepY = Math.max(1, Math.floor(height / 22));

  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const i = (y * width + x) * 4;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const lum = pixelLuminance(r, g, b);
      all.push({ r, g, b });
      if (!darkBg) {
        if (lum >= 242) crispBright.push({ r, g, b });
        if (lum >= 205) brightClean.push({ r, g, b });
        if (lum >= 120) clean.push({ r, g, b });
      } else {
        if (lum <= 85) crispBright.push({ r, g, b });
        if (lum <= 135) brightClean.push({ r, g, b });
        if (lum <= 170) clean.push({ r, g, b });
      }
    }
  }

  if (crispBright.length >= 6) return pickInteriorTone(crispBright, darkBg);
  if (brightClean.length >= 6) return pickInteriorTone(brightClean, darkBg);
  if (clean.length >= 6) return computeMedianColor(clean);
  if (all.length > 0) return computeMedianColor(all);
  return hexToRgb(fallbackHex);
}

export function sampleGradientFill(rgba, width, height, darkBg = false, fallbackHex = "#ffffff") {
  if (!rgba || width < 6 || height < 6) {
    return { isGradient: false, direction: "vertical", startHex: fallbackHex, endHex: fallbackHex, solidHex: fallbackHex };
  }

  const pickBand = (x0, y0, x1, y1) => {
    const out = [];
    const sx = Math.max(1, Math.floor((x1 - x0) / 14));
    const sy = Math.max(1, Math.floor((y1 - y0) / 4));
    for (let y = y0; y < y1; y += sy) {
      for (let x = x0; x < x1; x += sx) {
        const i = (y * width + x) * 4;
        const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
        const lum = pixelLuminance(r, g, b);
        if (!darkBg && lum >= 100) out.push({ r, g, b });
        else if (darkBg && lum <= 170) out.push({ r, g, b });
      }
    }
    return out.length >= 3 ? computeMedianColor(out) : null;
  };

  const bandY = Math.max(2, Math.min(8, Math.floor(height * 0.14)));
  const bandX = Math.max(2, Math.min(8, Math.floor(width * 0.14)));

  const topC = pickBand(bandX, 1, width - bandX, bandY + 1);
  const botC = pickBand(bandX, height - bandY - 1, width - bandX, height - 1);
  const leftC = pickBand(1, bandY, bandX + 1, height - bandY);
  const rightC = pickBand(width - bandX - 1, bandY, width - 1, height - bandY);

  const solidRgb = sampleCleanBackgroundRgb(rgba, width, height, darkBg, fallbackHex);
  const solidHex = rgbToHex(solidRgb.r, solidRgb.g, solidRgb.b);

  const vDist = topC && botC ? colorDistance(topC, botC) : 0;
  const hDist = leftC && rightC ? colorDistance(leftC, rightC) : 0;

  if (vDist >= 18 && vDist >= hDist && vDist <= 145) {
    return {
      isGradient: true,
      direction: "vertical",
      startHex: rgbToHex(topC.r, topC.g, topC.b),
      endHex: rgbToHex(botC.r, botC.g, botC.b),
      solidHex
    };
  }
  if (hDist >= 18 && hDist <= 145) {
    return {
      isGradient: true,
      direction: "horizontal",
      startHex: rgbToHex(leftC.r, leftC.g, leftC.b),
      endHex: rgbToHex(rightC.r, rightC.g, rightC.b),
      solidHex
    };
  }

  return { isGradient: false, direction: "vertical", startHex: solidHex, endHex: solidHex, solidHex };
}

export function computeRoundBubbleEllipse(x, y, w, h, insetRatio = 0.03) {
  const rx = Math.max(6, (w * (1 - insetRatio * 2)) / 2);
  const ry = Math.max(6, (h * (1 - insetRatio * 2)) / 2);
  return { cx: x + w / 2, cy: y + h / 2, rx, ry };
}

export function computeYellowIndicatorGeometry({ x, y, w, h, canvasW, canvasH, mode = "reading" }) {
  const pad = mode === "reading" ? 5 : 4;
  const rx = Math.max(2, x - pad);
  const ry = Math.max(2, y - pad);
  const rw = Math.min(Math.max(12, canvasW - rx - 2), w + pad * 2);
  const rh = Math.min(Math.max(12, canvasH - ry - 2), h + pad * 2);

  const arrowSize = mode === "reading" ? 11 : 9;
  let arrowSide = "left";
  if (rx < arrowSize + 14) {
    arrowSide = rx + rw + arrowSize + 14 <= canvasW ? "right" : "top";
  }

  let tipX, tipY, base1X, base1Y, base2X, base2Y, dotX, dotY;
  if (arrowSide === "left") {
    tipX = rx - 2;
    tipY = ry + rh / 2;
    base1X = tipX - arrowSize;
    base1Y = tipY - arrowSize * 0.65;
    base2X = tipX - arrowSize;
    base2Y = tipY + arrowSize * 0.65;
    dotX = base1X - 6;
    dotY = tipY;
  } else if (arrowSide === "right") {
    tipX = rx + rw + 2;
    tipY = ry + rh / 2;
    base1X = tipX + arrowSize;
    base1Y = tipY - arrowSize * 0.65;
    base2X = tipX + arrowSize;
    base2Y = tipY + arrowSize * 0.65;
    dotX = base1X + 6;
    dotY = tipY;
  } else {
    tipX = rx + rw / 2;
    tipY = Math.max(arrowSize + 4, ry - 2);
    base1X = tipX - arrowSize * 0.65;
    base1Y = tipY - arrowSize;
    base2X = tipX + arrowSize * 0.65;
    base2Y = tipY - arrowSize;
    dotX = tipX;
    dotY = Math.max(4, base1Y - 5);
  }

  return {
    color: YELLOW_INDICATOR_COLOR,
    glow: YELLOW_INDICATOR_GLOW,
    mode,
    frame: { x: rx, y: ry, w: rw, h: rh, radius: Math.min(20, rw * 0.24, rh * 0.24) },
    arrowSide,
    arrow: { tipX, tipY, base1X, base1Y, base2X, base2Y },
    dot: { x: dotX, y: dotY, r: mode === "reading" ? 4.5 : 3.5 },
    label: mode === "reading" ? "🔊 Đang đọc" : "⚡ Đang dịch"
  };
}

export const MAX_BFS_PIXELS = 8000;
export const MAX_BFS_BUDGET_MS = 4;

// Pre-allocated static BFS scratch buffers (0 per-bubble typed-array GC churn when patch <= 8192 px!)
const STATIC_BFS_CAPACITY = 8192;
const STATIC_BFS_FLOODED = new Uint8Array(STATIC_BFS_CAPACITY);
const STATIC_BFS_EXTERIOR = new Uint8Array(STATIC_BFS_CAPACITY);
const STATIC_BFS_MASK = new Uint8Array(STATIC_BFS_CAPACITY);
const STATIC_BFS_QUEUE = new Int32Array(STATIC_BFS_CAPACITY);

/**
 * Full-Bubble Bounded Interior Flood-Fill (Hardened v2.6.0):
 *  - Static O(N) `Int32Array` ring/queue (`head`/`tail`), ZERO `Array.shift()`!
 *  - Strictly marks `flooded[nIdx] = 1` BEFORE `queue[tail++] = nIdx` (prevents exponential OOM explosion!).
 *  - Hard circuit-breakers: `MAX_BFS_PIXELS = 8000` visited pixels & `MAX_BFS_BUDGET_MS = 4ms` wall clock.
 *    Exceeding either immediately falls back to a clean, zero-lag inscribed ellipse backdrop!
 */
export function buildBubbleWipePatch({
  srcRgba,
  patchW,
  patchH,
  coreLocal,
  darkBg = false,
  fallbackBgHex = "#ffffff",
  maxBfsPixels = MAX_BFS_PIXELS,
  maxBudgetMs = MAX_BFS_BUDGET_MS
}) {
  const bfsStartTs = typeof performance !== "undefined" ? performance.now() : Date.now();
  const nowFn = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  const total = patchW * patchH;
  const outRgba = new Uint8ClampedArray(total * 4);
  const defaultBounds = {
    x0: Math.max(0, coreLocal.x0),
    y0: Math.max(0, coreLocal.y0),
    x1: Math.min(patchW, coreLocal.x1),
    y1: Math.min(patchH, coreLocal.y1)
  };
  if (patchW < 4 || patchH < 4 || !srcRgba || total <= 0) {
    return { outRgba, bgHex: fallbackBgHex, enclosed: false, maskShape: "ellipse", innerBounds: defaultBounds };
  }

  const cx0 = Math.max(0, Math.min(patchW - 1, coreLocal.x0));
  const cy0 = Math.max(0, Math.min(patchH - 1, coreLocal.y0));
  const cx1 = Math.max(cx0 + 1, Math.min(patchW, coreLocal.x1));
  const cy1 = Math.max(cy0 + 1, Math.min(patchH, coreLocal.y1));

  const crispBright = [];
  const brightSamples = [];
  const cleanSamples = [];
  const stepX = Math.max(1, Math.floor((cx1 - cx0) / 18));
  const stepY = Math.max(1, Math.floor((cy1 - cy0) / 18));
  for (let y = cy0; y < cy1; y += stepY) {
    for (let x = cx0; x < cx1; x += stepX) {
      const i = (y * patchW + x) * 4;
      const r = srcRgba[i], g = srcRgba[i + 1], b = srcRgba[i + 2];
      const lum = pixelLuminance(r, g, b);
      if (!darkBg) {
        if (lum >= 242) crispBright.push({ r, g, b });
        if (lum >= 205) brightSamples.push({ r, g, b });
        if (lum >= 120) cleanSamples.push({ r, g, b });
      } else {
        if (lum <= 85) crispBright.push({ r, g, b });
        if (lum <= 135) brightSamples.push({ r, g, b });
        if (lum <= 170) cleanSamples.push({ r, g, b });
      }
    }
  }

  const bgRgb =
    crispBright.length >= 6
      ? pickInteriorTone(crispBright, darkBg)
      : brightSamples.length >= 6
        ? pickInteriorTone(brightSamples, darkBg)
        : cleanSamples.length >= 6
          ? computeMedianColor(cleanSamples)
          : sampleCleanBackgroundRgb(srcRgba, patchW, patchH, darkBg, fallbackBgHex);
  const bgHex = rgbToHex(bgRgb.r, bgRgb.g, bgRgb.b);

  // Stop dead at dark ink border (lum < 135) while smoothly flooding white/shaded interior (>= 205)
  // Zero-allocation squared-distance hot loop (10x faster than creating `{r,g,b}` + `Math.sqrt` per pixel!)
  const bgTolerance = darkBg ? 54 : 64;
  const bgTolSq = bgTolerance * bgTolerance;
  const bgR = bgRgb.r;
  const bgG = bgRgb.g;
  const bgB = bgRgb.b;
  const isBgPixel = (idx) => {
    const p = idx * 4;
    const r = srcRgba[p];
    const g = srcRgba[p + 1];
    const b = srcRgba[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (!darkBg && lum < 135) return false;
    if (darkBg && lum > 165) return false;
    const dr = r - bgR;
    const dg = g - bgG;
    const db = b - bgB;
    return dr * dr + dg * dg + db * db <= bgTolSq;
  };

  // Step 1: Hard-bounded O(N) BFS flood-fill starting from bright seeds inside coreLocal
  // If patch exceeds safe pixel cap (> 36000 px on proxy), skip BFS immediately -> fast clean ellipse!
  const safeMaxPixels = Math.max(500, Number(maxBfsPixels) || MAX_BFS_PIXELS);
  if (total > 36000) {
    const ellipse = computeRoundBubbleEllipse(cx0, cy0, cx1 - cx0, cy1 - cy0, 0.02);
    const ey0 = Math.max(0, Math.floor(ellipse.cy - ellipse.ry));
    const ey1 = Math.min(patchH, Math.ceil(ellipse.cy + ellipse.ry) + 1);
    const ex0 = Math.max(0, Math.floor(ellipse.cx - ellipse.rx));
    const ex1 = Math.min(patchW, Math.ceil(ellipse.cx + ellipse.rx) + 1);
    const invRx = 1 / Math.max(1, ellipse.rx);
    const invRy = 1 / Math.max(1, ellipse.ry);
    for (let y = ey0; y < ey1; y++) {
      const ny = (y - ellipse.cy) * invRy;
      const nySq = ny * ny;
      for (let x = ex0; x < ex1; x++) {
        const nx = (x - ellipse.cx) * invRx;
        const distSq = nx * nx + nySq;
        if (distSq <= 1.0) {
          const p = (y * patchW + x) * 4;
          outRgba[p] = bgRgb.r;
          outRgba[p + 1] = bgRgb.g;
          outRgba[p + 2] = bgRgb.b;
          outRgba[p + 3] = distSq <= 0.74 ? 255 : Math.round(255 * Math.max(0, (1.0 - Math.sqrt(distSq)) / 0.14));
        }
      }
    }
    return { outRgba, bgHex, enclosed: false, maskShape: "ellipse-fast", innerBounds: defaultBounds };
  }

  const useStatic = total <= STATIC_BFS_CAPACITY;
  const flooded = useStatic ? STATIC_BFS_FLOODED : new Uint8Array(total);
  if (useStatic) flooded.fill(0, 0, total);
  const queue = useStatic ? STATIC_BFS_QUEUE : new Int32Array(total);
  let head = 0;
  let tail = 0;
  let abortedByBudget = false;

  for (let y = cy0; y < cy1 && tail < safeMaxPixels; y++) {
    for (let x = cx0; x < cx1 && tail < safeMaxPixels; x++) {
      const idx = y * patchW + x;
      if (!flooded[idx] && isBgPixel(idx)) {
        flooded[idx] = 1; // Marked BEFORE enqueue!
        queue[tail++] = idx;
      }
    }
  }

  let perimeterTouched = 0;
  const perimeterTotal = Math.max(1, (patchW + patchH) * 2 - 4);
  const maxPerimeterEscape = Math.ceil(perimeterTotal * 0.25);

  while (head < tail) {
    if (tail >= safeMaxPixels || ((head & 255) === 0 && nowFn() - bfsStartTs > maxBudgetMs)) {
      abortedByBudget = true;
      break;
    }
    const idx = queue[head++];
    const x = idx % patchW;
    const y = (idx - x) / patchW;
    if (x === 0 || y === 0 || x === patchW - 1 || y === patchH - 1) {
      perimeterTouched++;
      if (perimeterTouched >= maxPerimeterEscape) break;
    }

    if (x > 0 && !flooded[idx - 1] && isBgPixel(idx - 1)) { flooded[idx - 1] = 1; queue[tail++] = idx - 1; }
    if (x + 1 < patchW && !flooded[idx + 1] && isBgPixel(idx + 1)) { flooded[idx + 1] = 1; queue[tail++] = idx + 1; }
    if (y > 0 && !flooded[idx - patchW] && isBgPixel(idx - patchW)) { flooded[idx - patchW] = 1; queue[tail++] = idx - patchW; }
    if (y + 1 < patchH && !flooded[idx + patchW] && isBgPixel(idx + patchW)) { flooded[idx + patchW] = 1; queue[tail++] = idx + patchW; }
  }

  const escapeRatio = perimeterTouched / perimeterTotal;
  const enclosed = !abortedByBudget && tail > 20 && escapeRatio < 0.25;

  if (enclosed) {
    const exterior = useStatic ? STATIC_BFS_EXTERIOR : new Uint8Array(total);
    if (useStatic) exterior.fill(0, 0, total);
    let eHead = 0;
    let eTail = 0;

    const pushExt = (idx) => {
      if (!flooded[idx] && !exterior[idx]) {
        exterior[idx] = 1; // Marked BEFORE enqueue!
        queue[eTail++] = idx;
      }
    };
    for (let x = 0; x < patchW; x++) {
      pushExt(x);
      pushExt((patchH - 1) * patchW + x);
    }
    for (let y = 1; y < patchH - 1; y++) {
      pushExt(y * patchW);
      pushExt(y * patchW + patchW - 1);
    }

    while (eHead < eTail) {
      if ((eHead & 511) === 0 && nowFn() - bfsStartTs > maxBudgetMs * 1.5) {
        abortedByBudget = true;
        break;
      }
      const idx = queue[eHead++];
      const x = idx % patchW;
      const y = (idx - x) / patchW;
      if (x > 0) pushExt(idx - 1);
      if (x + 1 < patchW) pushExt(idx + 1);
      if (y > 0) pushExt(idx - patchW);
      if (y + 1 < patchH) pushExt(idx + patchW);
    }

    if (!abortedByBudget) {
      const mask = useStatic ? STATIC_BFS_MASK : new Uint8Array(total);
      if (useStatic) mask.fill(0, 0, total);
      let minIx = patchW, minIy = patchH, maxIx = 0, maxIy = 0;

    for (let y = 0; y < patchH; y++) {
      for (let x = 0; x < patchW; x++) {
        const idx = y * patchW + x;
        if (exterior[idx]) continue;
        mask[idx] = 1;
        if (x < minIx) minIx = x;
        if (y < minIy) minIy = y;
        if (x > maxIx) maxIx = x;
        if (y > maxIy) maxIy = y;
      }
    }

    // Dilate ALL enclosed text strokes 2px strictly inside the bubble cavity (both top & bottom lines!)
    for (let y = 2; y < patchH - 2; y++) {
      for (let x = 2; x < patchW - 2; x++) {
        const idx = y * patchW + x;
        if (!flooded[idx] && !exterior[idx]) {
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              if (dx * dx + dy * dy > 4) continue;
              const nIdx = (y + dy) * patchW + (x + dx);
              if (!exterior[nIdx]) mask[nIdx] = 1;
            }
          }
        }
      }
    }

    // Paint clean pure interior background over 100% of bubble interior (leaving black border untouched!)
    const fillR = !darkBg && pixelLuminance(bgRgb.r, bgRgb.g, bgRgb.b) >= 238 ? 255 : bgRgb.r;
    const fillG = !darkBg && pixelLuminance(bgRgb.r, bgRgb.g, bgRgb.b) >= 238 ? 255 : bgRgb.g;
    const fillB = !darkBg && pixelLuminance(bgRgb.r, bgRgb.g, bgRgb.b) >= 238 ? 255 : bgRgb.b;

    for (let idx = 0; idx < total; idx++) {
      if (!mask[idx]) continue;
      const p = idx * 4;
      outRgba[p] = fillR;
      outRgba[p + 1] = fillG;
      outRgba[p + 2] = fillB;
      outRgba[p + 3] = 255;
    }

    const innerBounds =
      maxIx > minIx && maxIy > minIy
        ? { x0: minIx, y0: minIy, x1: maxIx + 1, y1: maxIy + 1 }
        : defaultBounds;

    // SmartBubbleInteriorSnap: compute TRUE inscribed safe text rectangle inside the curved bubble wall
    // (ignores thin protruding speech tails and curved corners so text + wipe NEVER overflow!)
    let inscribedBounds = innerBounds;
    if (maxIx > minIx + 8 && maxIy > minIy + 8) {
      const ibH = maxIy - minIy + 1;
      const ibW = maxIx - minIx + 1;
      // Find rows that have substantial interior width (>= 42% of max bubble width — excludes narrow tail!)
      const rowSpans = [];
      let widestRow = 0;
      for (let y = minIy; y <= maxIy; y++) {
        let rx0 = -1;
        let rx1 = -1;
        for (let x = minIx; x <= maxIx; x++) {
          if (mask[y * patchW + x]) {
            if (rx0 === -1) rx0 = x;
            rx1 = x;
          }
        }
        if (rx0 !== -1) {
          const rw = rx1 - rx0 + 1;
          if (rw > widestRow) widestRow = rw;
          rowSpans.push({ y, rx0, rx1, rw });
        }
      }
      const mainRows = rowSpans.filter((r) => r.rw >= Math.max(8, widestRow * 0.45));
      if (mainRows.length >= 6) {
        const topRow = mainRows[Math.floor(mainRows.length * 0.12)];
        const botRow = mainRows[Math.min(mainRows.length - 1, Math.floor(mainRows.length * 0.88))];
        const midRows = mainRows.slice(
          Math.floor(mainRows.length * 0.2),
          Math.max(Math.floor(mainRows.length * 0.2) + 1, Math.ceil(mainRows.length * 0.8))
        );
        const safeLeft = Math.max(...midRows.map((r) => r.rx0));
        const safeRight = Math.min(...midRows.map((r) => r.rx1));
        if (safeRight - safeLeft >= Math.max(12, ibW * 0.35) && botRow.y - topRow.y >= Math.max(10, ibH * 0.35)) {
          inscribedBounds = {
            x0: safeLeft,
            y0: topRow.y,
            x1: safeRight + 1,
            y1: botRow.y + 1
          };
        }
      }
    }

      return {
        outRgba,
        bgHex: rgbToHex(fillR, fillG, fillB),
        enclosed: true,
        maskShape: "flood-fill",
        innerBounds,
        inscribedBounds
      };
    }
  }

  // Fallback for open/unenclosed round bubbles: Bounded Inscribed Ellipse (ZERO rectangular corners!)
  const ellipse = computeRoundBubbleEllipse(cx0, cy0, cx1 - cx0, cy1 - cy0, 0.02);
  const ey0 = Math.max(0, Math.floor(ellipse.cy - ellipse.ry));
  const ey1 = Math.min(patchH, Math.ceil(ellipse.cy + ellipse.ry) + 1);
  const ex0 = Math.max(0, Math.floor(ellipse.cx - ellipse.rx));
  const ex1 = Math.min(patchW, Math.ceil(ellipse.cx + ellipse.rx) + 1);
  const invRx = 1 / Math.max(1, ellipse.rx);
  const invRy = 1 / Math.max(1, ellipse.ry);
  for (let y = ey0; y < ey1; y++) {
    const ny = (y - ellipse.cy) * invRy;
    const nySq = ny * ny;
    for (let x = ex0; x < ex1; x++) {
      const nx = (x - ellipse.cx) * invRx;
      const distSq = nx * nx + nySq;
      if (distSq <= 1.0) {
        const alpha = distSq <= 0.7396 ? 255 : Math.round(255 * Math.max(0, (1.0 - Math.sqrt(distSq)) / 0.14));
        const p = (y * patchW + x) * 4;
        outRgba[p] = bgRgb.r;
        outRgba[p + 1] = bgRgb.g;
        outRgba[p + 2] = bgRgb.b;
        outRgba[p + 3] = alpha;
      }
    }
  }

  return { outRgba, bgHex, enclosed: false, maskShape: "ellipse", innerBounds: defaultBounds };
}

export function buildEdgeInterpolatedPatch(srcRgba, patchW, patchH) {
  const outRgba = new Uint8ClampedArray(patchW * patchH * 4);
  if (patchW < 4 || patchH < 4) {
    return { outRgba, bgHex: "#111111" };
  }

  const topSamples = [];
  const botSamples = [];
  const leftSamples = [];
  const rightSamples = [];
  const readPx = (x, y) => {
    const i = (y * patchW + x) * 4;
    return { r: srcRgba[i], g: srcRgba[i + 1], b: srcRgba[i + 2] };
  };
  for (let x = 0; x < patchW; x += Math.max(1, Math.floor(patchW / 16))) {
    topSamples.push(readPx(x, 0));
    botSamples.push(readPx(x, patchH - 1));
  }
  for (let y = 0; y < patchH; y += Math.max(1, Math.floor(patchH / 16))) {
    leftSamples.push(readPx(0, y));
    rightSamples.push(readPx(patchW - 1, y));
  }
  const overall = computeMedianColor([...topSamples, ...botSamples, ...leftSamples, ...rightSamples]);
  return { outRgba, bgHex: rgbToHex(overall.r, overall.g, overall.b) };
}
