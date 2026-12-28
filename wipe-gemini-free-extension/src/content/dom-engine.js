import { buildTextBatches } from "../shared/batching.js";
import { sendMessageSafe } from "../shared/runtime-bridge.js";

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "SVG",
  "CANVAS",
  "CODE",
  "PRE",
  "KBD",
  "SAMP",
  "VAR",
  "TEXTAREA",
  "INPUT",
  "SELECT",
  "OPTION",
  "BUTTON",
  "IFRAME",
  "VIDEO",
  "AUDIO",
  "MATH",
  "HEAD",
  "META",
  "LINK"
]);

const BLOCK_TAGS = new Set([
  "P",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "BLOCKQUOTE",
  "FIGCAPTION",
  "TD",
  "TH",
  "DT",
  "DD",
  "ARTICLE",
  "DIV",
  "SECTION",
  "MAIN",
  "SPAN"
]);

export class UniversalDomEngine {
  constructor(getSettings) {
    this._getSettings = getSettings;
    this._enabled = false;
    this._displayMode = "bilingual"; // bilingual | replace
    this._observer = null;
    this._mutationObserver = null;
    this._mutationTimer = null;
    this._processed = new WeakSet();
    this._queued = new WeakSet();
    this._pendingNodes = [];
    this._flushTimer = null;
    this._originals = new WeakMap(); // el -> { nodes: Array<{node, text}> }
    this._translatedElements = new Set();
    this._bilingualNodes = new Set();
    this._styleTag = null;
    this._inFlight = false;
  }

  get enabled() {
    return this._enabled;
  }

  _injectStyles(settings) {
    const style = settings?.bilingualStyle || {};
    const borderColor = style.borderColor || "#0f7657";
    const bgLight = style.bgLight || "rgba(15, 118, 87, 0.06)";
    const bgDark = style.bgDark || "rgba(16, 185, 129, 0.12)";
    const fontSizePercent = Math.max(75, Math.min(130, Number(style.fontSizePercent) || 95));
    const fontStyle = style.italic ? "italic" : "normal";

    const css = `
      wipe-bi {
        display: block;
        margin: 6px 0 8px 0;
        padding: 6px 10px;
        border-left: 3px solid ${borderColor};
        background: ${bgLight};
        border-radius: 0 6px 6px 0;
        font-size: ${fontSizePercent}%;
        font-style: ${fontStyle};
        line-height: 1.55;
        color: inherit;
        white-space: pre-wrap;
        word-break: break-word;
        position: relative;
        font-family: 'Be Vietnam Pro', system-ui, -apple-system, 'Segoe UI', sans-serif;
      }
      @media (prefers-color-scheme: dark) {
        wipe-bi { background: ${bgDark}; }
      }
      wipe-bi .wipe-bi-actions {
        display: inline-flex;
        gap: 4px;
        margin-left: 8px;
        opacity: 0.45;
        vertical-align: middle;
        transition: opacity 0.15s ease;
      }
      wipe-bi:hover .wipe-bi-actions {
        opacity: 1;
      }
      wipe-bi button.wipe-bi-btn {
        all: unset;
        cursor: pointer;
        font-size: 11px;
        padding: 1px 5px;
        border-radius: 4px;
        border: 1px solid currentColor;
        line-height: 1.3;
        opacity: 0.85;
      }
      wipe-bi button.wipe-bi-btn:hover {
        opacity: 1;
      }
      wipe-bi[data-loading="1"] {
        opacity: 0.65;
        font-style: italic;
      }
    `;

    if (!this._styleTag) {
      this._styleTag = document.createElement("style");
      this._styleTag.id = "wipe-gemini-bilingual-style";
      document.documentElement.appendChild(this._styleTag);
    }
    this._styleTag.textContent = css;
  }

  async start(displayMode = null) {
    const settings = await this._getSettings();
    if (displayMode) this._displayMode = displayMode;
    else this._displayMode = settings.webDisplayMode || "bilingual";

    if (this._enabled) {
      this._injectStyles(settings);
      this._scanSubtree(document.body);
      return;
    }

    this._enabled = true;
    this._injectStyles(settings);

    this._observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target;
          this._observer?.unobserve(el);
          if (!this._processed.has(el) && !this._queued.has(el)) {
            this._queued.add(el);
            this._pendingNodes.push(el);
            this._scheduleFlush();
          }
        }
      },
      { rootMargin: "200px 0px 900px 0px", threshold: 0.01 }
    );

    this._mutationObserver = new MutationObserver((mutations) => {
      if (!this._enabled) return;
      let added = false;
      for (const m of mutations) {
        if (m.addedNodes?.length) {
          for (const node of m.addedNodes) {
            if (node.nodeType === Node.ELEMENT_NODE && node.tagName !== "WIPE-BI") {
              added = true;
              break;
            }
          }
        }
        if (added) break;
      }
      if (added) {
        clearTimeout(this._mutationTimer);
        this._mutationTimer = setTimeout(() => {
          this._scanSubtree(document.body);
        }, 350);
      }
    });

    this._mutationObserver.observe(document.body, {
      childList: true,
      subtree: true
    });

    this._scanSubtree(document.body);
  }

  setDisplayMode(mode) {
    if (mode !== "bilingual" && mode !== "replace") return;
    if (this._displayMode === mode) return;
    this._displayMode = mode;
    if (this._enabled) {
      this.restore();
      this.start(mode);
    }
  }

  refreshStyles(settings) {
    if (this._styleTag) this._injectStyles(settings);
  }

  restore() {
    this._enabled = false;
    this._observer?.disconnect();
    this._observer = null;
    this._mutationObserver?.disconnect();
    this._mutationObserver = null;
    clearTimeout(this._mutationTimer);
    clearTimeout(this._flushTimer);
    this._pendingNodes = [];

    for (const bi of this._bilingualNodes) {
      bi.remove();
    }
    this._bilingualNodes.clear();

    for (const el of this._translatedElements) {
      const saved = this._originals.get(el);
      if (saved?.nodes) {
        for (const { node, text } of saved.nodes) {
          if (node && node.parentNode) node.nodeValue = text;
        }
      }
      el.removeAttribute("data-wipe-translated");
    }
    this._translatedElements.clear();
    this._processed = new WeakSet();
    this._queued = new WeakSet();
  }

  _isInsideIgnoredContext(el) {
    let cur = el;
    while (cur && cur !== document.documentElement) {
      if (SKIP_TAGS.has(cur.tagName)) return true;
      if (cur.tagName === "WIPE-BI") return true;
      if (cur.isContentEditable) return true;
      if (cur.id?.startsWith("wipe-gemini-")) return true;
      if (cur.getAttribute?.("translate") === "no") return true;
      cur = cur.parentElement;
    }
    return false;
  }

  _isVisible(el) {
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  _hasBlockChildren(el) {
    for (const child of el.children) {
      if (child.tagName === "WIPE-BI") continue;
      if (["P", "DIV", "ARTICLE", "SECTION", "UL", "OL", "TABLE", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6"].includes(child.tagName)) {
        return true;
      }
    }
    return false;
  }

  _collectTextNodes(el) {
    const nodes = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (SKIP_TAGS.has(parent.tagName) || parent.closest("wipe-bi, script, style, code, pre, svg")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = walker.nextNode())) {
      nodes.push(n);
    }
    return nodes;
  }

  _isTranslatableText(text) {
    const trimmed = String(text || "").trim();
    if (trimmed.length < 3) return false;
    // Skip pure numbers, symbols, timestamps, URLs
    if (/^[\d\s.,:/\-+%$€¥₫#()\[\]{}@|•·—–!?*]+$/.test(trimmed)) return false;
    if (/^https?:\/\/\S+$/i.test(trimmed)) return false;
    return true;
  }

  _scanSubtree(root) {
    if (!root || !this._enabled) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode: (el) => {
        if (SKIP_TAGS.has(el.tagName) || el.tagName === "WIPE-BI") return NodeFilter.FILTER_REJECT;
        if (el.id?.startsWith("wipe-gemini-")) return NodeFilter.FILTER_REJECT;
        if (this._processed.has(el) || this._queued.has(el)) return NodeFilter.FILTER_SKIP;
        if (el.dataset?.wipeTranslated) return NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let el;
    while ((el = walker.nextNode())) {
      if (!BLOCK_TAGS.has(el.tagName)) continue;
      if (el.tagName === "SPAN" && el.parentElement && BLOCK_TAGS.has(el.parentElement.tagName) && !this._hasBlockChildren(el.parentElement)) {
        continue;
      }
      if (this._hasBlockChildren(el)) continue;
      if (this._isInsideIgnoredContext(el)) continue;
      if (!this._isVisible(el)) continue;

      const textNodes = this._collectTextNodes(el);
      const joined = textNodes.map((n) => n.nodeValue).join("").trim();
      if (!this._isTranslatableText(joined)) continue;

      this._observer?.observe(el);
    }
  }

  _scheduleFlush() {
    clearTimeout(this._flushTimer);
    this._flushTimer = setTimeout(() => this._flushQueue(), 120);
  }

  async _flushQueue() {
    if (!this._enabled || this._inFlight || this._pendingNodes.length === 0) return;
    this._inFlight = true;

    const batchCandidates = this._pendingNodes.splice(0, 60);
    const items = [];
    for (const el of batchCandidates) {
      if (!el.isConnected || this._processed.has(el)) continue;
      const textNodes = this._collectTextNodes(el);
      const fullText = textNodes.map((n) => n.nodeValue).join("").replace(/\s+/g, " ").trim();
      if (!this._isTranslatableText(fullText)) continue;
      items.push({ el, textNodes, text: fullText });
    }

    const batches = buildTextBatches(items, { maxChars: 2100, maxItems: 22 });
    const settings = await this._getSettings();

    for (const batch of batches) {
      if (!this._enabled) break;
      try {
        // Show subtle loading placeholders in bilingual mode
        const placeholders = [];
        if (this._displayMode === "bilingual") {
          for (const item of batch) {
            const ph = document.createElement("wipe-bi");
            ph.setAttribute("data-loading", "1");
            ph.textContent = "Đang dịch…";
            item.el.insertAdjacentElement("afterend", ph);
            this._bilingualNodes.add(ph);
            placeholders.push(ph);
          }
        }

        const res = await sendMessageSafe({
          type: "TRANSLATE_TEXT_BATCH",
          texts: batch.map((b) => b.text),
          pageTitle: document.title,
          sourceLang: settings.sourceLang,
          targetLang: settings.targetLang,
          webStyle: settings.webStyle,
          priority: 1
        });

        if (!this._enabled) {
          for (const ph of placeholders) {
            ph.remove();
            this._bilingualNodes.delete(ph);
          }
          break;
        }

        if (!res?.ok) {
          for (const ph of placeholders) {
            ph.textContent = `⚠ ${res?.error || "Lỗi dịch"}`;
            ph.removeAttribute("data-loading");
          }
          continue;
        }

        const translations = res.translations || [];
        for (let i = 0; i < batch.length; i++) {
          const item = batch[i];
          const translated = String(translations[i] || "").trim();
          this._processed.add(item.el);
          this._translatedElements.add(item.el);
          item.el.setAttribute("data-wipe-translated", "1");

          if (this._displayMode === "bilingual") {
            const bi = placeholders[i];
            if (bi) {
              bi.removeAttribute("data-loading");
              bi.textContent = translated || item.text;
              const actions = document.createElement("span");
              actions.className = "wipe-bi-actions";

              const speakBtn = document.createElement("button");
              speakBtn.className = "wipe-bi-btn";
              speakBtn.type = "button";
              speakBtn.title = "Đọc phát âm (TTS)";
              speakBtn.textContent = "🔊";
              speakBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                speakText(translated || item.text, settings.targetLang);
              });

              const copyBtn = document.createElement("button");
              copyBtn.className = "wipe-bi-btn";
              copyBtn.type = "button";
              copyBtn.title = "Sao chép bản dịch";
              copyBtn.textContent = "⧉";
              copyBtn.addEventListener("click", async (e) => {
                e.stopPropagation();
                await navigator.clipboard.writeText(translated || item.text).catch(() => {});
                copyBtn.textContent = "✓";
                setTimeout(() => (copyBtn.textContent = "⧉"), 1000);
              });

              actions.append(speakBtn, copyBtn);
              bi.appendChild(actions);
            }
          } else {
            // Replace mode: preserve inline tags (<a>, <strong>, <em>, <span>)
            this._applyInlinePreservingReplace(item.el, item.textNodes, translated || item.text);
          }
        }
      } catch (err) {
        console.warn("[Wipe Gemini DOM] Batch failed:", err?.message || err);
      }
    }

    this._inFlight = false;
    if (this._enabled && this._pendingNodes.length > 0) {
      this._scheduleFlush();
    }
  }

  /**
   * Preserves inline elements (<a>, <strong>, <em>, <span>) by distributing
   * translated text proportionally across existing text nodes while saving originals.
   */
  _applyInlinePreservingReplace(el, textNodes, translated) {
    if (!textNodes.length) return;
    if (!this._originals.has(el)) {
      this._originals.set(el, {
        nodes: textNodes.map((node) => ({ node, text: node.nodeValue }))
      });
    }

    if (textNodes.length === 1) {
      textNodes[0].nodeValue = translated;
      return;
    }

    const totalOrigLen = textNodes.reduce((sum, n) => sum + n.nodeValue.trim().length, 0);
    if (totalOrigLen === 0) {
      textNodes[0].nodeValue = translated;
      return;
    }

    const words = translated.split(/\s+/);
    let wordCursor = 0;

    for (let i = 0; i < textNodes.length; i++) {
      const node = textNodes[i];
      const lead = node.nodeValue.match(/^\s*/)?.[0] || "";
      const trail = node.nodeValue.match(/\s*$/)?.[0] || "";

      if (i === textNodes.length - 1) {
        node.nodeValue = lead + words.slice(wordCursor).join(" ") + trail;
      } else {
        const ratio = node.nodeValue.trim().length / totalOrigLen;
        const count = Math.max(1, Math.round(words.length * ratio));
        const slice = words.slice(wordCursor, Math.min(words.length, wordCursor + count));
        wordCursor += slice.length;
        node.nodeValue = lead + slice.join(" ") + trail;
      }
    }
  }
}

export function speakText(text, langCode = "vi") {
  if (!("speechSynthesis" in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const map = {
      vi: "vi-VN",
      en: "en-US",
      ja: "ja-JP",
      ko: "ko-KR",
      "zh-CN": "zh-CN",
      "zh-TW": "zh-TW",
      fr: "fr-FR",
      de: "de-DE",
      es: "es-ES",
      th: "th-TH",
      id: "id-ID",
      ru: "ru-RU"
    };
    utter.lang = map[langCode] || langCode || "vi-VN";
    utter.rate = 1.02;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech errors
  }
}
