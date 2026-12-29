package com.wipegemini.reader

import android.annotation.SuppressLint
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import com.wipegemini.reader.databinding.FragmentSettingsBinding
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.nio.charset.StandardCharsets

open class SettingsFragment : Fragment() {

    protected open val initialOptionsHash: String = "#sec-profile"
    protected open val showThemeHeader: Boolean = true

    private var _binding: FragmentSettingsBinding? = null
    private val binding get() = _binding!!

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingExportJson: String? = null

    private val importJsonLauncher = registerForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments()
    ) { uris ->
        filePathCallback?.onReceiveValue(if (uris.isNullOrEmpty()) null else uris.toTypedArray())
        filePathCallback = null
    }

    private val exportJsonLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")
    ) { uri ->
        val content = pendingExportJson
        pendingExportJson = null
        if (uri != null && content != null) {
            try {
                requireContext().contentResolver.openOutputStream(uri)?.use { out ->
                    out.write(content.toByteArray(StandardCharsets.UTF_8))
                }
                Toast.makeText(requireContext(), "Đã xuất file cấu hình JSON ✓", Toast.LENGTH_SHORT).show()
            } catch (e: Exception) {
                Toast.makeText(requireContext(), "Lỗi ghi file: ${e.message}", Toast.LENGTH_SHORT).show()
            }
        }
    }

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        _binding = FragmentSettingsBinding.inflate(inflater, container, false)
        return binding.root
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        val app = requireActivity().application as WipeApp
        val host = app.runtimeHost

        binding.settingsThemeBar.visibility = if (showThemeHeader) View.VISIBLE else View.GONE
        if (showThemeHeader) {
            setupThemeButtons(app.dataStore)
        }

        val wv = binding.webviewSettings
        val savedTheme = app.dataStore.getThemeMode()
        wv.setBackgroundColor(Color.parseColor(if (savedTheme == "light") "#ECEFF4" else "#121821"))
        host.registerStorageObserver(wv)
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        wv.addJavascriptInterface(SettingsBridge(), "AndroidBridge")

        wv.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (_binding == null) return
                binding.settingsProgress.visibility = if (newProgress < 100) View.VISIBLE else View.GONE
                binding.settingsProgress.progress = newProgress
            }

            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                importJsonLauncher.launch(arrayOf("application/json", "text/plain"))
                return true
            }
        }

        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val urlStr = request.url.toString()
                if (urlStr.startsWith(ExtensionRuntimeHost.OPTIONS_URL)) {
                    return serveInjectedOptionsHtml()
                }
                val res = host.assetLoader.shouldInterceptRequest(request.url)
                if (res != null) {
                    val headers = HashMap(res.responseHeaders ?: emptyMap())
                    headers["Access-Control-Allow-Origin"] = "*"
                    res.responseHeaders = headers
                }
                return res
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (!url.startsWith("https://appassets.androidplatform.net/")) {
                    openExternal(url)
                    return true
                }
                return false
            }
        }

        wv.loadUrl("${ExtensionRuntimeHost.OPTIONS_URL}$initialOptionsHash")
    }

    private fun setupThemeButtons(store: DataStoreManager) {
        val applyMode = { mode: String ->
            store.setThemeMode(mode)
            refreshThemeButtonHighlight(mode)
            (activity as? MainActivity)?.applyThemeMode(mode)
            val webTheme = if (mode == "light") "light" else "dark"
            _binding?.webviewSettings?.evaluateJavascript(
                "document.documentElement.setAttribute('data-theme', '$webTheme');",
                null
            )
            Toast.makeText(
                requireContext(),
                when (mode) {
                    "amoled" -> "Đã chuyển giao diện AMOLED"
                    "light" -> "Đã chuyển giao diện Sáng êm ☀️"
                    else -> "Đã chuyển giao diện Tối dịu 🌙"
                },
                Toast.LENGTH_SHORT
            ).show()
        }
        binding.btnThemeDark.setOnClickListener { applyMode("dark") }
        binding.btnThemeAmoled.setOnClickListener { applyMode("amoled") }
        binding.btnThemeLight.setOnClickListener { applyMode("light") }
        refreshThemeButtonHighlight(store.getThemeMode())
    }

    private fun refreshThemeButtonHighlight(mode: String) {
        val ctx = requireContext()
        val activeBg = ColorStateList.valueOf(ContextCompat.getColor(ctx, R.color.accent_emerald))
        val idleBg = ColorStateList.valueOf(ContextCompat.getColor(ctx, R.color.card_elevated))
        val darkTxt = ContextCompat.getColor(ctx, R.color.text_dark)
        val lightTxt = ContextCompat.getColor(ctx, R.color.text_primary)

        listOf(
            binding.btnThemeDark to "dark",
            binding.btnThemeAmoled to "amoled",
            binding.btnThemeLight to "light"
        ).forEach { (btn, tag) ->
            val selected = mode == tag
            btn.backgroundTintList = if (selected) activeBg else idleBg
            btn.setTextColor(if (selected) darkTxt else lightTxt)
        }
    }

    private fun serveInjectedOptionsHtml(): WebResourceResponse? {
        return try {
            val savedTheme = (requireActivity().application as WipeApp).dataStore.getThemeMode()
            val webTheme = if (savedTheme == "light") "light" else "dark"
            val raw = requireContext().assets.open("ext/src/options/options.html").bufferedReader().use { it.readText() }
            val injected = raw
                .replace("<html lang=\"vi\" data-theme=\"dark\">", "<html lang=\"vi\" data-theme=\"$webTheme\">")
                .replace("<head>", "<head>\n    <script src=\"../../android-chrome-shim.js\"></script>")
                .replace("</head>", "    <link rel=\"stylesheet\" href=\"../../mobile-overrides.css\" />\n  </head>")
                .replace("</body>", "    <script src=\"../../mobile-options-addon.js\"></script>\n  </body>")
            val headers = mapOf("Access-Control-Allow-Origin" to "*")
            WebResourceResponse(
                "text/html",
                "UTF-8",
                200,
                "OK",
                headers,
                ByteArrayInputStream(injected.toByteArray(StandardCharsets.UTF_8))
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun openExternal(url: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (_: Exception) {
            Toast.makeText(requireContext(), "Không mở được liên kết.", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onDestroyView() {
        _binding?.webviewSettings?.let { wv ->
            (requireActivity().application as WipeApp).runtimeHost.unregisterStorageObserver(wv)
            wv.destroy()
        }
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        super.onDestroyView()
        _binding = null
    }

    private inner class SettingsBridge {
        private val host get() = (requireActivity().application as WipeApp).runtimeHost
        private val store get() = (requireActivity().application as WipeApp).dataStore

        @JavascriptInterface
        fun storageGetAll(): String = store.getAllExtStorageJson()

        @JavascriptInterface
        fun storageSet(itemsJson: String) {
            val changes = store.setExtStorageJson(itemsJson)
            _binding?.webviewSettings?.let { host.broadcastStorageChanged(changes, exclude = it) }
        }

        @JavascriptInterface
        fun storageRemove(keysJson: String) {
            val changes = store.removeExtStorageJson(keysJson)
            _binding?.webviewSettings?.let { host.broadcastStorageChanged(changes, exclude = it) }
        }

        @JavascriptInterface
        fun storageClear() {
            val changes = store.clearExtStorage()
            _binding?.webviewSettings?.let { host.broadcastStorageChanged(changes, exclude = it) }
        }

        @JavascriptInterface
        fun sendMessage(reqId: String, messageJson: String, senderUrl: String) {
            val wv = _binding?.webviewSettings ?: return
            host.routeSendMessage(wv, reqId, messageJson, senderUrl)
        }

        @JavascriptInterface
        fun portConnect(portId: String, name: String, senderUrl: String) {
            val wv = _binding?.webviewSettings ?: return
            host.routePortConnect(wv, portId, name, senderUrl)
        }

        @JavascriptInterface
        fun portPostMessage(portId: String, payloadJson: String) {
            host.routePortPostMessage(portId, payloadJson)
        }

        @JavascriptInterface
        fun portDisconnect(portId: String) {
            host.routePortDisconnect(portId)
        }

        @JavascriptInterface
        fun exportJson(fileName: String, jsonContent: String) {
            activity?.runOnUiThread {
                pendingExportJson = jsonContent
                exportJsonLauncher.launch(fileName.ifBlank { "wipe-gemini-config.json" })
            }
        }

        @JavascriptInterface
        fun getAppVersion(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun setThemeMode(mode: String) {
            val safe = if (mode == "light") "light" else "dark"
            store.setThemeMode(safe)
            activity?.runOnUiThread {
                if (_binding != null && showThemeHeader) {
                    refreshThemeButtonHighlight(safe)
                }
                (activity as? MainActivity)?.applyThemeMode(safe)
            }
        }

        @JavascriptInterface
        fun openAiHubTab() {
            activity?.runOnUiThread {
                (activity as? MainActivity)?.switchToAiHub()
            }
        }

        @JavascriptInterface
        fun getBookshelfJson(): String = store.getBookshelfJson()

        @JavascriptInterface
        fun importBookshelfJson(rawJson: String) {
            store.importBookshelfJson(rawJson)
        }

        @JavascriptInterface
        fun getCachedUpdateStatus(): String {
            val info = GitHubUpdateManager.lastResult ?: return "{}"
            return buildUpdatePayloadJson(info).toString()
        }

        @JavascriptInterface
        fun checkAppUpdate() {
            lifecycleScope.launch {
                val ctx = context ?: return@launch
                val info = GitHubUpdateManager.checkForUpdates(ctx, force = true)
                (activity as? MainActivity)?.refreshUpdateBadge(info)
                val payload = buildUpdatePayloadJson(info)
                val js = "window.__androidOnUpdateCheckResult && window.__androidOnUpdateCheckResult(${JSONObject.quote(payload.toString())});"
                _binding?.webviewSettings?.evaluateJavascript(js, null)

                if (info.hasUpdate) {
                    activity?.let { act -> GitHubUpdateManager.showUpdateDialog(act, info) }
                }
            }
        }

        private fun buildUpdatePayloadJson(info: AppUpdateInfo): JSONObject {
            val recentArr = org.json.JSONArray()
            for (r in info.recentReleases.take(5)) {
                recentArr.put(
                    JSONObject()
                        .put("tag", r.tag)
                        .put("name", r.name)
                        .put("publishedAt", r.publishedAt)
                        .put("htmlUrl", r.htmlUrl)
                )
            }
            val payload = JSONObject()
                .put("hasUpdate", info.hasUpdate)
                .put("currentVersion", info.currentVersion)
                .put("latestTag", info.latestTag)
                .put("latestVersion", info.latestVersion)
                .put("apkUrl", info.apkDownloadUrl ?: "")
                .put("sizeMb", info.formattedSizeMb)
                .put("publishedAt", info.publishedAt)
                .put("releaseUrl", info.releasePageUrl)
                .put("recentReleases", recentArr)
            if (info.error != null) payload.put("error", info.error)
            return payload
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            activity?.runOnUiThread { openExternal(url) }
        }

        @JavascriptInterface
        fun onToast(message: String) {
            activity?.runOnUiThread {
                Toast.makeText(requireContext(), message, Toast.LENGTH_SHORT).show()
            }
        }
    }
}
