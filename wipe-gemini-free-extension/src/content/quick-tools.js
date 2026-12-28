import { speakText } from "./dom-engine.js";
import { sendMessageSafe } from "../shared/runtime-bridge.js";

export class QuickTools {
  constructor(getSettings) {
    this._getSettings = getSettings;
    this._host = null;
    this._shadow = null;
    this._currentSelection = "";
    this._lastTranslated = "";
    this._hoverTimer = null;
    this._altDown = false;
    this._lastHoverEl = null;
    this._toastTimer = null;
  }

  mount() {
    if (this._host) return;
    const host = document.createElement("div");
    host.id = "wipe-gemini-quick-host";
    host.style.cssText = "position:fixed;left:0;top:0;width:0;height:0;z-index:2147483645;pointer-events:none;";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        * { box-sizing: border-box; font-family: 'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', sans-serif; }
        .sel-icon {
          position: fixed; pointer-events: auto; cursor: pointer;
          width: 30px; height: 30px; border-radius: 50%;
          background: #0f7657; color: #fff; font-weight: 800; font-size: 13px;
          display: none; align-items: center; justify-content: center;
          border: 2px solid #fff;
          box-shadow: 0 6px 18px rgba(0,0,0,0.28);
        }
        .card {
          position: fixed; pointer-events: auto;
          width: min(360px, 92vw); max-height: 360px; overflow-y: auto;
          background: #0d1411; color: #eef4f0;
          border: 1px solid #243830; border-radius: 12px;
          padding: 12px; box-shadow: 0 18px 40px rgba(0,0,0,0.45);
          display: none; font-size: 13px; line-height: 1.5;
        }
        .card-head {
          display: flex; align-items: center; justify-content: space-between;
          margin-bottom: 8px; font-weight: 700; font-size: 12px; color: #10b981;
        }
        .close {
          all: unset; cursor: pointer; color: #9bb0a4; padding: 0 4px; font-size: 14px;
        }
        .close:hover { color: #fff; }
        .orig {
          font-size: 11px; color: #9bb0a4; margin-bottom: 8px;
          padding-bottom: 6px; border-bottom: 1px solid #243830;
          max-height: 70px; overflow-y: auto;
        }
        .trans { white-space: pre-wrap; margin-bottom: 8px; }
        .explain {
          margin-top: 8px; padding: 8px; border-radius: 8px;
          background: #16231e; border-left: 3px solid #f59e0b;
          font-size: 12px; white-space: pre-wrap; display: none;
        }
        .actions { display: flex; gap: 6px; flex-wrap: wrap; }
        .btn {
          all: unset; cursor: pointer;
          padding: 4px 9px; border-radius: 6px; font-size: 11px; font-weight: 600;
          background: #16231e; color: #eef4f0; border: 1px solid #243830;
        }
        .btn:hover { background: #1e3129; }
        .btn.primary { background: #0f7657; border-color: #0f7657; color: #fff; }
        .hover-tip {
          position: fixed; pointer-events: none; max-width: 340px;
          background: rgba(11, 20, 17, 0.94); color: #eef4f0;
          border: 1px solid rgba(16,185,129,0.5); border-radius: 10px;
          padding: 8px 10px; font-size: 12.5px; line-height: 1.45;
          box-shadow: 0 12px 28px rgba(0,0,0,0.4);
          display: none; white-space: pre-wrap;
        }
        .toast {
          position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%);
          background: #0d1411; color: #eef4f0;
          border: 1px solid #10b981; border-radius: 999px;
          padding: 8px 16px; font-size: 12.5px; font-weight: 600;
          box-shadow: 0 10px 26px rgba(0,0,0,0.4);
          display: none;
        }
      </style>
      <button class="sel-icon" id="sel-icon" type="button" title="Dịch bằng Gemini">W</button>
      <div class="card" id="sel-card">
        <div class="card-head">
          <span>Wipe Gemini · Dịch nhanh</span>
          <button class="close" id="card-close" type="button">✕</button>
        </div>
        <div class="orig" id="card-orig"></div>
        <div class="trans" id="card-trans"></div>
        <div class="actions">
          <button class="btn primary" id="btn-explain" type="button">✨ Giải thích ngữ pháp</button>
          <button class="btn" id="btn-tts" type="button">🔊 Đọc</button>
          <button class="btn" id="btn-copy" type="button">⧉ Copy</button>
        </div>
        <div class="explain" id="card-explain"></div>
      </div>
      <div class="hover-tip" id="hover-tip"></div>
      <div class="toast" id="toast"></div>
    `;

    this._host = host;
    this._shadow = shadow;
    document.body.appendChild(host);
    this._bindEvents();
  }

  _bindEvents() {
    const s = this._shadow;
    const icon = s.getElementById("sel-icon");
    const card = s.getElementById("sel-card");

    s.getElementById("card-close").addEventListener("click", () => {
      card.style.display = "none";
    });

    icon.addEventListener("click", (e) => {
      e.stopPropagation();
      const x = parseFloat(icon.style.left) || 120;
      const y = parseFloat(icon.style.top) || 120;
      icon.style.display = "none";
      this.openSelectionCard(this._currentSelection, x, y);
    });

    s.getElementById("btn-copy").addEventListener("click", async () => {
      if (!this._lastTranslated) return;
      await navigator.clipboard.writeText(this._lastTranslated).catch(() => {});
      this.showToast("Đã sao chép bản dịch");
    });

    s.getElementById("btn-tts").addEventListener("click", async () => {
      const settings = await this._getSettings();
      speakText(this._lastTranslated || this._currentSelection, settings.targetLang);
    });

    s.getElementById("btn-explain").addEventListener("click", async () => {
      const expEl = s.getElementById("card-explain");
      expEl.style.display = "block";
      expEl.textContent = "Đang phân tích ngữ pháp & từ vựng…";
      const settings = await this._getSettings();
      const res = await sendMessageSafe({
        type: "EXPLAIN_TEXT",
        text: this._currentSelection,
        translatedText: this._lastTranslated,
        targetLang: settings.targetLang
      });
      expEl.textContent = res?.ok ? res.explanation : `⚠ ${res?.error || "Không thể giải thích."}`;
    });

    document.addEventListener("mouseup", (e) => this._onMouseUp(e));
    document.addEventListener("mousedown", (e) => {
      if (e.composedPath().includes(this._host)) return;
      icon.style.display = "none";
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Alt") this._altDown = true;
      if (e.key === "Escape") {
        card.style.display = "none";
        icon.style.display = "none";
        s.getElementById("hover-tip").style.display = "none";
      }
    });
    document.addEventListener("keyup", (e) => {
      if (e.key === "Alt") {
        this._altDown = false;
        clearTimeout(this._hoverTimer);
        s.getElementById("hover-tip").style.display = "none";
        this._lastHoverEl = null;
      }
    });
    document.addEventListener("mousemove", (e) => this._onHoverMove(e), { passive: true });
  }

  async _onMouseUp(e) {
    if (e.composedPath().includes(this._host)) return;
    const settings = await this._getSettings();
    if (!settings.enableSelectionTranslate) return;

    const sel = window.getSelection();
    const text = sel?.toString().trim() || "";
    const icon = this._shadow.getElementById("sel-icon");

    if (text.length < 2 || text.length > 4000) {
      icon.style.display = "none";
      return;
    }

    this._currentSelection = text;
    const left = Math.max(12, Math.min(window.innerWidth - 44, e.clientX + 10));
    const top = Math.max(12, Math.min(window.innerHeight - 44, e.clientY - 36));
    icon.style.left = `${left}px`;
    icon.style.top = `${top}px`;
    icon.style.display = "inline-flex";
  }

  async openSelectionCard(text, clientX = 120, clientY = 120) {
    const clean = String(text || "").trim();
    if (!clean) return;
    this._currentSelection = clean;
    this._lastTranslated = "";

    const s = this._shadow;
    const card = s.getElementById("sel-card");
    const orig = s.getElementById("card-orig");
    const trans = s.getElementById("card-trans");
    const exp = s.getElementById("card-explain");

    orig.textContent = clean.length > 260 ? `${clean.slice(0, 260)}…` : clean;
    trans.textContent = "Đang dịch bằng Gemini…";
    exp.style.display = "none";
    exp.textContent = "";

    const left = Math.max(12, Math.min(window.innerWidth - 376, clientX));
    const top = Math.max(12, Math.min(window.innerHeight - 280, clientY + 10));
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    card.style.display = "block";

    const settings = await this._getSettings();
    const res = await sendMessageSafe({
      type: "TRANSLATE_SINGLE_TEXT",
      text: clean,
      pageTitle: document.title,
      sourceLang: settings.sourceLang,
      targetLang: settings.targetLang,
      webStyle: settings.webStyle
    });

    if (res?.ok) {
      this._lastTranslated = res.translated || "";
      trans.textContent = this._lastTranslated || "(Không có kết quả)";
    } else {
      trans.textContent = `⚠ ${res?.error || "Lỗi dịch văn bản."}`;
    }
  }

  async _onHoverMove(e) {
    if (!this._altDown) return;
    const settings = await this._getSettings();
    if (!settings.enableHoverTranslate) return;

    const target = document.elementFromPoint(e.clientX, e.clientY);
    if (!target || target === this._lastHoverEl || target.closest?.("#wipe-gemini-quick-host")) return;
    if (["HTML", "BODY", "SCRIPT", "STYLE", "IMG", "CANVAS"].includes(target.tagName)) return;

    const text = (target.innerText || "").trim();
    if (text.length < 4 || text.length > 1200) return;

    this._lastHoverEl = target;
    clearTimeout(this._hoverTimer);
    const tip = this._shadow.getElementById("hover-tip");

    this._hoverTimer = setTimeout(async () => {
      if (!this._altDown) return;
      tip.style.left = `${Math.max(12, Math.min(window.innerWidth - 356, e.clientX + 14))}px`;
      tip.style.top = `${Math.max(12, Math.min(window.innerHeight - 160, e.clientY + 14))}px`;
      tip.textContent = "Đang dịch…";
      tip.style.display = "block";

      const res = await sendMessageSafe({
        type: "TRANSLATE_SINGLE_TEXT",
        text,
        pageTitle: document.title,
        sourceLang: settings.sourceLang,
        targetLang: settings.targetLang,
        webStyle: settings.webStyle
      });
      if (!this._altDown) return;
      tip.textContent = res?.ok ? res.translated : `⚠ ${res?.error || "Lỗi"}`;
    }, 220);
  }

  async translateActiveInput() {
    const settings = await this._getSettings();
    if (!settings.enableInputTranslate) return;

    const active = document.activeElement;
    if (!active) {
      this.showToast("Hãy đặt con trỏ vào ô nhập liệu trước khi nhấn Alt+Q");
      return;
    }

    const isTextField =
      active.tagName === "TEXTAREA" ||
      (active.tagName === "INPUT" && ["text", "search", "url", "email", ""].includes((active.type || "").toLowerCase()));
    const isEditable = active.isContentEditable;

    if (!isTextField && !isEditable) {
      this.showToast("Alt+Q chỉ dùng trong ô nhập liệu (input/textarea/contenteditable)");
      return;
    }

    const source = isTextField ? active.value.trim() : active.innerText.trim();
    if (!source) return;

    this.showToast("Đang dịch nội dung ô nhập…");
    const res = await sendMessageSafe({
      type: "TRANSLATE_SINGLE_TEXT",
      text: source,
      pageTitle: document.title,
      sourceLang: settings.sourceLang,
      targetLang: settings.targetLang,
      webStyle: settings.webStyle
    });

    if (!res?.ok || !res.translated) {
      this.showToast(`⚠ ${res?.error || "Không dịch được"}`, 2800);
      return;
    }

    if (isTextField) {
      const setter = Object.getOwnPropertyDescriptor(active.constructor.prototype, "value")?.set;
      if (setter) setter.call(active, res.translated);
      else active.value = res.translated;
      active.dispatchEvent(new Event("input", { bubbles: true }));
      active.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      active.innerText = res.translated;
      active.dispatchEvent(new Event("input", { bubbles: true }));
    }
    this.showToast("Đã dịch xong ngay tại chỗ ✓");
  }

  showToast(message, durationMs = 2000) {
    const toast = this._shadow?.getElementById("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.style.display = "block";
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      toast.style.display = "none";
    }, durationMs);
  }
}
