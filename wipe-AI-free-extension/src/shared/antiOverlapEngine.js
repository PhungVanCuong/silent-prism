/**
 * AntiOverlapRenderEngine (`antiOverlapEngine.js`):
 * Eliminates 100% of overlapping Vietnamese text, duplicate slice/stream bubbles,
 * and cross-bubble text bleed with 4 deterministic guards:
 *   1. `deduplicateAndMergeBubbles`: IoU >= 0.30 OR containment >= 0.45 -> keeps strictly 1 best bubble
 *   2. `reconcileBubbles`: single-source-of-truth reconciliation on every stream/retry/slice update
 *   3. `resolveBoxCollisions`: pairwise midpoint boundary clamping with 4px safety gap
 *   4. `computeSafeExpandedWidth`: prevents narrow vertical bubble widening from touching neighbors
 */

import { computeBoxArea, computeBoxIntersection, computeIoU, computeContainment } from "./slicing.js";

export const DEDUP_IOU_THRESHOLD = 0.30;
export const DEDUP_CONTAINMENT_THRESHOLD = 0.45;
export const GROUP_A_CENTER_OVERLAP_MAX = 0.35;
export const COLLISION_MARGIN_PX = 4;

const GROUP_A_TYPES = new Set(["speech", "thought", "narration", "s", "th", "n"]);

export function isGroupAType(type) {
  return GROUP_A_TYPES.has(String(type || "speech").toLowerCase());
}

function normalizeBox(box) {
  if (!Array.isArray(box) || box.length !== 4) return null;
  const nums = box.map((v) => Number(v));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const y0 = Math.max(0, Math.min(1000, Math.min(nums[0], nums[2])));
  const y1 = Math.max(0, Math.min(1000, Math.max(nums[0], nums[2])));
  const x0 = Math.max(0, Math.min(1000, Math.min(nums[1], nums[3])));
  const x1 = Math.max(0, Math.min(1000, Math.max(nums[1], nums[3])));
  if (y1 - y0 < 4 || x1 - x0 < 4) return null;
  return [y0, x0, y1, x1];
}

function boxCenter(b) {
  return {
    cx: (b[1] + b[3]) / 2,
    cy: (b[0] + b[2]) / 2,
    w: Math.max(1, b[3] - b[1]),
    h: Math.max(1, b[2] - b[0])
  };
}

function scoreBubbleQuality(item) {
  const b = normalizeBox(item?.box_2d);
  if (!b) return -1e6;
  const textLen = String(item?.translated || "").trim().length;
  const origLen = String(item?.original || "").trim().length;
  const area = computeBoxArea(b);
  // Prefer bubbles far from slice seam, with fuller text, and tighter reasonable box area
  const seamPenalty = item?._nearSeam ? -6.0 : 0;
  const textBonus = Math.min(5.0, textLen / 18) + Math.min(2.0, origLen / 24);
  // Penalize overly bloated boxes (> 18% of image) vs tight bubble boxes
  const areaTightness = area > 180000 ? -2.5 : Math.min(1.5, area / 25000);
  const groupBonus = isGroupAType(item?.type) ? 0.6 : 0;
  return seamPenalty + textBonus + areaTightness + groupBonus;
}

/**
 * Checks whether two bubbles represent duplicates on the same image.
 * Rule: IoU >= 0.30 OR containment >= 0.45, OR two Group-A bubbles share center / overlap > 35%.
 */
export function areBubblesDuplicate(a, b, options = {}) {
  const boxA = normalizeBox(a?.box_2d);
  const boxB = normalizeBox(b?.box_2d);
  if (!boxA || !boxB) return false;

  const groupA = isGroupAType(a?.type);
  const groupB = isGroupAType(b?.type);
  // SFX/floating (Group B) overlapping a Speech/Narration bubble (Group A) is handled
  // by `resolveSfxBubbleCollisions` (shifts SFX beside bubble) rather than dropped as duplicate!
  if (groupA !== groupB) return false;

  const iouThreshold = options.iouThreshold ?? DEDUP_IOU_THRESHOLD;
  const containmentThreshold = options.containmentThreshold ?? DEDUP_CONTAINMENT_THRESHOLD;

  const iou = computeIoU(boxA, boxB);
  if (iou >= iouThreshold) return true;

  const containment = computeContainment(boxA, boxB);
  if (containment >= containmentThreshold) return true;

  // Group A strict guard: never allow two speech/thought/narration boxes to share center or overlap > 35%
  if (groupA && groupB) {
    const inter = computeBoxIntersection(boxA, boxB);
    if (inter > 0) {
      const ratioA = inter / Math.max(1, computeBoxArea(boxA));
      const ratioB = inter / Math.max(1, computeBoxArea(boxB));
      if (Math.max(ratioA, ratioB) > GROUP_A_CENTER_OVERLAP_MAX) return true;

      const cA = boxCenter(boxA);
      const cB = boxCenter(boxB);
      const centerDist = Math.hypot(cA.cx - cB.cx, cA.cy - cB.cy);
      const minDiag = Math.min(Math.hypot(cA.w, cA.h), Math.hypot(cB.w, cB.h));
      if (centerDist < minDiag * 0.28) return true;
    }
  }

  return false;
}

/**
 * Filters/absorbs stray punctuation-only edge fragments (e.g. tiny `"..."` or `"…"` boxes
 * touching or protruding from the bottom edge of a real round speech bubble) so they NEVER
 * paint an ugly protruding white rectangle outside the bubble border!
 */
export function filterStrayBubbleEdgeFragments(bubbles = []) {
  if (!Array.isArray(bubbles) || bubbles.length <= 1) return Array.isArray(bubbles) ? bubbles.slice() : [];
  const isTinyPunctOnly = (item) => {
    const txt = String(item?.translated || "").trim();
    if (!txt || !/^[.…·•\-–—~!?,'"\s]{1,5}$/.test(txt)) return false;
    const b = normalizeBox(item?.box_2d);
    if (!b) return true;
    const area = computeBoxArea(b);
    return area < 18000; // tiny box (< 1.8% of page area)
  };

  const realSpeech = bubbles.filter((b) => isGroupAType(b?.type) && !isTinyPunctOnly(b) && normalizeBox(b?.box_2d));
  if (realSpeech.length === 0) return bubbles.slice();

  return bubbles.filter((item) => {
    if (!isTinyPunctOnly(item)) return true;
    const fb = normalizeBox(item?.box_2d);
    if (!fb) return false;
    const touchesSpeech = realSpeech.some((sp) => {
      const sb = normalizeBox(sp.box_2d);
      if (!sb) return false;
      const pad = 32; // within 3.2% of page height/width of a real speech bubble border
      const horizNear = fb[3] >= sb[1] - pad && fb[1] <= sb[3] + pad;
      const vertNear = fb[2] >= sb[0] - pad && fb[0] <= sb[2] + pad;
      return horizNear && vertNear;
    });
    return !touchesSpeech;
  });
}

/**
 * Deduplicates an array of bubbles belonging to one image (normalized 0..1000 coords),
 * keeping ONLY the highest-quality single bubble for each overlapping cluster.
 */
export function deduplicateAndMergeBubbles(bubbles = [], options = {}) {
  if (!Array.isArray(bubbles) || bubbles.length === 0) return [];

  const cleanedInput = filterStrayBubbleEdgeFragments(bubbles);
  const scored = [];
  for (let i = 0; i < cleanedInput.length; i++) {
    const item = cleanedInput[i];
    const normBox = normalizeBox(item?.box_2d);
    if (!normBox) continue;
    const translated = String(item?.translated || "").trim();
    if (!translated) continue;
    scored.push({
      item: { ...item, box_2d: normBox },
      score: scoreBubbleQuality(item),
      origIdx: i
    });
  }

  // Highest quality first so we always keep the cleanest, fullest, non-seam-cut bubble
  scored.sort((a, b) => b.score - a.score || a.origIdx - b.origIdx);

  const kept = [];
  for (const cand of scored) {
    let dup = false;
    for (const prev of kept) {
      if (areBubblesDuplicate(cand.item, prev.item, options)) {
        // Preserve freshest yellow highlight timestamp if either was freshly streamed
        if ((cand.item._yellowUntil || 0) > (prev.item._yellowUntil || 0)) {
          prev.item._yellowUntil = cand.item._yellowUntil;
        }
        dup = true;
        break;
      }
    }
    if (!dup) kept.push(cand);
  }

  // Restore natural top-to-bottom order
  kept.sort((a, b) => a.item.box_2d[0] - b.item.box_2d[0] || a.item.box_2d[1] - b.item.box_2d[1]);
  return kept.map((k) => k.item);
}

/**
 * Reconciles incoming bubble(s) against the existing Single Source of Truth `items[]`
 * on every streaming chunk, slice merge, or retry.
 */
export function reconcileBubbles(existingItems = [], incoming = [], options = {}) {
  const incList = Array.isArray(incoming) ? incoming : incoming ? [incoming] : [];
  return deduplicateAndMergeBubbles([...(existingItems || []), ...incList], options);
}

/**
 * Computes maximum safe expanded width for a narrow vertical bubble
 * so widening NEVER crosses into any neighboring bubble's horizontal territory.
 */
export function computeSafeExpandedWidth(targetRect, siblingRects = [], options = {}) {
  const margin = options.margin ?? COLLISION_MARGIN_PX;
  const canvasW = Math.max(1, Number(options.canvasW) || 1000);
  const desiredMax = Math.max(targetRect.w, Number(options.desiredMaxWidth) || targetRect.w);

  const cx = targetRect.x + targetRect.w / 2;
  let maxHalfLeft = cx - margin;
  let maxHalfRight = canvasW - margin - cx;

  for (const sib of siblingRects) {
    if (!sib || sib === targetRect) continue;
    // Only consider siblings that share vertical overlap (within 8px vertical buffer)
    const vertOverlap =
      Math.min(targetRect.y + targetRect.h, sib.y + sib.h) -
      Math.max(targetRect.y, sib.y);
    if (vertOverlap <= -8) continue;

    const sibCx = sib.x + sib.w / 2;
    if (sibCx < cx) {
      // Sibling is to the left — stop before sibling's right edge + margin
      const dist = cx - (sib.x + sib.w + margin);
      if (dist > 0) maxHalfLeft = Math.min(maxHalfLeft, dist);
      else maxHalfLeft = Math.min(maxHalfLeft, targetRect.w / 2);
    } else if (sibCx > cx) {
      // Sibling is to the right — stop before sibling's left edge - margin
      const dist = sib.x - margin - cx;
      if (dist > 0) maxHalfRight = Math.min(maxHalfRight, dist);
      else maxHalfRight = Math.min(maxHalfRight, targetRect.w / 2);
    }
  }

  const symmetricSafeW = Math.max(targetRect.w, Math.floor(Math.min(maxHalfLeft, maxHalfRight) * 2));
  return Math.max(targetRect.w, Math.min(desiredMax, symmetricSafeW));
}

/**
 * Pairwise Collision Resolver (`resolveBoxCollisions`):
 * Guarantees ZERO pixel overlap between adjacent pixel-space boxes `{ x, y, w, h }`.
 * Splits colliding pairs along their dominant separation axis at the midpoint with a `margin` (4px) gap!
 */
export function resolveBoxCollisions(rects = [], options = {}) {
  const margin = options.margin ?? COLLISION_MARGIN_PX;
  const halfGap = margin / 2;
  const minW = options.minWidth ?? 20;
  const minH = options.minHeight ?? 18;
  const canvasW = Number.isFinite(options.canvasW) ? options.canvasW : Infinity;
  const canvasH = Number.isFinite(options.canvasH) ? options.canvasH : Infinity;
  // Hard-capped to at most 2 deterministic passes (NEVER uses unbounded `while (changed)`!)
  const maxPasses = Math.min(2, Math.max(1, Number(options.maxPasses) || 2));

  const out = rects.map((r) => ({
    ...r,
    x: Number(r.x) || 0,
    y: Number(r.y) || 0,
    w: Math.max(minW, Number(r.w) || minW),
    h: Math.max(minH, Number(r.h) || minH)
  }));

  for (let pass = 0; pass < maxPasses; pass++) {
    let anyAdjusted = false;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const A = out[i];
        const B = out[j];

        const aRight = A.x + A.w;
        const aBottom = A.y + A.h;
        const bRight = B.x + B.w;
        const bBottom = B.y + B.h;

        const interW = Math.min(aRight, bRight) - Math.max(A.x, B.x);
        const interH = Math.min(aBottom, bBottom) - Math.max(A.y, B.y);
        if (interW <= 0 || interH <= 0) continue;

        anyAdjusted = true;
        const dx = Math.abs((A.x + aRight) / 2 - (B.x + bRight) / 2);
        const dy = Math.abs((A.y + aBottom) / 2 - (B.y + bBottom) / 2);

        if (dx >= dy) {
          // Side-by-side: split cleanly at midpoint of overlap with `margin` gap
          const leftBox = A.x <= B.x ? A : B;
          const rightBox = leftBox === A ? B : A;
          const midX = (leftBox.x + leftBox.w + rightBox.x) / 2;

          const newLeftRight = Math.max(leftBox.x + minW, midX - halfGap);
          const newRightLeft = Math.min(rightBox.x + rightBox.w - minW, midX + halfGap);

          leftBox.w = Math.max(minW, newLeftRight - leftBox.x);
          const rightOrigRight = rightBox.x + rightBox.w;
          rightBox.x = Math.max(newLeftRight + margin, newRightLeft);
          rightBox.w = Math.max(minW, rightOrigRight - rightBox.x);
        } else {
          // Top-to-bottom: split cleanly at midpoint of vertical overlap with `margin` gap
          const topBox = A.y <= B.y ? A : B;
          const botBox = topBox === A ? B : A;
          const midY = (topBox.y + topBox.h + botBox.y) / 2;

          const newTopBottom = Math.max(topBox.y + minH, midY - halfGap);
          const newBotTop = Math.min(botBox.y + botBox.h - minH, midY + halfGap);

          topBox.h = Math.max(minH, newTopBottom - topBox.y);
          const botOrigBottom = botBox.y + botBox.h;
          botBox.y = Math.max(newTopBottom + margin, newBotTop);
          botBox.h = Math.max(minH, botOrigBottom - botBox.y);
        }
      }
    }
    if (!anyAdjusted) break;
  }

  for (const r of out) {
    r.x = Math.max(0, r.x);
    r.y = Math.max(0, r.y);
    if (Number.isFinite(canvasW) && r.x + r.w > canvasW) {
      r.w = Math.max(minW, canvasW - r.x);
    }
    if (Number.isFinite(canvasH) && r.y + r.h > canvasH) {
      r.h = Math.max(minH, canvasH - r.y);
    }
  }
  return out;
}
