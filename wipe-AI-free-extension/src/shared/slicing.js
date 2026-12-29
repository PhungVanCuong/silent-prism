/**
 * Smart Webtoon / Manhwa strip slicing, exact 1:1 inverse coordinate remapping,
 * and overlap-region duplicate box filtering (Turbo Fast-Scan Edition).
 *
 * - Keeps standard Japanese Manga pages (`aspect <= 1.65 && height <= 2200`) intact in 1 crisp frame!
 * - Slices tall Manhwa/Webtoon strips (`height > 1400` and tall vertical ratio `>= 1.65`, or `height > 2200`)
 *   into compact `1200px` slices with `overlap = 140px` (~40–65KB JPEG per slice, zero timeout/400 errors!).
 * - Exact pixel-space inverse coordinate mapping:
 *     origX1 = (xmin / 1000) * fullWidthPx
 *     origX2 = (xmax / 1000) * fullWidthPx
 *     origY1 = sliceTopPx + (ymin / 1000) * sliceHeightPx
 *     origY2 = sliceTopPx + (ymax / 1000) * sliceHeightPx
 */

export const DEFAULT_SLICE_CONFIG = {
  tallHeightThreshold: 1400,
  tallRatioThreshold: 1.65,
  absoluteHeightForceSlice: 2200,
  targetSliceHeight: 1200,
  minSliceHeight: 480,
  overlap: 140
};

/**
 * Determines whether an image should be sliced and computes exact slice metadata
 * in the original image's pixel coordinate space, strictly from top to bottom.
 */
export function computeSlices(width, height, config = {}) {
  const cfg = { ...DEFAULT_SLICE_CONFIG, ...config };
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));

  const ratio = h / w;
  const shouldSlice =
    h > cfg.absoluteHeightForceSlice ||
    (h > cfg.tallHeightThreshold && ratio >= cfg.tallRatioThreshold);

  if (!shouldSlice) {
    return [
      {
        index: 0,
        y: 0,
        sliceTopPx: 0,
        height: h,
        sliceHeightPx: h,
        imageWidth: w,
        fullWidthPx: w,
        imageHeight: h,
        fullHeightPx: h
      }
    ];
  }

  let sliceH = Math.max(cfg.minSliceHeight, Math.min(1400, cfg.targetSliceHeight));
  const overlap = Math.max(0, Math.min(Math.floor(sliceH * 0.3), cfg.overlap));
  if (h <= sliceH + Math.ceil(cfg.minSliceHeight * 0.45)) {
    sliceH = Math.max(cfg.minSliceHeight, Math.ceil(h / 2 + overlap / 2));
  }
  const step = Math.max(120, sliceH - overlap);

  const slices = [];
  let y = 0;
  let index = 0;
  while (y < h) {
    let sh = Math.min(sliceH, h - y);
    if (h - (y + sh) > 0 && h - (y + sh) < 180 && sh + (h - (y + sh)) <= sliceH + 200) {
      sh = h - y;
    }
    slices.push({
      index,
      y,
      sliceTopPx: y,
      height: sh,
      sliceHeightPx: sh,
      imageWidth: w,
      fullWidthPx: w,
      imageHeight: h,
      fullHeightPx: h
    });
    if (y + sh >= h) break;
    y += step;
    index++;
  }
  return slices;
}

/**
 * Exact 1:1 inverse mapping of `[ymin, xmin, ymax, xmax]` (0..1000) from a slice
 * back to normalized `[ymin, xmin, ymax, xmax]` (0..1000) of the full original image.
 */
export function remapBoxFromSlice(box2d, slice) {
  const rawY1 = Math.min(Number(box2d[0]) || 0, Number(box2d[2]) || 0);
  const rawY2 = Math.max(Number(box2d[0]) || 0, Number(box2d[2]) || 0);
  const rawX1 = Math.min(Number(box2d[1]) || 0, Number(box2d[3]) || 0);
  const rawX2 = Math.max(Number(box2d[1]) || 0, Number(box2d[3]) || 0);

  const fullW = Math.max(1, slice.fullWidthPx ?? slice.imageWidth ?? 1);
  const fullH = Math.max(1, slice.fullHeightPx ?? slice.imageHeight ?? 1);
  const sliceTop = slice.sliceTopPx ?? slice.y ?? 0;
  const sliceH = Math.max(1, slice.sliceHeightPx ?? slice.height ?? fullH);

  const origX1 = (rawX1 / 1000) * fullW;
  const origX2 = (rawX2 / 1000) * fullW;
  const origY1 = sliceTop + (rawY1 / 1000) * sliceH;
  const origY2 = sliceTop + (rawY2 / 1000) * sliceH;

  return [
    Math.max(0, Math.min(1000, Math.round((origY1 / fullH) * 1000))),
    Math.max(0, Math.min(1000, Math.round((origX1 / fullW) * 1000))),
    Math.max(0, Math.min(1000, Math.round((origY2 / fullH) * 1000))),
    Math.max(0, Math.min(1000, Math.round((origX2 / fullW) * 1000)))
  ];
}

export function computeBoxArea(box) {
  return Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);
}

export function computeBoxIntersection(a, b) {
  const iyMin = Math.max(a[0], b[0]);
  const ixMin = Math.max(a[1], b[1]);
  const iyMax = Math.min(a[2], b[2]);
  const ixMax = Math.min(a[3], b[3]);
  if (iyMax <= iyMin || ixMax <= ixMin) return 0;
  return (iyMax - iyMin) * (ixMax - ixMin);
}

export function computeIoU(a, b) {
  const inter = computeBoxIntersection(a, b);
  if (inter === 0) return 0;
  const union = computeBoxArea(a) + computeBoxArea(b) - inter;
  return union > 0 ? inter / union : 0;
}

export function computeContainment(a, b) {
  const inter = computeBoxIntersection(a, b);
  if (inter === 0) return 0;
  const minArea = Math.min(computeBoxArea(a), computeBoxArea(b));
  return minArea > 0 ? inter / minArea : 0;
}

function normalizeCompareText(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

function textSimilarity(a, b) {
  const na = normalizeCompareText(a);
  const nb = normalizeCompareText(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) {
    return Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
  }
  const bigrams = (s) => {
    const set = new Map();
    if (s.length < 2) {
      set.set(s, 1);
      return set;
    }
    for (let i = 0; i < s.length - 1; i++) {
      const bg = s.slice(i, i + 2);
      set.set(bg, (set.get(bg) || 0) + 1);
    }
    return set;
  };
  const ba = bigrams(na);
  const bb = bigrams(nb);
  let overlap = 0;
  let totalA = 0;
  let totalB = 0;
  for (const v of ba.values()) totalA += v;
  for (const v of bb.values()) totalB += v;
  for (const [k, va] of ba.entries()) {
    if (bb.has(k)) overlap += Math.min(va, bb.get(k));
  }
  return totalA + totalB > 0 ? (2 * overlap) / (totalA + totalB) : 0;
}

/**
 * Merges blocks from sliced webtoon segments, dropping duplicates created in
 * overlap seams (IoU > 0.45) while favoring complete non-cut bubbles.
 */
export function mergeSliceResults(sliceResults, opts = {}) {
  const iouThreshold = opts.iouThreshold ?? 0.45;
  const containmentThreshold = opts.containmentThreshold ?? 0.62;

  const candidates = [];
  for (const { slice, blocks } of sliceResults) {
    for (const block of blocks || []) {
      const mappedBox = remapBoxFromSlice(block.box_2d, slice);
      const localYMin = block.box_2d[0];
      const localYMax = block.box_2d[2];
      const touchesTop = slice.y > 0 && localYMin < 18;
      const touchesBottom = slice.y + slice.height < slice.imageHeight && localYMax > 982;
      const completenessScore =
        (touchesTop ? -2.5 : 0) +
        (touchesBottom ? -2.5 : 0) +
        Math.min(3, (block.original || block.translated).length / 40) +
        Math.min(2, computeBoxArea(mappedBox) / 20000);

      candidates.push({
        ...block,
        box_2d: mappedBox,
        _score: completenessScore,
        _sliceIndex: slice.index
      });
    }
  }

  candidates.sort((a, b) => b._score - a._score);

  const kept = [];
  for (const cand of candidates) {
    let duplicate = false;
    for (const prev of kept) {
      const iou = computeIoU(cand.box_2d, prev.box_2d);
      const contain = computeContainment(cand.box_2d, prev.box_2d);
      const sameSlice = cand._sliceIndex === prev._sliceIndex;
      if (iou > iouThreshold) {
        duplicate = true;
        break;
      }
      if (!sameSlice && contain >= containmentThreshold) {
        const sim = textSimilarity(cand.original || cand.translated, prev.original || prev.translated);
        if (sim >= 0.45 || contain >= 0.78) {
          duplicate = true;
          break;
        }
      }
    }
    if (!duplicate) {
      kept.push(cand);
    }
  }

  kept.sort((a, b) => a.box_2d[0] - b.box_2d[0] || a.box_2d[1] - b.box_2d[1]);
  return kept.map(({ _score, _sliceIndex, ...rest }) => rest);
}

/**
 * Computes exact aspect-preserving resize dimensions (ZERO extra padding or aspect distortion).
 */
export function computeScaledDimensions(width, height, maxWidth = 840) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (w <= maxWidth) return { width: w, height: h, scale: 1 };
  const scale = maxWidth / w;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    scale
  };
}
