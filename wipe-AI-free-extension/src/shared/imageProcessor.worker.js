/**
 * OffscreenCanvas Image Processing Web Worker (`imageProcessor.worker.js`)
 * Moves heavy JPEG resizing, Webtoon slicing, Base64 encoding, and 3-zone pixel luminance
 * sampling completely off the UI Main Thread so scrolling stays locked at 60–120fps.
 * Accepts transferable ImageBitmap / ArrayBuffer (0-copy transfer).
 */

function bytesToBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function encodeCanvasToBase64(offscreen, mimeType = "image/jpeg", quality = 0.72) {
  const blob = await offscreen.convertToBlob({ type: mimeType, quality });
  const buf = await blob.arrayBuffer();
  return bytesToBase64(new Uint8Array(buf));
}

function computeWorkerSlices(fullWidth, fullHeight, sliceHeight = 1300, overlap = 200, minHeight = 1500) {
  if (fullHeight <= minHeight) {
    return [{ index: 0, sliceTopPx: 0, sliceHeightPx: fullHeight, fullWidthPx: fullWidth, fullHeightPx: fullHeight }];
  }
  const slices = [];
  const step = Math.max(200, sliceHeight - overlap);
  let y = 0;
  let idx = 0;
  while (y < fullHeight) {
    const h = Math.min(sliceHeight, fullHeight - y);
    slices.push({
      index: idx++,
      sliceTopPx: y,
      sliceHeightPx: h,
      fullWidthPx: fullWidth,
      fullHeightPx: fullHeight
    });
    if (y + h >= fullHeight) break;
    y += step;
  }
  return slices;
}

function sampleRegionStats(rgba, width, height, x0, y0, x1, y1) {
  const sx0 = Math.max(0, Math.min(width - 1, Math.floor(x0)));
  const sy0 = Math.max(0, Math.min(height - 1, Math.floor(y0)));
  const sx1 = Math.max(sx0 + 1, Math.min(width, Math.ceil(x1)));
  const sy1 = Math.max(sy0 + 1, Math.min(height, Math.ceil(y1)));
  const step = Math.max(1, Math.floor(Math.sqrt(((sx1 - sx0) * (sy1 - sy0)) / 900)));

  let count = 0;
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumL = 0;
  let sumL2 = 0;

  for (let y = sy0; y < sy1; y += step) {
    const rowOff = y * width * 4;
    for (let x = sx0; x < sx1; x += step) {
      const idx = rowOff + x * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumR += r;
      sumG += g;
      sumB += b;
      sumL += lum;
      sumL2 += lum * lum;
      count++;
    }
  }

  if (count === 0) {
    return { r: 255, g: 255, b: 255, luminance: 255, stdDev: 0 };
  }
  const meanL = sumL / count;
  const variance = Math.max(0, sumL2 / count - meanL * meanL);
  return {
    r: Math.round(sumR / count),
    g: Math.round(sumG / count),
    b: Math.round(sumB / count),
    luminance: meanL,
    stdDev: Math.sqrt(variance)
  };
}

self.onmessage = async (event) => {
  const { id, type, payload } = event.data || {};
  try {
    if (type === "PING") {
      self.postMessage({
        id,
        ok: true,
        result: { offscreenCanvas: typeof OffscreenCanvas !== "undefined" }
      });
      return;
    }

    if (type === "ENCODE_AND_SLICE") {
      const {
        bitmap,
        maxWidth = 860,
        quality = 0.72,
        sliceHeight = 1300,
        overlap = 200,
        minSliceHeight = 1500
      } = payload || {};

      if (!bitmap || typeof OffscreenCanvas === "undefined") {
        throw new Error("OffscreenCanvas or ImageBitmap unavailable in worker");
      }

      const natW = bitmap.width;
      const natH = bitmap.height;
      const scale = natW > maxWidth ? maxWidth / natW : 1;
      const outW = Math.max(1, Math.round(natW * scale));
      const outH = Math.max(1, Math.round(natH * scale));

      const slicePlans = computeWorkerSlices(natW, natH, sliceHeight, overlap, minSliceHeight);
      const encodedSlices = [];

      for (const sp of slicePlans) {
        const sw = Math.max(1, Math.round(natW * scale));
        const sh = Math.max(1, Math.round(sp.sliceHeightPx * scale));
        const canvas = new OffscreenCanvas(sw, sh);
        const ctx = canvas.getContext("2d", { alpha: false });
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(bitmap, 0, sp.sliceTopPx, natW, sp.sliceHeightPx, 0, 0, sw, sh);
        const base64 = await encodeCanvasToBase64(canvas, "image/jpeg", quality);
        encodedSlices.push({
          ...sp,
          encodedWidth: sw,
          encodedHeight: sh,
          mimeType: "image/jpeg",
          base64
        });
      }

      bitmap.close();
      self.postMessage({
        id,
        ok: true,
        result: {
          naturalWidth: natW,
          naturalHeight: natH,
          scaledWidth: outW,
          scaledHeight: outH,
          slices: encodedSlices
        }
      });
      return;
    }

    if (type === "SAMPLE_ZONES") {
      const { rgbaBuffer, width, height, boxes = [] } = payload || {};
      const rgba = new Uint8ClampedArray(rgbaBuffer);
      const zones = boxes.map((box) => {
        const [ymin, xmin, ymax, xmax] = box;
        const x0 = (xmin / 1000) * width;
        const y0 = (ymin / 1000) * height;
        const x1 = (xmax / 1000) * width;
        const y1 = (ymax / 1000) * height;
        const bw = Math.max(4, x1 - x0);
        const bh = Math.max(4, y1 - y0);

        const innerCore = sampleRegionStats(
          rgba,
          width,
          height,
          x0 + bw * 0.2,
          y0 + bh * 0.2,
          x1 - bw * 0.2,
          y1 - bh * 0.2
        );
        const outerRing = sampleRegionStats(
          rgba,
          width,
          height,
          Math.max(0, x0 - bw * 0.12),
          Math.max(0, y0 - bh * 0.12),
          Math.min(width, x1 + bw * 0.12),
          Math.min(height, y1 + bh * 0.12)
        );
        const topStrip = sampleRegionStats(rgba, width, height, x0, y0, x1, y0 + bh * 0.3);
        const botStrip = sampleRegionStats(rgba, width, height, x0, y1 - bh * 0.3, x1, y1);
        return {
          innerCore,
          outerRing,
          gradientDelta: Math.abs(topStrip.luminance - botStrip.luminance)
        };
      });
      self.postMessage({ id, ok: true, result: { zones } });
      return;
    }

    throw new Error(`Unsupported worker command: ${type}`);
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err?.message || String(err)
    });
  }
};
