import { matchesDomainRule, deriveSeriesId } from "../shared/hash.js";
import { sendMessageSafe, CONTEXT_INVALIDATED_MESSAGE } from "../shared/runtime-bridge.js";
import { ComicVisionEngine } from "./comic-engine.js";
import { UniversalDomEngine } from "./dom-engine.js";
import { FloatingComicDock } from "./floating-dock.js";
import { QuickTools } from "./quick-tools.js";

if (!globalThis.__WIPE_GEMINI_INITIALIZED__) {
  globalThis.__WIPE_GEMINI_INITIALIZED__ = true;

  let cachedSettings = null;
  let lastUrl = location.href;
  let comicEnabled = false;
  let altPeekTimer = null;

  async function getSettings(force = false) {
    if (!force && cachedSettings) return cachedSettings;
    const res = await sendMessageSafe({ type: "GET_SETTINGS" }, { retries: 3, timeoutMs: 12000 });
    if (res?.ok && res.settings) {
      cachedSettings = res.settings;
    }
    return cachedSettings || {};
  }

  const quickTools = new QuickTools(() => getSettings());
  const domEngine = new UniversalDomEngine(() => getSettings());

  const dock = new FloatingComicDock({
    onToggleComic: () => toggleComicMode(),
    onPeekChange: (peeking) => {
      comicEngine.setPeeking(peeking);
      dock.update({ peeking });
    },
    onOverlayModeChange: async (mode) => {
      await comicEngine.setOverlayMode(mode);
      await sendMessageSafe({ type: "SAVE_SETTINGS", partial: { overlayMode: mode } });
    },
    onRetryCurrent: async () => {
      const ok = await comicEngine.retranslateCurrentVisible();
      quickTools.showToast(ok ? "Đang dịch lại tấm ảnh hiện tại…" : "Không thấy ảnh truyện trong màn hình");
    },
    onRetryFailed: () => {
      const count = comicEngine.retryFailedImages({ slowSweep: false });
      quickTools.showToast(count > 0 ? `Đang dịch tiếp ${count} ảnh lỗi…` : "Không còn ảnh lỗi nào");
    },
    onLoadSeriesContext: async () => {
      const settings = await getSettings(true);
      const seriesId = deriveSeriesId(location.href);
      return {
        seriesId,
        profile: settings.seriesProfiles?.[seriesId] || { title: "", notes: "", characters: [] }
      };
    },
    onSaveSeriesContext: async (seriesId, profile) => {
      const res = await sendMessageSafe({
        type: "UPSERT_SERIES_PROFILE",
        seriesId,
        profile
      });
      if (res?.ok && res.settings) cachedSettings = res.settings;
      quickTools.showToast("Đã lưu hồ sơ xưng hô bộ truyện ✓");
    },
    onDockPrefs: async (partial) => {
      await sendMessageSafe({ type: "SAVE_SETTINGS", partial }).catch(() => {});
    }
  });

  let warnedInvalidated = false;
  const comicEngine = new ComicVisionEngine(
    () => getSettings(),
    (stats) => {
      dock.update({ comicEnabled, stats });
      if (stats.contextInvalidated && !warnedInvalidated) {
        warnedInvalidated = true;
        quickTools.showToast(CONTEXT_INVALIDATED_MESSAGE, 5000);
      }
    }
  );

  async function toggleComicMode(forceState = null) {
    const next = typeof forceState === "boolean" ? forceState : !comicEnabled;
    comicEnabled = next;
    if (comicEnabled) {
      const s = await getSettings(true);
      await dock.mount(s);
      await comicEngine.start();
      quickTools.showToast("Đã bật Dịch Truyện — ⚡ Streaming toàn chương");
    } else {
      comicEngine.stop({ removeOverlays: true });
      quickTools.showToast("Đã tắt lớp dịch ảnh truyện");
    }
    dock.update({ comicEnabled, stats: comicEngine.stats });
  }

  // Listen to storage changes so Options updates take effect live
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "local" || !changes.wipe_gemini_settings_v1) return;
    cachedSettings = null;
    const s = await getSettings(true);
    domEngine.refreshStyles(s);
    if (comicEnabled) {
      dock.update({ overlayMode: s.overlayMode });
      comicEngine.rerenderAll();
    }
  });

  // Global keyboard shortcuts: Alt+C toggle comic, Hold Alt peek original, Alt+Q input translate
  document.addEventListener("keydown", (e) => {
    if (e.altKey && (e.key === "c" || e.key === "C") && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      toggleComicMode();
      return;
    }
    if (e.altKey && (e.key === "q" || e.key === "Q") && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      quickTools.translateActiveInput();
      return;
    }
    if (e.key === "Alt" && comicEnabled && !e.repeat) {
      // Short grace period so Alt+C / Alt+Q combos don't flash overlay
      clearTimeout(altPeekTimer);
      altPeekTimer = setTimeout(() => {
        comicEngine.setPeeking(true);
        dock.update({ peeking: true });
      }, 140);
    }
  });

  document.addEventListener("keyup", (e) => {
    if (e.key === "Alt") {
      clearTimeout(altPeekTimer);
      if (comicEnabled) {
        comicEngine.setPeeking(false);
        dock.update({ peeking: false });
      }
    }
  });

  window.addEventListener("blur", () => {
    clearTimeout(altPeekTimer);
    if (comicEnabled) {
      comicEngine.setPeeking(false);
      dock.update({ peeking: false });
    }
  });

  // SPA navigation detector (MangaDex, Webtoons, X, Reddit...)
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      if (comicEnabled) {
        comicEngine.resetForSpaNavigation();
      }
      if (domEngine.enabled) {
        domEngine.restore();
        domEngine.start();
      }
    }
  }, 800);

  // Runtime messages from Popup / Service Worker / Context Menus
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg?.type) return false;
    (async () => {
      try {
        switch (msg.type) {
          case "GET_TAB_STATE":
            return {
              ok: true,
              comicEnabled,
              comicStats: comicEngine.stats,
              webEnabled: domEngine.enabled,
              seriesId: deriveSeriesId(location.href),
              url: location.href
            };

          case "COMIC_TOGGLE":
            await toggleComicMode(typeof msg.enable === "boolean" ? msg.enable : null);
            return { ok: true, comicEnabled, comicStats: comicEngine.stats };

          case "COMIC_SET_OVERLAY_MODE": {
            await comicEngine.setOverlayMode(msg.mode);
            dock.update({ overlayMode: msg.mode });
            return { ok: true };
          }

          case "COMIC_RETRY_CURRENT": {
            const ok = await comicEngine.retranslateCurrentVisible();
            return { ok };
          }

          case "COMIC_CLEAR_OVERLAYS":
            await toggleComicMode(false);
            return { ok: true };

          case "WEB_TRANSLATE_START":
            await domEngine.start(msg.displayMode || null);
            quickTools.showToast("Đang dịch trang web (lướt tới đâu dịch tới đó)");
            return { ok: true, webEnabled: true };

          case "WEB_TRANSLATE_RESTORE":
            domEngine.restore();
            quickTools.showToast("Đã khôi phục trang web gốc");
            return { ok: true, webEnabled: false };

          case "WEB_SET_DISPLAY_MODE":
            domEngine.setDisplayMode(msg.displayMode);
            return { ok: true };

          case "CONTEXT_TRANSLATE_IMAGE": {
            const s = await getSettings(true);
            await dock.mount(s);
            quickTools.showToast("Đang dịch tấm ảnh bằng Gemini…");
            const found = await comicEngine.translateSpecificImageUrl(msg.srcUrl);
            if (!found) quickTools.showToast("Không tìm thấy thẻ ảnh để chèn overlay");
            return { ok: found };
          }

          case "CONTEXT_TRANSLATE_SELECTION":
            quickTools.openSelectionCard(msg.text, window.innerWidth / 2 - 170, window.innerHeight / 3);
            return { ok: true };

          default:
            return { ok: false, error: `Unknown tab message: ${msg.type}` };
        }
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    })().then(sendResponse);
    return true;
  });

  // Boot sequence respecting blacklist / whitelist
  (async () => {
    const settings = await getSettings(true);
    const host = location.hostname;
    if (matchesDomainRule(host, settings.blacklist)) return;

    quickTools.mount();

    if (matchesDomainRule(host, settings.whitelistComic)) {
      await toggleComicMode(true);
    }
    if (matchesDomainRule(host, settings.whitelistWeb)) {
      await domEngine.start(settings.webDisplayMode || "bilingual");
    }
  })();
}
