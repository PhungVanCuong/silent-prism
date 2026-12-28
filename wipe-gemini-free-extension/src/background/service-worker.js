import { getEffectiveModel } from "../shared/constants.js";
import { buildComicCacheKey, buildTextCacheKey } from "../shared/hash.js";
import { GeminiKeyPool } from "../shared/key-pool.js";
import { PriorityConcurrencyQueue } from "../shared/queue.js";
import {
  translateComicImageWithPool,
  translateTextBatchWithPool,
  translateSingleTextWithPool,
  explainTextWithPool,
  testGeminiApiKey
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
const apiQueue = new PriorityConcurrencyQueue({ concurrency: 2 });
const activeAbortMap = new Map(); // requestId -> taskId

let settingsPromise = null;

async function ensureSettingsLoaded() {
  if (!settingsPromise) {
    settingsPromise = loadSettings().then((s) => {
      syncRuntimeFromSettings(s);
      return s;
    });
  }
  const s = await settingsPromise;
  return s;
}

function syncRuntimeFromSettings(settings) {
  keyPool.setKeys(settings.apiKeys || []);
  apiQueue.setConcurrency(Math.max(1, Math.min(8, Number(settings.concurrency) || 2)));
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (changes.wipe_gemini_settings_v1) {
    settingsPromise = loadSettings().then((s) => {
      syncRuntimeFromSettings(s);
      return s;
    });
  }
});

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
 * Fetches cross-origin image bytes inside Service Worker with anti-hotlink fallbacks:
 * 1) omit credentials + page referrer
 * 2) no-referrer policy
 * 3) include credentials (for logged-in readers)
 */
async function fetchImageAsDataUrl(imageUrl, pageUrl) {
  if (!imageUrl || typeof imageUrl !== "string") {
    throw new Error("URL ảnh không hợp lệ.");
  }
  if (imageUrl.startsWith("data:image/")) {
    return { dataUrl: imageUrl, mimeType: imageUrl.slice(5, imageUrl.indexOf(";")) || "image/jpeg" };
  }

  let safeOrigin = "";
  try {
    safeOrigin = new URL(pageUrl).origin + "/";
  } catch {
    safeOrigin = "";
  }

  const attempts = [
    {
      credentials: "omit",
      referrerPolicy: "strict-origin-when-cross-origin",
      referrer: safeOrigin || undefined
    },
    {
      credentials: "omit",
      referrerPolicy: "no-referrer"
    },
    {
      credentials: "include",
      referrerPolicy: "strict-origin-when-cross-origin",
      referrer: safeOrigin || undefined
    }
  ];

  let lastError = null;
  for (const opts of attempts) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort("Image fetch timeout"), 20000);
      let res;
      try {
        res = await fetch(imageUrl, {
          method: "GET",
          credentials: opts.credentials,
          referrer: opts.referrer,
          referrerPolicy: opts.referrerPolicy,
          cache: "force-cache",
          headers: { Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8" },
          signal: controller.signal
        });
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        lastError = new Error(`HTTP ${res.status} khi tải ảnh`);
        continue;
      }

      const contentType = (res.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
      if (!contentType.startsWith("image/") && contentType !== "application/octet-stream") {
        lastError = new Error(`Không phải định dạng ảnh (${contentType})`);
        continue;
      }
      const buffer = await res.arrayBuffer();
      if (buffer.byteLength < 64) {
        lastError = new Error("Dữ liệu ảnh trống");
        continue;
      }
      const mimeType = contentType.startsWith("image/") ? contentType : "image/jpeg";
      const base64 = arrayBufferToBase64(buffer);
      return {
        dataUrl: `data:${mimeType};base64,${base64}`,
        mimeType,
        byteLength: buffer.byteLength
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error("Không thể tải ảnh từ nguồn (có thể bị chặn hotlink).");
}

function registerContextMenus() {
  chrome.contextMenus.removeAll(() => {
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

chrome.runtime.onInstalled.addListener(() => {
  registerContextMenus();
  ensureSettingsLoaded();
});

chrome.runtime.onStartup.addListener(() => {
  registerContextMenus();
  ensureSettingsLoaded();
});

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

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  try {
    if (info.menuItemId === "wipe_translate_image" && info.srcUrl) {
      await sendToTabWithInject(tab.id, {
        type: "CONTEXT_TRANSLATE_IMAGE",
        srcUrl: info.srcUrl
      });
    } else if (info.menuItemId === "wipe_translate_selection" && info.selectionText) {
      await sendToTabWithInject(tab.id, {
        type: "CONTEXT_TRANSLATE_SELECTION",
        text: info.selectionText
      });
    } else if (info.menuItemId === "wipe_translate_page") {
      await sendToTabWithInject(tab.id, { type: "WEB_TRANSLATE_START" });
    } else if (info.menuItemId === "wipe_toggle_comic") {
      await sendToTabWithInject(tab.id, { type: "COMIC_TOGGLE" });
    }
  } catch (err) {
    console.warn("[Wipe Gemini SW] Context menu dispatch failed:", err?.message || err);
  }
});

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
  const model = msg.model || getEffectiveModel(settings);
  const priority = Number.isFinite(msg.priority) ? msg.priority : 1;
  const taskId = msg.taskId || `comic_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  if (msg.requestId) {
    activeAbortMap.set(msg.requestId, taskId);
  }

  try {
    const blocks = await apiQueue.enqueue({
      id: taskId,
      priority,
      run: async (signal) =>
        translateComicImageWithPool(keyPool, {
          model,
          base64Data: msg.base64Data,
          mimeType: msg.mimeType || "image/jpeg",
          sourceLang: msg.sourceLang || settings.sourceLang,
          targetLang: msg.targetLang || settings.targetLang,
          comicStyle: msg.comicStyle || settings.comicStyle,
          includeSfx: msg.includeSfx ?? settings.includeSfx,
          contextText: msg.contextText || "",
          seriesProfile: msg.seriesProfile || null,
          glossary: settings.glossary || [],
          signal
        })
    });
    return { ok: true, blocks, model };
  } finally {
    if (msg.requestId) activeAbortMap.delete(msg.requestId);
  }
}

async function handleTranslateTextBatch(msg) {
  const settings = await ensureSettingsLoaded();
  const model = msg.model || getEffectiveModel(settings);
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
    const translated = await apiQueue.enqueue({
      id: taskId,
      priority: Number.isFinite(msg.priority) ? msg.priority : 1,
      run: async (signal) =>
        translateTextBatchWithPool(keyPool, {
          model,
          texts: missingTexts,
          sourceLang,
          targetLang,
          webStyle,
          pageTitle: msg.pageTitle || "",
          glossary: settings.glossary || [],
          signal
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
  }

  return { ok: true, translations: results, cacheHits: texts.length - missingTexts.length };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  (async () => {
    try {
      switch (msg.type) {
        case "GET_SETTINGS": {
          const settings = await ensureSettingsLoaded();
          return {
            ok: true,
            settings,
            keyPoolStatus: keyPool.getStatus(),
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

        case "TEST_API_KEY": {
          const settings = await ensureSettingsLoaded();
          const model = msg.model || getEffectiveModel(settings);
          return await testGeminiApiKey({ apiKey: msg.apiKey, model });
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
          if (mapped) apiQueue.cancel(mapped, msg.reason || "Cancelled by user scroll");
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
          const model = msg.model || getEffectiveModel(settings);
          const sourceLang = msg.sourceLang || settings.sourceLang;
          const targetLang = msg.targetLang || settings.targetLang;
          const webStyle = msg.webStyle || settings.webStyle;
          const cacheKey = buildTextCacheKey({ text: msg.text, targetLang, webStyle });

          if (!msg.bypassCache) {
            const cached = await getTextCache(cacheKey);
            if (cached !== null) {
              return { ok: true, translated: cached, cached: true };
            }
          }

          const translated = await apiQueue.enqueue({
            id: `single_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            priority: 0,
            run: (signal) =>
              translateSingleTextWithPool(keyPool, {
                model,
                text: msg.text,
                sourceLang,
                targetLang,
                webStyle,
                pageTitle: msg.pageTitle || "",
                glossary: settings.glossary || [],
                signal
              })
          });
          if (translated) await setTextCache(cacheKey, translated);
          return { ok: true, translated, cached: false };
        }

        case "EXPLAIN_TEXT": {
          const settings = await ensureSettingsLoaded();
          const model = msg.model || getEffectiveModel(settings);
          const explanation = await apiQueue.enqueue({
            id: `explain_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            priority: 0,
            run: (signal) =>
              explainTextWithPool(keyPool, {
                model,
                text: msg.text,
                translatedText: msg.translatedText || "",
                targetLang: msg.targetLang || settings.targetLang,
                signal
              })
          });
          return { ok: true, explanation };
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
        code: err?.code || null,
        name: err?.name || "Error"
      };
    }
  })().then(sendResponse);

  return true;
});
