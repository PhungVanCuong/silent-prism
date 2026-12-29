/**
 * Release, SemVer Auto-Updater, Dual CI & Markdown Integrity Test Suite
 * Runs as part of local verification AND GitHub Actions CI before every release.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  normalizeSemVer,
  compareSemVer,
  selectBestApkAsset,
  evaluateGithubReleaseUpdate
} from "../wipe-gemini-free-extension/src/shared/semver.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

let passed = 0;

async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

function walkFiles(dir, predicate, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const rel = path.relative(ROOT, full).replace(/\\/g, "/");
      if (
        entry.name === "node_modules" ||
        entry.name === ".git" ||
        entry.name === ".gradle" ||
        entry.name === "build" ||
        entry.name === "dist-release" ||
        entry.name === "dist-apk" ||
        rel === "tools/rea" ||
        rel.startsWith("tools/rea/")
      ) {
        continue;
      }
      walkFiles(full, predicate, results);
    } else if (predicate(full, entry.name)) {
      results.push(full);
    }
  }
  return results;
}

console.log("\n=== Release, SemVer Auto-Updater & Documentation Integrity Suite ===\n");

// ============================================================================
// TEST 1: SEMVER COMPARISON, GITHUB RELEASE APK SELECTION & SKIP-VERSION LOGIC
// ============================================================================
await test("Test 1 (SemVer & GitHub Updater Logic): numeric compare, APK selection, skip-version suppression", () => {
  assert.equal(normalizeSemVer("v2.1.0"), "2.1.0");
  assert.equal(normalizeSemVer(" V1.10.2 "), "1.10.2");

  assert.equal(compareSemVer("1.2.1", "1.2.0"), 1);
  assert.equal(compareSemVer("1.10.0", "1.2.0"), 1, "Numeric compare must treat 1.10.0 > 1.2.0");
  assert.equal(compareSemVer("v1.2.0", "1.2.0"), 0);
  assert.equal(compareSemVer("2.0.0", "1.9.9"), 1);
  assert.equal(compareSemVer("2.1.0", "2.0.2"), 1);
  assert.equal(compareSemVer("2.0.0", "2.1.0"), -1);
  assert.equal(compareSemVer("latest", "2.1.0"), -1);

  const mockRelease = {
    tag_name: "v2.2.0",
    name: "v2.2.0 — Chrome Extension & Android APK",
    html_url: "https://github.com/PhungVanCuong/silent-prism/releases/tag/v2.2.0",
    published_at: "2026-12-30T10:00:00Z",
    body: "## Điểm mới\n- Nâng cấp tốc độ",
    assets: [
      {
        name: "chrome-extension-latest.zip",
        size: 185000,
        browser_download_url: "https://github.com/PhungVanCuong/silent-prism/releases/download/v2.2.0/chrome-extension-latest.zip"
      },
      {
        name: "chrome-extension-v2.2.0.zip",
        size: 185000,
        browser_download_url: "https://github.com/PhungVanCuong/silent-prism/releases/download/v2.2.0/chrome-extension-v2.2.0.zip"
      },
      {
        name: "android-app-latest.apk",
        size: 7850000,
        browser_download_url: "https://github.com/PhungVanCuong/silent-prism/releases/download/v2.2.0/android-app-latest.apk"
      },
      {
        name: "android-app-v2.2.0.apk",
        size: 7850000,
        browser_download_url: "https://github.com/PhungVanCuong/silent-prism/releases/download/v2.2.0/android-app-v2.2.0.apk"
      }
    ]
  };

  const chosen = selectBestApkAsset(mockRelease.assets);
  assert.ok(chosen, "Must pick an APK asset");
  assert.equal(chosen.name, "android-app-v2.2.0.apk", "Prefers versioned android-app-v*.apk");
  assert.ok(!chosen.name.endsWith(".zip"), "Must never pick extension .zip for Android updater");

  const evalNew = evaluateGithubReleaseUpdate(mockRelease, "2.1.0");
  assert.equal(evalNew.hasUpdate, true);
  assert.equal(evalNew.shouldPromptDialog, true);
  assert.equal(evalNew.isSkipped, false);
  assert.equal(evalNew.latestVersion, "2.2.0");
  assert.equal(evalNew.currentVersion, "2.1.0");
  assert.ok(evalNew.apkDownloadUrl.endsWith(".apk"));
  assert.equal(evalNew.apkSizeBytes, 7850000);
  assert.equal(evalNew.publishedAt, "2026-12-30");

  // Skip version suppresses auto prompt dialog while still tracking hasUpdate=true
  const evalSkipped = evaluateGithubReleaseUpdate(mockRelease, "2.1.0", { skippedVersion: "2.2.0" });
  assert.equal(evalSkipped.hasUpdate, true);
  assert.equal(evalSkipped.isSkipped, true);
  assert.equal(evalSkipped.shouldPromptDialog, false);

  // Newer release 2.3.0 overrides old skipped 2.2.0
  const evalNewerThanSkipped = evaluateGithubReleaseUpdate(
    { ...mockRelease, tag_name: "v2.3.0" },
    "2.1.0",
    { skippedVersion: "2.2.0" }
  );
  assert.equal(evalNewerThanSkipped.shouldPromptDialog, true);

  // Same version or literal "latest" tag -> hasUpdate=false
  const evalSame = evaluateGithubReleaseUpdate(mockRelease, "2.2.0");
  assert.equal(evalSame.hasUpdate, false);

  const evalLiteralLatest = evaluateGithubReleaseUpdate({ ...mockRelease, tag_name: "latest" }, "2.1.0");
  assert.equal(evalLiteralLatest.hasUpdate, false);

  const noApk = selectBestApkAsset([{ name: "chrome-extension-latest.zip", browser_download_url: "https://example.com/a.zip" }]);
  assert.equal(noApk, null);
});

// ============================================================================
// TEST 2: SINGLE-SOURCE-OF-TRUTH VERSION SYNC, DUAL CI & ANDROID UPDATER WIRING
// ============================================================================
await test("Test 2 (Version Sync, Dual CI & Android Updater): version.json matches Extension, Gradle, CI & Kotlin", () => {
  const versionJson = JSON.parse(fs.readFileSync(path.join(ROOT, "version.json"), "utf8"));
  assert.match(versionJson.version, /^\d+\.\d+\.\d+$/, "version.json must use strict SemVer X.Y.Z");
  assert.ok(Number.isInteger(versionJson.versionCode) && versionJson.versionCode >= 100);
  assert.equal(versionJson.repo, "PhungVanCuong/silent-prism");
  assert.equal(versionJson.author, "Phùng Văn Cường");
  assert.equal(versionJson.email, "cuongphung1810@gmail.com");

  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, "wipe-gemini-free-extension", "manifest.json"), "utf8")
  );
  assert.equal(manifest.version, versionJson.version, "manifest.json version must match version.json");

  const extPkg = JSON.parse(
    fs.readFileSync(path.join(ROOT, "wipe-gemini-free-extension", "package.json"), "utf8")
  );
  assert.equal(extPkg.version, versionJson.version, "extension package.json version must match version.json");

  const constantsJs = fs.readFileSync(
    path.join(ROOT, "wipe-gemini-free-extension", "src", "shared", "constants.js"),
    "utf8"
  );
  assert.ok(
    constantsJs.includes(`APP_VERSION = "${versionJson.version}"`),
    "constants.js APP_VERSION must match version.json"
  );
  assert.ok(
    constantsJs.includes(`GITHUB_REPO = "${versionJson.repo}"`),
    "constants.js GITHUB_REPO must match version.json"
  );

  const gradleKts = fs.readFileSync(
    path.join(ROOT, "android-app", "app", "build.gradle.kts"),
    "utf8"
  );
  assert.ok(
    gradleKts.includes(`?: "${versionJson.version}"`),
    "build.gradle.kts default versionName must match version.json"
  );
  assert.ok(
    gradleKts.includes(`?: ${versionJson.versionCode}`),
    "build.gradle.kts default versionCode must match version.json"
  );
  assert.ok(
    gradleKts.includes(`"GITHUB_REPO", "\\"${versionJson.repo}\\""`),
    "build.gradle.kts must define BuildConfig.GITHUB_REPO with real repo slug"
  );

  // Android Manifest + FileProvider + GitHubUpdateManager.kt
  const androidManifest = fs.readFileSync(
    path.join(ROOT, "android-app", "app", "src", "main", "AndroidManifest.xml"),
    "utf8"
  );
  assert.ok(androidManifest.includes("android.permission.REQUEST_INSTALL_PACKAGES"));
  assert.ok(androidManifest.includes("androidx.core.content.FileProvider"));
  assert.ok(androidManifest.includes("@xml/file_paths"));

  const filePathsXml = path.join(ROOT, "android-app", "app", "src", "main", "res", "xml", "file_paths.xml");
  assert.ok(fs.existsSync(filePathsXml), "res/xml/file_paths.xml must exist for FileProvider APK install");

  const updaterKt = fs.readFileSync(
    path.join(ROOT, "android-app", "app", "src", "main", "java", "com", "wipegemini", "reader", "GitHubUpdateManager.kt"),
    "utf8"
  );
  assert.ok(updaterKt.includes("compareSemVer"), "GitHubUpdateManager.kt must implement compareSemVer");
  assert.ok(updaterKt.includes("DownloadManager"), "GitHubUpdateManager.kt must download APK via DownloadManager");
  assert.ok(updaterKt.includes("FileProvider"), "GitHubUpdateManager.kt must install APK via FileProvider");
  assert.ok(updaterKt.includes("BuildConfig.GITHUB_REPO"), "GitHubUpdateManager.kt must read BuildConfig.GITHUB_REPO");
  assert.ok(updaterKt.includes("skipVersion"), "GitHubUpdateManager.kt must support skipVersion");
  assert.ok(updaterKt.includes("recentReleases") && updaterKt.includes("releases?per_page="), "GitHubUpdateManager.kt must fetch recent release history");

  // Dual Release GitHub Actions Workflow
  const ciYml = fs.readFileSync(path.join(ROOT, ".github", "workflows", "build-apk.yml"), "utf8");
  assert.ok(ciYml.includes("chrome-extension-latest.zip"), "CI must emit chrome-extension-latest.zip");
  assert.ok(ciYml.includes("chrome-extension-v${VER}.zip"), "CI must emit versioned extension zip");
  assert.ok(ciYml.includes("android-app-latest.apk"), "CI must emit android-app-latest.apk");
  assert.ok(ciYml.includes("android-app-v${VER}.apk"), "CI must emit versioned Android APK");
  assert.ok(ciYml.includes('make_latest: "true"'), "CI must mark SemVer release as make_latest: true");
  assert.ok(ciYml.includes("TAG=\"v${BASE_VER}\""), "CI must publish under real SemVer tag v<VERSION>, not literal latest");
  assert.ok(ciYml.includes("node tests/release-and-updater.test.mjs"), "CI must run release-and-updater.test.mjs");
});

// ============================================================================
// TEST 3: MARKDOWN LINK, VISUAL ASSET, DOWNLOAD BLOCK & PLACEHOLDER VALIDATOR
// ============================================================================
await test("Test 3 (Docs & Visual Assets): 7 SVGs valid, 2 top download URLs, 0 broken links, 0 placeholders", () => {
  const expectedSvgs = [
    "banner-hero.svg",
    "demo-before-after.svg",
    "guide-extension-install.svg",
    "guide-android-install.svg",
    "guide-multi-ai-setup.svg",
    "guide-comic-toolbar-audio.svg",
    "guide-android-fumetto-ui.svg"
  ];

  const rootReadme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  const topLines = rootReadme.split(/\r?\n/).slice(0, 65).join("\n");

  assert.ok(
    topLines.includes("https://github.com/PhungVanCuong/silent-prism/releases/latest/download/chrome-extension-latest.zip"),
    "Top 65 lines of README.md must include 1-click Chrome Extension ZIP download URL"
  );
  assert.ok(
    topLines.includes("https://github.com/PhungVanCuong/silent-prism/releases/latest/download/android-app-latest.apk"),
    "Top 65 lines of README.md must include 1-click Android APK download URL"
  );

  for (const svgName of expectedSvgs) {
    const svgPath = path.join(ROOT, "docs", "images", svgName);
    assert.ok(fs.existsSync(svgPath), `Missing visual asset: docs/images/${svgName}`);
    const stat = fs.statSync(svgPath);
    assert.ok(stat.size > 2000, `Visual asset too small (${stat.size} bytes): ${svgName}`);
    const svgContent = fs.readFileSync(svgPath, "utf8");
    assert.ok(svgContent.includes("<svg") && svgContent.includes("</svg>"), `Invalid SVG markup: ${svgName}`);
    assert.ok(
      rootReadme.includes(`./docs/images/${svgName}`),
      `README.md must embed ./docs/images/${svgName}`
    );
  }

  // Required root documentation files & author attribution
  for (const reqDoc of ["README.md", "CHANGELOG.md", "SECURITY.md", "LICENSE"]) {
    const docPath = path.join(ROOT, reqDoc);
    assert.ok(fs.existsSync(docPath), `Missing required root file: ${reqDoc}`);
  }
  for (const attrDoc of ["README.md", "SECURITY.md", "LICENSE"]) {
    const txt = fs.readFileSync(path.join(ROOT, attrDoc), "utf8");
    assert.ok(txt.includes("Phùng Văn Cường"), `${attrDoc} must credit Phùng Văn Cường`);
    assert.ok(txt.includes("cuongphung1810@gmail.com"), `${attrDoc} must include cuongphung1810@gmail.com`);
  }

  // Scan EVERY markdown file in repo for broken relative links/images & placeholder strings
  const mdFiles = walkFiles(ROOT, (_full, name) => name.toLowerCase().endsWith(".md"));
  assert.ok(mdFiles.length >= 6, `Expected at least 6 markdown files, found ${mdFiles.length}`);

  const forbiddenPlaceholders = [
    /your-username/i,
    /your-repo/i,
    /<OWNER>/,
    /<REPO>/,
    /\bTBD\b/,
    /\bFIXME\b/,
    /lorem ipsum/i
  ];

  for (const mdFile of mdFiles) {
    const content = fs.readFileSync(mdFile, "utf8");
    const relFile = path.relative(ROOT, mdFile).replace(/\\/g, "/");

    for (const pattern of forbiddenPlaceholders) {
      assert.ok(!pattern.test(content), `Forbidden placeholder ${pattern} found in ${relFile}`);
    }
    assert.ok(!/\bTODO\b/.test(content), `Found TODO placeholder in ${relFile}`);

    // Strip fenced code blocks before validating markdown links
    const withoutCode = content.replace(/```[\s\S]*?```/g, "");
    const linkRegex = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let match;
    while ((match = linkRegex.exec(withoutCode)) !== null) {
      const target = match[1].trim();
      if (
        target.startsWith("http://") ||
        target.startsWith("https://") ||
        target.startsWith("mailto:") ||
        target.startsWith("#") ||
        target.startsWith("chrome://") ||
        target.startsWith("edge://")
      ) {
        continue;
      }
      const cleanPath = decodeURIComponent(target.split("#")[0].split("?")[0]);
      if (!cleanPath) continue;
      const resolved = path.resolve(path.dirname(mdFile), cleanPath);
      assert.ok(
        fs.existsSync(resolved),
        `Broken relative markdown link in ${relFile}: "${target}" -> ${resolved}`
      );
    }

    // Also validate HTML <img src="..."> relative paths
    const htmlSrcRegex = /\bsrc=["']([^"']+)["']/g;
    while ((match = htmlSrcRegex.exec(withoutCode)) !== null) {
      const target = match[1].trim();
      if (target.startsWith("http://") || target.startsWith("https://") || target.startsWith("data:")) continue;
      const cleanPath = decodeURIComponent(target.split("#")[0].split("?")[0]);
      const resolved = path.resolve(path.dirname(mdFile), cleanPath);
      assert.ok(fs.existsSync(resolved), `Broken HTML image src in ${relFile}: "${target}"`);
    }
  }
});

// ============================================================================
// TEST 4: SECRET LEAK SCAN & .GITIGNORE HYGIENE
// ============================================================================
await test("Test 4 (Security & Secret Leak Scan): zero real API keys across repo & strict .gitignore", () => {
  const gitignore = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
  for (const requiredRule of [
    "tools/rea/",
    "*.keystore",
    "*.jks",
    "keystore.properties",
    "local.properties",
    ".env",
    "dist-release/",
    "dist-apk/",
    "android-app/.gradle/",
    "android-app/app/build/"
  ]) {
    assert.ok(gitignore.includes(requiredRule), `.gitignore must block "${requiredRule}"`);
  }

  const secretPatterns = [
    /AQ\.[A-Za-z0-9_-]{20,}/,
    /AIza[0-9A-Za-z_-]{20,}/,
    /gsk_[A-Za-z0-9]{20,}/,
    /sk-proj-[A-Za-z0-9_-]{20,}/,
    /sk-ant-[A-Za-z0-9_-]{20,}/,
    /sk-or-v1-[A-Za-z0-9]{20,}/,
    /xai-[A-Za-z0-9]{20,}/,
    /pplx-[A-Za-z0-9]{20,}/,
    /ghp_[A-Za-z0-9]{20,}/,
    /github_pat_[A-Za-z0-9_]{20,}/
  ];

  const scanFiles = walkFiles(ROOT, (_full, name) =>
    /\.(js|mjs|ts|kt|java|xml|json|yml|yaml|md|svg|html|css|bat|sh|kts)$/i.test(name)
  );
  assert.ok(scanFiles.length >= 40);

  for (const file of scanFiles) {
    const content = fs.readFileSync(file, "utf8");
    const rel = path.relative(ROOT, file).replace(/\\/g, "/");
    for (const pat of secretPatterns) {
      assert.ok(!pat.test(content), `Potential secret matching ${pat} found in ${rel}`);
    }
  }
});

console.log(`\nALL ${passed}/${passed} RELEASE, UPDATER & DOCS INTEGRITY TESTS PASSED!\n`);
