package com.wipegemini.reader

import android.annotation.SuppressLint
import android.content.Intent
import android.content.res.ColorStateList
import android.os.Bundle
import android.os.Message
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.wipegemini.reader.databinding.ActivityReaderBinding
import com.wipegemini.reader.databinding.BottomSheetReaderBinding
import org.json.JSONObject
import java.io.ByteArrayInputStream
import kotlin.math.abs
import kotlin.math.roundToInt

class ReaderActivity : AppCompatActivity() {

    private lateinit var binding: ActivityReaderBinding
    private lateinit var audioEngine: NativeAudioEngine

    private val app get() = application as WipeApp
    private val runtimeHost get() = app.runtimeHost
    private val dataStore get() = app.dataStore

    private var currentUrl: String = ""
    private var currentTitle: String = ""
    private var desktopMode = false
    private var topBarVisible = true
    private var lastScrollY = 0
    private var isContentBundleInjected = false

    private var shimScriptCache: String? = null
    private var contentBundleCache: String? = null

    // Live synced state from extension
    private var comicEnabled = false
    private var peeking = false
    private var overlayMode = "auto"
    private var readingDirection = "auto"
    private var totalImages = 0
    private var completedImages = 0
    private var failedImages = 0
    private var loadingImages = 0
    private var ttsPlaying = false
    private var ttsPaused = false
    private var ttsRate = 1.25f
    private var ttsAudioMode = "vi"
    private var ttsIndex = -1
    private var ttsTotal = 0

    private var bottomSheet: BottomSheetDialog? = null
    private var sheetBinding: BottomSheetReaderBinding? = null

    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        binding = ActivityReaderBinding.inflate(layoutInflater)
        setContentView(binding.root)

        ViewCompat.setOnApplyWindowInsetsListener(binding.readerRoot) { _, insets ->
            val sysBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            binding.readerTopBar.updatePadding(top = sysBars.top)
            binding.webviewReader.updatePadding(bottom = sysBars.bottom)
            insets
        }

        audioEngine = NativeAudioEngine(
            context = this,
            onEvent = { playId, event ->
                val js = "window.__androidBridgeOnTtsEvent && window.__androidBridgeOnTtsEvent(${JSONObject.quote(playId)}, ${JSONObject.quote(event)});"
                binding.webviewReader.evaluateJavascript(js, null)
            },
            onKeepScreenOn = { keepOn ->
                if (keepOn) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }
        )

        setupWebView()
        setupTopBar()
        setupEdgeFloatingPill()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (bottomSheet?.isShowing == true) {
                    bottomSheet?.dismiss()
                    return
                }
                if (binding.webviewReader.canGoBack()) {
                    binding.webviewReader.goBack()
                    return
                }
                finish()
            }
        })

        currentUrl = intent?.getStringExtra(EXTRA_URL)?.takeIf { it.isNotBlank() }
            ?: "https://mangaplus.shueisha.co.jp/"
        binding.webviewReader.loadUrl(currentUrl)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val wv = binding.webviewReader
        runtimeHost.setActiveReaderWebView(wv)
        runtimeHost.registerStorageObserver(wv)

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true)

        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadsImagesAutomatically = true
            blockNetworkImage = false
            useWideViewPort = true
            loadWithOverviewMode = true
            builtInZoomControls = true
            displayZoomControls = false
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = NativeHttpClient.DEFAULT_UA
        }

        wv.addJavascriptInterface(ReaderBridge(), "AndroidBridge")

        wv.setOnScrollChangeListener { _, _, scrollY, _, oldScrollY ->
            val dy = scrollY - oldScrollY
            if (scrollY <= 120) {
                setTopBarVisible(true)
            } else if (dy > 18 && topBarVisible) {
                setTopBarVisible(false)
            } else if (dy < -18 && !topBarVisible) {
                setTopBarVisible(true)
            }
            lastScrollY = scrollY
        }

        wv.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                binding.readerProgress.visibility = if (newProgress < 100) View.VISIBLE else View.GONE
                binding.readerProgress.progress = newProgress
            }

            override fun onReceivedTitle(view: WebView?, title: String?) {
                if (!title.isNullOrBlank()) {
                    currentTitle = title
                }
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                // Block popunder ads cleanly while still allowing normal target=_blank chapter navigation
                if (!isUserGesture) return false
                val tempWebView = WebView(this@ReaderActivity)
                tempWebView.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView?, req: WebResourceRequest?): Boolean {
                        val target = req?.url?.toString()
                        if (!AdBlocker.shouldBlockPopup(target, currentUrl) && !target.isNullOrBlank()) {
                            binding.webviewReader.loadUrl(target)
                        }
                        v?.post { v.destroy() }
                        return true
                    }
                }
                val transport = resultMsg?.obj as? WebView.WebViewTransport
                transport?.webView = tempWebView
                resultMsg?.sendToTarget()
                return true
            }
        }

        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val url = request.url.toString()
                if (url.startsWith("https://appassets.androidplatform.net/")) {
                    val res = runtimeHost.assetLoader.shouldInterceptRequest(request.url)
                    if (res != null) {
                        val headers = HashMap(res.responseHeaders ?: emptyMap())
                        headers["Access-Control-Allow-Origin"] = "*"
                        res.responseHeaders = headers
                    }
                    return res
                }
                if (AdBlocker.isAdUrl(url)) {
                    return WebResourceResponse("text/plain", "UTF-8", 204, "No Content", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                }
                return super.shouldInterceptRequest(view, request)
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    if (AdBlocker.isAdUrl(url)) return true
                    return false
                }
                return true
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                super.onPageStarted(view, url, favicon)
                isContentBundleInjected = false
                if (!url.isNullOrBlank() && url != currentUrl) {
                    currentUrl = url
                    resetUiStateForNewPage()
                }
                injectShimOnly()
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (!url.isNullOrBlank()) {
                    currentUrl = url
                    currentTitle = view?.title.orEmpty().ifBlank { DataStoreManager.extractDomain(url) }
                    dataStore.addHistory(currentUrl, currentTitle)
                    updateBookmarkIcon()
                }
                // Strict Opt-In: ONLY inject the zero-footprint chrome API shim on load.
                // NEVER mount DOM elements or translation UI until user taps "Dịch truyện"!
                injectShimOnly()
            }
        }
    }

    private fun setupTopBar() {
        binding.btnReaderHome.setOnClickListener { finish() }
        binding.btnReaderBack.setOnClickListener {
            if (binding.webviewReader.canGoBack()) binding.webviewReader.goBack()
        }
        binding.btnReaderForward.setOnClickListener {
            if (binding.webviewReader.canGoForward()) binding.webviewReader.goForward()
        }
        binding.btnReaderReload.setOnClickListener { binding.webviewReader.reload() }
        binding.btnReaderTranslate.setOnClickListener { toggleComicTranslation() }
        binding.btnReaderBookmark.setOnClickListener {
            if (currentUrl.isNotBlank()) {
                val added = dataStore.toggleBookmark(currentUrl, currentTitle)
                updateBookmarkIcon()
                Toast.makeText(
                    this,
                    if (added) "Đã thêm vào Yêu thích ★" else "Đã bỏ khỏi Yêu thích",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
        binding.btnReaderUa.setOnClickListener {
            desktopMode = !desktopMode
            binding.webviewReader.settings.userAgentString =
                if (desktopMode) DESKTOP_UA else NativeHttpClient.DEFAULT_UA
            binding.btnReaderUa.imageTintList = ColorStateList.valueOf(
                ContextCompat.getColor(
                    this,
                    if (desktopMode) R.color.accent_yellow else R.color.text_secondary
                )
            )
            Toast.makeText(
                this,
                if (desktopMode) "Đã chuyển sang giao diện Desktop" else "Đã chuyển sang giao diện Mobile",
                Toast.LENGTH_SHORT
            ).show()
            binding.webviewReader.reload()
        }
        binding.btnReaderSettings.setOnClickListener {
            val intent = Intent(this, MainActivity::class.java).apply {
                putExtra(MainActivity.EXTRA_START_TAB, "settings")
                flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
            startActivity(intent)
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupEdgeFloatingPill() {
        val pill = binding.edgeFloatingPill
        var downRawX = 0f
        var downRawY = 0f
        var startX = 0f
        var startY = 0f
        var moved = false

        pill.setOnTouchListener { v, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downRawX = event.rawX
                    downRawY = event.rawY
                    startX = v.x
                    startY = v.y
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY
                    if (abs(dx) > 10f || abs(dy) > 10f) moved = true
                    if (moved) {
                        val parentW = binding.readerRoot.width.toFloat()
                        val parentH = binding.readerRoot.height.toFloat()
                        v.x = (startX + dx).coerceIn(0f, (parentW - v.width).coerceAtLeast(0f))
                        v.y = (startY + dy).coerceIn(120f, (parentH - v.height - 80f).coerceAtLeast(120f))
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) {
                        openReaderBottomSheet()
                    } else {
                        // Snap cleanly to nearest left or right screen edge
                        val parentW = binding.readerRoot.width.toFloat()
                        val margin = 10f * resources.displayMetrics.density
                        val centerX = v.x + v.width / 2f
                        val targetX = if (centerX < parentW / 2f) margin else parentW - v.width - margin
                        v.animate().x(targetX).setDuration(180).start()
                    }
                    true
                }
                else -> false
            }
        }
    }

    private fun toggleComicTranslation() {
        injectShimOnly {
            if (!isContentBundleInjected) {
                injectContentBundle {
                    sendControllerToggle(true)
                }
            } else {
                sendControllerToggle(null)
            }
        }
    }

    private fun sendControllerToggle(forceEnable: Boolean?) {
        val arg = when (forceEnable) {
            true -> "true"
            false -> "false"
            null -> "undefined"
        }
        val js = "window.__wipeAndroidController && window.__wipeAndroidController.dispatchToPage({type:'COMIC_TOGGLE', enable: $arg});"
        binding.webviewReader.evaluateJavascript(js, null)
    }

    private fun triggerLocalAction(action: String, value: Any? = null) {
        val valExpr = when (value) {
            null -> "null"
            is Boolean, is Int, is Double, is Float -> value.toString()
            else -> JSONObject.quote(value.toString())
        }
        val js = "window.__wipeAndroidController && window.__wipeAndroidController.triggerLocalAction(${JSONObject.quote(action)}, $valExpr);"
        binding.webviewReader.evaluateJavascript(js, null)
    }

    private fun injectShimOnly(onDone: (() -> Unit)? = null) {
        val script = shimScriptCache ?: try {
            assets.open("ext/android-chrome-shim.js").bufferedReader().use { it.readText() }.also {
                shimScriptCache = it
            }
        } catch (_: Exception) {
            onDone?.invoke()
            return
        }
        binding.webviewReader.evaluateJavascript(script) { onDone?.invoke() }
    }

    private fun injectContentBundle(onDone: (() -> Unit)? = null) {
        val script = contentBundleCache ?: try {
            assets.open("ext/content-bundle.js").bufferedReader().use { it.readText() }.also {
                contentBundleCache = it
            }
        } catch (e: Exception) {
            Toast.makeText(this, "Thiếu content-bundle.js: ${e.message}", Toast.LENGTH_SHORT).show()
            return
        }
        binding.webviewReader.evaluateJavascript(script) {
            isContentBundleInjected = true
            onDone?.invoke()
        }
    }

    private fun setTopBarVisible(visible: Boolean) {
        if (topBarVisible == visible) return
        topBarVisible = visible
        val targetY = if (visible) 0f else -binding.readerTopBar.height.toFloat()
        binding.readerTopBar.animate().translationY(targetY).setDuration(200).start()
    }

    private fun updateBookmarkIcon() {
        val saved = dataStore.isBookmarked(currentUrl)
        binding.btnReaderBookmark.setImageResource(
            if (saved) R.drawable.ic_star else R.drawable.ic_star_outline
        )
    }

    private fun resetUiStateForNewPage() {
        comicEnabled = false
        totalImages = 0
        completedImages = 0
        failedImages = 0
        loadingImages = 0
        ttsPlaying = false
        ttsPaused = false
        audioEngine.stop()
        syncReaderChromeUi()
    }

    private fun syncReaderChromeUi() {
        val translateBtn = binding.btnReaderTranslate
        if (comicEnabled) {
            translateBtn.text = getString(R.string.translate_on)
            translateBtn.backgroundTintList = ColorStateList.valueOf(ContextCompat.getColor(this, R.color.accent_yellow))
            binding.edgeFloatingPill.visibility = View.VISIBLE
        } else {
            translateBtn.text = getString(R.string.translate_off)
            translateBtn.backgroundTintList = ColorStateList.valueOf(ContextCompat.getColor(this, R.color.accent_emerald))
            binding.edgeFloatingPill.visibility = View.GONE
        }

        when {
            failedImages > 0 -> {
                binding.tvEdgePillIcon.text = "⚠"
                binding.tvEdgePillIcon.setTextColor(ContextCompat.getColor(this, R.color.accent_danger))
                binding.tvEdgePillText.text = "$failedImages"
            }
            loadingImages > 0 -> {
                binding.tvEdgePillIcon.text = "⚡"
                binding.tvEdgePillIcon.setTextColor(ContextCompat.getColor(this, R.color.accent_yellow))
                binding.tvEdgePillText.text = "$completedImages/$totalImages"
            }
            else -> {
                binding.tvEdgePillIcon.text = "✓"
                binding.tvEdgePillIcon.setTextColor(ContextCompat.getColor(this, R.color.accent_emerald))
                binding.tvEdgePillText.text = "$completedImages/$totalImages"
            }
        }

        syncBottomSheetUi()
    }

    private fun openReaderBottomSheet() {
        val dialog = BottomSheetDialog(this, R.style.WipeBottomSheetDialog)
        val bs = BottomSheetReaderBinding.inflate(layoutInflater)
        dialog.setContentView(bs.root)
        bottomSheet = dialog
        sheetBinding = bs

        bs.bsBtnToggle.setOnClickListener {
            toggleComicTranslation()
            if (comicEnabled) dialog.dismiss()
        }
        bs.bsBtnPeek.setOnClickListener {
            peeking = !peeking
            triggerLocalAction("peek", peeking)
            syncBottomSheetUi()
        }
        bs.bsBtnResume.setOnClickListener {
            triggerLocalAction("resume")
            dialog.dismiss()
        }
        bs.bsBtnScan.setOnClickListener {
            triggerLocalAction("scanScreen")
            dialog.dismiss()
        }

        bs.chipModeAuto.setOnClickListener { setMode("auto") }
        bs.chipModeWipe.setOnClickListener { setMode("wipe") }
        bs.chipModeClassic.setOnClickListener { setMode("classic") }
        bs.chipModeSubtitle.setOnClickListener { setMode("subtitle") }

        bs.bsTtsPlay.setOnClickListener { triggerLocalAction("ttsToggle") }
        bs.bsTtsStop.setOnClickListener { triggerLocalAction("ttsStop") }
        bs.bsTtsPrev.setOnClickListener { triggerLocalAction("ttsPrev") }
        bs.bsTtsNext.setOnClickListener { triggerLocalAction("ttsNext") }

        bs.bsTtsModeBtn.setOnClickListener {
            val cycle = listOf("vi", "orig_vi", "vi_orig", "orig")
            val next = cycle[(cycle.indexOf(ttsAudioMode) + 1) % cycle.size]
            ttsAudioMode = next
            triggerLocalAction("ttsAudioMode", next)
            syncBottomSheetUi()
        }
        bs.bsTtsDirBtn.setOnClickListener {
            val cycle = listOf("auto", "ltr", "rtl")
            val next = cycle[(cycle.indexOf(readingDirection) + 1) % cycle.size]
            readingDirection = next
            triggerLocalAction("readingDirection", next)
            syncBottomSheetUi()
        }

        bs.bsTtsSlider.addOnChangeListener { _, value, fromUser ->
            if (fromUser) {
                val r = ((value * 10f).roundToInt() / 10f).coerceIn(1.0f, 3.0f)
                ttsRate = r
                bs.bsTtsRateVal.text = "${r}x"
                triggerLocalAction("ttsRate", r)
            }
        }
        val setRate = { r: Float ->
            ttsRate = r
            triggerLocalAction("ttsRate", r)
            syncBottomSheetUi()
        }
        bs.bsRate10.setOnClickListener { setRate(1.0f) }
        bs.bsRate15.setOnClickListener { setRate(1.5f) }
        bs.bsRate20.setOnClickListener { setRate(2.0f) }
        bs.bsRate25.setOnClickListener { setRate(2.5f) }
        bs.bsRate30.setOnClickListener { setRate(3.0f) }

        bs.bsBtnNv.setOnClickListener {
            dialog.dismiss()
            triggerLocalAction("openNv")
        }
        bs.bsBtnErrors.setOnClickListener {
            dialog.dismiss()
            triggerLocalAction("openErrors")
        }
        bs.bsBtnColor.setOnClickListener { showQuickColorDialog() }

        dialog.setOnDismissListener {
            bottomSheet = null
            sheetBinding = null
        }

        syncBottomSheetUi()
        dialog.show()
    }

    private fun setMode(mode: String) {
        overlayMode = mode
        triggerLocalAction("overlayMode", mode)
        syncBottomSheetUi()
    }

    private fun showQuickColorDialog() {
        val presets = arrayOf(
            "Chuẩn (Nền trắng chữ đen / Nền đen chữ vàng)",
            "Tương phản cao (Đậm sắc nét hơn)",
            "Ban đêm dịu mắt (Kem / Vàng ấm)",
            "Đổi màu nền tối → Xanh lam sáng (#38BDF8)"
        )
        val current = dataStore.getCurrentColorPreset()
        val checked = when (current) {
            "high_contrast" -> 1
            "night_soft" -> 2
            else -> 0
        }
        MaterialAlertDialogBuilder(this)
            .setTitle("🎨 Đổi nhanh Phối màu (0 API call)")
            .setSingleChoiceItems(presets, checked) { dlg, which ->
                val partial = JSONObject()
                when (which) {
                    0 -> {
                        partial.put("colorPreset", "standard")
                        partial.put("darkBgTextColor", "#FFE600")
                    }
                    1 -> partial.put("colorPreset", "high_contrast")
                    2 -> {
                        partial.put("colorPreset", "night_soft")
                        partial.put("darkBgTextColor", "#FFD166")
                    }
                    3 -> partial.put("darkBgTextColor", "#38BDF8")
                }
                val changes = dataStore.updateSettingsPartial(partial)
                runtimeHost.broadcastStorageChanged(changes)
                Toast.makeText(this, "Đã áp dụng phối màu mới (0 API call) ✓", Toast.LENGTH_SHORT).show()
                dlg.dismiss()
            }
            .setNegativeButton("Đóng", null)
            .show()
    }

    private fun syncBottomSheetUi() {
        val bs = sheetBinding ?: return
        bs.tvSheetProgress.text = if (loadingImages > 0) {
            "$completedImages/$totalImages ảnh · ⚡ Stream"
        } else {
            "$completedImages/$totalImages ảnh"
        }
        bs.bsBtnToggle.text = if (comicEnabled) "Tắt Dịch" else "Bật Dịch"
        bs.bsBtnPeek.text = if (peeking) "Đang soi gốc" else "👁 Soi gốc"
        bs.bsBtnPeek.backgroundTintList = ColorStateList.valueOf(
            ContextCompat.getColor(this, if (peeking) R.color.accent_yellow_soft else R.color.card_elevated)
        )

        when (overlayMode) {
            "wipe" -> bs.chipModeWipe.isChecked = true
            "classic" -> bs.chipModeClassic.isChecked = true
            "subtitle" -> bs.chipModeSubtitle.isChecked = true
            else -> bs.chipModeAuto.isChecked = true
        }

        bs.bsTtsPlay.text = when {
            ttsPlaying && !ttsPaused -> "⏸ Tạm dừng"
            ttsPlaying && ttsPaused -> "▶ Tiếp tục"
            else -> "▶ Phát"
        }
        bs.bsTtsStatus.text = if (ttsPlaying && ttsTotal > 0 && ttsIndex >= 0) {
            "Câu ${ttsIndex + 1}/$ttsTotal"
        } else if (ttsTotal > 0) {
            "$ttsTotal câu"
        } else {
            "Sẵn sàng"
        }
        bs.bsTtsModeBtn.text = when (ttsAudioMode) {
            "orig_vi" -> "Gốc → Việt"
            "vi_orig" -> "Việt → Gốc"
            "orig" -> "Chỉ gốc"
            else -> "Chế độ: Việt"
        }
        bs.bsTtsDirBtn.text = when (readingDirection) {
            "ltr" -> "Hướng: T→P"
            "rtl" -> "Hướng: P→T"
            else -> "Hướng: Auto"
        }

        val snappedRate = ((ttsRate * 10f).roundToInt() / 10f).coerceIn(1.0f, 3.0f)
        bs.bsTtsSlider.value = snappedRate
        bs.bsTtsRateVal.text = "${snappedRate}x"
        bs.bsBtnErrors.text = "⚠ $failedImages lỗi"
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        runtimeHost.setActiveReaderWebView(null)
        runtimeHost.unregisterStorageObserver(binding.webviewReader)
        audioEngine.release()
        bottomSheet?.dismiss()
        binding.webviewReader.destroy()
        super.onDestroy()
    }

    private inner class ReaderBridge {
        @JavascriptInterface
        fun storageGetAll(): String = dataStore.getAllExtStorageJson()

        @JavascriptInterface
        fun storageSet(itemsJson: String) {
            val changes = dataStore.setExtStorageJson(itemsJson)
            runtimeHost.broadcastStorageChanged(changes, exclude = binding.webviewReader)
        }

        @JavascriptInterface
        fun storageRemove(keysJson: String) {
            val changes = dataStore.removeExtStorageJson(keysJson)
            runtimeHost.broadcastStorageChanged(changes, exclude = binding.webviewReader)
        }

        @JavascriptInterface
        fun storageClear() {
            val changes = dataStore.clearExtStorage()
            runtimeHost.broadcastStorageChanged(changes, exclude = binding.webviewReader)
        }

        @JavascriptInterface
        fun sendMessage(reqId: String, messageJson: String, senderUrl: String) {
            runtimeHost.routeSendMessage(binding.webviewReader, reqId, messageJson, senderUrl)
        }

        @JavascriptInterface
        fun portConnect(portId: String, name: String, senderUrl: String) {
            runtimeHost.routePortConnect(binding.webviewReader, portId, name, senderUrl)
        }

        @JavascriptInterface
        fun portPostMessage(portId: String, payloadJson: String) {
            runtimeHost.routePortPostMessage(portId, payloadJson)
        }

        @JavascriptInterface
        fun portDisconnect(portId: String) {
            runtimeHost.routePortDisconnect(portId)
        }

        @JavascriptInterface
        fun captureVisibleTab(reqId: String, quality: Int) {
            runtimeHost.captureActiveReaderTab(quality) { dataUrl, errMsg ->
                val js = "window.__androidBridgeOnCaptureResult && window.__androidBridgeOnCaptureResult(${JSONObject.quote(reqId)}, ${JSONObject.quote(dataUrl ?: "")}, ${JSONObject.quote(errMsg ?: "")});"
                binding.webviewReader.evaluateJavascript(js, null)
            }
        }

        @JavascriptInterface
        fun ttsPlayDataUrl(playId: String, base64Mp3: String, rate: Double) {
            audioEngine.playBase64Mp3(playId, base64Mp3, rate.toFloat())
        }

        @JavascriptInterface
        fun ttsPrefetch(text: String, lang: String) {
            audioEngine.prefetchGoogleTts(text, lang)
        }

        @JavascriptInterface
        fun ttsSpeakFallback(utterId: String, text: String, lang: String, rate: Double) {
            audioEngine.speakFallback(utterId, text, lang, rate.toFloat())
        }

        @JavascriptInterface
        fun ttsPause() = audioEngine.pause()

        @JavascriptInterface
        fun ttsResume() = audioEngine.resume()

        @JavascriptInterface
        fun ttsStop() = audioEngine.stop()

        @JavascriptInterface
        fun openSettings() {
            runOnUiThread {
                val intent = Intent(this@ReaderActivity, MainActivity::class.java).apply {
                    putExtra(MainActivity.EXTRA_START_TAB, "settings")
                    flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                }
                startActivity(intent)
            }
        }

        @JavascriptInterface
        fun onToast(message: String) {
            runOnUiThread {
                Toast.makeText(this@ReaderActivity, message, Toast.LENGTH_SHORT).show()
            }
        }

        @JavascriptInterface
        fun onStateUpdate(stateJson: String) {
            runOnUiThread {
                try {
                    val obj = JSONObject(stateJson)
                    comicEnabled = obj.optBoolean("comicEnabled", comicEnabled)
                    peeking = obj.optBoolean("peeking", peeking)
                    overlayMode = obj.optString("overlayMode", overlayMode)
                    readingDirection = obj.optString("readingDirection", readingDirection)
                    val st = obj.optJSONObject("stats")
                    if (st != null) {
                        totalImages = st.optInt("total", 0)
                        completedImages = st.optInt("completed", 0)
                        failedImages = st.optInt("failed", 0)
                        loadingImages = st.optInt("loading", 0)
                    }
                    val ts = obj.optJSONObject("ttsState")
                    if (ts != null) {
                        ttsPlaying = ts.optBoolean("playing", false)
                        ttsPaused = ts.optBoolean("paused", false)
                        ttsRate = ts.optDouble("rate", 1.25).toFloat()
                        ttsAudioMode = ts.optString("audioMode", "vi")
                        ttsIndex = ts.optInt("index", -1)
                        ttsTotal = ts.optInt("total", 0)
                    }
                    syncReaderChromeUi()
                } catch (_: Exception) {
                }
            }
        }
    }

    companion object {
        const val EXTRA_URL = "extra_url"
        private const val DESKTOP_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    }
}
