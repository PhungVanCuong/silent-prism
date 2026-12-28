package com.wipegemini.reader

import android.net.Uri
import java.util.Locale

object AdBlocker {

    private val BLOCKED_DOMAIN_SUFFIXES = setOf(
        "doubleclick.net",
        "googlesyndication.com",
        "googleadservices.com",
        "adservice.google.com",
        "popads.net",
        "popcash.net",
        "propellerads.com",
        "propellerclick.com",
        "exoclick.com",
        "exosrv.com",
        "juicyads.com",
        "trafficjunky.net",
        "adsterra.com",
        "highperformanceformat.com",
        "profitabledisplaynetwork.com",
        "monetag.com",
        "onclickalgo.com",
        "onclickads.net",
        "alwingulla.com",
        "taboola.com",
        "outbrain.com",
        "mgid.com",
        "revcontent.com",
        "syndication.realsrv.com",
        "realsrv.com",
        "acint.net",
        "adnxs.com",
        "criteo.com",
        "hilltopads.net",
        "a-ads.com",
        "clickadu.com",
        "tsyndicate.com",
        "bet365.com",
        "1xbet.com"
    )

    private val ALLOWED_APP_HOSTS = setOf(
        "appassets.androidplatform.net",
        "generativelanguage.googleapis.com",
        "translate.google.com",
        "aistudio.google.com"
    )

    fun isAdUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val uri = try {
            Uri.parse(url)
        } catch (_: Exception) {
            return false
        }
        val host = uri.host?.lowercase(Locale.ROOT) ?: return false
        if (host in ALLOWED_APP_HOSTS) return false
        return matchesBlockedHost(host)
    }

    fun shouldBlockPopup(targetUrl: String?, currentPageUrl: String?): Boolean {
        if (targetUrl.isNullOrBlank()) return true
        val tUri = try {
            Uri.parse(targetUrl)
        } catch (_: Exception) {
            return true
        }
        val scheme = tUri.scheme?.lowercase(Locale.ROOT) ?: ""
        if (scheme != "http" && scheme != "https") return true
        val tHost = tUri.host?.lowercase(Locale.ROOT) ?: return true
        if (matchesBlockedHost(tHost)) return true

        val curHost = try {
            Uri.parse(currentPageUrl ?: "").host?.lowercase(Locale.ROOT) ?: ""
        } catch (_: Exception) {
            ""
        }
        if (curHost.isNotEmpty() && !sameRootDomain(tHost, curHost)) {
            val path = (tUri.path ?: "").lowercase(Locale.ROOT)
            if (path.contains("redirect") || path.contains("pop") || path.contains("click") || path.contains("offer")) {
                return true
            }
        }
        return false
    }

    private fun matchesBlockedHost(host: String): Boolean {
        for (suffix in BLOCKED_DOMAIN_SUFFIXES) {
            if (host == suffix || host.endsWith(".$suffix")) return true
        }
        return false
    }

    private fun sameRootDomain(a: String, b: String): Boolean {
        val partsA = a.split(".")
        val partsB = b.split(".")
        if (partsA.size < 2 || partsB.size < 2) return a == b
        return partsA.takeLast(2) == partsB.takeLast(2)
    }
}
