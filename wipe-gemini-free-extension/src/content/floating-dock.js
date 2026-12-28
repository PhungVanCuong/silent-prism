import { OVERLAY_MODES } from "../shared/constants.js";

export class FloatingComicDock {
  constructor(callbacks) {
    this._cb = callbacks || {};
    this._host = null;
    this._shadow = null;
    this._collapsed = false;
    this._panelOpen = false;
    this._stats = { total: 0, translated: 0, loading: 0, errors: 0 };
    this._comicEnabled = false;
    this._overlayMode = "auto";
    this._peeking = false;
  }

  async mount(settings) {
    if (this._host) return;
    this._collapsed = Boolean(settings?.dockCollapsed);
    this._overlayMode = settings?.overlayMode || "auto";

    const host = document.createElement("div");
    host.id = "wipe-gemini-dock-host";
    const pos = settings?.dockPosition || { right: 18, bottom: 24 };
    host.style.cssText = `
      position: fixed;
      right: ${Math.max(8, Number(pos.right) || 18)}px;
      bottom: ${Math.max(8, Number(pos.bottom) || 24)}px;
      z-index: 2147483640;
      font-family: 'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', sans-serif;
    `;
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        * { box-sizing: border-box; font-family: 'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', sans-serif; }
        .dock {
          display: flex; align-items: center; gap: 6px;
          background: rgba(11, 20, 17, 0.92); color: #eef4f0;
          border: 1px solid rgba(16, 185, 129, 0.42);
          border-radius: 999px;
          padding: 5px 8px;
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
          backdrop-filter: blur(10px);
          user-select: none;
        }
        .dock.collapsed { padding: 0; border-radius: 50%; }
        .btn {
          all: unset; cursor: pointer;
          display: inline-flex; align-items: center; justify-content: center; gap: 4px;
          height: 30px; min-width: 30px; padding: 0 8px;
          border-radius: 999px; font-size: 12px; font-weight: 600;
          color: #d7e5dc; transition: background 0.14s ease, color 0.14s ease;
        }
        .btn:hover { background: rgba(255,255,255,0.1); color: #fff; }
        .btn.active { background: #0f7657; color: #fff; }
        .btn.warn { background: #b45309; color: #fff; }
        .fab {
          width: 44px; height: 44px; border-radius: 50%;
          background: #0f7657; color: #fff; font-weight: 800; font-size: 14px;
          display: inline-flex; align-items: center; justify-content: center;
          cursor: grab; border: none; position: relative;
        }
        .fab.active { box-shadow: 0 0 0 3px rgba(16,185,129,0.35); }
        .handle {
          cursor: grab; opacity: 0.6; font-size: 13px; padding: 0 4px;
        }
        .handle:active, .fab:active { cursor: grabbing; }
        .stat-wrap {
          display: flex; flex-direction: column; gap: 2px; padding: 0 6px; min-width: 112px;
        }
        .stat {
          font-size: 11px; color: #d7e5dc; white-space: nowrap; font-weight: 600;
        }
        .stat.done { color: #10b981; }
        .pbar {
          width: 100%; height: 3px; border-radius: 99px; background: rgba(255,255,255,0.14); overflow: hidden;
        }
        .pbar-fill {
          height: 100%; width: 0%; background: #10b981; transition: width 0.25s ease;
        }
        .mode-select {
          background: #16231e; color: #eef4f0; border: 1px solid #243830;
          border-radius: 999px; padding: 4px 8px; font-size: 11px; font-weight: 600;
          cursor: pointer; outline: none;
        }
        .panel {
          position: absolute; right: 0; bottom: 52px; width: 320px; max-height: 440px;
          background: #0d1411; color: #eef4f0;
          border: 1px solid #243830; border-radius: 14px;
          padding: 14px; overflow-y: auto;
          box-shadow: 0 18px 45px rgba(0,0,0,0.45);
          display: none;
        }
        .panel.open { display: block; }
        .panel h3 {
          margin: 0 0 8px 0; font-size: 13px; font-weight: 700;
          display: flex; align-items: center; justify-content: space-between;
        }
        .field { margin-bottom: 10px; }
        .field label { display: block; font-size: 11px; color: #9bb0a4; margin-bottom: 4px; }
        .field input, .field textarea {
          width: 100%; background: #16231e; color: #eef4f0;
          border: 1px solid #243830; border-radius: 8px;
          padding: 6px 8px; font-size: 12px; outline: none;
        }
        .field textarea { resize: vertical; min-height: 54px; }
        .char-row {
          display: grid; grid-template-columns: 1fr 1fr 24px; gap: 5px; margin-bottom: 6px;
        }
        .char-row input {
          width: 100%; background: #16231e; color: #eef4f0;
          border: 1px solid #243830; border-radius: 6px; padding: 5px 6px; font-size: 11px;
        }
        .icon-x {
          all: unset; cursor: pointer; text-align: center; color: #f59e0b;
          border-radius: 6px; font-weight: 700;
        }
        .icon-x:hover { background: rgba(245,158,11,0.16); }
        .panel-actions { display: flex; gap: 6px; justify-content: flex-end; margin-top: 8px; }
        .pill-btn {
          all: unset; cursor: pointer; padding: 6px 12px; border-radius: 8px;
          font-size: 12px; font-weight: 600; background: #16231e; color: #eef4f0;
          border: 1px solid #243830;
        }
        .pill-btn.primary { background: #0f7657; border-color: #0f7657; color: #fff; }
      </style>
      <div class="panel" id="ctx-panel">
        <h3>
          <span>Ngữ cảnh & Xưng hô</span>
          <button class="icon-x" id="close-panel" title="Đóng">✕</button>
        </h3>
        <div class="field">
          <label>Mã bộ truyện (tự nhận diện)</label>
          <input id="series-id" readonly />
        </div>
        <div class="field">
          <label>Tên bộ truyện</label>
          <input id="series-title" placeholder="Ví dụ: Solo Leveling / Đấu Phá..." />
        </div>
        <div class="field">
          <label>Ghi chú bối cảnh / giọng văn</label>
          <textarea id="series-notes" placeholder="Tu tiên cổ trang, main lạnh lùng, gọi sư phụ bằng đồ nhi/sư tôn..."></textarea>
        </div>
        <div class="field">
          <label>Khóa cặp xưng hô nhân vật</label>
          <div id="char-list"></div>
          <button class="pill-btn" id="add-char" type="button">+ Thêm nhân vật</button>
        </div>
        <div class="panel-actions">
          <button class="pill-btn primary" id="save-ctx" type="button">Lưu & Áp dụng ngay</button>
        </div>
      </div>

      <div class="dock" id="dock-bar">
        <button class="fab" id="fab-toggle" title="Wipe Gemini — Bấm để mở thanh công cụ" style="display:none">W</button>
        <span class="handle" id="drag-handle" title="Kéo thả vị trí">⠿</span>
        <button class="btn" id="btn-toggle-comic" title="Bật / Tắt dịch ảnh truyện (Alt+C)">Dịch</button>
        <button class="btn" id="btn-peek" title="Giữ hoặc bấm để xem tranh gốc (giữ Alt)">👁</button>
        <select class="mode-select" id="sel-mode" title="Kiểu ô chữ"></select>
        <button class="btn" id="btn-retry" title="Dịch lại tấm ảnh đang xem">↻</button>
        <button class="btn warn" id="btn-retry-failed" title="Dịch tiếp các ảnh lỗi / chưa hoàn tất" style="display:none">↻ Dịch nốt</button>
        <button class="btn" id="btn-ctx" title="Ngữ cảnh & Khóa xưng hô bộ truyện">NV</button>
        <div class="stat-wrap" id="dock-stat-wrap">
          <span class="stat" id="dock-stat">0/0 ảnh</span>
          <div class="pbar"><div class="pbar-fill" id="dock-pbar"></div></div>
        </div>
        <button class="btn" id="btn-collapse" title="Thu gọn">—</button>
      </div>
    `;

    this._host = host;
    this._shadow = shadow;
    document.body.appendChild(host);

    const selMode = shadow.getElementById("sel-mode");
    for (const m of OVERLAY_MODES) {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = m.label;
      if (m.id === this._overlayMode) opt.selected = true;
      selMode.appendChild(opt);
    }

    this._bindEvents();
    this._renderState();
  }

  _bindEvents() {
    const s = this._shadow;
    const dockBar = s.getElementById("dock-bar");
    const fab = s.getElementById("fab-toggle");

    s.getElementById("btn-toggle-comic").addEventListener("click", () => this._cb.onToggleComic?.());

    const peekBtn = s.getElementById("btn-peek");
    peekBtn.addEventListener("pointerdown", () => this._cb.onPeekChange?.(true));
    peekBtn.addEventListener("pointerup", () => this._cb.onPeekChange?.(false));
    peekBtn.addEventListener("pointerleave", () => {
      if (this._peeking) this._cb.onPeekChange?.(false);
    });

    s.getElementById("sel-mode").addEventListener("change", (e) => {
      this._overlayMode = e.target.value;
      this._cb.onOverlayModeChange?.(e.target.value);
    });

    s.getElementById("btn-retry").addEventListener("click", () => this._cb.onRetryCurrent?.());
    s.getElementById("btn-retry-failed").addEventListener("click", () => this._cb.onRetryFailed?.());
    s.getElementById("btn-ctx").addEventListener("click", () => this._toggleContextPanel());
    s.getElementById("close-panel").addEventListener("click", () => this._setPanelOpen(false));
    s.getElementById("add-char").addEventListener("click", () => this._appendCharRow("", ""));
    s.getElementById("save-ctx").addEventListener("click", () => this._saveContext());

    s.getElementById("btn-collapse").addEventListener("click", () => {
      this._collapsed = true;
      this._setPanelOpen(false);
      this._renderState();
      this._cb.onDockPrefs?.({ dockCollapsed: true });
    });

    fab.addEventListener("click", () => {
      if (this._dragMoved) return;
      this._collapsed = false;
      this._renderState();
      this._cb.onDockPrefs?.({ dockCollapsed: false });
    });

    this._makeDraggable(s.getElementById("drag-handle"));
    this._makeDraggable(fab);
    void dockBar;
  }

  _makeDraggable(handle) {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let startRight = 18;
    let startBottom = 24;

    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      dragging = true;
      this._dragMoved = false;
      startX = e.clientX;
      startY = e.clientY;
      startRight = parseFloat(this._host.style.right) || 18;
      startBottom = parseFloat(this._host.style.bottom) || 24;
      handle.setPointerCapture(e.pointerId);
    });

    handle.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) this._dragMoved = true;
      const nextRight = Math.max(8, Math.min(window.innerWidth - 60, startRight - dx));
      const nextBottom = Math.max(8, Math.min(window.innerHeight - 50, startBottom - dy));
      this._host.style.right = `${nextRight}px`;
      this._host.style.bottom = `${nextBottom}px`;
    });

    handle.addEventListener("pointerup", () => {
      if (!dragging) return;
      dragging = false;
      if (this._dragMoved) {
        this._cb.onDockPrefs?.({
          dockPosition: {
            right: parseFloat(this._host.style.right) || 18,
            bottom: parseFloat(this._host.style.bottom) || 24
          }
        });
      }
    });
  }

  update({ comicEnabled, stats, peeking, overlayMode }) {
    if (typeof comicEnabled === "boolean") this._comicEnabled = comicEnabled;
    if (stats) this._stats = stats;
    if (typeof peeking === "boolean") this._peeking = peeking;
    if (overlayMode) this._overlayMode = overlayMode;
    this._renderState();
  }

  _renderState() {
    if (!this._shadow) return;
    const dockBar = this._shadow.getElementById("dock-bar");
    const fab = this._shadow.getElementById("fab-toggle");
    const toggleBtn = this._shadow.getElementById("btn-toggle-comic");
    const peekBtn = this._shadow.getElementById("btn-peek");
    const stat = this._shadow.getElementById("dock-stat");
    const selMode = this._shadow.getElementById("sel-mode");

    if (this._collapsed) {
      dockBar.classList.add("collapsed");
      fab.style.display = "inline-flex";
      fab.classList.toggle("active", this._comicEnabled);
      for (const child of dockBar.children) {
        if (child !== fab) child.style.display = "none";
      }
    } else {
      dockBar.classList.remove("collapsed");
      fab.style.display = "none";
      for (const child of dockBar.children) {
        if (child !== fab) child.style.display = "";
      }
    }

    toggleBtn.classList.toggle("active", this._comicEnabled);
    toggleBtn.textContent = this._comicEnabled ? "Đang bật" : "Dịch ảnh";
    peekBtn.classList.toggle("warn", this._peeking);
    const total = this._stats.total || 0;
    const done = this._stats.translated || 0;
    const loading = this._stats.loading || 0;
    const errors = this._stats.errors || 0;
    const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
    const pbar = this._shadow.getElementById("dock-pbar");
    if (pbar) pbar.style.width = `${pct}%`;

    const retryFailedBtn = this._shadow.getElementById("btn-retry-failed");
    if (retryFailedBtn) {
      const showRetryFailed = !this._collapsed && this._comicEnabled && errors > 0 && !this._stats.contextInvalidated;
      retryFailedBtn.style.display = showRetryFailed ? "inline-flex" : "none";
      retryFailedBtn.textContent = `↻ Dịch nốt ${errors} ảnh lỗi`;
    }

    if (this._stats.contextInvalidated) {
      stat.className = "stat";
      stat.textContent = "Cần F5 tải lại trang";
    } else if (!this._comicEnabled) {
      stat.className = "stat";
      stat.textContent = `${done}/${total} ảnh`;
    } else if (total > 0 && done >= total && loading === 0) {
      stat.className = "stat done";
      stat.textContent = `✓ Xong ${done}/${total} ảnh`;
    } else if (loading > 0) {
      stat.className = "stat";
      stat.textContent = `Đang dịch: ${done}/${total} • ⚡ Stream`;
    } else if (errors > 0) {
      stat.className = "stat";
      stat.textContent = `${done}/${total} (${errors} lỗi)`;
    } else {
      stat.className = "stat";
      stat.textContent = `${done}/${total} ảnh`;
    }
    if (selMode.value !== this._overlayMode) selMode.value = this._overlayMode;
  }

  async _toggleContextPanel() {
    if (this._panelOpen) {
      this._setPanelOpen(false);
      return;
    }
    const ctx = await this._cb.onLoadSeriesContext?.();
    this._shadow.getElementById("series-id").value = ctx?.seriesId || "";
    this._shadow.getElementById("series-title").value = ctx?.profile?.title || "";
    this._shadow.getElementById("series-notes").value = ctx?.profile?.notes || "";
    const list = this._shadow.getElementById("char-list");
    list.textContent = "";
    const chars = ctx?.profile?.characters || [];
    if (chars.length === 0) {
      this._appendCharRow("", "");
    } else {
      for (const c of chars) {
        this._appendCharRow(c.name || "", c.pronoun || "");
      }
    }
    this._setPanelOpen(true);
  }

  _setPanelOpen(open) {
    this._panelOpen = Boolean(open);
    this._shadow?.getElementById("ctx-panel")?.classList.toggle("open", this._panelOpen);
  }

  _appendCharRow(name, pronoun) {
    const list = this._shadow.getElementById("char-list");
    const row = document.createElement("div");
    row.className = "char-row";

    const nameIn = document.createElement("input");
    nameIn.placeholder = "Tên nhân vật";
    nameIn.value = name;

    const proIn = document.createElement("input");
    proIn.placeholder = "Xưng hô (ta/ngươi, anh/em)";
    proIn.value = pronoun;

    const del = document.createElement("button");
    del.className = "icon-x";
    del.type = "button";
    del.textContent = "×";
    del.addEventListener("click", () => row.remove());

    row.append(nameIn, proIn, del);
    list.appendChild(row);
  }

  async _saveContext() {
    const seriesId = this._shadow.getElementById("series-id").value.trim();
    const title = this._shadow.getElementById("series-title").value.trim();
    const notes = this._shadow.getElementById("series-notes").value.trim();
    const rows = [...this._shadow.querySelectorAll("#char-list .char-row")];
    const characters = rows
      .map((r) => {
        const inputs = r.querySelectorAll("input");
        return {
          name: inputs[0]?.value?.trim() || "",
          pronoun: inputs[1]?.value?.trim() || ""
        };
      })
      .filter((c) => c.name || c.pronoun);

    await this._cb.onSaveSeriesContext?.(seriesId, { title, notes, characters });
    this._setPanelOpen(false);
  }

  destroy() {
    this._host?.remove();
    this._host = null;
  }
}
