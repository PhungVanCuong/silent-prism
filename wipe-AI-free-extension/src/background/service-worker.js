import { DEFAULT_MODEL, getEffectiveModel, stripModelPrefix } from "../shared/constants.js";
import { buildComicCacheKey } from "../shared/hash.js";
import { ApiKeyPoolManager, clampSafeRuntimeConcurrency } from "../shared/apiKeyPool.js";
import { PriorityConcurrencyQueue } from "../shared/queue.js";
import { buildGoogleTtsUrl } from "../shared/tts-engine.js";
import {
  streamComicImageWithPool,
  translateComicImageWithPool,
  testGeminiApiKey,
  fetchAvailableModels,
  autoDiscoverFlashModels
} from "../shared/gemini-client.js";
import { AI_PROVIDERS, DEFAULT_FALLBACK_ORDER, getProviderById } from "../shared/aiProvidersRegistry.js";
import { UniversalKeyPoolManager } from "../shared/universalKeyPool.js";
import {
  streamComicWithProvider,
  streamComicWithKeyEntry,
  executeAcrossProviders,
  fetchProviderModels,
  checkProviderKeyQuota,
  probeUniversalApiKey
} from "../shared/aiProviderEngine.js";
import { AiUsageTracker, loadUsageState, saveUsageState } from "../shared/aiUsageTracker.js";
import {
  normalizeHost,
  isWhitelistedHost,
  parseUserAdblockRules,
  DEFAULT_ADBLOCK_CATEGORIES
} from "../shared/adblockRules.js";
import { classifyGeminiError } from "../shared/errorDiagnostics.js";
import {
  loadSettings,
  saveSettings,
  upsertSeriesProfile,
  deleteSeriesProfile,
  getComicCache,
  setComicCache,
  getCacheStats,
  clearAllCache
} from "../shared/storage.js";

const apiQueue = new PriorityConcurrencyQueue({
  concurrency: 3,
  staggerMs: 90,
  jobTimeoutMs: 45000
});
const keyPool = new ApiKeyPoolManager([], {
  perKeyConcurrency: 2,
  minDispatchGapMs: 180,
  enableModelFallback: true,
  onPoolRecovered: () => {
    syncDynamicConcurrency();
    apiQueue.pumpQueue();
  }
});
const universalPool = new UniversalKeyPoolManager([], {
  perKeyConcurrency: 2,
  minDispatchGapMs: 120,
  poolMode: "parallel_all",
  onPoolRecovered: () => {
    syncDynamicConcurrency();
    apiQueue.pumpQueue();
  }
});
const activeAbortMap = new Map(); // requestId -> taskId

let settingsPromise = null;
let usageTrackerPromise = null;
let usageFlushTimer = null;
let pendingUsageSnapshot = null;

function scheduleDebouncedUsageSave(snap) {
  if (!snap) return;
  pendingUsageSnapshot = snap;
  if (usageFlushTimer) return;
  usageFlushTimer = setTimeout(() => {
    usageFlushTimer = null;
    const toWrite = pendingUsageSnapshot;
    pendingUsageSnapshot = null;
    if (toWrite) {
      saveUsageState(toWrite).catch(() => {});
    }
  }, 5000);
}

function sanitizePureCacheBlocks(blocks) {
  if (!Array.isArray(blocks)) return [];
  return blocks
    .filter((b) => b && Array.isArray(b.box_2d) && b.box_2d.length === 4 && b.translated)
    .map((b) => ({
      box_2d: [Number(b.box_2d[0]) || 0, Number(b.box_2d[1]) || 0, Number(b.box_2d[2]) || 0, Number(b.box_2d[3]) || 0],
      type: String(b.type || "speech"),
      original: String(b.original || ""),
      sourceLang: String(b.sourceLang || ""),
      translated: String(b.translated || ""),
      darkBg: Boolean(b.darkBg),
      fontScale: Number(b.fontScale) || 2,
      fgColor: b.fgColor || null,
      bgColor: b.bgColor || "#ffffff",
      textColor: b.textColor || "#111814"
    }));
}
let dnrRuleCounter = 9001;
let adblockBlockedCount = 0;
const adblockFilterLog = [];

function pushAdblockLog(entry) {
  adblockFilterLog.unshift({
    ts: Date.now(),
    url: String(entry?.url || "").slice(0, 180),
    category: entry?.category || "base",
    rule: String(entry?.rule || "")
  });
  if (adblockFilterLog.length > 100) adblockFilterLog.length = 100;
  adblockBlockedCount++;
}

async function getUsageTracker() {
  if (!usageTrackerPromise) {
    usageTrackerPromise = loadUsageState().then((snap) => new AiUsageTracker(snap));
  }
  return usageTrackerPromise;
}

async function syncAdblockRulesFromSettings(settings) {
  const enabled = settings?.adblockEnabled !== false;
  const cats = { ...DEFAULT_ADBLOCK_CATEGORIES, ...(settings?.adblockCategories || {}) };
  const whitelist = Array.isArray(settings?.adblockWhitelist) ? settings.adblockWhitelist : [];
  const customRules = Array.isArray(settings?.adblockCustomRules) ? settings.adblockCustomRules : [];

  try {
    if (chrome.declarativeNetRequest?.updateEnabledRulesets) {
      const catRulesetPairs = [
        ["base", "adguard_base_ruleset"],
        ["vietnam", "adguard_vietnam_ruleset"],
        ["privacy", "adguard_privacy_ruleset"],
        ["annoyances", "adguard_annoyances_ruleset"],
        ["popunder", "adguard_popunder_ruleset"]
      ];
      const allFiveOn = enabled && catRulesetPairs.every(([k]) => cats[k] !== false);
      const enableRulesetIds = [];
      const disableRulesetIds = [];

      // Keep legacy combined ruleset enabled ONLY when all 5 categories are ON; otherwise toggle individually!
      if (allFiveOn) enableRulesetIds.push("coccoc_adblock_ruleset");
      else disableRulesetIds.push("coccoc_adblock_ruleset");

      for (const [catKey, rsId] of catRulesetPairs) {
        if (enabled && cats[catKey] !== false) enableRulesetIds.push(rsId);
        else disableRulesetIds.push(rsId);
      }

      await chrome.declarativeNetRequest.updateEnabledRulesets({
        enableRulesetIds,
        disableRulesetIds
      });
    }
    if (chrome.declarativeNetRequest?.updateDynamicRules) {
      const existing = await chrome.declarativeNetRequest.getDynamicRules();
      const removeRuleIds = existing
        .map((r) => r.id)
        .filter((id) => id >= 5000 && id < 6500);
      const addRules = [];
      let ruleId = 5000;
      for (const rawHost of whitelist.slice(0, 200)) {
        const domain = normalizeHost(rawHost);
        if (!domain) continue;
        addRules.push({
          id: ruleId++,
          priority: 100,
          action: { type: "allowAllRequests" },
          condition: {
            initiatorDomains: [domain],
            resourceTypes: ["main_frame", "sub_frame", "script", "image", "xmlhttprequest", "other"]
          }
        });
      }
      if (enabled && cats.custom !== false) {
        const { networkRules } = parseUserAdblockRules(customRules);
        let customId = 5500;
        for (const clean of networkRules.slice(0, 200)) {
          const urlFilter = clean.startsWith("||") ? clean : `||${clean.replace(/^https?:\/\//i, "")}`;
          addRules.push({
            id: customId++,
            priority: 2,
            action: { type: "block" },
            condition: {
              urlFilter,
              resourceTypes: ["script", "image", "sub_frame", "xmlhttprequest", "other"]
            }
          });
        }
      }
      await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
    }
  } catch {
    // non-fatal on Android WebView shim where Kotlin AdBlockEngine handles network blocking natively
  }

  // Register or unregister lightweight Cosmetic AdBlock script dynamically (preserves Zero-Web-UI manifest!)
  try {
    if (chrome.scripting?.registerContentScripts) {
      const reg = await chrome.scripting.getRegisteredContentScripts({ ids: ["wipe-adblock-cosmetic"] }).catch(() => []);
      if (enabled && reg.length === 0) {
        await chrome.scripting.registerContentScripts([
          {
            id: "wipe-adblock-cosmetic",
            js: ["src/content/adblock-content.js"],
            matches: ["http://*/*", "https://*/*"],
            runAt: "document_start",
            persistAcrossSessions: true
          }
        ]);
      } else if (!enabled && reg.length > 0) {
        await chrome.scripting.unregisterContentScripts({ ids: ["wipe-adblock-cosmetic"] });
      }
    }
  } catch {
    // non-fatal
  }
}

// Service Worker active-job keep-alive guard (runs ONLY while activeJobs > 0)
let activeJobs = 0;
let swKeepAliveTimer = null;

function beginActiveJob() {
  activeJobs++;
  if (!swKeepAliveTimer) {
    swKeepAliveTimer = setInterval(() => {
      if (activeJobs <= 0) {
        clearInterval(swKeepAliveTimer);
        swKeepAliveTimer = null;
        return;
      }
      try {
        chrome.runtime.getPlatformInfo(() => {
          void chrome.runtime.lastError;
        });
      } catch {
        // ignore
      }
    }, 20000);
  }
}

function endActiveJob() {
  activeJobs = Math.max(0, activeJobs - 1);
  if (activeJobs === 0 && swKeepAliveTimer) {
    clearInterval(swKeepAliveTimer);
    swKeepAliveTimer = null;
  }
}

/**
 * Zero-crash guard for Port messaging: NEVER throws uncaught exceptions if a tab closes.
 */
function safePostMessage(port, state, payload) {
  if (!port || state.isDisconnected) return false;
  try {
    port.postMessage(payload);
    return true;
  } catch {
    state.isDisconnected = true;
    return false;
  }
}

function syncDynamicConcurrency() {
  const isMobile = typeof globalThis !== "undefined" && Boolean(globalThis.AndroidBridge);
  const raw = Math.max(keyPool.getTotalConcurrency(), universalPool.getTotalConcurrency());
  const next = clampSafeRuntimeConcurrency(raw, { isMobile, allowAdvanced: false });
  apiQueue.setConcurrency(next);
}

function getUnifiedPoolMetrics() {
  const uMetrics = universalPool.getMetrics();
  if (uMetrics.totalCount > 0) {
    const gMetrics = keyPool.getPoolMetrics();
    return {
      ...uMetrics,
      models: gMetrics.models || [],
      sharedProjectWarning: gMetrics.sharedProjectWarning || null
    };
  }
  return keyPool.getPoolMetrics();
}

async function ensureSettingsLoaded() {
  if (!settingsPromise) {
    settingsPromise = loadSettings().then((s) => {
      syncRuntimeFromSettings(s);
      return s;
    });
  }
  return settingsPromise;
}

function syncRuntimeFromSettings(settings) {
  const keys = (settings.apiKeys || []).filter(Boolean);
  const primary = getEffectiveModel(settings) || DEFAULT_MODEL;
  const cachedIds = (settings.cachedModels || [])
    .map((m) => stripModelPrefix(m?.id || m))
    .filter((id) => id && /flash/i.test(id));
  const modelChain = [primary, ...cachedIds.filter((id) => id !== primary)].slice(0, 4);

  keyPool.setPerKeyConcurrency(settings.perKeyConcurrency ?? 2);
  keyPool.setEnableModelFallback(settings.enableModelFallback !== false);
  keyPool.setModels(modelChain);
  keyPool.setKeys(keys);

  universalPool.setPerKeyConcurrency(settings.perKeyConcurrency ?? 2);
  universalPool.setPoolMode(settings.poolMode || "parallel_all");
  universalPool.setPrimaryProvider(settings.activeProvider || "gemini");
  universalPool.setManualConfig({
    pinnedKeyId: settings.manualPinnedKeyId || "",
    providerId: settings.manualProviderId || settings.activeProvider || "gemini",
    model: settings.manualModel || "",
    fallbackOnError: settings.manualFallbackOnError !== false,
    priorityOrder: Array.isArray(settings.manualPriorityOrder) ? settings.manualPriorityOrder : [],
    maxConcurrency: settings.manualMaxConcurrency ?? 3
  });
  universalPool.setRecords(settings.universalKeys || []);
  syncDynamicConcurrency();
  syncAdblockRulesFromSettings(settings).catch(() => {});

  // Lazily auto-discover backup Flash models once if account list hasn't been synced yet
  if (keys.length > 0 && cachedIds.length === 0 && !syncRuntimeFromSettings._discovering) {
    syncRuntimeFromSettings._discovering = true;
    autoDiscoverFlashModels({ apiKey: keys[0], primaryModel: primary })
      .then(async ({ models, flashChain }) => {
        if (flashChain.length > 0) keyPool.setModels(flashChain);
        if (models.length > 0) {
          const updated = await saveSettings({ cachedModels: models });
          settingsPromise = Promise.resolve(updated);
        }
      })
      .catch(() => {})
      .finally(() => {
        syncRuntimeFromSettings._discovering = false;
      });
  }
}

async function persistAutoSwitchedModel(newModel, oldModel) {
  const clean = stripModelPrefix(newModel);
  if (!clean) return;
  console.info(`[Wipe Gemini SW] Auto-switched model ${oldModel} -> ${clean} after HTTP 404`);
  const updated = await saveSettings({ model: clean, customModel: "" });
  settingsPromise = Promise.resolve(updated);
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

/**
 * Fetches MP3 audio from Google Translate TTS ("Chị Google") inside the Service Worker
 * (bypassing page CORS cleanly) and returns a playable `data:audio/mpeg;base64,...` URL.
 */
async function fetchGoogleTtsDataUrl(text, langCode = "vi") {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) throw new Error("Empty TTS text");

  const url = buildGoogleTtsUrl(clean, langCode);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("TTS fetch timeout"), 9000);
  try {
    const res = await fetch(url, {
      method: "GET",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`Google TTS HTTP ${res.status}`);
    const buffer = await res.arrayBuffer();
    if (buffer.byteLength < 128) throw new Error("Empty Google TTS audio response");
    const base64 = arrayBufferToBase64(buffer);
    return {
      ok: true,
      dataUrl: `data:audio/mpeg;base64,${base64}`,
      byteLength: buffer.byteLength
    };
  } finally {
    clearTimeout(timer);
  }
}

async function withTempRefererRule(imageUrl, pageUrl, fn) {
  if (
    !pageUrl ||
    typeof chrome === "undefined" ||
    !chrome.declarativeNetRequest?.updateSessionRules
  ) {
    return fn();
  }
  let targetHost = "";
  let refererValue = "";
  try {
    targetHost = new URL(imageUrl).hostname;
    refererValue = new URL(pageUrl).origin + "/";
  } catch {
    return fn();
  }
  if (!targetHost || !refererValue) return fn();

  const ruleId = dnrRuleCounter++;
  if (dnrRuleCounter > 99999) dnrRuleCounter = 9001;

  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      addRules: [
        {
          id: ruleId,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [{ header: "Referer", operation: "set", value: refererValue }]
          },
          condition: {
            urlFilter: `||${targetHost}/`,
            resourceTypes: ["xmlhttprequest", "other", "image"]
          }
        }
      ]
    });
  } catch {
    return fn();
  }

  try {
    return await fn();
  } finally {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] }).catch(() => {});
  }
}

async function fetchImageAsDataUrl(imageUrl, pageUrl) {
  if (!imageUrl || typeof imageUrl !== "string") {
    throw new Error("URL ảnh không hợp lệ.");
  }
  if (imageUrl.startsWith("data:image/")) {
    return {
      dataUrl: imageUrl,
      mimeType: imageUrl.slice(5, imageUrl.indexOf(";")) || "image/jpeg"
    };
  }
  if (imageUrl.startsWith("blob:")) {
    throw new Error("Service Worker không thể fetch URL blob: của trang web — phải đọc trực tiếp từ Content Script.");
  }
  if (!/^https?:\/\//i.test(imageUrl)) {
    throw new Error("Chỉ hỗ trợ fallback tải ảnh HTTP/HTTPS.");
  }

  let safeOrigin = "";
  try {
    safeOrigin = new URL(pageUrl).origin + "/";
  } catch {
    safeOrigin = "";
  }

  const runFetch = async (opts) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort("Image fetch timeout"), 20000);
    try {
      const res = await fetch(imageUrl, {
        method: "GET",
        credentials: opts.credentials,
        referrer: opts.referrer,
        referrerPolicy: opts.referrerPolicy,
        cache: "force-cache",
        headers: { Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8" },
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} khi tải ảnh`);
      const contentType = (res.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
      if (!contentType.startsWith("image/") && contentType !== "application/octet-stream") {
        throw new Error(`Không phải định dạng ảnh (${contentType})`);
      }
      const buffer = await res.arrayBuffer();
      if (buffer.byteLength < 64) throw new Error("Dữ liệu ảnh trống");
      const mimeType = contentType.startsWith("image/") ? contentType : "image/jpeg";
      const base64 = arrayBufferToBase64(buffer);
      return {
        dataUrl: `data:${mimeType};base64,${base64}`,
        mimeType,
        byteLength: buffer.byteLength
      };
    } finally {
      clearTimeout(timer);
    }
  };

  const attempts = [
    () => runFetch({ credentials: "include", referrerPolicy: "strict-origin-when-cross-origin", referrer: safeOrigin || undefined }),
    () => withTempRefererRule(imageUrl, pageUrl, () => runFetch({ credentials: "include", referrerPolicy: "strict-origin-when-cross-origin" })),
    () => runFetch({ credentials: "omit", referrerPolicy: "no-referrer" }),
    () => runFetch({ credentials: "omit", referrerPolicy: "strict-origin-when-cross-origin" })
  ];

  let lastError = null;
  for (const attempt of attempts) {
    try {
      return await attempt();
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error("Không thể tải ảnh từ nguồn (có thể bị chặn hotlink).");
}

function registerContextMenus() {
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create({
      id: "wipe_translate_image",
      title: "Dịch tấm ảnh truyện này bằng Gemini",
      contexts: ["image"]
    });
    chrome.contextMenus.create({
      id: "wipe_toggle_comic",
      title: "Bật / Tắt Dịch Ảnh Truyện (Alt+C)",
      contexts: ["page"]
    });
  });
}

async function sendToTabWithInject(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["src/content/loader.js"]
    });
    await new Promise((r) => setTimeout(r, 160));
    return chrome.tabs.sendMessage(tabId, message);
  }
}

async function handleComicCacheGet(msg) {
  const key = buildComicCacheKey({
    imageUrl: msg.imageUrl,
    targetLang: msg.targetLang,
    comicStyle: msg.comicStyle,
    includeSfx: msg.includeSfx,
    sliceSignature: msg.sliceSignature || ""
  });
  const blocks = await getComicCache(key);
  return { ok: true, hit: Array.isArray(blocks), key, blocks };
}

async function handleComicCacheSet(msg) {
  const key =
    msg.cacheKey ||
    buildComicCacheKey({
      imageUrl: msg.imageUrl,
      targetLang: msg.targetLang,
      comicStyle: msg.comicStyle,
      includeSfx: msg.includeSfx,
      sliceSignature: msg.sliceSignature || ""
    });
  await setComicCache(key, sanitizePureCacheBlocks(msg.blocks), msg.meta || {});
  return { ok: true, key };
}

async function handleTranslateComicSlice(msg) {
  const settings = await ensureSettingsLoaded();
  let activeModel = msg.model || getEffectiveModel(settings) || DEFAULT_MODEL;
  const priority = Number.isFinite(msg.priority) ? msg.priority : 1;
  const taskId = msg.taskId || `comic_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  let imageBase64 = msg.base64Data;
  msg.base64Data = null;

  if (msg.requestId) activeAbortMap.set(msg.requestId, taskId);
  beginActiveJob();

  try {
    const blocks = await apiQueue.enqueue({
      id: taskId,
      priority,
      timeoutMs: 45000,
      run: async (signal) => {
        const b64 = imageBase64;
        imageBase64 = null;
        return translateComicImageWithPool(keyPool, {
          model: activeModel,
          base64Data: b64,
          mimeType: msg.mimeType || "image/jpeg",
          width: msg.width ?? null,
          height: msg.height ?? null,
          sourceLang: msg.sourceLang || settings.sourceLang,
          targetLang: msg.targetLang || settings.targetLang,
          comicStyle: msg.comicStyle || settings.comicStyle,
          includeSfx: msg.includeSfx ?? settings.includeSfx,
          highRecall: Boolean(msg.highRecall),
          contextText: msg.contextText || "",
          seriesProfile: msg.seriesProfile || null,
          glossary: settings.glossary || [],
          signal,
          onModelAutoSwitched: async (newModel, oldModel) => {
            activeModel = newModel;
            await persistAutoSwitchedModel(newModel, oldModel);
          }
        });
      }
    });
    syncDynamicConcurrency();
    return {
      ok: true,
      blocks,
      safetyBlocked: Boolean(blocks?.safetyBlocked),
      model: activeModel,
      poolMetrics: keyPool.getPoolMetrics()
    };
  } catch (err) {
    syncDynamicConcurrency();
    throw err;
  } finally {
    imageBase64 = null;
    endActiveJob();
    if (msg.requestId) activeAbortMap.delete(msg.requestId);
  }
}

// ============================================================================
// SYNCHRONOUS TOP-LEVEL MV3 EVENT LISTENERS
// ============================================================================

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes.wipe_gemini_settings_v1) {
    settingsPromise = loadSettings().then((s) => {
      syncRuntimeFromSettings(s);
      return s;
    });
  }
});

chrome.runtime.onInstalled.addListener(() => {
  registerContextMenus();
  ensureSettingsLoaded();
});

chrome.runtime.onStartup.addListener(() => {
  registerContextMenus();
  ensureSettingsLoaded();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  (async () => {
    try {
      if (info.menuItemId === "wipe_translate_image" && info.srcUrl) {
        await sendToTabWithInject(tab.id, { type: "CONTEXT_TRANSLATE_IMAGE", srcUrl: info.srcUrl });
      } else if (info.menuItemId === "wipe_toggle_comic") {
        await sendToTabWithInject(tab.id, { type: "COMIC_TOGGLE" });
      }
    } catch (err) {
      console.warn("[Wipe Gemini SW] Context menu dispatch failed:", err?.message || err);
    }
  })();
});

/**
 * Per-job short-lived SSE Streaming Port listener.
 */
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "wipe-comic-stream") return;
  const portState = { isDisconnected: false };
  const portAbortController = new AbortController();
  let currentTaskId = null;
  let currentRequestId = null;

  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    portState.isDisconnected = true;
    portAbortController.abort("Port disconnected");
    if (currentTaskId) {
      apiQueue.cancel(currentTaskId, "Port disconnected");
    }
    if (currentRequestId) activeAbortMap.delete(currentRequestId);
  });

  port.onMessage.addListener((msg) => {
    if (msg?.type !== "STREAM_COMIC_SLICE") return;

    let imageBase64 = msg.base64Data;
    const nativeImageUrl = msg.nativeImageUrl || "";
    const nativePageUrl = msg.pageUrl || "";
    const nativeMaxWidth = Number(msg.maxWidth) || 720;
    const nativeQuality = Number(msg.quality) || 0.68;
    msg.base64Data = null;

    (async () => {
      const settings = await ensureSettingsLoaded();
      let activeModel = msg.model || getEffectiveModel(settings) || DEFAULT_MODEL;
      const priority = Number.isFinite(msg.priority) ? msg.priority : 0;
      currentRequestId = msg.requestId || `sreq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      currentTaskId = `stream_${currentRequestId}`;
      activeAbortMap.set(currentRequestId, currentTaskId);

      beginActiveJob();
      try {
        const blocks = await apiQueue.enqueue({
          id: currentTaskId,
          priority,
          timeoutMs: 45000,
          run: async (queueSignal) => {
            if (portState.isDisconnected || portAbortController.signal.aborted) {
              throw Object.assign(new Error("Port disconnected"), { name: "AbortError" });
            }

            const combined = new AbortController();
            const onQAbort = () => combined.abort(queueSignal.reason || "Queue aborted");
            const onPAbort = () => combined.abort(portAbortController.signal.reason || "Port disconnected");
            queueSignal.addEventListener("abort", onQAbort, { once: true });
            portAbortController.signal.addEventListener("abort", onPAbort, { once: true });

            let b64 = imageBase64;
            let resolvedMime = msg.mimeType || "image/jpeg";
            let resolvedWidth = msg.width ?? null;
            let resolvedHeight = msg.height ?? null;
            imageBase64 = null;
            const imgId = msg.imgId || currentRequestId;

            // ZERO-HEAVY-IPC ANDROID PATH:
            // When Reader WebView passes only `nativeImageUrl` (< 300 bytes), ask Kotlin OkHttp
            // to download + BitmapFactory.inSampleSize downscale directly on Dispatchers.IO and return
            // a tiny `__NATIVE_IMG_REF__:<id>` token (< 40 bytes) — ZERO multi-MB Base64 crosses IPC!
            if (!b64 && nativeImageUrl && typeof globalThis.__androidPrepareNativeImage === "function") {
              const prep = await globalThis.__androidPrepareNativeImage({
                url: nativeImageUrl,
                referrer: nativePageUrl,
                maxWidth: nativeMaxWidth,
                quality: Math.round(Math.max(50, Math.min(85, nativeQuality * 100))),
                signal: combined.signal
              });
              if (prep?.ok && prep.ref) {
                b64 = prep.ref;
                resolvedMime = prep.mimeType || "image/jpeg";
                resolvedWidth = prep.width || resolvedWidth;
                resolvedHeight = prep.height || resolvedHeight;
              } else {
                throw new Error(prep?.error || "Không thể tải & nén ảnh trên luồng nền Android.");
              }
            }

            try {
              const tracker = await getUsageTracker();
              const streamParams = {
                model: activeModel,
                base64Data: b64,
                mimeType: resolvedMime,
                width: resolvedWidth,
                height: resolvedHeight,
                sourceLang: msg.sourceLang || settings.sourceLang,
                targetLang: msg.targetLang || settings.targetLang,
                comicStyle: msg.comicStyle || settings.comicStyle,
                customSystemPrompt: msg.customSystemPrompt || settings.customSystemPrompt || "",
                pronounRule: msg.pronounRule || settings.pronounRule || "auto",
                temperature: Math.max(0, Math.min(1, Number(settings.temperature ?? 0.25))),
                maxOutputTokens: Math.max(512, Math.min(8192, Number(settings.maxOutputTokens ?? 2048))),
                includeSfx: msg.includeSfx ?? settings.includeSfx,
                highRecall: Boolean(msg.highRecall),
                compactOutput: msg.compactOutput ?? (settings.smartTokenSaver !== false),
                ttsAudioMode: msg.ttsAudioMode || settings.ttsAudioMode || "vi",
                contextText: msg.contextText || "",
                seriesProfile: msg.seriesProfile || null,
                glossary: settings.glossary || [],
                signal: combined.signal,
                timeoutMs: 45000,
                chunkIdleTimeoutMs: 18000
              };

              let streamed;
              const useUniversalPool = universalPool.getEnabledEntries().length > 0;
              if (useUniversalPool) {
                streamed = await universalPool.executeUniversal(
                  async (keyEntry) => {
                    return streamComicWithKeyEntry(keyEntry, {
                      universalPool,
                      geminiKeyPool: keyPool,
                      params: { ...streamParams, model: keyEntry.model || activeModel },
                      onWaitingForKey: ({ keyIndex, waitMs, reason = "RPM" }) => {
                        const secs = Math.max(1, Math.ceil(waitMs / 1000));
                        safePostMessage(port, portState, {
                          type: "STATUS",
                          imgId,
                          text: `⏳ ${reason} (Key #${keyIndex} • ${secs}s)`
                        });
                      },
                      onModelAutoSwitched: async (newModel, oldModel) => {
                        if (keyEntry.providerId === "gemini") {
                          activeModel = newModel;
                          keyEntry.model = newModel;
                          await persistAutoSwitchedModel(newModel, oldModel);
                        }
                      },
                      onBubble: (bubble) => {
                        safePostMessage(port, portState, { type: "BUBBLE_ITEM", imgId, item: bubble });
                      },
                      onUsage: (u) => {
                        const snap = tracker.recordEvent({
                          providerId: u.providerId || keyEntry.providerId,
                          modelId: u.modelId || keyEntry.model || activeModel,
                          apiKey: u.apiKey || keyEntry.apiKey || "",
                          success: true,
                          imagesCount: u.imagesCount ?? 1,
                          inputTokens: u.inputTokens || 0,
                          outputTokens: u.outputTokens || 0,
                          quotaSnapshot: u.quotaSnapshot || null
                        });
                        scheduleDebouncedUsageSave(snap);
                      }
                    });
                  },
                  {
                    signal: combined.signal,
                    preferredProviderId: msg.providerId || settings.activeProvider || "gemini",
                    onWaitingForKey: ({ keyLabel, waitMs, reason }) => {
                      const secs = Math.max(1, Math.ceil(waitMs / 1000));
                      safePostMessage(port, portState, {
                        type: "STATUS",
                        imgId,
                        text: `⏳ ${reason || keyLabel || "Chờ Key"} (${secs}s)`
                      });
                    }
                  }
                );
              } else {
                const activeProviderId = msg.providerId || settings.activeProvider || "gemini";
                const providerConfigs = {
                  ...(settings.providerConfigs || {}),
                  gemini: {
                    ...(settings.providerConfigs?.gemini || {}),
                    apiKeys: settings.apiKeys || [],
                    model: activeModel
                  }
                };
                const helperId = settings.hybridVisionHelperProvider || "gemini";
                const helperCfg = providerConfigs[helperId] || providerConfigs.gemini || {};

                streamed = await executeAcrossProviders({
                  primaryProviderId: activeProviderId,
                  providerConfigs,
                  fallbackOrder: settings.providerFallbackOrder || DEFAULT_FALLBACK_ORDER,
                  enableCrossProviderFallback: settings.enableCrossProviderFallback !== false,
                  runForProvider: async (pid) => {
                    const pCfg = providerConfigs[pid] || {};
                    return streamComicWithProvider({
                      providerId: pid,
                      providerConfig: pCfg,
                      keyPool: pid === "gemini" ? keyPool : null,
                      visionHelper: {
                        providerId: helperId,
                        apiKey: (helperCfg.apiKeys || []).find(Boolean) || "",
                        model: helperCfg.model || "",
                        keyPool: helperId === "gemini" ? keyPool : null
                      },
                      params: { ...streamParams, model: pid === "gemini" ? activeModel : pCfg.model },
                      onWaitingForKey: ({ keyIndex, waitMs, reason = "RPM" }) => {
                        const secs = Math.max(1, Math.ceil(waitMs / 1000));
                        safePostMessage(port, portState, {
                          type: "STATUS",
                          imgId,
                          text: `⏳ ${reason} (Key #${keyIndex} • ${secs}s)`
                        });
                      },
                      onModelAutoSwitched: async (newModel, oldModel) => {
                        activeModel = newModel;
                        await persistAutoSwitchedModel(newModel, oldModel);
                      },
                      onBubble: (bubble) => {
                        safePostMessage(port, portState, { type: "BUBBLE_ITEM", imgId, item: bubble });
                      },
                      onUsage: (u) => {
                        const snap = tracker.recordEvent({
                          providerId: u.providerId || pid,
                          modelId: u.modelId || pCfg.model || activeModel,
                          apiKey: u.apiKey || (pCfg.apiKeys || [])[0] || "",
                          success: true,
                          imagesCount: u.imagesCount ?? 1,
                          inputTokens: u.inputTokens || 0,
                          outputTokens: u.outputTokens || 0,
                          quotaSnapshot: u.quotaSnapshot || null
                        });
                        scheduleDebouncedUsageSave(snap);
                      }
                    });
                  }
                });
              }
              syncDynamicConcurrency();
              return streamed;
            } catch (err) {
              syncDynamicConcurrency();
              getUsageTracker()
                .then((tracker) => {
                  const pid = err?.providerId || settings.activeProvider || "gemini";
                  const snap = tracker.recordEvent({
                    providerId: pid,
                    modelId: activeModel,
                    success: false,
                    is429: Number(err?.status) === 429,
                    quotaSnapshot: err?.quotaSnapshot || null
                  });
                  scheduleDebouncedUsageSave(snap);
                })
                .catch(() => {});
              throw err;
            } finally {
              queueSignal.removeEventListener("abort", onQAbort);
              portAbortController.signal.removeEventListener("abort", onPAbort);
            }
          }
        });

        safePostMessage(port, portState, {
          type: "DONE",
          ok: true,
          imgId: msg.imgId || currentRequestId,
          blocks,
          safetyBlocked: Boolean(blocks?.safetyBlocked),
          model: activeModel
        });
      } catch (err) {
        const diag = err?.diagnostics || classifyGeminiError(err, { model: activeModel });
        safePostMessage(port, portState, {
          type: "ERROR",
          ok: false,
          error: diag.userMessage || err?.message || String(err),
          status: err?.status || diag.httpStatus || 0,
          code: err?.code || diag.code || null,
          name: err?.name || "Error",
          retryAfterMs: err?.retryAfterMs || diag.retryDelayMs || 0,
          fatalExhausted: Boolean(err?.fatalExhausted || diag.fatalIfAllExhausted),
          diagnostics: diag,
          keySummary: err?.keySummary || keyPool.buildKeySummaryText(),
          sharedProjectWarning: err?.sharedProjectWarning || keyPool.sharedProjectWarning
        });
      } finally {
        imageBase64 = null;
        endActiveJob();
        if (currentRequestId) activeAbortMap.delete(currentRequestId);
      }
    })();
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === "PING" || msg.type === "KEEP_ALIVE_PING") {
    sendResponse({ ok: true, ts: Date.now(), activeJobs });
    return false;
  }

  (async () => {
    try {
      switch (msg.type) {
        case "GET_SETTINGS": {
          const settings = await ensureSettingsLoaded();
          return {
            ok: true,
            settings,
            keyPoolStatus: keyPool.getStatus(),
            universalKeyStatus: universalPool.getStatusList(),
            poolMetrics: getUnifiedPoolMetrics(),
            effectiveConcurrency: Math.max(keyPool.getTotalConcurrency(), universalPool.getTotalConcurrency()),
            queueStatus: { active: apiQueue.activeCount, pending: apiQueue.size }
          };
        }

        case "GET_KEY_POOL_STATUS": {
          await ensureSettingsLoaded();
          return {
            ok: true,
            keyPoolStatus: keyPool.getStatus(),
            universalKeyStatus: universalPool.getStatusList(),
            poolMetrics: getUnifiedPoolMetrics()
          };
        }

        case "SAVE_SETTINGS": {
          const updated = await saveSettings(msg.partial || {});
          syncRuntimeFromSettings(updated);
          settingsPromise = Promise.resolve(updated);
          return {
            ok: true,
            settings: updated,
            keyPoolStatus: keyPool.getStatus(),
            universalKeyStatus: universalPool.getStatusList(),
            poolMetrics: getUnifiedPoolMetrics()
          };
        }

        case "PROBE_UNIVERSAL_KEY": {
          const probe = await probeUniversalApiKey({
            apiKey: msg.apiKey || "",
            providerId: msg.providerId || "auto",
            baseUrl: msg.baseUrl || "",
            model: msg.model || ""
          });
          if (probe?.detectedProviderId && msg.apiKey) {
            const tracker = await getUsageTracker();
            const snap = tracker.setQuotaSnapshot(
              probe.detectedProviderId,
              msg.apiKey,
              probe,
              probe.ok ? "healthy" : probe.rateLimited ? "cooldown" : "invalid"
            );
            await saveUsageState(snap);
            probe.usage = snap;
          }
          return probe;
        }

        case "GET_UNIVERSAL_POOL_STATE": {
          const settings = await ensureSettingsLoaded();
          const tracker = await getUsageTracker();
          return {
            ok: true,
            providers: AI_PROVIDERS,
            universalKeys: settings.universalKeys || [],
            universalKeyStatus: universalPool.getStatusList(),
            poolMode: settings.poolMode || "parallel_all",
            activeProvider: settings.activeProvider || "gemini",
            perKeyConcurrency: settings.perKeyConcurrency ?? 2,
            poolMetrics: getUnifiedPoolMetrics(),
            usage: tracker.getSnapshot()
          };
        }

        case "SAVE_UNIVERSAL_KEYS": {
          const partial = { universalKeys: Array.isArray(msg.universalKeys) ? msg.universalKeys : [] };
          if (msg.poolMode) partial.poolMode = msg.poolMode;
          if (msg.activeProvider) partial.activeProvider = msg.activeProvider;
          if (Number.isFinite(Number(msg.perKeyConcurrency))) partial.perKeyConcurrency = Number(msg.perKeyConcurrency);
          const updated = await saveSettings(partial);
          syncRuntimeFromSettings(updated);
          settingsPromise = Promise.resolve(updated);
          const tracker = await getUsageTracker();
          return {
            ok: true,
            settings: updated,
            universalKeys: updated.universalKeys || [],
            universalKeyStatus: universalPool.getStatusList(),
            poolMetrics: getUnifiedPoolMetrics(),
            usage: tracker.getSnapshot()
          };
        }

        case "TEST_ALL_UNIVERSAL_KEYS": {
          const settings = await ensureSettingsLoaded();
          const keys = Array.isArray(msg.universalKeys) ? msg.universalKeys : settings.universalKeys || [];
          const tracker = await getUsageTracker();
          const results = await Promise.all(
            keys.map(async (entry) => {
              const r = await probeUniversalApiKey({
                apiKey: entry.apiKey,
                providerId: entry.providerId,
                baseUrl: entry.baseUrl,
                model: entry.model
              });
              tracker.setQuotaSnapshot(
                entry.providerId,
                entry.apiKey,
                r,
                r.ok ? "healthy" : r.rateLimited ? "cooldown" : "invalid"
              );
              return { id: entry.id, ...r };
            })
          );
          const snap = tracker.getSnapshot();
          await saveUsageState(snap);
          return {
            ok: true,
            results,
            universalKeyStatus: universalPool.getStatusList(),
            poolMetrics: getUnifiedPoolMetrics(),
            usage: snap
          };
        }

        case "UPSERT_SERIES_PROFILE": {
          const updated = await upsertSeriesProfile(msg.seriesId, msg.profile);
          settingsPromise = Promise.resolve(updated);
          return { ok: true, settings: updated };
        }

        case "DELETE_SERIES_PROFILE": {
          const updated = await deleteSeriesProfile(msg.seriesId);
          settingsPromise = Promise.resolve(updated);
          return { ok: true, settings: updated };
        }

        case "LIST_MODELS": {
          const settings = await ensureSettingsLoaded();
          const apiKey =
            String(msg.apiKey || "").trim() ||
            (settings.apiKeys || []).map((k) => String(k || "").trim()).find(Boolean) ||
            "";
          const models = await fetchAvailableModels({ apiKey });
          const updated = await saveSettings({ cachedModels: models });
          settingsPromise = Promise.resolve(updated);
          return { ok: true, models };
        }

        case "TEST_API_KEY": {
          const settings = await ensureSettingsLoaded();
          const model = msg.model || getEffectiveModel(settings) || DEFAULT_MODEL;
          const result = await testGeminiApiKey({
            apiKey: msg.apiKey,
            model,
            onModelAutoSwitched: persistAutoSwitchedModel
          });
          if (result.ok) {
            keyPool.markSuccess(msg.apiKey, result.latencyMs);
            try {
              const models = await fetchAvailableModels({ apiKey: msg.apiKey });
              result.models = models;
              const updated = await saveSettings({ cachedModels: models });
              settingsPromise = Promise.resolve(updated);
            } catch {
              // Non-fatal
            }
          } else if (result.status === 401 || result.status === 403) {
            keyPool.markInvalid(msg.apiKey, result.error);
          } else if (result.status === 429) {
            keyPool.markRateLimited(msg.apiKey, null, result.error);
          }
          result.keyPoolStatus = keyPool.getStatus();
          result.poolMetrics = keyPool.getPoolMetrics();
          return result;
        }

        case "TEST_ALL_API_KEYS": {
          const settings = await ensureSettingsLoaded();
          const model = msg.model || getEffectiveModel(settings) || DEFAULT_MODEL;
          const keys = (Array.isArray(msg.apiKeys) ? msg.apiKeys : settings.apiKeys || [])
            .map((k) => String(k || "").trim())
            .filter(Boolean);
          const results = await Promise.all(
            keys.map(async (apiKey, idx) => {
              const r = await testGeminiApiKey({
                apiKey,
                model,
                onModelAutoSwitched: persistAutoSwitchedModel
              });
              if (r.ok) keyPool.markSuccess(apiKey, r.latencyMs);
              else if (r.status === 401 || r.status === 403) keyPool.markInvalid(apiKey, r.error);
              else if (r.status === 429) keyPool.markRateLimited(apiKey, null, r.error);
              return { index: idx, ...r };
            })
          );
          syncDynamicConcurrency();
          return {
            ok: true,
            results,
            keyPoolStatus: keyPool.getStatus(),
            poolMetrics: keyPool.getPoolMetrics()
          };
        }

        case "CAPTURE_VISIBLE_TAB": {
          const winId = sender?.tab?.windowId ?? undefined;
          const dataUrl = await new Promise((resolve, reject) => {
            try {
              chrome.tabs.captureVisibleTab(winId, { format: "jpeg", quality: 92 }, (uri) => {
                const err = chrome.runtime.lastError;
                if (err || !uri) {
                  return reject(new Error(err?.message || "Không thể chụp màn hình tab hiện tại."));
                }
                resolve(uri);
              });
            } catch (e) {
              reject(e);
            }
          });
          return { ok: true, dataUrl };
        }

        case "FETCH_IMAGE_DATA_URL": {
          const pageUrl = msg.pageUrl || sender?.tab?.url || "";
          const data = await fetchImageAsDataUrl(msg.imageUrl, pageUrl);
          return { ok: true, ...data };
        }

        case "FETCH_GOOGLE_TTS": {
          return await fetchGoogleTtsDataUrl(msg.text, msg.lang || "vi");
        }

        case "COMIC_CACHE_GET":
          return await handleComicCacheGet(msg);

        case "COMIC_CACHE_SET":
          return await handleComicCacheSet(msg);

        case "TRANSLATE_COMIC_SLICE":
          return await handleTranslateComicSlice(msg);

        case "CANCEL_TASK": {
          const mapped = activeAbortMap.get(msg.requestId) || msg.taskId;
          if (mapped) apiQueue.cancel(mapped, msg.reason || "Cancelled");
          return { ok: true };
        }

        case "OPEN_OPTIONS": {
          chrome.runtime.openOptionsPage?.();
          return { ok: true };
        }

        case "GET_CACHE_STATS": {
          const stats = await getCacheStats();
          return { ok: true, stats };
        }

        case "CLEAR_CACHE": {
          await clearAllCache();
          return { ok: true };
        }

        case "GET_AI_PROVIDERS_STATE": {
          const settings = await ensureSettingsLoaded();
          const tracker = await getUsageTracker();
          return {
            ok: true,
            providers: AI_PROVIDERS,
            activeProvider: settings.activeProvider || "gemini",
            hybridVisionHelperProvider: settings.hybridVisionHelperProvider || "gemini",
            enableCrossProviderFallback: settings.enableCrossProviderFallback !== false,
            providerFallbackOrder: settings.providerFallbackOrder || DEFAULT_FALLBACK_ORDER,
            providerConfigs: settings.providerConfigs || {},
            usage: tracker.getSnapshot()
          };
        }

        case "SAVE_PROVIDER_CONFIG": {
          const pid = String(msg.providerId || "gemini").toLowerCase();
          const partial = {};
          if (msg.setActive) partial.activeProvider = pid;
          if (msg.config && typeof msg.config === "object") {
            partial.providerConfigs = { [pid]: msg.config };
            if (pid === "gemini") {
              if (Array.isArray(msg.config.apiKeys)) partial.apiKeys = msg.config.apiKeys;
              if (msg.config.model) partial.model = msg.config.model;
            }
          }
          const updated = await saveSettings(partial);
          syncRuntimeFromSettings(updated);
          settingsPromise = Promise.resolve(updated);
          const tracker = await getUsageTracker();
          return {
            ok: true,
            settings: updated,
            providerConfigs: updated.providerConfigs || {},
            usage: tracker.getSnapshot()
          };
        }

        case "LIST_PROVIDER_MODELS": {
          const settings = await ensureSettingsLoaded();
          const pid = String(msg.providerId || settings.activeProvider || "gemini").toLowerCase();
          const cfg = settings.providerConfigs?.[pid] || {};
          const apiKey = String(msg.apiKey || "").trim() || (cfg.apiKeys || []).find(Boolean) || "";
          const baseUrl = String(msg.baseUrl || cfg.baseUrl || "").trim();
          const models = await fetchProviderModels({ providerId: pid, apiKey, baseUrl });
          const updated = await saveSettings({
            providerConfigs: { [pid]: { ...cfg, cachedModels: models } },
            ...(pid === "gemini" ? { cachedModels: models } : {})
          });
          settingsPromise = Promise.resolve(updated);
          return { ok: true, providerId: pid, models };
        }

        case "CHECK_PROVIDER_QUOTA": {
          const settings = await ensureSettingsLoaded();
          const pid = String(msg.providerId || settings.activeProvider || "gemini").toLowerCase();
          const cfg = settings.providerConfigs?.[pid] || {};
          const apiKey = String(msg.apiKey || "").trim() || (cfg.apiKeys || []).find(Boolean) || "";
          const model = String(msg.model || cfg.model || getProviderById(pid).defaultModel).trim();
          const baseUrl = String(msg.baseUrl || cfg.baseUrl || "").trim();
          const result = await checkProviderKeyQuota({ providerId: pid, apiKey, model, baseUrl });
          const tracker = await getUsageTracker();
          const snap = tracker.setQuotaSnapshot(
            pid,
            apiKey,
            result,
            result.ok ? "healthy" : result.status === 401 || result.status === 403 ? "invalid" : "cooldown"
          );
          await saveUsageState(snap);
          return { ...result, providerId: pid, usage: snap };
        }

        case "GET_AI_USAGE": {
          const tracker = await getUsageTracker();
          return { ok: true, usage: tracker.getSnapshot() };
        }

        case "RESET_AI_USAGE_TODAY": {
          const tracker = await getUsageTracker();
          const snap = tracker.resetToday(msg.providerId || null);
          await saveUsageState(snap);
          return { ok: true, usage: snap };
        }

        case "ADBLOCK_GET_STATUS": {
          const settings = await ensureSettingsLoaded();
          const host = normalizeHost(msg.url || sender?.tab?.url || "");
          return {
            ok: true,
            enabled: settings.adblockEnabled !== false,
            categories: { ...DEFAULT_ADBLOCK_CATEGORIES, ...(settings.adblockCategories || {}) },
            host,
            whitelisted: isWhitelistedHost(host, settings.adblockWhitelist || []),
            whitelist: settings.adblockWhitelist || [],
            customRules: settings.adblockCustomRules || [],
            blockedCount: adblockBlockedCount + (Number(settings.adblockBlockedTotal) || 0),
            recentLog: adblockFilterLog.slice(0, 40)
          };
        }

        case "ADBLOCK_SET_CATEGORIES": {
          const settings = await ensureSettingsLoaded();
          const nextCats = {
            ...DEFAULT_ADBLOCK_CATEGORIES,
            ...(settings.adblockCategories || {}),
            ...(msg.categories || {})
          };
          const updated = await saveSettings({ adblockCategories: nextCats });
          syncRuntimeFromSettings(updated);
          settingsPromise = Promise.resolve(updated);
          return { ok: true, categories: updated.adblockCategories };
        }

        case "ADBLOCK_ADD_USER_RULE": {
          const settings = await ensureSettingsLoaded();
          const rule = String(msg.rule || "").trim();
          if (!rule) return { ok: false, error: "Quy tắc chặn trống" };
          const list = Array.isArray(settings.adblockCustomRules) ? settings.adblockCustomRules.slice() : [];
          if (!list.includes(rule)) list.push(rule);
          const updated = await saveSettings({ adblockCustomRules: list });
          syncRuntimeFromSettings(updated);
          settingsPromise = Promise.resolve(updated);
          pushAdblockLog({ url: rule, category: "custom", rule });
          return { ok: true, customRules: updated.adblockCustomRules };
        }

        case "ADBLOCK_GET_LOG":
          return { ok: true, log: adblockFilterLog.slice(0, 100), blockedCount: adblockBlockedCount };

        case "ADBLOCK_CLEAR_LOG":
          adblockFilterLog.length = 0;
          return { ok: true, log: [] };

        case "ADBLOCK_TOGGLE": {
          const settings = await ensureSettingsLoaded();
          const next = typeof msg.enable === "boolean" ? msg.enable : !(settings.adblockEnabled !== false);
          const updated = await saveSettings({ adblockEnabled: next });
          syncRuntimeFromSettings(updated);
          settingsPromise = Promise.resolve(updated);
          return { ok: true, enabled: next };
        }

        case "ADBLOCK_TOGGLE_WHITELIST": {
          const settings = await ensureSettingsLoaded();
          const host = normalizeHost(msg.host || msg.url || "");
          if (!host) return { ok: false, error: "Tên miền không hợp lệ" };
          const list = new Set((settings.adblockWhitelist || []).map(normalizeHost).filter(Boolean));
          let whitelisted;
          if (list.has(host)) {
            list.delete(host);
            whitelisted = false;
          } else {
            list.add(host);
            whitelisted = true;
          }
          const updated = await saveSettings({ adblockWhitelist: [...list] });
          syncRuntimeFromSettings(updated);
          settingsPromise = Promise.resolve(updated);
          return { ok: true, host, whitelisted, whitelist: updated.adblockWhitelist };
        }

        default:
          return { ok: false, error: `Unknown message type: ${msg.type}` };
      }
    } catch (err) {
      const diag = err?.diagnostics || classifyGeminiError(err);
      return {
        ok: false,
        error: diag.userMessage || err?.message || String(err),
        code: err?.code || diag.code || null,
        status: err?.status || diag.httpStatus || 0,
        fatalExhausted: Boolean(err?.fatalExhausted),
        diagnostics: diag,
        keySummary: err?.keySummary || keyPool.buildKeySummaryText(),
        sharedProjectWarning: err?.sharedProjectWarning || keyPool.sharedProjectWarning
      };
    }
  })().then(sendResponse);

  return true;
});

ensureSettingsLoaded();
