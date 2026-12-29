#!/usr/bin/env node
/**
 * Single-Source-of-Truth Version & Repo Synchronizer (`scripts/sync-version.mjs`)
 *
 * Reads `./version.json` + exact `<OWNER>/<REPO>` from `git remote get-url origin`
 * and keeps ALL targets 100% synchronized:
 *   1. `wipe-gemini-free-extension/manifest.json` ("version")
 *   2. `wipe-gemini-free-extension/package.json`  ("version")
 *   3. `wipe-gemini-free-extension/src/shared/constants.js` (APP_VERSION, APP_VERSION_CODE, GITHUB_REPO)
 *   4. `android-app/app/build.gradle.kts`         (versionCode, versionName, BuildConfig.GITHUB_REPO)
 */
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

export function detectGithubRepoSlug(fallback = "PhungVanCuong/silent-prism") {
  try {
    const raw = execSync("git remote get-url origin", { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const m = raw.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/i);
    if (m?.[1]) return m[1];
  } catch {
    // fallback when running outside git remote
  }
  return fallback;
}

export function syncVersionAcrossProject() {
  const versionPath = path.join(ROOT, "version.json");
  if (!fs.existsSync(versionPath)) {
    throw new Error(`Missing version.json at ${versionPath}`);
  }
  const meta = JSON.parse(fs.readFileSync(versionPath, "utf8"));
  const version = String(meta.version || "").trim();
  const versionCode = Number(meta.versionCode);
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Invalid SemVer in version.json: "${version}"`);
  }
  if (!Number.isInteger(versionCode) || versionCode < 1) {
    throw new Error(`Invalid versionCode in version.json: "${meta.versionCode}"`);
  }
  const repoSlug = detectGithubRepoSlug(meta.repo || "PhungVanCuong/silent-prism");

  // Keep version.json.repo aligned with actual git origin
  if (meta.repo !== repoSlug) {
    meta.repo = repoSlug;
    fs.writeFileSync(versionPath, JSON.stringify(meta, null, 2) + "\n", "utf8");
  }

  // 1. Extension manifest.json
  const manifestPath = path.join(ROOT, "wipe-gemini-free-extension", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.version = version;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  // 2. Extension package.json
  const pkgPath = path.join(ROOT, "wipe-gemini-free-extension", "package.json");
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    pkg.version = version;
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf8");
  }

  // 3. Extension constants.js (APP_VERSION, APP_VERSION_CODE, GITHUB_REPO)
  const constPath = path.join(ROOT, "wipe-gemini-free-extension", "src", "shared", "constants.js");
  let constSrc = fs.readFileSync(constPath, "utf8");
  const versionBlock = `export const APP_VERSION = "${version}";\nexport const APP_VERSION_CODE = ${versionCode};\nexport const GITHUB_REPO = "${repoSlug}";`;
  if (/export const APP_VERSION = /.test(constSrc)) {
    constSrc = constSrc.replace(
      /export const APP_VERSION = "[^"]+";\s*export const APP_VERSION_CODE = \d+;\s*export const GITHUB_REPO = "[^"]+";/,
      versionBlock
    );
  } else {
    constSrc = `${versionBlock}\n\n${constSrc}`;
  }
  fs.writeFileSync(constPath, constSrc, "utf8");

  // 4. Android app/build.gradle.kts
  const gradlePath = path.join(ROOT, "android-app", "app", "build.gradle.kts");
  let gradleSrc = fs.readFileSync(gradlePath, "utf8");
  gradleSrc = gradleSrc
    .replace(
      /versionCode\s*=\s*[^\r\n]+/,
      `versionCode = (project.findProperty("appVersionCode") as String?)?.toIntOrNull() ?: ${versionCode}`
    )
    .replace(
      /versionName\s*=\s*[^\r\n]+/,
      `versionName = (project.findProperty("appVersionName") as String?)?.takeIf { it.isNotBlank() } ?: "${version}"`
    );

  const repoFieldLine = `buildConfigField("String", "GITHUB_REPO", "\\"${repoSlug}\\"")`;
  if (/buildConfigField\("String",\s*"GITHUB_REPO"/.test(gradleSrc)) {
    gradleSrc = gradleSrc.replace(/buildConfigField\("String",\s*"GITHUB_REPO",\s*[^)]+\)/, repoFieldLine);
  } else {
    gradleSrc = gradleSrc.replace(
      /(testInstrumentationRunner\s*=\s*[^\r\n]+)/,
      `$1\n        ${repoFieldLine}`
    );
  }
  fs.writeFileSync(gradlePath, gradleSrc, "utf8");

  return { version, versionCode, repoSlug };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = syncVersionAcrossProject();
  console.log(`[sync-version] Synced v${res.version} (versionCode=${res.versionCode}) | repo=${res.repoSlug}`);
}
