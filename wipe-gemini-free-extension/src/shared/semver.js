/**
 * Pure SemVer & GitHub Release Update Evaluator (`semver.js`)
 * Mirrors `GitHubUpdateManager.kt` so automated Node.js tests verify 100% of SemVer
 * comparisons, GitHub Release JSON `.apk` asset selection, and "skip version" logic.
 */

export function normalizeSemVer(raw) {
  return String(raw || "").trim().replace(/^[vV]/, "");
}

export function compareSemVer(a, b) {
  const parse = (s) =>
    normalizeSemVer(s)
      .split(".")
      .map((part) => {
        const m = part.match(/^(\d+)/);
        return m ? parseInt(m[1], 10) : 0;
      });
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

export function selectBestApkAsset(assets = []) {
  let best = null;
  let bestScore = -1;
  for (const asset of assets || []) {
    const name = String(asset?.name || "").toLowerCase();
    const url = String(asset?.browser_download_url || "").trim();
    if (!name.endsWith(".apk") || !url) continue;
    const score = name.startsWith("android-app-v")
      ? 3
      : name === "android-app-latest.apk"
        ? 2
        : name.includes("latest")
          ? 1
          : 0;
    if (score > bestScore) {
      bestScore = score;
      best = {
        name: asset.name,
        url,
        sizeBytes: Number(asset.size) || 0
      };
    }
  }
  return best;
}

export function evaluateGithubReleaseUpdate(releaseJson, currentVersion, { skippedVersion = "" } = {}) {
  const cleanCurrent = normalizeSemVer(currentVersion);
  const rawTag = String(releaseJson?.tag_name || "").trim();
  const latestVersion = normalizeSemVer(rawTag || cleanCurrent);
  const bestApk = selectBestApkAsset(releaseJson?.assets || []);
  const isNewer =
    rawTag.toLowerCase() !== "latest" &&
    compareSemVer(latestVersion, cleanCurrent) > 0;
  const hasUpdate = Boolean(isNewer && bestApk?.url);
  const isSkipped =
    Boolean(skippedVersion) &&
    normalizeSemVer(skippedVersion) === latestVersion;

  return {
    hasUpdate,
    shouldPromptDialog: hasUpdate && !isSkipped,
    isSkipped,
    currentVersion: cleanCurrent,
    latestTag: rawTag || `v${latestVersion}`,
    latestVersion,
    apkDownloadUrl: bestApk?.url || null,
    apkAssetName: bestApk?.name || null,
    apkSizeBytes: bestApk?.sizeBytes || 0,
    releaseNotes: String(releaseJson?.body || "").trim(),
    publishedAt: String(releaseJson?.published_at || "").slice(0, 10),
    releasePageUrl: String(releaseJson?.html_url || "")
  };
}
