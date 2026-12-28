import {
  DEFAULT_MODEL,
  MODEL_PRESETS,
  OVERLAY_MODES,
  COMIC_FONTS,
  TTS_AUDIO_MODES,
  TTS_READING_DIRECTIONS,
  DARK_BG_TEXT_COLORS,
  AI_STUDIO_API_KEYS_URL,
  AI_STUDIO_LINK_LABEL
} from "../shared/constants.js";
import { parseBulkApiKeys, computeDynamicConcurrency } from "../shared/apiKeyPool.js";
import { clampTtsRate } from "../shared/tts-engine.js";
import { sendMessageSafe } from "../shared/runtime-bridge.js";

let settings = null;
let keyPoolStatus = [];
let poolMetrics = null;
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
    const badge =
      m.id === DEFAULT_MODEL
        ? " (Mặc định)"
        : m.id.includes("flash-lite")
          ? " (Flash Lite)"
          : m.id.includes("flash")
            ? " (Flash)"
            : "";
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
  $("model-load-status").textContent =
    count > 0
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

function formatKeyHealthBadge(entry, idx) {
  if (!entry) {
    return { cls: "healthy", text: `Key #${idx + 1} (🟢 Sẵn sàng • 0 ảnh)` };
  }
  const done = entry.successCount || 0;
  if (entry.status === "invalid") {
    return { cls: "invalid", text: `Key #${idx + 1} (🔴 Key sai${entry.lastError ? ` · ${entry.lastError.slice(0, 32)}` : ""})` };
  }
  if (entry.status === "cooldown" && entry.cooldownRemainingMs > 0) {
    const secs = Math.max(1, Math.ceil(entry.cooldownRemainingMs / 1000));
    return { cls: "cooldown", text: `Key #${idx + 1} (🟡 Nghỉ ${secs}s • ${done} ảnh)` };
  }
  return { cls: "healthy", text: `Key #${idx + 1} (🟢 Sẵn sàng • ${done} ảnh)` };
}

function updateConcurrencySummary() {
  const perKey = Math.max(1, Math.min(3, Number($("opt-per-key-concurrency")?.value) || 2));
  const keysCount = (settings?.apiKeys || []).filter(Boolean).length;
  const healthyCount = poolMetrics ? poolMetrics.healthyCount : keysCount;
  const totalConc = computeDynamicConcurrency(Math.max(1, healthyCount || keysCount), perKey);
  if ($("val-per-key-concurrency")) $("val-per-key-concurrency").textContent = String(perKey);
  if ($("val-total-concurrency")) {
    $("val-total-concurrency").textContent =
      `Tổng luồng song song hiện tại: ${totalConc} ảnh cùng lúc (${Math.max(0, keysCount)} Key × ${perKey} luồng/Key, tối đa 12)`;
  }
  if ($("pool-summary-line")) {
    $("pool-summary-line").textContent =
      keysCount === 0
        ? "Chưa có Key — hãy dán 1 hoặc nhiều Key miễn phí phía dưới."
        : `⚡ ${healthyCount}/${keysCount} Key khỏe mạnh • Chạy song song ${totalConc} luồng (Failover 0ms khi gặp 429)`;
  }
}

async function refreshPoolStatus() {
  const res = await sendMessageSafe({ type: "GET_KEY_POOL_STATUS" }).catch(() => null);
  if (res?.ok) {
    keyPoolStatus = res.keyPoolStatus || [];
    poolMetrics = res.poolMetrics || null;
    renderApiKeys();
  }
}

function renderApiKeys() {
  const wrap = $("keys-list");
  wrap.textContent = "";
  const keys = settings.apiKeys || [];
  updateConcurrencySummary();

  if (keys.length === 0) {
    const empty = document.createElement("p");
    empty.className = "desc";
    empty.style.margin = "0";
    const link = document.createElement("a");
    link.href = AI_STUDIO_API_KEYS_URL;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = AI_STUDIO_LINK_LABEL;
    empty.append(link, document.createTextNode(" rồi dán vào ô phía dưới."));
    wrap.appendChild(empty);
    return;
  }

  keys.forEach((key, idx) => {
    const row = document.createElement("div");
    row.className = "key-row";

    const input = document.createElement("input");
    input.type = "password";
    input.value = key;
    input.addEventListener("change", async () => {
      settings.apiKeys[idx] = input.value.trim();
      await saveSettings({ apiKeys: settings.apiKeys });
      await refreshPoolStatus();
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
      await refreshPoolStatus();
    });

    const status = document.createElement("div");
    status.className = "key-status";
    const health = formatKeyHealthBadge(keyPoolStatus[idx], idx);
    const badge = document.createElement("span");
    badge.className = `key-health-badge ${health.cls}`;
    badge.textContent = health.text;
    status.appendChild(badge);

    btnTest.addEventListener("click", async () => {
      status.className = "key-status";
      status.textContent = `Key #${idx + 1} · Đang kiểm tra kết nối Gemini…`;
      const model =
        $("opt-model").value === "custom"
          ? $("opt-custom-model").value.trim() || DEFAULT_MODEL
          : $("opt-model").value;
      const res = await sendMessageSafe({
        type: "TEST_API_KEY",
        apiKey: input.value.trim(),
        model
      });
      if (res?.keyPoolStatus) keyPoolStatus = res.keyPoolStatus;
      if (res?.poolMetrics) poolMetrics = res.poolMetrics;
      if (res?.ok) {
        status.className = "key-status ok";
        const switchNote = res.autoSwitched
          ? ` · đã tự đổi sang ${res.model}`
          : ` · model: ${res.model}`;
        status.textContent = `🟢 Key #${idx + 1} hoạt động tốt (${res.latencyMs} ms${switchNote}) — "${res.reply}"`;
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
        status.textContent = `🔴 Key #${idx + 1} lỗi (${res?.latencyMs || 0} ms): ${res?.error || "Không xác định"}`;
      }
      updateConcurrencySummary();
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
    p.textContent =
      "Chưa có hồ sơ bộ truyện nào. Hãy mở tab 'Hồ sơ NV' trong Popup hoặc nút 'NV' trên thanh Dock khi đọc truyện để thêm.";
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

async function saveSettings(partial) {
  const res = await sendMessageSafe({ type: "SAVE_SETTINGS", partial });
  if (res?.ok) {
    settings = res.settings;
    if (res.keyPoolStatus) keyPoolStatus = res.keyPoolStatus;
    if (res.poolMetrics) poolMetrics = res.poolMetrics;
  }
  return res;
}

async function refreshCacheStats() {
  const res = await sendMessageSafe({ type: "GET_CACHE_STATS" });
  if (!res?.ok) return;
  const st = res.stats;
  $("cache-stats-text").textContent =
    `Đã lưu ${st.comicCount} ảnh truyện trong IndexedDB (~${formatBytes(st.totalBytes)}).`;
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

  const perKeyConc = Math.max(1, Math.min(3, Number($("opt-per-key-concurrency").value) || 2));
  return {
    apiKeys: (settings.apiKeys || []).map((k) => k.trim()).filter(Boolean),
    model: $("opt-model").value,
    customModel: $("opt-custom-model").value.trim(),
    perKeyConcurrency: perKeyConc,
    concurrency: computeDynamicConcurrency((settings.apiKeys || []).filter(Boolean).length, perKeyConc),
    overlayMode: $("opt-overlay-mode").value,
    comicFont: $("opt-comic-font").value,
    darkBgTextColor: $("opt-dark-bg-color").value || "#FFE600",
    maxImageWidth: Number($("opt-max-width").value) || 860,
    jpegQuality: Number($("opt-quality").value) || 0.72,
    minImageSize: Number($("opt-min-size").value) || 180,
    ttsAudioMode: $("opt-tts-mode").value || "vi",
    ttsReadingDirection: $("opt-tts-direction").value || "auto",
    ttsRate: clampTtsRate($("opt-tts-rate").value),
    ttsAutoFollowCamera: $("opt-tts-camera").checked,
    ttsCodeSwitch: $("opt-tts-codeswitch").checked,
    enableTurboManhwaBatch: $("opt-turbo-manhwa").checked,
    mangaUppercase: $("opt-manga-uppercase").checked,
    includeSfx: $("opt-include-sfx").checked,
    glossary
  };
}

function populateForm() {
  applyTheme(settings.theme);

  $("opt-custom-model").value = settings.customModel || "";
  renderModelSelect();

  const perKey = Math.max(1, Math.min(3, Number(settings.perKeyConcurrency) || 2));
  $("opt-per-key-concurrency").value = String(perKey);
  renderApiKeys();

  populateSelect($("opt-overlay-mode"), OVERLAY_MODES, settings.overlayMode, (m) => m.label, (m) => m.id);
  populateSelect($("opt-comic-font"), COMIC_FONTS, settings.comicFont, (f) => f.label, (f) => f.id);
  populateSelect($("opt-dark-bg-color"), DARK_BG_TEXT_COLORS, settings.darkBgTextColor || "#FFE600", (c) => c.label, (c) => c.hex);
  populateSelect($("opt-tts-mode"), TTS_AUDIO_MODES, settings.ttsAudioMode || "vi", (m) => m.label, (m) => m.id);
  populateSelect($("opt-tts-direction"), TTS_READING_DIRECTIONS, settings.ttsReadingDirection || "auto", (d) => `${d.label}${d.id === "ltr" ? " (Manhwa/Webtoon)" : d.id === "rtl" ? " (Manga Nhật)" : " (Tự động)"}`, (d) => d.id);
  $("opt-max-width").value = settings.maxImageWidth ?? 860;
  $("val-max-width").textContent = String(settings.maxImageWidth ?? 860);
  $("opt-quality").value = settings.jpegQuality ?? 0.72;
  $("val-quality").textContent = String(settings.jpegQuality ?? 0.72);
  $("opt-min-size").value = settings.minImageSize ?? 180;
  const ttsRate = clampTtsRate(settings.ttsRate ?? 1.25);
  $("opt-tts-rate").value = String(ttsRate);
  $("val-tts-rate").textContent = `${ttsRate}x`;
  $("opt-tts-camera").checked = settings.ttsAutoFollowCamera !== false;
  $("opt-tts-codeswitch").checked = settings.ttsCodeSwitch !== false;
  $("opt-turbo-manhwa").checked = settings.enableTurboManhwaBatch !== false;
  $("opt-manga-uppercase").checked = settings.mangaUppercase !== false;
  $("opt-include-sfx").checked = settings.includeSfx !== false;

  renderGlossary();
  renderProfiles();
}

async function init() {
  const res = await sendMessageSafe({ type: "GET_SETTINGS" });
  settings = res.settings;
  keyPoolStatus = res.keyPoolStatus || [];
  poolMetrics = res.poolMetrics || null;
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

  $("btn-bulk-add-keys").addEventListener("click", async () => {
    const raw = $("bulk-keys-input").value;
    const parsed = parseBulkApiKeys(raw);
    if (parsed.length === 0) {
      $("bulk-paste-status").textContent = "Không tìm thấy API Key hợp lệ nào.";
      return;
    }
    const existing = new Set(settings.apiKeys || []);
    let added = 0;
    for (const k of parsed) {
      if (!existing.has(k)) {
        existing.add(k);
        settings.apiKeys.push(k);
        added++;
      }
    }
    await saveSettings({ apiKeys: settings.apiKeys });
    $("bulk-keys-input").value = "";
    const skipped = parsed.length - added;
    $("bulk-paste-status").textContent =
      `✓ Đã thêm ${added} Key mới${skipped > 0 ? ` (bỏ qua ${skipped} Key trùng)` : ""}.`;
    renderApiKeys();
    showToast(`Đã thêm hàng loạt ${added} Gemini API Key ✓`);
  });

  $("btn-refresh-pool").addEventListener("click", async () => {
    await refreshPoolStatus();
    showToast("Đã cập nhật trạng thái Multi-Key Pool");
  });

  $("btn-test-all-keys").addEventListener("click", async () => {
    const keys = (settings.apiKeys || []).filter(Boolean);
    if (keys.length === 0) {
      showToast("Chưa có API Key nào để kiểm tra");
      return;
    }
    const btn = $("btn-test-all-keys");
    btn.disabled = true;
    btn.textContent = `⏳ Đang test ${keys.length} Key…`;
    try {
      const model =
        $("opt-model").value === "custom"
          ? $("opt-custom-model").value.trim() || DEFAULT_MODEL
          : $("opt-model").value;
      const res = await sendMessageSafe({
        type: "TEST_ALL_API_KEYS",
        apiKeys: keys,
        model
      });
      if (res?.ok) {
        keyPoolStatus = res.keyPoolStatus || [];
        poolMetrics = res.poolMetrics || null;
        renderApiKeys();
        const okCount = (res.results || []).filter((r) => r.ok).length;
        showToast(`Đã test xong: ${okCount}/${keys.length} Key sẵn sàng ✓`);
      }
    } finally {
      btn.disabled = false;
      btn.textContent = "🧪 Test tất cả Key cùng lúc";
    }
  });

  $("opt-model").addEventListener("change", () => {
    $("custom-model-wrap").hidden = $("opt-model").value !== "custom";
  });
  $("btn-load-models").addEventListener("click", () => loadDynamicModels());
  $("opt-per-key-concurrency").addEventListener("input", () => updateConcurrencySummary());
  $("opt-max-width").addEventListener("input", (e) => ($("val-max-width").textContent = e.target.value));
  $("opt-quality").addEventListener("input", (e) => ($("val-quality").textContent = e.target.value));
  $("opt-tts-rate").addEventListener("input", (e) => {
    $("val-tts-rate").textContent = `${clampTtsRate(e.target.value)}x`;
  });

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
