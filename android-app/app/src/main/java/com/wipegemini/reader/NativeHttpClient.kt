package com.wipegemini.reader

import android.util.Base64
import android.webkit.CookieManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class NativeHttpClient {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val activeCalls = ConcurrentHashMap<String, Call>()

    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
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
                        val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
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

        // Attach WebView cookies & Referer automatically for anti-hotlink comic CDNs (skip Gemini/TTS)
        val isGoogleApi = url.contains("generativelanguage.googleapis.com") ||
            url.contains("translate.google.com/translate_tts")
        if (!isGoogleApi) {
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
