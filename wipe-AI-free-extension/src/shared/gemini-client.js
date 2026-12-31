import {
  GEMINI_API_BASE,
  DEFAULT_MODEL,
  DEPRECATED_MODELS,
  stripModelPrefix,
  getLanguageName,
  getComicStyleHint
} from "./constants.js";
import { parseJsonLenient, normalizeVisionBlocks } from "./json-parser.js";
import { parseRetryAfterMs } from "./apiKeyPool.js";
import { classifyGeminiError, ERROR_CODES } from "./errorDiagnostics.js";
import { GeminiSseStreamDecoder } from "./stream-parser.js";

const VALID_IMAGE_MIMES = new Set(["image/jpeg", "image/webp", "image/png"]);
export const NATIVE_IMG_REF_PREFIX = "__NATIVE_IMG_REF__:";

export function stripBase64DataUrlPrefix(value) {
  const s = String(value || "").trim();
  if (s.startsWith(NATIVE_IMG_REF_PREFIX)) return s;
  const idx = s.indexOf(";base64,");
  if (s.startsWith("data:") && idx !== -1) {
    return s.slice(idx + 8).trim();
  }
  return s;
}

export function detectMimeTypeFromBase64(rawBase64, declaredMime = "image/jpeg") {
  const raw = String(rawBase64 || "").trim();
  if (raw.startsWith(NATIVE_IMG_REF_PREFIX)) {
    const decl = String(declaredMime || "image/jpeg").toLowerCase().trim();
    return VALID_IMAGE_MIMES.has(decl) ? decl : "image/jpeg";
  }
  if (raw.startsWith("data:")) {
    const m = raw.match(/^data:(image\/(?:jpeg|jpg|webp|png));base64,/i);
    if (m?.[1]) {
      return m[1].toLowerCase() === "image/jpg" ? "image/jpeg" : m[1].toLowerCase();
    }
  }
  const clean = stripBase64DataUrlPrefix(raw);
  if (clean.startsWith("/9j/")) return "image/jpeg";
  if (clean.startsWith("UklGR")) return "image/webp";
  if (clean.startsWith("iVBOR")) return "image/png";

  const decl = String(declaredMime || "image/jpeg").toLowerCase().trim();
  if (decl === "image/jpg") return "image/jpeg";
  return VALID_IMAGE_MIMES.has(decl) ? decl : "image/jpeg";
}

/**
 * Pre-Flight Image Validation before hitting Gemini Vision API.
 */
export function validateImagePayload({ base64Data, mimeType = "image/jpeg", width = null, height = null }) {
  const cleanBase64 = stripBase64DataUrlPrefix(base64Data);
  if (cleanBase64.startsWith(NATIVE_IMG_REF_PREFIX) && cleanBase64.length > NATIVE_IMG_REF_PREFIX.length) {
    return { cleanBase64, mimeType: detectMimeTypeFromBase64(cleanBase64, mimeType) };
  }
  if (!cleanBase64 || cleanBase64.length < 200) {
    const err = new Error("Dữ liệu ảnh trống hoặc không hợp lệ trước khi gửi lên Gemini (base64 < 200 ký tự).");
    err.code = "INVALID_IMAGE_PAYLOAD";
    throw err;
  }
  if (width !== null && height !== null && (Number(width) < 50 || Number(height) < 50)) {
    const err = new Error(`Kích thước ảnh quá nhỏ (${width}x${height}px < 50x50px).`);
    err.code = "INVALID_IMAGE_PAYLOAD";
    throw err;
  }
  const resolvedMime = detectMimeTypeFromBase64(base64Data, mimeType);
  return { cleanBase64, mimeType: resolvedMime };
}

export function extractSuggestedModelFromError(errorMessage, currentModel = "") {
  const msg = String(errorMessage || "");
  const current = stripModelPrefix(currentModel).toLowerCase();

  const explicitPatterns = [
    /(?:use|switch to|update(?: your code)? to use|try)\s+`?models\/(gemini-[a-z0-9._-]+)`?/i,
    /replaced by\s+`?models\/(gemini-[a-z0-9._-]+)`?/i
  ];
  for (const re of explicitPatterns) {
    const m = msg.match(re);
    if (m?.[1]) {
      const candidate = stripModelPrefix(m[1]);
      if (candidate.toLowerCase() !== current) return candidate;
    }
  }

  const allMatches = msg.matchAll(/models\/(gemini-[a-z0-9._-]+)/gi);
  for (const m of allMatches) {
    const candidate = stripModelPrefix(m[1]);
    if (candidate.toLowerCase() !== current) return candidate;
  }
  return null;
}

function scoreModelPriority(id) {
  const lower = id.toLowerCase();
  let score = 0;
  if (DEPRECATED_MODELS.includes(lower)) score -= 1000;
  if (/embed|imagen|veo|tts|audio|live|aqa|robotics|gemma/.test(lower)) score -= 500;
  if (lower.includes("flash-lite")) score += 300;
  else if (lower.includes("flash")) score += 220;
  else if (lower.includes("pro")) score += 100;

  const ver = lower.match(/gemini-(\d+(?:\.\d+)?)/);
  if (ver) score += parseFloat(ver[1]) * 40;
  if (lower.includes("latest")) score += 15;
  if (lower.includes("exp") || lower.includes("preview")) score -= 20;
  return score;
}

async function fetchWithKeyHeaderOrQuery(url, { apiKey, fetchImpl, init = {} }) {
  const key = String(apiKey || "").trim();
  const baseHeaders = { ...(init.headers || {}), "x-goog-api-key": key };

  let res = await fetchImpl(url, { ...init, headers: baseHeaders });

  if (!res.ok && (res.status === 400 || res.status === 401 || res.status === 403)) {
    const preview = await res.clone().text().catch(() => "");
    if (/api[_\s]?key|unauthenticated|missing.*key|credentials/i.test(preview)) {
      const sep = url.includes("?") ? "&" : "?";
      const fallbackUrl = `${url}${sep}key=${encodeURIComponent(key)}`;
      const fallbackHeaders = { ...(init.headers || {}) };
      delete fallbackHeaders["x-goog-api-key"];
      const retryRes = await fetchImpl(fallbackUrl, { ...init, headers: fallbackHeaders });
      if (retryRes.ok || retryRes.status !== 401) {
        res = retryRes;
      }
    }
  }
  return res;
}

async function parseErrorFromResponse(res) {
  const errText = await res.text().catch(() => "");
  let message = `HTTP ${res.status}`;
  try {
    const parsed = JSON.parse(errText);
    if (parsed?.error?.message) {
      message = `HTTP ${res.status}: ${parsed.error.message}`;
    } else if (errText) {
      message = `HTTP ${res.status}: ${errText}`;
    }
  } catch {
    if (errText) message = `HTTP ${res.status}: ${errText}`;
  }
  const err = new Error(message);
  err.status = res.status;
  err.rawBody = errText;
  err.retryAfterMs = parseRetryAfterMs(res.headers?.get?.("retry-after"));
  return err;
}

export async function fetchAvailableModels({
  apiKey,
  fetchImpl = fetch,
  timeoutMs = 15000
}) {
  const key = String(apiKey || "").trim();
  if (!key) {
    throw Object.assign(
      new Error("Cần nhập API Key từ https://aistudio.google.com/app/api-keys để tải danh sách model."),
      { code: "NO_API_KEYS" }
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("Model list timeout"), timeoutMs);
  try {
    const res = await fetchWithKeyHeaderOrQuery(`${GEMINI_API_BASE}?pageSize=100`, {
      apiKey: key,
      fetchImpl,
      init: { method: "GET", signal: controller.signal }
    });

    if (!res.ok) throw await parseErrorFromResponse(res);

    const data = await res.json();
    const rawModels = Array.isArray(data?.models) ? data.models : [];

    const filtered = rawModels
      .filter((m) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
      .map((m) => ({
        id: stripModelPrefix(m.name),
        displayName: String(m.displayName || stripModelPrefix(m.name)),
        description: String(m.description || "").slice(0, 140),
        inputTokenLimit: Number(m.inputTokenLimit) || 0,
        _score: scoreModelPriority(stripModelPrefix(m.name))
      }))
      .filter((m) => m.id && !/embed|imagen|veo|aqa/i.test(m.id));

    filtered.sort((a, b) => b._score - a._score || a.id.localeCompare(b.id));
    return filtered.map(({ _score, ...rest }) => rest);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Discovers fast Vision-capable Flash models available on the user's API Key
 * ordered for 0ms Key × Model Matrix failover (primary -> flash-lite -> flash).
 */
export async function autoDiscoverFlashModels({
  apiKey,
  primaryModel = DEFAULT_MODEL,
  fetchImpl = fetch,
  timeoutMs = 12000
}) {
  const preferred = stripModelPrefix(primaryModel) || DEFAULT_MODEL;
  try {
    const all = await fetchAvailableModels({ apiKey, fetchImpl, timeoutMs });
    const fastIds = all
      .map((m) => m.id)
      .filter((id) => !DEPRECATED_MODELS.includes(id.toLowerCase()) && /flash/i.test(id));
    const ordered = [];
    if (preferred) ordered.push(preferred);
    for (const id of fastIds) {
      if (!ordered.includes(id)) ordered.push(id);
    }
    return {
      models: all,
      flashChain: ordered.slice(0, 4)
    };
  } catch {
    return {
      models: [],
      flashChain: [preferred]
    };
  }
}

export async function pickFallbackFlashModel({ keyPool, excludeModel, fetchImpl = fetch }) {
  const excluded = stripModelPrefix(excludeModel).toLowerCase();
  const key = keyPool?.acquire?.()?.key;
  if (!key) return null;
  try {
    const models = await fetchAvailableModels({ apiKey: key, fetchImpl });
    const preferred = models.find(
      (m) => m.id.toLowerCase() !== excluded && !DEPRECATED_MODELS.includes(m.id.toLowerCase()) && m.id.toLowerCase().includes("flash")
    );
    if (preferred) return preferred.id;
    const anyOther = models.find(
      (m) => m.id.toLowerCase() !== excluded && !DEPRECATED_MODELS.includes(m.id.toLowerCase())
    );
    return anyOther ? anyOther.id : null;
  } catch {
    return null;
  }
}

export async function executeWithModelFallback({
  initialModel,
  keyPool,
  runWithModel,
  onModelAutoSwitched,
  fetchImpl = fetch
}) {
  const currentModel = stripModelPrefix(initialModel) || DEFAULT_MODEL;
  try {
    return await runWithModel(currentModel);
  } catch (err) {
    if (Number(err?.status) !== 404) throw err;

    let fallbackModel = extractSuggestedModelFromError(err?.message, currentModel);
    if (!fallbackModel && keyPool) {
      fallbackModel = await pickFallbackFlashModel({
        keyPool,
        excludeModel: currentModel,
        fetchImpl
      });
    }

    if (!fallbackModel || fallbackModel.toLowerCase() === currentModel.toLowerCase()) {
      throw err;
    }

    if (typeof onModelAutoSwitched === "function") {
      await onModelAutoSwitched(fallbackModel, currentModel);
    }
    return await runWithModel(fallbackModel);
  }
}

function formatGlossarySection(glossary = []) {
  if (!Array.isArray(glossary) || glossary.length === 0) return "";
  const lines = glossary
    .filter((g) => g?.source && g?.target)
    .slice(0, 60)
    .map((g) => `- "${g.source}" => "${g.target}"${g.note ? ` (${g.note})` : ""}`);
  if (lines.length === 0) return "";
  return `\nTỪ ĐIỂN THUẬT NGỮ:\n${lines.join("\n")}\n`;
}

function formatSeriesProfileSection(profile) {
  if (!profile) return "";
  const parts = [];
  if (profile.title) parts.push(`Bộ truyện: ${profile.title}`);
  if (profile.notes) parts.push(`Bối cảnh/giọng văn: ${profile.notes}`);
  if (Array.isArray(profile.characters) && profile.characters.length > 0) {
    const chars = profile.characters
      .filter((c) => c?.name || c?.pronoun)
      .map((c) => `- ${c.name || "NV"}: xưng hô "${c.pronoun || ""}"${c.note ? ` (${c.note})` : ""}`);
    if (chars.length > 0) parts.push(`KHÓA XƯNG HÔ:\n${chars.join("\n")}`);
  }
  return parts.length > 0 ? `\nHỒ SƠ BỘ TRUYỆN:\n${parts.join("\n")}\n` : "";
}

/**
 * Ultra-Compact Fast-Scan Bilingual Vision Prompt (Minimum input tokens, Maximum box_2d precision):
 * - Emits compact NDJSON with `s` (original font scale 1..4), `o` (original), `l` (ISO lang):
 *     {"b":[ymin,xmin,ymax,xmax],"t":"Bản dịch","o":"Original","l":"ko","k":"s","d":0,"s":2}
 * - Explicit `[ymin, xmin, ymax, xmax]` coordinate specification covering ALL glyphs + furigana
 *   (never character faces or empty space outside the bubble).
 * - Fast-exits immediately with `NONE` when a Manhwa/Manhua strip contains zero text!
 */
export function buildComicStreamPrompt({
  sourceLang = "auto",
  targetLang = "vi",
  comicStyle = "auto",
  customSystemPrompt = "",
  pronounRule = "auto",
  includeSfx = true,
  highRecall = false,
  compactOutput = false,
  ttsAudioMode = "vi",
  contextText = "",
  seriesProfile = null,
  glossary = []
}) {
  const srcLabel = sourceLang === "auto" ? "auto" : getLanguageName(sourceLang);
  const tgtLabel = getLanguageName(targetLang);
  const styleHint = getComicStyleHint(comicStyle);
  const isVi = targetLang === "vi";
  // Smart Compact Output: omit `"o"` and `"l"` when in VI-only Audio mode + token saver (~45% fewer output tokens!)
  const omitOriginal = Boolean(compactOutput) && ttsAudioMode === "vi";

  const sfxRule = includeSfx
    ? 'Dịch cả SFX ngắn có nghĩa (VD: SNIFF→SỤT SỊT, k:"f" nếu trực tiếp trên tranh, k:"s" nếu trong bóng trắng).'
    : "Bỏ qua SFX nền.";

  const voiceRule = isVi
    ? "Tiếng Việt khẩu ngữ tự nhiên, súc tích vừa bóng thoại (cấm dịch word-by-word; cổ trang/Trung chuẩn Hán-Việt; giữ tên riêng như 【Toyota】/【Suzuki】 nhất quán; xử lý mượt viết tắt: EXP→EXP/KN, Lv.→Cấp, HP/MP giữ nguyên, CEO→Giám đốc, S-Rank→Hạng S, OMG/WTF→cảm thán tự nhiên). CẤM chèn ký tự thoát \\N hay \\n thừa trong chuỗi."
    : `Translate idiomatically and concisely into ${tgtLabel}. Keep character names consistent; never emit literal \\N escapes.`;

  const recallLine = highRecall
    ? "HIGH-RECALL: soi cực kỹ mọi góc (chữ nhỏ, màn hình điện thoại, bóng gai đen ruột trắng, lề trắng)."
    : "Quét đủ 100% khung chữ từ trên xuống (bóng thoại, bóng gai ruột trắng, lề trắng, màn hình điện thoại, SFX).";

  const schemaLine = omitOriginal
    ? '{"b":[ymin,xmin,ymax,xmax],"t":"Bản dịch","k":"s","d":0,"s":2}'
    : '{"b":[ymin,xmin,ymax,xmax],"t":"Bản dịch","o":"Original","l":"ko","k":"s","d":0,"s":2}';

  const fieldExplain = omitOriginal
    ? "- b:[ymin,xmin,ymax,xmax] nguyên 0..1000 ôm trọn 100% dòng chữ từ đỉnh đến đáy (cấm tách mảnh ... lẻ hoặc lệch ra mặt NV); t:bản dịch gọn; k:\"s\"(bóng thoại)|\"th\"(suy nghĩ)|\"n\"(dẫn chuyện/hộp game/màn hình)|\"f\"(SFX trực tiếp trên tranh); d:0(nền trong chữ sáng kể cả bóng gai ruột trắng)|1(nền đen tuyền); s:1..4 cỡ chữ gốc; fg(tùy chọn):#hex màu nhấn."
    : "- b:[ymin,xmin,ymax,xmax] nguyên 0..1000 ôm trọn 100% dòng chữ từ đỉnh đến đáy (cấm tách mảnh ... lẻ hoặc lệch ra mặt NV); t:bản dịch; o:chữ gốc; l:ISO(\"ja\",\"ko\",\"zh-CN\",\"en\"); k:\"s\"|\"th\"|\"n\"|\"f\"; d:0(ruột sáng kể cả bóng gai ruột trắng)|1(ruột đen); s:1..4 cỡ chữ gốc; fg(tùy chọn):#hex màu nhấn.";

  const pronounHint =
    pronounRule && pronounRule !== "auto"
      ? `Quy tắc xưng hô ưu tiên: ${pronounRule.replace(/_/g, " / ")}.`
      : "";
  const extraPrompt = String(customSystemPrompt || "").trim();

  return [
    `Dịch khung chữ ảnh truyện ${srcLabel}→${tgtLabel} từ trên xuống (không mô tả tranh). ${recallLine}`,
    `Phong cách: ${styleHint} ${voiceRule} ${sfxRule}`,
    pronounHint,
    extraPrompt,
    formatSeriesProfileSection(seriesProfile),
    formatGlossarySection(glossary),
    contextText ? `Mạch thoại gần nhất:\n${contextText}` : "",
    `Không có chữ -> trả đúng: NONE`,
    `Có chữ -> NDJSON thuần (MỖI Ô 1 DÒNG JSON, KHÔNG [...], KHÔNG \`\`\`):`,
    schemaLine,
    fieldExplain
  ]
    .filter(Boolean)
    .join("\n");
}

export const buildComicVisionPrompt = buildComicStreamPrompt;

function normalizeUserContents(contents) {
  return (contents || []).map((c) => ({
    role: c.role || "user",
    parts: c.parts || []
  }));
}

/**
 * Streams Gemini `streamGenerateContent?alt=sse` with clean v1beta REST payload:
 * - NO `thinkingConfig`
 * - NO `responseMimeType: "application/json"` (NDJSON multi-line output!)
 * - Smart 400 Self-Heal: retries once with Minimal Safe Payload on HTTP 400
 */
export async function callGeminiStreamComic({
  apiKey,
  model = DEFAULT_MODEL,
  contents,
  includeSfx = true,
  temperature = 0.2,
  maxOutputTokens = 2048,
  signal = null,
  timeoutMs = 45000,
  chunkIdleTimeoutMs = 18000,
  fetchImpl = fetch,
  onBubble = null,
  onSafetyBlock = null
}) {
  const safeModel = stripModelPrefix(model) || DEFAULT_MODEL;
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(safeModel)}:streamGenerateContent?alt=sse`;
  const normalizedContents = normalizeUserContents(contents);

  const attemptStream = async (minimalSafeMode) => {
    const generationConfig = minimalSafeMode
      ? { temperature: 0.2 }
      : { temperature, maxOutputTokens };

    const timeoutController = new AbortController();
    let timedOutKind = null;
    const hardTimer = setTimeout(() => {
      timedOutKind = "JOB_TIMEOUT";
      timeoutController.abort("Gemini hard timeout (45s)");
    }, timeoutMs);

    let onExternalAbort = null;
    if (signal) {
      if (signal.aborted) {
        clearTimeout(hardTimer);
        const err = new Error(signal.reason || "Aborted");
        err.name = "AbortError";
        throw err;
      }
      onExternalAbort = () => timeoutController.abort(signal.reason || "Aborted");
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }

    let bodyString = JSON.stringify({
      contents: normalizedContents,
      generationConfig
    });

    try {
      const fetchPromise = fetchWithKeyHeaderOrQuery(url, {
        apiKey,
        fetchImpl,
        init: {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
          body: bodyString,
          signal: timeoutController.signal
        }
      });
      bodyString = null;
      const res = await fetchPromise;

      if (!res.ok) {
        throw await parseErrorFromResponse(res);
      }

      const decoder = new GeminiSseStreamDecoder({
        includeSfx,
        onBubble,
        onSafetyBlock
      });

      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const textDecoder = new TextDecoder("utf-8");
        try {
          while (true) {
            let idleTimer = null;
            const readResult = await new Promise((resolve, reject) => {
              if (chunkIdleTimeoutMs > 0) {
                idleTimer = setTimeout(() => {
                  timedOutKind = "CHUNK_IDLE_TIMEOUT";
                  timeoutController.abort("SSE chunk idle timeout (18s)");
                  const err = new Error("Quá 18 giây không nhận được dữ liệu stream mới từ Gemini");
                  err.name = "TimeoutError";
                  err.code = "CHUNK_IDLE_TIMEOUT";
                  reject(err);
                }, chunkIdleTimeoutMs);
              }
              reader.read().then(
                (r) => {
                  clearTimeout(idleTimer);
                  resolve(r);
                },
                (e) => {
                  clearTimeout(idleTimer);
                  reject(e);
                }
              );
            });
            const { value, done } = readResult;
            if (done) break;
            if (value) {
              decoder.pushChunk(textDecoder.decode(value, { stream: true }));
            }
          }
          const tail = textDecoder.decode();
          if (tail) decoder.pushChunk(tail);
        } finally {
          try { reader.cancel?.().catch?.(() => {}); } catch { /* ignore */ }
          reader.releaseLock?.();
        }
      } else {
        const fullText = await res.text();
        decoder.pushChunk(fullText);
      }

      decoder.flush();
      const bubbles = decoder.bubbles;
      bubbles.safetyBlocked = Boolean(decoder.safetyBlocked);
      bubbles.noText = Boolean(decoder.noText);
      return bubbles;
    } catch (err) {
      if (timedOutKind === "CHUNK_IDLE_TIMEOUT") {
        const te = new Error("Quá 18 giây không nhận được dữ liệu stream mới từ Gemini");
        te.name = "TimeoutError";
        te.code = "CHUNK_IDLE_TIMEOUT";
        throw te;
      }
      if (timedOutKind === "JOB_TIMEOUT") {
        const te = new Error("Hết thời gian chờ dịch ảnh (45s)");
        te.name = "TimeoutError";
        te.code = "JOB_TIMEOUT";
        throw te;
      }
      throw err;
    } finally {
      clearTimeout(hardTimer);
      if (signal && onExternalAbort) {
        signal.removeEventListener("abort", onExternalAbort);
      }
    }
  };

  try {
    return await attemptStream(false);
  } catch (err) {
    if (Number(err?.status) === 400 && !/api[_\s]?key/i.test(err?.message || "")) {
      console.warn("[Wipe Gemini] Stream HTTP 400 — retrying with Minimal Safe Payload:", err.message);
      return await attemptStream(true);
    }
    throw err;
  }
}

export async function callGeminiGenerateContent({
  apiKey,
  model = DEFAULT_MODEL,
  contents,
  responseMimeType = null,
  responseSchema = null,
  temperature = 0.2,
  maxOutputTokens = 2048,
  signal = null,
  timeoutMs = 35000,
  fetchImpl = fetch,
  allowEmptyOnSafety = false,
  onSafetyBlock = null
}) {
  const safeModel = stripModelPrefix(model) || DEFAULT_MODEL;
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(safeModel)}:generateContent`;
  const normalizedContents = normalizeUserContents(contents);

  const attemptCall = async (minimalSafeMode) => {
    const generationConfig = minimalSafeMode
      ? { temperature: 0.2 }
      : { temperature, maxOutputTokens };
    if (!minimalSafeMode && responseMimeType) generationConfig.responseMimeType = responseMimeType;
    if (!minimalSafeMode && responseSchema) generationConfig.responseSchema = responseSchema;

    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort("Gemini request timeout"), timeoutMs);
    let onExternalAbort = null;
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        const err = new Error(signal.reason || "Aborted");
        err.name = "AbortError";
        throw err;
      }
      onExternalAbort = () => timeoutController.abort(signal.reason || "Aborted");
      signal.addEventListener("abort", onExternalAbort, { once: true });
    }

    let bodyString = JSON.stringify({
      contents: normalizedContents,
      generationConfig
    });

    try {
      const fetchPromise = fetchWithKeyHeaderOrQuery(url, {
        apiKey,
        fetchImpl,
        init: {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: bodyString,
          signal: timeoutController.signal
        }
      });
      bodyString = null;
      const res = await fetchPromise;

      if (!res.ok) throw await parseErrorFromResponse(res);

      const data = await res.json();
      const candidate = data?.candidates?.[0];
      const finishReason = candidate?.finishReason;
      const parts = candidate?.content?.parts || [];
      const text =
        parts
          .filter((p) => typeof p?.text === "string" && !p.thought)
          .map((p) => p.text)
          .join("")
          .trim() || parts.map((p) => p?.text || "").join("").trim();

      if (!text) {
        if (finishReason === "SAFETY" || finishReason === "RECITATION" || data?.promptFeedback?.blockReason) {
          onSafetyBlock?.(finishReason || data.promptFeedback.blockReason);
          if (allowEmptyOnSafety) return "";
          const err = new Error(
            `Nội dung bị bộ lọc an toàn Gemini chặn (${finishReason || data.promptFeedback.blockReason}).`
          );
          err.status = 400;
          err.code = "SAFETY_BLOCK";
          throw err;
        }
        return "";
      }
      return text;
    } finally {
      clearTimeout(timer);
      if (signal && onExternalAbort) {
        signal.removeEventListener("abort", onExternalAbort);
      }
    }
  };

  try {
    return await attemptCall(false);
  } catch (err) {
    if (Number(err?.status) === 400 && err?.code !== "SAFETY_BLOCK" && !/api[_\s]?key/i.test(err?.message || "")) {
      console.warn("[Wipe Gemini] Non-stream HTTP 400 — retrying with Minimal Safe Payload:", err.message);
      return await attemptCall(true);
    }
    throw err;
  }
}

export async function streamComicImageWithPool(keyPool, params) {
  const validated = validateImagePayload({
    base64Data: params.base64Data,
    mimeType: params.mimeType,
    width: params.width ?? null,
    height: params.height ?? null
  });
  const prompt = buildComicStreamPrompt(params);
  let cleanBase64 = validated.cleanBase64;
  const mimeType = validated.mimeType;
  const fetchImpl = params.fetchImpl || fetch;

  try {
    const runAttempt = (activeModel) => {
      const runner = (apiKey, meta = {}) =>
        callGeminiStreamComic({
          apiKey,
          model: meta.model || activeModel,
          includeSfx: params.includeSfx !== false,
          temperature: Number.isFinite(params.temperature) ? params.temperature : 0.25,
          maxOutputTokens: Number.isFinite(params.maxOutputTokens) ? params.maxOutputTokens : 2048,
          signal: params.signal,
          timeoutMs: params.timeoutMs ?? 45000,
          chunkIdleTimeoutMs: params.chunkIdleTimeoutMs ?? 18000,
          fetchImpl,
          onBubble: params.onBubble,
          onSafetyBlock: params.onSafetyBlock,
          contents: [
            {
              role: "user",
              parts: [
                { inline_data: { mime_type: mimeType, data: cleanBase64 } },
                { text: prompt }
              ]
            }
          ]
        });

      if (typeof keyPool.executeMatrix === "function") {
        return keyPool.executeMatrix(runner, {
          primaryModel: activeModel,
          fallbackModels: params.fallbackModels || null,
          signal: params.signal,
          onWaitingForKey: params.onWaitingForKey
        });
      }
      return keyPool.execute(runner, {
        signal: params.signal,
        onWaitingForKey: params.onWaitingForKey
      });
    };

    return await executeWithModelFallback({
      initialModel: params.model || DEFAULT_MODEL,
      keyPool,
      fetchImpl,
      onModelAutoSwitched: params.onModelAutoSwitched,
      runWithModel: runAttempt
    });
  } catch (err) {
    if (!err.diagnostics) err.diagnostics = classifyGeminiError(err, { model: params.model || DEFAULT_MODEL });
    throw err;
  } finally {
    cleanBase64 = null;
  }
}

export async function translateComicImageWithPool(keyPool, params) {
  const validated = validateImagePayload({
    base64Data: params.base64Data,
    mimeType: params.mimeType,
    width: params.width ?? null,
    height: params.height ?? null
  });
  const prompt = buildComicStreamPrompt(params).replace(
    /Nếu có chữ, xuất NDJSON thuần[\s\S]*$/,
    'Nếu có chữ, trả về 1 mảng JSON hợp lệ: [{"b":[ymin,xmin,ymax,xmax],"t":"Bản dịch","o":"Original","l":"ko","k":"s","d":0,"s":2}]. Nếu không có chữ, trả về [].'
  );
  let cleanBase64 = validated.cleanBase64;
  const mimeType = validated.mimeType;
  const fetchImpl = params.fetchImpl || fetch;
  let wasSafetyBlocked = false;

  try {
    const runAttempt = (activeModel) => {
      const runner = (apiKey, meta = {}) =>
        callGeminiGenerateContent({
          apiKey,
          model: meta.model || activeModel,
          responseMimeType: "application/json",
          temperature: Number.isFinite(params.temperature) ? params.temperature : 0.25,
          maxOutputTokens: Number.isFinite(params.maxOutputTokens) ? params.maxOutputTokens : 2048,
          signal: params.signal,
          timeoutMs: 45000,
          fetchImpl,
          allowEmptyOnSafety: true,
          onSafetyBlock: (reason) => {
            wasSafetyBlocked = true;
            params.onSafetyBlock?.(reason);
          },
          contents: [
            {
              role: "user",
              parts: [
                { inline_data: { mime_type: mimeType, data: cleanBase64 } },
                { text: prompt }
              ]
            }
          ]
        });

      if (typeof keyPool.executeMatrix === "function") {
        return keyPool.executeMatrix(runner, {
          primaryModel: activeModel,
          fallbackModels: params.fallbackModels || null,
          signal: params.signal,
          onWaitingForKey: params.onWaitingForKey
        });
      }
      return keyPool.execute(runner, {
        signal: params.signal,
        onWaitingForKey: params.onWaitingForKey
      });
    };

    const rawText = await executeWithModelFallback({
      initialModel: params.model || DEFAULT_MODEL,
      keyPool,
      fetchImpl,
      onModelAutoSwitched: params.onModelAutoSwitched,
      runWithModel: runAttempt
    });

    if (!rawText || /^\s*NONE\s*$/i.test(rawText.trim())) {
      const empty = [];
      empty.safetyBlocked = wasSafetyBlocked;
      empty.noText = !wasSafetyBlocked;
      return empty;
    }
    const parsed = parseJsonLenient(rawText, []);
    const blocks = normalizeVisionBlocks(parsed, params.includeSfx !== false);
    blocks.safetyBlocked = wasSafetyBlocked;
    return blocks;
  } catch (err) {
    if (!err.diagnostics) err.diagnostics = classifyGeminiError(err, { model: params.model || DEFAULT_MODEL });
    throw err;
  } finally {
    cleanBase64 = null;
  }
}

export async function testGeminiApiKey({
  apiKey,
  model = DEFAULT_MODEL,
  fetchImpl = fetch,
  onModelAutoSwitched
}) {
  const t0 = Date.now();
  let usedModel = stripModelPrefix(model) || DEFAULT_MODEL;
  let autoSwitched = false;
  const singlePool = { acquire: () => ({ key: apiKey }) };

  try {
    const reply = await executeWithModelFallback({
      initialModel: usedModel,
      keyPool: singlePool,
      fetchImpl,
      onModelAutoSwitched: async (nextModel, prevModel) => {
        usedModel = nextModel;
        autoSwitched = true;
        if (typeof onModelAutoSwitched === "function") {
          await onModelAutoSwitched(nextModel, prevModel);
        }
      },
      runWithModel: (activeModel) =>
        callGeminiGenerateContent({
          apiKey,
          model: activeModel,
          temperature: 0,
          maxOutputTokens: 32,
          timeoutMs: 15000,
          fetchImpl,
          contents: [{ role: "user", parts: [{ text: 'Reply with only the word "OK".' }] }]
        })
    });
    return {
      ok: true,
      latencyMs: Date.now() - t0,
      model: usedModel,
      autoSwitched,
      reply: reply.slice(0, 40)
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - t0,
      model: usedModel,
      status: err?.status || 0,
      error: err?.message || String(err)
    };
  }
}
