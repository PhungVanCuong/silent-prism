/**
 * Unified 3-Adapter Multi-Provider AI Engine (`aiProviderEngine.js`):
 *   1. `GeminiAdapter`           -> Google Gemini v1beta (`gemini-client.js`)
 *   2. `OpenAICompatibleAdapter` -> ChatGPT, Groq, OpenRouter, GitHub Models, Mistral, Qwen,
 *                                   Together, DeepSeek, Grok, Perplexity, Fireworks, Custom (Ollama/LM Studio)
 *   3. `AnthropicClaudeAdapter`  -> Claude 3.5 Haiku / Sonnet 4 / 3.7 Sonnet (`x-api-key`, `anthropic-version`)
 *
 * Also implements:
 *   - Unified SSE Streaming NDJSON bubble output across ALL 3 adapters!
 *   - Hybrid 2-Step Translation for text-only providers (DeepSeek / Perplexity):
 *       Step 1: Vision Helper OCR (`[box_2d, o, l, k, d, s]`)
 *       Step 2: DeepSeek / Perplexity translates dialogue with literary/context perfection!
 *   - Cross-Provider 0ms Failover (`executeAcrossProviders`) when active provider hits daily quota!
 *   - Dynamic `fetchProviderModels` + `checkProviderKeyQuota` (`OpenRouter`, `DeepSeek`, headers)
 */

import { getProviderById, DEFAULT_FALLBACK_ORDER, autoDetectKeyProvider } from "./aiProvidersRegistry.js";
import {
  buildComicStreamPrompt,
  validateImagePayload,
  streamComicImageWithPool,
  translateComicImageWithPool,
  fetchAvailableModels,
  testGeminiApiKey
} from "./gemini-client.js";
import { IncrementalNdjsonParser } from "./stream-parser.js";
import { parseJsonLenient, normalizeVisionBlocks } from "./json-parser.js";
import { classifyGeminiError, ERROR_CODES } from "./errorDiagnostics.js";
import {
  parseRateLimitHeaders,
  checkOpenRouterQuota,
  checkDeepSeekBalance,
  checkProxyBilling
} from "./aiUsageTracker.js";

function estimateTokensFromChars(chars) {
  return Math.max(1, Math.round(Number(chars || 0) / 3.8));
}

function buildOcrOnlyPrompt({ sourceLang = "auto", includeSfx = true }) {
  return [
    `Quét toàn bộ khung chữ trong ảnh từ trên xuống dưới (KHÔNG dịch, chỉ trích xuất chính xác chữ gốc). Ngôn ngữ nguồn: ${sourceLang}.`,
    includeSfx ? "Bao gồm cả SFX ngắn." : "Bỏ qua SFX nền.",
    `Nếu ảnh KHÔNG có chữ, chỉ trả đúng 1 từ: NONE`,
    `Nếu có chữ, xuất NDJSON thuần (MỖI Ô 1 DÒNG JSON, KHÔNG [...], KHÔNG \`\`\`):`,
    `{"b":[ymin,xmin,ymax,xmax],"o":"Original text","l":"zh-CN","k":"s","d":0,"s":2}`,
    `- b: [ymin,xmin,ymax,xmax] nguyên 0..1000 bao trọn khối chữ gốc.`,
    `- o: nguyên văn chữ gốc; l: mã ngôn ngữ ISO; k: "s"|"th"|"n"|"f"; d: 0(nền sáng)|1(nền tối); s: 1..4.`
  ].join("\n");
}

function buildStep2TranslatePrompt(ocrBlocks, params) {
  const numbered = ocrBlocks.map((b, i) => `${i}: ${b.original || b.translated}`).join("\n");
  return [
    `Bạn là biên dịch viên truyện tranh chuyên nghiệp. Dịch danh sách câu thoại sau sang ${params.targetLang || "vi"} tự nhiên, súc tích, đúng ngữ cảnh & xưng hô.`,
    params.contextText ? `Mạch thoại gần nhất:\n${params.contextText}` : "",
    `Trả về NDJSON thuần (MỖI CÂU 1 DÒNG JSON, KHÔNG [...], KHÔNG \`\`\`):`,
    `{"i":0,"t":"Bản dịch tiếng Việt mượt"}`,
    `DANH SÁCH CÂU GỐC:\n${numbered}`
  ]
    .filter(Boolean)
    .join("\n");
}

async function readErrorResponse(res, providerId) {
  const rawBody = await res.text().catch(() => "");
  let msg = `HTTP ${res.status}`;
  try {
    const parsed = JSON.parse(rawBody);
    msg = `HTTP ${res.status}: ${parsed?.error?.message || parsed?.message || rawBody}`;
  } catch {
    if (rawBody) msg = `HTTP ${res.status}: ${rawBody}`;
  }
  const err = new Error(msg);
  err.status = res.status;
  err.rawBody = rawBody;
  err.providerId = providerId;
  err.diagnostics = classifyGeminiError(err, { model: providerId });
  return err;
}

// ============================================================================
// ADAPTER 2: OpenAI-Compatible SSE Streaming & Non-Streaming
// (ChatGPT, Groq, OpenRouter, GitHub Models, Mistral, Qwen, Together,
//  DeepSeek, Grok, Perplexity, Fireworks, Custom/Ollama)
// ============================================================================
export async function callOpenAICompatibleStream({
  providerId = "openai",
  baseUrl,
  apiKey,
  model,
  messages,
  includeSfx = true,
  temperature = 0.2,
  maxTokens = 2048,
  signal = null,
  fetchImpl = fetch,
  onBubble = null,
  onUsage = null
}) {
  const provider = getProviderById(providerId);
  const root = String(baseUrl || provider.baseUrl).replace(/\/+$/, "");
  const endpoint = `${root}/chat/completions`;

  const headers = {
    "Content-Type": "application/json",
    Accept: "text/event-stream"
  };
  if (apiKey) headers.Authorization = `Bearer ${String(apiKey).trim()}`;
  if (providerId === "openrouter") {
    headers["HTTP-Referer"] = "https://github.com/PhungVanCuong/silent-prism";
    headers["X-Title"] = "Wipe Gemini Reader";
  }

  const bodyObj = {
    model: model || provider.defaultModel,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: true
  };
  if (["openai", "groq", "openrouter", "deepseek", "qwen", "together", "fireworks"].includes(providerId)) {
    bodyObj.stream_options = { include_usage: true };
  }

  const res = await fetchImpl(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(bodyObj),
    signal
  });

  const quotaSnapshot = parseRateLimitHeaders(res.headers, providerId);
  if (!res.ok) {
    const err = await readErrorResponse(res, providerId);
    err.quotaSnapshot = quotaSnapshot;
    throw err;
  }

  const parser = new IncrementalNdjsonParser({ includeSfx, onBubble });
  let fullText = "";
  let usageInfo = null;

  const processEventBlock = (block) => {
    const lines = block.split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const dataStr = trimmed.slice(5).trim();
      if (!dataStr || dataStr === "[DONE]") continue;
      try {
        const obj = JSON.parse(dataStr);
        if (obj.usage) {
          usageInfo = {
            inputTokens: Number(obj.usage.prompt_tokens) || 0,
            outputTokens: Number(obj.usage.completion_tokens) || 0
          };
        }
        const delta = obj?.choices?.[0]?.delta?.content ?? obj?.choices?.[0]?.message?.content ?? "";
        if (delta) {
          fullText += delta;
          parser.pushText(delta);
        }
      } catch {
        // tolerate partial SSE line
      }
    }
  };

  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let sseBuf = "";
    try {
      let readGuard = 0;
      while (++readGuard < 10000) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuf += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
        if (sseBuf.length > 512 * 1024) {
          sseBuf = sseBuf.slice(-512 * 1024);
        }
        let idx;
        let guard = 0;
        while ((idx = sseBuf.indexOf("\n\n")) !== -1 && ++guard < 2000) {
          processEventBlock(sseBuf.slice(0, idx));
          sseBuf = sseBuf.slice(idx + 2);
        }
      }
      sseBuf += decoder.decode().replace(/\r\n/g, "\n");
      if (sseBuf.trim()) processEventBlock(sseBuf);
    } finally {
      reader.releaseLock?.();
    }
  } else {
    const raw = await res.text();
    if (raw.includes("data:")) {
      for (const blk of raw.replace(/\r\n/g, "\n").split("\n\n")) processEventBlock(blk);
    } else {
      try {
        const parsed = JSON.parse(raw);
        const content = parsed?.choices?.[0]?.message?.content || "";
        fullText = content;
        parser.pushText(content);
        if (parsed?.usage) {
          usageInfo = {
            inputTokens: Number(parsed.usage.prompt_tokens) || 0,
            outputTokens: Number(parsed.usage.completion_tokens) || 0
          };
        }
      } catch {
        fullText = raw;
        parser.pushText(raw);
      }
    }
  }

  parser.flush();
  const finalUsage = usageInfo || {
    inputTokens: 600,
    outputTokens: estimateTokensFromChars(fullText.length)
  };
  onUsage?.({ ...finalUsage, quotaSnapshot });

  const bubbles = parser.bubbles;
  bubbles.noText = /^\s*NONE\s*$/i.test(fullText.trim()) || bubbles.length === 0;
  bubbles.rawText = fullText;
  bubbles.usage = finalUsage;
  bubbles.quotaSnapshot = quotaSnapshot;
  return bubbles;
}

// ============================================================================
// ADAPTER 3: Anthropic Claude SSE Streaming (`x-api-key`, `anthropic-version`)
// ============================================================================
export async function callAnthropicClaudeStream({
  baseUrl = "https://api.anthropic.com/v1",
  apiKey,
  model = "claude-3-5-haiku-latest",
  base64Data = null,
  mimeType = "image/jpeg",
  prompt,
  includeSfx = true,
  temperature = 0.2,
  maxTokens = 2048,
  signal = null,
  fetchImpl = fetch,
  onBubble = null,
  onUsage = null
}) {
  const root = String(baseUrl || "https://api.anthropic.com/v1").replace(/\/+$/, "");
  const endpoint = `${root}/messages`;

  const content = [];
  if (base64Data) {
    content.push({
      type: "image",
      source: {
        type: "base64",
        media_type: mimeType || "image/jpeg",
        data: base64Data
      }
    });
  }
  content.push({ type: "text", text: prompt });

  const res = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      "x-api-key": String(apiKey || "").trim(),
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature,
      stream: true,
      messages: [{ role: "user", content }]
    }),
    signal
  });

  const quotaSnapshot = parseRateLimitHeaders(res.headers, "anthropic");
  if (!res.ok) {
    const err = await readErrorResponse(res, "anthropic");
    err.quotaSnapshot = quotaSnapshot;
    throw err;
  }

  const parser = new IncrementalNdjsonParser({ includeSfx, onBubble });
  let fullText = "";
  let inTok = 0;
  let outTok = 0;

  const processBlock = (block) => {
    for (const line of block.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const dataStr = trimmed.slice(5).trim();
      if (!dataStr) continue;
      try {
        const obj = JSON.parse(dataStr);
        if (obj.type === "message_start" && obj.message?.usage) {
          inTok = Number(obj.message.usage.input_tokens) || inTok;
        } else if (obj.type === "message_delta" && obj.usage) {
          outTok = Number(obj.usage.output_tokens) || outTok;
        } else if (obj.type === "content_block_delta" && obj.delta?.text) {
          fullText += obj.delta.text;
          parser.pushText(obj.delta.text);
        }
      } catch {
        // tolerate partial frame
      }
    }
  };

  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buf = "";
    try {
      let readGuard = 0;
      while (++readGuard < 10000) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
        if (buf.length > 512 * 1024) {
          buf = buf.slice(-512 * 1024);
        }
        let idx;
        let guard = 0;
        while ((idx = buf.indexOf("\n\n")) !== -1 && ++guard < 2000) {
          processBlock(buf.slice(0, idx));
          buf = buf.slice(idx + 2);
        }
      }
      buf += decoder.decode().replace(/\r\n/g, "\n");
      if (buf.trim()) processBlock(buf);
    } finally {
      reader.releaseLock?.();
    }
  } else {
    const raw = await res.text();
    for (const blk of raw.replace(/\r\n/g, "\n").split("\n\n")) processBlock(blk);
  }

  parser.flush();
  const finalUsage = {
    inputTokens: inTok || 700,
    outputTokens: outTok || estimateTokensFromChars(fullText.length)
  };
  onUsage?.({ ...finalUsage, quotaSnapshot });

  const bubbles = parser.bubbles;
  bubbles.noText = /^\s*NONE\s*$/i.test(fullText.trim()) || bubbles.length === 0;
  bubbles.rawText = fullText;
  bubbles.usage = finalUsage;
  bubbles.quotaSnapshot = quotaSnapshot;
  return bubbles;
}

// ============================================================================
// Hybrid 2-Step Engine (Vision OCR Helper -> DeepSeek / Perplexity Text)
// ============================================================================
export async function runHybridTwoStepComic({
  textProviderId,
  textApiKey,
  textModel,
  textBaseUrl,
  visionHelperProviderId = "gemini",
  visionHelperApiKey = "",
  visionHelperModel = "",
  visionHelperPool = null,
  params,
  fetchImpl = fetch,
  onBubble = null,
  onUsage = null
}) {
  const validated = validateImagePayload({
    base64Data: params.base64Data,
    mimeType: params.mimeType,
    width: params.width ?? null,
    height: params.height ?? null
  });

  // Step 1: OCR boxes + original text via Vision helper provider (Gemini / Groq / OpenRouter)
  const ocrPrompt = buildOcrOnlyPrompt({
    sourceLang: params.sourceLang,
    includeSfx: params.includeSfx !== false
  });
  let ocrBlocks = [];

  const helper = getProviderById(visionHelperProviderId);
  if (helper.adapter === "gemini") {
    if (!visionHelperPool && !visionHelperApiKey) {
      throw Object.assign(
        new Error("Chế độ Dịch 2 bước (DeepSeek/Perplexity) cần ít nhất 1 API Key Vision phụ trợ (Gemini/Groq/OpenRouter)."),
        { code: ERROR_CODES.AUTH_KEY_INVALID }
      );
    }
    const pool = visionHelperPool || {
      execute: (fn) => fn(visionHelperApiKey, { model: visionHelperModel || helper.defaultModel }),
      acquire: () => ({ key: visionHelperApiKey })
    };
    ocrBlocks = await translateComicImageWithPool(pool, {
      ...params,
      model: visionHelperModel || helper.defaultModel,
      fetchImpl
    });
  } else {
    const messages = [
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: `data:${validated.mimeType};base64,${validated.cleanBase64}` } },
          { type: "text", text: ocrPrompt }
        ]
      }
    ];
    ocrBlocks = await callOpenAICompatibleStream({
      providerId: helper.id,
      baseUrl: helper.baseUrl,
      apiKey: visionHelperApiKey,
      model: visionHelperModel || helper.defaultModel,
      messages,
      includeSfx: params.includeSfx !== false,
      signal: params.signal,
      fetchImpl
    });
  }

  if (!ocrBlocks || ocrBlocks.length === 0) {
    const empty = [];
    empty.noText = true;
    return empty;
  }

  // Step 2: Translate OCR dialogue smoothly via DeepSeek / Perplexity text model
  const step2Prompt = buildStep2TranslatePrompt(ocrBlocks, params);
  const translatedByIdx = new Map();
  let step2Raw = "";

  const textRes = await callOpenAICompatibleStream({
    providerId: textProviderId,
    baseUrl: textBaseUrl,
    apiKey: textApiKey,
    model: textModel,
    messages: [{ role: "user", content: step2Prompt }],
    includeSfx: true,
    signal: params.signal,
    fetchImpl,
    onUsage
  });

  step2Raw = textRes.rawText || "";
  // Parse `{"i":0,"t":"..."}` lines from step 2 output
  const lines = step2Raw.split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/\{[\s\S]*\}/);
    if (!m) continue;
    try {
      const obj = JSON.parse(m[0]);
      if (Number.isInteger(obj.i) && typeof obj.t === "string" && obj.t.trim()) {
        translatedByIdx.set(obj.i, obj.t.trim());
      }
    } catch {
      // skip malformed line
    }
  }
  if (translatedByIdx.size === 0) {
    const fallbackArr = parseJsonLenient(step2Raw, []);
    if (Array.isArray(fallbackArr)) {
      fallbackArr.forEach((item, idx) => {
        const text = typeof item === "string" ? item : item?.t || item?.translated;
        if (text) translatedByIdx.set(Number.isInteger(item?.i) ? item.i : idx, String(text).trim());
      });
    }
  }

  const finalBlocks = ocrBlocks.map((b, idx) => {
    const merged = {
      ...b,
      translated: translatedByIdx.get(idx) || b.translated || b.original
    };
    onBubble?.(merged);
    return merged;
  });
  finalBlocks.usage = textRes.usage;
  finalBlocks.quotaSnapshot = textRes.quotaSnapshot;
  finalBlocks.usedHybridTwoStep = true;
  return finalBlocks;
}

// ============================================================================
// Unified Multi-Provider Dispatcher + Cross-Provider 0ms Failover
// ============================================================================
export async function streamComicWithProvider({
  providerId = "gemini",
  providerConfig = {},
  keyPool = null,
  visionHelper = null,
  params,
  fetchImpl = fetch,
  onBubble = null,
  onUsage = null,
  onWaitingForKey = null,
  onModelAutoSwitched = null
}) {
  const provider = getProviderById(providerId);
  const model = providerConfig.model || provider.defaultModel;
  const keys = (providerConfig.apiKeys || []).map((k) => String(k || "").trim()).filter(Boolean);

  if (provider.adapter === "gemini") {
    const blocks = await streamComicImageWithPool(keyPool, {
      ...params,
      model,
      fetchImpl,
      onBubble,
      onWaitingForKey,
      onModelAutoSwitched
    });
    const outChars = (blocks || []).reduce((acc, b) => acc + String(b?.translated || "").length, 0);
    onUsage?.({
      providerId: "gemini",
      modelId: model,
      apiKey: keys[0] || "",
      inputTokens: 900,
      outputTokens: estimateTokensFromChars(outChars + 80),
      imagesCount: 1
    });
    return blocks;
  }

  if (keys.length === 0 && provider.id !== "custom") {
    const err = new Error(`Chưa nhập API Key cho nền tảng ${provider.name}.`);
    err.code = ERROR_CODES.AUTH_KEY_INVALID;
    err.providerId = provider.id;
    throw err;
  }

  const activeKey = keys[0] || "";
  const validated = validateImagePayload({
    base64Data: params.base64Data,
    mimeType: params.mimeType,
    width: params.width ?? null,
    height: params.height ?? null
  });

  if (provider.hybridTwoStep) {
    return runHybridTwoStepComic({
      textProviderId: provider.id,
      textApiKey: activeKey,
      textModel: model,
      textBaseUrl: providerConfig.baseUrl || provider.baseUrl,
      visionHelperProviderId: visionHelper?.providerId || "gemini",
      visionHelperApiKey: visionHelper?.apiKey || "",
      visionHelperModel: visionHelper?.model || "",
      visionHelperPool: visionHelper?.keyPool || null,
      params,
      fetchImpl,
      onBubble,
      onUsage: (u) => onUsage?.({ providerId: provider.id, modelId: model, apiKey: activeKey, imagesCount: 1, ...u })
    });
  }

  const prompt = buildComicStreamPrompt(params);

  // Rotate through all keys configured for this provider on 429 / 401
  let lastErr = null;
  const keyRing = keys.length > 0 ? keys : [""];
  for (let idx = 0; idx < keyRing.length; idx++) {
    const apiKey = keyRing[idx];
    try {
      if (provider.adapter === "anthropic") {
        return await callAnthropicClaudeStream({
          baseUrl: providerConfig.baseUrl || provider.baseUrl,
          apiKey,
          model,
          base64Data: validated.cleanBase64,
          mimeType: validated.mimeType,
          prompt,
          includeSfx: params.includeSfx !== false,
          signal: params.signal,
          fetchImpl,
          onBubble,
          onUsage: (u) => onUsage?.({ providerId: provider.id, modelId: model, apiKey, imagesCount: 1, ...u })
        });
      }

      const messages = [
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: `data:${validated.mimeType};base64,${validated.cleanBase64}` } },
            { type: "text", text: prompt }
          ]
        }
      ];
      return await callOpenAICompatibleStream({
        providerId: provider.id,
        baseUrl: providerConfig.baseUrl || provider.baseUrl,
        apiKey,
        model,
        messages,
        includeSfx: params.includeSfx !== false,
        signal: params.signal,
        fetchImpl,
        onBubble,
        onUsage: (u) => onUsage?.({ providerId: provider.id, modelId: model, apiKey, imagesCount: 1, ...u })
      });
    } catch (err) {
      lastErr = err;
      const st = Number(err?.status) || 0;
      if ((st === 429 || st === 401 || st === 403 || st === 503) && idx < keyRing.length - 1) {
        continue; // 0ms hot-swap to next key in this provider!
      }
      throw err;
    }
  }
  throw lastErr || new Error(`Lỗi gọi ${provider.name}`);
}

/**
 * Cross-Provider 0ms Failover:
 * Tries the primary provider first; if it hits QUOTA_DAILY_EXHAUSTED / AUTH_KEY_INVALID / 429 exhausted
 * and `enableCrossProviderFallback` is true, immediately fails over at 0ms to the next configured provider!
 */
export async function executeAcrossProviders({
  primaryProviderId = "gemini",
  providerConfigs = {},
  fallbackOrder = DEFAULT_FALLBACK_ORDER,
  enableCrossProviderFallback = true,
  runForProvider
}) {
  const candidates = [primaryProviderId];
  if (enableCrossProviderFallback) {
    for (const id of fallbackOrder) {
      if (id === primaryProviderId) continue;
      const cfg = providerConfigs?.[id];
      const hasKeys = Boolean(cfg && Array.isArray(cfg.apiKeys) && cfg.apiKeys.some((k) => String(k || "").trim()));
      if (hasKeys || (id === "custom" && cfg?.baseUrl)) {
        candidates.push(id);
      }
    }
  }

  let lastErr = null;
  for (let i = 0; i < candidates.length; i++) {
    const pid = candidates[i];
    try {
      const result = await runForProvider(pid);
      if (result && typeof result === "object") {
        result.usedProviderId = pid;
        result.failedOverFrom = i > 0 ? primaryProviderId : null;
      }
      return result;
    } catch (err) {
      lastErr = err;
      if (err?.name === "AbortError") throw err;
      const code = err?.code || err?.diagnostics?.code || "";
      const st = Number(err?.status) || 0;
      const canFailover =
        code === ERROR_CODES.QUOTA_DAILY_EXHAUSTED ||
        code === ERROR_CODES.TOKEN_LIMIT_EXCEEDED ||
        code === ERROR_CODES.RATE_LIMIT_RPM ||
        code === ERROR_CODES.AUTH_KEY_INVALID ||
        code === ERROR_CODES.SERVICE_UNAVAILABLE ||
        st === 429 ||
        st === 401 ||
        st === 403 ||
        st === 503 ||
        Boolean(err?.fatalExhausted);

      if (canFailover && i < candidates.length - 1) {
        continue; // 0ms cross-provider swap!
      }
      throw err;
    }
  }
  throw lastErr || new Error("Tất cả nền tảng AI đã hết hạn mức hoặc gặp lỗi.");
}

/**
 * Dynamic Model Loader across ALL 14+ providers (`GET /models`).
 */
export async function fetchProviderModels({ providerId = "gemini", apiKey = "", baseUrl = "", fetchImpl = fetch }) {
  const provider = getProviderById(providerId);
  if (provider.adapter === "gemini") {
    return fetchAvailableModels({ apiKey, fetchImpl });
  }
  if (provider.adapter === "anthropic") {
    return provider.models.map((m) => ({
      id: m.id,
      displayName: m.label,
      free: m.free,
      vision: m.vision
    }));
  }

  const root = String(baseUrl || provider.baseUrl).replace(/\/+$/, "");
  const headers = {};
  if (apiKey) headers.Authorization = `Bearer ${String(apiKey).trim()}`;
  const res = await fetchImpl(`${root}/models`, { method: "GET", headers });
  if (!res.ok) throw await readErrorResponse(res, providerId);
  const json = await res.json();
  const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
  if (list.length === 0) return provider.models.map((m) => ({ id: m.id, displayName: m.label, free: m.free, vision: m.vision }));

  return list.slice(0, 120).map((m) => {
    const id = String(m.id || m.name || "").trim();
    const isFree =
      provider.pricingTier === "free" ||
      id.endsWith(":free") ||
      /free/i.test(id) ||
      Number(m?.pricing?.prompt) === 0;
    const isVision =
      provider.supportsVision &&
      (/vision|vl|4o|4\.1|gemini|pixtral|llama-4|claude|grok-2-vision|sonar/i.test(id) ||
        String(m?.architecture?.modality || "").includes("image"));
    return {
      id,
      displayName: `${id} (${isFree ? "🆓 Free" : "💳 Paid"} · ${isVision ? "👁 Vision" : "📝 Text"})`,
      free: isFree,
      vision: isVision
    };
  });
}

/**
 * Unified Live Quota & Key Test across ALL 14+ providers.
 */
export async function checkProviderKeyQuota({
  providerId = "gemini",
  apiKey = "",
  model = "",
  baseUrl = "",
  fetchImpl = fetch
}) {
  const provider = getProviderById(providerId);
  if (providerId === "openrouter") {
    return checkOpenRouterQuota(apiKey, { fetchImpl });
  }
  if (providerId === "deepseek") {
    return checkDeepSeekBalance(apiKey, { fetchImpl });
  }
  if (provider.adapter === "gemini") {
    const r = await testGeminiApiKey({ apiKey, model: model || provider.defaultModel, fetchImpl });
    return {
      ok: r.ok,
      type: "gemini",
      latencyMs: r.latencyMs,
      model: r.model,
      statusBadge: r.ok ? "🟢 Còn hạn & hoạt động" : r.status === 429 ? "🟡 Chạm giới hạn RPM/RPD" : "🔴 Key lỗi / hết hạn",
      summary: r.ok ? `Hoạt động tốt (${r.latencyMs}ms • ${r.model})` : r.error,
      error: r.ok ? "" : r.error
    };
  }

  // Test lightweight completion to read live rate-limit headers
  const t0 = Date.now();
  try {
    let quotaSnapshot = null;
    if (provider.adapter === "anthropic") {
      await callAnthropicClaudeStream({
        baseUrl: baseUrl || provider.baseUrl,
        apiKey,
        model: model || provider.defaultModel,
        prompt: 'Reply only "OK".',
        maxTokens: 16,
        fetchImpl,
        onUsage: (u) => { quotaSnapshot = u.quotaSnapshot; }
      });
    } else {
      await callOpenAICompatibleStream({
        providerId,
        baseUrl: baseUrl || provider.baseUrl,
        apiKey,
        model: model || provider.defaultModel,
        messages: [{ role: "user", content: 'Reply only "OK".' }],
        maxTokens: 16,
        fetchImpl,
        onUsage: (u) => { quotaSnapshot = u.quotaSnapshot; }
      });
    }
    const latencyMs = Date.now() - t0;
    return {
      ok: true,
      type: "headers",
      latencyMs,
      quotaSnapshot,
      statusBadge: "🟢 Còn hạn & hoạt động",
      summary: quotaSnapshot?.summary ? `${quotaSnapshot.summary} (${latencyMs}ms)` : `Hoạt động tốt (${latencyMs}ms)`
    };
  } catch (err) {
    const st = Number(err?.status) || 0;
    return {
      ok: false,
      status: st,
      quotaSnapshot: err?.quotaSnapshot || null,
      statusBadge:
        st === 401 || st === 403
          ? "🔴 Key sai / bị thu hồi"
          : st === 429
            ? "🟡 Chạm giới hạn RPM / Quota"
            : "⚠ Lỗi kết nối",
      summary: err?.message || "Lỗi kiểm tra Key",
      error: err?.message || "Lỗi kiểm tra Key"
    };
  }
}

/**
 * Universal Key Inspector & Live Deep Probe (`probeUniversalApiKey`):
 * Accepts ANY API Key (Gemini `AQ.`/`AIza`, Groq `gsk_`, OpenRouter `sk-or-v1-`,
 * Claude `sk-ant-`, Grok `xai-`, Perplexity `pplx-`, GitHub `ghp_`, ChatGPT / DeepSeek /
 * Qwen / SiliconFlow `sk-...`, Zhipu GLM, Cohere, Ollama, OR Third-Party Bought Proxy Keys!):
 *  1. Auto-detects provider from prefix + optional `baseUrl`
 *  2. Resolves ambiguous `sk-` keys automatically by probing candidate endpoints
 *  3. Fetches dynamic model list + live quota/balance (OpenRouter, DeepSeek, OneAPI/NewAPI proxy, headers)
 *  4. Returns unified Inspector card ready for 1-click "➕ Thêm vào Pool chạy song song"
 */
export async function probeUniversalApiKey({
  apiKey = "",
  providerId = "auto",
  baseUrl = "",
  model = "",
  fetchImpl = fetch
}) {
  const cleanKey = String(apiKey || "").trim();
  const cleanBase = String(baseUrl || "").trim();
  const detected = autoDetectKeyProvider(cleanKey, cleanBase);
  const explicitProvider =
    providerId && providerId !== "auto" ? String(providerId).toLowerCase() : null;

  const tryList = explicitProvider
    ? [explicitProvider]
    : detected.ambiguousCandidates?.length > 0 && !cleanBase
      ? [detected.providerId, ...detected.ambiguousCandidates.filter((c) => c !== detected.providerId)]
      : [detected.providerId];

  const t0 = Date.now();
  let lastFail = null;

  for (const candId of tryList) {
    const provider = getProviderById(candId);
    const effBase = cleanBase || provider.baseUrl;
    const effModel = String(model || "").trim() || provider.defaultModel;

    // Step A: Try dynamic models + live quota/balance probe
    let models = [];
    try {
      models = await fetchProviderModels({
        providerId: provider.id,
        apiKey: cleanKey,
        baseUrl: effBase,
        fetchImpl
      });
    } catch {
      models = provider.models.map((m) => ({ id: m.id, displayName: m.label, free: m.free, vision: m.vision }));
    }

    // Pick best recommended Vision model when available
    const recommendedModel =
      String(model || "").trim() ||
      (provider.supportsVision
        ? models.find((m) => m.vision && m.free)?.id ||
          models.find((m) => m.vision)?.id ||
          provider.defaultModel
        : provider.defaultModel);

    // Check proxy billing if custom baseUrl is given
    let proxyBilling = null;
    if (cleanBase && provider.adapter === "openai") {
      proxyBilling = await checkProxyBilling(effBase, cleanKey, { fetchImpl }).catch(() => null);
    }

    const quotaRes = await checkProviderKeyQuota({
      providerId: provider.id,
      apiKey: cleanKey,
      model: recommendedModel,
      baseUrl: effBase,
      fetchImpl
    });

    if (quotaRes.ok || quotaRes.status === 429) {
      const latencyMs = quotaRes.latencyMs || Date.now() - t0;
      const mergedSummary = proxyBilling?.summary
        ? `${proxyBilling.summary} · ${quotaRes.summary}`
        : quotaRes.summary;
      return {
        ok: Boolean(quotaRes.ok),
        rateLimited: quotaRes.status === 429,
        detectedProviderId: provider.id,
        providerName: provider.name,
        shortName: provider.shortName,
        detectionReason: explicitProvider ? `Đã chọn thủ công (${provider.shortName})` : detected.reason,
        pricingTier: provider.pricingTier,
        pricingBadge: provider.pricingBadge,
        supportsVision: provider.supportsVision,
        hybridTwoStep: provider.hybridTwoStep,
        latencyMs,
        statusBadge: quotaRes.statusBadge,
        summary: mergedSummary,
        quotaInfo: proxyBilling || quotaRes.quotaSnapshot || quotaRes,
        models,
        recommendedModel,
        baseUrl: effBase,
        keyUrl: provider.keyUrl,
        usageUrl: provider.usageUrl
      };
    }

    lastFail = {
      ok: false,
      detectedProviderId: provider.id,
      providerName: provider.name,
      shortName: provider.shortName,
      detectionReason: detected.reason,
      pricingTier: provider.pricingTier,
      pricingBadge: provider.pricingBadge,
      supportsVision: provider.supportsVision,
      hybridTwoStep: provider.hybridTwoStep,
      latencyMs: Date.now() - t0,
      status: quotaRes.status || 0,
      statusBadge: quotaRes.statusBadge || "🔴 Key lỗi / hết hạn",
      summary: quotaRes.summary || quotaRes.error || "Không xác thực được Key",
      error: quotaRes.error || quotaRes.summary,
      models,
      recommendedModel,
      baseUrl: effBase,
      keyUrl: provider.keyUrl,
      usageUrl: provider.usageUrl
    };

    // Only continue probing other ambiguous candidates on auth errors (401/403/404)
    if (quotaRes.status !== 401 && quotaRes.status !== 403 && quotaRes.status !== 404) {
      break;
    }
  }

  return (
    lastFail || {
      ok: false,
      detectedProviderId: detected.providerId,
      statusBadge: "🔴 Kiểm tra thất bại",
      summary: "Không thể xác thực API Key.",
      error: "Không thể xác thực API Key."
    }
  );
}

/**
 * Dispatches a single comic image/slice using a specific Universal Key entry
 * (supporting Gemini, OpenAI-Compatible, Anthropic Claude, Custom Proxy, and Hybrid 2-Step
 * automatically borrowing ANY idle Vision key in `universalPool`!).
 */
export async function streamComicWithKeyEntry(
  keyEntry,
  {
    universalPool = null,
    geminiKeyPool = null,
    params,
    fetchImpl = fetch,
    onBubble = null,
    onUsage = null,
    onWaitingForKey = null,
    onModelAutoSwitched = null
  }
) {
  const provider = getProviderById(keyEntry.providerId);
  const model = keyEntry.model || provider.defaultModel;
  const baseUrl = keyEntry.baseUrl || provider.baseUrl;

  if (provider.adapter === "gemini") {
    const singleKeyPool = {
      execute: (fn) => fn(keyEntry.apiKey, { model }),
      executeMatrix: (fn, opts) => fn(keyEntry.apiKey, { model: opts?.primaryModel || model }),
      acquire: () => ({ key: keyEntry.apiKey })
    };
    const blocks = await streamComicImageWithPool(singleKeyPool, {
      ...params,
      model,
      fetchImpl,
      onBubble,
      onWaitingForKey,
      onModelAutoSwitched
    });
    const outChars = (blocks || []).reduce((acc, b) => acc + String(b?.translated || "").length, 0);
    onUsage?.({
      providerId: "gemini",
      modelId: model,
      apiKey: keyEntry.apiKey,
      inputTokens: 850,
      outputTokens: estimateTokensFromChars(outChars + 60),
      imagesCount: 1
    });
    return blocks;
  }

  const validated = validateImagePayload({
    base64Data: params.base64Data,
    mimeType: params.mimeType,
    width: params.width ?? null,
    height: params.height ?? null
  });

  if (provider.hybridTwoStep) {
    const helperKey = universalPool?.acquireVisionHelperKey?.({ excludeIds: new Set([keyEntry.id]) });
    return runHybridTwoStepComic({
      textProviderId: provider.id,
      textApiKey: keyEntry.apiKey,
      textModel: model,
      textBaseUrl: baseUrl,
      visionHelperProviderId: helperKey?.providerId || "gemini",
      visionHelperApiKey: helperKey?.apiKey || "",
      visionHelperModel: helperKey?.model || "",
      visionHelperPool: helperKey?.providerId === "gemini" ? geminiKeyPool : null,
      params,
      fetchImpl,
      onBubble,
      onUsage: (u) => onUsage?.({ providerId: provider.id, modelId: model, apiKey: keyEntry.apiKey, imagesCount: 1, ...u })
    });
  }

  const prompt = buildComicStreamPrompt(params);
  if (provider.adapter === "anthropic") {
    return callAnthropicClaudeStream({
      baseUrl,
      apiKey: keyEntry.apiKey,
      model,
      base64Data: validated.cleanBase64,
      mimeType: validated.mimeType,
      prompt,
      includeSfx: params.includeSfx !== false,
      signal: params.signal,
      fetchImpl,
      onBubble,
      onUsage: (u) => onUsage?.({ providerId: provider.id, modelId: model, apiKey: keyEntry.apiKey, imagesCount: 1, ...u })
    });
  }

  const messages = [
    {
      role: "user",
      content: [
        { type: "image_url", image_url: { url: `data:${validated.mimeType};base64,${validated.cleanBase64}` } },
        { type: "text", text: prompt }
      ]
    }
  ];
  return callOpenAICompatibleStream({
    providerId: provider.id,
    baseUrl,
    apiKey: keyEntry.apiKey,
    model,
    messages,
    includeSfx: params.includeSfx !== false,
    signal: params.signal,
    fetchImpl,
    onBubble,
    onUsage: (u) => onUsage?.({ providerId: provider.id, modelId: model, apiKey: keyEntry.apiKey, imagesCount: 1, ...u })
  });
}

export { normalizeVisionBlocks };
