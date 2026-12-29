/* Zero-FOUC Synchronous Theme Boot (`theme-boot.js`)
 * Loaded FIRST in <head> (100% MV3 CSP compliant — zero inline script).
 * Applies saved theme in 0ms before first paint; defaults to Balanced Dark (#121821).
 */
(function () {
  var theme = "dark";
  try {
    var saved = localStorage.getItem("wipe_ui_theme");
    if (saved === "light" || saved === "dark") {
      theme = saved;
    }
  } catch (_) {
    // Fallback to dark if storage is unavailable
  }
  var root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
  root.style.backgroundColor = theme === "light" ? "#eceff4" : "#121821";
})();
