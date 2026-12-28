import { colorDistance, computeMedianColor, hexToRgb, rgbToHex } from "./typesetting.js";

/**
 * Pure pixel-level Smart Wipe & Inpainting engine operating on RGBA Uint8ClampedArrays.
 * Zero DOM dependency so every algorithm is fast and unit-testable in Node.js.
 */

export function pixelLuminance(r, g, b) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Computes safe expanded pixel rectangle (+6–10% padding) clamped to image bounds.
 */
export function expandBoxPixels(box2d, imgW, imgH, padRatio = 0.08) {
  const [ymin, xmin, ymax, xmax] = box2d;
  const x0 = (xmin / 1000) * imgW;
  const y0 = (ymin / 1000) * imgH;
  const x1 = (xmax / 1000) * imgW;
  const y1 = (ymax / 1000) * imgH;
  const w = Math.max(4, x1 - x0);
  const h = Math.max(4, y1 - y0);

  const padX = Math.max(3, Math.min(18, Math.round(w * padRatio)));
  const padY = Math.max(3, Math.min(18, Math.round(h * padRatio)));

  const ex0 = Math.max(0, Math.floor(x0 - padX));
  const ey0 = Math.max(0, Math.floor(y0 - padY));
  const ex1 = Math.min(imgW, Math.ceil(x1 + padX));
  const ey1 = Math.min(imgH, Math.ceil(y1 + padY));

  return {
    core: { x0: Math.floor(x0), y0: Math.floor(y0), x1: Math.ceil(x1), y1: Math.ceil(y1) },
    expanded: { x0: ex0, y0: ey0, x1: ex1, y1: ey1, width: Math.max(1, ex1 - ex0), height: Math.max(1, ey1 - ey0) }
  };
}

/**
 * Samples clean background color from an RGBA patch while excluding dark ink
 * (lum < 90 on light bubbles) or bright text (lum > 175 on dark bubbles).
 */
export function sampleCleanBackgroundRgb(rgba, width, height, darkBg = false, fallbackHex = "#ffffff") {
  const clean = [];
  const all = [];
  const stepX = Math.max(1, Math.floor(width / 20));
  const stepY = Math.max(1, Math.floor(height / 20));

  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const i = (y * width + x) * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      const lum = pixelLuminance(r, g, b);
      all.push({ r, g, b });
      if (!darkBg && lum >= 95) clean.push({ r, g, b });
      else if (darkBg && lum <= 165) clean.push({ r, g, b });
    }
  }

  if (clean.length >= 6) return computeMedianColor(clean);
  if (all.length > 0) return computeMedianColor(all);
  return hexToRgb(fallbackHex);
}

/**
 * Bounded Flood-Fill + Reverse Exterior-Wall Contour Masking for speech/thought bubbles.
 *
 * How it erases 100% of original glyphs while keeping bubble outlines untouched:
 * 1) BFS floods background-like pixels starting from clean seeds inside the core box.
 *    Stops immediately at dark ink walls (speech bubble outline, spikes, tail).
 * 2) If flood does NOT escape across the outer window perimeter (< 28% perimeter touched),
 *    the bubble is enclosed!
 * 3) Reverse BFS from window perimeter marks all exterior pixels + the outer bubble border wall.
 *    Every pixel NOT marked exterior = 100% of interior background + 100% of original text glyphs!
 * 4) If bubble is open (escaped), falls back to a smooth feathered rounded-ellipse patch covering
 *    the expanded core box completely so zero original text remains visible.
 *
 * Returns `{ outRgba, bgHex, enclosed }` where `outRgba` has alpha > 0 only on wiped pixels.
 */
export function buildBubbleWipePatch({
  srcRgba,
  patchW,
  patchH,
  coreLocal, // { x0, y0, x1, y1 } relative to patch
  darkBg = false,
  fallbackBgHex = "#ffffff"
}) {
  const total = patchW * patchH;
  const outRgba = new Uint8ClampedArray(total * 4);
  if (patchW < 4 || patchH < 4) {
    return { outRgba, bgHex: fallbackBgHex, enclosed: false };
  }

  // Sample clean background color specifically inside the core text zone
  const coreSamples = [];
  const cx0 = Math.max(0, Math.min(patchW - 1, coreLocal.x0));
  const cy0 = Math.max(0, Math.min(patchH - 1, coreLocal.y0));
  const cx1 = Math.max(cx0 + 1, Math.min(patchW, coreLocal.x1));
  const cy1 = Math.max(cy0 + 1, Math.min(patchH, coreLocal.y1));

  const stepX = Math.max(1, Math.floor((cx1 - cx0) / 18));
  const stepY = Math.max(1, Math.floor((cy1 - cy0) / 18));
  for (let y = cy0; y < cy1; y += stepY) {
    for (let x = cx0; x < cx1; x += stepX) {
      const i = (y * patchW + x) * 4;
      const r = srcRgba[i], g = srcRgba[i + 1], b = srcRgba[i + 2];
      const lum = pixelLuminance(r, g, b);
      if (!darkBg && lum >= 95) coreSamples.push({ r, g, b });
      else if (darkBg && lum <= 165) coreSamples.push({ r, g, b });
    }
  }

  const bgRgb =
    coreSamples.length >= 6
      ? computeMedianColor(coreSamples)
      : sampleCleanBackgroundRgb(srcRgba, patchW, patchH, darkBg, fallbackBgHex);
  const bgHex = rgbToHex(bgRgb.r, bgRgb.g, bgRgb.b);

  const bgTolerance = darkBg ? 54 : 52;
  const isBgPixel = (idx) => {
    const p = idx * 4;
    const r = srcRgba[p], g = srcRgba[p + 1], b = srcRgba[p + 2];
    const lum = pixelLuminance(r, g, b);
    if (!darkBg && lum < 90) return false;
    if (darkBg && lum > 175) return false;
    return colorDistance({ r, g, b }, bgRgb) <= bgTolerance;
  };

  // Step 1: BFS flood from clean background pixels inside core box
  const flooded = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  for (let y = cy0; y < cy1; y++) {
    for (let x = cx0; x < cx1; x++) {
      const idx = y * patchW + x;
      if (!flooded[idx] && isBgPixel(idx)) {
        flooded[idx] = 1;
        queue[tail++] = idx;
      }
    }
  }

  let perimeterTouched = 0;
  const perimeterTotal = Math.max(1, (patchW + patchH) * 2 - 4);

  while (head < tail) {
    const idx = queue[head++];
    const x = idx % patchW;
    const y = (idx - x) / patchW;
    if (x === 0 || y === 0 || x === patchW - 1 || y === patchH - 1) {
      perimeterTouched++;
    }
    // 4-connected neighbors
    if (x > 0) {
      const n = idx - 1;
      if (!flooded[n] && isBgPixel(n)) { flooded[n] = 1; queue[tail++] = n; }
    }
    if (x + 1 < patchW) {
      const n = idx + 1;
      if (!flooded[n] && isBgPixel(n)) { flooded[n] = 1; queue[tail++] = n; }
    }
    if (y > 0) {
      const n = idx - patchW;
      if (!flooded[n] && isBgPixel(n)) { flooded[n] = 1; queue[tail++] = n; }
    }
    if (y + 1 < patchH) {
      const n = idx + patchW;
      if (!flooded[n] && isBgPixel(n)) { flooded[n] = 1; queue[tail++] = n; }
    }
  }

  const escapeRatio = perimeterTouched / perimeterTotal;
  const enclosed = tail > 20 && escapeRatio < 0.28;

  if (enclosed) {
    // Step 2: Reverse BFS from outer perimeter over non-flooded pixels (marks exterior + outer bubble wall)
    const exterior = new Uint8Array(total);
    let eHead = 0;
    let eTail = 0;

    const pushExt = (idx) => {
      if (!flooded[idx] && !exterior[idx]) {
        exterior[idx] = 1;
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
      const idx = queue[eHead++];
      const x = idx % patchW;
      const y = (idx - x) / patchW;
      if (x > 0) pushExt(idx - 1);
      if (x + 1 < patchW) pushExt(idx + 1);
      if (y > 0) pushExt(idx - patchW);
      if (y + 1 < patchH) pushExt(idx + patchW);
    }

    // Paint every interior pixel (!exterior): 100% of enclosed text + interior bg, 0% of bubble border!
    for (let idx = 0; idx < total; idx++) {
      if (exterior[idx]) continue;
      const p = idx * 4;
      outRgba[p] = bgRgb.r;
      outRgba[p + 1] = bgRgb.g;
      outRgba[p + 2] = bgRgb.b;
      outRgba[p + 3] = 255;
    }

    // Also wipe any dark text stroke inside the inner core that barely touched the border
    // while avoiding pixels right on the patch boundary
    const safeInsetX = Math.max(2, Math.round((cx1 - cx0) * 0.04));
    const safeInsetY = Math.max(2, Math.round((cy1 - cy0) * 0.04));
    for (let y = cy0 + safeInsetY; y < cy1 - safeInsetY; y++) {
      for (let x = cx0 + safeInsetX; x < cx1 - safeInsetX; x++) {
        const idx = y * patchW + x;
        if (exterior[idx]) {
          // Only overwrite if at least 2 neighbors are already flooded interior (text touching wall)
          let interiorNeighbors = 0;
          if (x > 0 && flooded[idx - 1]) interiorNeighbors++;
          if (x + 1 < patchW && flooded[idx + 1]) interiorNeighbors++;
          if (y > 0 && flooded[idx - patchW]) interiorNeighbors++;
          if (y + 1 < patchH && flooded[idx + patchW]) interiorNeighbors++;
          if (interiorNeighbors >= 2) {
            const p = idx * 4;
            outRgba[p] = bgRgb.r;
            outRgba[p + 1] = bgRgb.g;
            outRgba[p + 2] = bgRgb.b;
            outRgba[p + 3] = 250;
          }
        }
      }
    }

    return { outRgba, bgHex, enclosed: true };
  }

  // Fallback for open / non-enclosed bubbles: feathered rounded-ellipse mask covering core box cleanly
  const coreCenterX = (cx0 + cx1) / 2;
  const coreCenterY = (cy0 + cy1) / 2;
  const rx = Math.max(6, (cx1 - cx0) * 0.54);
  const ry = Math.max(6, (cy1 - cy0) * 0.54);

  for (let y = 0; y < patchH; y++) {
    for (let x = 0; x < patchW; x++) {
      // Superellipse (squircle p=3.2) fits comic bubbles better than a harsh box or skinny oval
      const nx = Math.abs(x - coreCenterX) / rx;
      const ny = Math.abs(y - coreCenterY) / ry;
      const dist = Math.pow(Math.pow(nx, 3.2) + Math.pow(ny, 3.2), 1 / 3.2);
      if (dist <= 1.06) {
        const alpha = dist <= 0.88 ? 255 : Math.round(255 * Math.max(0, (1.06 - dist) / 0.18));
        const p = (y * patchW + x) * 4;
        outRgba[p] = bgRgb.r;
        outRgba[p + 1] = bgRgb.g;
        outRgba[p + 2] = bgRgb.b;
        outRgba[p + 3] = alpha;
      }
    }
  }

  return { outRgba, bgHex, enclosed: false };
}

/**
 * Edge-Color Patch Interpolation for floating text / SFX over artwork / dark backgrounds.
 * Samples all 4 outer perimeter edges of the patch, interpolates smoothly across (u,v)
 * to dissolve original glyphs seamlessly into surrounding artwork with feathered outer rim.
 */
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

  const topCol = computeMedianColor(topSamples);
  const botCol = computeMedianColor(botSamples);
  const leftCol = computeMedianColor(leftSamples);
  const rightCol = computeMedianColor(rightSamples);
  const overall = computeMedianColor([...topSamples, ...botSamples, ...leftSamples, ...rightSamples]);

  const feather = Math.max(2, Math.min(6, Math.round(Math.min(patchW, patchH) * 0.08)));

  for (let y = 0; y < patchH; y++) {
    const v = y / Math.max(1, patchH - 1);
    const edgeDistY = Math.min(y, patchH - 1 - y);
    for (let x = 0; x < patchW; x++) {
      const u = x / Math.max(1, patchW - 1);
      const edgeDistX = Math.min(x, patchW - 1 - x);
      const edgeDist = Math.min(edgeDistX, edgeDistY);
      const alpha = edgeDist >= feather ? 250 : Math.round(250 * ((edgeDist + 1) / (feather + 1)));

      // Smooth bilinear blend of vertical and horizontal border medians
      const r = 0.5 * (topCol.r * (1 - v) + botCol.r * v) + 0.5 * (leftCol.r * (1 - u) + rightCol.r * u);
      const g = 0.5 * (topCol.g * (1 - v) + botCol.g * v) + 0.5 * (leftCol.g * (1 - u) + rightCol.g * u);
      const b = 0.5 * (topCol.b * (1 - v) + botCol.b * v) + 0.5 * (leftCol.b * (1 - u) + rightCol.b * u);

      const p = (y * patchW + x) * 4;
      outRgba[p] = Math.round(r);
      outRgba[p + 1] = Math.round(g);
      outRgba[p + 2] = Math.round(b);
      outRgba[p + 3] = alpha;
    }
  }

  return { outRgba, bgHex: rgbToHex(overall.r, overall.g, overall.b) };
}
