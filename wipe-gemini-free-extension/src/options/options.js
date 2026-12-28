import {
  DEFAULT_MODEL,
  MODEL_PRESETS,
  OVERLAY_MODES,
  COMIC_FONTS
} from "../shared/constants.js";
import { sendMessageSafe } from "../shared/runtime-bridge.js";

let settings = null;
const $ = (id) => document.getElementById(id);

function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    el.hidden = true;
  }, 2400);
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme === "dark" ? "dark" : "light");
}

function populateSelect(sel, list, val, labelFn, valueFn) {
  sel.textContent = "";
  for (const item of list) {
    const opt = document.createElement("option");
    opt.value = valueFn(item);
    opt.textContent = labelFn(item);
    if (opt.value === val) opt.selected = true;
    sel.appendChild(opt);
  }
}

function formatBytes(bytes) {
  if (!bytes) return "0 KB";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function buildModelOptionsList() {
  const dynamic = Array.isArray(settings?.cachedModels) ? settings.cachedModels : [];
  if (dynamic.length === 0) return MODEL_PRESETS;
  const seen = new Set();
  const list = [];
  for (const m of dynamic) {
    if (!m?.id || seen.has(m.id)) continue;
    seen.add(m.id);
    const badge = m.id === DEFAULT_MODEL ? " (Mặc định)" : m.id.includes("flash-lite") ? " (Flash Lite)" : m.id.includes("flash") ? " (Flash)" : "";
    list.push({ id: m.id, label: `${m.id}${badge}` });
  }
  if (settings?.model && settings.model !== "custom" && !seen.has(settings.model)) {
    list.unshift({ id: settings.model, label: `${settings.model} (Đang chọn)` });
  }
  list.push({ id: "custom", label: "Tùy chỉnh tên model..." });
  return list;
}

function renderModelSelect() {
  const list = buildModelOptionsList();
  const currentVal = list.some((m) => m.id === settings.model) ? settings.model : DEFAULT_MODEL;
  populateSelect($("opt-model"), list, currentVal, (m) => m.label, (m) => m.id);
  $("custom-model-wrap").hidden = $("opt-model").value !== "custom";
  const count = (settings.cachedModels || []).length;
  $("model-load-status").textContent = count > 0
    ? `Đã đồng bộ ${count} model từ API.`
    : "Chưa tải danh sách động — đang dùng preset.";
}

async function loadDynamicModels(apiKey = "") {
  const statusEl = $("model-load-status");
  statusEl.textContent = "Đang tải danh sách model từ Google API…";
  const res = await sendMessageSafe({
    type: "LIST_MODELS",
    apiKey: apiKey || (settings.apiKeys || []).find(Boolean) || ""
  });
  if (!res?.ok) {
    statusEl.textContent = `⚠ ${res?.error || "Không tải được danh sách model"}`;
    return;
  }
  settings.cachedModels = res.models || [];
  renderModelSelect();
  showToast(`Đã tải ${settings.cachedModels.length} model từ Gemini API ✓`);
}

function renderApiKeys() {
  const wrap = $("keys-list");
  wrap.textContent = "";
  const keys = settings.apiKeys || [];

  if (keys.length === 0) {
    const empty = document.createElement("p");
    empty.className = "desc";
    empty.style.margin = "0";
    empty.textContent = "Chưa có key nào. Dán key miễn phí từ Google AI Studio ở ô phía dưới.";
    wrap.appendChild(empty);
    return;
  }

  keys.forEach((key, idx) => {
    const row = document.createElement("div");
    row.className = "key-row";

    const input = document.createElement("input");
    input.type = "password";
    input.value = key;
    input.addEventListener("change", () => {
      settings.apiKeys[idx] = input.value.trim();
    });

    const btnShow = document.createElement("button");
    btnShow.className = "btn ghost";
    btnShow.type = "button";
    btnShow.textContent = "Hiện";
    btnShow.addEventListener("click", () => {
      const hidden = input.type === "password";
      input.type = hidden ? "text" : "password";
      btnShow.textContent = hidden ? "Ẩn" : "Hiện";
    });

    const btnTest = document.createElement("button");
    btnTest.className = "btn ghost";
    btnTest.type = "button";
    btnTest.textContent = "Test Key";

    const btnDel = document.createElement("button");
    btnDel.className = "btn warn";
    btnDel.type = "button";
    btnDel.textContent = "Xóa";
    btnDel.addEventListener("click", async () => {
      settings.apiKeys.splice(idx, 1);
      await saveSettings({ apiKeys: settings.apiKeys });
      renderApiKeys();
    });

    const status = document.createElement("div");
    status.className = "key-status";
    status.textContent = `Key #${idx + 1} · Sẵn sàng xoay vòng`;

    btnTest.addEventListener("click", async () => {
      status.className = "key-status";
      status.textContent = "Đang kiểm tra kết nối Gemini…";
      const model =
        $("opt-model").value === "custom"
          ? $("opt-custom-model").value.trim() || DEFAULT_MODEL
          : $("opt-model").value;
      const res = await sendMessageSafe({
        type: "TEST_API_KEY",
        apiKey: input.value.trim(),
        model
      });
      if (res?.ok) {
        status.className = "key-status ok";
        const switchNote = res.autoSwitched ? ` · đã tự đổi sang ${res.model}` : ` · model: ${res.model}`;
        status.textContent = `✓ Hoạt động tốt (${res.latencyMs} ms${switchNote}) — reply: "${res.reply}"`;
        if (res.autoSwitched) {
          settings.model = res.model;
          settings.customModel = "";
        }
        if (Array.isArray(res.models) && res.models.length > 0) {
          settings.cachedModels = res.models;
        }
        renderModelSelect();
      } else {
        status.className = "key-status err";
        status.textContent = `✕ Lỗi (${res?.latencyMs || 0} ms): ${res?.error || "Không xác định"}`;
      }
    });

    row.append(input, btnShow, btnTest, btnDel, status);
    wrap.appendChild(row);
  });
}

function renderGlossary() {
  const wrap = $("glossary-list");
  wrap.textContent = "";
  const list = settings.glossary || [];
  if (list.length === 0) {
    appendGlossaryRow({ source: "", target: "", note: "" });
  } else {
    list.forEach((g) => appendGlossaryRow(g));
  }
}

function appendGlossaryRow(g = { source: "", target: "", note: "" }) {
  const row = document.createElement("div");
  row.className = "glossary-row";

  const src = document.createElement("input");
  src.placeholder = "Từ gốc (VD: Qi)";
  src.value = g.source || "";

  const tgt = document.createElement("input");
  tgt.placeholder = "Bản dịch (VD: Linh khí)";
  tgt.value = g.target || "";

  const note = document.createElement("input");
  note.placeholder = "Ghi chú (tùy chọn)";
  note.value = g.note || "";

  const del = document.createElement("button");
  del.className = "btn warn";
  del.type = "button";
  del.textContent = "×";
  del.addEventListener("click", () => row.remove());

  row.append(src, tgt, note, del);
  $("glossary-list").appendChild(row);
}

function renderProfiles() {
  const wrap = $("profiles-list");
  wrap.textContent = "";
  const entries = Object.entries(settings.seriesProfiles || {});
  if (entries.length === 0) {
    const p = document.createElement("p");
    p.className = "desc";
    p.textContent = "Chưa có hồ sơ bộ truyện nào. Hãy mở tab 'Hồ sơ NV' trong Popup hoặc nút 'NV' trên thanh Dock khi đọc truyện để thêm.";
    wrap.appendChild(p);
    return;
  }

  for (const [seriesId, prof] of entries) {
    const card = document.createElement("div");
    card.className = "profile-card";
    const info = document.createElement("div");
    const title = document.createElement("strong");
    title.textContent = prof.title || seriesId;
    const meta = document.createElement("div");
    meta.className = "profile-meta";
    const charCount = (prof.characters || []).length;
    meta.textContent = `${seriesId} · ${charCount} nhân vật khóa xưng hô`;
    info.append(title, meta);

    const del = document.createElement("button");
    del.className = "btn warn";
    del.type = "button";
    del.textContent = "Xóa";
    del.addEventListener("click", async () => {
      const res = await sendMessageSafe({
        type: "DELETE_SERIES_PROFILE",
        seriesId
      });
      if (res?.ok) {
        settings = res.settings;
        renderProfiles();
        showToast("Đã xóa hồ sơ bộ truyện");
      }
    });

    card.append(info, del);
    wrap.appendChild(card);
  }
}

function updateBilingualPreview() {
  const pv = $("bi-preview");
  pv.style.borderLeftColor = $("opt-bi-border").value;
  pv.style.fontSize = `${$("opt-bi-size").value}%`;
  pv.style.fontStyle = $("opt-bi-italic").checked ? "italic" : "normal";
}

function parseLines(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function saveSettings(partial) {
  const res = await sendMessageSafe({ type: "SAVE_SETTINGS", partial });
  if (res?.ok) settings = res.settings;
  return res;
}

async function refreshCacheStats() {
  const res = await sendMessageSafe({ type: "GET_CACHE_STATS" });
  if (!res?.ok) return;
  const st = res.stats;
  $("cache-stats-text").textContent =
    `Đã lưu ${st.comicCount} ảnh truyện & ${st.textCount} đoạn văn bản (~${formatBytes(st.totalBytes)}).`;
}

function collectFormPartial() {
  const glossary = [...document.querySelectorAll("#glossary-list .glossary-row")]
    .map((row) => {
      const ins = row.querySelectorAll("input");
      return {
        source: ins[0].value.trim(),
        target: ins[1].value.trim(),
        note: ins[2].value.trim()
      };
    })
    .filter((g) => g.source && g.target);

  return {
    apiKeys: (settings.apiKeys || []).map((k) => k.trim()).filter(Boolean),
    model: $("opt-model").value,
    customModel: $("opt-custom-model").value.trim(),
    concurrency: Number($("opt-concurrency").value) || 2,
    preloadCount: Number($("opt-preload").value),
    overlayMode: $("opt-overlay-mode").value,
    comicFont: $("opt-comic-font").value,
    maxImageWidth: Number($("opt-max-width").value) || 1200,
    jpegQuality: Number($("opt-quality").value) || 0.82,
    minImageSize: Number($("opt-min-size").value) || 250,
    includeSfx: $("opt-include-sfx").checked,
    bilingualStyle: {
      ...settings.bilingualStyle,
      borderColor: $("opt-bi-border").value,
      fontSizePercent: Number($("opt-bi-size").value) || 95,
      italic: $("opt-bi-italic").checked
    },
    enableSelectionTranslate: $("opt-enable-sel").checked,
    enableHoverTranslate: $("opt-enable-hover").checked,
    enableInputTranslate: $("opt-enable-input").checked,
    glossary,
    whitelistComic: parseLines($("opt-wl-comic").value),
    whitelistWeb: parseLines($("opt-wl-web").value),
    blacklist: parseLines($("opt-blacklist").value)
  };
}

function populateForm() {
  applyTheme(settings.theme);
  renderApiKeys();

  $("opt-custom-model").value = settings.customModel || "";
  renderModelSelect();

  $("opt-concurrency").value = settings.concurrency ?? 2;
  $("val-concurrency").textContent = String(settings.concurrency ?? 2);
  $("opt-preload").value = settings.preloadCount ?? 3;
  $("val-preload").textContent = String(settings.preloadCount ?? 3);

  populateSelect($("opt-overlay-mode"), OVERLAY_MODES, settings.overlayMode, (m) => m.label, (m) => m.id);
  populateSelect($("opt-comic-font"), COMIC_FONTS, settings.comicFont, (f) => f.label, (f) => f.id);
  $("opt-max-width").value = settings.maxImageWidth ?? 900;
  $("val-max-width").textContent = String(settings.maxImageWidth ?? 900);
  $("opt-quality").value = settings.jpegQuality ?? 0.75;
  $("val-quality").textContent = String(settings.jpegQuality ?? 0.75);
  $("opt-min-size").value = settings.minImageSize ?? 250;
  $("opt-include-sfx").checked = settings.includeSfx !== false;

  $("opt-bi-border").value = settings.bilingualStyle?.borderColor || "#0f7657";
  $("opt-bi-size").value = settings.bilingualStyle?.fontSizePercent || 95;
  $("val-bi-size").textContent = `${$("opt-bi-size").value}%`;
  $("opt-bi-italic").checked = Boolean(settings.bilingualStyle?.italic);
  $("opt-enable-sel").checked = settings.enableSelectionTranslate !== false;
  $("opt-enable-hover").checked = settings.enableHoverTranslate !== false;
  $("opt-enable-input").checked = settings.enableInputTranslate !== false;

  $("opt-wl-comic").value = (settings.whitelistComic || []).join("\n");
  $("opt-wl-web").value = (settings.whitelistWeb || []).join("\n");
  $("opt-blacklist").value = (settings.blacklist || []).join("\n");

  updateBilingualPreview();
  renderGlossary();
  renderProfiles();
}

async function init() {
  const res = await sendMessageSafe({ type: "GET_SETTINGS" });
  settings = res.settings;
  populateForm();
  await refreshCacheStats();

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".nav-item").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".section").forEach((s) => s.classList.remove("active"));
      btn.classList.add("active");
      $(btn.dataset.sec).classList.add("active");
    });
  });

  $("btn-theme").addEventListener("click", async () => {
    const next = settings.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    await saveSettings({ theme: next });
  });

  $("btn-toggle-new-key").addEventListener("click", () => {
    const inp = $("new-key-input");
    const hide = inp.type === "text";
    inp.type = hide ? "password" : "text";
    $("btn-toggle-new-key").textContent = hide ? "Hiện" : "Ẩn";
  });

  $("btn-add-key").addEventListener("click", async () => {
    const val = $("new-key-input").value.trim();
    if (!val) return;
    if (!settings.apiKeys.includes(val)) {
      settings.apiKeys.push(val);
      await saveSettings({ apiKeys: settings.apiKeys });
    }
    $("new-key-input").value = "";
    renderApiKeys();
    showToast("Đã thêm Gemini API Key ✓");
  });

  $("opt-model").addEventListener("change", () => {
    $("custom-model-wrap").hidden = $("opt-model").value !== "custom";
  });
  $("btn-load-models").addEventListener("click", () => loadDynamicModels());
  $("opt-concurrency").addEventListener("input", (e) => ($("val-concurrency").textContent = e.target.value));
  $("opt-preload").addEventListener("input", (e) => ($("val-preload").textContent = e.target.value));
  $("opt-max-width").addEventListener("input", (e) => ($("val-max-width").textContent = e.target.value));
  $("opt-quality").addEventListener("input", (e) => ($("val-quality").textContent = e.target.value));
  $("opt-bi-size").addEventListener("input", (e) => {
    $("val-bi-size").textContent = `${e.target.value}%`;
    updateBilingualPreview();
  });
  $("opt-bi-border").addEventListener("input", updateBilingualPreview);
  $("opt-bi-italic").addEventListener("change", updateBilingualPreview);

  $("btn-add-glossary").addEventListener("click", () => appendGlossaryRow());

  $("btn-save-all").addEventListener("click", async () => {
    await saveSettings(collectFormPartial());
    showToast("Đã lưu toàn bộ cài đặt ✓");
  });

  $("btn-refresh-cache").addEventListener("click", refreshCacheStats);
  $("btn-clear-cache").addEventListener("click", async () => {
    await sendMessageSafe({ type: "CLEAR_CACHE" });
    await refreshCacheStats();
    showToast("Đã xóa toàn bộ Cache IndexedDB");
  });

  $("btn-export-json").addEventListener("click", () => {
    const includeKeys = $("chk-export-keys").checked;
    const payload = { ...settings };
    if (!includeKeys) delete payload.apiKeys;
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `wipe-gemini-config-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  $("import-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object") throw new Error("JSON không hợp lệ");
      // Preserve existing API keys if imported file omitted them
      if (!Array.isArray(parsed.apiKeys)) parsed.apiKeys = settings.apiKeys;
      await saveSettings(parsed);
      populateForm();
      showToast("Đã nhập cấu hình thành công ✓");
    } catch (err) {
      showToast(`Lỗi nhập JSON: ${err.message}`);
    }
    e.target.value = "";
  });
}

init();
