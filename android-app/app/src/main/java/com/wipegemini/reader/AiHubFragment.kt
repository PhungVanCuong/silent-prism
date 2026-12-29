package com.wipegemini.reader

import android.os.Bundle

/**
 * Tab 3 — Nền tảng AI (Multi-Provider AI Hub):
 * Dedicated Fumetto tab displaying all 14+ AI Providers with clear Free/Paid badges,
 * API Key / Usage links, Bulk Paste, Live Quota Check (OpenRouter/DeepSeek/Headers),
 * and Per-AI / Per-Key Usage Statistics Dashboard (`options.html#sec-keys`).
 */
class AiHubFragment : SettingsFragment() {
    override val initialOptionsHash: String = "#sec-keys"
    override val showThemeHeader: Boolean = false

    companion object {
        fun newInstance(): AiHubFragment = AiHubFragment().apply {
            arguments = Bundle()
        }
    }
}
