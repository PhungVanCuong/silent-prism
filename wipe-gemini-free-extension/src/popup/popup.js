import {
  LANGUAGES,
  TARGET_LANGUAGES,
  COMIC_STYLE_PRESETS,
  WEB_STYLE_PRESETS,
  SUPPORTED_PLATFORMS,
  getEffectiveModel
} from "../shared/constants.js";
import { deriveSeriesId } from "../shared/hash.js";
import { sendMessageSafe } from "../shared/runtime-bridge.js";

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
  document.documentElement.setAttribute("data-theme", theme === "dark" ? "dark" : "light");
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
        (p) => p.name.toLowerCase().includes(q) || p.tag.toLowerCase().includes(q)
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
    const span = document.createElement("span");
    span.textContent = `${p.type === "comic" ? "Truyện tranh" : "Tiểu thuyết"} · ${p.tag}`;
    a.append(strong, span);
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

async function sendToActiveTab(message) {
  if (!activeTab?.id) return null;
  try {
    return await chrome.tabs.sendMessage(activeTab.id, message);
  } catch {
    // Inject content loader if tab existed before extension reload
    if (activeTab.url && /^https?:\/\//i.test(activeTab.url)) {
      await chrome.scripting.executeScript({
        target: { tabId: activeTab.id },
        files: ["src/content/loader.js"]
      });
      await new Promise((r) => setTimeout(r, 150));
      return chrome.tabs.sendMessage(activeTab.id, message);
    }
    return null;
  }
}

async function refreshTabState() {
  try {
    const res = await sendToActiveTab({ type: "GET_TAB_STATE" });
    if (!res?.ok) return;
    $("toggle-comic").checked = Boolean(res.comicEnabled);
    const st = res.comicStats || { total: 0, translated: 0, loading: 0 };
    if (!res.comicEnabled) {
      $("comic-progress").textContent = "Bật để dịch toàn chương ngay lập tức (⚡ SSE Streaming)";
    } else if (st.total > 0 && st.translated >= st.total && st.loading === 0) {
      $("comic-progress").textContent = `✓ Đã dịch xong ${st.translated}/${st.total} ảnh`;
    } else if (st.loading > 0) {
      $("comic-progress").textContent = `Đang dịch: ${st.translated}/${st.total} ảnh • ⚡ Streaming`;
    } else {
      $("comic-progress").textContent = `Đã dịch ${st.translated}/${st.total} ảnh`;
    }
    $("web-status").textContent = res.webEnabled
      ? "Đang dịch trang web theo vùng nhìn…"
      : "Sẵn sàng dịch toàn trang hoặc tiểu thuyết";
  } catch {
    // Non-injectable page (chrome://, Web Store, etc.)
    $("comic-progress").textContent = "Trang này không hỗ trợ chèn script — mở web truyện để dùng";
  }
}

async function savePartial(partial) {
  const res = await sendMessageSafe({ type: "SAVE_SETTINGS", partial });
  if (res?.ok) {
    settings = res.settings;
    updateStatusHeader(res.keyPoolStatus);
  }
}

function updateStatusHeader(keyPoolStatus = []) {
  const count = (settings.apiKeys || []).filter(Boolean).length;
  const avail = keyPoolStatus.filter((k) => k.available).length;
  const model = getEffectiveModel(settings);
  const banner = $("key-banner");
  const dot = $("status-dot");

  if (count === 0) {
    banner.hidden = false;
    dot.classList.remove("ok");
    $("status-text").textContent = "Chưa có Gemini API Key · nhấn Cài đặt để thêm";
  } else {
    banner.hidden = true;
    dot.classList.add("ok");
    $("status-text").textContent = `${avail}/${count} Key sẵn sàng · ${model}`;
  }
}

function syncSegmentButtons() {
  document.querySelectorAll("#overlay-mode-row .seg").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === (settings.overlayMode || "auto"));
  });
  document.querySelectorAll("#web-mode-row .seg").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.webmode === (settings.webDisplayMode || "bilingual"));
  });
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;

  const res = await sendMessageSafe({ type: "GET_SETTINGS" });
  settings = res.settings;
  applyTheme(settings.theme);
  updateStatusHeader(res.keyPoolStatus || []);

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
    $("sel-web-style"),
    WEB_STYLE_PRESETS,
    settings.webStyle,
    (p) => p.label,
    (p) => p.id
  );
  syncSegmentButtons();
  renderPlatforms("");

  const seriesId = deriveSeriesId(activeTab?.url || "https://default.local/");
  loadSeriesProfileUI(seriesId);

  await refreshTabState();
  pollTimer = setInterval(refreshTabState, 1200);
  window.addEventListener("unload", () => clearInterval(pollTimer));

  // Bind UI events
  $("btn-options").addEventListener("click", () => chrome.runtime.openOptionsPage());
  $("btn-add-key").addEventListener("click", () => chrome.runtime.openOptionsPage());
  $("btn-theme").addEventListener("click", async () => {
    const next = settings.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    await savePartial({ theme: next });
  });

  document.querySelectorAll(".tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
      tabBtn.classList.add("active");
      $(`tab-${tabBtn.dataset.tab}`).classList.add("active");
    });
  });

  $("toggle-comic").addEventListener("change", async (e) => {
    const enable = e.target.checked;
    const r = await sendToActiveTab({ type: "COMIC_TOGGLE", enable });
    if (!r?.ok) {
      e.target.checked = false;
      showToast("Không thể chạy trên trang hệ thống Chrome");
      return;
    }
    showToast(enable ? "Đã bật Dịch Ảnh Truyện" : "Đã tắt Dịch Ảnh Truyện");
    refreshTabState();
  });

  document.querySelectorAll("#overlay-mode-row .seg").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = btn.dataset.mode;
      await savePartial({ overlayMode: mode });
      syncSegmentButtons();
      await sendToActiveTab({ type: "COMIC_SET_OVERLAY_MODE", mode });
    });
  });

  $("btn-comic-retry").addEventListener("click", async () => {
    const r = await sendToActiveTab({ type: "COMIC_RETRY_CURRENT" });
    showToast(r?.ok ? "Đang dịch lại ảnh hiện tại…" : "Hãy bật Comic Mode và dừng ở ảnh truyện");
  });

  $("btn-comic-clear").addEventListener("click", async () => {
    await sendToActiveTab({ type: "COMIC_CLEAR_OVERLAYS" });
    $("toggle-comic").checked = false;
    refreshTabState();
  });

  document.querySelectorAll("#web-mode-row .seg").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = btn.dataset.webmode;
      await savePartial({ webDisplayMode: mode });
      syncSegmentButtons();
      await sendToActiveTab({ type: "WEB_SET_DISPLAY_MODE", displayMode: mode });
    });
  });

  $("btn-web-translate").addEventListener("click", async () => {
    const r = await sendToActiveTab({
      type: "WEB_TRANSLATE_START",
      displayMode: settings.webDisplayMode
    });
    showToast(r?.ok ? "Đang dịch trang web…" : "Không thể dịch trang này");
    refreshTabState();
  });

  $("btn-web-restore").addEventListener("click", async () => {
    await sendToActiveTab({ type: "WEB_TRANSLATE_RESTORE" });
    showToast("Đã khôi phục trang gốc");
    refreshTabState();
  });

  $("lang-search").addEventListener("input", (e) => renderTargetLanguages(e.target.value));
  $("sel-source").addEventListener("change", (e) => savePartial({ sourceLang: e.target.value }));
  $("sel-target").addEventListener("change", (e) => savePartial({ targetLang: e.target.value }));
  $("sel-comic-style").addEventListener("change", (e) => savePartial({ comicStyle: e.target.value }));
  $("sel-web-style").addEventListener("change", (e) => savePartial({ webStyle: e.target.value }));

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
