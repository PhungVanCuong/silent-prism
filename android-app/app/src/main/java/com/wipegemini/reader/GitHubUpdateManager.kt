package com.wipegemini.reader

import android.app.Activity
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

data class ReleaseHistoryItem(
    val tag: String,
    val name: String,
    val publishedAt: String,
    val htmlUrl: String
)

data class AppUpdateInfo(
    val hasUpdate: Boolean,
    val currentVersion: String,
    val latestTag: String,
    val latestVersion: String,
    val releaseNotes: String,
    val publishedAt: String,
    val apkDownloadUrl: String?,
    val apkSizeBytes: Long,
    val releasePageUrl: String,
    val recentReleases: List<ReleaseHistoryItem> = emptyList(),
    val error: String? = null
) {
    val formattedSizeMb: String
        get() = if (apkSizeBytes > 0L) String.format(java.util.Locale.US, "%.1f MB", apkSizeBytes / (1024.0 * 1024.0)) else ""
}

/**
 * SemVer Auto-Updater for Android APK (`GitHubUpdateManager.kt`):
 *  - Queries `https://api.github.com/repos/<OWNER>/<REPO>/releases/latest` (6-hour auto throttle, manual anytime)
 *  - Exact SemVer major.minor.patch comparison (`SemVerComparator`)
 *  - Shows Material 3 Update Dialog (`vCurrent -> vLatest`, date, MB size, scrollable Changelog, Skip version)
 *  - Downloads `.apk` via Android `DownloadManager` & launches system installer via `FileProvider`
 *    (with graceful fallback to system browser if install permission or download is unavailable).
 */
object GitHubUpdateManager {

    private const val PREFS_UPDATE = "wipe_github_updater_prefs"
    private const val KEY_LAST_CHECK_MS = "last_check_ms"
    private const val KEY_SKIPPED_VERSION = "skipped_version"
    private const val AUTO_CHECK_INTERVAL_MS = 6L * 60L * 60L * 1000L // 6 hours

    val repoSlug: String
        get() = BuildConfig.GITHUB_REPO.ifBlank { "PhungVanCuong/silent-prism" }

    val releasesPageUrl: String
        get() = "https://github.com/$repoSlug/releases"

    private val client = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.SECONDS)
        .build()

    @Volatile
    var lastResult: AppUpdateInfo? = null
        private set

    fun normalizeVersion(raw: String?): String {
        return raw.orEmpty().trim().removePrefix("v").removePrefix("V")
    }

    /**
     * Exact SemVer comparison (`major.minor.patch`):
     *  - Returns > 0 if `a > b`, 0 if equal, < 0 if `a < b`.
     *  - Example: `compareSemVer("1.10.0", "1.2.0") > 0`, `compareSemVer("v2.1.0", "2.1.0") == 0`.
     */
    fun compareSemVer(a: String, b: String): Int {
        val pa = normalizeVersion(a).split(".").map { it.takeWhile { c -> c.isDigit() }.toIntOrNull() ?: 0 }
        val pb = normalizeVersion(b).split(".").map { it.takeWhile { c -> c.isDigit() }.toIntOrNull() ?: 0 }
        val maxLen = maxOf(pa.size, pb.size, 3)
        for (i in 0 until maxLen) {
            val va = pa.getOrElse(i) { 0 }
            val vb = pb.getOrElse(i) { 0 }
            if (va != vb) return va.compareTo(vb)
        }
        return 0
    }

    fun shouldAutoCheck(context: Context): Boolean {
        val prefs = context.getSharedPreferences(PREFS_UPDATE, Context.MODE_PRIVATE)
        val last = prefs.getLong(KEY_LAST_CHECK_MS, 0L)
        return System.currentTimeMillis() - last >= AUTO_CHECK_INTERVAL_MS
    }

    fun isVersionSkipped(context: Context, version: String): Boolean {
        val prefs = context.getSharedPreferences(PREFS_UPDATE, Context.MODE_PRIVATE)
        val skipped = prefs.getString(KEY_SKIPPED_VERSION, "").orEmpty()
        return skipped.isNotBlank() && normalizeVersion(skipped) == normalizeVersion(version)
    }

    fun skipVersion(context: Context, version: String) {
        val prefs = context.getSharedPreferences(PREFS_UPDATE, Context.MODE_PRIVATE)
        prefs.edit().putString(KEY_SKIPPED_VERSION, normalizeVersion(version)).apply()
    }

    fun clearSkippedVersion(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_UPDATE, Context.MODE_PRIVATE)
        prefs.edit().remove(KEY_SKIPPED_VERSION).apply()
    }

    suspend fun checkForUpdates(
        context: Context,
        force: Boolean = false,
        currentVersion: String = BuildConfig.VERSION_NAME
    ): AppUpdateInfo = withContext(Dispatchers.IO) {
        if (!force && !shouldAutoCheck(context)) {
            lastResult?.let { return@withContext it }
        }
        val prefs = context.getSharedPreferences(PREFS_UPDATE, Context.MODE_PRIVATE)
        prefs.edit().putLong(KEY_LAST_CHECK_MS, System.currentTimeMillis()).apply()

        val apiLatest = "https://api.github.com/repos/$repoSlug/releases/latest"
        val apiList = "https://api.github.com/repos/$repoSlug/releases?per_page=6"
        val cleanCurrent = normalizeVersion(currentVersion)

        try {
            val releasesArr = fetchJsonArray(apiList)
            val recent = ArrayList<ReleaseHistoryItem>()
            if (releasesArr != null) {
                for (i in 0 until releasesArr.length()) {
                    val o = releasesArr.optJSONObject(i) ?: continue
                    val t = o.optString("tag_name", "").trim()
                    if (t.isBlank()) continue
                    recent.add(
                        ReleaseHistoryItem(
                            tag = t,
                            name = o.optString("name", t),
                            publishedAt = o.optString("published_at", "").take(10),
                            htmlUrl = o.optString("html_url", releasesPageUrl)
                        )
                    )
                }
            }

            val releaseObj = fetchJsonObject(apiLatest)
                ?: (if (releasesArr != null && releasesArr.length() > 0) releasesArr.optJSONObject(0) else null)
                ?: return@withContext AppUpdateInfo(
                    hasUpdate = false,
                    currentVersion = cleanCurrent,
                    latestTag = "v$cleanCurrent",
                    latestVersion = cleanCurrent,
                    releaseNotes = "",
                    publishedAt = "",
                    apkDownloadUrl = null,
                    apkSizeBytes = 0L,
                    releasePageUrl = releasesPageUrl,
                    recentReleases = recent,
                    error = "Chưa tìm thấy bản phát hành nào trên GitHub Releases."
                )

            val rawTag = releaseObj.optString("tag_name", "").ifBlank { "v$cleanCurrent" }
            val latestVer = normalizeVersion(rawTag)
            val htmlUrl = releaseObj.optString("html_url", releasesPageUrl)
            val body = releaseObj.optString("body", "").trim()
            val publishedAt = releaseObj.optString("published_at", "").take(10)
            val assets = releaseObj.optJSONArray("assets") ?: JSONArray()

            // Pick best APK asset: prefer `android-app-v*.apk` or `android-app-latest.apk`, fallback any `.apk`
            var bestApkUrl: String? = null
            var bestApkSize = 0L
            var bestScore = -1
            for (i in 0 until assets.length()) {
                val a = assets.optJSONObject(i) ?: continue
                val name = a.optString("name", "").lowercase()
                if (!name.endsWith(".apk")) continue
                val url = a.optString("browser_download_url").takeIf { it.isNotBlank() } ?: continue
                val score = when {
                    name.startsWith("android-app-v") -> 3
                    name == "android-app-latest.apk" -> 2
                    name.contains("latest") -> 1
                    else -> 0
                }
                if (score > bestScore) {
                    bestScore = score
                    bestApkUrl = url
                    bestApkSize = a.optLong("size", 0L)
                }
            }

            val isNewer = if (rawTag.equals("latest", ignoreCase = true)) {
                false
            } else {
                compareSemVer(latestVer, cleanCurrent) > 0
            }

            val info = AppUpdateInfo(
                hasUpdate = isNewer && !bestApkUrl.isNullOrBlank(),
                currentVersion = cleanCurrent,
                latestTag = if (rawTag.startsWith("v", true)) rawTag else "v$latestVer",
                latestVersion = latestVer,
                releaseNotes = body,
                publishedAt = publishedAt,
                apkDownloadUrl = bestApkUrl,
                apkSizeBytes = bestApkSize,
                releasePageUrl = htmlUrl,
                recentReleases = recent
            )
            lastResult = info
            info
        } catch (e: Exception) {
            AppUpdateInfo(
                hasUpdate = false,
                currentVersion = cleanCurrent,
                latestTag = "v$cleanCurrent",
                latestVersion = cleanCurrent,
                releaseNotes = "",
                publishedAt = "",
                apkDownloadUrl = null,
                apkSizeBytes = 0L,
                releasePageUrl = releasesPageUrl,
                error = "Không kết nối được GitHub (${e.message ?: "lỗi mạng"})."
            )
        }
    }

    /**
     * Presents a clear, high-contrast Material 3 Update Dialog comparing `vCurrent -> vLatest`
     * with scrollable Changelog, direct DownloadManager + FileProvider installation, GitHub link,
     * and "Bỏ qua phiên bản này" option.
     */
    fun showUpdateDialog(activity: Activity, info: AppUpdateInfo) {
        if (activity.isFinishing || activity.isDestroyed) return

        val metaParts = ArrayList<String>()
        metaParts.add("Phiên bản: v${info.currentVersion}  →  ${info.latestTag}")
        if (info.publishedAt.isNotBlank()) metaParts.add("Ngày phát hành: ${info.publishedAt}")
        if (info.formattedSizeMb.isNotBlank()) metaParts.add("Dung lượng APK: ${info.formattedSizeMb}")

        val cleanNotes = info.releaseNotes
            .ifBlank { "• Cải thiện hiệu năng dịch truyện, tối ưu tốc độ và sửa lỗi ổn định." }
            .take(1800)

        val messageText = buildString {
            append(metaParts.joinToString("\n"))
            append("\n\n📋 Có gì mới ở bản này:\n")
            append(cleanNotes)
        }

        val density = activity.resources.displayMetrics.density
        val tv = TextView(activity).apply {
            text = messageText
            textSize = 13.5f
            setTextColor(ContextCompat.getColor(activity, R.color.text_primary))
            setLineSpacing(0f, 1.32f)
            val pad = (18 * density).toInt()
            setPadding(pad, (10 * density).toInt(), pad, (10 * density).toInt())
        }
        val scroll = ScrollView(activity).apply { addView(tv) }

        MaterialAlertDialogBuilder(activity)
            .setTitle("🎉 Đã có phiên bản mới ${info.latestTag}!")
            .setView(scroll)
            .setPositiveButton("⬇ Cập nhật ngay") { _, _ ->
                downloadAndInstallApk(activity, info)
            }
            .setNeutralButton("Xem trên GitHub") { _, _ ->
                openInBrowser(activity, info.releasePageUrl)
            }
            .setNegativeButton("Bỏ qua ${info.latestTag}") { _, _ ->
                skipVersion(activity, info.latestVersion)
                Toast.makeText(activity, "Đã bỏ qua thông báo cho ${info.latestTag}", Toast.LENGTH_SHORT).show()
            }
            .show()
    }

    /**
     * Downloads the `.apk` cleanly via Android `DownloadManager` (showing % notification)
     * and opens the system package installer via `FileProvider` when complete.
     * Automatically falls back to opening the direct `.apk` link in browser if restricted.
     */
    fun downloadAndInstallApk(activity: Activity, info: AppUpdateInfo) {
        val url = info.apkDownloadUrl
        if (url.isNullOrBlank()) {
            openInBrowser(activity, info.releasePageUrl)
            return
        }

        // If Android 8+ lacks direct install permission, let system browser handle the smooth download+install flow
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            Toast.makeText(activity, "Đang mở trình duyệt tải ${info.latestTag}…", Toast.LENGTH_SHORT).show()
            openInBrowser(activity, url)
            return
        }

        try {
            val dm = activity.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
            if (dm == null) {
                openInBrowser(activity, url)
                return
            }

            val fileName = "wipe-gemini-${info.latestTag}.apk"
            val destDir = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
            if (destDir == null) {
                openInBrowser(activity, url)
                return
            }
            val destFile = File(destDir, fileName)
            if (destFile.exists()) destFile.delete()

            val request = DownloadManager.Request(Uri.parse(url))
                .setTitle("Wipe Gemini ${info.latestTag}")
                .setDescription("Đang tải bản cập nhật Android APK…")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setMimeType("application/vnd.android.package-archive")
                .setDestinationUri(Uri.fromFile(destFile))
                .setAllowedOverMetered(true)
                .setAllowedOverRoaming(true)

            val downloadId = dm.enqueue(request)
            Toast.makeText(
                activity,
                "⬇ Đang tải ${info.latestTag} (${info.formattedSizeMb.ifBlank { "APK" }})… Xem tiến trình trên thanh thông báo.",
                Toast.LENGTH_LONG
            ).show()

            val appCtx = activity.applicationContext
            val receiver = object : BroadcastReceiver() {
                override fun onReceive(ctx: Context?, intent: Intent?) {
                    val doneId = intent?.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L) ?: -1L
                    if (doneId != downloadId) return
                    try {
                        appCtx.unregisterReceiver(this)
                    } catch (_: Exception) {
                    }
                    launchApkInstaller(appCtx, destFile, url)
                }
            }
            val filter = IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appCtx.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
            } else {
                @Suppress("DEPRECATION")
                appCtx.registerReceiver(receiver, filter)
            }
        } catch (_: Exception) {
            openInBrowser(activity, url)
        }
    }

    private fun launchApkInstaller(context: Context, apkFile: File, fallbackUrl: String) {
        try {
            if (!apkFile.exists() || apkFile.length() < 100_000L) {
                openInBrowser(context, fallbackUrl)
                return
            }
            val uri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                apkFile
            )
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(installIntent)
        } catch (_: Exception) {
            openInBrowser(context, fallbackUrl)
        }
    }

    private fun openInBrowser(context: Context, url: String) {
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        } catch (_: Exception) {
        }
    }

    private fun fetchJsonObject(url: String): JSONObject? {
        val req = Request.Builder()
            .url(url)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "WipeGeminiAndroid/${BuildConfig.VERSION_NAME}")
            .build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return null
            val body = res.body?.string() ?: return null
            return JSONObject(body)
        }
    }

    private fun fetchJsonArray(url: String): JSONArray? {
        val req = Request.Builder()
            .url(url)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "WipeGeminiAndroid/${BuildConfig.VERSION_NAME}")
            .build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return null
            val body = res.body?.string() ?: return null
            return JSONArray(body)
        }
    }
}
