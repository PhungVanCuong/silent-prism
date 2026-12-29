import {
  APP_VERSION,
  LANGUAGES,
  TARGET_LANGUAGES,
  COMIC_STYLE_PRESETS,
  TTS_AUDIO_MODES,
  SUPPORTED_PLATFORMS,
  AI_STUDIO_API_KEYS_URL,
  AI_STUDIO_LINK_LABEL,
  getEffectiveModel
} from "../shared/constants.js";
import { deriveSeriesId } from "../shared/hash.js";
import { sendMessageSafe } from "../shared/runtime-bridge.js";
import { loadSettings } from "../shared/storage.js";

let settings = null;
let activeTab = null;
let pollTimer = null;

const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.hidden = true;
  }, 1900);
}

function applyTheme(theme) {
  const mode = theme === "light" ? "light" : "dark";
  const root = document.documentElement;
  root.setAttribute("data-theme", mode);
  if (root.style) {
    root.style.colorScheme = mode;
    root.style.backgroundColor = mode === "light" ? "#eceff4" : "#121821";
  }
  try {
    localStorage.setItem("wipe_ui_theme", mode);
  } catch {
    // ignore
  }
}

function populateSelect(selectEl, items, selectedValue, labelFn, valueFn) {
  selectEl.textContent = "";
  for (const item of items) {
    const opt = document.createElement("option");
    opt.value = valueFn(item);
    opt.textContent = labelFn(item);
    if (opt.value === selectedValue) opt.selected = true;
    selectEl.appendChild(opt);
  }
}

function renderTargetLanguages(query = "") {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? TARGET_LANGUAGES.filter(
        (l) =>
          l.name.toLowerCase().includes(q) ||
          l.native.toLowerCase().includes(q) ||
          l.code.toLowerCase().includes(q)
      )
    : TARGET_LANGUAGES;

  const list = filtered.length > 0 ? filtered : TARGET_LANGUAGES;
  populateSelect(
    $("sel-target"),
    list,
    settings.targetLang,
    (l) => `${l.name} — ${l.native}`,
    (l) => l.code
  );
}

function renderPlatforms(query = "") {
  const q = query.trim().toLowerCase();
  const grid = $("platform-grid");
  grid.textContent = "";
  const items = q
    ? SUPPORTED_PLATFORMS.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.tag.toLowerCase().includes(q)
      )
    : SUPPORTED_PLATFORMS;

  for (const p of items) {
    const a = document.createElement("a");
    a.className = "platform-card";
    a.href = p.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";

    const strong = document.createElement("strong");
    strong.textContent = p.name;

    const tagRow = document.createElement("div");
    tagRow.className = "platform-tags";
    const parts = String(p.tag || "")
      .split("·")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const t of parts) {
      const pill = document.createElement("span");
      pill.className = "ptag";
      pill.textContent = t;
      tagRow.appendChild(pill);
    }

    a.append(strong, tagRow);
    grid.appendChild(a);
  }
}

function appendCharRow(name = "", pronoun = "") {
  const row = document.createElement("div");
  row.className = "char-row";
  const inName = document.createElement("input");
  inName.placeholder = "Tên NV";
  inName.value = name;
  const inPro = document.createElement("input");
  inPro.placeholder = "ta/ngươi, anh/em…";
  inPro.value = pronoun;
  const del = document.createElement("button");
  del.className = "del-btn";
  del.type = "button";
  del.textContent = "×";
  del.addEventListener("click", () => row.remove());
  row.append(inName, inPro, del);
  $("series-chars").appendChild(row);
}

function loadSeriesProfileUI(seriesId) {
  $("series-id").value = seriesId;
  const profile = settings.seriesProfiles?.[seriesId] || { title: "", notes: "", characters: [] };
  $("series-title").value = profile.title || "";
  $("series-notes").value = profile.notes || "";
  $("series-chars").textContent = "";
  const chars = profile.characters || [];
  if (chars.length === 0) appendCharRow("", "");
  else chars.forEach((c) => appendCharRow(c.name, c.pronoun));
}

function isInjectableUrl(url) {
  return Boolean(url && /^https?:\/\//i.test(url) && !/^https:\/\/chromewebstore\.google\.com/i.test(url));
}

/**
 * Zero-Footprint tab messaging:
 * Only injects `src/content/loader.js` when `injectIfMissing === true` (i.e., the user
 * explicitly clicked "Dịch Ảnh Truyện"!). Passive `GET_TAB_STATE` NEVER injects scripts!
 */
async function sendToActiveTab(message, { injectIfMissing = false } = {}) {
  if (!activeTab?.id || !isInjectableUrl(activeTab.url)) return null;
  try {
    return await chrome.tabs.sendMessage(activeTab.id, message);
  } catch {
    if (!injectIfMissing) return null;
    try {
      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        files: ["src/content/loader.js"]
      });
      await new Promise((r) => setTimeout(r, 170));
      return await chrome.tabs.sendMessage(activeTab.id, message);
    } catch {
      return null;
    }
  }
}

async function refreshTabState() {
  if (!activeTab?.url || !isInjectableUrl(activeTab.url)) {
    $("toggle-comic").checked = false;
    $("btn-comic-retry-failed").hidden = true;
    $("comic-progress").textContent = "Mở trang truyện (hoặc chọn 16 nền tảng) để bắt đầu dịch";
    $("tts-status").textContent = "Đọc 1.0x–3.0x · Khung vàng + Camera lia mượt 60fps";
    $("btn-tts-quick").classList.remove("active");
    $("btn-tts-quick").textContent = "🔊 Nghe";
    return;
  }

  // Passive check: NEVER injects script onto untouched web pages!
  const res = await sendToActiveTab({ type: "GET_TAB_STATE" }, { injectIfMissing: false });
  if (!res?.ok) {
    $("toggle-comic").checked = false;
    $("btn-comic-retry-failed").hidden = true;
    $("comic-progress").textContent = "Ngủ 100% (Zero-Footprint) · bấm bật để dịch từ trên xuống dưới";
    $("tts-status").textContent = "Đọc 1.0x–3.0x · Khung vàng + Camera lia mượt 60fps";
    $("btn-tts-quick").classList.remove("active");
    $("btn-tts-quick").textContent = "🔊 Nghe";
    return;
  }

  $("toggle-comic").checked = Boolean(res.comicEnabled);
  const st = res.comicStats || { total: 0, completed: 0, translated: 0, loading: 0, failed: 0 };
  const completed = st.completed ?? st.translated ?? 0;
  const failed = st.failed ?? st.errors ?? 0;

  const retryFailedBtn = $("btn-comic-retry-failed");
  if (res.comicEnabled && failed > 0) {
    retryFailedBtn.hidden = false;
    retryFailedBtn.textContent = `↻ Dịch nốt ${failed} ảnh lỗi`;
  } else {
    retryFailedBtn.hidden = true;
  }

  if (!res.comicEnabled) {
    $("comic-progress").textContent = "Ngủ 100% (Zero-Footprint) · bấm bật để dịch từ trên xuống dưới";
  } else if (st.total > 0 && completed >= st.total && st.loading === 0 && failed === 0) {
    $("comic-progress").textContent = `✓ Đã dịch xong ${completed}/${st.total} ảnh`;
  } else if (st.loading > 0) {
    $("comic-progress").textContent = `Đã dịch ${completed}/${st.total} ảnh • ⚡ Tuần tự Stream`;
  } else {
    $("comic-progress").textContent =
      failed > 0
        ? `Đã dịch ${completed}/${st.total} ảnh (${failed} lỗi)`
        : `Đã dịch ${completed}/${st.total} ảnh`;
  }

  const ttsBtn = $("btn-tts-quick");
  if (res.ttsState?.playing) {
    ttsBtn.classList.add("active");
    ttsBtn.textContent = res.ttsState.paused
      ? `▶ Tiếp (${res.ttsState.rate}x)`
      : `⏸ Đọc (${res.ttsState.rate}x)`;
    $("tts-status").textContent = `Đang đọc câu ${Math.max(1, res.ttsState.index + 1)}/${res.ttsState.total} · ${res.ttsState.rate}x`;
  } else {
    ttsBtn.classList.remove("active");
    ttsBtn.textContent = "🔊 Nghe";
    $("tts-status").textContent = "Đọc 1.0x–3.0x · Khung vàng + Camera lia mượt 60fps";
  }
}

async function savePartial(partial) {
  const res = await sendMessageSafe({ type: "SAVE_SETTINGS", partial });
  if (res?.ok) {
    settings = res.settings;
    updateStatusHeader(res.keyPoolStatus, res.poolMetrics);
  }
}

function updateStatusHeader(keyPoolStatus = [], poolMetrics = null) {
  const universalEnabled = (settings.universalKeys || []).filter((k) => k && k.enabled !== false && (k.apiKey || k.providerId === "ollama"));
  const legacyCount = (settings.apiKeys || []).filter(Boolean).length;
  const count = Math.max(universalEnabled.length, legacyCount);
  const avail = poolMetrics?.healthyCount ?? keyPoolStatus.filter((k) => k.available).length;
  const provCount = poolMetrics?.providerCount || new Set(universalEnabled.map((k) => k.providerId)).size || 1;
  const conc = poolMetrics?.totalConcurrency || Math.max(2, count * 2);
  const model = getEffectiveModel(settings);
  const banner = $("key-banner");
  const dot = $("status-dot");
  const statusText = $("status-text");

  if (count === 0) {
    banner.hidden = false;
    dot.classList.remove("ok");
    statusText.textContent = "";
    const link = document.createElement("a");
    link.href = AI_STUDIO_API_KEYS_URL;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = AI_STUDIO_LINK_LABEL;
    statusText.appendChild(link);
  } else {
    banner.hidden = true;
    dot.classList.add("ok");
    statusText.textContent =
      provCount > 1
        ? `⚡ ${avail || count}/${count} Key (${provCount} hãng AI) · ${conc} luồng song song`
        : `${avail || count}/${count} Key sẵn sàng · ${universalEnabled[0]?.shortName || "Gemini"} (${universalEnabled[0]?.model || model})`;
  }
}

function syncSegmentButtons() {
  document.querySelectorAll("#overlay-mode-row .seg").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === (settings.overlayMode || "auto"));
  });
}

function syncQuickGuideVisibility() {
  const show = settings.showQuickGuide !== false;
  $("quick-guide-body").hidden = !show;
  $("btn-toggle-guide").textContent = show ? "Ẩn" : "Hiện";
}

async function refreshAdblockStatus() {
  const res = await sendMessageSafe({ type: "ADBLOCK_GET_STATUS", url: activeTab?.url || "" }).catch(() => null);
  if (!res?.ok) return;
  const toggle = $("toggle-adblock");
  const wlBtn = $("btn-adblock-whitelist");
  const badge = $("adblock-count-badge");
  const txt = $("adblock-status-text");
  if (toggle) toggle.checked = Boolean(res.enabled);
  if (badge) badge.textContent = `🛡 ${res.blockedCount || 0} đã chặn`;
  if (wlBtn) {
    wlBtn.disabled = !res.host;
    wlBtn.textContent = res.whitelisted
      ? `Bật lại cho ${res.host}`
      : res.host
        ? `Tạm tắt cho ${res.host}`
        : "Tạm tắt cho trang này";
  }
  if (txt) {
    txt.textContent = !res.enabled
      ? "Đang tắt chặn quảng cáo toàn cục"
      : res.whitelisted
        ? `Đang tạm tắt cho ${res.host} (Whitelist)`
        : "Đang bật chặn banner, pop-under & quảng cáo cá cược";
  }
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;

  // Instant local-first load (<3ms) so Popup NEVER hangs on cold SW wake
  settings = await loadSettings().catch(() => null);
  let res = null;
  if (!settings) {
    res = await sendMessageSafe({ type: "GET_SETTINGS" }, { retries: 1, timeoutMs: 4000 }).catch(() => null);
    settings = res?.settings || {};
  } else {
    // Non-blocking refresh of live pool status from SW
    sendMessageSafe({ type: "GET_SETTINGS" }, { retries: 0, timeoutMs: 3000 })
      .then((sw) => {
        if (sw?.ok) updateStatusHeader(sw.keyPoolStatus, sw.poolMetrics);
      })
      .catch(() => {});
  }
  const verBadge = document.querySelector(".badge-byok");
  if (verBadge && APP_VERSION) verBadge.textContent = `v${APP_VERSION} • FREE BYOK`;
  applyTheme(settings.theme);
  updateStatusHeader(res?.keyPoolStatus || [], res?.poolMetrics || null);

  populateSelect($("sel-source"), LANGUAGES, settings.sourceLang, (l) => l.name, (l) => l.code);
  renderTargetLanguages("");
  populateSelect(
    $("sel-comic-style"),
    COMIC_STYLE_PRESETS,
    settings.comicStyle,
    (p) => p.label,
    (p) => p.id
  );
  populateSelect(
    $("sel-tts-mode"),
    TTS_AUDIO_MODES,
    settings.ttsAudioMode || "vi",
    (m) => m.label,
    (m) => m.id
  );
  syncSegmentButtons();
  syncQuickGuideVisibility();
  renderPlatforms("");

  const seriesId = isInjectableUrl(activeTab?.url)
    ? deriveSeriesId(activeTab.url)
    : "default/series";
  loadSeriesProfileUI(seriesId);

  await refreshTabState();
  await refreshAdblockStatus();
  pollTimer = setInterval(refreshTabState, 1200);
  window.addEventListener("unload", () => clearInterval(pollTimer));

  $("btn-options").addEventListener("click", () => chrome.runtime.openOptionsPage());
  $("btn-add-key").addEventListener("click", () => chrome.runtime.openOptionsPage());
  $("btn-theme").addEventListener("click", async () => {
    const next = settings.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    await savePartial({ theme: next });
  });

  $("btn-toggle-guide").addEventListener("click", async () => {
    const next = !(settings.showQuickGuide !== false);
    settings.showQuickGuide = next;
    syncQuickGuideVisibility();
    await savePartial({ showQuickGuide: next });
  });

  document.querySelectorAll(".tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
      tabBtn.classList.add("active");
      $(`tab-${tabBtn.dataset.tab}`).classList.add("active");
    });
  });

  $("toggle-adblock")?.addEventListener("change", async (e) => {
    const res = await sendMessageSafe({ type: "ADBLOCK_TOGGLE", enable: e.target.checked });
    if (res?.ok) {
      showToast(res.enabled ? "🛡 Đã bật Chặn quảng cáo kiểu Cốc Cốc" : "Đã tạm tắt Chặn quảng cáo");
      refreshAdblockStatus();
    }
  });

  $("btn-adblock-whitelist")?.addEventListener("click", async () => {
    if (!activeTab?.url) return;
    const res = await sendMessageSafe({ type: "ADBLOCK_TOGGLE_WHITELIST", url: activeTab.url });
    if (res?.ok) {
      showToast(res.whitelisted ? `Đã thêm ${res.host} vào Whitelist` : `Đã bật lại chặn QC trên ${res.host}`);
      refreshAdblockStatus();
    }
  });

  $("btn-adblock-picker")?.addEventListener("click", async () => {
    if (!activeTab?.id || !isInjectableUrl(activeTab.url)) {
      showToast("Hãy mở trang web cần chọn chặn quảng cáo");
      return;
    }
    try {
      await chrome.tabs.sendMessage(activeTab.id, { type: "ADBLOCK_START_PICKER" });
      window.close();
    } catch {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: activeTab.id },
          files: ["src/content/adblock-content.js"]
        });
        await new Promise((r) => setTimeout(r, 120));
        await chrome.tabs.sendMessage(activeTab.id, { type: "ADBLOCK_START_PICKER" });
        window.close();
      } catch {
        showToast("Không mở được bộ chọn chặn trên trang này");
      }
    }
  });

  $("toggle-comic").addEventListener("change", async (e) => {
    const enable = e.target.checked;
    const r = await sendToActiveTab(
      { type: "COMIC_TOGGLE", enable },
      { injectIfMissing: enable }
    );
    if (!r?.ok && enable) {
      e.target.checked = false;
      showToast("Hãy mở trang web truyện (chọn ở tab Nền tảng) trước");
      return;
    }
    showToast(enable ? "Đã bật Dịch Ảnh Truyện tuần tự ⚡" : "Đã tắt sạch Dịch Ảnh Truyện");
    refreshTabState();
  });

  document.querySelectorAll("#overlay-mode-row .seg").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = btn.dataset.mode;
      await savePartial({ overlayMode: mode });
      syncSegmentButtons();
      await sendToActiveTab({ type: "COMIC_SET_OVERLAY_MODE", mode }, { injectIfMissing: false });
    });
  });

  $("btn-comic-retry").addEventListener("click", async () => {
    const r = await sendToActiveTab({ type: "COMIC_RETRY_CURRENT" }, { injectIfMissing: false });
    showToast(r?.ok ? "Đang dịch lại ảnh hiện tại…" : "Hãy bật Dịch Ảnh Truyện trước");
  });

  $("btn-comic-retry-failed").addEventListener("click", async () => {
    const r = await sendToActiveTab({ type: "COMIC_RETRY_FAILED" }, { injectIfMissing: false });
    showToast(r?.count > 0 ? `Đang dịch bù ${r.count} ảnh lỗi…` : "Không còn ảnh lỗi");
    refreshTabState();
  });

  $("btn-comic-clear").addEventListener("click", async () => {
    await sendToActiveTab({ type: "COMIC_CLEAR_OVERLAYS" }, { injectIfMissing: false });
    $("toggle-comic").checked = false;
    refreshTabState();
  });

  $("sel-tts-mode").addEventListener("change", (e) => savePartial({ ttsAudioMode: e.target.value }));
  $("btn-tts-quick").addEventListener("click", async () => {
    const r = await sendToActiveTab({ type: "TTS_TOGGLE" }, { injectIfMissing: false });
    if (!r?.ok) {
      showToast("Hãy bật Dịch Ảnh Truyện trên trang này trước");
      return;
    }
    refreshTabState();
  });
  $("btn-tts-stop").addEventListener("click", async () => {
    await sendToActiveTab({ type: "TTS_STOP" }, { injectIfMissing: false });
    refreshTabState();
  });

  $("lang-search").addEventListener("input", (e) => renderTargetLanguages(e.target.value));
  $("sel-source").addEventListener("change", (e) => savePartial({ sourceLang: e.target.value }));
  $("sel-target").addEventListener("change", (e) => savePartial({ targetLang: e.target.value }));
  $("sel-comic-style").addEventListener("change", (e) => savePartial({ comicStyle: e.target.value }));

  $("platform-search").addEventListener("input", (e) => renderPlatforms(e.target.value));
  $("btn-add-char").addEventListener("click", () => appendCharRow("", ""));
  $("btn-save-series").addEventListener("click", async () => {
    const id = $("series-id").value.trim();
    const title = $("series-title").value.trim();
    const notes = $("series-notes").value.trim();
    const characters = [...document.querySelectorAll("#series-chars .char-row")]
      .map((row) => {
        const ins = row.querySelectorAll("input");
        return { name: ins[0].value.trim(), pronoun: ins[1].value.trim() };
      })
      .filter((c) => c.name || c.pronoun);

    const r = await sendMessageSafe({
      type: "UPSERT_SERIES_PROFILE",
      seriesId: id,
      profile: { title, notes, characters }
    });
    if (r?.ok) {
      settings = r.settings;
      showToast("Đã lưu hồ sơ nhân vật ✓");
    }
  });
}

init();
