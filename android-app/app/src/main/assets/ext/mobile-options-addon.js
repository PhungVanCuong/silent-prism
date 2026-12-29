/**
 * Mobile Options Add-On (Android WebView Settings Tab):
 *  - Adds Android Storage Access Framework (SAF) JSON Export hook
 *  - Adds "Phiên bản & Cập nhật từ GitHub Releases" card showing:
 *      Đang cài: vX.Y.Z • Mới nhất trên GitHub: vX.Y.Z (Đã mới nhất ✓ / Cần cập nhật 🚀)
 *      + Manual Check button (opens Native Material 3 Update Dialog + DownloadManager/FileProvider)
 *      + Recent Releases History list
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
            const payload = structuredClone(res?.settings || {});
            if (!includeKeys) {
              delete payload.apiKeys;
              delete payload.universalKeys;
            }
            const fileName = `wipe-gemini-config-${new Date().toISOString().slice(0, 10)}.json`;
            bridge.exportJson(fileName, JSON.stringify(payload, null, 2));
          } catch (err) {
            bridge.onToast?.(`Lỗi xuất JSON: ${err?.message || err}`);
          }
        },
        true
      );
    }

    // 2. Append GitHub App Version & Update Card inside Settings -> Cache & Sao lưu
    const dataSec = document.getElementById("sec-data");
    if (dataSec && !document.getElementById("mobile-github-update-card")) {
      const currentVer = bridge?.getAppVersion?.() || "2.1.0";
      const card = document.createElement("div");
      card.id = "mobile-github-update-card";
      card.className = "card mobile-update-card";
      card.innerHTML = `
        <h3>🚀 Phiên bản &amp; Cập nhật từ GitHub</h3>
        <div class="mobile-update-meta">
          <span>Đang cài: <strong>v${currentVer}</strong></span>
          <span id="mobile-latest-ver-pill" class="mobile-version-pill">Mới nhất: Đang kiểm tra…</span>
        </div>
        <button id="btn-check-apk-update" class="btn primary" type="button">
          🔄 Kiểm tra cập nhật ngay
        </button>
        <div id="mobile-update-status" class="mobile-update-status" hidden></div>
        <div id="mobile-release-history" class="profile-meta" style="margin-top:10px;line-height:1.55"></div>
      `;
      dataSec.prepend(card);

      const btn = card.querySelector("#btn-check-apk-update");
      const statusEl = card.querySelector("#mobile-update-status");
      const latestPill = card.querySelector("#mobile-latest-ver-pill");
      const historyEl = card.querySelector("#mobile-release-history");

      function renderUpdatePayload(info) {
        if (!info || typeof info !== "object") return;
        const cur = info.currentVersion || currentVer;
        const latest = info.latestTag || `v${cur}`;
        if (info.error) {
          latestPill.textContent = `Hiện tại: v${cur}`;
          statusEl.hidden = false;
          statusEl.textContent = `⚠ ${info.error}`;
        } else if (info.hasUpdate) {
          latestPill.textContent = `Mới nhất: ${latest} (Cần cập nhật 🚀)`;
          statusEl.hidden = false;
          statusEl.textContent = `🎉 Đã có bản mới ${latest} (${info.sizeMb || "APK"}) — đã mở hộp thoại cập nhật trực tiếp.`;
        } else if (info.latestTag) {
          latestPill.textContent = `Mới nhất: ${latest} (Đã mới nhất ✓)`;
          statusEl.hidden = false;
          statusEl.textContent = `✓ Bạn đang dùng phiên bản mới nhất (${latest}).`;
        }

        if (Array.isArray(info.recentReleases) && info.recentReleases.length > 0) {
          historyEl.textContent = "";
          const title = document.createElement("strong");
          title.textContent = "Lịch sử phiên bản gần đây:";
          historyEl.appendChild(title);
          for (const rel of info.recentReleases) {
            const line = document.createElement("div");
            const a = document.createElement("a");
            a.href = rel.htmlUrl || "#";
            a.textContent = `• ${rel.tag} (${rel.publishedAt || ""}) — ${rel.name || rel.tag}`;
            line.appendChild(a);
            historyEl.appendChild(line);
          }
        }
      }

      // Render cached result immediately if MainActivity already checked on startup
      try {
        const cachedRaw = bridge?.getCachedUpdateStatus?.();
        if (cachedRaw && cachedRaw !== "{}") {
          renderUpdatePayload(JSON.parse(cachedRaw));
        } else {
          latestPill.textContent = `Hiện tại: v${currentVer}`;
        }
      } catch (_) {
        latestPill.textContent = `Hiện tại: v${currentVer}`;
      }

      btn.addEventListener("click", () => {
        if (!bridge || typeof bridge.checkAppUpdate !== "function") return;
        btn.disabled = true;
        btn.textContent = "⏳ Đang kiểm tra GitHub Releases…";
        statusEl.hidden = true;
        bridge.checkAppUpdate();
      });

      window.__androidOnUpdateCheckResult = function (payloadJson) {
        btn.disabled = false;
        btn.textContent = "🔄 Kiểm tra cập nhật ngay";
        try {
          renderUpdatePayload(JSON.parse(payloadJson || "{}"));
        } catch (_) {
          statusEl.hidden = false;
          statusEl.textContent = "Đã kiểm tra xong.";
        }
      };
    }

    // 3. Always open external links (e.g. Google AI Studio, GitHub Releases) in system browser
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
