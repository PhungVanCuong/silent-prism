package com.wipegemini.reader

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.webkit.CookieManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.Call
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Isolated Dual-Pool HTTP/2 Native Client (`NativeHttpClient.kt`):
 *  - Isolated AI Dispatcher (`maxRequests = 24`, `maxRequestsPerHost = 8`, `connectTimeout = 15s`, `readTimeout = 30s`)
 *    separate from Image Fetch Dispatcher (`maxRequests = 8`, `maxRequestsPerHost = 4`) so AI streams NEVER starve
 *    comic image loading!
 *  - Zero-Heavy-IPC Direct Image Reference Pipeline (`prepareNativeImage` + `nativeImageCache`):
 *    Downloads & downscales comic images to <= 720px JPEG (q=68) natively on `Dispatchers.IO` using
 *    `BitmapFactory.Options.inSampleSize` + immediate `bitmap.recycle()`, stores Base64 ONLY inside Kotlin RAM
 *    behind a tiny `< 40 byte` token (`__NATIVE_IMG_REF__:<id>`), and substitutes it on `Dispatchers.IO`
 *    right before sending to the AI API -> ZERO multi-MB Base64 EVER crosses `WebView.evaluateJavascript`!
 */
class NativeHttpClient {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val activeCalls = ConcurrentHashMap<String, Call>()

    // Bounded LRU cache (max 12 compressed images in Kotlin RAM) for Zero-Heavy-IPC token substitution
    private val nativeImageLock = Any()
    private val nativeImageCache = object : LinkedHashMap<String, String>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>?): Boolean {
            return size > MAX_NATIVE_IMAGE_CACHE_ENTRIES
        }
    }

    private val aiDispatcher = Dispatcher().apply {
        maxRequests = 24
        maxRequestsPerHost = 8
    }

    private val imageDispatcher = Dispatcher().apply {
        maxRequests = 8
        maxRequestsPerHost = 4
    }

    val aiClient: OkHttpClient = OkHttpClient.Builder()
        .dispatcher(aiDispatcher)
        .connectionPool(ConnectionPool(12, 5, TimeUnit.MINUTES))
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .retryOnConnectionFailure(true)
        .build()

    val imageClient: OkHttpClient = OkHttpClient.Builder()
        .dispatcher(imageDispatcher)
        .connectionPool(ConnectionPool(6, 3, TimeUnit.MINUTES))
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .retryOnConnectionFailure(true)
        .build()

    // Alias preserved for any existing callers (e.g. AppUpdateChecker / UnifiedAiClient)
    val client: OkHttpClient get() = aiClient

    private fun resolveNativeImageRefs(rawBody: String): String {
        if (!rawBody.contains(NATIVE_IMG_REF_PREFIX)) return rawBody
        var resolved = rawBody
        val snapshot = synchronized(nativeImageLock) { nativeImageCache.toMap() }
        for ((token, b64) in snapshot) {
            if (resolved.contains(token)) {
                resolved = resolved.replace(token, b64)
            }
        }
        return resolved
    }

    /**
     * Zero-Heavy-IPC Direct Image Fetch + Downscale (`<= 720px`, JPEG q=68) on `Dispatchers.IO`:
     * Returns ONLY tiny metadata (`ref`, `width`, `height`, `mimeType`, `bytes`) < 140 bytes to WebView!
     */
    fun prepareNativeImage(
        reqId: String,
        imageUrl: String,
        referrer: String,
        maxWidth: Int = 720,
        quality: Int = 68,
        onComplete: (ok: Boolean, ref: String, width: Int, height: Int, mimeType: String, bytesSize: Int, errorMsg: String) -> Unit
    ) {
        scope.launch {
            try {
                val hdrs = JSONObject().put("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8").toString()
                val request = buildRequest(imageUrl, "GET", hdrs, "", referrer)
                val call = imageClient.newCall(request)
                activeCalls[reqId] = call
                call.execute().use { res ->
                    if (!res.isSuccessful) {
                        onComplete(false, "", 0, 0, "image/jpeg", 0, "HTTP ${res.code} khi tải ảnh")
                        return@use
                    }
                    val rawBytes = res.body?.bytes() ?: ByteArray(0)
                    if (rawBytes.size < 64) {
                        onComplete(false, "", 0, 0, "image/jpeg", 0, "Dữ liệu ảnh trống")
                        return@use
                    }
                    val safeMaxW = maxWidth.coerceIn(480, 960)
                    val safeQ = quality.coerceIn(55, 85)
                    val compressed = compressImageWithDimensionsNative(rawBytes, safeMaxW, safeQ)
                    val finalBytes = compressed?.bytes ?: rawBytes
                    val outW = compressed?.width ?: safeMaxW
                    val outH = compressed?.height ?: safeMaxW
                    val b64 = Base64.encodeToString(finalBytes, Base64.NO_WRAP)
                    val token = "$NATIVE_IMG_REF_PREFIX$reqId"
                    synchronized(nativeImageLock) {
                        nativeImageCache[token] = b64
                    }
                    onComplete(true, token, outW, outH, "image/jpeg", finalBytes.size, "")
                }
            } catch (e: IOException) {
                onComplete(false, "", 0, 0, "image/jpeg", 0, e.message ?: "Lỗi kết nối khi tải ảnh")
            } catch (e: Exception) {
                onComplete(false, "", 0, 0, "image/jpeg", 0, e.message ?: "Lỗi nén ảnh")
            } finally {
                activeCalls.remove(reqId)
            }
        }
    }

    private data class CompressedNativeResult(val bytes: ByteArray, val width: Int, val height: Int)

    private fun compressImageWithDimensionsNative(
        rawBytes: ByteArray,
        maxWidth: Int,
        quality: Int
    ): CompressedNativeResult? {
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, bounds)
            val srcW = bounds.outWidth
            val srcH = bounds.outHeight
            if (srcW <= 0 || srcH <= 0) return null
            var sampleSize = 1
            while (srcW / (sampleSize * 2) >= maxWidth) {
                sampleSize *= 2
            }
            val decodeOpts = BitmapFactory.Options().apply {
                inSampleSize = sampleSize
                inPreferredConfig = Bitmap.Config.RGB_565
            }
            val decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, decodeOpts) ?: return null
            val finalBitmap = if (decoded.width > maxWidth) {
                val ratio = maxWidth.toFloat() / decoded.width.toFloat()
                val targetH = max(1, (decoded.height * ratio).roundToInt())
                val scaled = Bitmap.createScaledBitmap(decoded, maxWidth, targetH, true)
                if (scaled !== decoded) decoded.recycle()
                scaled
            } else {
                decoded
            }
            val outW = finalBitmap.width
            val outH = finalBitmap.height
            val out = ByteArrayOutputStream(rawBytes.size.coerceAtMost(120_000))
            finalBitmap.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(55, 85), out)
            finalBitmap.recycle()
            CompressedNativeResult(out.toByteArray(), outW, outH)
        } catch (_: OutOfMemoryError) {
            null
        } catch (_: Exception) {
            null
        }
    }

    fun executeHttp(
        reqId: String,
        url: String,
        method: String,
        headersJson: String,
        body: String,
        expectBinary: Boolean,
        referrer: String,
        onComplete: (status: Int, headersJson: String, bodyText: String, bodyBase64: String, errorMsg: String) -> Unit
    ) {
        scope.launch {
            try {
                val resolvedBody = if (body.isNotEmpty()) resolveNativeImageRefs(body) else body
                val request = buildRequest(url, method, headersJson, resolvedBody, referrer)
                val targetClient = if (expectBinary && !UnifiedAiClient.isAiProviderApiUrl(url)) imageClient else aiClient
                val call = targetClient.newCall(request)
                activeCalls[reqId] = call
                call.execute().use { res ->
                    val hdrs = headersToJson(res)
                    val contentType = res.header("Content-Type") ?: ""
                    val isBin = expectBinary ||
                        contentType.startsWith("image/", ignoreCase = true) ||
                        contentType.startsWith("audio/", ignoreCase = true)
                    if (isBin && res.isSuccessful) {
                        val bytes = res.body?.bytes() ?: ByteArray(0)
                        // Automatically downscale & compress oversized comic images natively on Dispatchers.IO
                        val compressedBytes = if (contentType.startsWith("image/", ignoreCase = true) && bytes.size > 160_000) {
                            compressImageBytesNative(bytes, maxWidth = 720, quality = 68) ?: bytes
                        } else {
                            bytes
                        }
                        val b64 = Base64.encodeToString(compressedBytes, Base64.NO_WRAP)
                        onComplete(res.code, hdrs, "", b64, "")
                    } else {
                        val text = res.body?.string() ?: ""
                        onComplete(res.code, hdrs, text, "", "")
                    }
                }
            } catch (e: IOException) {
                onComplete(0, "{}", "", "", e.message ?: "Lỗi kết nối mạng")
            } catch (e: Exception) {
                onComplete(0, "{}", "", "", e.message ?: "Lỗi HTTP")
            } finally {
                activeCalls.remove(reqId)
            }
        }
    }

    /**
     * Native Zero-Heavy-IPC image downscaler (`BitmapFactory.Options` + power-of-2 `inSampleSize`):
     * Decodes and compresses large comic images on `Dispatchers.IO` before returning compact JPEG bytes,
     * drastically cutting RAM & WebView bridge transfer overhead.
     */
    fun compressImageBytesNative(rawBytes: ByteArray, maxWidth: Int = 960, quality: Int = 72): ByteArray? {
        return try {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, bounds)
            val srcW = bounds.outWidth
            val srcH = bounds.outHeight
            if (srcW <= 0 || srcH <= 0) return null
            // Keep tall Manhwa strips crisp vertically while capping width cleanly
            var sampleSize = 1
            while (srcW / (sampleSize * 2) >= maxWidth) {
                sampleSize *= 2
            }
            val decodeOpts = BitmapFactory.Options().apply {
                inSampleSize = sampleSize
                inPreferredConfig = Bitmap.Config.RGB_565
            }
            val decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, decodeOpts) ?: return null
            val finalBitmap = if (decoded.width > maxWidth) {
                val ratio = maxWidth.toFloat() / decoded.width.toFloat()
                val targetH = max(1, (decoded.height * ratio).roundToInt())
                val scaled = Bitmap.createScaledBitmap(decoded, maxWidth, targetH, true)
                if (scaled !== decoded) decoded.recycle()
                scaled
            } else {
                decoded
            }
            val out = ByteArrayOutputStream(rawBytes.size.coerceAtMost(200_000))
            finalBitmap.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(55, 92), out)
            finalBitmap.recycle()
            out.toByteArray()
        } catch (_: OutOfMemoryError) {
            null
        } catch (_: Exception) {
            null
        }
    }

    fun executeStream(
        reqId: String,
        url: String,
        method: String,
        headersJson: String,
        body: String,
        onStart: (status: Int, headersJson: String) -> Unit,
        onChunk: (chunkText: String, isDone: Boolean, errorMsg: String) -> Unit
    ) {
        scope.launch {
            try {
                val resolvedBody = if (body.isNotEmpty()) resolveNativeImageRefs(body) else body
                val request = buildRequest(url, method, headersJson, resolvedBody, "")
                val call = aiClient.newCall(request)
                activeCalls[reqId] = call
                call.execute().use { res ->
                    val hdrs = headersToJson(res)
                    onStart(res.code, hdrs)
                    val source = res.body?.source()
                    if (source == null) {
                        onChunk("", true, "")
                        return@use
                    }
                    if (res.isSuccessful) {
                        while (!call.isCanceled()) {
                            val line = source.readUtf8Line() ?: break
                            onChunk("$line\n", false, "")
                        }
                        if (!call.isCanceled()) {
                            onChunk("", true, "")
                        }
                    } else {
                        val errText = source.readUtf8()
                        onChunk(errText, true, "")
                    }
                }
            } catch (e: IOException) {
                if (!e.message.orEmpty().contains("Canceled", ignoreCase = true)) {
                    onChunk("", true, e.message ?: "Lỗi luồng SSE")
                }
            } catch (e: Exception) {
                onChunk("", true, e.message ?: "Lỗi stream")
            } finally {
                activeCalls.remove(reqId)
            }
        }
    }

    fun cancel(reqId: String) {
        activeCalls.remove(reqId)?.cancel()
    }

    fun cancelAll() {
        for (call in activeCalls.values) {
            try {
                call.cancel()
            } catch (_: Exception) {
            }
        }
        activeCalls.clear()
        synchronized(nativeImageLock) {
            nativeImageCache.clear()
        }
    }

    private fun buildRequest(
        url: String,
        method: String,
        headersJson: String,
        body: String,
        referrer: String
    ): Request {
        val builder = Request.Builder().url(url)
        val parsedHeaders = try {
            if (headersJson.isNotBlank()) JSONObject(headersJson) else JSONObject()
        } catch (_: Exception) {
            JSONObject()
        }

        var contentType = "application/json"
        var hasUa = false
        val keys = parsedHeaders.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val v = parsedHeaders.optString(k)
            if (v.isBlank()) continue
            if (k.equals("content-type", ignoreCase = true)) contentType = v
            if (k.equals("user-agent", ignoreCase = true)) hasUa = true
            if (!k.equals("host", ignoreCase = true) && !k.equals("content-length", ignoreCase = true)) {
                builder.header(k, v)
            }
        }

        if (!hasUa) {
            builder.header("User-Agent", DEFAULT_UA)
        }

        // Attach WebView cookies & Referer automatically for anti-hotlink comic CDNs (skip all 18 AI APIs & Google TTS)
        val isAiApi = UnifiedAiClient.isAiProviderApiUrl(url)
        if (!isAiApi) {
            try {
                val cookie = CookieManager.getInstance().getCookie(url)
                if (!cookie.isNullOrBlank()) {
                    builder.header("Cookie", cookie)
                }
            } catch (_: Exception) {
            }
            if (referrer.isNotBlank()) {
                builder.header("Referer", referrer)
            }
        }

        val upper = method.uppercase()
        when (upper) {
            "POST", "PUT", "PATCH" -> {
                builder.method(upper, body.toRequestBody(contentType.toMediaTypeOrNull()))
            }
            else -> builder.method(upper, null)
        }
        return builder.build()
    }

    private fun headersToJson(res: okhttp3.Response): String {
        val obj = JSONObject()
        for (name in res.headers.names()) {
            obj.put(name.lowercase(), res.header(name) ?: "")
        }
        return obj.toString()
    }

    companion object {
        const val NATIVE_IMG_REF_PREFIX = "__NATIVE_IMG_REF__:"
        private const val MAX_NATIVE_IMAGE_CACHE_ENTRIES = 12
        const val DEFAULT_UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
    }
}