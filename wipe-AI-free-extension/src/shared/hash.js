/**
 * Fast deterministic non-cryptographic 64-bit hash (two FNV-1a 32-bit lanes)
 * suitable for IndexedDB cache keys in both browser and Node.js runtimes.
 */
export function hashString(input) {
  const str = String(input ?? "");
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  h1 = (h1 ^ (h1 >>> 16)) >>> 0;
  h2 = (h2 ^ (h2 >>> 13)) >>> 0;
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function buildComicCacheKey({ imageUrl, targetLang, comicStyle, includeSfx, sliceSignature = "" }) {
  const cleanUrl = String(imageUrl || "").split("#")[0];
  return `comic:${hashString(`${cleanUrl}|${targetLang}|${comicStyle}|${includeSfx ? 1 : 0}|${sliceSignature}`)}`;
}

export function buildTextCacheKey({ text, targetLang, webStyle }) {
  return `text:${hashString(`${targetLang}|${webStyle}|${text}`)}`;
}

/**
 * Derive a stable series profile identifier from domain + series path prefix,
 * stripping chapter numbers so pronoun locks persist across chapters.
 */
export function deriveSeriesId(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, "").toLowerCase();
    const segments = u.pathname
      .split("/")
      .filter(Boolean)
      .map((s) => decodeURIComponent(s));

    const kept = [];
    for (const seg of segments) {
      const lower = seg.toLowerCase();
      if (
        /^(chapter|chap|ch|ep|episode|vol|volume|viewer|read|page)[-_.\s]*\d*/i.test(lower) ||
        /^\d+$/.test(lower) ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lower)
      ) {
        if (kept.length >= 1) break;
      }
      kept.push(seg);
      if (kept.length >= 3) break;
    }
    const slug = kept.join("/") || "default";
    return `${host}/${slug}`;
  } catch {
    return "unknown/default";
  }
}

export function matchesDomainRule(hostname, patterns = []) {
  const host = String(hostname || "").replace(/^www\./, "").toLowerCase();
  if (!host || !Array.isArray(patterns)) return false;
  return patterns.some((raw) => {
    const p = String(raw || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^\*\./, "").replace(/^www\./, "");
    if (!p) return false;
    return host === p || host.endsWith(`.${p}`);
  });
}
