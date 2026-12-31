import {
  OVERLAY_MODES,
  TTS_AUDIO_MODES,
  TTS_READING_DIRECTIONS,
  AI_STUDIO_API_KEYS_URL
} from "../shared/constants.js";
import { formatDiagnosticLog } from "../shared/errorDiagnostics.js";
import { TTS_QUICK_RATES, clampTtsRate } from "../shared/tts-engine.js";

/**
 * Pure Comic Floating Dock (Shadow DOM — mounted ONLY when Comic Mode is turned ON).
 * Includes:
 *  - Audio "Chị Google" Bilingual Control Panel (4 modes, 1.0x–3.0x speed, Auto-Follow Camera toggle)
 *  - Instant 4-mode switch (Auto / Wipe / Cổ điển / Gọn)
 *  - Character/Pronoun lock panel
 *  - Exact 6-state chapter progress counter + built-in lightweight toast
 */
export class FloatingComicDock {
  constructor(callbacks) {
    this._cb = callbacks || {};
    this._host = null;
    this._shadow = null;
    this._collapsed = false;
    this._panelOpen = false;
    this._ttsOpen = false;
    this._errorOpen = false;
    this._diagOpen = false;
    this._stats = { total: 0, completed: 0, translated: 0, loading: 0, failed: 0, errors: 0, failedEntries: [], fatalAlert: null };
    this._comicEnabled = false;
    this._overlayMode = "auto";
    this._peeking = false;
    this._autoFollow = true;
    this._readingDirection = "auto";
    this._ttsState = {
      playing: false,
      paused: false,
      rate: 1.25,
      audioMode: "vi",
      engine: "google",
      index: -1,
      total: 0
    };
    this._toastTimer = null;
  }

  async mount(settings) {
    if (this._host) return;
    this._collapsed = Boolean(settings?.dockCollapsed);
    this._overlayMode = settings?.overlayMode || "auto";
    this._autoFollow = settings?.ttsAutoFollowCamera !== false;
    this._readingDirection = settings?.ttsReadingDirection || "auto";
    this._ttsState.rate = clampTtsRate(settings?.ttsRate ?? 1.25);
    this._ttsState.audioMode = settings?.ttsAudioMode || "vi";

    const host = document.createElement("div");
    host.id = "wipe-gemini-dock-host";
    host.setAttribute("data-wipe-ext", "1");
    host.setAttribute("data-wipe-comic-ui", "true");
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
        :host {
          all: initial;
          color-scheme: dark !important;
          forced-color-adjust: none !important;
        }
        * {
          box-sizing: border-box;
          font-family: 'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', sans-serif;
          forced-color-adjust: none !important;
        }
        .dock {
          display: flex; align-items: center; gap: 6px;
          background-color: #1b2332 !important; color: #f1f5f9 !important;
          border: 1px solid rgba(250, 204, 21, 0.55);
          border-radius: 999px;
          padding: 5px 8px;
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.52);
          backdrop-filter: blur(10px);
          user-select: none;
        }
        .dock.collapsed { padding: 0; border-radius: 50%; }
        .btn {
          all: unset; appearance: none !important; -webkit-appearance: none !important;
          cursor: pointer;
          display: inline-flex; align-items: center; justify-content: center; gap: 4px;
          height: 30px; min-width: 30px; padding: 0 9px;
          border-radius: 999px; font-size: 12px; font-weight: 700;
          background-color: #1e293b !important; color: #f8fafc !important;
          border: 1px solid #475569 !important;
          transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease;
          white-space: nowrap;
        }
        .btn:hover { background-color: #334155 !important; color: #ffffff !important; border-color: #facc15 !important; }
        .btn.active { background-color: #065f46 !important; color: #ffffff !important; border-color: #34d399 !important; }
        .btn.tts-on { background-color: #f59e0b !important; color: #09090b !important; border-color: #fde047 !important; font-weight: 800; }
        .btn.resume-btn { background-color: #064e3b !important; color: #ecfdf5 !important; border: 1px solid #34d399 !important; font-weight: 700; }
        .btn.resume-btn:hover { background-color: #065f46 !important; color: #ffffff !important; }
        .btn.scan-btn { background-color: #422006 !important; color: #fef08a !important; border: 1px solid #facc15 !important; font-weight: 700; }
        .btn.scan-btn:hover { background-color: #f59e0b !important; color: #09090b !important; }
        .pool-pill {
          display: none; align-items: center; gap: 3px;
          padding: 3px 9px; border-radius: 999px;
          background-color: #1e293b !important; color: #fde047 !important;
          border: 1px solid #eab308 !important;
          font-size: 10.5px; font-weight: 700; white-space: nowrap;
        }
        .tts-dir-row {
          display: flex; align-items: center; gap: 5px; margin-bottom: 9px;
          font-size: 11px; color: #e2e8f0 !important;
        }
        .dir-btn {
          all: unset; appearance: none !important; -webkit-appearance: none !important;
          cursor: pointer; flex: 1; text-align: center;
          padding: 5px 6px; border-radius: 7px; font-size: 11.5px; font-weight: 700;
          background-color: #1e293b !important; color: #f8fafc !important;
          border: 1px solid #475569 !important;
        }
        .dir-btn:hover { background-color: #334155 !important; border-color: #facc15 !important; color: #ffffff !important; }
        .dir-btn.active { background-color: #065f46 !important; border-color: #34d399 !important; color: #ffffff !important; }
        .btn.warn { background-color: #9a3412 !important; color: #ffffff !important; border-color: #fb923c !important; font-weight: 700; }
        .btn.warn:hover { background-color: #c2410c !important; }
        .btn.warn-soft { background-color: #431407 !important; color: #fed7aa !important; border: 1px solid #fb923c !important; font-weight: 700; }
        .btn.warn-soft:hover { background-color: #9a3412 !important; color: #ffffff !important; }
        .error-panel {
          position: absolute; right: 0; bottom: 54px; width: 356px; max-height: 390px;
          background: rgba(16, 14, 13, 0.98); color: #eef4f0;
          border: 1px solid rgba(249, 115, 22, 0.65); border-radius: 14px;
          padding: 12px; display: none; flex-direction: column; gap: 8px;
          box-shadow: 0 18px 48px rgba(0, 0, 0, 0.56);
        }
        .error-panel.open { display: flex; }
        .error-head {
          display: flex; align-items: center; justify-content: space-between;
          font-size: 12.5px; font-weight: 700; color: #fdba74;
        }
        .error-list {
          display: flex; flex-direction: column; gap: 7px;
          overflow-y: auto; max-height: 270px; padding-right: 2px;
        }
        .error-item {
          background: rgba(39, 20, 16, 0.85);
          border: 1px solid rgba(239, 68, 68, 0.42);
          border-radius: 10px; padding: 8px 10px;
          display: flex; flex-direction: column; gap: 5px;
        }
        .error-item-top {
          display: flex; align-items: center; justify-content: space-between; gap: 6px;
          font-size: 12px; font-weight: 700; color: #fecaca;
        }
        .error-slice-tag {
          font-size: 10.5px; font-weight: 700; padding: 1px 6px; border-radius: 999px;
          background: rgba(249, 115, 22, 0.25); color: #fdba74; border: 1px solid rgba(251, 146, 60, 0.5);
        }
        .error-reason {
          font-size: 11px; color: #e5d5cf; line-height: 1.35;
        }
        .error-item-actions {
          display: flex; gap: 6px; margin-top: 2px;
        }
        .error-item-actions .pill-btn { flex: 1; font-size: 11px; padding: 5px 8px; }
        .error-footer {
          display: flex; justify-content: space-between; align-items: center; gap: 8px;
          padding-top: 6px; border-top: 1px solid rgba(255,255,255,0.1);
        }
        .error-note { font-size: 10.5px; color: #9bb0a4; }
        .shared-tip {
          font-size: 11px; line-height: 1.4; color: #fde68a;
          background: rgba(180, 83, 9, 0.28); border: 1px solid rgba(251, 191, 36, 0.45);
          border-radius: 9px; padding: 7px 9px; display: none;
        }
        .shared-tip.show { display: block; }
        .fatal-banner {
          position: absolute; right: 0; bottom: 56px; width: 410px; max-width: calc(100vw - 32px);
          background: rgba(28, 11, 11, 0.97); color: #fee2e2;
          border: 1.5px solid #ef4444; border-radius: 14px;
          padding: 12px 13px; display: none; flex-direction: column; gap: 8px;
          box-shadow: 0 18px 48px rgba(239, 68, 68, 0.38);
          backdrop-filter: blur(8px);
        }
        .fatal-banner.open { display: flex; }
        .fatal-head {
          display: flex; align-items: flex-start; justify-content: space-between; gap: 8px;
          font-size: 12.5px; font-weight: 800; color: #fca5a5; line-height: 1.35;
        }
        .fatal-keys {
          font-size: 11px; color: #fed7aa; line-height: 1.4;
          background: rgba(0,0,0,0.28); padding: 6px 8px; border-radius: 8px;
        }
        .fatal-actions {
          display: flex; flex-wrap: wrap; gap: 6px;
        }
        .fatal-actions .pill-btn { font-size: 11px; padding: 5px 9px; }
        .diag-drawer {
          display: none; flex-direction: column; gap: 6px;
          background: #0b0d0c; border: 1px solid #374151; border-radius: 9px; padding: 8px;
        }
        .diag-drawer.open { display: flex; }
        .diag-pre {
          margin: 0; font: 400 10.5px/1.4 ui-monospace, Consolas, monospace;
          color: #e5e7eb; white-space: pre-wrap; word-break: break-word;
          max-height: 150px; overflow-y: auto;
        }
        .fab {
          width: 44px; height: 44px; border-radius: 50%;
          background: #0f7657; color: #fff; font-weight: 800; font-size: 14px;
          display: inline-flex; align-items: center; justify-content: center;
          cursor: grab; border: none; position: relative;
        }
        .fab.active { box-shadow: 0 0 0 3px rgba(250, 204, 21, 0.55); }
        .handle {
          cursor: grab; opacity: 0.6; font-size: 13px; padding: 0 4px;
        }
        .handle:active, .fab:active { cursor: grabbing; }
        .stat-wrap {
          display: flex; flex-direction: column; gap: 2px; padding: 0 6px; min-width: 128px;
        }
        .stat {
          font-size: 11px; color: #d7e5dc; white-space: nowrap; font-weight: 600;
        }
        .stat.done { color: #10b981; }
        .pbar {
          width: 100%; height: 3px; border-radius: 99px; background: rgba(255,255,255,0.14); overflow: hidden;
        }
        .pbar-fill {
          height: 100%; width: 0%; background: #facc15; transition: width 0.25s ease;
        }
        .mode-select {
          appearance: none;
          background-color: #1e293b !important; color: #f8fafc !important;
          border: 1px solid #475569 !important;
          border-radius: 999px; padding: 4px 10px; font-size: 11.5px; font-weight: 700;
          cursor: pointer; outline: none;
        }
        .mode-select option, .tts-mode-row select option, .field select option {
          background-color: #0f172a !important; color: #f8fafc !important;
        }
        .panel {
          position: absolute; right: 0; bottom: 54px; width: 326px; max-height: 440px;
          background: #0d1411; color: #eef4f0;
          border: 1px solid #243830; border-radius: 14px;
          padding: 14px; overflow-y: auto;
          box-shadow: 0 18px 45px rgba(0,0,0,0.48);
          display: none;
        }
        .panel.open { display: block; }
        .panel h3 {
          margin: 0 0 8px 0; font-size: 13px; font-weight: 700;
          display: flex; align-items: center; justify-content: space-between;
        }
        .field { margin-bottom: 10px; }
        .field label { display: block; font-size: 11px; color: #9bb0a4; margin-bottom: 4px; }
        .field input, .field textarea, .field select {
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
          all: unset; appearance: none !important; -webkit-appearance: none !important;
          cursor: pointer; text-align: center; color: #fde047 !important;
          background-color: #1e293b !important; border: 1px solid #475569 !important;
          border-radius: 6px; font-weight: 700; padding: 2px 7px;
        }
        .icon-x:hover { background-color: #334155 !important; border-color: #facc15 !important; color: #ffffff !important; }
        .panel-actions { display: flex; gap: 6px; justify-content: flex-end; margin-top: 8px; }
        .pill-btn {
          all: unset; appearance: none !important; -webkit-appearance: none !important;
          cursor: pointer; padding: 6px 10px; border-radius: 8px;
          font-size: 11.5px; font-weight: 700;
          background-color: #1e293b !important; color: #f8fafc !important;
          border: 1px solid #475569 !important;
          display: inline-flex; align-items: center; justify-content: center; gap: 4px;
        }
        .pill-btn:hover { background-color: #334155 !important; border-color: #facc15 !important; color: #ffffff !important; }
        .pill-btn.primary { background-color: #065f46 !important; border-color: #34d399 !important; color: #ffffff !important; }
        .pill-btn.active-cam { background-color: #f59e0b !important; border-color: #fde047 !important; color: #09090b !important; font-weight: 800; }
        .pill-btn.danger { background-color: #991b1b !important; border-color: #f87171 !important; color: #ffffff !important; }
        .tts-bar {
          position: absolute; right: 0; bottom: 54px; width: 356px;
          background-color: #0f172a !important; color: #f8fafc !important;
          border: 1px solid #eab308 !important; border-radius: 14px;
          padding: 12px; box-shadow: 0 18px 45px rgba(0,0,0,0.62);
          display: none;
        }
        .tts-bar.open { display: block; }
        .tts-head {
          display: flex; align-items: center; justify-content: space-between;
          margin-bottom: 8px; font-size: 12px; font-weight: 700; color: #fde047 !important;
        }
        .tts-mode-row {
          display: flex; align-items: center; gap: 6px; margin-bottom: 9px;
        }
        .tts-mode-row select {
          flex: 1; background-color: #1e293b !important; color: #f8fafc !important;
          border: 1px solid #475569 !important; border-radius: 8px; padding: 6px 8px; font-size: 11.5px; font-weight: 600; outline: none;
        }
        .tts-controls {
          display: flex; align-items: center; gap: 5px; margin-bottom: 10px;
        }
        .tts-meta {
          margin-left: auto; font-size: 11.5px; color: #fef08a !important; font-weight: 700;
        }
        .tts-speed-row {
          display: flex; align-items: center; gap: 8px; margin-bottom: 8px;
          font-size: 11.5px; color: #f1f5f9 !important;
        }
        .tts-speed-row input[type="range"] {
          flex: 1; accent-color: #facc15; cursor: pointer;
        }
        .tts-presets {
          display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px;
        }
        .rate-btn {
          all: unset; appearance: none !important; -webkit-appearance: none !important;
          cursor: pointer; text-align: center;
          padding: 5px 2px; border-radius: 7px; font-size: 11.5px; font-weight: 700;
          background-color: #1e293b !important; color: #f8fafc !important;
          border: 1px solid #475569 !important;
        }
        .rate-btn:hover { background-color: #334155 !important; border-color: #facc15 !important; color: #ffffff !important; }
        .rate-btn.active { background-color: #f59e0b !important; border-color: #fde047 !important; color: #09090b !important; font-weight: 800; }
        .toast {
          position: absolute; right: 0; bottom: 52px;
          background: rgba(11, 20, 17, 0.94); color: #fef08a;
          border: 1px solid rgba(250, 204, 21, 0.55);
          border-radius: 999px; padding: 6px 14px;
          font-size: 12px; font-weight: 600; white-space: nowrap;
          box-shadow: 0 8px 24px rgba(0,0,0,0.4);
          pointer-events: none;
          display: none;
        }
      </style>

      <div class="toast" id="dock-toast"></div>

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

      <div class="tts-bar" id="tts-panel">
        <div class="tts-head">
          <span id="tts-title">🔊 Audio Chị Google Song Ngữ (1x–3x)</span>
          <button class="icon-x" id="close-tts" title="Thu gọn bảng đọc">✕</button>
        </div>
        <div class="tts-mode-row">
          <select id="tts-mode-select" title="Chế độ đọc song ngữ"></select>
          <button class="pill-btn active-cam" id="tts-cam-toggle" type="button" title="Tự động lia màn hình 60fps theo khung thoại đang đọc">🎥 Lia khung</button>
        </div>
        <div class="tts-dir-row" id="tts-dir-row">
          <span>Hướng đọc</span>
        </div>
        <div class="tts-controls">
          <button class="pill-btn" id="tts-prev" type="button" title="Câu trước">⏮</button>
          <button class="pill-btn primary" id="tts-play" type="button" title="Phát / Tạm dừng">▶ Phát</button>
          <button class="pill-btn" id="tts-next" type="button" title="Câu tiếp">⏭</button>
          <button class="pill-btn danger" id="tts-stop" type="button" title="Dừng hẳn">⏹</button>
          <span class="tts-meta" id="tts-progress">Sẵn sàng</span>
        </div>
        <div class="tts-speed-row">
          <span>Tốc độ</span>
          <input id="tts-slider" type="range" min="1.0" max="3.0" step="0.1" value="1.25" />
          <strong id="tts-rate-label">1.25x</strong>
        </div>
        <div class="tts-presets" id="tts-presets"></div>
      </div>

      <div class="fatal-banner" id="fatal-banner">
        <div class="fatal-head">
          <span id="fatal-title">⛔ Không thể dịch tiếp</span>
          <button class="icon-x" id="fatal-close" title="Đóng cảnh báo">✕</button>
        </div>
        <div class="fatal-keys" id="fatal-keys"></div>
        <div class="shared-tip" id="fatal-shared-tip"></div>
        <div class="fatal-actions">
          <button class="pill-btn primary" id="fatal-add-key" type="button">🔑 Thêm API Key mới (AI Studio ↗)</button>
          <button class="pill-btn" id="fatal-retry" type="button">▶ Thử gửi lại</button>
          <button class="pill-btn" id="fatal-toggle-diag" type="button">🔍 Xem chi tiết lỗi</button>
        </div>
        <div class="diag-drawer" id="diag-drawer">
          <pre class="diag-pre" id="diag-pre"></pre>
          <div style="display:flex;justify-content:flex-end">
            <button class="pill-btn" id="diag-copy" type="button">📋 Copy lỗi</button>
          </div>
        </div>
      </div>

      <div class="error-panel" id="error-panel">
        <div class="error-head">
          <span id="error-panel-title">⚠ Danh sách ảnh lỗi</span>
          <button class="icon-x" id="close-error-panel" title="Đóng">✕</button>
        </div>
        <div class="shared-tip" id="error-shared-tip"></div>
        <div class="error-list" id="error-list"></div>
        <div class="error-footer">
          <span class="error-note">Chỉ dịch lại ảnh lỗi — giữ nguyên ảnh đã xong</span>
          <button class="pill-btn primary" id="error-retry-all" type="button">↻ Dịch tất cả lỗi</button>
        </div>
      </div>

      <div class="dock" id="dock-bar">
        <button class="fab" id="fab-toggle" title="Wipe Gemini — Bấm để mở thanh công cụ" style="display:none">W</button>
        <span class="handle" id="drag-handle" title="Kéo thả vị trí">⠿</span>
        <button class="btn" id="btn-toggle-comic" title="Bật / Tắt dịch ảnh truyện (Alt+C)">Dịch</button>
        <button class="btn" id="btn-peek" title="Giữ hoặc bấm để xem tranh gốc (giữ Alt)">👁</button>
        <select class="mode-select" id="sel-mode" title="Đổi tức thì 4 chế độ (0 API call)"></select>
        <button class="btn" id="btn-retry" title="Dịch lại tấm ảnh đang xem">↻</button>
        <button class="btn resume-btn" id="btn-resume" title="Quét & dịch tiếp toàn bộ ảnh chưa xong từ trên xuống (bỏ qua ảnh đã done)">▶ Dịch tiếp</button>
        <button class="btn scan-btn" id="btn-scan-screen" title="Quét nét cao vùng đang xem & dịch bù ảnh bị sót (hỗ trợ chụp màn hình)">📸 Quét màn hình</button>
        <button class="btn warn" id="btn-error-list" title="Xem danh sách ảnh lỗi & nhảy thẳng tới vị trí ảnh lỗi" style="display:none">⚠ 0 lỗi ▾</button>
        <button class="btn warn-soft" id="btn-retry-failed" title="Chỉ dịch lại đúng các ảnh lỗi (giữ nguyên 100% ảnh đã xong)" style="display:none">↻ Dịch lại</button>
        <button class="btn" id="btn-ctx" title="Ngữ cảnh & Khóa xưng hô bộ truyện">NV</button>
        <button class="btn" id="btn-tts" title="Audio Chị Google Song Ngữ 1.0x–3.0x + Lia khung mượt">🔊</button>
        <span class="pool-pill" id="dock-pool-pill" title="Cân bằng tải đa API Key song song"></span>
        <div class="stat-wrap" id="dock-stat-wrap">
          <span class="stat" id="dock-stat">Đã dịch 0/0 ảnh</span>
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

    const selAudioMode = shadow.getElementById("tts-mode-select");
    for (const m of TTS_AUDIO_MODES) {
      const opt = document.createElement("option");
      opt.value = m.id;
      opt.textContent = m.label;
      if (m.id === this._ttsState.audioMode) opt.selected = true;
      selAudioMode.appendChild(opt);
    }

    const dirRow = shadow.getElementById("tts-dir-row");
    for (const d of TTS_READING_DIRECTIONS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "dir-btn";
      b.dataset.dir = d.id;
      b.textContent = d.label;
      b.addEventListener("click", () => {
        this._readingDirection = d.id;
        this._cb.onReadingDirectionChange?.(d.id);
        this._renderTtsState();
      });
      dirRow.appendChild(b);
    }

    const presetsWrap = shadow.getElementById("tts-presets");
    for (const rate of TTS_QUICK_RATES) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "rate-btn";
      b.dataset.rate = String(rate);
      b.textContent = `${rate}x`;
      b.addEventListener("click", () => {
        this._ttsState.rate = rate;
        this._cb.onTtsRateChange?.(rate);
        this._renderTtsState();
      });
      presetsWrap.appendChild(b);
    }

    this._bindEvents();
    this._renderState();
  }

  showToast(message, durationMs = 2400) {
    const el = this._shadow?.getElementById("dock-toast");
    if (!el) return;
    el.textContent = message;
    el.style.display = "block";
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      el.style.display = "none";
    }, durationMs);
  }

  _bindEvents() {
    const s = this._shadow;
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
    s.getElementById("btn-resume").addEventListener("click", () => this._cb.onResumeUntranslated?.());
    s.getElementById("btn-scan-screen").addEventListener("click", () => this._cb.onScanVisibleScreen?.());
    s.getElementById("btn-error-list").addEventListener("click", () => {
      this._setPanelOpen(false);
      this._setTtsOpen(false);
      this._setErrorOpen(!this._errorOpen);
    });
    s.getElementById("close-error-panel").addEventListener("click", () => this._setErrorOpen(false));
    s.getElementById("fatal-close").addEventListener("click", () => {
      this._diagOpen = false;
      this._cb.onDismissFatalAlert?.();
    });
    s.getElementById("fatal-add-key").addEventListener("click", () => {
      window.open(AI_STUDIO_API_KEYS_URL, "_blank", "noopener,noreferrer");
      this._cb.onOpenOptions?.();
    });
    s.getElementById("fatal-retry").addEventListener("click", () => {
      this._diagOpen = false;
      this._cb.onResumeUntranslated?.();
    });
    s.getElementById("fatal-toggle-diag").addEventListener("click", () => {
      this._diagOpen = !this._diagOpen;
      s.getElementById("diag-drawer")?.classList.toggle("open", this._diagOpen);
    });
    s.getElementById("diag-copy").addEventListener("click", async () => {
      const txt = s.getElementById("diag-pre")?.textContent || "";
      try {
        await navigator.clipboard.writeText(txt);
        this.showToast("Đã copy chi tiết lỗi ✓");
      } catch {
        this.showToast("Không thể copy tự động — hãy bôi đen log ở trên");
      }
    });
    s.getElementById("error-retry-all").addEventListener("click", () => {
      this._cb.onRetryFailed?.();
      this._setErrorOpen(false);
    });
    s.getElementById("btn-retry-failed").addEventListener("click", () => this._cb.onRetryFailed?.());
    s.getElementById("btn-ctx").addEventListener("click", () => {
      this._setTtsOpen(false);
      this._setErrorOpen(false);
      this._toggleContextPanel();
    });
    s.getElementById("close-panel").addEventListener("click", () => this._setPanelOpen(false));
    s.getElementById("add-char").addEventListener("click", () => this._appendCharRow("", ""));
    s.getElementById("save-ctx").addEventListener("click", () => this._saveContext());

    // Audio Chị Google controls
    s.getElementById("btn-tts").addEventListener("click", () => {
      this._setPanelOpen(false);
      this._setErrorOpen(false);
      if (!this._ttsOpen && !this._ttsState.playing) {
        this._setTtsOpen(true);
        this._cb.onTtsToggle?.();
      } else {
        this._setTtsOpen(!this._ttsOpen);
      }
    });
    s.getElementById("close-tts").addEventListener("click", () => this._setTtsOpen(false));
    s.getElementById("tts-mode-select").addEventListener("change", (e) => {
      this._ttsState.audioMode = e.target.value;
      this._cb.onTtsAudioModeChange?.(e.target.value);
      this._renderTtsState();
    });
    s.getElementById("tts-cam-toggle").addEventListener("click", () => {
      this._autoFollow = !this._autoFollow;
      this._cb.onCameraAutoFollowChange?.(this._autoFollow);
      this._renderTtsState();
    });
    s.getElementById("tts-play").addEventListener("click", () => this._cb.onTtsToggle?.());
    s.getElementById("tts-stop").addEventListener("click", () => this._cb.onTtsStop?.());
    s.getElementById("tts-prev").addEventListener("click", () => this._cb.onTtsPrev?.());
    s.getElementById("tts-next").addEventListener("click", () => this._cb.onTtsNext?.());
    s.getElementById("tts-slider").addEventListener("input", (e) => {
      const rate = clampTtsRate(e.target.value);
      this._ttsState.rate = rate;
      this._renderTtsState();
    });
    s.getElementById("tts-slider").addEventListener("change", (e) => {
      const rate = clampTtsRate(e.target.value);
      this._ttsState.rate = rate;
      this._cb.onTtsRateChange?.(rate);
      this._renderTtsState();
    });

    s.getElementById("btn-collapse").addEventListener("click", () => {
      this._collapsed = true;
      this._setPanelOpen(false);
      this._setTtsOpen(false);
      this._setErrorOpen(false);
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

  update({ comicEnabled, stats, peeking, overlayMode, ttsState, autoFollow, readingDirection }) {
    if (typeof comicEnabled === "boolean") this._comicEnabled = comicEnabled;
    if (stats) this._stats = stats;
    if (typeof peeking === "boolean") this._peeking = peeking;
    if (overlayMode) this._overlayMode = overlayMode;
    if (typeof autoFollow === "boolean") this._autoFollow = autoFollow;
    if (readingDirection) this._readingDirection = readingDirection;
    if (ttsState) this._ttsState = { ...this._ttsState, ...ttsState };
    this._renderState();
  }

  _renderTtsState() {
    if (!this._shadow) return;
    const btnTts = this._shadow.getElementById("btn-tts");
    const btnPlay = this._shadow.getElementById("tts-play");
    const btnCam = this._shadow.getElementById("tts-cam-toggle");
    const selAudioMode = this._shadow.getElementById("tts-mode-select");
    const prog = this._shadow.getElementById("tts-progress");
    const slider = this._shadow.getElementById("tts-slider");
    const rateLabel = this._shadow.getElementById("tts-rate-label");

    const { playing, paused, rate, index, total, audioMode } = this._ttsState;
    const clamped = clampTtsRate(rate);

    btnTts.classList.toggle("tts-on", Boolean(playing));
    btnTts.textContent = playing ? (paused ? `🔇 ${clamped}x` : `🔊 ${clamped}x`) : "🔊";

    btnPlay.textContent = playing ? (paused ? "▶ Tiếp tục" : "⏸ Tạm dừng") : "▶ Phát";
    btnCam.classList.toggle("active-cam", this._autoFollow);
    btnCam.textContent = this._autoFollow ? "🎥 Lia khung: Bật" : "🎥 Lia khung: Tắt";

    if (selAudioMode && audioMode && selAudioMode.value !== audioMode) {
      selAudioMode.value = audioMode;
    }

    if (playing && total > 0 && index >= 0) {
      prog.textContent = `Câu ${index + 1}/${total}`;
    } else if (total > 0) {
      prog.textContent = `${total} câu`;
    } else {
      prog.textContent = "Sẵn sàng";
    }

    slider.value = String(clamped);
    rateLabel.textContent = `${clamped}x`;
    this._shadow.querySelectorAll(".rate-btn").forEach((b) => {
      b.classList.toggle("active", Math.abs(Number(b.dataset.rate) - clamped) < 0.03);
    });
    this._shadow.querySelectorAll(".dir-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.dir === this._readingDirection);
    });
  }

  _renderState() {
    if (!this._shadow) return;
    const dockBar = this._shadow.getElementById("dock-bar");
    const fab = this._shadow.getElementById("fab-toggle");
    const toggleBtn = this._shadow.getElementById("btn-toggle-comic");
    const peekBtn = this._shadow.getElementById("btn-peek");
    const stat = this._shadow.getElementById("dock-stat");
    const selMode = this._shadow.getElementById("sel-mode");
    const pbar = this._shadow.getElementById("dock-pbar");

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
    const completed = this._stats.completed ?? this._stats.translated ?? 0;
    const loading = this._stats.loading || 0;
    const failed = this._stats.failed ?? this._stats.errors ?? 0;
    const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;

    if (pbar) pbar.style.width = `${pct}%`;

    const poolPill = this._shadow.getElementById("dock-pool-pill");
    const pm = this._stats.poolMetrics;
    if (poolPill) {
      const showPool = !this._collapsed && this._comicEnabled && pm && pm.totalCount > 0;
      poolPill.style.display = showPool ? "inline-flex" : "none";
      if (showPool) {
        const keyCount = pm.healthyCount || pm.totalCount;
        const keyLabel = keyCount === 1 ? "1 Key" : `${keyCount} Keys`;
        const provLabel = pm.providerCount > 1 ? ` · ${pm.providerCount} hãng AI` : "";
        poolPill.textContent = `⚡ ${keyLabel}${provLabel} • ${pm.totalConcurrency} luồng`;
      }
    }

    const errorListBtn = this._shadow.getElementById("btn-error-list");
    const retryFailedBtn = this._shadow.getElementById("btn-retry-failed");
    const failedEntries = Array.isArray(this._stats.failedEntries) ? this._stats.failedEntries : [];
    const showErrors =
      !this._collapsed && this._comicEnabled && failed > 0 && !this._stats.contextInvalidated;

    if (errorListBtn) {
      errorListBtn.style.display = showErrors ? "inline-flex" : "none";
      if (failed === 1 && failedEntries[0]?.pageNumber) {
        errorListBtn.textContent = `⚠ 1 lỗi (Ảnh #${failedEntries[0].pageNumber}) ▾`;
      } else {
        errorListBtn.textContent = `⚠ ${failed} ảnh lỗi ▾`;
      }
    }
    if (retryFailedBtn) {
      retryFailedBtn.style.display = showErrors ? "inline-flex" : "none";
      retryFailedBtn.textContent = "↻ Dịch lại";
    }
    if (failed === 0 && this._errorOpen) {
      this._setErrorOpen(false);
    }
    this._renderErrorPanel(failedEntries, total);
    this._renderFatalAlert(this._stats.fatalAlert, this._stats.sharedProjectWarning);

    if (this._stats.contextInvalidated) {
      stat.className = "stat";
      stat.textContent = "Cần F5 tải lại trang";
    } else if (total > 0 && completed >= total && loading === 0 && failed === 0) {
      stat.className = "stat done";
      stat.textContent = `Đã dịch ${completed}/${total} ảnh ✓`;
    } else if (loading > 0) {
      stat.className = "stat";
      stat.textContent = `Đã dịch ${completed}/${total} • ⚡ Stream`;
    } else {
      stat.className = "stat";
      stat.textContent = `Đã dịch ${completed}/${total} ảnh`;
    }

    if (selMode.value !== this._overlayMode) selMode.value = this._overlayMode;
    this._renderTtsState();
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

  _setTtsOpen(open) {
    this._ttsOpen = Boolean(open);
    this._shadow?.getElementById("tts-panel")?.classList.toggle("open", this._ttsOpen);
  }

  _setErrorOpen(open) {
    this._errorOpen = Boolean(open);
    this._shadow?.getElementById("error-panel")?.classList.toggle("open", this._errorOpen);
  }

  _renderErrorPanel(failedEntries, totalImages) {
    if (!this._shadow) return;
    const titleEl = this._shadow.getElementById("error-panel-title");
    const listEl = this._shadow.getElementById("error-list");
    const retryAllBtn = this._shadow.getElementById("error-retry-all");
    if (!listEl) return;

    const count = failedEntries.length;
    if (titleEl) {
      titleEl.textContent = `⚠ Danh sách ảnh lỗi (${count}/${totalImages || count})`;
    }
    if (retryAllBtn) {
      retryAllBtn.textContent = `↻ Dịch lại ${count} ảnh lỗi`;
    }

    const errShared = this._shadow.getElementById("error-shared-tip");
    if (errShared) {
      const tip = this._stats.sharedProjectWarning || "";
      errShared.textContent = tip;
      errShared.classList.toggle("show", Boolean(tip));
    }
    listEl.textContent = "";
    for (const entry of failedEntries) {
      const card = document.createElement("div");
      card.className = "error-item";

      const top = document.createElement("div");
      top.className = "error-item-top";
      const label = document.createElement("span");
      label.textContent = `Ảnh #${entry.pageNumber} / ${entry.total || totalImages}`;
      top.appendChild(label);

      if (entry.failedSlices?.length > 0 && (entry.totalSlices || 1) > 1) {
        const tag = document.createElement("span");
        tag.className = "error-slice-tag";
        tag.textContent = `Lát ${entry.failedSlices.join(",")}/${entry.totalSlices}`;
        top.appendChild(tag);
      }

      const reasonEl = document.createElement("div");
      reasonEl.className = "error-reason";
      reasonEl.textContent = entry.reason || "Lỗi không xác định";

      const actions = document.createElement("div");
      actions.className = "error-item-actions";

      const jumpBtn = document.createElement("button");
      jumpBtn.type = "button";
      jumpBtn.className = "pill-btn";
      jumpBtn.textContent = "📍 Xem vị trí";
      jumpBtn.addEventListener("click", () => {
        this._cb.onJumpToErrorImage?.(entry.imgId);
      });

      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "pill-btn primary";
      retryBtn.textContent = "↻ Dịch lại ảnh này";
      retryBtn.addEventListener("click", () => {
        this._cb.onRetrySingleImage?.(entry.imgId);
      });

      actions.append(jumpBtn, retryBtn);
      card.append(top, reasonEl, actions);
      listEl.appendChild(card);
    }
  }

  _renderFatalAlert(fatalAlert, sharedWarning) {
    if (!this._shadow) return;
    const banner = this._shadow.getElementById("fatal-banner");
    if (!banner) return;
    const show = Boolean(fatalAlert) && this._comicEnabled && !this._collapsed;
    banner.classList.toggle("open", show);
    if (!show) {
      this._diagOpen = false;
      this._shadow.getElementById("diag-drawer")?.classList.remove("open");
      return;
    }

    const titleEl = this._shadow.getElementById("fatal-title");
    const keysEl = this._shadow.getElementById("fatal-keys");
    const sharedEl = this._shadow.getElementById("fatal-shared-tip");
    const preEl = this._shadow.getElementById("diag-pre");

    if (titleEl) titleEl.textContent = fatalAlert.title || fatalAlert.userMessage || "⛔ Không thể dịch tiếp";
    if (keysEl) {
      keysEl.textContent = fatalAlert.keySummary || fatalAlert.userMessage || "";
      keysEl.style.display = keysEl.textContent ? "block" : "none";
    }
    if (sharedEl) {
      const tip = fatalAlert.sharedProjectWarning || sharedWarning || "";
      sharedEl.textContent = tip;
      sharedEl.classList.toggle("show", Boolean(tip));
    }
    if (preEl) {
      preEl.textContent = formatDiagnosticLog(fatalAlert.diagnostics || fatalAlert);
    }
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
    clearTimeout(this._toastTimer);
    this._host?.remove();
    this._host = null;
    this._shadow = null;
  }
}
