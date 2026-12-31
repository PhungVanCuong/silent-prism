/**
 * AdGuard-Grade 6-Category Cosmetic, Anti-Adblock, Pop-under & Element Picker Content Script (`adblock-content.js`).
 * Registered dynamically via MV3 `chrome.scripting.registerContentScripts` when AdBlock is ON.
 * 100% independent of Comic Translate (ZERO translation DOM, ZERO selection/mouse-text listeners).
 */
(function () {
  "use strict";
  if (globalThis.__WIPE_ADBLOCK_CONTENT_INIT__) return;
  globalThis.__WIPE_ADBLOCK_CONTENT_INIT__ = true;

  const STYLE_ID = "wipe-coccoc-adblock-css";
  const CUSTOM_STYLE_ID = "wipe-adguard-user-css";
  const PICKER_HOST_ID = "wipe-adguard-picker-host";
  const SETTINGS_KEY = "wipe_gemini_settings_v1";

  const SAFE_HOSTS = [
    "mangadex.org",
    "mangaplus.shueisha.co.jp",
    "webtoons.com",
    "generativelanguage.googleapis.com",
    "aistudio.google.com",
    "api.openai.com",
    "api.anthropic.com",
    "openrouter.ai",
    "api.groq.com",
    "api.deepseek.com",
    "open.bigmodel.cn",
    "api.siliconflow.cn"
  ];
  const AD_POPUP_RE =
    /(doubleclick|googlesyndication|popads|popcash|propeller|adsterra|exoclick|mgid|taboola|outbrain|monetag|admaven|hilltopads|clickadu|admicro\.vn|adx\.vn|1xbet|8xbet|kubet|jun88|hi88|789bet|f8bet|shbet|sunwin|go88|hitclub|popunder|aff_id|clickid)/i;

  const BASE_COSMETIC_CSS = `
    ins.adsbygoogle,
    iframe[src*="doubleclick.net"],
    iframe[src*="googlesyndication.com"],
    iframe[src*="exoclick.com"],
    iframe[src*="adsterra"],
    iframe[src*="mgid.com"],
    iframe[src*="taboola.com"],
    iframe[src*="outbrain.com"],
    iframe[src*="popads"],
    div[id^="google_ads_iframe"],
    div[id*="taboola-"],
    div[class*="taboola-"],
    div[id*="mgid"],
    .ad-banner:not([data-wipe-gemini-overlay]),
    .ads-banner:not([data-wipe-gemini-overlay]),
    .banner-ads:not([data-wipe-gemini-overlay]),
    .sidebar-ads:not([data-wipe-gemini-overlay]) {
      display: none !important;
      visibility: hidden !important;
      opacity: 0 !important;
      pointer-events: none !important;
      height: 0 !important;
      max-height: 0 !important;
      overflow: hidden !important;
    }
  `;

  const VN_COSMETIC_CSS = `
    iframe[src*="admicro.vn"],
    a[href*="1xbet"] img,
    a[href*="8xbet"] img,
    a[href*="kubet"] img,
    a[href*="jun88"] img,
    a[href*="hi88"] img,
    a[href*="789bet"] img,
    a[href*="f8bet"] img,
    a[href*="shbet"] img,
    a[href*="sunwin"] img,
    a[href*="go88"] img {
      display: none !important;
      visibility: hidden !important;
      opacity: 0 !important;
      pointer-events: none !important;
      height: 0 !important;
      max-height: 0 !important;
      overflow: hidden !important;
    }
  `;

  const ANNOYANCE_COSMETIC_CSS = `
    .ad-sticky-bottom:not([data-wipe-gemini-overlay]),
    .sticky-ad:not([data-wipe-gemini-overlay]),
    .floating-ad:not([data-wipe-gemini-overlay]),
    .floating-ads:not([data-wipe-gemini-overlay]),
    .ads-floating:not([data-wipe-gemini-overlay]),
    .popup-ads:not([data-wipe-gemini-overlay]),
    .catfish-ad:not([data-wipe-gemini-overlay]),
    .catfish-banner:not([data-wipe-gemini-overlay]),
    #catfish:not([data-wipe-gemini-overlay]),
    #catfish-ad:not([data-wipe-gemini-overlay]),
    .balloon-ad:not([data-wipe-gemini-overlay]),
    .anti-adblock:not([data-wipe-gemini-overlay]),
    .adblock-modal:not([data-wipe-gemini-overlay]),
    #adblock-notice:not([data-wipe-gemini-overlay]),
    .fc-ab-root:not([data-wipe-gemini-overlay]) {
      display: none !important;
      visibility: hidden !important;
      opacity: 0 !important;
      pointer-events: none !important;
      height: 0 !important;
      max-height: 0 !important;
      overflow: hidden !important;
    }
  `;

  let activeSettings = {};
  let pickerCleanup = null;

  function cleanHost(h) {
    return String(h || "").toLowerCase().replace(/^www\./, "");
  }

  function isWhitelisted(host, list) {
    const cur = cleanHost(host);
    if (!cur || !Array.isArray(list)) return false;
    return list.some((entry) => {
      const w = cleanHost(entry);
      return w && (cur === w || cur.endsWith(`.${w}`));
    });
  }

  function injectStyle(id, cssText) {
    let el = document.getElementById(id);
    if (!cssText || !cssText.trim()) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement("style");
      el.id = id;
      el.setAttribute("data-wipe-ext", "1");
      (document.head || document.documentElement).appendChild(el);
    }
    el.textContent = cssText;
  }

  function buildUserCosmeticCss(host, customRules) {
    const selectors = [];
    for (const raw of customRules || []) {
      const line = String(raw || "").trim();
      const idx = line.indexOf("##");
      if (idx === -1) continue;
      const dom = cleanHost(line.slice(0, idx));
      const sel = line.slice(idx + 2).trim();
      if (!sel) continue;
      if (!dom || host === dom || host.endsWith(`.${dom}`)) {
        selectors.push(sel);
      }
    }
    if (selectors.length === 0) return "";
    return `${selectors.join(",\n")} {\n  display: none !important;\n  visibility: hidden !important;\n  opacity: 0 !important;\n  pointer-events: none !important;\n}`;
  }

  function installAntiAdblockScriptlet() {
    try {
      if (typeof window.canRunAds === "undefined") {
        Object.defineProperty(window, "canRunAds", { value: true, writable: true, configurable: true });
      }
      if (typeof window.isAdBlockActive === "undefined") {
        Object.defineProperty(window, "isAdBlockActive", { value: false, writable: true, configurable: true });
      }
    } catch {
      // non-fatal
    }
  }

  function installPopunderGuard() {
    if (globalThis.__WIPE_POPUP_GUARD__) return;
    globalThis.__WIPE_POPUP_GUARD__ = true;
    const origOpen = window.open;
    if (typeof origOpen === "function") {
      window.open = function (url, target, features) {
        const cats = activeSettings?.adblockCategories || {};
        if (activeSettings?.adblockEnabled !== false && cats.popunder !== false) {
          const s = String(url || "");
          const isSafe = SAFE_HOSTS.some((h) => s.toLowerCase().includes(h));
          if (!isSafe && (AD_POPUP_RE.test(s) || /^(intent:|market:|shopee:|lazada:|tiktok:)/i.test(s))) {
            return null;
          }
        }
        return origOpen.call(window, url, target, features);
      };
    }

    // Click hijack guard for betting/popunder anchor redirects
    document.addEventListener(
      "click",
      (ev) => {
        const cats = activeSettings?.adblockCategories || {};
        if (activeSettings?.adblockEnabled === false || cats.popunder === false) return;
        const host = cleanHost(location.hostname);
        if (isWhitelisted(host, activeSettings?.adblockWhitelist || [])) return;
        const a = ev.target?.closest?.("a[href]");
        if (!a) return;
        const href = String(a.getAttribute("href") || "").trim();
        if (!href) return;
        const isSafe = SAFE_HOSTS.some((h) => href.toLowerCase().includes(h));
        if (!isSafe && (/^(intent:|market:|shopee:|lazada:|tiktok:)/i.test(href) || AD_POPUP_RE.test(href))) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      },
      true
    );
  }

  function applyFromSettings(raw) {
    activeSettings = raw || {};
    const enabled = activeSettings.adblockEnabled !== false;
    const host = cleanHost(location.hostname);
    if (!enabled || isWhitelisted(host, activeSettings.adblockWhitelist || [])) {
      injectStyle(STYLE_ID, "");
      injectStyle(CUSTOM_STYLE_ID, "");
      return;
    }

    const cats = {
      base: true,
      vietnam: true,
      privacy: true,
      annoyances: true,
      popunder: true,
      custom: true,
      ...(activeSettings.adblockCategories || {})
    };

    const parts = [];
    if (cats.base) parts.push(BASE_COSMETIC_CSS);
    if (cats.vietnam) parts.push(VN_COSMETIC_CSS);
    if (cats.annoyances) {
      parts.push(ANNOYANCE_COSMETIC_CSS);
      installAntiAdblockScriptlet();
    }
    injectStyle(STYLE_ID, parts.join("\n"));

    const userCss = cats.custom ? buildUserCosmeticCss(host, activeSettings.adblockCustomRules || []) : "";
    injectStyle(CUSTOM_STYLE_ID, userCss);

    if (cats.popunder) installPopunderGuard();
  }

  function computeCleanCssSelector(el) {
    if (!el || el.nodeType !== 1) return "";
    if (el.id && /^[A-Za-z_][\w-]{1,64}$/.test(el.id)) {
      return `#${CSS.escape(el.id)}`;
    }
    const tag = el.tagName.toLowerCase();
    const classes = [...(el.classList || [])]
      .filter((c) => c && /^[A-Za-z_][\w-]{1,48}$/.test(c) && !/^hover|active|focus/i.test(c))
      .slice(0, 2);
    if (classes.length > 0) {
      const candidate = `${tag}.${classes.map((c) => CSS.escape(c)).join(".")}`;
      if (document.querySelectorAll(candidate).length <= 6) return candidate;
    }
    // Build short parent > child path
    const parts = [];
    let cur = el;
    for (let depth = 0; cur && depth < 3 && cur !== document.body; depth++) {
      let seg = cur.tagName.toLowerCase();
      if (cur.id && /^[A-Za-z_][\w-]{1,64}$/.test(cur.id)) {
        parts.unshift(`#${CSS.escape(cur.id)}`);
        break;
      }
      const cls = [...(cur.classList || [])].find((c) => /^[A-Za-z_][\w-]{1,40}$/.test(c));
      if (cls) seg += `.${CSS.escape(cls)}`;
      parts.unshift(seg);
      cur = cur.parentElement;
    }
    return parts.join(" > ");
  }

  function saveUserCosmeticRule(ruleLine) {
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.get(SETTINGS_KEY, (res) => {
          const cur = res?.[SETTINGS_KEY] || {};
          const existing = Array.isArray(cur.adblockCustomRules) ? cur.adblockCustomRules.slice() : [];
          if (!existing.includes(ruleLine)) existing.push(ruleLine);
          chrome.storage.local.set({
            [SETTINGS_KEY]: { ...cur, adblockCustomRules: existing }
          });
        });
      }
    } catch {
      // non-fatal
    }
  }

  /**
   * AdGuard-style Interactive Element Picker:
   * Uses `pointermove` + `click` + `keydown` (Escape) inside a Shadow DOM overlay
   * so users can point-and-click ANY annoying banner and save `domain##selector` permanently!
   */
  function startElementPicker() {
    if (pickerCleanup) pickerCleanup();
    const host = document.createElement("div");
    host.id = PICKER_HOST_ID;
    host.setAttribute("data-wipe-gemini-overlay", "1");
    host.setAttribute("data-wipe-ext", "1");
    host.style.cssText = "position:fixed;inset:0;z-index:2147483645;pointer-events:none;";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host { all: initial; color-scheme: dark; forced-color-adjust: none; }
        .box {
          position: fixed; pointer-events: none;
          border: 2.5px solid #10B981;
          background: rgba(16, 185, 129, 0.18);
          border-radius: 6px; transition: all 0.05s ease;
          display: none;
        }
        .hud {
          position: fixed; top: 14px; left: 50%; transform: translateX(-50%);
          background: #0F172A; color: #F8FAFC;
          border: 1.5px solid #10B981; border-radius: 999px;
          padding: 8px 16px; font: 700 12.5px/1.3 system-ui, sans-serif;
          display: flex; align-items: center; gap: 10px;
          box-shadow: 0 12px 32px rgba(0,0,0,0.55); pointer-events: auto;
        }
        .hud code {
          background: #1E293B; color: #FDE047; padding: 2px 7px; border-radius: 6px;
          font-size: 11.5px; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .hud button {
          all: unset; cursor: pointer; padding: 4px 10px; border-radius: 999px;
          background: #991B1B !important; color: #FFFFFF !important;
          border: 1px solid #F87171 !important; font-size: 11.5px; font-weight: 700;
        }
      </style>
      <div class="box" id="hl-box"></div>
      <div class="hud">
        <span>🎯 Bấm vào quảng cáo để chặn</span>
        <code id="hl-sel">Di chuột vào phần tử…</code>
        <button id="hl-cancel" type="button">Hủy (ESC)</button>
      </div>
    `;
    document.body.appendChild(host);

    const hlBox = shadow.getElementById("hl-box");
    const hlSel = shadow.getElementById("hl-sel");
    const cancelBtn = shadow.getElementById("hl-cancel");
    let hoveredEl = null;

    const cleanup = () => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKeyDown, true);
      host.remove();
      pickerCleanup = null;
    };

    const onPointerMove = (e) => {
      const target = document.elementFromPoint(e.clientX, e.clientY);
      if (!target || target === host || target.closest?.(`#${PICKER_HOST_ID}`) || target.hasAttribute?.("data-wipe-gemini-overlay")) {
        return;
      }
      hoveredEl = target;
      const r = target.getBoundingClientRect();
      hlBox.style.display = "block";
      hlBox.style.left = `${r.left}px`;
      hlBox.style.top = `${r.top}px`;
      hlBox.style.width = `${r.width}px`;
      hlBox.style.height = `${r.height}px`;
      hlSel.textContent = computeCleanCssSelector(target) || target.tagName.toLowerCase();
    };

    const onClick = (e) => {
      if (e.composedPath?.().includes(cancelBtn)) return;
      e.preventDefault();
      e.stopPropagation();
      const target = hoveredEl || e.target;
      const sel = computeCleanCssSelector(target);
      if (sel) {
        const domain = cleanHost(location.hostname);
        const rule = domain ? `${domain}##${sel}` : `##${sel}`;
        saveUserCosmeticRule(rule);
        if (target && target.style) target.style.setProperty("display", "none", "important");
      }
      cleanup();
    };

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cleanup();
      }
    };

    cancelBtn.addEventListener("click", cleanup);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKeyDown, true);
    pickerCleanup = cleanup;
  }

  // Expose helper for Android WebView evaluateJavascript invocation
  globalThis.__wipeStartAdblockPicker = startElementPicker;

  try {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      chrome.storage.local.get(SETTINGS_KEY, (res) => {
        applyFromSettings(res?.[SETTINGS_KEY]);
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[SETTINGS_KEY]) {
          applyFromSettings(changes[SETTINGS_KEY].newValue);
        }
      });
    }
    if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (msg?.type === "ADBLOCK_START_PICKER") {
          startElementPicker();
          sendResponse({ ok: true });
          return false;
        }
        return false;
      });
    }
  } catch {
    // non-fatal
  }
})();
