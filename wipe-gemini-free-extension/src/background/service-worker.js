import { DEFAULT_MODEL, getEffectiveModel, stripModelPrefix } from "../shared/constants.js";
import { buildComicCacheKey, buildTextCacheKey } from "../shared/hash.js";
import { GeminiKeyPool, computeAdaptiveConcurrency } from "../shared/key-pool.js";
import { PriorityConcurrencyQueue } from "../shared/queue.js";
import {
  streamComicImageWithPool,
  translateComicImageWithPool,
  translateTextBatchWithPool,
  translateSingleTextWithPool,
  explainTextWithPool,
  testGeminiApiKey,
  fetchAvailableModels
} from "../shared/gemini-client.js";
import {
  loadSettings,
  saveSettings,
  upsertSeriesProfile,
  deleteSeriesProfile,
  getComicCache,
  setComicCache,
  getTextCache,
  setTextCache,
  getCacheStats,
  clearAllCache
} from "../shared/storage.js";

const keyPool = new GeminiKeyPool();
const apiQueue = new PriorityConcurrencyQueue({
  concurrency: 2,
  staggerMs: 250,
  jobTimeoutMs: 45000
});
const activeAbortMap = new Map(); // requestId -> taskId

let settingsPromise = null;
let dnrRuleCounter = 9001;
let targetConcurrency = 2;
let throttleUntil = 0;
let consecutiveSuccesses = 0;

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
 * Zero-crash guard for Port messaging: checks disconnect flag and catches any
 * closed-port exception so Service Worker NEVER crashes with an uncaught error.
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

function applyQueueConcurrency() {
  const now = Date.now();
  if (now < throttleUntil) {
    apiQueue.setConcurrency(Math.max(1, targetConcurrency - 1));
  } else {
    apiQueue.setConcurrency(targetConcurrency);
  }
}

function noteRateLimitHit() {
  consecutiveSuccesses = 0;
  throttleUntil = Date.now() + 18000;
  apiQueue.setConcurrency(Math.max(1, apiQueue.concurrency - 1));
}

function noteRequestSuccess() {
  consecutiveSuccesses++;
  if (Date.now() >= throttleUntil && consecutiveSuccesses >= 3 && apiQueue.concurrency < targetConcurrency) {
    apiQueue.setConcurrency(Math.min(targetConcurrency, apiQueue.concurrency + 1));
  }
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
  keyPool.setKeys(keys);
  targetConcurrency = computeAdaptiveConcurrency(keys.length, settings.concurrency);
  applyQueueConcurrency();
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
      title: "Dịch tấm ảnh này bằng Gemini",
      contexts: ["image"]
    });
    chrome.contextMenus.create({
      id: "wipe_translate_selection",
      title: "Dịch đoạn văn đã chọn bằng Gemini",
      contexts: ["selection"]
    });
    chrome.contextMenus.create({
      id: "wipe_translate_page",
      title: "Dịch toàn bộ trang web bằng Gemini",
      contexts: ["page"]
    });
    chrome.contextMenus.create({
      id: "wipe_toggle_comic",
      title: "Bật / Tắt chế độ Dịch Truyện Tranh (Alt+C)",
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
    await new Promise((r) => setTimeout(r, 150));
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

  // Extract & clear base64 from outer message object to free RAM ASAP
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
          sourceLang: msg.sourceLang || settings.sourceLang,
          targetLang: msg.targetLang || settings.targetLang,
          comicStyle: msg.comicStyle || settings.comicStyle,
          includeSfx: msg.includeSfx ?? settings.includeSfx,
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
    noteRequestSuccess();
    return { ok: true, blocks, model: activeModel };
  } catch (err) {
    if (Number(err?.status) === 429) noteRateLimitHit();
    throw err;
  } finally {
    imageBase64 = null;
    endActiveJob();
    if (msg.requestId) activeAbortMap.delete(msg.requestId);
  }
}

async function handleTranslateTextBatch(msg) {
  const settings = await ensureSettingsLoaded();
  let activeModel = msg.model || getEffectiveModel(settings) || DEFAULT_MODEL;
  const sourceLang = msg.sourceLang || settings.sourceLang;
  const targetLang = msg.targetLang || settings.targetLang;
  const webStyle = msg.webStyle || settings.webStyle;
  const texts = Array.isArray(msg.texts) ? msg.texts : [];
  if (texts.length === 0) return { ok: true, translations: [] };

  const results = new Array(texts.length).fill(null);
  const missingIndices = [];
  const missingTexts = [];
  const cacheKeys = new Array(texts.length);

  for (let i = 0; i < texts.length; i++) {
    const text = String(texts[i] || "").trim();
    if (!text) {
      results[i] = "";
      continue;
    }
    const ck = buildTextCacheKey({ text, targetLang, webStyle });
    cacheKeys[i] = ck;
    if (!msg.bypassCache) {
      const cached = await getTextCache(ck);
      if (cached !== null) {
        results[i] = cached;
        continue;
      }
    }
    missingIndices.push(i);
    missingTexts.push(text);
  }

  if (missingTexts.length > 0) {
    const taskId = msg.taskId || `text_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    beginActiveJob();
    try {
      const translated = await apiQueue.enqueue({
        id: taskId,
        priority: Number.isFinite(msg.priority) ? msg.priority : 1,
        timeoutMs: 40000,
        run: async (signal) =>
          translateTextBatchWithPool(keyPool, {
            model: activeModel,
            texts: missingTexts,
            sourceLang,
            targetLang,
            webStyle,
            pageTitle: msg.pageTitle || "",
            glossary: settings.glossary || [],
            signal,
            onModelAutoSwitched: async (newModel, oldModel) => {
              activeModel = newModel;
              await persistAutoSwitchedModel(newModel, oldModel);
            }
          })
      });

      for (let j = 0; j < missingIndices.length; j++) {
        const origIdx = missingIndices[j];
        const val = translated[j] ?? missingTexts[j];
        results[origIdx] = val;
        if (translated[j] && cacheKeys[origIdx]) {
          await setTextCache(cacheKeys[origIdx], translated[j]);
        }
      }
    } finally {
      endActiveJob();
    }
  }

  return { ok: true, translations: results, model: activeModel, cacheHits: texts.length - missingTexts.length };
}

// ============================================================================
// SYNCHRONOUS TOP-LEVEL MV3 EVENT LISTENERS (Never nested in async/callbacks!)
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
      } else if (info.menuItemId === "wipe_translate_selection" && info.selectionText) {
        await sendToTabWithInject(tab.id, { type: "CONTEXT_TRANSLATE_SELECTION", text: info.selectionText });
      } else if (info.menuItemId === "wipe_translate_page") {
        await sendToTabWithInject(tab.id, { type: "WEB_TRANSLATE_START" });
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
 * Guards every postMessage, cancels fetch immediately on disconnect, frees base64 RAM right away.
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
    if (msg?.type === "REPRIORITIZE" && currentTaskId) {
      apiQueue.reprioritize(currentTaskId, msg.priority);
      return;
    }
    if (msg?.type !== "STREAM_COMIC_SLICE") return;

    // Detach base64 immediately from message payload so RAM is freed as soon as serialized
    let imageBase64 = msg.base64Data;
    msg.base64Data = null;

    (async () => {
      const settings = await ensureSettingsLoaded();
      let activeModel = msg.model || getEffectiveModel(settings) || DEFAULT_MODEL;
      const priority = Number.isFinite(msg.priority) ? msg.priority : 1;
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

            // Combine queue abort signal and port disconnect abort signal
            const combined = new AbortController();
            const onQAbort = () => combined.abort(queueSignal.reason || "Queue aborted");
            const onPAbort = () => combined.abort(portAbortController.signal.reason || "Port disconnected");
            queueSignal.addEventListener("abort", onQAbort, { once: true });
            portAbortController.signal.addEventListener("abort", onPAbort, { once: true });

            const b64 = imageBase64;
            imageBase64 = null;

            const prevRateHits = keyPool.getStatus().reduce((s, k) => s + k.rateLimitHits, 0);
            try {
              const streamed = await streamComicImageWithPool(keyPool, {
                model: activeModel,
                base64Data: b64,
                mimeType: msg.mimeType || "image/jpeg",
                sourceLang: msg.sourceLang || settings.sourceLang,
                targetLang: msg.targetLang || settings.targetLang,
                comicStyle: msg.comicStyle || settings.comicStyle,
                includeSfx: msg.includeSfx ?? settings.includeSfx,
                contextText: msg.contextText || "",
                seriesProfile: msg.seriesProfile || null,
                glossary: settings.glossary || [],
                signal: combined.signal,
                timeoutMs: 45000,
                chunkIdleTimeoutMs: 18000,
                onModelAutoSwitched: async (newModel, oldModel) => {
                  activeModel = newModel;
                  await persistAutoSwitchedModel(newModel, oldModel);
                },
                onBubble: (bubble) => {
                  safePostMessage(port, portState, { type: "BUBBLE", bubble });
                }
              });
              const afterRateHits = keyPool.getStatus().reduce((s, k) => s + k.rateLimitHits, 0);
              if (afterRateHits > prevRateHits) noteRateLimitHit();
              else noteRequestSuccess();
              return streamed;
            } catch (err) {
              if (Number(err?.status) === 429) noteRateLimitHit();
              throw err;
            } finally {
              queueSignal.removeEventListener("abort", onQAbort);
              portAbortController.signal.removeEventListener("abort", onPAbort);
            }
          }
        });

        safePostMessage(port, portState, { type: "DONE", ok: true, blocks, model: activeModel });
      } catch (err) {
        safePostMessage(port, portState, {
          type: "ERROR",
          ok: false,
          error: err?.message || String(err),
          status: err?.status || 0,
          code: err?.code || null,
          name: err?.name || "Error",
          retryAfterMs: err?.retryAfterMs || 0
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

  // Immediate synchronous response for Wake-Up & Keep-Alive Heartbeat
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
            effectiveConcurrency: apiQueue.concurrency,
            queueStatus: { active: apiQueue.activeCount, pending: apiQueue.size }
          };
        }

        case "SAVE_SETTINGS": {
          const updated = await saveSettings(msg.partial || {});
          syncRuntimeFromSettings(updated);
          settingsPromise = Promise.resolve(updated);
          return { ok: true, settings: updated, keyPoolStatus: keyPool.getStatus() };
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
            try {
              const models = await fetchAvailableModels({ apiKey: msg.apiKey });
              result.models = models;
              const updated = await saveSettings({ cachedModels: models });
              settingsPromise = Promise.resolve(updated);
            } catch {
              // Non-fatal
            }
          }
          return result;
        }

        case "FETCH_IMAGE_DATA_URL": {
          const pageUrl = msg.pageUrl || sender?.tab?.url || "";
          const data = await fetchImageAsDataUrl(msg.imageUrl, pageUrl);
          return { ok: true, ...data };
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

        case "REPRIORITIZE_TASK": {
          const mapped = activeAbortMap.get(msg.requestId) || msg.taskId;
          if (mapped) apiQueue.reprioritize(mapped, msg.priority);
          return { ok: true };
        }

        case "TRANSLATE_TEXT_BATCH":
          return await handleTranslateTextBatch(msg);

        case "TRANSLATE_SINGLE_TEXT": {
          const settings = await ensureSettingsLoaded();
          let activeModel = msg.model || getEffectiveModel(settings) || DEFAULT_MODEL;
          const sourceLang = msg.sourceLang || settings.sourceLang;
          const targetLang = msg.targetLang || settings.targetLang;
          const webStyle = msg.webStyle || settings.webStyle;
          const cacheKey = buildTextCacheKey({ text: msg.text, targetLang, webStyle });

          if (!msg.bypassCache) {
            const cached = await getTextCache(cacheKey);
            if (cached !== null) {
              return { ok: true, translated: cached, cached: true, model: activeModel };
            }
          }

          beginActiveJob();
          try {
            const translated = await apiQueue.enqueue({
              id: `single_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              priority: 0,
              timeoutMs: 35000,
              run: (signal) =>
                translateSingleTextWithPool(keyPool, {
                  model: activeModel,
                  text: msg.text,
                  sourceLang,
                  targetLang,
                  webStyle,
                  pageTitle: msg.pageTitle || "",
                  glossary: settings.glossary || [],
                  signal,
                  onModelAutoSwitched: async (newModel, oldModel) => {
                    activeModel = newModel;
                    await persistAutoSwitchedModel(newModel, oldModel);
                  }
                })
            });
            if (translated) await setTextCache(cacheKey, translated);
            return { ok: true, translated, cached: false, model: activeModel };
          } finally {
            endActiveJob();
          }
        }

        case "EXPLAIN_TEXT": {
          const settings = await ensureSettingsLoaded();
          let activeModel = msg.model || getEffectiveModel(settings) || DEFAULT_MODEL;
          beginActiveJob();
          try {
            const explanation = await apiQueue.enqueue({
              id: `explain_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              priority: 0,
              timeoutMs: 30000,
              run: (signal) =>
                explainTextWithPool(keyPool, {
                  model: activeModel,
                  text: msg.text,
                  translatedText: msg.translatedText || "",
                  targetLang: msg.targetLang || settings.targetLang,
                  signal,
                  onModelAutoSwitched: async (newModel, oldModel) => {
                    activeModel = newModel;
                    await persistAutoSwitchedModel(newModel, oldModel);
                  }
                })
            });
            return { ok: true, explanation, model: activeModel };
          } finally {
            endActiveJob();
          }
        }

        case "GET_CACHE_STATS": {
          const stats = await getCacheStats();
          return { ok: true, stats };
        }

        case "CLEAR_CACHE": {
          await clearAllCache();
          return { ok: true };
        }

        case "OPEN_OPTIONS": {
          chrome.runtime.openOptionsPage();
          return { ok: true };
        }

        default:
          return { ok: false, error: `Unknown message type: ${msg.type}` };
      }
    } catch (err) {
      return {
        ok: false,
        error: err?.message || String(err),
        status: err?.status || 0,
        code: err?.code || null,
        name: err?.name || "Error",
        retryAfterMs: err?.retryAfterMs || 0
      };
    }
  })().then(sendResponse);

  return true;
});
