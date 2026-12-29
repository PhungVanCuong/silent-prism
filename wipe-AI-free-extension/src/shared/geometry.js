/**
 * Exact painted-image geometry calculations for 1:1 DOM-locked overlays,
 * accounting for `object-fit` (contain, cover, fill, none, scale-down),
 * `object-position`, padding, and borders.
 */

function parsePositionAxis(token, containerSize, itemSize, defaultFrac = 0.5) {
  if (!token) return (containerSize - itemSize) * defaultFrac;
  const t = String(token).trim().toLowerCase();
  if (t === "left" || t === "top") return 0;
  if (t === "right" || t === "bottom") return containerSize - itemSize;
  if (t === "center") return (containerSize - itemSize) * 0.5;
  if (t.endsWith("%")) {
    const pct = parseFloat(t);
    if (Number.isFinite(pct)) return (containerSize - itemSize) * (pct / 100);
  }
  if (t.endsWith("px")) {
    const px = parseFloat(t);
    if (Number.isFinite(px)) return px;
  }
  return (containerSize - itemSize) * defaultFrac;
}

/**
 * Pure calculation of the actual painted image rectangle inside an element's
 * border-box coordinates. Fully testable in Node.js without a browser DOM.
 */
export function computePaintedImageRect({
  boxWidth,
  boxHeight,
  naturalWidth = 0,
  naturalHeight = 0,
  paddingLeft = 0,
  paddingTop = 0,
  paddingRight = 0,
  paddingBottom = 0,
  borderLeft = 0,
  borderTop = 0,
  borderRight = 0,
  borderBottom = 0,
  objectFit = "fill",
  objectPosition = "50% 50%"
}) {
  const bw = Math.max(0, Number(boxWidth) || 0);
  const bh = Math.max(0, Number(boxHeight) || 0);
  const contentX = (Number(borderLeft) || 0) + (Number(paddingLeft) || 0);
  const contentY = (Number(borderTop) || 0) + (Number(paddingTop) || 0);
  const contentW = Math.max(
    0,
    bw - (Number(borderLeft) || 0) - (Number(borderRight) || 0) - (Number(paddingLeft) || 0) - (Number(paddingRight) || 0)
  );
  const contentH = Math.max(
    0,
    bh - (Number(borderTop) || 0) - (Number(borderBottom) || 0) - (Number(paddingTop) || 0) - (Number(paddingBottom) || 0)
  );

  const nw = Math.max(0, Number(naturalWidth) || 0);
  const nh = Math.max(0, Number(naturalHeight) || 0);
  const fit = String(objectFit || "fill").trim().toLowerCase();

  if (!nw || !nh || !contentW || !contentH || fit === "fill") {
    return {
      offsetX: contentX,
      offsetY: contentY,
      renderedWidth: contentW,
      renderedHeight: contentH,
      contentX,
      contentY,
      contentWidth: contentW,
      contentHeight: contentH,
      clipped: false
    };
  }

  const posParts = String(objectPosition || "50% 50%").trim().split(/\s+/);
  const posXTok = posParts[0] || "50%";
  const posYTok = posParts[1] || "50%";

  const natRatio = nw / nh;
  const boxRatio = contentW / contentH;
  let rw = contentW;
  let rh = contentH;
  let clipped = false;

  if (fit === "contain") {
    if (natRatio > boxRatio) {
      rw = contentW;
      rh = contentW / natRatio;
    } else {
      rh = contentH;
      rw = contentH * natRatio;
    }
  } else if (fit === "scale-down") {
    if (nw <= contentW && nh <= contentH) {
      rw = nw;
      rh = nh;
    } else if (natRatio > boxRatio) {
      rw = contentW;
      rh = contentW / natRatio;
    } else {
      rh = contentH;
      rw = contentH * natRatio;
    }
  } else if (fit === "cover") {
    clipped = true;
    if (natRatio > boxRatio) {
      rh = contentH;
      rw = contentH * natRatio;
    } else {
      rw = contentW;
      rh = contentW / natRatio;
    }
  } else if (fit === "none") {
    rw = nw;
    rh = nh;
    clipped = nw > contentW || nh > contentH;
  }

  const dx = parsePositionAxis(posXTok, contentW, rw, 0.5);
  const dy = parsePositionAxis(posYTok, contentH, rh, 0.5);

  return {
    offsetX: contentX + dx,
    offsetY: contentY + dy,
    renderedWidth: rw,
    renderedHeight: rh,
    contentX,
    contentY,
    contentWidth: contentW,
    contentHeight: contentH,
    clipped
  };
}

/**
 * Browser DOM helper returning the exact painted rectangle of an <img> or <canvas>
 * relative to its own border box, plus its border box rect.
 */
export function getPaintedImageRect(el) {
  const rect = el.getBoundingClientRect();
  const cs = window.getComputedStyle(el);
  const isCanvas = el.tagName === "CANVAS";
  const naturalWidth = isCanvas ? el.width : el.naturalWidth || rect.width;
  const naturalHeight = isCanvas ? el.height : el.naturalHeight || rect.height;

  const painted = computePaintedImageRect({
    boxWidth: rect.width,
    boxHeight: rect.height,
    naturalWidth,
    naturalHeight,
    paddingLeft: parseFloat(cs.paddingLeft) || 0,
    paddingTop: parseFloat(cs.paddingTop) || 0,
    paddingRight: parseFloat(cs.paddingRight) || 0,
    paddingBottom: parseFloat(cs.paddingBottom) || 0,
    borderLeft: parseFloat(cs.borderLeftWidth) || 0,
    borderTop: parseFloat(cs.borderTopWidth) || 0,
    borderRight: parseFloat(cs.borderRightWidth) || 0,
    borderBottom: parseFloat(cs.borderBottomWidth) || 0,
    objectFit: cs.objectFit || "fill",
    objectPosition: cs.objectPosition || "50% 50%"
  });

  return { ...painted, rect };
}
