/**
 * Fumetto-Grade Bookshelf (Saved Series Grouping + Time-Bucketed History + Offline Snapshots),
 * All-in-One Global Analytics Dashboard, and 1-File PC ↔ Android Unified Sync JSON.
 */

export const BOOKSHELF_STORAGE_KEY = "wipe_bookshelf_v2";
export const OFFLINE_SNAPSHOTS_KEY = "wipe_offline_snapshots_v2";
export const GLOBAL_ANALYTICS_KEY = "wipe_global_analytics_v2";

export const BOOKSHELF_TAGS = Object.freeze([
  { id: "reading", label: "Đang đọc" },
  { id: "favorite", label: "Yêu thích" },
  { id: "plan", label: "Đọc sau" },
  { id: "completed", label: "Đã xong" }
]);

/**
 * Extracts a clean canonical series base title from a chapter title
 * (e.g. "One Piece - Chapter 1102" -> "One Piece", "Solo Leveling Chap 45" -> "Solo Leveling").
 */
export function extractSeriesBaseTitle(rawTitle = "", fallbackDomain = "") {
  const cleaned = String(rawTitle || "")
    .replace(/\s*[-–—|•:]\s*(?:chapter|chap|ch\.?|ep\.?|episode|tập|chương|vol\.?)\s*\d+[\s\S]*$/i, "")
    .replace(/\s+(?:chapter|chap|ch\.?|ep\.?|episode|tập|chương)\s*\d+[\s\S]*$/i, "")
    .replace(/\s*\|\s*[^|]{2,40}$/i, "")
    .trim();
  return cleaned || String(fallbackDomain || "Bộ truyện chưa đặt tên").trim();
}

export function extractChapterNumber(rawTitle = "", url = "") {
  const m =
    String(rawTitle || "").match(/(?:chapter|chap|ch\.?|ep\.?|tập|chương)\s*(\d+(?:\.\d+)?)/i) ||
    String(url || "").match(/(?:chapter|chap|ch|episode|ep|c)[/_-]?(\d+(?:\.\d+)?)/i);
  return m ? Number(m[1]) : null;
}

/**
 * Groups saved bookmarks into canonical Series cards showing highest chapter read,
 * category tag (`Đang đọc`, `Yêu thích`, `Đọc sau`, `Đã xong`), offline snapshot badge, and pin status.
 */
export function groupBookmarksBySeries(bookmarks = [], offlineSnapshotUrls = new Set()) {
  const map = new Map();
  for (const item of bookmarks || []) {
    if (!item?.url) continue;
    const domain = String(item.domain || "").trim();
    const seriesTitle = String(item.seriesTitle || extractSeriesBaseTitle(item.title, domain)).trim();
    const key = `${seriesTitle.toLowerCase()}|${domain.toLowerCase()}`;
    const chapNum = Number.isFinite(item.chapterNumber)
      ? item.chapterNumber
      : extractChapterNumber(item.title, item.url);
    const hasOffline = Boolean(item.hasOffline || offlineSnapshotUrls.has(item.url));

    if (!map.has(key)) {
      map.set(key, {
        seriesKey: key,
        seriesTitle,
        domain,
        latestUrl: item.url,
        latestTitle: item.title || seriesTitle,
        highestChapter: chapNum,
        tag: item.tag || "reading",
        pinned: Boolean(item.pinned),
        hasOffline,
        updatedAt: Number(item.timestamp) || 0,
        chapters: [item]
      });
    } else {
      const grp = map.get(key);
      grp.chapters.push(item);
      if (item.pinned) grp.pinned = true;
      if (hasOffline) grp.hasOffline = true;
      if ((Number(item.timestamp) || 0) > grp.updatedAt) {
        grp.updatedAt = Number(item.timestamp) || 0;
        grp.latestUrl = item.url;
        grp.latestTitle = item.title || seriesTitle;
      }
      if (chapNum !== null && (grp.highestChapter === null || chapNum > grp.highestChapter)) {
        grp.highestChapter = chapNum;
      }
    }
  }
  return [...map.values()];
}

export function filterAndSortSeries(
  seriesList = [],
  { query = "", tag = "all", offlineOnly = false, sortBy = "recent" } = {}
) {
  const q = String(query || "").trim().toLowerCase();
  const filtered = (seriesList || []).filter((s) => {
    if (offlineOnly && !s.hasOffline) return false;
    if (tag && tag !== "all" && s.tag !== tag) return false;
    if (q) {
      const hay = `${s.seriesTitle} ${s.latestTitle} ${s.domain}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (sortBy === "az") {
      return a.seriesTitle.localeCompare(b.seriesTitle, "vi");
    }
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  return filtered;
}

/**
 * Buckets reading history strictly into 4 Fumetto chronological groups:
 * `Hôm nay` | `Hôm qua` | `7 ngày qua` | `Cũ hơn`.
 */
export function groupHistoryByTimeBucket(history = [], nowMs = Date.now()) {
  const dNow = new Date(nowMs);
  const startOfToday = new Date(dNow.getFullYear(), dNow.getMonth(), dNow.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOf7Days = startOfToday - 7 * 86_400_000;

  const buckets = {
    today: { id: "today", label: "Hôm nay", items: [] },
    yesterday: { id: "yesterday", label: "Hôm qua", items: [] },
    week: { id: "week", label: "7 ngày qua", items: [] },
    older: { id: "older", label: "Cũ hơn", items: [] }
  };

  const sorted = [...(history || [])].sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0));
  for (const item of sorted) {
    const ts = Number(item?.timestamp) || 0;
    if (ts >= startOfToday) buckets.today.items.push(item);
    else if (ts >= startOfYesterday) buckets.yesterday.items.push(item);
    else if (ts >= startOf7Days) buckets.week.items.push(item);
    else buckets.older.items.push(item);
  }

  return [buckets.today, buckets.yesterday, buckets.week, buckets.older].filter((b) => b.items.length > 0);
}

/**
 * All-in-One Global Analytics Tracker (Profile Item #10):
 * Aggregates chapters, images, bubbles, average translation speed (sec/image),
 * ads/popups/trackers blocked (+ estimated MB bandwidth saved), tokens used & saved %,
 * and per-AI contribution percentages!
 */
export function createEmptyGlobalAnalytics() {
  return {
    chaptersTranslated: 0,
    imagesTranslated: 0,
    bubblesTranslated: 0,
    totalLatencyMs: 0,
    latencySamples: 0,
    adsBlocked: 0,
    popupsBlocked: 0,
    trackersBlocked: 0,
    tokensUsed: 0,
    tokensSavedByCacheOrBatch: 0,
    byProviderImages: {},
    todayDate: new Date().toISOString().slice(0, 10),
    todayImages: 0,
    weekImages: 0
  };
}

export class GlobalAnalyticsTracker {
  constructor(initial = null) {
    this._state = {
      ...createEmptyGlobalAnalytics(),
      ...(initial && typeof initial === "object" ? structuredClone(initial) : {})
    };
    if (!this._state.byProviderImages || typeof this._state.byProviderImages !== "object") {
      this._state.byProviderImages = {};
    }
  }

  recordTranslation({
    providerId = "gemini",
    images = 1,
    bubbles = 0,
    latencyMs = 0,
    tokensUsed = 0,
    tokensSaved = 0,
    newChapter = false
  } = {}) {
    const today = new Date().toISOString().slice(0, 10);
    if (this._state.todayDate !== today) {
      this._state.todayDate = today;
      this._state.todayImages = 0;
    }
    const imgCount = Math.max(0, Number(images) || 0);
    if (newChapter) this._state.chaptersTranslated += 1;
    this._state.imagesTranslated += imgCount;
    this._state.todayImages += imgCount;
    this._state.weekImages += imgCount;
    this._state.bubblesTranslated += Math.max(0, Number(bubbles) || 0);
    if (latencyMs > 0) {
      this._state.totalLatencyMs += latencyMs;
      this._state.latencySamples += 1;
    }
    this._state.tokensUsed += Math.max(0, Number(tokensUsed) || 0);
    this._state.tokensSavedByCacheOrBatch += Math.max(0, Number(tokensSaved) || 0);
    const pid = String(providerId || "gemini").toLowerCase();
    this._state.byProviderImages[pid] = (this._state.byProviderImages[pid] || 0) + imgCount;
    return this.getSummary();
  }

  recordAdBlocked({ category = "base", count = 1 } = {}) {
    const n = Math.max(1, Number(count) || 1);
    if (category === "popunder") this._state.popupsBlocked += n;
    else if (category === "privacy") this._state.trackersBlocked += n;
    else this._state.adsBlocked += n;
    return this.getSummary();
  }

  reset() {
    this._state = createEmptyGlobalAnalytics();
    return this.getSummary();
  }

  getSummary() {
    const s = this._state;
    const totalBlocked = s.adsBlocked + s.popupsBlocked + s.trackersBlocked;
    const estimatedSavedMb = Number(((totalBlocked * 85) / 1024).toFixed(2)); // ~85KB avg blocked ad asset
    const avgSecPerImage =
      s.latencySamples > 0 ? Number((s.totalLatencyMs / s.latencySamples / 1000).toFixed(2)) : 0;
    const denomTokens = s.tokensUsed + s.tokensSavedByCacheOrBatch;
    const tokenSavedPercent =
      denomTokens > 0 ? Math.round((s.tokensSavedByCacheOrBatch / denomTokens) * 100) : 0;

    const totalProvImgs = Object.values(s.byProviderImages).reduce((a, b) => a + b, 0);
    const providerShares = Object.entries(s.byProviderImages)
      .filter(([, cnt]) => cnt > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([providerId, count]) => ({
        providerId,
        count,
        percent: totalProvImgs > 0 ? Math.round((count / totalProvImgs) * 100) : 0
      }));

    return {
      ...structuredClone(s),
      totalBlocked,
      estimatedSavedMb,
      avgSecPerImage,
      tokenSavedPercent,
      providerShares
    };
  }
}

/**
 * 1-File PC Extension ↔ Android APK Unified Sync JSON (`schemaVersion: 2`):
 * Exports & restores Settings, Bookshelf (Saved + History + Custom Shortcuts), Auto-Translate Sites,
 * AdBlock Allowlist/Rules, Typography/Color, Series Profiles, Glossary, Analytics, and optionally API Keys.
 */
export function buildUnifiedBackupPayload({
  settings = {},
  bookshelf = { bookmarks: [], history: [] },
  analytics = null,
  includeApiKeys = false,
  appVersion = "2.2.0"
} = {}) {
  const safeSettings = structuredClone(settings || {});
  if (!includeApiKeys) {
    safeSettings.apiKeys = [];
    safeSettings.universalKeys = (safeSettings.universalKeys || []).map((k) => ({
      ...k,
      apiKey: "",
      maskedKey: ""
    }));
    if (safeSettings.providerConfigs && typeof safeSettings.providerConfigs === "object") {
      for (const pid of Object.keys(safeSettings.providerConfigs)) {
        safeSettings.providerConfigs[pid] = {
          ...safeSettings.providerConfigs[pid],
          apiKeys: []
        };
      }
    }
  }

  return {
    schemaVersion: 2,
    app: "WipeGeminiFree",
    appVersion,
    exportedAt: new Date().toISOString(),
    includesApiKeys: Boolean(includeApiKeys),
    settings: safeSettings,
    bookshelf: {
      bookmarks: Array.isArray(bookshelf?.bookmarks) ? structuredClone(bookshelf.bookmarks) : [],
      history: Array.isArray(bookshelf?.history) ? structuredClone(bookshelf.history) : []
    },
    analytics: analytics ? structuredClone(analytics) : null
  };
}

export function parseUnifiedBackupPayload(rawJsonOrObj, currentSettings = {}) {
  const parsed = typeof rawJsonOrObj === "string" ? JSON.parse(rawJsonOrObj) : rawJsonOrObj;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("File JSON cấu hình không hợp lệ.");
  }

  // Backward-compatible with v1 flat settings exports AND v2 unified PC↔Android bundles!
  const incomingSettings = parsed.schemaVersion >= 2 ? parsed.settings || {} : parsed;
  const mergedSettings = {
    ...structuredClone(currentSettings || {}),
    ...structuredClone(incomingSettings || {})
  };

  // If the imported file excluded API keys, preserve the device's existing keys so user doesn't lose them!
  if (parsed.schemaVersion >= 2 && parsed.includesApiKeys === false) {
    mergedSettings.apiKeys = structuredClone(currentSettings?.apiKeys || []);
    mergedSettings.universalKeys = structuredClone(currentSettings?.universalKeys || []);
    mergedSettings.providerConfigs = structuredClone(currentSettings?.providerConfigs || {});
  }

  return {
    schemaVersion: parsed.schemaVersion || 1,
    settings: mergedSettings,
    bookshelf:
      parsed.schemaVersion >= 2 && parsed.bookshelf
        ? {
            bookmarks: Array.isArray(parsed.bookshelf.bookmarks) ? parsed.bookshelf.bookmarks : [],
            history: Array.isArray(parsed.bookshelf.history) ? parsed.bookshelf.history : []
          }
        : null,
    analytics: parsed.schemaVersion >= 2 && parsed.analytics ? parsed.analytics : null
  };
}

export async function loadBookshelfState() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return { bookmarks: [], history: [] };
  }
  const stored = await chrome.storage.local.get(BOOKSHELF_STORAGE_KEY);
  const raw = stored?.[BOOKSHELF_STORAGE_KEY] || {};
  return {
    bookmarks: Array.isArray(raw.bookmarks) ? raw.bookmarks : [],
    history: Array.isArray(raw.history) ? raw.history : []
  };
}

export async function saveBookshelfState(state) {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return;
  await chrome.storage.local.set({
    [BOOKSHELF_STORAGE_KEY]: {
      bookmarks: Array.isArray(state?.bookmarks) ? state.bookmarks : [],
      history: Array.isArray(state?.history) ? state.history : []
    }
  });
}

export async function loadGlobalAnalytics() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return createEmptyGlobalAnalytics();
  }
  const stored = await chrome.storage.local.get(GLOBAL_ANALYTICS_KEY);
  return new GlobalAnalyticsTracker(stored?.[GLOBAL_ANALYTICS_KEY] || null).getSummary();
}

export async function saveGlobalAnalytics(state) {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return;
  await chrome.storage.local.set({ [GLOBAL_ANALYTICS_KEY]: state });
}

export async function listOfflineSnapshots() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) return [];
  const stored = await chrome.storage.local.get(OFFLINE_SNAPSHOTS_KEY);
  const map = stored?.[OFFLINE_SNAPSHOTS_KEY] || {};
  return Object.values(map).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

export async function saveOfflineSnapshot(snapshot) {
  if (!snapshot?.url || typeof chrome === "undefined" || !chrome.storage?.local) return false;
  const stored = await chrome.storage.local.get(OFFLINE_SNAPSHOTS_KEY);
  const map = { ...(stored?.[OFFLINE_SNAPSHOTS_KEY] || {}) };
  map[snapshot.url] = snapshot;
  await chrome.storage.local.set({ [OFFLINE_SNAPSHOTS_KEY]: map });
  return true;
}

export async function deleteOfflineSnapshot(url) {
  if (!url || typeof chrome === "undefined" || !chrome.storage?.local) return false;
  const stored = await chrome.storage.local.get(OFFLINE_SNAPSHOTS_KEY);
  const map = { ...(stored?.[OFFLINE_SNAPSHOTS_KEY] || {}) };
  delete map[url];
  await chrome.storage.local.set({ [OFFLINE_SNAPSHOTS_KEY]: map });
  return true;
}
