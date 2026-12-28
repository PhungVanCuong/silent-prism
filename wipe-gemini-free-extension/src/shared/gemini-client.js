import {
  GEMINI_API_BASE,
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

function formatGlossarySection(glossary = []) {
  if (!Array.isArray(glossary) || glossary.length === 0) return "";
  const lines = glossary
    .filter((g) => g?.source && g?.target)
    .slice(0, 60)
    .map((g) => `- "${g.source}" => "${g.target}"${g.note ? ` (${g.note})` : ""}`);
  if (lines.length === 0) return "";
  return `\nTỪ ĐIỂN THUẬT NGỮ BẮT BUỘC:\n${lines.join("\n")}\n`;
}

function formatSeriesProfileSection(profile) {
  if (!profile) return "";
  const parts = [];
  if (profile.title) parts.push(`Tên bộ truyện: ${profile.title}`);
  if (profile.notes) parts.push(`Bối cảnh / ghi chú: ${profile.notes}`);
  if (Array.isArray(profile.characters) && profile.characters.length > 0) {
    const chars = profile.characters
      .filter((c) => c?.name || c?.pronoun)
      .map((c) => `- ${c.name || "Nhân vật"}: xưng hô "${c.pronoun || ""}"${c.note ? ` (${c.note})` : ""}`);
    if (chars.length > 0) parts.push(`KHÓA XƯNG HÔ NHÂN VẬT:\n${chars.join("\n")}`);
  }
  return parts.length > 0 ? `\nHỒ SƠ BỘ TRUYỆN HIỆN TẠI:\n${parts.join("\n")}\n` : "";
}

export function buildComicVisionPrompt({
  sourceLang = "auto",
  targetLang = "vi",
  comicStyle = "auto",
  includeSfx = true,
  contextText = "",
  seriesProfile = null,
  glossary = []
}) {
  const srcLabel = sourceLang === "auto" ? "Tự nhận diện ngôn ngữ gốc" : getLanguageName(sourceLang);
  const tgtLabel = getLanguageName(targetLang);
  const styleHint = getComicStyleHint(comicStyle);

  const sfxRule = includeSfx
    ? 'Bao gồm cả hiệu ứng âm thanh (type: "sfx") nếu có nghĩa rõ ràng và dịch thật ngắn gọn (1-3 từ).'
    : 'BỎ QUA hiệu ứng âm thanh/tiếng động vẽ trang trí nền (sfx), chỉ dịch bong bóng thoại, suy nghĩ và lời dẫn.';

  const contextSection = contextText
    ? `\nMẠCH THOẠI VỪA DỊCH GẦN NHẤT (giữ nhất quán ngữ cảnh & xưng hô):\n${contextText}\n`
    : "";

  return [
    `Bạn là biên dịch viên truyện tranh (Manga/Manhwa/Manhua/Webtoon/Comic) chuyên nghiệp.`,
    `Nhiệm vụ: Trong 1 bước duy nhất, phát hiện TOÀN BỘ vùng chữ trong ảnh, đọc OCR, xác định tọa độ box_2d chính xác và dịch sang ${tgtLabel}.`,
    `Ngôn ngữ nguồn: ${srcLabel}.`,
    `Văn phong: ${styleHint}`,
    formatSeriesProfileSection(seriesProfile),
    formatGlossarySection(glossary),
    contextSection,
    `QUY TẮC BẮT BUỘC:`,
    `1. Trả về JSON array thuần túy theo đúng schema: [{ "box_2d": [ymin, xmin, ymax, xmax], "type": "speech | thought | narration | sfx", "original": "...", "translated": "...", "bgColor": "#ffffff", "textColor": "#111111" }].`,
    `2. Tọa độ box_2d chuẩn hóa số nguyên thang 0-1000 ([ymin, xmin, ymax, xmax]) ôm sát trọn toàn bộ vùng chữ bên trong bong bóng thoại (không cắt sót chữ).`,
    `3. Bản dịch PHẢI SÚC TÍCH, TỰ NHIÊN như thoại truyện tranh xuất bản, độ dài tương xứng khung thoại — tuyệt đối không dịch dài dòng kiểu máy gây tràn bóng thoại.`,
    `4. Giữ đúng sắc thái cảm xúc (quát mắng, thì thầm, mỉa mai, kính ngữ, cổ trang/hiện đại) và khóa xưng hô xuyên suốt.`,
    `5. ${sfxRule}`,
    `6. bgColor là mã hex 6 ký tự màu nền bên trong bong bóng thoại; textColor là mã hex 6 ký tự màu chữ tương phản cao.`,
    `7. Nếu ảnh KHÔNG có chữ nào cần dịch, trả về đúng mảng rỗng: [].`
  ]
    .filter(Boolean)
    .join("\n");
}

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

export async function callGeminiGenerateContent({
  apiKey,
  model = "gemini-2.5-flash",
  contents,
  responseMimeType = null,
  responseSchema = null,
  temperature = 0.2,
  maxOutputTokens = 8192,
  signal = null,
  timeoutMs = 35000,
  fetchImpl = fetch
}) {
  const safeModel = String(model || "gemini-2.5-flash").trim().replace(/^models\//, "");
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(safeModel)}:generateContent`;

  const generationConfig = { temperature, maxOutputTokens };
  if (responseMimeType) generationConfig.responseMimeType = responseMimeType;
  if (responseSchema) generationConfig.responseSchema = responseSchema;

  const body = { contents, generationConfig };

  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort("Gemini request timeout"), timeoutMs);

  let mergedSignal = timeoutController.signal;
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
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify(body),
      signal: mergedSignal
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      let message = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(errText);
        if (parsed?.error?.message) message = `HTTP ${res.status}: ${parsed.error.message}`;
      } catch {
        if (errText) message = `HTTP ${res.status}: ${errText.slice(0, 220)}`;
      }
      const err = new Error(message);
      err.status = res.status;
      err.retryAfterMs = parseRetryAfterMs(res.headers?.get?.("retry-after"));
      throw err;
    }

    const data = await res.json();
    const candidate = data?.candidates?.[0];
    const finishReason = candidate?.finishReason;
    const parts = candidate?.content?.parts || [];
    const text = parts
      .filter((p) => typeof p?.text === "string" && !p.thought)
      .map((p) => p.text)
      .join("")
      .trim() || parts.map((p) => p?.text || "").join("").trim();

    if (!text) {
      if (finishReason === "SAFETY" || data?.promptFeedback?.blockReason) {
        const err = new Error(`Nội dung bị bộ lọc an toàn Gemini chặn (${finishReason || data.promptFeedback.blockReason}).`);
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
}

export const VISION_RESPONSE_SCHEMA = {
  type: "ARRAY",
  items: {
    type: "OBJECT",
    properties: {
      box_2d: {
        type: "ARRAY",
        items: { type: "INTEGER" }
      },
      type: {
        type: "STRING",
        enum: ["speech", "thought", "narration", "sfx"]
      },
      original: { type: "STRING" },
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

export async function translateComicImageWithPool(keyPool, params) {
  const prompt = buildComicVisionPrompt(params);
  const rawText = await keyPool.execute(
    (apiKey) =>
      callGeminiGenerateContent({
        apiKey,
        model: params.model,
        responseMimeType: "application/json",
        responseSchema: VISION_RESPONSE_SCHEMA,
        temperature: 0.15,
        maxOutputTokens: 4096,
        signal: params.signal,
        timeoutMs: 45000,
        fetchImpl: params.fetchImpl || fetch,
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: params.mimeType || "image/jpeg",
                  data: params.base64Data
                }
              }
            ]
          }
        ]
      }),
    { signal: params.signal }
  );

  const parsed = parseJsonLenient(rawText, []);
  return normalizeVisionBlocks(parsed, params.includeSfx !== false);
}

export async function translateTextBatchWithPool(keyPool, params) {
  const prompt = buildTextBatchPrompt(params);
  const rawText = await keyPool.execute(
    (apiKey) =>
      callGeminiGenerateContent({
        apiKey,
        model: params.model,
        responseMimeType: "application/json",
        responseSchema: TEXT_BATCH_RESPONSE_SCHEMA,
        temperature: 0.2,
        maxOutputTokens: 4096,
        signal: params.signal,
        timeoutMs: 35000,
        fetchImpl: params.fetchImpl || fetch,
        contents: [{ parts: [{ text: prompt }] }]
      }),
    { signal: params.signal }
  );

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
  return keyPool.execute(
    (apiKey) =>
      callGeminiGenerateContent({
        apiKey,
        model: params.model,
        temperature: 0.3,
        maxOutputTokens: 1024,
        signal: params.signal,
        timeoutMs: 25000,
        fetchImpl: params.fetchImpl || fetch,
        contents: [{ parts: [{ text: prompt }] }]
      }),
    { signal: params.signal }
  );
}

export async function testGeminiApiKey({ apiKey, model = "gemini-2.5-flash", fetchImpl = fetch }) {
  const t0 = Date.now();
  try {
    const out = await callGeminiGenerateContent({
      apiKey: String(apiKey || "").trim(),
      model,
      temperature: 0,
      maxOutputTokens: 16,
      timeoutMs: 15000,
      fetchImpl,
      contents: [{ parts: [{ text: "Reply with exact word: OK" }] }]
    });
    return {
      ok: true,
      latencyMs: Date.now() - t0,
      reply: out.slice(0, 32)
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - t0,
      status: err.status || 0,
      error: err.message || String(err)
    };
  }
}
