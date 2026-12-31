package com.wipegemini.reader

import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.ColorStateList
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.view.GestureDetector
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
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
import com.google.android.material.snackbar.Snackbar
import com.wipegemini.reader.databinding.ActivityReaderBinding
import com.wipegemini.reader.databinding.BottomSheetReaderBinding
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.net.URLEncoder
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs
import kotlin.math.roundToInt

class ReaderActivity : AppCompatActivity() {

    private lateinit var binding: ActivityReaderBinding
    private lateinit var audioEngine: NativeAudioEngine

    private val app get() = application as WipeApp
    private val runtimeHost get() = app.runtimeHost
    private val dataStore get() = app.dataStore
    private val adBlockEngine get() = app.adBlockEngine

    private var currentUrl: String = ""
    private var currentTitle: String = ""
    private var desktopMode = false
    private var immersiveMode = false
    private var isContentBundleInjected = false
    private val blockedAdsCount = AtomicInteger(0)

    // Fumetto Reader comfort settings
    private var nightDimLevel = 0 // 0=Off, 1=25% dark, 2=45% dark, 3=Warm blue-light filter
    private var orientationMode = 0 // 0=Auto, 1=Portrait, 2=Landscape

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

        // HARD ZERO-OVERLAP WINDOW INSETS:
        //  - topToolbarContainer gets exact statusBars().top padding and sits solidly ABOVE webview_reader
        //  - readerRoot gets bottom inset = max(navigationBars.bottom, ime.bottom) so keyboard pushes WebView smoothly!
        ViewCompat.setOnApplyWindowInsetsListener(binding.readerRoot) { _, insets ->
            val statusTop = insets.getInsets(WindowInsetsCompat.Type.statusBars()).top
            val navBottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
            val imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            binding.topToolbarContainer.updatePadding(top = statusTop)
            binding.readerRoot.updatePadding(bottom = maxOf(navBottom, imeBottom))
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
                } else if (!comicEnabled) {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }
        )

        setupWebView()
        setupTopBarAndOmnibox()
        setupEdgeFloatingPill()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (bottomSheet?.isShowing == true) {
                    bottomSheet?.dismiss()
                    return
                }
                if (immersiveMode) {
                    setImmersiveMode(false)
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
        binding.etReaderOmnibox.setText(currentUrl)
        updateOmniboxDisplay()
        binding.webviewReader.loadUrl(currentUrl)
    }

    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    private fun setupWebView() {
        val wv = binding.webviewReader
        runtimeHost.setActiveReaderWebView(wv)
        runtimeHost.registerStorageObserver(wv)

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true)

        // Zero-Lag 60–120fps Hardware Acceleration & High Renderer Priority
        wv.setLayerType(View.LAYER_TYPE_HARDWARE, null)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            wv.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        }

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

        // Center-Tap gesture reveals toolbar cleanly ONLY while in explicit Immersive Reader mode
        val gestureDetector = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                if (immersiveMode) {
                    val w = wv.width.coerceAtLeast(1)
                    val h = wv.height.coerceAtLeast(1)
                    val inCenter = e.x > w * 0.28f && e.x < w * 0.72f && e.y > h * 0.28f && e.y < h * 0.72f
                    if (inCenter) {
                        setImmersiveMode(false)
                        return true
                    }
                }
                return false
            }
        })
        wv.setOnTouchListener { _, event ->
            gestureDetector.onTouchEvent(event)
            false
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
                if (!isUserGesture) return false
                val tempWebView = WebView(this@ReaderActivity)
                tempWebView.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView?, req: WebResourceRequest?): Boolean {
                        val target = req?.url?.toString()
                        if (adBlockEngine.shouldBlockPopupOrRedirect(target, currentUrl)) {
                            incrementBlockedAds()
                            showBlockedRedirectSnackbar(target)
                        } else if (!target.isNullOrBlank()) {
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
                if (adBlockEngine.shouldBlockRequest(url, currentUrl)) {
                    incrementBlockedAds()
                    return WebResourceResponse("text/plain", "UTF-8", 204, "No Content", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                }
                return super.shouldInterceptRequest(view, request)
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (adBlockEngine.isBlockedAppScheme(url)) {
                    incrementBlockedAds()
                    showBlockedRedirectSnackbar(url)
                    return true
                }
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    if (adBlockEngine.shouldBlockPopupOrRedirect(url, currentUrl)) {
                        incrementBlockedAds()
                        showBlockedRedirectSnackbar(url)
                        return true
                    }
                    val cleanedUrl = adBlockEngine.stripTrackingParamsIfNeeded(url)
                    if (cleanedUrl != null && cleanedUrl != url) {
                        incrementBlockedAds()
                        view.loadUrl(cleanedUrl)
                        return true
                    }
                    return false
                }
                return true
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                super.onPageStarted(view, url, favicon)
                isContentBundleInjected = false
                if (!url.isNullOrBlank() && url != currentUrl) {
                    currentUrl = url
                    blockedAdsCount.set(0)
                    updateAdBlockPill()
                    if (!binding.etReaderOmnibox.hasFocus()) {
                        binding.etReaderOmnibox.setText(currentUrl)
                        updateOmniboxDisplay()
                    }
                    // Immediately abort all previous-chapter AI/image jobs for instant zero-lag navigation!
                    runtimeHost.cancelAllActiveWork()
                    resetUiStateForNewPage()
                }
                injectShimOnly()
                injectAdBlockCosmeticCss(url)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (!url.isNullOrBlank()) {
                    currentUrl = url
                    currentTitle = view?.title.orEmpty().ifBlank { DataStoreManager.extractDomain(url) }
                    if (!binding.etReaderOmnibox.hasFocus()) {
                        binding.etReaderOmnibox.setText(currentUrl)
                        updateOmniboxDisplay()
                    }
                    if (!dataStore.isPrivacyNoHistory()) {
                        dataStore.addHistory(currentUrl, currentTitle)
                    }
                }
                injectShimOnly()
                injectAdBlockCosmeticCss(url)
                // Honor explicit Auto-Translate Sites list (empty by default -> Strict Opt-In 100%!)
                if (!comicEnabled && dataStore.isAutoTranslateSite(url)) {
                    toggleComicTranslation()
                }
            }
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN && dataStore.isVolumeKeyScrollEnabled()) {
            val wv = binding.webviewReader
            val delta = (wv.height * 0.75f).roundToInt().coerceAtLeast(240)
            if (event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN) {
                wv.evaluateJavascript("window.scrollBy({top:$delta,behavior:'smooth'});", null)
                return true
            }
            if (event.keyCode == KeyEvent.KEYCODE_VOLUME_UP) {
                wv.evaluateJavascript("window.scrollBy({top:-$delta,behavior:'smooth'});", null)
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun setupTopBarAndOmnibox() {
        // 1-tap Compact Display Pill -> smoothly switches inline to Edit URL / Google Search Mode!
        binding.omniboxDisplayRow.setOnClickListener { enterOmniboxEditMode() }

        binding.etReaderOmnibox.setOnEditorActionListener { v, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_SEARCH || actionId == EditorInfo.IME_ACTION_DONE) {
                navigateFromOmnibox(v.text?.toString().orEmpty())
                true
            } else {
                false
            }
        }
        binding.etReaderOmnibox.setOnFocusChangeListener { _, hasFocus ->
            if (!hasFocus) exitOmniboxEditMode()
        }

        binding.btnOmniboxClear.setOnClickListener {
            binding.etReaderOmnibox.setText("")
            binding.etReaderOmnibox.requestFocus()
            val imm = getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager
            imm?.showSoftInput(binding.etReaderOmnibox, InputMethodManager.SHOW_IMPLICIT)
        }

        binding.btnReaderReload.setOnClickListener {
            exitOmniboxEditMode()
            binding.webviewReader.reload()
        }

        binding.tvAdblockPill.setOnClickListener { showAdBlockQuickDialog() }
        updateAdBlockPill()

        binding.btnReaderHome.setOnClickListener { finish() }
        binding.btnReaderBack.setOnClickListener {
            if (binding.webviewReader.canGoBack()) binding.webviewReader.goBack()
        }
        binding.btnReaderTranslate.setOnClickListener { toggleComicTranslation() }
        binding.btnReaderMore.setOnClickListener { showFumettoOverflowMenu() }
        binding.btnExitImmersive.setOnClickListener { setImmersiveMode(false) }
    }

    private fun enterOmniboxEditMode() {
        binding.omniboxDisplayRow.visibility = View.GONE
        binding.omniboxEditRow.visibility = View.VISIBLE
        binding.etReaderOmnibox.setText(currentUrl)
        binding.etReaderOmnibox.requestFocus()
        binding.etReaderOmnibox.selectAll()
        val imm = getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.showSoftInput(binding.etReaderOmnibox, InputMethodManager.SHOW_IMPLICIT)
    }

    private fun exitOmniboxEditMode() {
        binding.omniboxEditRow.visibility = View.GONE
        binding.omniboxDisplayRow.visibility = View.VISIBLE
        updateOmniboxDisplay()
    }

    private fun updateOmniboxDisplay() {
        val domain = DataStoreManager.extractDomain(currentUrl)
        binding.tvOmniboxDisplay.text = domain.ifBlank { currentTitle.ifBlank { "Tìm hoặc nhập URL…" } }
    }

    private fun showFumettoOverflowMenu() {
        val bookmarked = dataStore.isBookmarked(currentUrl)
        val items = arrayOf(
            "→ Tiến trang (Forward)",
            "↻ Tải lại trang",
            if (bookmarked) "★ Bỏ khỏi Yêu thích" else "☆ Lưu vào Yêu thích",
            if (desktopMode) "📱 Chuyển sang giao diện Mobile" else "💻 Chuyển sang giao diện Desktop",
            "🛡 AdGuard 6 nhóm & Nhật ký (${blockedAdsCount.get()} chặn)",
            "🎯 Chọn chặn phần tử quảng cáo trên trang",
            "🤖 Đổi nhanh Nền tảng Chat AI (${dataStore.getActiveProviderId().uppercase()})",
            if (immersiveMode) "⛶ Thoát Toàn màn hình" else "⛶ Chế độ Toàn màn hình đọc truyện",
            "⏩ Nhảy nhanh tới ảnh #N (${if (totalImages > 0) "$totalImages ảnh" else "khi đang dịch"})",
            "💾 Lưu chap hiện tại đọc Offline (Tủ sách)",
            "⚙ Hồ sơ & Cài đặt"
        )
        MaterialAlertDialogBuilder(this)
            .setTitle(DataStoreManager.extractDomain(currentUrl).ifBlank { "Menu Trình Duyệt" })
            .setItems(items) { _, which ->
                when (which) {
                    0 -> if (binding.webviewReader.canGoForward()) binding.webviewReader.goForward()
                    1 -> binding.webviewReader.reload()
                    2 -> {
                        if (currentUrl.isNotBlank()) {
                            val added = dataStore.toggleBookmark(currentUrl, currentTitle)
                            Toast.makeText(
                                this,
                                if (added) "Đã thêm vào Tủ sách ★" else "Đã bỏ khỏi Tủ sách",
                                Toast.LENGTH_SHORT
                            ).show()
                        }
                    }
                    3 -> {
                        desktopMode = !desktopMode
                        binding.webviewReader.settings.userAgentString =
                            if (desktopMode) DESKTOP_UA else NativeHttpClient.DEFAULT_UA
                        Toast.makeText(
                            this,
                            if (desktopMode) "Đã chuyển sang giao diện Desktop" else "Đã chuyển sang giao diện Mobile",
                            Toast.LENGTH_SHORT
                        ).show()
                        binding.webviewReader.reload()
                    }
                    4 -> showAdBlockQuickDialog()
                    5 -> launchAndroidElementPicker()
                    6 -> showQuickAiProviderDialog()
                    7 -> setImmersiveMode(!immersiveMode)
                    8 -> showChapterPageScrubberDialog()
                    9 -> saveCurrentChapterOffline()
                    10 -> {
                        val intent = Intent(this, MainActivity::class.java).apply {
                            putExtra(MainActivity.EXTRA_START_TAB, "settings")
                            flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                        }
                        startActivity(intent)
                    }
                }
            }
            .setNegativeButton("Đóng", null)
            .show()
    }

    private fun showChapterPageScrubberDialog() {
        val count = totalImages.coerceAtLeast(1)
        if (!comicEnabled || totalImages <= 0) {
            Toast.makeText(this, "Hãy bật 'Dịch truyện' trước để nhảy nhanh theo số ảnh.", Toast.LENGTH_SHORT).show()
            return
        }
        val box = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            val pad = (20 * resources.displayMetrics.density).toInt()
            setPadding(pad, pad / 2, pad, pad / 2)
        }
        val tv = android.widget.TextView(this).apply {
            text = "Nhảy tới ảnh #1 / $count"
            textSize = 14f
            setTextColor(ContextCompat.getColor(this@ReaderActivity, R.color.text_primary))
        }
        val seek = android.widget.SeekBar(this).apply {
            max = (count - 1).coerceAtLeast(0)
            progress = 0
            setOnSeekBarChangeListener(object : android.widget.SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: android.widget.SeekBar?, p: Int, fromUser: Boolean) {
                    tv.text = "Nhảy tới ảnh #${p + 1} / $count"
                }

                override fun onStartTrackingTouch(sb: android.widget.SeekBar?) {}
                override fun onStopTrackingTouch(sb: android.widget.SeekBar?) {}
            })
        }
        box.addView(tv)
        box.addView(seek)
        MaterialAlertDialogBuilder(this)
            .setTitle("⏩ Thanh tiến độ chương")
            .setView(box)
            .setPositiveButton("Nhảy tới") { _, _ ->
                val idx = seek.progress
                val js = "chrome.runtime && window.__wipeJumpToPage ? window.__wipeJumpToPage($idx) : (document.querySelectorAll('img,canvas')[$idx]?.scrollIntoView({behavior:'smooth'}));"
                binding.webviewReader.evaluateJavascript(js, null)
                dispatchToContentScript(JSONObject().put("type", "COMIC_JUMP_TO_PAGE").put("index", idx))
            }
            .setNegativeButton("Đóng", null)
            .show()
    }

    private fun dispatchToContentScript(payload: JSONObject) {
        val js = "window.__wipeAndroidController && window.__wipeAndroidController.dispatchToPage($payload);"
        binding.webviewReader.evaluateJavascript(js, null)
    }

    private fun saveCurrentChapterOffline() {
        if (currentUrl.isNotBlank() && !dataStore.isBookmarked(currentUrl)) {
            dataStore.toggleBookmark(currentUrl, currentTitle)
        }
        dispatchToContentScript(JSONObject().put("type", "COMIC_EXPORT_SNAPSHOT"))
        Toast.makeText(this, "💾 Đã lưu chương vào Tủ sách để đọc lại tức thì!", Toast.LENGTH_SHORT).show()
    }

    private fun launchAndroidElementPicker() {
        val js = try {
            assets.open("ext/src/content/adblock-content.js").bufferedReader().use { it.readText() }
        } catch (_: Exception) {
            ""
        }
        injectShimOnly {
            if (js.isNotBlank()) {
                binding.webviewReader.evaluateJavascript("$js\nwindow.__wipeStartAdblockPicker && window.__wipeStartAdblockPicker();", null)
            }
        }
    }

    private fun navigateFromOmnibox(rawInput: String) {
        val raw = rawInput.trim()
        if (raw.isEmpty()) return
        val target = when {
            raw.startsWith("http://", true) || raw.startsWith("https://", true) -> raw
            raw.contains(".") && !raw.contains(" ") -> "https://$raw"
            else -> "https://www.google.com/search?q=${URLEncoder.encode(raw, "UTF-8")}"
        }
        binding.etReaderOmnibox.clearFocus()
        exitOmniboxEditMode()
        val imm = getSystemService(INPUT_METHOD_SERVICE) as? InputMethodManager
        imm?.hideSoftInputFromWindow(binding.etReaderOmnibox.windowToken, 0)
        binding.webviewReader.loadUrl(target)
    }

    private fun setImmersiveMode(enable: Boolean) {
        immersiveMode = enable
        // Collapse height cleanly (`View.GONE`) so WebView expands smoothly without overlapping!
        binding.topToolbarContainer.visibility = if (enable) View.GONE else View.VISIBLE
        binding.btnExitImmersive.visibility = if (enable) View.VISIBLE else View.GONE
        if (enable) {
            Toast.makeText(this, "Chế độ Toàn màn hình · Chạm giữa màn hình để hiện lại Toolbar", Toast.LENGTH_SHORT).show()
        }
    }

    private fun incrementBlockedAds() {
        blockedAdsCount.incrementAndGet()
        runOnUiThread { updateAdBlockPill() }
    }

    private fun updateAdBlockPill() {
        val enabled = adBlockEngine.isEnabled()
        val whitelisted = adBlockEngine.isPageWhitelisted(currentUrl)
        val count = blockedAdsCount.get()
        binding.tvAdblockPill.text = if (!enabled || whitelisted) "🛡 Tắt" else "🛡 $count"
        binding.tvAdblockPill.setTextColor(
            ContextCompat.getColor(
                this,
                if (!enabled || whitelisted) R.color.text_secondary else R.color.accent_emerald
            )
        )
    }

    private fun showAdBlockQuickDialog() {
        val enabled = adBlockEngine.isEnabled()
        val host = DataStoreManager.extractDomain(currentUrl)
        val whitelisted = adBlockEngine.isPageWhitelisted(currentUrl)
        val cats = dataStore.getAdblockCategories()
        val items = arrayOf(
            if (enabled) "🔴 Tắt Chặn quảng cáo toàn cục" else "🟢 Bật Chặn quảng cáo AdGuard",
            if (whitelisted) "✅ Bật lại chặn QC trên $host" else "⏸ Tạm tắt chặn QC cho $host (Whitelist)",
            "🎯 Chọn chặn phần tử quảng cáo (Element Picker)",
            "⚙ Tùy chỉnh 6 nhóm bộ lọc AdGuard",
            "📜 Xem Nhật ký lọc (${adBlockEngine.getFilteringLog().size} mục gần nhất)"
        )
        MaterialAlertDialogBuilder(this)
            .setTitle("🛡 AdGuard (${blockedAdsCount.get()} đã chặn)")
            .setItems(items) { _, which ->
                when (which) {
                    0 -> {
                        val changes = dataStore.updateSettingsPartial(JSONObject().put("adblockEnabled", !enabled))
                        adBlockEngine.invalidateConfigCache()
                        runtimeHost.broadcastStorageChanged(changes)
                        updateAdBlockPill()
                        binding.webviewReader.reload()
                    }
                    1 -> {
                        if (host.isNotBlank()) {
                            dataStore.toggleAdblockWhitelist(host)
                            adBlockEngine.invalidateConfigCache()
                            updateAdBlockPill()
                            binding.webviewReader.reload()
                        }
                    }
                    2 -> launchAndroidElementPicker()
                    3 -> {
                        val catKeys = arrayOf("base", "vietnam", "privacy", "annoyances", "popunder", "custom")
                        val catLabels = arrayOf(
                            "1. Quảng cáo toàn cầu (Base Ads)",
                            "2. Quảng cáo truyện & cá cược VN (ABPVN)",
                            "3. Chống theo dõi & Xóa UTM/FBCLID (Privacy)",
                            "4. Popup thông báo & Anti-Adblock",
                            "5. Chống Pop-under & nhảy App rác",
                            "6. Bộ lọc người dùng & Element Picker"
                        )
                        val checked = BooleanArray(catKeys.size) { i -> cats[catKeys[i]] != false }
                        MaterialAlertDialogBuilder(this)
                            .setTitle("🛡 6 Nhóm Bộ Lọc AdGuard")
                            .setMultiChoiceItems(catLabels, checked) { _, idx, isChecked ->
                                val changes = dataStore.setAdblockCategory(catKeys[idx], isChecked)
                                adBlockEngine.invalidateConfigCache()
                                runtimeHost.broadcastStorageChanged(changes)
                            }
                            .setPositiveButton("Áp dụng & Tải lại") { _, _ -> binding.webviewReader.reload() }
                            .setNegativeButton("Đóng", null)
                            .show()
                    }
                    4 -> {
                        val logEntries = adBlockEngine.getFilteringLog()
                        val logText = if (logEntries.isEmpty()) {
                            "Chưa có mục bị chặn trong phiên này."
                        } else {
                            logEntries.take(30).joinToString("\n") { "[${it.category}] ${it.url}" }
                        }
                        MaterialAlertDialogBuilder(this)
                            .setTitle("📜 Nhật ký lọc AdGuard")
                            .setMessage(logText)
                            .setNeutralButton("Xóa log") { _, _ -> adBlockEngine.clearFilteringLog() }
                            .setPositiveButton("Đóng", null)
                            .show()
                    }
                }
            }
            .setNegativeButton("Đóng", null)
            .show()
    }

    private fun showBlockedRedirectSnackbar(targetUrl: String?) {
        runOnUiThread {
            val sb = Snackbar.make(binding.readerRoot, "🛡 Đã chặn chuyển hướng quảng cáo", Snackbar.LENGTH_LONG)
            if (!targetUrl.isNullOrBlank()) {
                sb.setAction("Vẫn mở") {
                    try {
                        if (targetUrl.startsWith("http://") || targetUrl.startsWith("https://")) {
                            binding.webviewReader.loadUrl(targetUrl)
                        } else {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(targetUrl)))
                        }
                    } catch (_: Exception) {
                        Toast.makeText(this, "Không mở được liên kết ngoài.", Toast.LENGTH_SHORT).show()
                    }
                }
            }
            sb.show()
        }
    }

    private fun injectAdBlockCosmeticCss(url: String?) {
        val js = adBlockEngine.buildCosmeticInjectJs(url) ?: return
        binding.webviewReader.evaluateJavascript(js, null)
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
                        val minTop = if (immersiveMode) 48f else binding.topToolbarContainer.bottom.toFloat() + 8f
                        v.x = (startX + dx).coerceIn(0f, (parentW - v.width).coerceAtLeast(0f))
                        v.y = (startY + dy).coerceIn(minTop, (parentH - v.height - 64f).coerceAtLeast(minTop))
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) {
                        openReaderBottomSheet()
                    } else {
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
            translateBtn.text = if (totalImages > 0) "⚡ $completedImages/$totalImages" else getString(R.string.translate_on)
            translateBtn.backgroundTintList = ColorStateList.valueOf(ContextCompat.getColor(this, R.color.accent_yellow))
            binding.edgeFloatingPill.visibility = View.VISIBLE
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            translateBtn.text = "Dịch"
            translateBtn.backgroundTintList = ColorStateList.valueOf(ContextCompat.getColor(this, R.color.accent_emerald))
            binding.edgeFloatingPill.visibility = View.GONE
            if (!ttsPlaying) window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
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

        // Row 5 Fumetto Comfort & Quick AI Provider Switch
        bs.bsBtnSwitchAi.setOnClickListener { showQuickAiProviderDialog() }
        bs.bsBtnNightDim.setOnClickListener {
            nightDimLevel = (nightDimLevel + 1) % 4
            applyNightDimOverlay()
            syncBottomSheetUi()
        }
        bs.bsBtnOrient.setOnClickListener {
            orientationMode = (orientationMode + 1) % 3
            requestedOrientation = when (orientationMode) {
                1 -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                2 -> ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
                else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
            syncBottomSheetUi()
        }

        dialog.setOnDismissListener {
            bottomSheet = null
            sheetBinding = null
        }

        syncBottomSheetUi()
        dialog.show()
    }

    private fun applyNightDimOverlay() {
        when (nightDimLevel) {
            1 -> {
                binding.dimOverlay.setBackgroundColor(Color.argb(64, 0, 0, 0))
                binding.dimOverlay.visibility = View.VISIBLE
            }
            2 -> {
                binding.dimOverlay.setBackgroundColor(Color.argb(115, 0, 0, 0))
                binding.dimOverlay.visibility = View.VISIBLE
            }
            3 -> {
                binding.dimOverlay.setBackgroundColor(Color.argb(72, 255, 168, 46))
                binding.dimOverlay.visibility = View.VISIBLE
            }
            else -> binding.dimOverlay.visibility = View.GONE
        }
    }

    private fun showQuickAiProviderDialog() {
        val entries = listOf(
            "gemini" to "Google Gemini (🆓 Miễn phí)",
            "groq" to "Groq Vision (🆓 Miễn phí)",
            "openrouter" to "OpenRouter (🆓 :free / 💳 Paid)",
            "github" to "GitHub Models (🆓 Miễn phí)",
            "mistral" to "Mistral AI (🆓 Free / 💳 Paid)",
            "qwen" to "Qwen Alibaba (🆓 Free / 💳 Paid)",
            "together" to "Together AI (🆓 Free / 💳 Paid)",
            "openai" to "ChatGPT OpenAI (💳 Trả phí)",
            "anthropic" to "Claude Anthropic (💳 Trả phí)",
            "deepseek" to "DeepSeek (💳 Trả phí · 2 bước)",
            "grok" to "Grok xAI (💳 Trả phí)",
            "perplexity" to "Perplexity (💳 Trả phí · 2 bước)",
            "fireworks" to "Fireworks AI (💳 Trả phí)",
            "custom" to "Custom OpenAI / Ollama (⚙)"
        )
        val cur = dataStore.getActiveProviderId()
        val checkedIdx = entries.indexOfFirst { it.first == cur }.coerceAtLeast(0)
        val labels = entries.map { it.second }.toTypedArray()

        MaterialAlertDialogBuilder(this)
            .setTitle("🤖 Chuyển nhanh Nền tảng Chat AI")
            .setSingleChoiceItems(labels, checkedIdx) { dlg, which ->
                val chosen = entries[which]
                val changes = dataStore.updateSettingsPartial(JSONObject().put("activeProvider", chosen.first))
                runtimeHost.broadcastStorageChanged(changes)
                Toast.makeText(this, "Đã chuyển sang ${chosen.second}", Toast.LENGTH_SHORT).show()
                syncBottomSheetUi()
                dlg.dismiss()
            }
            .setNeutralButton("Quản lý Key & Thống kê") { _, _ ->
                val intent = Intent(this, MainActivity::class.java).apply {
                    putExtra(MainActivity.EXTRA_START_TAB, "ai_hub")
                    flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
                }
                startActivity(intent)
            }
            .setNegativeButton("Đóng", null)
            .show()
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

        bs.bsBtnSwitchAi.text = "🤖 ${dataStore.getActiveProviderId().uppercase()}"
        bs.bsBtnNightDim.text = when (nightDimLevel) {
            1 -> "🌙 Tối 25%"
            2 -> "🌙 Tối 45%"
            3 -> "🌙 Ánh ấm"
            else -> "🌙 Lọc đêm"
        }
        bs.bsBtnOrient.text = when (orientationMode) {
            1 -> "🔄 Dọc"
            2 -> "🔄 Ngang"
            else -> "🔄 Xoay: Auto"
        }
    }

    override fun onPause() {
        super.onPause()
        runtimeHost.cancelAllActiveWork()
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        runtimeHost.cancelAllActiveWork()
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
        fun cancelAllRequests() {
            runtimeHost.cancelAllActiveWork()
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
                    putExtra(MainActivity.EXTRA_START_TAB, "ai_hub")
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
