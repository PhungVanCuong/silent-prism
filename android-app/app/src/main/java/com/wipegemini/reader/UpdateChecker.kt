package com.wipegemini.reader

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class UpdateCheckResult(
    val hasUpdate: Boolean,
    val latestTag: String,
    val apkDownloadUrl: String?,
    val releasePageUrl: String,
    val error: String? = null
)

object UpdateChecker {

    const val REPO_SLUG = "PhungVanCuong/silent-prism"
    const val RELEASES_PAGE_URL = "https://github.com/$REPO_SLUG/releases"
    private const val API_LATEST = "https://api.github.com/repos/$REPO_SLUG/releases/latest"
    private const val API_LIST = "https://api.github.com/repos/$REPO_SLUG/releases?per_page=5"

    private val client = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    suspend fun checkLatestRelease(currentVersion: String): UpdateCheckResult = withContext(Dispatchers.IO) {
        try {
            val releaseObj = fetchJsonObject(API_LATEST) ?: fetchFirstReleaseFromList()
                ?: return@withContext UpdateCheckResult(
                    hasUpdate = false,
                    latestTag = "v$currentVersion",
                    apkDownloadUrl = null,
                    releasePageUrl = RELEASES_PAGE_URL,
                    error = "Chưa tìm thấy bản phát hành nào trên GitHub Releases."
                )

            val tag = releaseObj.optString("tag_name", "").ifBlank { "v$currentVersion" }
            val htmlUrl = releaseObj.optString("html_url", RELEASES_PAGE_URL)
            val assets = releaseObj.optJSONArray("assets") ?: JSONArray()
            var apkUrl: String? = null
            for (i in 0 until assets.length()) {
                val a = assets.optJSONObject(i) ?: continue
                val name = a.optString("name", "").lowercase()
                if (name.endsWith(".apk")) {
                    apkUrl = a.optString("browser_download_url").takeIf { it.isNotBlank() }
                    if (name.contains("latest")) break
                }
            }

            val isNewer = if (tag.equals("latest", ignoreCase = true)) {
                apkUrl != null
            } else {
                compareVersions(tag.removePrefix("v").removePrefix("V"), currentVersion.removePrefix("v").removePrefix("V")) > 0
            }

            UpdateCheckResult(
                hasUpdate = isNewer && !apkUrl.isNullOrBlank(),
                latestTag = tag,
                apkDownloadUrl = apkUrl,
                releasePageUrl = htmlUrl
            )
        } catch (e: Exception) {
            UpdateCheckResult(
                hasUpdate = false,
                latestTag = "v$currentVersion",
                apkDownloadUrl = null,
                releasePageUrl = RELEASES_PAGE_URL,
                error = "Không kết nối được GitHub (${e.message ?: "lỗi mạng"})."
            )
        }
    }

    private fun fetchJsonObject(url: String): JSONObject? {
        val req = Request.Builder()
            .url(url)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "WipeGeminiAndroid")
            .build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return null
            val body = res.body?.string() ?: return null
            return JSONObject(body)
        }
    }

    private fun fetchFirstReleaseFromList(): JSONObject? {
        val req = Request.Builder()
            .url(API_LIST)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", "WipeGeminiAndroid")
            .build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return null
            val body = res.body?.string() ?: return null
            val arr = JSONArray(body)
            return if (arr.length() > 0) arr.optJSONObject(0) else null
        }
    }

    private fun compareVersions(a: String, b: String): Int {
        val pa = a.split(".").map { it.takeWhile { c -> c.isDigit() }.toIntOrNull() ?: 0 }
        val pb = b.split(".").map { it.takeWhile { c -> c.isDigit() }.toIntOrNull() ?: 0 }
        val max = maxOf(pa.size, pb.size)
        for (i in 0 until max) {
            val va = pa.getOrElse(i) { 0 }
            val vb = pb.getOrElse(i) { 0 }
            if (va != vb) return va.compareTo(vb)
        }
        return 0
    }
}
