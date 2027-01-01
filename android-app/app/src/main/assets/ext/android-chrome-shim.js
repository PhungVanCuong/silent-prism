/**
 * Android WebView Chrome Extension API Shim (`android-chrome-shim.js`).
 *
 * Single-Source-of-Truth bridge injected BEFORE extension scripts on Android:
 *   1. `chrome.storage.local` (get, set, remove, clear, onChanged) -> Kotlin SharedPreferences
 *   2. `chrome.runtime.sendMessage` & `chrome.runtime.connect` (real-time SSE Port)
 *      -> Kotlin Message Router / HiddenExtensionHost (running unmodified `service-worker.js`)
 *   3. `chrome.runtime.getURL(path)` -> WebViewAssetLoader (`https://appassets.androidplatform.net/assets/ext/...`)
 *   4. `chrome.tabs.captureVisibleTab` -> Kotlin Native PixelCopy / WebView.draw JPEG Base64
 *   5. Background Host `fetch()` interception -> Kotlin OkHttpClient (zero CORS/CSP, real SSE ReadableStream)
 *   6. Reader `Audio` & `speechSynthesis` interception -> Kotlin NativeAudioEngine (MediaPlayer 1.0x–3.0x + TTS fallback)
 *   7. Strict Opt-In: NEVER modifies web DOM or adds selection/hover listeners until user activates Comic Mode!
 */
(function () {
  "use strict";

  const globalObj = typeof globalThis !== "undefined" ? globalThis : window;
  if (globalObj.__WIPE_ANDROID_SHIM_INSTALLED__) return;
  globalObj.__WIPE_ANDROID_SHIM_INSTALLED__ = true;

  const ASSET_BASE = "https://appassets.androidplatform.net/assets/ext/";
  const EXTENSION_ID = "wipe-gemini-android";
  const IS_BG_HOST = Boolean(globalObj.__WIPE_IS_BG_HOST__);
  const IS_OPTIONS_PAGE =
    typeof location !== "undefined" &&
    location.origin === "https://appassets.androidplatform.net" &&
    location.pathname.includes("/options/");

  let seq = 1;
  const nextId = (prefix) => `${prefix}_${Date.now().toString(36)}_${seq++}`;

  const getBridge = () => globalObj.AndroidBridge || null;

  // Pending callback maps
  const pendingMessages = new Map(); // reqId -> { resolve, reject }
  const pendingCaptures = new Map(); // reqId -> { resolve, reject }
  const pendingHttp = new Map(); // reqId -> { resolve, reject }
  const pendingStreams = new Map(); // reqId -> { controller, closed, resolveResp, opened, headersSent }
  const pendingNativeImages = new Map(); // reqId -> { resolve, reject }
  const openPorts = new Map(); // portId -> portController
  const pendingTts = new Map(); // playId -> { onEvent }

  // Event registries
  const storageChangedListeners = new Set();
  const runtimeMessageListeners = new Set();
  const runtimeConnectListeners = new Set();
  const installedListeners = new Set();
  const startupListeners = new Set();

  function cloneVal(v) {
    if (v === undefined) return undefined;
    try {
      return structuredClone(v);
    } catch {
      try {
        return JSON.parse(JSON.stringify(v));
      } catch {
        return v;
      }
    }
  }

  function makeEvent(set) {
    return {
      addListener(fn) {
        if (typeof fn === "function") set.add(fn);
      },
      removeListener(fn) {
        set.delete(fn);
      },
      hasListener(fn) {
        return set.has(fn);
      }
    };
  }

  function safeParseJson(raw, fallback = null) {
    if (raw === null || raw === undefined || raw === "") return fallback;
    if (typeof raw === "object") return raw;
    try {
      return JSON.parse(String(raw));
    } catch {
      return fallback;
    }
  }

  // ============================================================================
  // 1. chrome.storage.local -> Kotlin SharedPreferences (with O(1) memory cache)
  // ============================================================================
  const memStorageFallback = new Map();
  let cachedStorageObj = null;

  function readAllStorageMap() {
    if (cachedStorageObj) return cachedStorageObj;
    const b = getBridge();
    if (b && typeof b.storageGetAll === "function") {
      const raw = b.storageGetAll();
      const parsed = safeParseJson(raw, {});
      cachedStorageObj = parsed && typeof parsed === "object" ? parsed : {};
      return cachedStorageObj;
    }
    const obj = {};
    for (const [k, v] of memStorageFallback.entries()) obj[k] = v;
    return obj;
  }

  function resolveStorageGet(keys) {
    const all = readAllStorageMap();
    if (keys === null || keys === undefined) return cloneVal(all);
    if (typeof keys === "string") {
      return Object.prototype.hasOwnProperty.call(all, keys) ? { [keys]: cloneVal(all[keys]) } : {};
    }
    if (Array.isArray(keys)) {
      const out = {};
      for (const k of keys) {
        if (Object.prototype.hasOwnProperty.call(all, k)) out[k] = cloneVal(all[k]);
      }
      return out;
    }
    if (typeof keys === "object") {
      const out = {};
      for (const k of Object.keys(keys)) {
        out[k] = Object.prototype.hasOwnProperty.call(all, k) ? cloneVal(all[k]) : cloneVal(keys[k]);
      }
      return out;
    }
    return {};
  }

  function emitStorageChanged(changes, area = "local") {
    if (!changes || Object.keys(changes).length === 0) return;
    for (const fn of storageChangedListeners) {
      try {
        fn(changes, area);
      } catch (e) {
        console.warn("[Wipe Shim] storage.onChanged listener error:", e);
      }
    }
  }

  const storageLocal = {
    get(keys, cb) {
      const res = resolveStorageGet(keys);
      if (typeof cb === "function") {
        queueMicrotask(() => cb(res));
        return;
      }
      return Promise.resolve(res);
    },
    set(items, cb) {
      const obj = items && typeof items === "object" ? items : {};
      const prevAll = readAllStorageMap();
      const changes = {};
      for (const [k, v] of Object.entries(obj)) {
        changes[k] = { oldValue: cloneVal(prevAll[k]), newValue: cloneVal(v) };
      }
      const b = getBridge();
      if (b && typeof b.storageSet === "function") {
        if (cachedStorageObj) {
          for (const [k, v] of Object.entries(obj)) cachedStorageObj[k] = cloneVal(v);
        }
        b.storageSet(JSON.stringify(obj));
      } else {
        for (const [k, v] of Object.entries(obj)) {
          memStorageFallback.set(k, cloneVal(v));
        }
      }
      emitStorageChanged(changes, "local");
      if (typeof cb === "function") {
        queueMicrotask(() => cb());
        return;
      }
      return Promise.resolve();
    },
    remove(keys, cb) {
      const list = Array.isArray(keys) ? keys : [keys];
      const prevAll = readAllStorageMap();
      const changes = {};
      for (const k of list) {
        if (Object.prototype.hasOwnProperty.call(prevAll, k)) {
          changes[k] = { oldValue: cloneVal(prevAll[k]) };
        }
      }
      const b = getBridge();
      if (b && typeof b.storageRemove === "function") {
        if (cachedStorageObj) {
          for (const k of list) delete cachedStorageObj[k];
        }
        b.storageRemove(JSON.stringify(list));
      } else {
        for (const k of list) memStorageFallback.delete(k);
      }
      emitStorageChanged(changes, "local");
      if (typeof cb === "function") {
        queueMicrotask(() => cb());
        return;
      }
      return Promise.resolve();
    },
    clear(cb) {
      const prevAll = readAllStorageMap();
      const changes = {};
      for (const [k, v] of Object.entries(prevAll)) {
        changes[k] = { oldValue: cloneVal(v) };
      }
      const b = getBridge();
      if (b && typeof b.storageClear === "function") {
        cachedStorageObj = JSON.parse("{}");
        b.storageClear();
      } else {
        memStorageFallback.clear();
      }
      emitStorageChanged(changes, "local");
      if (typeof cb === "function") {
        queueMicrotask(() => cb());
        return;
      }
      return Promise.resolve();
    }
  };

  // ============================================================================
  // 2. chrome.runtime (sendMessage, connect SSE streaming Port, getURL)
  // ============================================================================
  const runtimeObj = {
    id: EXTENSION_ID,
    lastError: null,
    getURL(relPath) {
      const clean = String(relPath || "").replace(/^\/+/, "");
      return `${ASSET_BASE}${clean}`;
    },
    getPlatformInfo(cb) {
      const info = { os: "android", arch: "arm64", nacl_arch: "arm64" };
      if (typeof cb === "function") queueMicrotask(() => cb(info));
      return Promise.resolve(info);
    },
    openOptionsPage() {
      const b = getBridge();
      if (b && typeof b.openSettings === "function") b.openSettings();
      return Promise.resolve();
    },
    onMessage: makeEvent(runtimeMessageListeners),
    onConnect: makeEvent(runtimeConnectListeners),
    onInstalled: makeEvent(installedListeners),
    onStartup: makeEvent(startupListeners),

    sendMessage(message, cb) {
      const promise = new Promise((resolve, reject) => {
        const b = getBridge();
        if (!b || typeof b.sendMessage !== "function") {
          // Local loopback inside same context (e.g. unit tests / standalone host)
          if (runtimeMessageListeners.size > 0) {
            dispatchIncomingMessage(message, { id: EXTENSION_ID, url: globalObj.location?.href || "" }, resolve);
            return;
          }
          reject(new Error("AndroidBridge unavailable"));
          return;
        }
        const reqId = nextId("msg");
        pendingMessages.set(reqId, { resolve, reject });
        try {
          const senderUrl = globalObj.location?.href || "";
          b.sendMessage(reqId, JSON.stringify(message || {}), senderUrl);
        } catch (err) {
          pendingMessages.delete(reqId);
          reject(err);
        }
      });

      if (typeof cb === "function") {
        promise.then(
          (res) => {
            runtimeObj.lastError = null;
            cb(res);
          },
          (err) => {
            runtimeObj.lastError = { message: err?.message || String(err) };
            cb(undefined);
            runtimeObj.lastError = null;
          }
        );
        return;
      }
      return promise;
    },

    connect(connectInfo = {}) {
      const name = String(connectInfo?.name || "wipe-port");
      const portId = nextId("port");
      const msgListeners = new Set();
      const disconnectListeners = new Set();
      let disconnected = false;

      const port = {
        name,
        sender: { id: EXTENSION_ID, url: globalObj.location?.href || "" },
        onMessage: makeEvent(msgListeners),
        onDisconnect: makeEvent(disconnectListeners),
        postMessage(payload) {
          if (disconnected) return;
          const b = getBridge();
          if (b && typeof b.portPostMessage === "function") {
            b.portPostMessage(portId, JSON.stringify(payload || {}));
          }
        },
        disconnect() {
          if (disconnected) return;
          disconnected = true;
          openPorts.delete(portId);
          const b = getBridge();
          if (b && typeof b.portDisconnect === "function") {
            try {
              b.portDisconnect(portId);
            } catch (_) {}
          }
          for (const fn of disconnectListeners) {
            try {
              fn(port);
            } catch (_) {}
          }
        }
      };

      const entry = {
        port,
        deliverMessage(msg) {
          if (disconnected) return;
          for (const fn of msgListeners) {
            try {
              fn(msg, port);
            } catch (e) {
              console.warn("[Wipe Shim] port.onMessage error:", e);
            }
          }
        },
        deliverDisconnect(errMessage) {
          if (disconnected) return;
          disconnected = true;
          openPorts.delete(portId);
          if (errMessage) runtimeObj.lastError = { message: String(errMessage) };
          for (const fn of disconnectListeners) {
            try {
              fn(port);
            } catch (_) {}
          }
          runtimeObj.lastError = null;
        }
      };

      openPorts.set(portId, entry);
      const b = getBridge();
      if (b && typeof b.portConnect === "function") {
        b.portConnect(portId, name, globalObj.location?.href || "");
      }
      return port;
    }
  };

  function dispatchIncomingMessage(msg, sender, replyFn) {
    let responded = false;
    const sendResponse = (res) => {
      if (responded) return;
      responded = true;
      replyFn(res);
    };
    let asyncPending = false;
    for (const fn of runtimeMessageListeners) {
      try {
        const ret = fn(msg, sender, sendResponse);
        if (ret === true) asyncPending = true;
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || String(err) });
        return;
      }
    }
    if (!asyncPending && !responded) {
      sendResponse({ ok: false, error: "No listener handled message" });
    }
  }

  // ============================================================================
  // 3. chrome.tabs (captureVisibleTab -> Kotlin Native PixelCopy / WebView.draw)
  // ============================================================================
  const tabsObj = {
    captureVisibleTab(windowId, options, cb) {
      if (typeof windowId === "function") {
        cb = windowId;
        options = {};
      } else if (typeof options === "function") {
        cb = options;
        options = {};
      }
      const quality = Math.max(50, Math.min(100, Number(options?.quality) || 92));
      const promise = new Promise((resolve, reject) => {
        const b = getBridge();
        if (!b || typeof b.captureVisibleTab !== "function") {
          reject(new Error("Native captureVisibleTab không khả dụng."));
          return;
        }
        const reqId = nextId("cap");
        pendingCaptures.set(reqId, { resolve, reject });
        try {
          b.captureVisibleTab(reqId, quality);
        } catch (err) {
          pendingCaptures.delete(reqId);
          reject(err);
        }
      });

      if (typeof cb === "function") {
        promise.then(
          (dataUrl) => {
            runtimeObj.lastError = null;
            cb(dataUrl);
          },
          (err) => {
            runtimeObj.lastError = { message: err?.message || String(err) };
            cb(undefined);
            runtimeObj.lastError = null;
          }
        );
        return;
      }
      return promise;
    },
    sendMessage(_tabId, msg, cb) {
      return runtimeObj.sendMessage(msg, cb);
    },
    query(_q, cb) {
      const list = [{ id: 1, url: globalObj.location?.href || "", active: true }];
      if (typeof cb === "function") queueMicrotask(() => cb(list));
      return Promise.resolve(list);
    }
  };

  // Expose chrome namespace cleanly
  const chromePolyfill = globalObj.chrome || {};
  chromePolyfill.storage = {
    local: storageLocal,
    onChanged: makeEvent(storageChangedListeners)
  };
  chromePolyfill.runtime = runtimeObj;
  chromePolyfill.tabs = tabsObj;
  chromePolyfill.contextMenus = chromePolyfill.contextMenus || {
    removeAll(cb) { if (typeof cb === "function") queueMicrotask(cb); },
    create() {},
    onClicked: makeEvent(new Set())
  };
  chromePolyfill.scripting = chromePolyfill.scripting || {
    executeScript() { return Promise.resolve([]); }
  };
  chromePolyfill.declarativeNetRequest = chromePolyfill.declarativeNetRequest || null;
  globalObj.chrome = chromePolyfill;

  // ============================================================================
  // 4. Native Bridge Callbacks (called by Kotlin via evaluateJavascript)
  // ============================================================================
  globalObj.__androidBridgeOnMessageResult = function (reqId, responseJson, errorMsg) {
    const p = pendingMessages.get(reqId);
    if (!p) return;
    pendingMessages.delete(reqId);
    if (errorMsg) {
      p.reject(new Error(String(errorMsg)));
    } else {
      p.resolve(safeParseJson(responseJson, { ok: false, error: "Invalid JSON response" }));
    }
  };

  globalObj.__androidBridgeOnCaptureResult = function (reqId, dataUrl, errorMsg) {
    const p = pendingCaptures.get(reqId);
    if (!p) return;
    pendingCaptures.delete(reqId);
    if (errorMsg || !dataUrl) {
      p.reject(new Error(String(errorMsg || "Không thể chụp màn hình WebView.")));
    } else {
      p.resolve(String(dataUrl));
    }
  };

  globalObj.__androidBridgeOnPortMessage = function (portId, payloadJson) {
    const entry = openPorts.get(portId);
    if (!entry) return;
    entry.deliverMessage(safeParseJson(payloadJson, {}));
  };

  globalObj.__androidBridgeOnPortDisconnect = function (portId, errMessage) {
    const entry = openPorts.get(portId);
    if (!entry) return;
    entry.deliverDisconnect(errMessage || "");
  };

  globalObj.__androidBridgeOnStorageChanged = function (changesJson) {
    const changes = safeParseJson(changesJson, null);
    if (changes) {
      if (cachedStorageObj) {
        for (const [k, diff] of Object.entries(changes)) {
          if (diff && Object.prototype.hasOwnProperty.call(diff, "newValue") && diff.newValue !== undefined) {
            cachedStorageObj[k] = cloneVal(diff.newValue);
          } else {
            delete cachedStorageObj[k];
          }
        }
      }
      emitStorageChanged(changes, "local");
    }
  };

  // --- Background Host server-side handlers (called by Kotlin router into HiddenExtensionHost) ---
  const bgServerPorts = new Map(); // portId -> { msgListeners, disconnectListeners, disconnected }

  globalObj.__androidBgHandleMessage = function (reqId, messageJson, senderUrl) {
    const msg = safeParseJson(messageJson, {});
    const sender = { id: EXTENSION_ID, url: senderUrl || "", tab: { id: 1, windowId: 1, url: senderUrl || "" } };
    if (msg?.type === "CAPTURE_VISIBLE_TAB") {
      // Redirect capture straight back to Kotlin ReaderActivity WebView
      const b = getBridge();
      if (b && typeof b.bgReplyMessage === "function") {
        tabsObj.captureVisibleTab(1, { quality: 92 }).then(
          (dataUrl) => b.bgReplyMessage(reqId, JSON.stringify({ ok: true, dataUrl })),
          (err) => b.bgReplyMessage(reqId, JSON.stringify({ ok: false, error: err?.message || String(err) }))
        );
      }
      return;
    }
    dispatchIncomingMessage(msg, sender, (response) => {
      const b = getBridge();
      if (b && typeof b.bgReplyMessage === "function") {
        b.bgReplyMessage(reqId, JSON.stringify(response ?? { ok: false }));
      }
    });
  };

  globalObj.__androidBgPortConnect = function (portId, portName, senderUrl) {
    const msgListeners = new Set();
    const disconnectListeners = new Set();
    const state = { disconnected: false, msgListeners, disconnectListeners };
    const port = {
      name: portName,
      sender: { id: EXTENSION_ID, url: senderUrl || "", tab: { id: 1, windowId: 1, url: senderUrl || "" } },
      onMessage: makeEvent(msgListeners),
      onDisconnect: makeEvent(disconnectListeners),
      postMessage(payload) {
        if (state.disconnected) return;
        const b = getBridge();
        if (b && typeof b.bgPortPostMessage === "function") {
          b.bgPortPostMessage(portId, JSON.stringify(payload || {}));
        }
      },
      disconnect() {
        if (state.disconnected) return;
        state.disconnected = true;
        bgServerPorts.delete(portId);
        const b = getBridge();
        if (b && typeof b.bgPortDisconnect === "function") {
          b.bgPortDisconnect(portId);
        }
      }
    };
    state.port = port;
    bgServerPorts.set(portId, state);
    for (const fn of runtimeConnectListeners) {
      try {
        fn(port);
      } catch (e) {
        console.warn("[Wipe BG] onConnect error:", e);
      }
    }
  };

  globalObj.__androidBgPortMessage = function (portId, payloadJson) {
    const state = bgServerPorts.get(portId);
    if (!state || state.disconnected) return;
    const payload = safeParseJson(payloadJson, {});
    for (const fn of state.msgListeners) {
      try {
        fn(payload, state.port);
      } catch (e) {
        console.warn("[Wipe BG] port.onMessage error:", e);
      }
    }
  };

  globalObj.__androidBgPortDisconnect = function (portId) {
    const state = bgServerPorts.get(portId);
    if (!state || state.disconnected) return;
    state.disconnected = true;
    bgServerPorts.delete(portId);
    for (const fn of state.disconnectListeners) {
      try {
        fn(state.port);
      } catch (_) {}
    }
  };

  // ============================================================================
  // 5. Native OkHttp Fetch + Real-Time SSE ReadableStream (in Background Host)
  // ============================================================================
  function base64ToUint8Array(b64) {
    const bin = atob(b64 || "");
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function makeHeadersObj(raw) {
    const lowerMap = new Map();
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw)) {
        lowerMap.set(String(k).toLowerCase(), String(v));
      }
    }
    return {
      get(name) {
        const val = lowerMap.get(String(name || "").toLowerCase());
        return val === undefined ? null : val;
      },
      has(name) {
        return lowerMap.has(String(name || "").toLowerCase());
      },
      entries() {
        return lowerMap.entries();
      }
    };
  }

  function buildNativeResponse({ status, headers, bodyText = "", bodyBase64 = null, stream = null }) {
    const statusNum = Number(status) || 0;
    const hdrs = makeHeadersObj(headers);
    const makeRespObj = (textVal, b64Val, streamVal) => ({
      ok: statusNum >= 200 && statusNum < 300,
      status: statusNum,
      headers: hdrs,
      body: streamVal,
      text() {
        return Promise.resolve(b64Val !== null ? atob(b64Val) : String(textVal || ""));
      },
      json() {
        const raw = b64Val !== null ? atob(b64Val) : String(textVal || "");
        try {
          return Promise.resolve(JSON.parse(raw));
        } catch (err) {
          return Promise.reject(err);
        }
      },
      arrayBuffer() {
        if (b64Val !== null) {
          return Promise.resolve(base64ToUint8Array(b64Val).buffer);
        }
        const enc = new TextEncoder().encode(String(textVal || ""));
        return Promise.resolve(enc.buffer);
      },
      blob() {
        const type = hdrs.get("content-type") || "application/octet-stream";
        return this.arrayBuffer().then((ab) => new Blob([ab], { type }));
      },
      clone() {
        return makeRespObj(textVal, b64Val, streamVal);
      }
    });
    return makeRespObj(bodyText, bodyBase64, stream);
  }

  function normalizeHeadersInit(h) {
    const obj = {};
    if (!h) return obj;
    if (typeof h.forEach === "function") {
      h.forEach((v, k) => {
        obj[k] = String(v);
      });
    } else if (Array.isArray(h)) {
      for (const [k, v] of h) obj[k] = String(v);
    } else if (typeof h === "object") {
      for (const [k, v] of Object.entries(h)) obj[k] = String(v);
    }
    return obj;
  }

  globalObj.__androidBridgeOnHttpResult = function (reqId, status, headersJson, bodyText, bodyBase64, errorMsg) {
    const p = pendingHttp.get(reqId);
    if (!p) return;
    pendingHttp.delete(reqId);
    if (errorMsg) {
      p.reject(new TypeError(String(errorMsg)));
      return;
    }
    const headers = safeParseJson(headersJson, {});
    p.resolve(
      buildNativeResponse({
        status,
        headers,
        bodyText: bodyText || "",
        bodyBase64: bodyBase64 ? String(bodyBase64) : null
      })
    );
  };

  globalObj.__androidBridgeOnStreamStart = function (reqId, status, headersJson) {
    const entry = pendingStreams.get(reqId);
    if (!entry || entry.opened) return;
    entry.opened = true;
    const headers = safeParseJson(headersJson, {});
    const statusNum = Number(status) || 0;
    if (statusNum >= 200 && statusNum < 300) {
      const stream = new ReadableStream({
        start(controller) {
          entry.controller = controller;
        },
        cancel() {
          entry.closed = true;
          pendingStreams.delete(reqId);
          try {
            getBridge()?.cancelHttpStream?.(reqId);
          } catch (_) {}
        }
      });
      entry.resolveResp(buildNativeResponse({ status: statusNum, headers, stream }));
    } else {
      entry.errorStatus = statusNum;
      entry.errorHeaders = headers;
      entry.errorChunks = [];
    }
  };

  globalObj.__androidBridgeOnStreamChunk = function (reqId, chunkText, isDone, errorMsg) {
    const entry = pendingStreams.get(reqId);
    if (!entry || entry.closed) return;

    if (errorMsg) {
      entry.closed = true;
      pendingStreams.delete(reqId);
      const err = new TypeError(String(errorMsg));
      if (!entry.opened) {
        entry.rejectResp(err);
      } else if (entry.controller) {
        try {
          entry.controller.error(err);
        } catch (_) {}
      }
      return;
    }

    if (entry.errorStatus) {
      if (chunkText) entry.errorChunks.push(String(chunkText));
      if (isDone) {
        entry.closed = true;
        pendingStreams.delete(reqId);
        entry.resolveResp(
          buildNativeResponse({
            status: entry.errorStatus,
            headers: entry.errorHeaders,
            bodyText: entry.errorChunks.join("")
          })
        );
      }
      return;
    }

    if (chunkText && entry.controller) {
      try {
        const bytes = new TextEncoder().encode(String(chunkText));
        entry.controller.enqueue(bytes);
      } catch (_) {}
    }

    if (isDone) {
      entry.closed = true;
      pendingStreams.delete(reqId);
      if (entry.controller) {
        try {
          entry.controller.close();
        } catch (_) {}
      }
    }
  };

  globalObj.__androidBridgeOnNativeImageReady = function (
    reqId,
    ok,
    ref,
    width,
    height,
    mimeType,
    bytesSize,
    errorMsg
  ) {
    const p = pendingNativeImages.get(reqId);
    if (!p) return;
    pendingNativeImages.delete(reqId);
    if (ok && ref) {
      p.resolve({
        ok: true,
        ref: String(ref),
        width: Number(width) || 0,
        height: Number(height) || 0,
        mimeType: String(mimeType || "image/jpeg"),
        bytesSize: Number(bytesSize) || 0
      });
    } else {
      p.reject(new Error(String(errorMsg || "Không thể tải & nén ảnh trên luồng nền Android.")));
    }
  };

  if (IS_BG_HOST) {
    globalObj.__androidPrepareNativeImage = function ({
      url,
      referrer = "",
      maxWidth = 720,
      quality = 68,
      signal = null
    } = {}) {
      const b = getBridge();
      if (!b || typeof b.prepareNativeImage !== "function") {
        return Promise.reject(new Error("Native prepareNativeImage unavailable"));
      }
      const reqId = nextId("nimg");
      return new Promise((resolve, reject) => {
        pendingNativeImages.set(reqId, { resolve, reject });
        if (signal) {
          if (signal.aborted) {
            pendingNativeImages.delete(reqId);
            return reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
          }
          signal.addEventListener(
            "abort",
            () => {
              if (!pendingNativeImages.has(reqId)) return;
              pendingNativeImages.delete(reqId);
              try { b.cancelHttpRequest?.(reqId); } catch (_) {}
              reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
            },
            { once: true }
          );
        }
        try {
          b.prepareNativeImage(
            reqId,
            String(url || ""),
            String(referrer || ""),
            Math.max(480, Math.min(960, Number(maxWidth) || 720)),
            Math.max(55, Math.min(85, Number(quality) || 68))
          );
        } catch (err) {
          pendingNativeImages.delete(reqId);
          reject(err);
        }
      });
    };
  }

  function shouldRouteFetchNatively(url) {
    const u = String(url || "");
    return /^https?:\/\//i.test(u) && !u.startsWith("https://appassets.androidplatform.net/");
  }

  if (IS_BG_HOST || IS_OPTIONS_PAGE) {
    const origFetch = typeof globalObj.fetch === "function" ? globalObj.fetch.bind(globalObj) : null;
    globalObj.fetch = function (input, init = {}) {
      const url = typeof input === "string" ? input : input?.url || String(input);
      const b = getBridge();
      if (!b || !shouldRouteFetchNatively(url) || typeof b.startHttpRequest !== "function") {
        return origFetch ? origFetch(input, init) : Promise.reject(new Error("fetch unavailable"));
      }

      const method = String(init.method || "GET").toUpperCase();
      const headers = normalizeHeadersInit(init.headers);
      const body = typeof init.body === "string" ? init.body : "";
      const isSse =
        url.includes(":streamGenerateContent") ||
        String(headers.Accept || headers.accept || "").includes("text/event-stream");

      if (isSse && typeof b.startHttpStream === "function") {
        const reqId = nextId("sse");
        return new Promise((resolveResp, rejectResp) => {
          const entry = {
            opened: false,
            closed: false,
            controller: null,
            resolveResp,
            rejectResp
          };
          pendingStreams.set(reqId, entry);
          if (init.signal) {
            if (init.signal.aborted) {
              pendingStreams.delete(reqId);
              return rejectResp(Object.assign(new Error("Aborted"), { name: "AbortError" }));
            }
            init.signal.addEventListener(
              "abort",
              () => {
                if (entry.closed) return;
                entry.closed = true;
                pendingStreams.delete(reqId);
                try {
                  b.cancelHttpStream?.(reqId);
                } catch (_) {}
                const err = Object.assign(new Error("Aborted"), { name: "AbortError" });
                if (!entry.opened) rejectResp(err);
                else {
                  try { entry.controller?.error(err); } catch (_) {}
                }
              },
              { once: true }
            );
          }
          try {
            b.startHttpStream(reqId, url, method, JSON.stringify(headers), body);
          } catch (err) {
            pendingStreams.delete(reqId);
            rejectResp(err);
          }
        });
      }

      const expectBinary =
        url.includes("translate.google.com/translate_tts") ||
        /image\//i.test(String(headers.Accept || headers.accept || ""));

      const reqId = nextId("http");
      return new Promise((resolve, reject) => {
        pendingHttp.set(reqId, { resolve, reject });
        if (init.signal) {
          if (init.signal.aborted) {
            pendingHttp.delete(reqId);
            return reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
          }
          init.signal.addEventListener(
            "abort",
            () => {
              if (!pendingHttp.has(reqId)) return;
              pendingHttp.delete(reqId);
              try {
                b.cancelHttpRequest?.(reqId);
              } catch (_) {}
              reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
            },
            { once: true }
          );
        }
        try {
          b.startHttpRequest(
            reqId,
            url,
            method,
            JSON.stringify(headers),
            body,
            Boolean(expectBinary),
            String(init.referrer || "")
          );
        } catch (err) {
          pendingHttp.delete(reqId);
          reject(err);
        }
      });
    };
  }

  // ============================================================================
  // 6. Native Audio Engine Hooks (Reader pages only — zero WebView Autoplay block)
  // ============================================================================
  globalObj.__androidBridgeOnTtsEvent = function (playId, eventType) {
    const entry = pendingTts.get(playId);
    if (!entry) return;
    if (eventType === "ended" || eventType === "error" || eventType === "stopped") {
      pendingTts.delete(playId);
    }
    try {
      entry.onEvent(String(eventType || "ended"));
    } catch (_) {}
  };

  if (!IS_BG_HOST && !IS_OPTIONS_PAGE) {
    const NativeBridgeAudio = function (src) {
      this._src = String(src || "");
      this._playId = null;
      this.playbackRate = 1.25;
      this.preservesPitch = true;
      this.webkitPreservesPitch = true;
      this.mozPreservesPitch = true;
      this.onended = null;
      this.onerror = null;
    };
    NativeBridgeAudio.prototype.play = function () {
      const b = getBridge();
      const src = this._src;
      if (!b || typeof b.ttsPlayDataUrl !== "function" || !src.startsWith("data:audio/")) {
        return Promise.reject(new Error("Native audio unavailable"));
      }
      const playId = nextId("aud");
      this._playId = playId;
      const idx = src.indexOf(";base64,");
      const base64 = idx !== -1 ? src.slice(idx + 8) : src;
      const self = this;
      pendingTts.set(playId, {
        onEvent(type) {
          if (type === "ended") self.onended?.();
          else if (type === "error") self.onerror?.();
        }
      });
      try {
        b.ttsPlayDataUrl(playId, base64, Number(self.playbackRate) || 1.25);
        return Promise.resolve();
      } catch (err) {
        pendingTts.delete(playId);
        return Promise.reject(err);
      }
    };
    NativeBridgeAudio.prototype.pause = function () {
      const b = getBridge();
      if (b && typeof b.ttsPause === "function") {
        try { b.ttsPause(); } catch (_) {}
      }
    };
    Object.defineProperty(NativeBridgeAudio.prototype, "src", {
      get() { return this._src; },
      set(v) {
        const next = String(v || "");
        if (!next && this._playId) {
          pendingTts.delete(this._playId);
          this._playId = null;
          try { getBridge()?.ttsStop?.(); } catch (_) {}
        }
        this._src = next;
      }
    });

    // Only intercept Audio for Google TTS `data:audio/` streams inside our Reader
    const OrigAudio = globalObj.Audio;
    globalObj.Audio = function (src) {
      const b = getBridge();
      if (b && typeof b.ttsPlayDataUrl === "function" && String(src || "").startsWith("data:audio/")) {
        return new NativeBridgeAudio(src);
      }
      return OrigAudio ? new OrigAudio(src) : new NativeBridgeAudio(src);
    };

    // Route speechSynthesis fallback to Kotlin `android.speech.tts.TextToSpeech`
    if (getBridge() && typeof getBridge().ttsSpeakFallback === "function") {
      const fallbackSynth = {
        getVoices() { return []; },
        speak(utter) {
          const id = nextId("tts");
          pendingTts.set(id, {
            onEvent(type) {
              if (type === "ended") utter.onend?.();
              else if (type === "error") utter.onerror?.();
            }
          });
          try {
            getBridge().ttsSpeakFallback(
              id,
              String(utter?.text || ""),
              String(utter?.lang || "vi-VN"),
              Number(utter?.rate) || 1.25
            );
          } catch (_) {
            pendingTts.delete(id);
            utter.onerror?.();
          }
        },
        pause() { try { getBridge()?.ttsPause?.(); } catch (_) {} },
        resume() { try { getBridge()?.ttsResume?.(); } catch (_) {} },
        cancel() {
          for (const id of [...pendingTts.keys()]) {
            if (id.startsWith("tts_")) pendingTts.delete(id);
          }
          try { getBridge()?.ttsStop?.(); } catch (_) {}
        }
      };
      try {
        Object.defineProperty(globalObj, "speechSynthesis", {
          value: fallbackSynth,
          configurable: true
        });
      } catch (_) {}
      if (typeof globalObj.SpeechSynthesisUtterance === "undefined") {
        globalObj.SpeechSynthesisUtterance = function (text) {
          this.text = text;
          this.lang = "vi-VN";
          this.rate = 1.25;
          this.onend = null;
          this.onerror = null;
        };
      }
    }

    // Hide PC horizontal dock bar inside shadowRoot while keeping mobile modals (NV / Errors / Fatal) crisp!
    const origAttachShadow = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      const shadow = origAttachShadow.call(this, init);
      if (this && this.id === "wipe-gemini-dock-host") {
        const mobStyle = document.createElement("style");
        mobStyle.textContent = `
          .dock { display: none !important; }
          .panel, .error-panel, .fatal-banner, .tts-bar {
            position: fixed !important;
            left: 12px !important;
            right: 12px !important;
            bottom: 84px !important;
            width: auto !important;
            max-width: calc(100vw - 24px) !important;
            max-height: 74vh !important;
            z-index: 2147483645 !important;
          }
          .toast {
            position: fixed !important;
            left: 50% !important;
            right: auto !important;
            bottom: 92px !important;
            transform: translateX(-50%) !important;
            max-width: calc(100vw - 32px) !important;
          }
        `;
        queueMicrotask(() => shadow.appendChild(mobStyle));
      }
      return shadow;
    };
  }

  // ============================================================================
  // 7. Native Bottom Sheet Controller API (`window.__wipeAndroidController`)
  // ============================================================================
  function getDock() {
    return globalObj.__wipeActiveDock || null;
  }

  globalObj.__wipeAndroidController = {
    toggleComic(forceEnable) {
      if (typeof forceEnable === "boolean") {
        return runtimeObj.sendMessage({ type: "COMIC_TOGGLE", enable: forceEnable });
      }
      return runtimeObj.sendMessage({ type: "COMIC_TOGGLE" });
    },
    triggerLocalAction(action, value) {
      const d = getDock();
      if (!d || !d._cb) return false;
      switch (action) {
        case "toggleComic": d._cb.onToggleComic?.(); return true;
        case "peek": d._cb.onPeekChange?.(Boolean(value)); return true;
        case "overlayMode":
          d._overlayMode = value;
          d._cb.onOverlayModeChange?.(value);
          d._renderState?.();
          return true;
        case "resume": d._cb.onResumeUntranslated?.(); return true;
        case "scanScreen": d._cb.onScanVisibleScreen?.(); return true;
        case "retryFailed": d._cb.onRetryFailed?.(); return true;
        case "retryCurrent": d._cb.onRetryCurrent?.(); return true;
        case "ttsToggle": d._cb.onTtsToggle?.(); return true;
        case "ttsStop": d._cb.onTtsStop?.(); return true;
        case "ttsPrev": d._cb.onTtsPrev?.(); return true;
        case "ttsNext": d._cb.onTtsNext?.(); return true;
        case "ttsRate":
          d._ttsState.rate = Number(value) || 1.25;
          d._cb.onTtsRateChange?.(d._ttsState.rate);
          d._renderTtsState?.();
          return true;
        case "ttsAudioMode":
          d._ttsState.audioMode = String(value || "vi");
          d._cb.onTtsAudioModeChange?.(d._ttsState.audioMode);
          d._renderTtsState?.();
          return true;
        case "readingDirection":
          d._readingDirection = String(value || "auto");
          d._cb.onReadingDirectionChange?.(d._readingDirection);
          d._renderTtsState?.();
          return true;
        case "cameraAutoFollow":
          d._autoFollow = Boolean(value);
          d._cb.onCameraAutoFollowChange?.(d._autoFollow);
          d._renderTtsState?.();
          return true;
        case "openNv":
          d._setTtsOpen?.(false);
          d._setErrorOpen?.(false);
          d._toggleContextPanel?.();
          return true;
        case "openErrors":
          d._setPanelOpen?.(false);
          d._setTtsOpen?.(false);
          d._setErrorOpen?.(!d._errorOpen);
          return true;
        case "jumpToError":
          d._cb.onJumpToErrorImage?.(value);
          d._setErrorOpen?.(false);
          return true;
        case "retrySingleError":
          d._cb.onRetrySingleImage?.(value);
          return true;
        case "dismissFatal":
          d._cb.onDismissFatalAlert?.();
          return true;
        default:
          return false;
      }
    },
    dispatchToPage(msg) {
      return new Promise((resolve) => {
        dispatchIncomingMessage(msg, { id: EXTENSION_ID }, resolve);
      });
    },
    dispatchPendingCount() {
      return {
        messages: pendingMessages.size,
        captures: pendingCaptures.size,
        http: pendingHttp.size,
        streams: pendingStreams.size,
        ports: openPorts.size
      };
    }
  };
})();
