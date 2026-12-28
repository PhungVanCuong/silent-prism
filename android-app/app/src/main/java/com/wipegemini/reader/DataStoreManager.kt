package com.wipegemini.reader

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI

data class LibraryEntry(
    val url: String,
    val title: String,
    val domain: String,
    val timestamp: Long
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
            val arr = settings.optJSONArray("apiKeys") ?: return 0
            var count = 0
            for (i in 0 until arr.length()) {
                if (arr.optString(i).trim().isNotEmpty()) count++
            }
            count
        } catch (_: Exception) {
            0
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
            val arr = JSONArray(raw)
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
                        timestamp = o.optLong("timestamp", 0L)
                    )
                )
            }
            out
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun saveEntryList(key: String, list: List<LibraryEntry>) {
        val arr = JSONArray()
        for (e in list) {
            arr.put(
                JSONObject()
                    .put("url", e.url)
                    .put("title", e.title)
                    .put("domain", e.domain)
                    .put("timestamp", e.timestamp)
            )
        }
        appPrefs.edit().putString(key, arr.toString()).apply()
    }

    companion object {
        const val SETTINGS_KEY = "wipe_gemini_settings_v1"
        private const val PREFS_EXT_STORAGE = "wipe_gemini_ext_storage"
        private const val PREFS_APP = "wipe_gemini_app_prefs"
        private const val KEY_HISTORY = "reading_history"
        private const val KEY_BOOKMARKS = "bookmarks"
        private const val MAX_HISTORY = 80

        fun extractDomain(url: String): String {
            return try {
                URI(url).host?.removePrefix("www.") ?: url
            } catch (_: Exception) {
                url
            }
        }
    }
}
