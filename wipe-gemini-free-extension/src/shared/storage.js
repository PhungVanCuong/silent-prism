import { DEFAULT_SETTINGS, migrateDeprecatedModel } from "./constants.js";

const SETTINGS_KEY = "wipe_gemini_settings_v1";
const DB_NAME = "wipe_gemini_cache_v1";
const DB_VERSION = 1;
const STORE_COMIC = "comic_cache";
const STORE_TEXT = "text_cache";

export async function loadSettings() {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return structuredClone(DEFAULT_SETTINGS);
  }
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  const raw = stored?.[SETTINGS_KEY] || {};

  let needsPersist = false;
  let model = raw.model;
  let customModel = raw.customModel || "";

  if (model === "custom") {
    const migCustom = migrateDeprecatedModel(customModel);
    if (customModel && migCustom.migrated) {
      customModel = migCustom.model;
      model = migCustom.model;
      needsPersist = true;
    }
  } else {
    const mig = migrateDeprecatedModel(model);
    if (raw.model !== undefined && mig.migrated) {
      model = mig.model;
      needsPersist = true;
    } else if (!raw.model) {
      model = DEFAULT_SETTINGS.model;
    }
  }

  const normalized = {
    ...structuredClone(DEFAULT_SETTINGS),
    ...raw,
    model,
    customModel,
    cachedModels: Array.isArray(raw.cachedModels) ? raw.cachedModels : [],
    bilingualStyle: {
      ...DEFAULT_SETTINGS.bilingualStyle,
      ...(raw.bilingualStyle || {})
    },
    dockPosition: {
      ...DEFAULT_SETTINGS.dockPosition,
      ...(raw.dockPosition || {})
    },
    seriesProfiles: raw.seriesProfiles && typeof raw.seriesProfiles === "object" ? raw.seriesProfiles : {},
    glossary: Array.isArray(raw.glossary) ? raw.glossary : [],
    apiKeys: Array.isArray(raw.apiKeys) ? raw.apiKeys : [],
    whitelistComic: Array.isArray(raw.whitelistComic) ? raw.whitelistComic : [],
    whitelistWeb: Array.isArray(raw.whitelistWeb) ? raw.whitelistWeb : [],
    blacklist: Array.isArray(raw.blacklist) ? raw.blacklist : []
  };

  if (needsPersist) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: normalized }).catch(() => {});
  }
  return normalized;
}

export async function saveSettings(partial) {
  const current = await loadSettings();
  const next = {
    ...current,
    ...partial,
    bilingualStyle: partial.bilingualStyle
      ? { ...current.bilingualStyle, ...partial.bilingualStyle }
      : current.bilingualStyle,
    dockPosition: partial.dockPosition
      ? { ...current.dockPosition, ...partial.dockPosition }
      : current.dockPosition
  };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export async function upsertSeriesProfile(seriesId, profile) {
  const settings = await loadSettings();
  const nextProfiles = {
    ...(settings.seriesProfiles || {}),
    [seriesId]: {
      title: String(profile?.title || "").trim(),
      notes: String(profile?.notes || "").trim(),
      characters: Array.isArray(profile?.characters)
        ? profile.characters
            .map((c) => ({
              name: String(c?.name || "").trim(),
              pronoun: String(c?.pronoun || "").trim(),
              note: String(c?.note || "").trim()
            }))
            .filter((c) => c.name || c.pronoun)
        : [],
      updatedAt: Date.now()
    }
  };
  return saveSettings({ seriesProfiles: nextProfiles });
}

export async function deleteSeriesProfile(seriesId) {
  const settings = await loadSettings();
  const nextProfiles = { ...(settings.seriesProfiles || {}) };
  delete nextProfiles[seriesId];
  return saveSettings({ seriesProfiles: nextProfiles });
}

let dbPromise = null;

function openCacheDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_COMIC)) {
        const s = db.createObjectStore(STORE_COMIC, { keyPath: "key" });
        s.createIndex("updatedAt", "updatedAt");
      }
      if (!db.objectStoreNames.contains(STORE_TEXT)) {
        const s = db.createObjectStore(STORE_TEXT, { keyPath: "key" });
        s.createIndex("updatedAt", "updatedAt");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

function idbGet(storeName, key) {
  return openCacheDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      })
  );
}

function idbPut(storeName, record) {
  return openCacheDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).put(record);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      })
  );
}

function idbCount(storeName) {
  return openCacheDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).count();
        req.onsuccess = () => resolve(req.result || 0);
        req.onerror = () => reject(req.error);
      })
  );
}

function idbClear(storeName) {
  return openCacheDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, "readwrite");
        tx.objectStore(storeName).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      })
  );
}

function idbEstimateBytes(storeName) {
  return openCacheDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        let bytes = 0;
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve(bytes);
            return;
          }
          try {
            bytes += JSON.stringify(cursor.value).length * 2;
          } catch {
            // ignore
          }
          cursor.continue();
        };
        req.onerror = () => reject(req.error);
      })
  );
}

export async function getComicCache(key) {
  try {
    const rec = await idbGet(STORE_COMIC, key);
    return rec ? rec.blocks : null;
  } catch {
    return null;
  }
}

export async function setComicCache(key, blocks, meta = {}) {
  try {
    await idbPut(STORE_COMIC, {
      key,
      blocks,
      meta,
      updatedAt: Date.now()
    });
  } catch {
    // non-fatal cache write error
  }
}

export async function getTextCache(key) {
  try {
    const rec = await idbGet(STORE_TEXT, key);
    return rec ? rec.translated : null;
  } catch {
    return null;
  }
}

export async function setTextCache(key, translated) {
  try {
    await idbPut(STORE_TEXT, {
      key,
      translated,
      updatedAt: Date.now()
    });
  } catch {
    // non-fatal cache write error
  }
}

export async function getCacheStats() {
  try {
    const [comicCount, textCount, comicBytes, textBytes] = await Promise.all([
      idbCount(STORE_COMIC),
      idbCount(STORE_TEXT),
      idbEstimateBytes(STORE_COMIC),
      idbEstimateBytes(STORE_TEXT)
    ]);
    return {
      comicCount,
      textCount,
      totalBytes: comicBytes + textBytes
    };
  } catch {
    return { comicCount: 0, textCount: 0, totalBytes: 0 };
  }
}

export async function clearAllCache() {
  await Promise.all([idbClear(STORE_COMIC), idbClear(STORE_TEXT)]);
}
