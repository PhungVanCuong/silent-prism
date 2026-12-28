(function () {
  if (globalThis.__WIPE_GEMINI_LOADED__) return;
  globalThis.__WIPE_GEMINI_LOADED__ = true;
  import(chrome.runtime.getURL("src/content/content-main.js")).catch((err) => {
    globalThis.__WIPE_GEMINI_LOADED__ = false;
    console.warn("[Wipe Gemini] Failed to load ES module content script:", err);
  });
})();
