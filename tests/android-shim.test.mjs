/**
 * Node.js unit tests verifying `android-chrome-shim.js` (mocking `window.AndroidBridge`),
 * `scripts/sync-to-android.mjs` outputs, `content-bundle.js` hygiene, and Android project files.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const ANDROID_EXT = path.join(ROOT, "android-app", "app", "src", "main", "assets", "ext");
const SHIM_PATH = path.join(ANDROID_EXT, "android-chrome-shim.js");

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL  ${name}`);
    console.error("      " + (err?.stack || err?.message || err));
    failed++;
  }
}

function createShimSandbox({ isBgHost = false } = {}) {
  const storageMap = new Map();
  const calls = {
    sendMessage: [],
    portConnect: [],
    portPostMessage: [],
    portDisconnect: [],
    captureVisibleTab: [],
    startHttpStream: [],
    cancelHttpStream: [],
    startHttpRequest: [],
    ttsPlayDataUrl: [],
    ttsSpeakFallback: [],
    ttsStop: []
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    Promise,
    JSON,
    Object,
    Array,
    Map,
    Set,
    Math,
    Date,
    Error,
    TypeError,
    RegExp,
    String,
    Number,
    Boolean,
    Uint8Array,
    TextEncoder,
    TextDecoder,
    ReadableStream,
    Blob,
    structuredClone,
    atob: (b64) => Buffer.from(b64, "base64").toString("binary"),
    btoa: (bin) => Buffer.from(bin, "binary").toString("base64"),
    location: {
      href: isBgHost
        ? "https://appassets.androidplatform.net/assets/ext/background-host.html"
        : "https://mangaplus.shueisha.co.jp/viewer/1031227",
      origin: isBgHost
        ? "https://appassets.androidplatform.net"
        : "https://mangaplus.shueisha.co.jp",
      pathname: isBgHost ? "/assets/ext/background-host.html" : "/viewer/1031227"
    },
    Element: function () {},
    document: {
      createElement: () => ({ textContent: "" })
    },
    __WIPE_IS_BG_HOST__: isBgHost,
    AndroidBridge: {
      storageGetAll: () => {
        const obj = {};
        for (const [k, v] of storageMap.entries()) obj[k] = v;
        return JSON.stringify(obj);
      },
      storageSet: (itemsJson) => {
        const obj = JSON.parse(itemsJson);
        for (const [k, v] of Object.entries(obj)) storageMap.set(k, v);
      },
      storageRemove: (keysJson) => {
        for (const k of JSON.parse(keysJson)) storageMap.delete(k);
      },
      storageClear: () => storageMap.clear(),
      sendMessage: (reqId, messageJson, senderUrl) => {
        calls.sendMessage.push({ reqId, message: JSON.parse(messageJson), senderUrl });
      },
      portConnect: (portId, name, senderUrl) => {
        calls.portConnect.push({ portId, name, senderUrl });
      },
      portPostMessage: (portId, payloadJson) => {
        calls.portPostMessage.push({ portId, payload: JSON.parse(payloadJson) });
      },
      portDisconnect: (portId) => {
        calls.portDisconnect.push({ portId });
      },
      captureVisibleTab: (reqId, quality) => {
        calls.captureVisibleTab.push({ reqId, quality });
      },
      startHttpStream: (reqId, url, method, headersJson, body) => {
        calls.startHttpStream.push({ reqId, url, method, headers: JSON.parse(headersJson), body });
      },
      cancelHttpStream: (reqId) => calls.cancelHttpStream.push({ reqId }),
      startHttpRequest: (reqId, url, method, headersJson, body, expectBin, referrer) => {
        calls.startHttpRequest.push({ reqId, url, method, headers: JSON.parse(headersJson), body, expectBin, referrer });
      },
      ttsPlayDataUrl: (playId, base64, rate) => {
        calls.ttsPlayDataUrl.push({ playId, base64, rate });
      },
      ttsSpeakFallback: (id, text, lang, rate) => {
        calls.ttsSpeakFallback.push({ id, text, lang, rate });
      },
      ttsStop: () => calls.ttsStop.push(true),
      ttsPause: () => {},
      ttsResume: () => {}
    }
  };
  sandbox.Element.prototype = { attachShadow: () => ({ appendChild: () => {} }) };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;

  const code = fs.readFileSync(SHIM_PATH, "utf8");
  vm.runInNewContext(code, sandbox, { filename: "android-chrome-shim.js" });
  return { sandbox, calls, storageMap };
}

await test("1. chrome.runtime.getURL maps cleanly to WebViewAssetLoader origin", () => {
  const { sandbox } = createShimSandbox();
  assert.equal(
    sandbox.chrome.runtime.getURL("assets/fonts/baloo2-800-vi.woff2"),
    "https://appassets.androidplatform.net/assets/ext/assets/fonts/baloo2-800-vi.woff2"
  );
  assert.equal(
    sandbox.chrome.runtime.getURL("/src/options/options.html"),
    "https://appassets.androidplatform.net/assets/ext/src/options/options.html"
  );
});

await test("2. chrome.storage.local persists via AndroidBridge & fires onChanged", async () => {
  const { sandbox } = createShimSandbox();
  const seenChanges = [];
  sandbox.chrome.storage.onChanged.addListener((changes, area) => {
    seenChanges.push({ changes, area });
  });

  await sandbox.chrome.storage.local.set({ wipe_gemini_settings_v1: { model: "gemini-3.5-flash-lite", apiKeys: ["k1"] } });
  const got = await sandbox.chrome.storage.local.get("wipe_gemini_settings_v1");
  assert.equal(got.wipe_gemini_settings_v1.model, "gemini-3.5-flash-lite");
  assert.equal(seenChanges.length, 1);
  assert.equal(seenChanges[0].area, "local");
  assert.equal(seenChanges[0].changes.wipe_gemini_settings_v1.newValue.apiKeys[0], "k1");

  await sandbox.chrome.storage.local.remove("wipe_gemini_settings_v1");
  const after = await sandbox.chrome.storage.local.get("wipe_gemini_settings_v1");
  assert.equal(after.wipe_gemini_settings_v1, undefined);

  await sandbox.chrome.storage.local.set({ a: 1, b: 2 });
  await sandbox.chrome.storage.local.clear();
  const cleared = await sandbox.chrome.storage.local.get(null);
  assert.deepEqual(cleared, {});
});

await test("3. chrome.runtime.sendMessage resolves via __androidBridgeOnMessageResult", async () => {
  const { sandbox, calls } = createShimSandbox();
  const p = sandbox.chrome.runtime.sendMessage({ type: "PING", ts: 123 });
  assert.equal(calls.sendMessage.length, 1);
  const { reqId, message } = calls.sendMessage[0];
  assert.equal(message.type, "PING");

  sandbox.__androidBridgeOnMessageResult(reqId, JSON.stringify({ ok: true, activeJobs: 0 }), "");
  const res = await p;
  assert.deepEqual(res, { ok: true, activeJobs: 0 });
});

await test("4. chrome.runtime.connect streams BUBBLE_ITEM chunks & DONE in real time", () => {
  const { sandbox, calls } = createShimSandbox();
  const received = [];
  let disconnected = false;

  const port = sandbox.chrome.runtime.connect({ name: "wipe-comic-stream" });
  port.onMessage.addListener((m) => received.push(m));
  port.onDisconnect.addListener(() => { disconnected = true; });
  port.postMessage({ type: "STREAM_COMIC_SLICE", imgId: "img_1" });

  assert.equal(calls.portConnect.length, 1);
  assert.equal(calls.portPostMessage.length, 1);
  const portId = calls.portConnect[0].portId;

  sandbox.__androidBridgeOnPortMessage(portId, JSON.stringify({ type: "BUBBLE_ITEM", imgId: "img_1", item: { t: "Xin chào!" } }));
  sandbox.__androidBridgeOnPortMessage(portId, JSON.stringify({ type: "BUBBLE_ITEM", imgId: "img_1", item: { t: "Đi thôi!" } }));
  sandbox.__androidBridgeOnPortMessage(portId, JSON.stringify({ type: "DONE", imgId: "img_1", blocks: [{}, {}] }));

  assert.equal(received.length, 3);
  assert.equal(received[0].item.t, "Xin chào!");
  assert.equal(received[1].item.t, "Đi thôi!");
  assert.equal(received[2].type, "DONE");

  port.disconnect();
  assert.equal(disconnected, true);
  assert.equal(calls.portDisconnect.length, 1);
});

await test("5. chrome.tabs.captureVisibleTab returns JPEG base64 from Kotlin bridge", async () => {
  const { sandbox, calls } = createShimSandbox();
  const capPromise = sandbox.chrome.tabs.captureVisibleTab(null, { format: "jpeg", quality: 92 });
  assert.equal(calls.captureVisibleTab.length, 1);
  assert.equal(calls.captureVisibleTab[0].quality, 92);

  sandbox.__androidBridgeOnCaptureResult(
    calls.captureVisibleTab[0].reqId,
    "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    ""
  );
  const dataUrl = await capPromise;
  assert.ok(dataUrl.startsWith("data:image/jpeg;base64,"));
});

await test("6. Background Host fetch() intercepts SSE :streamGenerateContent into ReadableStream", async () => {
  const { sandbox, calls } = createShimSandbox({ isBgHost: true });
  const fetchPromise = sandbox.fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse",
    { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" }, body: "{}" }
  );
  assert.equal(calls.startHttpStream.length, 1);
  const reqId = calls.startHttpStream[0].reqId;

  sandbox.__androidBridgeOnStreamStart(reqId, 200, JSON.stringify({ "content-type": "text/event-stream" }));
  const resp = await fetchPromise;
  assert.equal(resp.ok, true);
  assert.equal(resp.status, 200);

  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  sandbox.__androidBridgeOnStreamChunk(reqId, 'data: {"t":"Ô 1"}\n\n', false, "");
  sandbox.__androidBridgeOnStreamChunk(reqId, 'data: {"t":"Ô 2"}\n\n', true, "");

  const c1 = await reader.read();
  const c2 = await reader.read();
  const c3 = await reader.read();
  assert.ok(dec.decode(c1.value).includes("Ô 1"));
  assert.ok(dec.decode(c2.value).includes("Ô 2"));
  assert.equal(c3.done, true);
});

await test("7. Reader Audio & speechSynthesis fallback route to NativeAudioEngine", async () => {
  const { sandbox, calls } = createShimSandbox({ isBgHost: false });
  const aud = new sandbox.Audio("data:audio/mpeg;base64,//uQxAAAAANIAAAAAExBTUU=");
  aud.playbackRate = 2.0;
  let ended = false;
  aud.onended = () => { ended = true; };
  await aud.play();
  assert.equal(calls.ttsPlayDataUrl.length, 1);
  assert.equal(calls.ttsPlayDataUrl[0].rate, 2.0);
  sandbox.__androidBridgeOnTtsEvent(calls.ttsPlayDataUrl[0].playId, "ended");
  assert.equal(ended, true);

  let utterEnded = false;
  const u = new sandbox.SpeechSynthesisUtterance("Xin chào");
  u.lang = "vi-VN";
  u.rate = 1.5;
  u.onend = () => { utterEnded = true; };
  sandbox.speechSynthesis.speak(u);
  assert.equal(calls.ttsSpeakFallback.length, 1);
  sandbox.__androidBridgeOnTtsEvent(calls.ttsSpeakFallback[0].id, "ended");
  assert.equal(utterEnded, true);
});

await test("8. Synced assets, content-bundle.js, mobile CSS, and Android scaffold hygiene", () => {
  const requiredAssets = [
    "manifest.json",
    "android-chrome-shim.js",
    "background-host.html",
    "mobile-overrides.css",
    "mobile-options-addon.js",
    "content-bundle.js",
    "src/background/service-worker.js",
    "src/options/options.html",
    "src/shared/apiKeyPool.js",
    "src/shared/errorDiagnostics.js",
    "src/shared/colorContrastEngine.js",
    "src/shared/tts-engine.js",
    "assets/fonts/baloo2-800-vi.woff2",
    "assets/fonts/nunito-700-vi.woff2",
    "icons/icon128.png"
  ];
  for (const rel of requiredAssets) {
    assert.ok(fs.existsSync(path.join(ANDROID_EXT, rel)), `Missing synced asset: ${rel}`);
  }

  // Zero TODOs or leaked Gemini API keys across android-app source & CI/CD scripts
  const scanDirs = [
    path.join(ROOT, "android-app", "app", "src", "main", "java"),
    path.join(ROOT, "android-app", "app", "src", "main", "res"),
    path.join(ROOT, ".github", "workflows")
  ];
  const walk = (d) =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(d, e.name);
      return e.isDirectory() ? walk(p) : [p];
    });
  for (const dir of scanDirs) {
    for (const file of walk(dir)) {
      const txt = fs.readFileSync(file, "utf8");
      assert.ok(!/\/\/\s*TODO\b/i.test(txt), `Found TODO in ${file}`);
      assert.ok(!/(AIza[0-9A-Za-z_-]{20,}|AQ\.[0-9A-Za-z_-]{18,})/.test(txt), `Possible leaked key in ${file}`);
    }
  }
});

console.log(`\nAndroid Shim Test Summary: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
