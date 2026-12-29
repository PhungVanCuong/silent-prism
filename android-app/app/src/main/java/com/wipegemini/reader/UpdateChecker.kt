package com.wipegemini.reader

import android.content.Context

data class UpdateCheckResult(
    val hasUpdate: Boolean,
    val latestTag: String,
    val apkDownloadUrl: String?,
    val releasePageUrl: String,
    val releaseNotes: String = "",
    val publishedAt: String = "",
    val sizeMb: String = "",
    val error: String? = null
)

/**
 * Compatibility facade delegating cleanly to [GitHubUpdateManager].
 */
object UpdateChecker {
    val REPO_SLUG: String get() = GitHubUpdateManager.repoSlug
    val RELEASES_PAGE_URL: String get() = GitHubUpdateManager.releasesPageUrl

    suspend fun checkLatestRelease(context: Context, currentVersion: String = BuildConfig.VERSION_NAME): UpdateCheckResult {
        val info = GitHubUpdateManager.checkForUpdates(context, force = true, currentVersion = currentVersion)
        return UpdateCheckResult(
            hasUpdate = info.hasUpdate,
            latestTag = info.latestTag,
            apkDownloadUrl = info.apkDownloadUrl,
            releasePageUrl = info.releasePageUrl,
            releaseNotes = info.releaseNotes,
            publishedAt = info.publishedAt,
            sizeMb = info.formattedSizeMb,
            error = info.error
        )
    }
}
