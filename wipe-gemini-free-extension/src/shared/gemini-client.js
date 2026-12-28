import {
  GEMINI_API_BASE,
  DEFAULT_MODEL,
  DEPRECATED_MODELS,
  stripModelPrefix,
  getLanguageName,
  getComicStyleHint,
  getWebStyleHint
} from "./constants.js";
import {
  parseJsonLenient,
  normalizeVisionBlocks,
  normalizeTextBatchResponse
} from "./json-parser.js";
import { parseRetryAfterMs } from "./key-pool.js";
import { GeminiSseStreamDecoder } from "./stream-parser.js";

// Remember models that do not accept thinkingConfig so we skip retrying next time
const modelsWithoutThinkingConfig = new Set();

export function stripBase64DataUrlPrefix(value) {
  const s = String(value || "").trim();
  const idx = s.indexOf(";base64,");
  if (s.startsWith("data:") && idx !== -1) {
    return s.slice(idx + 8).trim();
  }
  return s;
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

function isThinkingConfigError(status, message) {
  return status === 400 && /thinking|thinking_config|thinkingConfig|thinkingBudget/i.test(String(message || ""));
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

export async function fetchAvailableModels({
  apiKey,
  fetchImpl = fetch,
  timeoutMs = 15000
}) {
  const key = String(apiKey || "").trim();
  if (!key) {
    throw Object.assign(new Error("Thiếu Gemini API Key để tải danh sách model."), { code: "NO_API_KEYS" });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("Model list timeout"), timeoutMs);
  try {
    const res = await fetchWithKeyHeaderOrQuery(`${GEMINI_API_BASE}?pageSize=100`, {
      apiKey: key,
      fetchImpl,
      init: { method: "GET", signal: controller.signal }
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      let message = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(errText);
        if (parsed?.error?.message) message = `HTTP ${res.status}: ${parsed.error.message}`;
      } catch {
        if (errText) message = `HTTP ${res.status}: ${errText.slice(0, 200)}`;
      }
      const err = new Error(message);
      err.status = res.status;
      throw err;
    }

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
 * Pro Scanlation NDJSON Streaming Prompt:
 * - Ultra-compact keys (`b`, `t`, `k`, `d`) with NO original text echo (50–60% fewer output tokens!)
 * - 1 unified bounding box per speech bubble (prevents fragmentation/overlap)
 * - Natural Vietnamese scanlation dialogue rules with concrete examples & particles
 */
export function buildComicStreamPrompt({
  sourceLang = "auto",
  targetLang = "vi",
  comicStyle = "auto",
  includeSfx = true,
  contextText = "",
  seriesProfile = null,
  glossary = []
}) {
  const srcLabel = sourceLang === "auto" ? "Tự nhận diện" : getLanguageName(sourceLang);
  const tgtLabel = getLanguageName(targetLang);
  const styleHint = getComicStyleHint(comicStyle);
  const isVietnamese = targetLang === "vi";

  const sfxRule = includeSfx
    ? 'Hiệu ứng âm thanh / chữ nổi nền tranh dùng k:"f", dịch thật ngắn 1-2 từ (bỏ qua nét vẽ trang trí vô nghĩa).'
    : 'BỎ QUA hoàn toàn hiệu ứng âm thanh (SFX) vẽ trên nền, chỉ xuất bong bóng thoại, suy nghĩ và dẫn chuyện.';

  const naturalVoiceRules = isVietnamese
    ? [
        `CHẤT LƯỢNG LỜI THOẠI CHUẨN NHÓM DỊCH CHUYÊN NGHIỆP:`,
        `- Dịch theo Ý NGHĨA, NGỮ CẢNH & CẢM XÚC nói tự nhiên của tiếng Việt — TUYỆT ĐỐI CẤM dịch bám từng chữ kiểu máy.`,
        `- Ví dụ tự nhiên:`,
        `  * KHÔNG viết "thấy cách Sen-chan đối phó" → VIẾT "nhìn cách Sen-chan xoay xở" / "gồng mình".`,
        `  * KHÔNG viết "giống như mình vừa thấy khía cạnh mới ở cậu" → VIẾT "cứ như vừa thấy một mặt khác của cậu vậy".`,
        `  * KHÔNG viết "nó đã làm mình thay đổi" (cho "flipped a switch in me") → VIẾT "tự dưng trong lòng mình như bật công tắc vậy".`,
        `- Dùng khẩu ngữ mượt và tiểu từ cảm thán hợp ngữ cảnh (à, nhỉ, đấy, chứ, đâu, mà, vậy, luôn, nhé, kìa...) nhưng thật SÚC TÍCH để vừa khít diện tích bong bóng thoại.`,
        `- Giữ xưng hô nhất quán theo ngữ cảnh & mạch thoại (mình/cậu, tớ/cậu, anh/em, tao/mày, ta/ngươi...).`
      ].join("\n")
    : `- Translate naturally, idiomatically, and concisely in ${tgtLabel} so dialogue sounds like a professional published comic and fits cleanly inside each speech bubble.`;

  const contextSection = contextText
    ? `\nMẠCH THOẠI 10 CÂU GẦN NHẤT (giữ liền mạch & xưng hô):\n${contextText}\n`
    : "";

  return [
    `Bạn là biên dịch viên truyện tranh chuyên nghiệp (Manga/Manhwa/Manhua/Webtoon/Comic).`,
    `Đọc ảnh trang truyện (nguồn: ${srcLabel}) và dịch sang ${tgtLabel}.`,
    `Văn phong: ${styleHint}`,
    formatSeriesProfileSection(seriesProfile),
    formatGlossarySection(glossary),
    contextSection,
    naturalVoiceRules,
    `ĐỊNH DẠNG ĐẦU RA BẮT BUỘC — NDJSON (MỖI BÓNG THOẠI ĐÚNG 1 DÒNG JSON ĐỘC LẬP, KHÔNG BỌC [...], KHÔNG MARKDOWN \`\`\`):`,
    `{"b":[ymin,xmin,ymax,xmax],"t":"Bản dịch","k":"s","d":0}`,
    `Trong đó:`,
    `- b: [ymin, xmin, ymax, xmax] số nguyên 0-1000. BẮT BUỘC gom toàn bộ chữ thuộc CÙNG 1 bong bóng thoại vào DUY NHẤT 1 box b bao trọn 100% khối chữ gốc cần xóa (KHÔNG tách vụn 1 bong bóng thành nhiều mảnh).`,
    `- t: bản dịch gọn, tự nhiên (KHÔNG lặp lại chữ gốc!).`,
    `- k: "s" (thoại thường), "th" (suy nghĩ), "n" (dẫn chuyện/hộp chữ nhật), "f" (chữ nổi trên nền tranh/SFX).`,
    `- d: 0 nếu chữ nằm trên nền sáng, 1 nếu chữ nằm trên nền tối/đen.`,
    `- ${sfxRule}`,
    `- Thứ tự xuất: từ trên xuống dưới (đọc Manga từ phải sang trái nếu cùng hàng). Nếu trang KHÔNG có chữ, trả về rỗng.`
  ]
    .filter(Boolean)
    .join("\n");
}

// Keep alias export for compatibility
export const buildComicVisionPrompt = buildComicStreamPrompt;

export function buildTextBatchPrompt({
  texts,
  sourceLang = "auto",
  targetLang = "vi",
  webStyle = "natural",
  pageTitle = "",
  glossary = []
}) {
  const srcLabel = sourceLang === "auto" ? "Tự nhận diện" : getLanguageName(sourceLang);
  const tgtLabel = getLanguageName(targetLang);
  const styleHint = getWebStyleHint(webStyle);
  const payload = texts.map((text, id) => ({ id, text }));

  return [
    `Bạn là dịch giả chuyên nghiệp. Dịch danh sách đoạn văn sau từ "${srcLabel}" sang "${tgtLabel}".`,
    pageTitle ? `Ngữ cảnh tiêu đề trang: "${pageTitle}"` : "",
    `Văn phong: ${styleHint}`,
    formatGlossarySection(glossary),
    `QUY TẮC:`,
    `- Giữ nguyên ý nghĩa, sắc thái, tên riêng/code/URL/biến kỹ thuật khi phù hợp.`,
    `- Trả về JSON array với đúng ${payload.length} phần tử theo dạng: [{"id": 0, "translated": "..."}]`,
    `- Không gộp, không bỏ sót bất kỳ id nào.`,
    `DỮ LIỆU ĐẦU VÀO:\n${JSON.stringify(payload)}`
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildExplainPrompt({ text, translatedText, targetLang = "vi" }) {
  const tgtLabel = getLanguageName(targetLang);
  return [
    `Giải thích ngắn gọn, dễ hiểu bằng ${tgtLabel} về từ vựng, ngữ pháp, sắc thái hoặc thành ngữ trong câu sau.`,
    `Câu gốc: "${text}"`,
    translatedText ? `Bản dịch tham khảo: "${translatedText}"` : "",
    `Trình bày súc tích theo các gạch đầu dòng ngắn: (1) Nghĩa cốt lõi, (2) Từ/cụm đáng chú ý, (3) Sắc thái/ngữ pháp (không dài dòng).`
  ]
    .filter(Boolean)
    .join("\n");
}

async function parseErrorFromResponse(res) {
  const errText = await res.text().catch(() => "");
  let message = `HTTP ${res.status}`;
  try {
    const parsed = JSON.parse(errText);
    if (parsed?.error?.message) message = `HTTP ${res.status}: ${parsed.error.message}`;
  } catch {
    if (errText) message = `HTTP ${res.status}: ${errText.slice(0, 260)}`;
  }
  const err = new Error(message);
  err.status = res.status;
  err.retryAfterMs = parseRetryAfterMs(res.headers?.get?.("retry-after"));
  return err;
}

/**
 * Streams Gemini `streamGenerateContent?alt=sse` and invokes `onBubble(bubble)`
 * immediately as each NDJSON dialogue line finishes streaming.
 * Disables thinking overhead (`thinkingBudget: 0`) with automatic fallback if unsupported.
 */
export async function callGeminiStreamComic({
  apiKey,
  model = DEFAULT_MODEL,
  contents,
  includeSfx = true,
  temperature = 0.25,
  maxOutputTokens = 4096,
  signal = null,
  timeoutMs = 45000,
  chunkIdleTimeoutMs = 18000,
  fetchImpl = fetch,
  onBubble = null,
  disableThinking = true
}) {
  const safeModel = stripModelPrefix(model) || DEFAULT_MODEL;
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(safeModel)}:streamGenerateContent?alt=sse`;

  const attemptStream = async (useThinkingBudgetZero) => {
    const generationConfig = { temperature, maxOutputTokens };
    if (useThinkingBudgetZero && !modelsWithoutThinkingConfig.has(safeModel)) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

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

    // Serialize body right away so large inline base64 strings can be GC'd promptly
    let bodyString = JSON.stringify({ contents, generationConfig });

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

      const decoder = new GeminiSseStreamDecoder({ includeSfx, onBubble });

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
      return decoder.bubbles;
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
    return await attemptStream(disableThinking);
  } catch (err) {
    if (disableThinking && isThinkingConfigError(err?.status, err?.message)) {
      modelsWithoutThinkingConfig.add(safeModel);
      return await attemptStream(false);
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
  maxOutputTokens = 8192,
  signal = null,
  timeoutMs = 35000,
  fetchImpl = fetch,
  allowEmptyOnSafety = false,
  disableThinking = false
}) {
  const safeModel = stripModelPrefix(model) || DEFAULT_MODEL;
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(safeModel)}:generateContent`;

  const attemptCall = async (useThinkingZero) => {
    const generationConfig = { temperature, maxOutputTokens };
    if (responseMimeType) generationConfig.responseMimeType = responseMimeType;
    if (responseSchema) generationConfig.responseSchema = responseSchema;
    if (useThinkingZero && !modelsWithoutThinkingConfig.has(safeModel)) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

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

    try {
      const res = await fetchWithKeyHeaderOrQuery(url, {
        apiKey,
        fetchImpl,
        init: {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents, generationConfig }),
          signal: timeoutController.signal
        }
      });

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
    return await attemptCall(disableThinking);
  } catch (err) {
    if (disableThinking && isThinkingConfigError(err?.status, err?.message)) {
      modelsWithoutThinkingConfig.add(safeModel);
      return await attemptCall(false);
    }
    throw err;
  }
}

export const VISION_RESPONSE_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      box_2d: { type: "ARRAY", items: { type: "INTEGER" } },
      type: { type: "STRING", enum: ["speech", "thought", "narration", "sfx"] },
      translated: { type: "STRING" },
      bgColor: { type: "STRING" },
      textColor: { type: "STRING" }
    },
    required: ["box_2d", "type", "translated"]
  }
};

export const TEXT_BATCH_RESPONSE_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      id: { type: "INTEGER" },
      translated: { type: "STRING" }
    },
    required: ["id", "translated"]
  }
};

/**
 * Primary ultra-fast Streaming Vision pipeline (`streamGenerateContent?alt=sse` + NDJSON).
 */
export async function streamComicImageWithPool(keyPool, params) {
  const prompt = buildComicStreamPrompt(params);
  let cleanBase64 = stripBase64DataUrlPrefix(params.base64Data);
  const mimeType = params.mimeType || "image/jpeg";
  const fetchImpl = params.fetchImpl || fetch;

  try {
    return await executeWithModelFallback({
      initialModel: params.model || DEFAULT_MODEL,
      keyPool,
      fetchImpl,
      onModelAutoSwitched: params.onModelAutoSwitched,
      runWithModel: (activeModel) =>
        keyPool.execute(
          (apiKey) =>
            callGeminiStreamComic({
              apiKey,
              model: activeModel,
              includeSfx: params.includeSfx !== false,
              temperature: 0.25,
              maxOutputTokens: 4096,
              signal: params.signal,
              timeoutMs: params.timeoutMs ?? 45000,
              chunkIdleTimeoutMs: params.chunkIdleTimeoutMs ?? 18000,
              fetchImpl,
              onBubble: params.onBubble,
              disableThinking: true,
              contents: [
                {
                  parts: [
                    { text: prompt },
                    { inline_data: { mime_type: mimeType, data: cleanBase64 } }
                  ]
                }
              ]
            }),
          { signal: params.signal }
        )
    });
  } finally {
    cleanBase64 = null;
  }
}

/**
 * Non-streaming fallback Vision pipeline.
 */
export async function translateComicImageWithPool(keyPool, params) {
  const prompt = buildComicStreamPrompt(params);
  const cleanBase64 = stripBase64DataUrlPrefix(params.base64Data);
  const mimeType = params.mimeType || "image/jpeg";
  const fetchImpl = params.fetchImpl || fetch;

  const rawText = await executeWithModelFallback({
    initialModel: params.model || DEFAULT_MODEL,
    keyPool,
    fetchImpl,
    onModelAutoSwitched: params.onModelAutoSwitched,
    runWithModel: (activeModel) =>
      keyPool.execute(
        (apiKey) =>
          callGeminiGenerateContent({
            apiKey,
            model: activeModel,
            responseMimeType: "application/json",
            responseSchema: VISION_RESPONSE_SCHEMA,
            temperature: 0.2,
            maxOutputTokens: 4096,
            signal: params.signal,
            timeoutMs: 45000,
            fetchImpl,
            allowEmptyOnSafety: true,
            disableThinking: true,
            contents: [
              {
                parts: [
                  { text: prompt },
                  { inline_data: { mime_type: mimeType, data: cleanBase64 } }
                ]
              }
            ]
          }),
        { signal: params.signal }
      )
  });

  if (!rawText) return [];
  const parsed = parseJsonLenient(rawText, []);
  return normalizeVisionBlocks(parsed, params.includeSfx !== false);
}

export async function translateTextBatchWithPool(keyPool, params) {
  const prompt = buildTextBatchPrompt(params);
  const fetchImpl = params.fetchImpl || fetch;

  const rawText = await executeWithModelFallback({
    initialModel: params.model || DEFAULT_MODEL,
    keyPool,
    fetchImpl,
    onModelAutoSwitched: params.onModelAutoSwitched,
    runWithModel: (activeModel) =>
      keyPool.execute(
        (apiKey) =>
          callGeminiGenerateContent({
            apiKey,
            model: activeModel,
            responseMimeType: "application/json",
            responseSchema: TEXT_BATCH_RESPONSE_SCHEMA,
            temperature: 0.2,
            maxOutputTokens: 4096,
            signal: params.signal,
            timeoutMs: 35000,
            fetchImpl,
            disableThinking: true,
            contents: [{ parts: [{ text: prompt }] }]
          }),
        { signal: params.signal }
      )
  });

  const parsed = parseJsonLenient(rawText, []);
  return normalizeTextBatchResponse(parsed, params.texts.length);
}

export async function translateSingleTextWithPool(keyPool, params) {
  const translations = await translateTextBatchWithPool(keyPool, {
    ...params,
    texts: [params.text]
  });
  return translations[0] || "";
}

export async function explainTextWithPool(keyPool, params) {
  const prompt = buildExplainPrompt(params);
  const fetchImpl = params.fetchImpl || fetch;

  return executeWithModelFallback({
    initialModel: params.model || DEFAULT_MODEL,
    keyPool,
    fetchImpl,
    onModelAutoSwitched: params.onModelAutoSwitched,
    runWithModel: (activeModel) =>
      keyPool.execute(
        (apiKey) =>
          callGeminiGenerateContent({
            apiKey,
            model: activeModel,
            temperature: 0.3,
            maxOutputTokens: 1024,
            signal: params.signal,
            timeoutMs: 25000,
            fetchImpl,
            contents: [{ parts: [{ text: prompt }] }]
          }),
        { signal: params.signal }
      )
  });
}

export async function testGeminiApiKey({
  apiKey,
  model = DEFAULT_MODEL,
  fetchImpl = fetch,
  onModelAutoSwitched
}) {
  const t0 = Date.now();
  const initialModel = stripModelPrefix(model) || DEFAULT_MODEL;
  let usedModel = initialModel;
  try {
    const run = (activeModel) => {
      usedModel = activeModel;
      return callGeminiGenerateContent({
        apiKey: String(apiKey || "").trim(),
        model: activeModel,
        temperature: 0,
        maxOutputTokens: 16,
        timeoutMs: 15000,
        fetchImpl,
        contents: [{ parts: [{ text: "Reply with exact word: OK" }] }]
      });
    };

    const tempPool = { acquire: () => ({ key: String(apiKey || "").trim() }) };
    const out = await executeWithModelFallback({
      initialModel,
      keyPool: tempPool,
      fetchImpl,
      onModelAutoSwitched,
      runWithModel: run
    });

    return {
      ok: true,
      model: usedModel,
      autoSwitched: usedModel !== initialModel,
      latencyMs: Date.now() - t0,
      reply: out.slice(0, 32)
    };
  } catch (err) {
    return {
      ok: false,
      model: usedModel,
      latencyMs: Date.now() - t0,
      status: err.status || 0,
      error: err.message || String(err)
    };
  }
}
