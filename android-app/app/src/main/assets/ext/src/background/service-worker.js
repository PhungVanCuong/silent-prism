import { DEFAULT_MODEL, getEffectiveModel, stripModelPrefix } from "../shared/constants.js";
import { buildComicCacheKey } from "../shared/hash.js";
import { ApiKeyPoolManager } from "../shared/apiKeyPool.js";
import { PriorityConcurrencyQueue } from "../shared/queue.js";
import { buildGoogleTtsUrl } from "../shared/tts-engine.js";
import {
  streamComicImageWithPool,
  translateComicImageWithPool,
  testGeminiApiKey,
  fetchAvailableModels,
  autoDiscoverFlashModels
} from "../shared/gemini-client.js";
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
const activeAbortMap = new Map(); // requestId -> taskId

let settingsPromise = null;
let dnrRuleCounter = 9001;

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
  const next = keyPool.getTotalConcurrency();
  apiQueue.setConcurrency(next);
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
  syncDynamicConcurrency();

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
  await setComicCache(key, msg.blocks || [], msg.meta || {});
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

            const b64 = imageBase64;
            imageBase64 = null;
            const imgId = msg.imgId || currentRequestId;

            try {
              const streamed = await streamComicImageWithPool(keyPool, {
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
                signal: combined.signal,
                timeoutMs: 45000,
                chunkIdleTimeoutMs: 18000,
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
                }
              });
              syncDynamicConcurrency();
              return streamed;
            } catch (err) {
              syncDynamicConcurrency();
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
            poolMetrics: keyPool.getPoolMetrics(),
            effectiveConcurrency: keyPool.getTotalConcurrency(),
            queueStatus: { active: apiQueue.activeCount, pending: apiQueue.size }
          };
        }

        case "GET_KEY_POOL_STATUS": {
          await ensureSettingsLoaded();
          return {
            ok: true,
            keyPoolStatus: keyPool.getStatus(),
            poolMetrics: keyPool.getPoolMetrics()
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
            poolMetrics: keyPool.getPoolMetrics()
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
