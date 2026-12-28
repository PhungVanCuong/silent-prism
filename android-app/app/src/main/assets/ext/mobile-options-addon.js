/**
 * Mobile Options Add-On (Android WebView Settings Tab):
 *  - Adds Android Storage Access Framework (SAF) JSON Export hook
 *  - Adds "Cập nhật ứng dụng từ GitHub" section with live release check
 *  - Opens external links cleanly in Android system browser
 */
(function () {
  "use strict";

  function initMobileOptionsAddon() {
    const bridge = window.AndroidBridge;

    // 1. Intercept JSON export click to save via Android SAF
    const exportBtn = document.getElementById("btn-export-json");
    if (exportBtn && bridge && typeof bridge.exportJson === "function") {
      exportBtn.addEventListener(
        "click",
        async (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          try {
            const res = await chrome.runtime.sendMessage({ type: "GET_SETTINGS" });
            const includeKeys = Boolean(document.getElementById("chk-export-keys")?.checked);
            const payload = { ...(res?.settings || {}) };
            if (!includeKeys) delete payload.apiKeys;
            const fileName = `wipe-gemini-config-${new Date().toISOString().slice(0, 10)}.json`;
            bridge.exportJson(fileName, JSON.stringify(payload, null, 2));
          } catch (err) {
            bridge.onToast?.(`Lỗi xuất JSON: ${err?.message || err}`);
          }
        },
        true
      );
    }

    // 2. Append GitHub App Update Card inside Settings -> Cache & Sao lưu (and visible at top badge)
    const dataSec = document.getElementById("sec-data");
    if (dataSec && !document.getElementById("mobile-github-update-card")) {
      const currentVer = bridge?.getAppVersion?.() || "2.0.0";
      const card = document.createElement("div");
      card.id = "mobile-github-update-card";
      card.className = "card mobile-update-card";
      card.innerHTML = `
        <h3>🚀 Cập nhật ứng dụng từ GitHub Releases</h3>
        <div class="mobile-update-meta">
          <span>Phiên bản đang cài</span>
          <span class="mobile-version-pill">v${currentVer}</span>
        </div>
        <button id="btn-check-apk-update" class="btn primary" type="button">
          🔄 Kiểm tra bản APK mới trên GitHub
        </button>
        <div id="mobile-update-status" class="mobile-update-status" hidden></div>
      `;
      dataSec.appendChild(card);

      const btn = card.querySelector("#btn-check-apk-update");
      const statusEl = card.querySelector("#mobile-update-status");
      btn.addEventListener("click", () => {
        if (!bridge || typeof bridge.checkAppUpdate !== "function") return;
        btn.disabled = true;
        btn.textContent = "⏳ Đang kiểm tra GitHub Releases…";
        statusEl.hidden = true;
        bridge.checkAppUpdate();
      });

      window.__androidOnUpdateCheckResult = function (payloadJson) {
        btn.disabled = false;
        btn.textContent = "🔄 Kiểm tra bản APK mới trên GitHub";
        try {
          const info = JSON.parse(payloadJson || "{}");
          statusEl.hidden = false;
          if (info.error) {
            statusEl.textContent = `⚠ ${info.error}`;
          } else if (info.hasUpdate) {
            statusEl.innerHTML = `✅ Đã có bản mới <strong>${info.latestTag}</strong>! Đã mở link tải APK trực tiếp.`;
          } else {
            statusEl.textContent = `✓ Bạn đang dùng phiên bản mới nhất (${info.latestTag || "v" + currentVer}).`;
          }
        } catch (_) {
          statusEl.hidden = false;
          statusEl.textContent = "Đã kiểm tra xong.";
        }
      };
    }

    // 3. Always open external links (e.g. Google AI Studio) in system browser
    document.addEventListener(
      "click",
      (e) => {
        const a = e.target?.closest?.("a[href]");
        if (!a) return;
        const href = a.getAttribute("href") || "";
        if (/^https?:\/\//i.test(href) && !href.startsWith("https://appassets.androidplatform.net/")) {
          if (bridge && typeof bridge.openExternalUrl === "function") {
            e.preventDefault();
            bridge.openExternalUrl(href);
          }
        }
      },
      true
    );
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initMobileOptionsAddon);
  } else {
    initMobileOptionsAddon();
  }
})();
