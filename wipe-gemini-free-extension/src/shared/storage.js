import { DEFAULT_SETTINGS, migrateDeprecatedModel } from "./constants.js";
import {
  migrateLegacySettingsToUniversalKeys,
  syncLegacyFieldsFromUniversalKeys
} from "./universalKeyPool.js";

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

  const providerConfigs =
    raw.providerConfigs && typeof raw.providerConfigs === "object"
      ? structuredClone(raw.providerConfigs)
      : {};
  const legacyKeys = Array.isArray(raw.apiKeys) ? raw.apiKeys : [];
  if (!providerConfigs.gemini) {
    providerConfigs.gemini = { apiKeys: legacyKeys.slice(), model, customModel, cachedModels: Array.isArray(raw.cachedModels) ? raw.cachedModels : [] };
  } else if (legacyKeys.length > 0 && (!Array.isArray(providerConfigs.gemini.apiKeys) || providerConfigs.gemini.apiKeys.length === 0)) {
    providerConfigs.gemini.apiKeys = legacyKeys.slice();
  }

  const universalKeys = migrateLegacySettingsToUniversalKeys({
    universalKeys: raw.universalKeys,
    apiKeys: legacyKeys,
    providerConfigs,
    model,
    customModel
  });
  const syncedFromUniversal = syncLegacyFieldsFromUniversalKeys(universalKeys, providerConfigs);
  if (!Array.isArray(raw.universalKeys) && universalKeys.length > 0) {
    needsPersist = true;
  }

  const normalized = {
    ...structuredClone(DEFAULT_SETTINGS),
    ...raw,
    model,
    customModel,
    cachedModels: Array.isArray(raw.cachedModels) ? raw.cachedModels : [],
    dockPosition: {
      ...DEFAULT_SETTINGS.dockPosition,
      ...(raw.dockPosition || {})
    },
    seriesProfiles: raw.seriesProfiles && typeof raw.seriesProfiles === "object" ? raw.seriesProfiles : {},
    glossary: Array.isArray(raw.glossary) ? raw.glossary : [],
    universalKeys,
    apiKeys: syncedFromUniversal.apiKeys,
    providerConfigs: syncedFromUniversal.providerConfigs,
    adblockCategories: {
      ...DEFAULT_SETTINGS.adblockCategories,
      ...(raw.adblockCategories && typeof raw.adblockCategories === "object" ? raw.adblockCategories : {})
    },
    adblockWhitelist: Array.isArray(raw.adblockWhitelist) ? raw.adblockWhitelist : [],
    adblockCustomRules: Array.isArray(raw.adblockCustomRules) ? raw.adblockCustomRules : []
  };

  if (needsPersist) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: normalized }).catch(() => {});
  }
  return normalized;
}

export async function saveSettings(partial) {
  const current = await loadSettings();
  const nextProviderConfigs = structuredClone(current.providerConfigs || {});
  if (partial.providerConfigs && typeof partial.providerConfigs === "object") {
    for (const [pid, cfg] of Object.entries(partial.providerConfigs)) {
      nextProviderConfigs[pid] = { ...(nextProviderConfigs[pid] || {}), ...(cfg || {}) };
    }
  }
  if (Array.isArray(partial.apiKeys)) {
    nextProviderConfigs.gemini = { ...(nextProviderConfigs.gemini || {}), apiKeys: partial.apiKeys.slice() };
  }
  if (partial.model !== undefined) {
    nextProviderConfigs.gemini = { ...(nextProviderConfigs.gemini || {}), model: partial.model };
  }
  let nextUniversalKeys = Array.isArray(partial.universalKeys)
    ? migrateLegacySettingsToUniversalKeys({ universalKeys: partial.universalKeys })
    : structuredClone(current.universalKeys || []);

  if (!Array.isArray(partial.universalKeys) && (Array.isArray(partial.apiKeys) || partial.providerConfigs)) {
    // Re-sync affected providers into universalKeys cleanly
    const touchedProviders = new Set();
    if (Array.isArray(partial.apiKeys)) touchedProviders.add("gemini");
    if (partial.providerConfigs && typeof partial.providerConfigs === "object") {
      for (const pid of Object.keys(partial.providerConfigs)) touchedProviders.add(pid.toLowerCase());
    }
    const keptOther = nextUniversalKeys.filter((k) => !touchedProviders.has(k.providerId));
    const rebuiltTouched = migrateLegacySettingsToUniversalKeys({
      universalKeys: [],
      apiKeys: touchedProviders.has("gemini") ? (partial.apiKeys || nextProviderConfigs.gemini?.apiKeys || []) : [],
      providerConfigs: Object.fromEntries(
        [...touchedProviders].map((pid) => [pid, nextProviderConfigs[pid] || {}])
      ),
      model: partial.model || current.model,
      customModel: partial.customModel ?? current.customModel
    });
    nextUniversalKeys = [...keptOther, ...rebuiltTouched];
  }

  const syncedLegacy = syncLegacyFieldsFromUniversalKeys(nextUniversalKeys, nextProviderConfigs);

  const next = {
    ...current,
    ...partial,
    universalKeys: nextUniversalKeys,
    apiKeys: syncedLegacy.apiKeys,
    providerConfigs: syncedLegacy.providerConfigs,
    adblockCategories: partial.adblockCategories
      ? { ...DEFAULT_SETTINGS.adblockCategories, ...(current.adblockCategories || {}), ...partial.adblockCategories }
      : { ...DEFAULT_SETTINGS.adblockCategories, ...(current.adblockCategories || {}) },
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
