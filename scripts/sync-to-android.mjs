#!/usr/bin/env node
/**
 * Single-Source-of-Truth sync script:
 * Copies the entire Chrome Extension core (`src/`, `assets/`, `icons/`, `manifest.json`)
 * from `./wipe-AI-free-extension` into `./android-app/app/src/main/assets/ext/`
 * WITHOUT modifying the PC Chrome Extension.
 *
 * Also builds a self-contained classic IIFE `content-bundle.js` from `src/content/content-main.js`
 * so the Comic Engine runs seamlessly on strict-CSP comic sites inside Android WebView
 * (while `background-host.html` and `options.html` run the unmodified ES modules directly).
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const EXT_DIR = path.join(ROOT, "wipe-AI-free-extension");
const ANDROID_EXT_DIR = path.join(ROOT, "android-app", "app", "src", "main", "assets", "ext");

const ANDROID_OWNED_FILES = new Set([
  "android-chrome-shim.js",
  "mobile-overrides.css",
  "background-host.html",
  "mobile-options-addon.js",
  "content-bundle.js",
  "adblock-domains.txt",
  "adblock-safe-allowlist.txt",
  "adblock-cosmetic.css",
  "adblock-cat-base.txt",
  "adblock-cat-vietnam.txt",
  "adblock-cat-privacy.txt",
  "adblock-cat-annoyances.txt",
  "adblock-cat-popunder.txt"
]);

const SYNC_DIRS = ["src", "assets", "icons", "rules"];
const SYNC_FILES = ["manifest.json"];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function cleanSyncedEntries(destRoot) {
  ensureDir(destRoot);
  for (const entry of fs.readdirSync(destRoot)) {
    if (ANDROID_OWNED_FILES.has(entry)) continue;
    fs.rmSync(path.join(destRoot, entry), { recursive: true, force: true });
  }
}

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    ensureDir(dest);
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    ensureDir(path.dirname(dest));
    fs.copyFileSync(src, dest);
  }
}

/**
 * Strips leading comments/whitespace to safely find top-level import/export statements
 * and transforms a clean ES module into a CommonJS-style factory `(exports, require) => { ... }`.
 */
function transformEsModuleToCjs(source, moduleId) {
  const lines = [];
  let i = 0;
  const len = source.length;
  const exportBindings = []; // { local, exported }
  const reExportStatements = []; // { spec, bindings }
  let out = "";

  // Replace top-level static `import` statements (handles single-line & multi-line `{ ... }`)
  // and top-level `export` declarations cleanly by scanning with depth=0 & skipping strings/comments.
  let braceDepth = 0;
  let inLineComment = false;
  let inBlockComment = false;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  const tplDepthStack = [];

  function skipWsAndComments(pos) {
    while (pos < len) {
      const ch = source[pos];
      const next = source[pos + 1];
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
        pos++;
      } else if (ch === "/" && next === "/") {
        pos += 2;
        while (pos < len && source[pos] !== "\n") pos++;
      } else if (ch === "/" && next === "*") {
        pos += 2;
        while (pos + 1 < len && !(source[pos] === "*" && source[pos + 1] === "/")) pos++;
        pos += 2;
      } else {
        break;
      }
    }
    return pos;
  }

  function matchKeywordAt(pos, kw) {
    if (!source.startsWith(kw, pos)) return false;
    const after = source[pos + kw.length];
    return !after || /[\s{(*'"]/.test(after);
  }

  function readImportStatement(start) {
    // Handles:
    //   import { a, b as c } from "./foo.js";
    //   import def from "./foo.js";
    //   import * as ns from "./foo.js";
    //   import "./foo.js";
    const fromMatch = source.slice(start).match(/^import\s+([\s\S]*?)\s+from\s+(['"])([^'"]+)\2\s*;?/);
    if (fromMatch) {
      const clause = fromMatch[1].trim();
      const spec = fromMatch[3];
      const consumed = fromMatch[0].length;
      const replacements = [];
      const modVar = `__m_${Math.abs(hashStr(spec + "_" + start))}`;
      replacements.push(`const ${modVar} = __require(${JSON.stringify(resolveRelative(moduleId, spec))});`);

      if (clause.startsWith("{")) {
        const inner = clause.replace(/^\{/, "").replace(/\}\s*$/, "");
        for (const rawItem of inner.split(",")) {
          const item = rawItem.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "").trim();
          if (!item) continue;
          const parts = item.split(/\s+as\s+/);
          const imported = parts[0].trim();
          const local = (parts[1] || parts[0]).trim();
          replacements.push(`const ${local} = ${modVar}.${imported};`);
        }
      } else if (clause.startsWith("*")) {
        const nsMatch = clause.match(/^\*\s+as\s+([A-Za-z_$][\w$]*)$/);
        if (nsMatch) {
          replacements.push(`const ${nsMatch[1]} = ${modVar};`);
        }
      } else {
        replacements.push(`const ${clause} = ${modVar}.default ?? ${modVar};`);
      }
      return { text: replacements.join(" "), consumed, deps: [resolveRelative(moduleId, spec)] };
    }
    const sideEffect = source.slice(start).match(/^import\s+(['"])([^'"]+)\1\s*;?/);
    if (sideEffect) {
      const resolved = resolveRelative(moduleId, sideEffect[2]);
      return { text: `__require(${JSON.stringify(resolved)});`, consumed: sideEffect[0].length, deps: [resolved] };
    }
    return null;
  }

  function readExportStatement(start) {
    const slice = source.slice(start);
    // Re-export: export { a, b as c } from "./foo.js";
    const reExp = slice.match(/^export\s+\{([\s\S]*?)\}\s+from\s+(['"])([^'"]+)\2\s*;?/);
    if (reExp) {
      const resolved = resolveRelative(moduleId, reExp[3]);
      const modVar = `__re_${Math.abs(hashStr(resolved + "_" + start))}`;
      const stmts = [`const ${modVar} = __require(${JSON.stringify(resolved)});`];
      for (const rawItem of reExp[1].split(",")) {
        const item = rawItem.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "").trim();
        if (!item) continue;
        const parts = item.split(/\s+as\s+/);
        const orig = parts[0].trim();
        const exported = (parts[1] || parts[0]).trim();
        stmts.push(`exports.${exported} = ${modVar}.${orig};`);
      }
      return { text: stmts.join(" "), consumed: reExp[0].length, deps: [resolved] };
    }
    // Named export list: export { a, b as c };
    const listExp = slice.match(/^export\s+\{([\s\S]*?)\}\s*;?/);
    if (listExp) {
      for (const rawItem of listExp[1].split(",")) {
        const item = rawItem.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "").trim();
        if (!item) continue;
        const parts = item.split(/\s+as\s+/);
        exportBindings.push({ local: parts[0].trim(), exported: (parts[1] || parts[0]).trim() });
      }
      return { text: "", consumed: listExp[0].length, deps: [] };
    }
    // export async function foo(...) / export function foo(...)
    const fnExp = slice.match(/^export\s+(async\s+)?function\s+([A-Za-z_$][\w$]*)/);
    if (fnExp) {
      const name = fnExp[2];
      exportBindings.push({ local: name, exported: name });
      return { text: `${fnExp[1] || ""}function ${name}`, consumed: fnExp[0].length, deps: [] };
    }
    // export class Foo
    const clsExp = slice.match(/^export\s+class\s+([A-Za-z_$][\w$]*)/);
    if (clsExp) {
      const name = clsExp[1];
      exportBindings.push({ local: name, exported: name });
      return { text: `class ${name}`, consumed: clsExp[0].length, deps: [] };
    }
    // export const|let|var foo = ...
    const varExp = slice.match(/^export\s+(const|let|var)\s+([A-Za-z_$][\w$]*)/);
    if (varExp) {
      const name = varExp[2];
      exportBindings.push({ local: name, exported: name });
      return { text: `${varExp[1]} ${name}`, consumed: varExp[0].length, deps: [] };
    }
    return null;
  }

  const deps = [];
  let prevNonWs = "";

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];

    if (inLineComment) {
      out += ch;
      if (ch === "\n") inLineComment = false;
      i++;
      continue;
    }
    if (inBlockComment) {
      out += ch;
      if (ch === "*" && next === "/") {
        out += "/";
        i += 2;
        inBlockComment = false;
        continue;
      }
      i++;
      continue;
    }
    if (inSingle) {
      out += ch;
      if (ch === "\\") {
        if (i + 1 < len) out += source[++i];
      } else if (ch === "'") {
        inSingle = false;
      }
      i++;
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === "\\") {
        if (i + 1 < len) out += source[++i];
      } else if (ch === '"') {
        inDouble = false;
      }
      i++;
      continue;
    }
    if (inTemplate) {
      out += ch;
      if (ch === "\\") {
        if (i + 1 < len) out += source[++i];
      } else if (ch === "`") {
        inTemplate = false;
      } else if (ch === "$" && next === "{") {
        out += "{";
        i += 2;
        tplDepthStack.push(braceDepth);
        braceDepth++;
        inTemplate = false;
        continue;
      }
      i++;
      continue;
    }

    // Comments
    if (ch === "/" && next === "/") {
      inLineComment = true;
      out += "//";
      i += 2;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      out += "/*";
      i += 2;
      continue;
    }
    // Strings
    if (ch === "'") {
      inSingle = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      out += ch;
      i++;
      continue;
    }
    // Regex literal guard: skip simple /.../ so quotes/braces inside regex don't trip state
    if (ch === "/" && (prevNonWs === "" || "=(,[!&|?:;{}+-*~^%\n".includes(prevNonWs))) {
      let j = i + 1;
      let inCharClass = false;
      let closed = false;
      while (j < len && source[j] !== "\n") {
        const rc = source[j];
        if (rc === "\\") {
          j += 2;
          continue;
        }
        if (rc === "[") inCharClass = true;
        else if (rc === "]") inCharClass = false;
        else if (rc === "/" && !inCharClass) {
          closed = true;
          j++;
          while (j < len && /[a-z]/i.test(source[j])) j++;
          break;
        }
        j++;
      }
      if (closed) {
        out += source.slice(i, j);
        i = j;
        prevNonWs = "/";
        continue;
      }
    }

    // Top-level import / export detection
    if (braceDepth === 0 && (prevNonWs === "" || prevNonWs === ";" || prevNonWs === "}" || prevNonWs === "\n")) {
      if (ch === "i" && matchKeywordAt(i, "import")) {
        const res = readImportStatement(i);
        if (res) {
          out += res.text;
          deps.push(...res.deps);
          i += res.consumed;
          prevNonWs = ";";
          continue;
        }
      }
      if (ch === "e" && matchKeywordAt(i, "export")) {
        const res = readExportStatement(i);
        if (res) {
          out += res.text;
          deps.push(...res.deps);
          i += res.consumed;
          continue;
        }
      }
    }

    if (ch === "{") {
      braceDepth++;
      prevNonWs = "{";
    } else if (ch === "}") {
      braceDepth = Math.max(0, braceDepth - 1);
      if (tplDepthStack.length > 0 && tplDepthStack[tplDepthStack.length - 1] === braceDepth) {
        tplDepthStack.pop();
        inTemplate = true;
        out += ch;
        i++;
        continue;
      }
      prevNonWs = "}";
    } else if (ch === "\n") {
      if (prevNonWs === "" || prevNonWs === ";" || prevNonWs === "}") {
        prevNonWs = "\n";
      }
    } else if (ch !== " " && ch !== "\t" && ch !== "\r") {
      prevNonWs = ch;
    }

    out += ch;
    i++;
  }

  // Export getters/assignments at end of module (so hoisted functions and const/let are all initialized)
  const tail = exportBindings
    .map(({ local, exported }) => `exports.${exported} = ${local};`)
    .join("\n");

  // Silence unused variable warnings
  void lines;
  void reExportStatements;
  void skipWsAndComments;

  return {
    code: `${out}\n${tail}\n`,
    deps: [...new Set(deps)]
  };
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h | 0;
}

function resolveRelative(fromId, spec) {
  const dir = path.posix.dirname(fromId);
  return path.posix.normalize(path.posix.join(dir, spec));
}

function buildContentBundle(extDir, outPath) {
  const entryId = "src/content/content-main.js";
  const visited = new Map(); // id -> code

  function visit(modId) {
    if (visited.has(modId)) return;
    visited.set(modId, ""); // placeholder for cycle guard
    const absPath = path.join(extDir, modId);
    if (!fs.existsSync(absPath)) {
      throw new Error(`Bundler missing module: ${modId} (${absPath})`);
    }
    const raw = fs.readFileSync(absPath, "utf8");
    const { code, deps } = transformEsModuleToCjs(raw, modId);
    visited.set(modId, code);
    for (const dep of deps) {
      visit(dep);
    }
  }

  visit(entryId);

  // Build Android bridge hooks injected cleanly inside content-bundle.js (NOT modifying PC Extension!)
  const moduleEntries = [];
  for (const [id, code] of visited.entries()) {
    let wrappedCode = code;
    if (id === "src/content/floating-dock.js") {
      wrappedCode += `
/* Android Mobile UI hook — syncs exact structured state to Kotlin Edge Pill & Bottom Sheet */
if (typeof FloatingComicDock === "function" && !FloatingComicDock.prototype.__wipeAndroidHooked) {
  FloatingComicDock.prototype.__wipeAndroidHooked = true;
  const _origMount = FloatingComicDock.prototype.mount;
  FloatingComicDock.prototype.mount = async function(settings) {
    globalThis.__wipeActiveDock = this;
    const res = await _origMount.call(this, settings);
    try { globalThis.__wipeEmitAndroidState?.(this); } catch (_) {}
    return res;
  };
  const _origUpdate = FloatingComicDock.prototype.update;
  FloatingComicDock.prototype.update = function(payload) {
    globalThis.__wipeActiveDock = this;
    const res = _origUpdate.call(this, payload);
    try { globalThis.__wipeEmitAndroidState?.(this); } catch (_) {}
    return res;
  };
  const _origShowToast = FloatingComicDock.prototype.showToast;
  FloatingComicDock.prototype.showToast = function(message, durationMs) {
    try {
      if (globalThis.AndroidBridge && typeof globalThis.AndroidBridge.onToast === "function") {
        globalThis.AndroidBridge.onToast(String(message || ""));
      }
    } catch (_) {}
    return _origShowToast.call(this, message, durationMs);
  };
  const _origDestroy = FloatingComicDock.prototype.destroy;
  FloatingComicDock.prototype.destroy = function() {
    const res = _origDestroy.call(this);
    try {
      if (globalThis.__wipeActiveDock === this) globalThis.__wipeActiveDock = null;
      globalThis.__wipeEmitAndroidState?.(null);
    } catch (_) {}
    return res;
  };
}
`;
    }
    moduleEntries.push(`${JSON.stringify(id)}: function(exports, __require) {\n${wrappedCode}\n}`);
  }

  const bundle = `/* AUTO-GENERATED BY scripts/sync-to-android.mjs — DO NOT EDIT DIRECTLY */
(function () {
  "use strict";
  if (globalThis.__WIPE_CONTENT_BUNDLE_LOADED__) return;
  globalThis.__WIPE_CONTENT_BUNDLE_LOADED__ = true;

  const __modules = {
${moduleEntries.join(",\n")}
  };
  const __cache = {};
  function __require(id) {
    if (__cache[id]) return __cache[id].exports;
    const factory = __modules[id];
    if (!factory) {
      throw new Error("[Wipe Android Bundle] Missing module: " + id);
    }
    const mod = { exports: {} };
    __cache[id] = mod;
    factory(mod.exports, __require);
    return mod.exports;
  }

  // Expose live state emitter & controller helpers for Kotlin Native Edge Pill / Bottom Sheet
  globalThis.__wipeEmitAndroidState = function (dock) {
    const bridge = globalThis.AndroidBridge;
    if (!bridge || typeof bridge.onStateUpdate !== "function") return;
    const stats = dock?._stats || { total: 0, completed: 0, loading: 0, failed: 0, failedEntries: [], fatalAlert: null };
    const tts = dock?._ttsState || { playing: false, paused: false, rate: 1.25, audioMode: "vi", engine: "google", index: -1, total: 0 };
    const payload = {
      comicEnabled: Boolean(dock?._comicEnabled),
      peeking: Boolean(dock?._peeking),
      overlayMode: dock?._overlayMode || "auto",
      readingDirection: dock?._readingDirection || "auto",
      autoFollow: dock?._autoFollow !== false,
      stats: {
        total: Number(stats.total) || 0,
        completed: Number(stats.completed ?? stats.translated) || 0,
        loading: Number(stats.loading) || 0,
        failed: Number(stats.failed ?? stats.errors) || 0,
        failedEntries: Array.isArray(stats.failedEntries)
          ? stats.failedEntries.map((e) => ({
              imgId: e.imgId,
              pageNumber: e.pageNumber,
              total: e.total,
              reason: String(e.reason || "")
            }))
          : [],
        fatalAlert: stats.fatalAlert
          ? {
              title: String(stats.fatalAlert.title || stats.fatalAlert.userMessage || ""),
              userMessage: String(stats.fatalAlert.userMessage || ""),
              keySummary: String(stats.fatalAlert.keySummary || "")
            }
          : null,
        poolMetrics: stats.poolMetrics || null,
        sharedProjectWarning: stats.sharedProjectWarning || ""
      },
      ttsState: {
        playing: Boolean(tts.playing),
        paused: Boolean(tts.paused),
        rate: Number(tts.rate) || 1.25,
        audioMode: tts.audioMode || "vi",
        engine: tts.engine || "google",
        index: Number(tts.index ?? -1),
        total: Number(tts.total) || 0
      }
    };
    try {
      bridge.onStateUpdate(JSON.stringify(payload));
    } catch (_) {}
  };

  __require(${JSON.stringify(entryId)});
})();
`;

  fs.writeFileSync(outPath, bundle, "utf8");
  return visited.size;
}

import { pathToFileURL } from "node:url";
import { syncVersionAcrossProject } from "./sync-version.mjs";

async function main() {
  if (!fs.existsSync(EXT_DIR)) {
    throw new Error(`Missing source extension directory: ${EXT_DIR}`);
  }

  const verInfo = syncVersionAcrossProject();
  console.log(`[sync-to-android] Version synchronized: v${verInfo.version} (code ${verInfo.versionCode}, repo ${verInfo.repoSlug})`);

  cleanSyncedEntries(ANDROID_EXT_DIR);

  let copiedFiles = 0;
  for (const dir of SYNC_DIRS) {
    const src = path.join(EXT_DIR, dir);
    if (fs.existsSync(src)) {
      copyRecursive(src, path.join(ANDROID_EXT_DIR, dir));
    }
  }
  for (const file of SYNC_FILES) {
    const src = path.join(EXT_DIR, file);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(ANDROID_EXT_DIR, file));
      copiedFiles++;
    }
  }

  // Generate Single-Source-of-Truth AdGuard 6-Category domain & CSS assets for Kotlin AdBlockEngine.kt
  const adblockMod = await import(pathToFileURL(path.join(EXT_DIR, "src", "shared", "adblockRules.js")).href);
  fs.writeFileSync(
    path.join(ANDROID_EXT_DIR, "adblock-domains.txt"),
    adblockMod.ALL_ADBLOCK_DOMAINS.join("\n") + "\n",
    "utf8"
  );
  for (const [catId, domains] of Object.entries(adblockMod.CATEGORY_DOMAIN_MAP || {})) {
    fs.writeFileSync(
      path.join(ANDROID_EXT_DIR, `adblock-cat-${catId}.txt`),
      domains.join("\n") + "\n",
      "utf8"
    );
  }
  fs.writeFileSync(
    path.join(ANDROID_EXT_DIR, "adblock-safe-allowlist.txt"),
    adblockMod.SAFE_ALLOWLIST_SUFFIXES.join("\n") + "\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(ANDROID_EXT_DIR, "adblock-cosmetic.css"),
    adblockMod.COSMETIC_ADBLOCK_CSS + "\n",
    "utf8"
  );

  const countFiles = (d) =>
    fs.readdirSync(d, { withFileTypes: true }).reduce((acc, e) => {
      const p = path.join(d, e.name);
      return acc + (e.isDirectory() ? countFiles(p) : 1);
    }, 0);
  copiedFiles = countFiles(ANDROID_EXT_DIR);

  // Build self-contained content-bundle.js from PC Extension source (Single Source of Truth!)
  const bundlePath = path.join(ANDROID_EXT_DIR, "content-bundle.js");
  const bundledModuleCount = buildContentBundle(EXT_DIR, bundlePath);

  // Verify generated bundle parses cleanly with Node
  execFileSync(process.execPath, ["--check", bundlePath], { stdio: "inherit" });

  // Verify critical synced assets
  const required = [
    "manifest.json",
    "rules/adblock_rules.json",
    "rules/adblock_privacy.json",
    "adblock-domains.txt",
    "adblock-cat-base.txt",
    "adblock-cat-vietnam.txt",
    "adblock-cat-privacy.txt",
    "adblock-cat-annoyances.txt",
    "adblock-cat-popunder.txt",
    "adblock-safe-allowlist.txt",
    "adblock-cosmetic.css",
    "src/background/service-worker.js",
    "src/content/content-main.js",
    "src/content/adblock-content.js",
    "src/options/options.html",
    "src/options/options.js",
    "src/shared/textSanitizer.js",
    "src/shared/universalKeyPool.js",
    "src/shared/ui-contrast-reset.css",
    "src/shared/antiOverlapEngine.js",
    "src/shared/adblockRules.js",
    "src/shared/theme-boot.js",
    "src/shared/themes.css",
    "src/shared/keyBatchChecker.js",
    "src/shared/aiModelsCatalog.js",
    "src/shared/aiProvidersRegistry.js",
    "src/shared/aiUsageTracker.js",
    "src/shared/aiProviderEngine.js",
    "src/shared/apiKeyPool.js",
    "src/shared/errorDiagnostics.js",
    "src/shared/colorContrastEngine.js",
    "src/shared/tts-engine.js",
    "src/shared/smooth-camera.js",
    "src/shared/semver.js",
    "src/shared/performanceEngine.js",
    "src/shared/imageProcessor.worker.js",
    "src/shared/bookshelfAndAnalytics.js",
    "assets/fonts/baloo2-800-vi.woff2",
    "assets/fonts/nunito-700-vi.woff2",
    "assets/fonts/mali-700-vi.woff2",
    "icons/icon128.png",
    "content-bundle.js"
  ];
  for (const rel of required) {
    const full = path.join(ANDROID_EXT_DIR, rel);
    if (!fs.existsSync(full)) {
      throw new Error(`Sync verification failed — missing required asset: ${rel}`);
    }
  }

  const bundleSizeKb = (fs.statSync(bundlePath).size / 1024).toFixed(1);
  console.log(
    `[sync-to-android] Synced ${copiedFiles} files -> ${path.relative(ROOT, ANDROID_EXT_DIR)}`
  );
  console.log(
    `[sync-to-android] Built content-bundle.js (${bundledModuleCount} modules, ${bundleSizeKb} KB, syntax OK)`
  );
}

main().catch((err) => {
  console.error("[sync-to-android] FAILED:", err);
  process.exit(1);
});
