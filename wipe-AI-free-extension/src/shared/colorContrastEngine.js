/**
 * Adaptive Color & WCAG Contrast Engine (`AdaptiveColorEngine` — `colorContrastEngine.js`).
 *
 * Pure pixel-aware color classifier & high-contrast Vietnamese typography styler:
 *  - 3-Zone pixel sampling (`innerCore` 50×50%, `outerRing` 15%, `gradientStrips` top/mid/bottom)
 *  - Histogram Dominant Mode background extraction (ignores thin original text strokes)
 *  - Anti-False-Dark Guard for spiky black-halo bubbles with white core (`isSpikyWhiteCore`)
 *  - Exact sRGB WCAG relativeLuminance, contrastRatio (>=7.0 target, >=4.5 floor) & hue collision guard
 *  - 12-Category comic background resolver + story accent `fg` preservation + 4 Options presets
 *  - Stroke-Behind-Fill Vietnamese diacritics safety (`lineHeight >= 1.26` when stroked)
 */

export const COLOR_PRESETS = [
  { id: "standard", label: "Chuẩn Manga/Manhwa (Mặc định)" },
  { id: "high_contrast", label: "Siêu tương phản (Viền rõ mọi khung)" },
  { id: "night_soft", label: "Êm mắt đọc đêm (Nền kem dịu · Vàng ấm)" },
  { id: "custom", label: "Tùy chỉnh tay" }
];

export function hexToRgbArray(hex) {
  const clean = String(hex || "").trim().replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ];
}

export function rgbArrayToHex(rgb) {
  const [r, g, b] = rgb || [255, 255, 255];
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

export function rgbToHsl(r, g, b) {
  const rn = Math.max(0, Math.min(255, r)) / 255;
  const gn = Math.max(0, Math.min(255, g)) / 255;
  const bn = Math.max(0, Math.min(255, b)) / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;

  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }
  return [Math.round(h * 60) % 360, s, l];
}

export function hslToRgb(h, s, l) {
  const hn = (((h % 360) + 360) % 360) / 360;
  const sn = Math.max(0, Math.min(1, s));
  const ln = Math.max(0, Math.min(1, l));
  if (sn === 0) {
    const v = Math.round(ln * 255);
    return [v, v, v];
  }
  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const hue2rgb = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(hn + 1 / 3) * 255),
    Math.round(hue2rgb(hn) * 255),
    Math.round(hue2rgb(hn - 1 / 3) * 255)
  ];
}

// Precomputed 256-entry WCAG 2.1 sRGB -> Linear LUT (eliminates Math.pow inside hot pixel loops!)
const SRGB_LINEAR_LUT = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const s = i / 255;
  SRGB_LINEAR_LUT[i] = s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * Exact WCAG 2.1 sRGB linear Relative Luminance (0..1) via O(1) LUT.
 */
export function relativeLuminance(r, g, b) {
  const ri = r <= 0 ? 0 : r >= 255 ? 255 : r | 0;
  const gi = g <= 0 ? 0 : g >= 255 ? 255 : g | 0;
  const bi = b <= 0 ? 0 : b >= 255 ? 255 : b | 0;
  return 0.2126 * SRGB_LINEAR_LUT[ri] + 0.7152 * SRGB_LINEAR_LUT[gi] + 0.0722 * SRGB_LINEAR_LUT[bi];
}

/**
 * Exact WCAG 2.1 Contrast Ratio (1.0 .. 21.0).
 */
export function contrastRatio(rgb1, rgb2) {
  const l1 = relativeLuminance(rgb1[0], rgb1[1], rgb1[2]);
  const l2 = relativeLuminance(rgb2[0], rgb2[1], rgb2[2]);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function circularHueDelta(h1, h2) {
  const d = Math.abs((h1 % 360) - (h2 % 360));
  return d > 180 ? 360 - d : d;
}

/**
 * Color Collision Detector:
 * Returns `true` when foreground & background fail WCAG floor (< 4.5:1) OR clash in hue/lightness
 * (ΔH < 32° when both saturated S >= 0.35 AND |ΔL| < 0.38 — e.g. yellow on yellow/orange!).
 */
export function hasColorCollision(bgHSL, fgHSL, bgRGB, fgRGB) {
  const ratio = contrastRatio(bgRGB, fgRGB);
  if (ratio < 4.5) return true;
  if (bgHSL[1] >= 0.35 && fgHSL[1] >= 0.35) {
    const dH = circularHueDelta(bgHSL[0], fgHSL[0]);
    const dL = Math.abs(bgHSL[2] - fgHSL[2]);
    if (dH < 32 && dL < 0.38) return true;
  }
  return false;
}

function rgbDist(a, b) {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Histogram Dominant Mode over a region of an RGBA buffer (quantize step = 14).
 * Automatically ignores sparse thin text ink strokes and extracts true dominant background RGB.
 */
function dominantModeInRect(rgba, w, h, x0, y0, x1, y1, stepQuant = 14) {
  const sx0 = Math.max(0, Math.min(w - 1, Math.floor(x0)));
  const sy0 = Math.max(0, Math.min(h - 1, Math.floor(y0)));
  const sx1 = Math.max(sx0 + 1, Math.min(w, Math.ceil(x1)));
  const sy1 = Math.max(sy0 + 1, Math.min(h, Math.ceil(y1)));
  const rw = sx1 - sx0;
  const rh = sy1 - sy0;
  const dense = rw * rh <= 900;
  const stepX = dense ? 1 : Math.max(1, Math.floor(rw / 18));
  const stepY = dense ? 1 : Math.max(1, Math.floor(rh / 18));

  const buckets = new Map();
  let count = 0;
  let brightCount = 0;
  let sumLum255 = 0;
  let sumLum255Sq = 0;
  let minLum = 1;
  let maxLum = 0;

  for (let y = sy0; y < sy1; y += stepY) {
    for (let x = sx0; x < sx1; x += stepX) {
      const i = (y * w + x) * 4;
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const qr = Math.round(r / stepQuant) * stepQuant;
      const qg = Math.round(g / stepQuant) * stepQuant;
      const qb = Math.round(b / stepQuant) * stepQuant;
      const key = (qr << 16) | (qg << 8) | qb;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { count: 0, sr: 0, sg: 0, sb: 0 };
        buckets.set(key, bucket);
      }
      bucket.count++;
      bucket.sr += r;
      bucket.sg += g;
      bucket.sb += b;

      const relL = relativeLuminance(r, g, b);
      if (relL >= 0.6) brightCount++;
      if (relL < minLum) minLum = relL;
      if (relL > maxLum) maxLum = relL;

      const l255 = 0.299 * r + 0.587 * g + 0.114 * b;
      sumLum255 += l255;
      sumLum255Sq += l255 * l255;
      count++;
    }
  }

  if (count === 0) {
    return { rgb: [255, 255, 255], brightRatio: 1, stdDev: 0, minLum: 1, maxLum: 1, count: 0 };
  }

  let best = null;
  for (const b of buckets.values()) {
    if (!best || b.count > best.count) best = b;
  }

  const rgb = [
    Math.round(best.sr / best.count),
    Math.round(best.sg / best.count),
    Math.round(best.sb / best.count)
  ];
  const dominantRatio = best.count / count;
  const mean255 = sumLum255 / count;
  const rawStdDev = Math.sqrt(Math.max(0, sumLum255Sq / count - mean255 * mean255));
  // Measure TRUE background stdDev: when a solid flat background bucket dominates (>= 45% of patch,
  // e.g. white speech bubble with 20-35% dark text ink), ignore contrasting ink strokes so speech
  // bubbles are never misclassified as chaotic artwork (`bgStdDev > 45`)!
  const bgStdDev = dominantRatio >= 0.45 ? Math.min(14, rawStdDev * (1 - dominantRatio)) : rawStdDev;

  return {
    rgb,
    dominantRatio,
    brightRatio: brightCount / count,
    stdDev: bgStdDev,
    rawStdDev,
    minLum,
    maxLum,
    count
  };
}

/**
 * 3-Zone Real-Pixel Color Sampler (`sampleBubbleColorZones`):
 *  - `innerCore`: central 50% × 50%
 *  - `outerRing`: outer 15% border frame
 *  - `gradientStrips`: top (20%), middle (20%), bottom (20%)
 */
export function sampleBubbleColorZones(srcRgba, patchW, patchH, options = {}) {
  const fallbackRgb = options.darkBgHint ? [16, 16, 20] : [255, 255, 255];
  if (!srcRgba || patchW < 6 || patchH < 6) {
    const lum = relativeLuminance(fallbackRgb[0], fallbackRgb[1], fallbackRgb[2]);
    return {
      bgRGB: fallbackRgb,
      bgLuminance: lum,
      bgHSL: rgbToHsl(fallbackRgb[0], fallbackRgb[1], fallbackRgb[2]),
      bgStdDev: 0,
      isSpikyWhiteCore: false,
      isGradient: false,
      gradientStops: { top: fallbackRgb, mid: fallbackRgb, bottom: fallbackRgb },
      minBgLum: lum,
      maxBgLum: lum
    };
  }

  // Zone 1: Inner Core (50% x 50%)
  const core = dominantModeInRect(
    srcRgba,
    patchW,
    patchH,
    patchW * 0.25,
    patchH * 0.25,
    patchW * 0.75,
    patchH * 0.75
  );

  // Zone 2: Outer Ring (15% frame along all 4 edges)
  const ringTop = dominantModeInRect(srcRgba, patchW, patchH, 0, 0, patchW, Math.max(2, patchH * 0.15));
  const ringBot = dominantModeInRect(srcRgba, patchW, patchH, 0, patchH * 0.85, patchW, patchH);
  const ringLeft = dominantModeInRect(srcRgba, patchW, patchH, 0, 0, Math.max(2, patchW * 0.15), patchH);
  const ringRight = dominantModeInRect(srcRgba, patchW, patchH, patchW * 0.85, 0, patchW, patchH);
  const ringLums = [ringTop, ringBot, ringLeft, ringRight].map((r) =>
    relativeLuminance(r.rgb[0], r.rgb[1], r.rgb[2])
  );
  const outerRingLum = ringLums.reduce((s, v) => s + v, 0) / ringLums.length;

  // Anti-False-Dark Guard: spiky black outer aura + white interior core!
  const isSpikyWhiteCore = core.brightRatio >= 0.38 && outerRingLum < 0.25;

  // Zone 3: 3 Gradient Strips (top 20%, mid 40%..60%, bottom 80%..100%)
  const stripTop = dominantModeInRect(srcRgba, patchW, patchH, patchW * 0.15, 0, patchW * 0.85, Math.max(2, patchH * 0.2));
  const stripMid = dominantModeInRect(srcRgba, patchW, patchH, patchW * 0.15, patchH * 0.4, patchW * 0.85, patchH * 0.6);
  const stripBot = dominantModeInRect(srcRgba, patchW, patchH, patchW * 0.15, patchH * 0.8, patchW * 0.85, patchH);

  const topLum = relativeLuminance(stripTop.rgb[0], stripTop.rgb[1], stripTop.rgb[2]);
  const midLum = relativeLuminance(stripMid.rgb[0], stripMid.rgb[1], stripMid.rgb[2]);
  const botLum = relativeLuminance(stripBot.rgb[0], stripBot.rgb[1], stripBot.rgb[2]);

  const stripLumSpan = Math.max(topLum, midLum, botLum) - Math.min(topLum, midLum, botLum);
  const topBotDist = rgbDist(stripTop.rgb, stripBot.rgb);
  // Spiky black-halo bubbles have dark top/bottom edges & bright center -> NOT a gradient!
  const isMonotonicGradient =
    (topLum >= midLum - 0.06 && midLum >= botLum - 0.06) ||
    (botLum >= midLum - 0.06 && midLum >= topLum - 0.06);
  const isGradient =
    !isSpikyWhiteCore && isMonotonicGradient && (stripLumSpan >= 0.22 || topBotDist >= 55);

  const bgRGB = isSpikyWhiteCore ? [255, 255, 255] : core.rgb;
  const bgLuminance = relativeLuminance(bgRGB[0], bgRGB[1], bgRGB[2]);
  const bgHSL = rgbToHsl(bgRGB[0], bgRGB[1], bgRGB[2]);

  return {
    bgRGB,
    bgLuminance,
    bgHSL,
    bgStdDev: core.stdDev,
    isSpikyWhiteCore,
    isGradient,
    gradientStops: {
      top: stripTop.rgb,
      mid: stripMid.rgb,
      bottom: stripBot.rgb
    },
    minBgLum: Math.min(topLum, midLum, botLum, bgLuminance),
    maxBgLum: Math.max(topLum, midLum, botLum, bgLuminance)
  };
}

/**
 * Convenience helper to construct `zoneData` directly from a solid hex color (used in Options
 * Live Preview Sandbox and unit tests).
 */
export function buildSolidZoneFromHex(hex, extra = {}) {
  const rgb = hexToRgbArray(hex) || [255, 255, 255];
  const lum = relativeLuminance(rgb[0], rgb[1], rgb[2]);
  return {
    bgRGB: rgb,
    bgLuminance: lum,
    bgHSL: rgbToHsl(rgb[0], rgb[1], rgb[2]),
    bgStdDev: 0,
    isSpikyWhiteCore: false,
    isGradient: false,
    gradientStops: { top: rgb, mid: rgb, bottom: rgb },
    minBgLum: lum,
    maxBgLum: lum,
    ...extra
  };
}

function tryResolveAccentFg(fgHex, zoneData) {
  const fgRgb = hexToRgbArray(fgHex);
  if (!fgRgb) return null;
  const fgHsl = rgbToHsl(fgRgb[0], fgRgb[1], fgRgb[2]);

  // 1. Direct pass (>= 4.5:1 & no hue collision)
  if (!hasColorCollision(zoneData.bgHSL, fgHsl, zoneData.bgRGB, fgRgb)) {
    return {
      fillColor: rgbArrayToHex(fgRgb),
      strokeColor: zoneData.bgLuminance < 0.25 ? "#09090B" : null,
      accentApplied: true,
      accentAdjusted: false
    };
  }

  // 2. Dark background + saturated dark accent (e.g. #DC2626 on #0A0A0A) -> auto-brighten HSL L!
  if (zoneData.bgLuminance < 0.22 && fgHsl[1] >= 0.3) {
    for (const targetL of [0.68, 0.74, 0.8]) {
      const liftedRgb = hslToRgb(fgHsl[0], Math.min(1, Math.max(0.65, fgHsl[1])), targetL);
      const liftedHsl = rgbToHsl(liftedRgb[0], liftedRgb[1], liftedRgb[2]);
      if (!hasColorCollision(zoneData.bgHSL, liftedHsl, zoneData.bgRGB, liftedRgb)) {
        return {
          fillColor: rgbArrayToHex(liftedRgb),
          strokeColor: "#09090B",
          accentApplied: true,
          accentAdjusted: true
        };
      }
    }
  }

  // 3. Collision unresolvable (e.g. light yellow #FEF08A on white) -> reject cleanly!
  return null;
}

/**
 * 12-Category Contextual Color & Contrast Resolver (`resolveAdaptiveTextStyle`).
 */
export function resolveAdaptiveTextStyle(zoneData, options = {}) {
  const type = String(options.type || "speech").toLowerCase();
  const fontSize = Math.max(10, Number(options.fontSize) || 16);
  const preset = options.preset || "standard";
  const preserveAccentColor = options.preserveAccentColor !== false;
  const text = String(options.text || "");
  const darkYellowHex =
    preset === "night_soft"
      ? "#FFD166"
      : preset === "custom" && hexToRgbArray(options.customDarkBgTextColor)
        ? options.customDarkBgTextColor.toUpperCase()
        : "#FFE600";
  const softWhiteBackdrop = preset === "night_soft" ? "#F8F5EE" : "#FFFFFF";

  const z = zoneData || buildSolidZoneFromHex(options.darkBgHint ? "#111111" : "#FFFFFF");
  const L = z.bgLuminance;
  const [H, S] = z.bgHSL;
  const bgRGB = z.bgRGB;
  const bgHex = rgbArrayToHex(bgRGB);

  // Category 12: SFX / Floating text outside speech bubbles (or high-variance artwork bgStdDev > 45)
  if (type === "sfx" || type === "floating" || z.bgStdDev > 45) {
    const isLight = L >= 0.42 && z.bgStdDev <= 60;
    const fillColor = isLight ? "#111111" : darkYellowHex;
    const strokeColor = isLight ? "#FFFFFF" : "#09090B";
    const strokeWidth = Math.max(4, Math.round(fontSize * 0.22 * 10) / 10);
    return {
      category: "sfx_floating",
      backdropMode: "NONE",
      backdropHex: null,
      effectiveDarkBg: !isLight,
      fillColor,
      strokeColor,
      strokeWidth,
      shadowColor: isLight ? "rgba(255, 255, 255, 0.72)" : "rgba(0, 0, 0, 0.72)",
      lineHeightMultiplier: 1.26,
      contrast: contrastRatio(bgRGB, hexToRgbArray(fillColor))
    };
  }

  let category = "white_light";
  let backdropMode = "solid";
  let backdropHex = bgHex;
  let effectiveDarkBg = false;
  let fillColor = "#111111";
  let strokeColor = null;
  let strokeWidth = 0;

  // Category 11: Gradient bubble (top -> mid -> bottom transition)
  if (z.isGradient) {
    category = "gradient";
    backdropMode = "gradient";
    const stops = [z.gradientStops.top, z.gradientStops.mid, z.gradientStops.bottom];
    const darkInk = [17, 17, 17];
    const yellowInk = hexToRgbArray(darkYellowHex) || [255, 230, 0];
    const minDarkContrast = Math.min(...stops.map((st) => contrastRatio(st, darkInk)));
    const minYellowContrast = Math.min(...stops.map((st) => contrastRatio(st, yellowInk)));

    if (minDarkContrast >= minYellowContrast) {
      fillColor = "#111111";
      strokeColor = "#FFFFFF";
      effectiveDarkBg = false;
    } else {
      fillColor = darkYellowHex;
      strokeColor = "#09090B";
      effectiveDarkBg = true;
    }
    strokeWidth = Math.max(3.5, Math.round(fontSize * 0.22 * 10) / 10);
  }
  // Category 1: White / Very Light Grey / Cream OR Spiky Black-Halo White Core
  else if (z.isSpikyWhiteCore || (L >= 0.62 && S < 0.18)) {
    category = z.isSpikyWhiteCore ? "spiky_white_core" : "white_light";
    backdropHex = z.isSpikyWhiteCore || L >= 0.88 ? softWhiteBackdrop : bgHex;
    effectiveDarkBg = false;
    fillColor = preset === "high_contrast" ? "#000000" : "#111111";
    strokeColor = null;
    strokeWidth = 0;
  }
  // Category 2: Black / Deep Dark Neutral
  else if (L < 0.16 && S < 0.28) {
    category = "dark_black";
    backdropHex = L < 0.04 ? "#0E0E12" : bgHex;
    effectiveDarkBg = true;
    fillColor = darkYellowHex;
    strokeColor = "#09090B";
    strokeWidth = Math.max(3, Math.round(fontSize * 0.18 * 10) / 10);
  }
  // Category 3: Mid-Dark Neutral Grey
  else if (L >= 0.16 && L < 0.42 && S < 0.22) {
    category = "grey_dark";
    effectiveDarkBg = true;
    const yellowRatio = contrastRatio(bgRGB, hexToRgbArray(darkYellowHex));
    fillColor = yellowRatio >= 4.5 ? darkYellowHex : "#FFFFFF";
    strokeColor = "#09090B";
    strokeWidth = Math.max(3, Math.round(fontSize * 0.18 * 10) / 10);
  }
  // Category 4: Light Neutral Grey
  else if (L >= 0.42 && L < 0.62 && S < 0.22) {
    category = "grey_light";
    const blackRatio = contrastRatio(bgRGB, [10, 10, 10]);
    if (blackRatio >= 5.5) {
      effectiveDarkBg = false;
      fillColor = "#0A0A0A";
      strokeColor = "rgba(255,255,255,0.85)";
      strokeWidth = 1.5;
    } else {
      effectiveDarkBg = true;
      fillColor = darkYellowHex;
      strokeColor = "#09090B";
      strokeWidth = Math.max(3, Math.round(fontSize * 0.18 * 10) / 10);
    }
  }
  // Category 5: RPG Dark Blue / Dark Purple System Box
  else if (L < 0.22 && H >= 190 && H <= 320) {
    category = "rpg_dark_blue_purple";
    effectiveDarkBg = true;
    const isSystemTitle =
      /^\[[^\]]+\]/.test(text.trim()) ||
      /(hệ thống|thông báo|cảnh báo|nhiệm vụ|level up|kỹ năng|trạng thái)/i.test(text);
    fillColor = isSystemTitle ? darkYellowHex : "#F0F9FF";
    strokeColor = "#020617";
    strokeWidth = Math.max(3, Math.round(fontSize * 0.18 * 10) / 10);
  }
  // Category 6: Light Blue / Green / Purple Box
  else if (L >= 0.45 && S >= 0.18 && H >= 85 && H <= 320) {
    category = "colored_light_cool";
    effectiveDarkBg = false;
    if (H >= 185 && H <= 245) fillColor = "#082F49";
    else if (H >= 85 && H < 185) fillColor = "#052E16";
    else fillColor = "#1E1B4B";
    if (contrastRatio(bgRGB, hexToRgbArray(fillColor)) < 5.5) fillColor = "#111111";
    strokeColor = preset === "high_contrast" ? "#FFFFFF" : null;
    strokeWidth = preset === "high_contrast" ? Math.max(2, fontSize * 0.12) : 0;
  }
  // Category 7: Deep Red / Dark Aura
  else if (L < 0.2 && (H >= 340 || H <= 20)) {
    category = "dark_red";
    effectiveDarkBg = true;
    const yellowRatio = contrastRatio(bgRGB, hexToRgbArray(darkYellowHex));
    fillColor = yellowRatio >= 5.0 ? darkYellowHex : "#FFFFFF";
    strokeColor = "#140406";
    strokeWidth = Math.max(3, Math.round(fontSize * 0.18 * 10) / 10);
  }
  // Category 9: Yellow / Orange / Sepia Beige (NEVER yellow text on yellow bg!)
  else if (L >= 0.32 && H >= 25 && H <= 72) {
    category = "yellow_orange_sepia";
    effectiveDarkBg = false;
    fillColor = "#111111";
    strokeColor = L < 0.5 ? "#FEF9C3" : null;
    strokeWidth = L < 0.5 ? 1.2 : 0;
  }
  // Category 8: Pastel Pink / Warm Light Red
  else if (L >= 0.45 && (H >= 315 || H <= 30)) {
    category = "pastel_pink";
    effectiveDarkBg = false;
    fillColor = "#1A0A0D";
    if (contrastRatio(bgRGB, hexToRgbArray(fillColor)) < 5.5) fillColor = "#111111";
    strokeColor = null;
    strokeWidth = 0;
  }
  // Category 10: Dark Brown / Bronze
  else if (L < 0.32 && H >= 15 && H <= 55) {
    category = "dark_brown";
    effectiveDarkBg = true;
    const creamRatio = contrastRatio(bgRGB, [254, 240, 138]);
    fillColor = creamRatio >= 5.0 ? "#FEF08A" : "#FFFFFF";
    strokeColor = "#140B05";
    strokeWidth = Math.max(3, Math.round(fontSize * 0.18 * 10) / 10);
  }
  // Safe universal fallback for any intermediate hue/luminance
  else {
    const blackRatio = contrastRatio(bgRGB, [17, 17, 17]);
    const yellowRgb = hexToRgbArray(darkYellowHex);
    const yellowRatio = contrastRatio(bgRGB, yellowRgb);
    const yellowHsl = rgbToHsl(yellowRgb[0], yellowRgb[1], yellowRgb[2]);
    const yellowSafe = !hasColorCollision(z.bgHSL, yellowHsl, bgRGB, yellowRgb);

    if (blackRatio >= 5.5) {
      effectiveDarkBg = false;
      fillColor = "#111111";
      strokeColor = preset === "high_contrast" ? "#FFFFFF" : null;
      strokeWidth = preset === "high_contrast" ? 2 : 0;
    } else if (yellowSafe && yellowRatio >= 4.5) {
      effectiveDarkBg = true;
      fillColor = darkYellowHex;
      strokeColor = "#09090B";
      strokeWidth = Math.max(3, Math.round(fontSize * 0.18 * 10) / 10);
    } else {
      effectiveDarkBg = true;
      fillColor = "#FFFFFF";
      strokeColor = "#09090B";
      strokeWidth = Math.max(3, Math.round(fontSize * 0.18 * 10) / 10);
    }
  }

  // Optional Story Accent Color (`fg`) preservation with WCAG + Collision verification
  let accentApplied = false;
  let accentAdjusted = false;
  if (preserveAccentColor && options.fgColorHint) {
    const accent = tryResolveAccentFg(options.fgColorHint, z);
    if (accent) {
      fillColor = accent.fillColor;
      accentApplied = accent.accentApplied;
      accentAdjusted = accent.accentAdjusted;
      if (accent.strokeColor) {
        strokeColor = accent.strokeColor;
        strokeWidth = Math.max(3, Math.round(fontSize * 0.18 * 10) / 10);
      }
    }
  }

  // High-Contrast preset reinforcement on colored/non-white backgrounds
  if (preset === "high_contrast" && !strokeColor && category !== "white_light" && category !== "spiky_white_core") {
    strokeColor = effectiveDarkBg ? "#09090B" : "#FFFFFF";
    strokeWidth = Math.max(2.5, Math.round(fontSize * 0.16 * 10) / 10);
  }

  // Final guaranteed WCAG safety floor (non-gradient solid backgrounds)
  const finalFgRgb = hexToRgbArray(fillColor) || [17, 17, 17];
  let finalContrast = contrastRatio(bgRGB, finalFgRgb);
  if (!z.isGradient && finalContrast < 4.5) {
    const bR = contrastRatio(bgRGB, [17, 17, 17]);
    const wR = contrastRatio(bgRGB, [255, 255, 255]);
    if (bR >= wR) {
      fillColor = "#111111";
      strokeColor = "#FFFFFF";
      strokeWidth = Math.max(2.5, Math.round(fontSize * 0.16 * 10) / 10);
      finalContrast = bR;
    } else {
      fillColor = "#FFFFFF";
      strokeColor = "#09090B";
      strokeWidth = Math.max(3, Math.round(fontSize * 0.18 * 10) / 10);
      finalContrast = wR;
    }
  }

  return {
    category,
    backdropMode,
    backdropHex,
    gradientStops: z.isGradient ? z.gradientStops : null,
    effectiveDarkBg,
    isSpikyWhiteCore: Boolean(z.isSpikyWhiteCore),
    fillColor,
    strokeColor,
    strokeWidth,
    shadowColor: null,
    accentApplied,
    accentAdjusted,
    lineHeightMultiplier: strokeWidth >= 3 ? 1.28 : 1.2,
    contrast: Math.round(finalContrast * 100) / 100
  };
}
