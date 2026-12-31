import { deriveSeriesId } from "../shared/hash.js";
import { sendMessageSafe, CONTEXT_INVALIDATED_MESSAGE } from "../shared/runtime-bridge.js";
import { BilingualGoogleTtsController } from "../shared/tts-engine.js";
import { ComicVisionEngine } from "./comic-engine.js";
import { FloatingComicDock } from "./floating-dock.js";

/**
 * Pure Comic-Only Content Controller (100% Zero-Footprint until explicitly activated!):
 * - Dedicated strictly to comic image translation and bilingual audio narration.
 * - Creates ZERO DOM elements and attaches ZERO page listeners until the user
 *   actively turns ON "Dịch Ảnh Truyện" on this tab.
 * - Turning Comic Mode OFF removes 100% of DOM nodes, Shadow DOMs, timers, and listeners.
 */
if (!globalThis.__WIPE_GEMINI_INITIALIZED__) {
  globalThis.__WIPE_GEMINI_INITIALIZED__ = true;

  let cachedSettings = null;
  let latestPoolMetrics = null;
  let lastUrl = location.href;
  let comicEnabled = false;
  let altPeekTimer = null;
  let spaTimer = null;
  let spaPollInterval = null;
  let listenersAttached = false;
  let origPushState = null;
  let origReplaceState = null;

  async function getSettings(force = false) {
    if (!force && cachedSettings) return cachedSettings;
    const res = await sendMessageSafe({ type: "GET_SETTINGS" }, { retries: 3, timeoutMs: 12000 });
    if (res?.ok && res.settings) {
      cachedSettings = res.settings;
      if (res.poolMetrics) latestPoolMetrics = res.poolMetrics;
    }
    return cachedSettings || {};
  }

  const tts = new BilingualGoogleTtsController({
    rate: 1.25,
    lang: "vi",
    audioMode: "vi",
    onStateChange: (ttsState) => {
      dock.update({ ttsState });
    }
  });

  function startAudioReading() {
    if (!comicEnabled) return;
    const playlist = comicEngine.buildTtsPlaylist((idx) => tts.jumpTo(idx));
    if (playlist.length === 0) {
      dock.showToast("Chưa có bóng thoại đã dịch để đọc — đợi ô đầu tiên xong nhé!");
      return;
    }
    tts.setPlaylist(playlist, 0);
  }

  function stopAudioReading() {
    tts.stop();
    comicEngine.clearTtsHighlight();
  }

  const dock = new FloatingComicDock({
    onToggleComic: () => toggleComicMode(),
    onPeekChange: (peeking) => {
      comicEngine.setPeeking(peeking);
      dock.update({ peeking });
    },
    onOverlayModeChange: async (mode) => {
      await comicEngine.setOverlayMode(mode);
      await sendMessageSafe({ type: "SAVE_SETTINGS", partial: { overlayMode: mode } }).catch(() => {});
    },
    onRetryCurrent: async () => {
      const ok = await comicEngine.retranslateCurrentVisible();
      dock.showToast(ok ? "Đang dịch lại tấm ảnh hiện tại…" : "Không thấy ảnh truyện trong màn hình");
    },
    onResumeUntranslated: async () => {
      const res = await comicEngine.resumeUntranslatedImages();
      dock.showToast(
        res.queuedCount > 0
          ? `▶ Đang dịch tiếp ${res.queuedCount} ảnh chưa xong (giữ nguyên ${res.skippedDoneCount} ảnh đã xong)…`
          : `Tất cả ${res.skippedDoneCount} ảnh đã dịch xong ✓`
      );
    },
    onScanVisibleScreen: async () => {
      const res = await comicEngine.scanVisibleScreen();
      const total = res.scannedVisibleCount + res.queuedFollowupCount;
      dock.showToast(
        total > 0
          ? `📸 Đang quét nét cao ${res.scannedVisibleCount} ảnh trên màn hình (+${res.queuedFollowupCount} ảnh nối tiếp)…`
          : "Các ảnh đang xem đều đã dịch xong ✓"
      );
    },
    onRetryFailed: () => {
      const count = comicEngine.retryFailedImages({ slowSweep: false });
      dock.showToast(
        count > 0
          ? `Chỉ dịch lại ${count} ảnh lỗi (giữ nguyên ảnh đã xong)…`
          : "Không còn ảnh lỗi nào"
      );
    },
    onJumpToErrorImage: (imgId) => {
      const ok = comicEngine.jumpToImage(imgId);
      if (!ok) dock.showToast("Không tìm thấy vị trí ảnh lỗi trên trang");
    },
    onRetrySingleImage: (imgId) => {
      const ok = comicEngine.retrySingleImage(imgId);
      dock.showToast(ok ? "Đang dịch lại đúng ảnh bị lỗi…" : "Không thể dịch lại ảnh này");
    },
    onOpenOptions: () => {
      sendMessageSafe({ type: "OPEN_OPTIONS" }).catch(() => {});
    },
    onDismissFatalAlert: () => {
      comicEngine.dismissFatalAlert();
    },
    onTtsToggle: () => {
      if (tts.state.playing) tts.togglePlayPause();
      else startAudioReading();
    },
    onTtsStop: () => stopAudioReading(),
    onTtsPrev: () => tts.prev(),
    onTtsNext: () => tts.next(),
    onTtsRateChange: async (rate) => {
      tts.setRate(rate);
      await sendMessageSafe({ type: "SAVE_SETTINGS", partial: { ttsRate: tts.state.rate } }).catch(() => {});
    },
    onTtsAudioModeChange: async (mode) => {
      tts.setAudioMode(mode);
      await sendMessageSafe({ type: "SAVE_SETTINGS", partial: { ttsAudioMode: mode } }).catch(() => {});
    },
    onReadingDirectionChange: async (dir) => {
      comicEngine.setReadingDirection(dir);
      await sendMessageSafe({ type: "SAVE_SETTINGS", partial: { ttsReadingDirection: dir } }).catch(() => {});
      if (tts.state.playing) {
        const updated = comicEngine.buildTtsPlaylist((idx) => tts.jumpTo(idx));
        tts.updatePlaylistKeepPosition(updated);
      }
      dock.showToast(
        dir === "ltr" ? "Hướng đọc Audio: Trái → Phải (T→P)" : dir === "rtl" ? "Hướng đọc Audio: Phải → Trái (P→T)" : "Hướng đọc Audio: Tự động"
      );
    },
    onCameraAutoFollowChange: async (enabled) => {
      comicEngine.setCameraAutoFollow(enabled);
      await sendMessageSafe({ type: "SAVE_SETTINGS", partial: { ttsAutoFollowCamera: enabled } }).catch(() => {});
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
      dock.showToast("Đã lưu hồ sơ xưng hô bộ truyện ✓");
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
        dock.showToast(CONTEXT_INVALIDATED_MESSAGE, 5000);
      }
    },
    {
      onPlaylistChanged: () => {
        if (tts.state.playing) {
          const updated = comicEngine.buildTtsPlaylist((idx) => tts.jumpTo(idx));
          tts.updatePlaylistKeepPosition(updated);
        }
      }
    }
  );

  // Comic-only keyboard & SPA handlers (ONLY attached while comicEnabled === true!)
  const onKeyDown = (e) => {
    if (!comicEnabled) return;
    if (e.altKey && (e.key === "c" || e.key === "C") && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      toggleComicMode(false);
      return;
    }
    if (e.key === "Alt" && !e.repeat) {
      clearTimeout(altPeekTimer);
      altPeekTimer = setTimeout(() => {
        comicEngine.setPeeking(true);
        dock.update({ peeking: true });
      }, 140);
    }
  };

  const onKeyUp = (e) => {
    if (e.key === "Alt") {
      clearTimeout(altPeekTimer);
      if (comicEnabled) {
        comicEngine.setPeeking(false);
        dock.update({ peeking: false });
      }
    }
  };

  const onWindowBlur = () => {
    clearTimeout(altPeekTimer);
    if (comicEnabled) {
      comicEngine.setPeeking(false);
      dock.update({ peeking: false });
    }
  };

  const handleSpaUrlChange = () => {
    if (!comicEnabled || location.href === lastUrl) return;
    lastUrl = location.href;
    stopAudioReading();
    clearTimeout(spaTimer);
    spaTimer = setTimeout(() => {
      if (comicEnabled) {
        comicEngine.resetForSpaNavigation();
      }
    }, 450);
  };

  function attachComicListeners() {
    if (listenersAttached) return;
    listenersAttached = true;
    lastUrl = location.href;
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("popstate", handleSpaUrlChange);
    window.addEventListener("hashchange", handleSpaUrlChange);
    try {
      origPushState = history.pushState;
      origReplaceState = history.replaceState;
      history.pushState = function (...args) {
        const ret = origPushState.apply(this, args);
        handleSpaUrlChange();
        return ret;
      };
      history.replaceState = function (...args) {
        const ret = origReplaceState.apply(this, args);
        handleSpaUrlChange();
        return ret;
      };
    } catch {
      // fallback interval still handles URL change
    }
    spaPollInterval = setInterval(handleSpaUrlChange, 2000);
  }

  function detachComicListeners() {
    if (!listenersAttached) return;
    listenersAttached = false;
    clearTimeout(altPeekTimer);
    clearTimeout(spaTimer);
    clearInterval(spaPollInterval);
    spaPollInterval = null;
    document.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onWindowBlur);
    window.removeEventListener("popstate", handleSpaUrlChange);
    window.removeEventListener("hashchange", handleSpaUrlChange);
    try {
      if (origPushState) history.pushState = origPushState;
      if (origReplaceState) history.replaceState = origReplaceState;
      origPushState = null;
      origReplaceState = null;
    } catch {
      // ignore
    }
  }

  async function toggleComicMode(forceState = null) {
    const next = typeof forceState === "boolean" ? forceState : !comicEnabled;
    comicEnabled = next;
    if (comicEnabled) {
      const s = await getSettings(true);
      tts.setRate(s.ttsRate ?? 1.25);
      tts.setLang(s.targetLang || "vi");
      tts.setAudioMode(s.ttsAudioMode || "vi");
      tts.setCodeSwitch(s.ttsCodeSwitch !== false);
      attachComicListeners();
      await dock.mount(s);
      await comicEngine.start();
      if (latestPoolMetrics) comicEngine.setPoolMetrics(latestPoolMetrics);
      dock.update({
        comicEnabled: true,
        stats: comicEngine.stats,
        ttsState: tts.state,
        autoFollow: s.ttsAutoFollowCamera !== false,
        readingDirection: s.ttsReadingDirection || "auto"
      });
      dock.showToast("Đã bật Dịch Truyện đa Key song song ⚡");
    } else {
      stopAudioReading();
      comicEngine.stop({ removeOverlays: true });
      detachComicListeners();
      dock.destroy();
      try {
        globalThis.AndroidBridge?.cancelAllRequests?.();
      } catch {
        // ignore
      }
    }
  }

  // Live settings sync (lightweight storage listener, zero DOM impact when comicEnabled === false)
  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "local" || !changes.wipe_gemini_settings_v1) return;
    cachedSettings = null;
    if (!comicEnabled) return;
    const s = await getSettings(true);
    tts.setRate(s.ttsRate ?? 1.25);
    tts.setLang(s.targetLang || "vi");
    tts.setAudioMode(s.ttsAudioMode || "vi");
    tts.setCodeSwitch(s.ttsCodeSwitch !== false);
    comicEngine.setCameraAutoFollow(s.ttsAutoFollowCamera !== false);
    comicEngine.setReadingDirection(s.ttsReadingDirection || "auto");
    comicEngine.setFpsHudVisible(Boolean(s.showFpsHud));
    if (latestPoolMetrics) comicEngine.setPoolMetrics(latestPoolMetrics);
    dock.update({
      overlayMode: s.overlayMode,
      autoFollow: s.ttsAutoFollowCamera !== false,
      readingDirection: s.ttsReadingDirection || "auto"
    });
    comicEngine.rerenderAll();
  });

  // Messages from Popup & Context Menu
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
              ttsState: tts.state,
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

          case "COMIC_RETRY_FAILED": {
            const count = comicEngine.retryFailedImages({ slowSweep: false });
            return { ok: true, count };
          }

          case "COMIC_CLEAR_OVERLAYS":
            await toggleComicMode(false);
            return { ok: true };

          case "COMIC_JUMP_TO_PAGE": {
            const ok = comicEngine.jumpToPageIndex(msg.index ?? 0);
            return { ok };
          }

          case "COMIC_EXPORT_SNAPSHOT": {
            const snapshot = comicEngine.exportChapterSnapshot();
            return { ok: snapshot.pageCount > 0, snapshot };
          }

          case "COMIC_RESTORE_SNAPSHOT": {
            const restored = comicEngine.restoreChapterSnapshot(msg.snapshot);
            return { ok: restored > 0, restored };
          }

          case "TTS_TOGGLE":
            if (!comicEnabled) return { ok: false, error: "Hãy bật Dịch Ảnh Truyện trước" };
            if (tts.state.playing) tts.togglePlayPause();
            else startAudioReading();
            return { ok: true, ttsState: tts.state };

          case "TTS_STOP":
            stopAudioReading();
            return { ok: true, ttsState: tts.state };

          case "CONTEXT_TRANSLATE_IMAGE": {
            const s = await getSettings(true);
            await dock.mount(s);
            dock.showToast("Đang dịch tấm ảnh bằng Gemini…");
            const found = await comicEngine.translateSpecificImageUrl(msg.srcUrl);
            if (!found) dock.showToast("Không tìm thấy thẻ ảnh để chèn overlay");
            return { ok: found };
          }

          default:
            return { ok: false, error: `Unknown tab message: ${msg.type}` };
        }
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    })().then(sendResponse);
    return true;
  });
}
