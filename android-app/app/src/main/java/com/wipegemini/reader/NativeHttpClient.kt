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
 * High-Concurrency HTTP/2 Native Client (`NativeHttpClient.kt`):
 *  - Dedicated OkHttp Dispatcher (`maxRequests = 32`, `maxRequestsPerHost = 12`)
 *  - Persistent HTTP/2 ConnectionPool (`16` idle connections, 5-minute keep-alive) eliminating
 *    per-image TLS handshake latency across parallel multi-AI keys!
 *  - Native off-UI-thread image fetch & downscale compression (`BitmapFactory.Options` + `inSampleSize`)
 *    so WebView never stalls decoding huge 4K comic images on the UI thread!
 */
class NativeHttpClient {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val activeCalls = ConcurrentHashMap<String, Call>()

    private val httpDispatcher = Dispatcher().apply {
        maxRequests = 32
        maxRequestsPerHost = 12
    }

    val client: OkHttpClient = OkHttpClient.Builder()
        .dispatcher(httpDispatcher)
        .connectionPool(ConnectionPool(16, 5, TimeUnit.MINUTES))
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .retryOnConnectionFailure(true)
        .build()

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
                val request = buildRequest(url, method, headersJson, body, referrer)
                val call = client.newCall(request)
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
                        val compressedBytes = if (contentType.startsWith("image/", ignoreCase = true) && bytes.size > 380_000) {
                            compressImageBytesNative(bytes, maxWidth = 1080, quality = 74) ?: bytes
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
                val request = buildRequest(url, method, headersJson, body, "")
                val call = client.newCall(request)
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
        const val DEFAULT_UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
    }
}