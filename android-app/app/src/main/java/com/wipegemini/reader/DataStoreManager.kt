package com.wipegemini.reader

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

data class LibraryEntry(
    val url: String,
    val title: String,
    val domain: String,
    val timestamp: Long,
    val tag: String = "reading",
    val pinned: Boolean = false,
    val translatedImages: Int = 0
)

data class CustomShortcut(
    val name: String,
    val url: String
)

class DataStoreManager(context: Context) {

    private val extPrefs = context.getSharedPreferences(PREFS_EXT_STORAGE, Context.MODE_PRIVATE)
    private val appPrefs = context.getSharedPreferences(PREFS_APP, Context.MODE_PRIVATE)

    @Synchronized
    fun getAllExtStorageJson(): String {
        val out = JSONObject()
        for ((k, v) in extPrefs.all) {
            if (v is String) {
                try {
                    out.put(k, JSONObject(v))
                } catch (_: Exception) {
                    try {
                        out.put(k, JSONArray(v))
                    } catch (_: Exception) {
                        val trimmed = v.trim()
                        when {
                            trimmed == "true" -> out.put(k, true)
                            trimmed == "false" -> out.put(k, false)
                            trimmed == "null" -> out.put(k, JSONObject.NULL)
                            trimmed.startsWith("\"") && trimmed.endsWith("\"") && trimmed.length >= 2 -> {
                                out.put(k, JSONObject("{\"v\":$trimmed}").get("v"))
                            }
                            else -> out.put(k, v)
                        }
                    }
                }
            } else if (v != null) {
                out.put(k, v)
            }
        }
        return out.toString()
    }

    @Synchronized
    fun setExtStorageJson(itemsJson: String): String {
        val obj = JSONObject(itemsJson)
        val changes = JSONObject()
        val editor = extPrefs.edit()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val newVal = obj.get(k)
            val oldRaw = extPrefs.getString(k, null)
            val ch = JSONObject()
            if (oldRaw != null) {
                try {
                    ch.put("oldValue", JSONObject(oldRaw))
                } catch (_: Exception) {
                    ch.put("oldValue", oldRaw)
                }
            }
            ch.put("newValue", newVal)
            changes.put(k, ch)
            editor.putString(k, newVal.toString())
        }
        editor.apply()
        return changes.toString()
    }

    @Synchronized
    fun removeExtStorageJson(keysJson: String): String {
        val arr = JSONArray(keysJson)
        val changes = JSONObject()
        val editor = extPrefs.edit()
        for (i in 0 until arr.length()) {
            val k = arr.optString(i)
            if (k.isBlank()) continue
            val oldRaw = extPrefs.getString(k, null)
            if (oldRaw != null) {
                changes.put(k, JSONObject().put("oldValue", oldRaw))
            }
            editor.remove(k)
        }
        editor.apply()
        return changes.toString()
    }

    @Synchronized
    fun clearExtStorage(): String {
        val changes = JSONObject()
        for ((k, v) in extPrefs.all) {
            changes.put(k, JSONObject().put("oldValue", v ?: JSONObject.NULL))
        }
        extPrefs.edit().clear().apply()
        return changes.toString()
    }

    fun getApiKeyCount(): Int {
        val raw = extPrefs.getString(SETTINGS_KEY, null) ?: return 0
        return try {
            val settings = JSONObject(raw)
            var count = 0
            val seen = HashSet<String>()
            val uKeys = settings.optJSONArray("universalKeys")
            if (uKeys != null) {
                for (i in 0 until uKeys.length()) {
                    val item = uKeys.optJSONObject(i) ?: continue
                    if (!item.optBoolean("enabled", true)) continue
                    val k = item.optString("apiKey").trim()
                    if (k.isNotEmpty() && seen.add(k)) count++
                }
            }
            val arr = settings.optJSONArray("apiKeys")
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val k = arr.optString(i).trim()
                    if (k.isNotEmpty() && seen.add(k)) count++
                }
            }
            val pConfigs = settings.optJSONObject("providerConfigs")
            if (pConfigs != null) {
                val pKeys = pConfigs.keys()
                while (pKeys.hasNext()) {
                    val cfg = pConfigs.optJSONObject(pKeys.next()) ?: continue
                    val ka = cfg.optJSONArray("apiKeys") ?: continue
                    for (i in 0 until ka.length()) {
                        val k = ka.optString(i).trim()
                        if (k.isNotEmpty() && seen.add(k)) count++
                    }
                }
            }
            count
        } catch (_: Exception) {
            0
        }
    }

    fun getActiveProviderId(): String {
        val raw = extPrefs.getString(SETTINGS_KEY, null) ?: return "gemini"
        return try {
            JSONObject(raw).optString("activeProvider", "gemini").ifBlank { "gemini" }
        } catch (_: Exception) {
            "gemini"
        }
    }

    fun isAdblockEnabled(): Boolean {
        val raw = extPrefs.getString(SETTINGS_KEY, null) ?: return true
        return try {
            JSONObject(raw).optBoolean("adblockEnabled", true)
        } catch (_: Exception) {
            true
        }
    }

    fun getAdblockWhitelist(): List<String> = readSettingsStringArray("adblockWhitelist")

    fun getAdblockCustomRules(): List<String> = readSettingsStringArray("adblockCustomRules")

    fun getAdblockCategories(): Map<String, Boolean> {
        val defaults = linkedMapOf(
            "base" to true,
            "vietnam" to true,
            "privacy" to true,
            "annoyances" to true,
            "popunder" to true,
            "custom" to true
        )
        val raw = extPrefs.getString(SETTINGS_KEY, null) ?: return defaults
        return try {
            val cats = JSONObject(raw).optJSONObject("adblockCategories") ?: return defaults
            for (k in defaults.keys.toList()) {
                defaults[k] = cats.optBoolean(k, true)
            }
            defaults
        } catch (_: Exception) {
            defaults
        }
    }

    fun setAdblockCategory(categoryId: String, enabled: Boolean): String {
        val next = JSONObject()
        for ((k, v) in getAdblockCategories()) {
            next.put(k, if (k == categoryId) enabled else v)
        }
        return updateSettingsPartial(JSONObject().put("adblockCategories", next))
    }

    fun addAdblockCustomRule(rule: String): String {
        val clean = rule.trim()
        if (clean.isEmpty()) return "{}"
        val list = getAdblockCustomRules().toMutableList()
        if (!list.contains(clean)) list.add(clean)
        val arr = JSONArray()
        for (item in list) arr.put(item)
        return updateSettingsPartial(JSONObject().put("adblockCustomRules", arr))
    }

    fun toggleAdblockWhitelist(host: String): Boolean {
        val clean = host.trim().lowercase().removePrefix("www.")
        if (clean.isEmpty()) return false
        val current = getAdblockWhitelist().map { it.trim().lowercase().removePrefix("www.") }.toMutableList()
        val added = if (current.contains(clean)) {
            current.removeAll { it == clean }
            false
        } else {
            current.add(clean)
            true
        }
        val arr = JSONArray()
        for (item in current.distinct()) arr.put(item)
        updateSettingsPartial(JSONObject().put("adblockWhitelist", arr))
        return added
    }

    fun getThemeMode(): String = appPrefs.getString(KEY_THEME_MODE, "dark") ?: "dark"

    fun setThemeMode(mode: String) {
        val clean = if (mode in listOf("dark", "amoled", "light")) mode else "dark"
        appPrefs.edit().putString(KEY_THEME_MODE, clean).apply()
    }

    fun isPrivacyNoHistory(): Boolean {
        val raw = extPrefs.getString(SETTINGS_KEY, null) ?: return false
        return try {
            JSONObject(raw).optBoolean("privacyNoHistory", false)
        } catch (_: Exception) {
            false
        }
    }

    fun isVolumeKeyScrollEnabled(): Boolean {
        val raw = extPrefs.getString(SETTINGS_KEY, null) ?: return false
        return try {
            JSONObject(raw).optBoolean("volumeKeyScroll", false)
        } catch (_: Exception) {
            false
        }
    }

    fun isAutoTranslateSite(pageUrl: String?): Boolean {
        val host = extractDomain(pageUrl ?: "").lowercase().removePrefix("www.")
        if (host.isEmpty()) return false
        val sites = readSettingsStringArray("autoTranslateSites")
        return sites.any { s ->
            val clean = s.trim().lowercase().removePrefix("www.")
            clean.isNotEmpty() && (host == clean || host.endsWith(".$clean"))
        }
    }

    fun getCustomShortcuts(): List<CustomShortcut> {
        val raw = appPrefs.getString(KEY_SHORTCUTS, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            val out = ArrayList<CustomShortcut>(arr.length())
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val u = o.optString("url").trim()
                if (u.isEmpty()) continue
                out.add(CustomShortcut(o.optString("name", extractDomain(u)), u))
            }
            out
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun addCustomShortcut(name: String, url: String) {
        val cleanUrl = if (url.startsWith("http://", true) || url.startsWith("https://", true)) url else "https://$url"
        val cleanName = name.trim().ifEmpty { extractDomain(cleanUrl) }
        val next = getCustomShortcuts().filterNot { it.url == cleanUrl }.toMutableList()
        next.add(0, CustomShortcut(cleanName, cleanUrl))
        val arr = JSONArray()
        for (s in next.take(16)) arr.put(JSONObject().put("name", s.name).put("url", s.url))
        appPrefs.edit().putString(KEY_SHORTCUTS, arr.toString()).apply()
    }

    fun removeCustomShortcut(url: String) {
        val next = getCustomShortcuts().filterNot { it.url == url }
        val arr = JSONArray()
        for (s in next) arr.put(JSONObject().put("name", s.name).put("url", s.url))
        appPrefs.edit().putString(KEY_SHORTCUTS, arr.toString()).apply()
    }

    fun getBookshelfJson(): String {
        val root = JSONObject()
        root.put("bookmarks", entryListToJsonArray(getBookmarks()))
        root.put("history", entryListToJsonArray(getHistory()))
        return root.toString()
    }

    fun importBookshelfJson(rawJson: String) {
        try {
            val root = JSONObject(rawJson)
            root.optJSONArray("bookmarks")?.let { arr ->
                val list = parseEntryArray(arr)
                if (list.isNotEmpty()) saveEntryList(KEY_BOOKMARKS, list)
            }
            root.optJSONArray("history")?.let { arr ->
                val list = parseEntryArray(arr)
                if (list.isNotEmpty()) saveEntryList(KEY_HISTORY, list.take(MAX_HISTORY))
            }
        } catch (_: Exception) {
        }
    }

    fun updateBookmarkMeta(url: String, tag: String? = null, pinned: Boolean? = null, title: String? = null) {
        val list = getBookmarks().map { e ->
            if (e.url == url) {
                e.copy(
                    tag = tag ?: e.tag,
                    pinned = pinned ?: e.pinned,
                    title = title?.trim()?.ifEmpty { e.title } ?: e.title
                )
            } else {
                e
            }
        }
        saveEntryList(KEY_BOOKMARKS, list)
    }

    private fun readSettingsStringArray(field: String): List<String> {
        val raw = extPrefs.getString(SETTINGS_KEY, null) ?: return emptyList()
        return try {
            val arr = JSONObject(raw).optJSONArray(field) ?: return emptyList()
            val out = ArrayList<String>(arr.length())
            for (i in 0 until arr.length()) {
                val s = arr.optString(i).trim()
                if (s.isNotEmpty()) out.add(s)
            }
            out
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun getCurrentColorPreset(): String {
        val raw = extPrefs.getString(SETTINGS_KEY, null) ?: return "standard"
        return try {
            JSONObject(raw).optString("colorPreset", "standard")
        } catch (_: Exception) {
            "standard"
        }
    }

    fun getCurrentDarkBgColor(): String {
        val raw = extPrefs.getString(SETTINGS_KEY, null) ?: return "#FFE600"
        return try {
            JSONObject(raw).optString("darkBgTextColor", "#FFE600")
        } catch (_: Exception) {
            "#FFE600"
        }
    }

    fun updateSettingsPartial(partial: JSONObject): String {
        val raw = extPrefs.getString(SETTINGS_KEY, null)
        val current = try {
            if (raw != null) JSONObject(raw) else JSONObject()
        } catch (_: Exception) {
            JSONObject()
        }
        val keys = partial.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            current.put(k, partial.get(k))
        }
        return setExtStorageJson(JSONObject().put(SETTINGS_KEY, current).toString())
    }

    // =========================================================================
    // Reading History & Bookmarks
    // =========================================================================
    fun addHistory(url: String, title: String) {
        if (!url.startsWith("http://") && !url.startsWith("https://")) return
        val cleanDomain = extractDomain(url)
        val cleanTitle = title.trim().ifEmpty { cleanDomain }
        val list = getHistory().toMutableList()
        list.removeAll { it.url == url }
        list.add(0, LibraryEntry(url, cleanTitle, cleanDomain, System.currentTimeMillis()))
        saveEntryList(KEY_HISTORY, list.take(MAX_HISTORY))
    }

    fun getHistory(): List<LibraryEntry> = readEntryList(KEY_HISTORY)

    fun removeHistory(url: String) {
        val list = getHistory().filterNot { it.url == url }
        saveEntryList(KEY_HISTORY, list)
    }

    fun clearHistory() {
        appPrefs.edit().remove(KEY_HISTORY).apply()
    }

    fun isBookmarked(url: String): Boolean = getBookmarks().any { it.url == url }

    fun toggleBookmark(url: String, title: String): Boolean {
        val list = getBookmarks().toMutableList()
        val existingIdx = list.indexOfFirst { it.url == url }
        return if (existingIdx >= 0) {
            list.removeAt(existingIdx)
            saveEntryList(KEY_BOOKMARKS, list)
            false
        } else {
            val domain = extractDomain(url)
            list.add(0, LibraryEntry(url, title.trim().ifEmpty { domain }, domain, System.currentTimeMillis()))
            saveEntryList(KEY_BOOKMARKS, list)
            true
        }
    }

    fun getBookmarks(): List<LibraryEntry> = readEntryList(KEY_BOOKMARKS)

    fun removeBookmark(url: String) {
        saveEntryList(KEY_BOOKMARKS, getBookmarks().filterNot { it.url == url })
    }

    fun clearBookmarks() {
        appPrefs.edit().remove(KEY_BOOKMARKS).apply()
    }

    private fun readEntryList(key: String): List<LibraryEntry> {
        val raw = appPrefs.getString(key, null) ?: return emptyList()
        return try {
            parseEntryArray(JSONArray(raw))
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun parseEntryArray(arr: JSONArray): List<LibraryEntry> {
        val out = ArrayList<LibraryEntry>(arr.length())
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val url = o.optString("url")
            if (url.isBlank()) continue
            out.add(
                LibraryEntry(
                    url = url,
                    title = o.optString("title", extractDomain(url)),
                    domain = o.optString("domain", extractDomain(url)),
                    timestamp = o.optLong("timestamp", 0L),
                    tag = o.optString("tag", "reading").ifBlank { "reading" },
                    pinned = o.optBoolean("pinned", false),
                    translatedImages = o.optInt("translatedImages", 0)
                )
            )
        }
        return out
    }

    private fun entryListToJsonArray(list: List<LibraryEntry>): JSONArray {
        val arr = JSONArray()
        for (e in list) {
            arr.put(
                JSONObject()
                    .put("url", e.url)
                    .put("title", e.title)
                    .put("domain", e.domain)
                    .put("timestamp", e.timestamp)
                    .put("tag", e.tag)
                    .put("pinned", e.pinned)
                    .put("translatedImages", e.translatedImages)
            )
        }
        return arr
    }

    private fun saveEntryList(key: String, list: List<LibraryEntry>) {
        appPrefs.edit().putString(key, entryListToJsonArray(list).toString()).apply()
    }

    companion object {
        const val SETTINGS_KEY = "wipe_gemini_settings_v1"
        private const val PREFS_EXT_STORAGE = "wipe_gemini_ext_storage"
        private const val PREFS_APP = "wipe_gemini_app_prefs"
        private const val KEY_HISTORY = "reading_history"
        private const val KEY_BOOKMARKS = "bookmarks"
        private const val KEY_SHORTCUTS = "custom_shortcuts"
        private const val KEY_THEME_MODE = "app_theme_mode"
        private const val MAX_HISTORY = 120

        fun extractDomain(url: String): String {
            return try {
                URI(url).host?.removePrefix("www.") ?: url
            } catch (_: Exception) {
                url
            }
        }
    }
}
