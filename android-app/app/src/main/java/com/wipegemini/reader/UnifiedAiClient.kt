package com.wipegemini.reader

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class ProviderQuotaInfo(
    val ok: Boolean,
    val providerId: String,
    val statusBadge: String,
    val summary: String,
    val remainingRequests: Int? = null,
    val limitRequests: Int? = null
)

/**
 * Native Kotlin Multi-Provider AI Client (`UnifiedAiClient.kt`):
 * Mirrors the 3-adapter architecture (`Gemini`, `OpenAI-Compatible`, `Anthropic Claude`)
 * and provides direct native OkHttp Live Quota/Balance checks (`OpenRouter /auth/key`,
 * `DeepSeek /user/balance`, and standard rate-limit header extraction) completely free of CORS!
 */
object UnifiedAiClient {

    private val AI_API_HOST_MARKERS = listOf(
        "generativelanguage.googleapis.com",
        "translate.google.com/translate_tts",
        "api.openai.com",
        "api.anthropic.com",
        "api.groq.com",
        "openrouter.ai",
        "api.deepseek.com",
        "api.x.ai",
        "api.mistral.ai",
        "api.perplexity.ai",
        "api.together.xyz",
        "api.fireworks.ai",
        "models.inference.ai.azure.com",
        "dashscope.aliyuncs.com",
        "dashscope-intl.aliyuncs.com",
        "open.bigmodel.cn",
        "api.siliconflow.cn",
        "api.cohere.ai"
    )

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build()

    fun isAiProviderApiUrl(url: String): Boolean {
        val lower = url.lowercase()
        return AI_API_HOST_MARKERS.any { lower.contains(it) }
    }

    suspend fun checkOpenRouterQuota(apiKey: String): ProviderQuotaInfo = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder()
                .url("https://openrouter.ai/api/v1/auth/key")
                .header("Authorization", "Bearer ${apiKey.trim()}")
                .build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    return@withContext ProviderQuotaInfo(false, "openrouter", "🔴 Key lỗi (${res.code})", "HTTP ${res.code}")
                }
                val json = JSONObject(res.body?.string() ?: "{}")
                val d = json.optJSONObject("data") ?: json
                val usage = d.optDouble("usage", 0.0)
                val hasLimit = !d.isNull("limit")
                val limit = if (hasLimit) d.optDouble("limit", 0.0) else -1.0
                val rem = if (hasLimit) (limit - usage).coerceAtLeast(0.0) else -1.0
                val isFree = d.optBoolean("is_free_tier", false)
                val remStr = if (hasLimit) "$%.4f".format(rem) else "Không giới hạn"
                ProviderQuotaInfo(
                    ok = true,
                    providerId = "openrouter",
                    statusBadge = if (hasLimit && rem <= 0.0) "⛔ Đã cạn limit" else "🟢 Còn hạn",
                    summary = "Gói: ${if (isFree) "Free" else "Paid"} • Đã dùng: $%.4f • Còn: %s".format(usage, remStr)
                )
            }
        } catch (e: Exception) {
            ProviderQuotaInfo(false, "openrouter", "⚠ Lỗi mạng", e.message ?: "Lỗi OpenRouter")
        }
    }

    suspend fun checkDeepSeekBalance(apiKey: String): ProviderQuotaInfo = withContext(Dispatchers.IO) {
        try {
            val req = Request.Builder()
                .url("https://api.deepseek.com/user/balance")
                .header("Authorization", "Bearer ${apiKey.trim()}")
                .build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    return@withContext ProviderQuotaInfo(false, "deepseek", "🔴 Key lỗi (${res.code})", "HTTP ${res.code}")
                }
                val json = JSONObject(res.body?.string() ?: "{}")
                val avail = json.optBoolean("is_available", false)
                val infos = json.optJSONArray("balance_infos")
                val first = if (infos != null && infos.length() > 0) infos.optJSONObject(0) else null
                val bal = first?.optString("total_balance", "0.00") ?: "0.00"
                val cur = first?.optString("currency", "USD") ?: "USD"
                ProviderQuotaInfo(
                    ok = true,
                    providerId = "deepseek",
                    statusBadge = if (avail) "🟢 Còn số dư" else "⛔ Hết số dư",
                    summary = "Số dư: $bal $cur (${if (avail) "Còn hiệu lực" else "Đã cạn"})"
                )
            }
        } catch (e: Exception) {
            ProviderQuotaInfo(false, "deepseek", "⚠ Lỗi mạng", e.message ?: "Lỗi DeepSeek")
        }
    }

    suspend fun checkProxyBilling(baseUrl: String, apiKey: String): ProviderQuotaInfo = withContext(Dispatchers.IO) {
        val root = baseUrl.trim().trimEnd('/').removeSuffix("/v1")
        try {
            val req = Request.Builder()
                .url("$root/v1/dashboard/billing/credit_grants")
                .header("Authorization", "Bearer ${apiKey.trim()}")
                .build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    return@withContext ProviderQuotaInfo(false, "custom", "ℹ Proxy không mở API số dư", "HTTP ${res.code}")
                }
                val json = JSONObject(res.body?.string() ?: "{}")
                val avail = json.optDouble("total_available", -1.0)
                val used = json.optDouble("total_used", 0.0)
                if (avail >= 0.0) {
                    ProviderQuotaInfo(
                        ok = true,
                        providerId = "custom",
                        statusBadge = if (avail > 0) "🟢 Còn số dư Proxy" else "⛔ Hết số dư Proxy",
                        summary = "Số dư: $%.4f • Đã dùng: $%.4f".format(avail, used)
                    )
                } else {
                    ProviderQuotaInfo(false, "custom", "ℹ Proxy không trả số dư", "Định dạng khác")
                }
            }
        } catch (e: Exception) {
            ProviderQuotaInfo(false, "custom", "⚠ Lỗi kết nối Proxy", e.message ?: "Lỗi Proxy")
        }
    }
}
