package com.wipegemini.reader

import android.content.Context
import android.net.Uri
import org.json.JSONObject
import java.util.ArrayDeque
import java.util.Locale

data class AdBlockLogEntry(
    val timestamp: Long,
    val category: String,
    val url: String
)

/**
 * AdGuard-Grade 6-Category Native Android Ad, Tracker & Pop-under Blocker (`AdBlockEngine.kt`):
 *  - 6 independently toggleable categories (`base`, `vietnam`, `privacy`, `annoyances`, `popunder`, `custom`)
 *  - Privacy URL Query Parameter Stripping (`utm_*`, `fbclid`, `gclid`, `yclid`, `mc_eid`, `msclkid`)
 *  - Thread-safe 100-item Filtering Log ring buffer
 *  - Supports User Rules (`domain.com` + AdGuard Element Picker `domain##selector` CSS)
 *  - Protects 100% of Comic CDNs and all 18+ AI provider API hosts
 */
class AdBlockEngine(
    context: Context,
    private val dataStore: DataStoreManager
) {
    private val categoryDomainSets = HashMap<String, HashSet<String>>()
    private val allBlockedDomains = HashSet<String>(180)
    private val safeAllowDomains = HashSet<String>(64)
    private var cosmeticCss: String = ""
    private val filteringLog = ArrayDeque<AdBlockLogEntry>(104)

    private val trackingParams = setOf(
        "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id",
        "fbclid", "gclid", "yclid", "mc_eid", "msclkid", "igshid", "twclid"
    )

    private val urlPathPatterns = listOf(
        Pair(Regex("/ads/[^/]*\\.(js|html|php|gif|png|webp)", RegexOption.IGNORE_CASE), "base"),
        Pair(Regex("[/_-]popunder[._-]", RegexOption.IGNORE_CASE), "popunder"),
        Pair(Regex("[/_-]banner[_-]?ads?[._/-]", RegexOption.IGNORE_CASE), "base"),
        Pair(Regex("/tracking(\\.min)?\\.js(\\?|$)", RegexOption.IGNORE_CASE), "privacy"),
        Pair(Regex("/adframe\\.(js|html|php)", RegexOption.IGNORE_CASE), "base"),
        Pair(Regex("/prebid(\\.min)?\\.js(\\?|$)", RegexOption.IGNORE_CASE), "base"),
        Pair(Regex("/adsbygoogle\\.js(\\?|$)", RegexOption.IGNORE_CASE), "base"),
        Pair(Regex("/(?:fuckadblock|blockadblock|anti-?adblock)[^/]*\\.js", RegexOption.IGNORE_CASE), "annoyances")
    )

    init {
        loadLinesIntoSet(context, "ext/adblock-domains.txt", allBlockedDomains)
        loadLinesIntoSet(context, "ext/adblock-safe-allowlist.txt", safeAllowDomains)
        for (cat in listOf("base", "vietnam", "privacy", "annoyances", "popunder")) {
            val set = HashSet<String>(48)
            loadLinesIntoSet(context, "ext/adblock-cat-$cat.txt", set)
            categoryDomainSets[cat] = set
        }
        cosmeticCss = try {
            context.assets.open("ext/adblock-cosmetic.css").bufferedReader().use { it.readText() }
        } catch (_: Exception) {
            ""
        }
    }

    private fun loadLinesIntoSet(context: Context, assetPath: String, target: HashSet<String>) {
        try {
            context.assets.open(assetPath).bufferedReader().useLines { lines ->
                for (raw in lines) {
                    val clean = raw.trim().lowercase(Locale.ROOT)
                    if (clean.isNotEmpty() && !clean.startsWith("#")) {
                        target.add(clean)
                    }
                }
            }
        } catch (_: Exception) {
        }
    }

    @Synchronized
    fun recordLog(category: String, url: String) {
        if (filteringLog.size >= 100) filteringLog.removeLast()
        filteringLog.addFirst(AdBlockLogEntry(System.currentTimeMillis(), category, url.take(160)))
    }

    @Synchronized
    fun getFilteringLog(): List<AdBlockLogEntry> = filteringLog.toList()

    @Synchronized
    fun clearFilteringLog() {
        filteringLog.clear()
    }

    fun isEnabled(): Boolean = dataStore.isAdblockEnabled()

    fun isPageWhitelisted(pageUrl: String?): Boolean {
        val host = extractHost(pageUrl)
        if (host.isEmpty()) return false
        val wl = dataStore.getAdblockWhitelist()
        return wl.any { w ->
            val cleanW = w.trim().lowercase(Locale.ROOT).removePrefix("www.")
            cleanW.isNotEmpty() && (host == cleanW || host.endsWith(".$cleanW"))
        }
    }

    /**
     * Strips privacy-tracking query parameters (`utm_*`, `fbclid`, `gclid`, `yclid`, `mc_eid`, `msclkid`)
     * when `privacy` category is enabled. Returns cleaned URL or null if unchanged.
     */
    fun stripTrackingParamsIfNeeded(rawUrl: String?): String? {
        if (!isEnabled() || rawUrl.isNullOrBlank()) return null
        val cats = dataStore.getAdblockCategories()
        if (cats["privacy"] == false) return null
        if (!rawUrl.contains("?")) return null

        return try {
            val uri = Uri.parse(rawUrl)
            val names = uri.queryParameterNames
            if (names.isEmpty() || names.none { trackingParams.contains(it.lowercase(Locale.ROOT)) }) {
                return null
            }
            val builder = uri.buildUpon().clearQuery()
            for (name in names) {
                if (trackingParams.contains(name.lowercase(Locale.ROOT))) continue
                for (value in uri.getQueryParameters(name)) {
                    builder.appendQueryParameter(name, value)
                }
            }
            val cleaned = builder.build().toString()
            if (cleaned != rawUrl) {
                recordLog("privacy", "Cleaned tracking params: $rawUrl")
                cleaned
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    fun shouldBlockRequest(url: String?, pageUrl: String?): Boolean {
        if (!isEnabled() || url.isNullOrBlank()) return false
        if (isPageWhitelisted(pageUrl)) return false

        val host = extractHost(url)
        if (host.isEmpty()) return false

        // Strictly allow safe comic CDNs & all 18+ AI provider APIs
        if (matchesSetSuffix(host, safeAllowDomains)) return false

        val cats = dataStore.getAdblockCategories()
        val hasSplitSets = categoryDomainSets.values.any { it.isNotEmpty() }

        if (hasSplitSets) {
            for ((catId, domainSet) in categoryDomainSets) {
                if (cats[catId] != false && matchesSetSuffix(host, domainSet)) {
                    recordLog(catId, url)
                    return true
                }
            }
        } else if (cats["base"] != false && matchesSetSuffix(host, allBlockedDomains)) {
            recordLog("base", url)
            return true
        }

        // Category 6 (`custom`): User domain rules (skip CSS `##` rules here)
        if (cats["custom"] != false) {
            val custom = dataStore.getAdblockCustomRules()
            for (rule in custom) {
                val trimmed = rule.trim()
                if (trimmed.isEmpty() || trimmed.startsWith("#") || trimmed.startsWith("!") || trimmed.contains("##")) continue
                val clean = trimmed.lowercase(Locale.ROOT).removePrefix("||").removeSuffix("^")
                if (host == clean || host.endsWith(".$clean") || url.lowercase(Locale.ROOT).contains(clean)) {
                    recordLog("custom", url)
                    return true
                }
            }
        }

        // Tier 3 safe ad URL patterns respecting category toggles
        for ((re, catId) in urlPathPatterns) {
            if (cats[catId] != false && re.containsMatchIn(url)) {
                recordLog(catId, url)
                return true
            }
        }
        return false
    }

    fun isBlockedAppScheme(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val lower = url.trim().lowercase(Locale.ROOT)
        return lower.startsWith("intent:") ||
            lower.startsWith("market:") ||
            lower.startsWith("shopee:") ||
            lower.startsWith("lazada:") ||
            lower.startsWith("tiktok:")
    }

    fun shouldBlockPopupOrRedirect(targetUrl: String?, currentPageUrl: String?): Boolean {
        if (!isEnabled()) return false
        val cats = dataStore.getAdblockCategories()
        if (cats["popunder"] == false) return false
        if (targetUrl.isNullOrBlank()) return true
        if (isBlockedAppScheme(targetUrl)) {
            recordLog("popunder", targetUrl)
            return true
        }
        if (isPageWhitelisted(currentPageUrl)) return false
        if (shouldBlockRequest(targetUrl, currentPageUrl)) return true

        val tHost = extractHost(targetUrl)
        if (tHost.isEmpty()) return true
        if (matchesSetSuffix(tHost, safeAllowDomains)) return false

        val curHost = extractHost(currentPageUrl)
        if (curHost.isNotEmpty() && !sameRootDomain(tHost, curHost)) {
            val lower = targetUrl.lowercase(Locale.ROOT)
            if (lower.contains("redirect") || lower.contains("popunder") || lower.contains("clickid") ||
                lower.contains("aff_id") || lower.contains("bet") || lower.contains("casino")
            ) {
                recordLog("popunder", targetUrl)
                return true
            }
        }
        return false
    }

    fun buildCosmeticInjectJs(pageUrl: String?): String? {
        if (!isEnabled() || isPageWhitelisted(pageUrl)) return null
        val cats = dataStore.getAdblockCategories()
        val host = extractHost(pageUrl)
        val cssBuilder = StringBuilder()

        if ((cats["base"] != false || cats["vietnam"] != false || cats["annoyances"] != false) && cosmeticCss.isNotBlank()) {
            cssBuilder.append(cosmeticCss).append('\n')
        }
        if (cats["custom"] != false) {
            val userSelectors = ArrayList<String>()
            for (raw in dataStore.getAdblockCustomRules()) {
                val idx = raw.indexOf("##")
                if (idx == -1) continue
                val dom = raw.substring(0, idx).trim().lowercase(Locale.ROOT).removePrefix("www.")
                val sel = raw.substring(idx + 2).trim()
                if (sel.isNotEmpty() && (dom.isEmpty() || host == dom || host.endsWith(".$dom"))) {
                    userSelectors.add(sel)
                }
            }
            if (userSelectors.isNotEmpty()) {
                cssBuilder.append(userSelectors.joinToString(",\n"))
                cssBuilder.append(" { display:none!important; visibility:hidden!important; opacity:0!important; pointer-events:none!important; }\n")
            }
        }

        val combinedCss = cssBuilder.toString().trim()
        val quotedCss = JSONObject.quote(combinedCss)
        val antiAdblockJs = if (cats["annoyances"] != false) {
            "try{window.canRunAds=true;window.isAdBlockActive=false;}catch(e){}"
        } else {
            ""
        }
        return """
            (function(){
              $antiAdblockJs
              var css=$quotedCss;
              var el=document.getElementById('wipe-coccoc-adblock-css');
              if(!css){ if(el) el.remove(); return; }
              if(!el){ el=document.createElement('style'); el.id='wipe-coccoc-adblock-css'; (document.head||document.documentElement).appendChild(el); }
              el.textContent=css;
            })();
        """.trimIndent()
    }

    private fun matchesSetSuffix(host: String, set: HashSet<String>): Boolean {
        if (set.contains(host)) return true
        var idx = host.indexOf('.')
        while (idx != -1) {
            val parent = host.substring(idx + 1)
            if (set.contains(parent)) return true
            idx = host.indexOf('.', idx + 1)
        }
        return false
    }

    private fun extractHost(url: String?): String {
        if (url.isNullOrBlank()) return ""
        return try {
            Uri.parse(url).host?.lowercase(Locale.ROOT)?.removePrefix("www.") ?: ""
        } catch (_: Exception) {
            ""
        }
    }

    private fun sameRootDomain(a: String, b: String): Boolean {
        val pa = a.split(".")
        val pb = b.split(".")
        if (pa.size < 2 || pb.size < 2) return a == b
        return pa.takeLast(2) == pb.takeLast(2)
    }
}
