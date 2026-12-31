package com.wipegemini.reader

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.PixelCopy
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.lang.ref.WeakReference
import java.util.concurrent.ConcurrentHashMap

/**
 * App-wide headless Extension Runtime Host (`background-host.html`).
 * Runs the 100% unmodified Single-Source-of-Truth `service-worker.js`
 * (ApiKeyPoolManager Key×Model Matrix, errorDiagnostics, gemini-client,
 * IndexedDB cache, stream-parser) on `https://appassets.androidplatform.net/`
 * and routes all network/SSE calls to Kotlin `OkHttpClient` on `Dispatchers.IO`.
 */
class ExtensionRuntimeHost(
    private val appContext: Context,
    val dataStore: DataStoreManager
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    val httpClient = NativeHttpClient()

    val assetLoader: WebViewAssetLoader = WebViewAssetLoader.Builder()
        .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(appContext))
        .build()

    private var bgWebView: WebView? = null
    @Volatile private var bgReady = false
    private val pendingReadyQueue = ArrayList<() -> Unit>()

    // Routing tables: requestId/portId -> originating WebView
    private val msgTargets = ConcurrentHashMap<String, WeakReference<WebView>>()
    private val portTargets = ConcurrentHashMap<String, WeakReference<WebView>>()
    private val storageObservers = ArrayList<WeakReference<WebView>>()
    private var readerCaptureRef: WeakReference<WebView>? = null

    fun ensureStarted() {
        mainHandler.post {
            if (bgWebView == null) {
                createBgWebView()
            }
        }
    }

    fun registerStorageObserver(webView: WebView) {
        synchronized(storageObservers) {
            storageObservers.removeAll { it.get() == null || it.get() === webView }
            storageObservers.add(WeakReference(webView))
        }
    }

    fun unregisterStorageObserver(webView: WebView) {
        synchronized(storageObservers) {
            storageObservers.removeAll { it.get() == null || it.get() === webView }
        }
    }

    fun setActiveReaderWebView(webView: WebView?) {
        readerCaptureRef = if (webView != null) WeakReference(webView) else null
    }

    /**
     * Instant Zero-Residue Teardown helper: cancels ALL active OkHttp AI/Image calls
     * and clears Kotlin native image cache immediately on page navigation / pause / stop.
     */
    fun cancelAllActiveWork() {
        httpClient.cancelAll()
    }

    fun broadcastStorageChanged(changesJson: String, exclude: WebView? = null) {
        val safeArg = JSONObject.quote(changesJson)
        val js = "window.__androidBridgeOnStorageChanged && window.__androidBridgeOnStorageChanged($safeArg);"
        mainHandler.post {
            bgWebView?.let { if (it !== exclude) it.evaluateJavascript(js, null) }
            synchronized(storageObservers) {
                storageObservers.removeAll { it.get() == null }
                for (ref in storageObservers) {
                    val wv = ref.get() ?: continue
                    if (wv !== exclude) wv.evaluateJavascript(js, null)
                }
            }
        }
    }

    fun routeSendMessage(sourceWebView: WebView, reqId: String, messageJson: String, senderUrl: String) {
        // Handle CAPTURE_VISIBLE_TAB directly on active Reader WebView for zero latency
        val type = try {
            JSONObject(messageJson).optString("type")
        } catch (_: Exception) {
            ""
        }
        if (type == "CAPTURE_VISIBLE_TAB") {
            captureActiveReaderTab(92) { dataUrl, errorMsg ->
                val resp = if (dataUrl != null) {
                    JSONObject().put("ok", true).put("dataUrl", dataUrl).toString()
                } else {
                    JSONObject().put("ok", false).put("error", errorMsg ?: "Không thể chụp màn hình").toString()
                }
                evalCall(sourceWebView, "__androidBridgeOnMessageResult", reqId, resp, "")
            }
            return
        }

        msgTargets[reqId] = WeakReference(sourceWebView)
        runWhenBgReady { bg ->
            evalCall(bg, "__androidBgHandleMessage", reqId, messageJson, senderUrl)
        }
    }

    fun routePortConnect(sourceWebView: WebView, portId: String, portName: String, senderUrl: String) {
        portTargets[portId] = WeakReference(sourceWebView)
        runWhenBgReady { bg ->
            evalCall(bg, "__androidBgPortConnect", portId, portName, senderUrl)
        }
    }

    fun routePortPostMessage(portId: String, payloadJson: String) {
        runWhenBgReady { bg ->
            evalCall(bg, "__androidBgPortMessage", portId, payloadJson)
        }
    }

    fun routePortDisconnect(portId: String) {
        portTargets.remove(portId)
        runWhenBgReady { bg ->
            evalCall(bg, "__androidBgPortDisconnect", portId)
        }
    }

    fun captureActiveReaderTab(quality: Int, callback: (dataUrl: String?, errorMsg: String?) -> Unit) {
        mainHandler.post {
            val wv = readerCaptureRef?.get()
            if (wv == null || wv.width <= 0 || wv.height <= 0) {
                callback(null, "Không có trang truyện nào đang mở.")
                return@post
            }
            val safeQuality = quality.coerceIn(50, 100)
            val activity = wv.context as? android.app.Activity
            val bitmap = try {
                Bitmap.createBitmap(wv.width, wv.height, Bitmap.Config.ARGB_8888)
            } catch (e: OutOfMemoryError) {
                callback(null, "Thiếu bộ nhớ để chụp màn hình.")
                return@post
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && activity?.window != null) {
                val loc = IntArray(2)
                wv.getLocationInWindow(loc)
                val rect = android.graphics.Rect(loc[0], loc[1], loc[0] + wv.width, loc[1] + wv.height)
                try {
                    PixelCopy.request(
                        activity.window,
                        rect,
                        bitmap,
                        { copyResult ->
                            if (copyResult == PixelCopy.SUCCESS) {
                                callback(encodeBitmapJpegDataUrl(bitmap, safeQuality), null)
                            } else {
                                fallbackDrawCapture(wv, bitmap, safeQuality, callback)
                            }
                        },
                        mainHandler
                    )
                    return@post
                } catch (_: Exception) {
                    fallbackDrawCapture(wv, bitmap, safeQuality, callback)
                    return@post
                }
            }
            fallbackDrawCapture(wv, bitmap, safeQuality, callback)
        }
    }

    private fun fallbackDrawCapture(
        wv: WebView,
        bitmap: Bitmap,
        quality: Int,
        callback: (String?, String?) -> Unit
    ) {
        try {
            val canvas = Canvas(bitmap)
            wv.draw(canvas)
            callback(encodeBitmapJpegDataUrl(bitmap, quality), null)
        } catch (e: Exception) {
            bitmap.recycle()
            callback(null, e.message ?: "Không thể chụp màn hình WebView.")
        }
    }

    private fun encodeBitmapJpegDataUrl(bitmap: Bitmap, quality: Int): String {
        val baos = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.JPEG, quality, baos)
        bitmap.recycle()
        val b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
        return "data:image/jpeg;base64,$b64"
    }

    private fun runWhenBgReady(block: (WebView) -> Unit) {
        mainHandler.post {
            if (bgWebView == null) createBgWebView()
            val wv = bgWebView
            if (bgReady && wv != null) {
                block(wv)
            } else {
                pendingReadyQueue.add { bgWebView?.let(block) }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createBgWebView() {
        val wv = WebView(appContext)
        wv.visibility = View.GONE
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        wv.addJavascriptInterface(BgHostBridge(), "AndroidBridge")
        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val res = assetLoader.shouldInterceptRequest(request.url)
                if (res != null) {
                    val headers = HashMap(res.responseHeaders ?: emptyMap())
                    headers["Access-Control-Allow-Origin"] = "*"
                    res.responseHeaders = headers
                }
                return res
            }

            override fun onPageFinished(view: WebView, url: String?) {
                if (url?.contains("background-host.html") == true) {
                    bgReady = true
                    val queued = pendingReadyQueue.toList()
                    pendingReadyQueue.clear()
                    for (action in queued) action()
                }
            }
        }
        bgWebView = wv
        wv.loadUrl(BG_HOST_URL)
    }

    private fun evalCall(webView: WebView, fnName: String, vararg args: Any?) {
        val encodedArgs = args.joinToString(",") { a ->
            when (a) {
                null -> "null"
                is Boolean, is Int, is Long, is Double, is Float -> a.toString()
                else -> JSONObject.quote(a.toString())
            }
        }
        val script = "window.$fnName && window.$fnName($encodedArgs);"
        mainHandler.post {
            try {
                webView.evaluateJavascript(script, null)
            } catch (_: Exception) {
            }
        }
    }

    private inner class BgHostBridge {
        @JavascriptInterface
        fun storageGetAll(): String = dataStore.getAllExtStorageJson()

        @JavascriptInterface
        fun storageSet(itemsJson: String) {
            val changes = dataStore.setExtStorageJson(itemsJson)
            broadcastStorageChanged(changes, exclude = bgWebView)
        }

        @JavascriptInterface
        fun storageRemove(keysJson: String) {
            val changes = dataStore.removeExtStorageJson(keysJson)
            broadcastStorageChanged(changes, exclude = bgWebView)
        }

        @JavascriptInterface
        fun storageClear() {
            val changes = dataStore.clearExtStorage()
            broadcastStorageChanged(changes, exclude = bgWebView)
        }

        @JavascriptInterface
        fun bgReplyMessage(reqId: String, responseJson: String) {
            val target = msgTargets.remove(reqId)?.get() ?: return
            evalCall(target, "__androidBridgeOnMessageResult", reqId, responseJson, "")
        }

        @JavascriptInterface
        fun bgPortPostMessage(portId: String, payloadJson: String) {
            val target = portTargets[portId]?.get() ?: return
            evalCall(target, "__androidBridgeOnPortMessage", portId, payloadJson)
        }

        @JavascriptInterface
        fun bgPortDisconnect(portId: String) {
            val target = portTargets.remove(portId)?.get() ?: return
            evalCall(target, "__androidBridgeOnPortDisconnect", portId, "")
        }

        @JavascriptInterface
        fun startHttpRequest(
            reqId: String,
            url: String,
            method: String,
            headersJson: String,
            body: String,
            expectBinary: Boolean,
            referrer: String
        ) {
            httpClient.executeHttp(reqId, url, method, headersJson, body, expectBinary, referrer) { status, hdrs, text, b64, err ->
                bgWebView?.let { bg ->
                    evalCall(bg, "__androidBridgeOnHttpResult", reqId, status, hdrs, text, b64, err)
                }
            }
        }

        @JavascriptInterface
        fun cancelHttpRequest(reqId: String) {
            httpClient.cancel(reqId)
        }

        @JavascriptInterface
        fun startHttpStream(reqId: String, url: String, method: String, headersJson: String, body: String) {
            httpClient.executeStream(
                reqId, url, method, headersJson, body,
                onStart = { status, hdrs ->
                    bgWebView?.let { bg ->
                        evalCall(bg, "__androidBridgeOnStreamStart", reqId, status, hdrs)
                    }
                },
                onChunk = { chunkText, isDone, errMsg ->
                    bgWebView?.let { bg ->
                        evalCall(bg, "__androidBridgeOnStreamChunk", reqId, chunkText, isDone, errMsg)
                    }
                }
            )
        }

        @JavascriptInterface
        fun cancelHttpStream(reqId: String) {
            httpClient.cancel(reqId)
        }

        @JavascriptInterface
        fun prepareNativeImage(reqId: String, url: String, referrer: String, maxWidth: Int, quality: Int) {
            httpClient.prepareNativeImage(reqId, url, referrer, maxWidth, quality) { ok, ref, w, h, mime, bytesSize, err ->
                bgWebView?.let { bg ->
                    evalCall(bg, "__androidBridgeOnNativeImageReady", reqId, ok, ref, w, h, mime, bytesSize, err)
                }
            }
        }

        @JavascriptInterface
        fun cancelAllRequests() {
            cancelAllActiveWork()
        }

        @JavascriptInterface
        fun captureVisibleTab(reqId: String, quality: Int) {
            captureActiveReaderTab(quality) { dataUrl, errorMsg ->
                bgWebView?.let { bg ->
                    evalCall(bg, "__androidBridgeOnCaptureResult", reqId, dataUrl ?: "", errorMsg ?: "")
                }
            }
        }
    }

    companion object {
        const val ASSET_EXT_BASE = "https://appassets.androidplatform.net/assets/ext/"
        const val BG_HOST_URL = "${ASSET_EXT_BASE}background-host.html"
        const val OPTIONS_URL = "${ASSET_EXT_BASE}src/options/options.html"
    }
}
