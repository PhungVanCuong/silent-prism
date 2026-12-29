/**
 * Mobile Options Add-On (Android WebView Settings & AI Hub Tabs):
 *  - Hooks "Mở Nền tảng AI →" inside Profile Tab 4 to jump natively to Android Tab 3 (AiHubFragment)
 *  - Hooks 1-File PC ↔ Android Sync JSON Export via Android Storage Access Framework (SAF)
 *    including Android Bookshelf (Saved + History) & honoring `includeApiKeys` security flag
 *  - Embeds live GitHub SemVer Update Checker + Recent Release History inside Profile Item #11 (Giới thiệu)
 *  - Opens external links cleanly in Android system browser
 */
(function () {
  "use strict";

  function initMobileOptionsAddon() {
    const bridge = window.AndroidBridge;

    // 0. Jump smoothly from Profile AI Summary card to native Android Tab 3 (Nền tảng AI)
    const jumpAiBtn = document.getElementById("btn-jump-ai-hub");
    if (jumpAiBtn && bridge && typeof bridge.openAiHubTab === "function") {
      jumpAiBtn.addEventListener(
        "click",
        (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          bridge.openAiHubTab();
        },
        true
      );
    }

    // 1. Intercept 1-File Unified Sync JSON export to save via Android SAF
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
            const safeSettings = structuredClone(res?.settings || {});
            if (!includeKeys) {
              safeSettings.apiKeys = [];
              safeSettings.universalKeys = (safeSettings.universalKeys || []).map((k) => ({
                ...k,
                apiKey: "",
                maskedKey: ""
              }));
              if (safeSettings.providerConfigs) {
                for (const pid of Object.keys(safeSettings.providerConfigs)) {
                  safeSettings.providerConfigs[pid] = { ...safeSettings.providerConfigs[pid], apiKeys: [] };
                }
              }
            }
            let bookshelf = { bookmarks: [], history: [] };
            try {
              if (typeof bridge.getBookshelfJson === "function") {
                bookshelf = JSON.parse(bridge.getBookshelfJson() || "{}");
              }
            } catch (_) {}

            const bundle = {
              schemaVersion: 2,
              app: "WipeGeminiFree",
              appVersion: bridge?.getAppVersion?.() || "2.2.0",
              exportedAt: new Date().toISOString(),
              includesApiKeys: includeKeys,
              settings: safeSettings,
              bookshelf
            };
            const fileName = `wipe-gemini-sync-${new Date().toISOString().slice(0, 10)}.json`;
            bridge.exportJson(fileName, JSON.stringify(bundle, null, 2));
          } catch (err) {
            bridge.onToast?.(`Lỗi xuất JSON: ${err?.message || err}`);
          }
        },
        true
      );
    }

    // 1b. Sync imported Bookshelf JSON back into native Android DataStoreManager
    const importFileInput = document.getElementById("import-file");
    if (importFileInput && bridge && typeof bridge.importBookshelfJson === "function") {
      importFileInput.addEventListener("change", async (e) => {
        const file = e.target?.files?.[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          if (parsed?.bookshelf) {
            bridge.importBookshelfJson(JSON.stringify(parsed.bookshelf));
          }
        } catch (_) {}
      });
    }

    // 2. Append GitHub App Version & Update Card inside Profile Item #11 (Giới thiệu)
    const aboutBody =
      document.querySelector('[data-profile-item="11"] .profile-item-body') ||
      document.getElementById("sec-profile") ||
      document.getElementById("sec-data");

    if (aboutBody && !document.getElementById("mobile-github-update-card")) {
      const currentVer = bridge?.getAppVersion?.() || "2.2.0";
      const card = document.createElement("div");
      card.id = "mobile-github-update-card";
      card.className = "card mobile-update-card";
      card.style.marginTop = "12px";
      card.innerHTML = `
        <h3>🚀 Cập nhật APK trực tiếp từ GitHub Releases</h3>
        <div class="mobile-update-meta">
          <span>Đang cài: <strong>v${currentVer}</strong></span>
          <span id="mobile-latest-ver-pill" class="mobile-version-pill">Mới nhất: Đang kiểm tra…</span>
        </div>
        <button id="btn-check-apk-update" class="btn primary" type="button">
          🔄 Kiểm tra bản cập nhật ngay
        </button>
        <div id="mobile-update-status" class="mobile-update-status" hidden></div>
        <div id="mobile-release-history" class="profile-meta" style="margin-top:10px;line-height:1.55"></div>
      `;
      aboutBody.prepend(card);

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
        btn.textContent = "🔄 Kiểm tra bản cập nhật ngay";
        try {
          renderUpdatePayload(JSON.parse(payloadJson || "{}"));
        } catch (_) {
          statusEl.hidden = false;
          statusEl.textContent = "Đã kiểm tra xong.";
        }
      };
    }

    // 3. Always open external links in system browser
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
