/**
 * Exact 100% Error Diagnostics & Classification Engine (`errorDiagnostics.js`).
 *
 * Parses full Google Gemini REST JSON error payloads (`error.code`, `error.status`,
 * `error.message`, `error.details[]` including `QuotaFailure`, `RetryInfo`, `ErrorInfo`)
 * plus network/CORS/Service-Worker/Image failures into 9 canonical error codes so the
 * scheduler NEVER makes users wait 18s on an exhausted daily quota or dead key!
 */

export const ERROR_CODES = Object.freeze({
  QUOTA_DAILY_EXHAUSTED: "QUOTA_DAILY_EXHAUSTED",
  TOKEN_LIMIT_EXCEEDED: "TOKEN_LIMIT_EXCEEDED",
  RATE_LIMIT_RPM: "RATE_LIMIT_RPM",
  REQUEST_SEND_FAILED: "REQUEST_SEND_FAILED",
  AUTH_KEY_INVALID: "AUTH_KEY_INVALID",
  MODEL_NOT_FOUND: "MODEL_NOT_FOUND",
  BAD_REQUEST_400: "BAD_REQUEST_400",
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
  SAFETY_BLOCKED: "SAFETY_BLOCKED"
});

export function parseDurationSecondsMs(durationStr) {
  if (!durationStr) return null;
  const s = String(durationStr).trim();
  const m = s.match(/^(\d+(?:\.\d+)?)\s*s$/i);
  if (m) return Math.round(parseFloat(m[1]) * 1000);
  const ms = s.match(/^(\d+(?:\.\d+)?)\s*ms$/i);
  if (ms) return Math.round(parseFloat(ms[1]));
  const num = Number(s);
  if (Number.isFinite(num) && num >= 0) return Math.round(num * 1000);
  const dateMs = Date.parse(s);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - Date.now());
  return null;
}

/**
 * Safely parses full Google API JSON error payload without truncating anything.
 */
export function parseGoogleErrorBody(rawBody) {
  const result = {
    googleCode: 0,
    googleStatus: "",
    googleMessage: "",
    quotaViolations: [],
    retryDelayMs: null,
    errorReason: "",
    rawText: String(rawBody || "")
  };
  if (!rawBody) return result;

  let parsed = null;
  if (typeof rawBody === "object") {
    parsed = rawBody;
  } else {
    try {
      parsed = JSON.parse(String(rawBody));
    } catch {
      result.googleMessage = String(rawBody).trim();
      return result;
    }
  }

  const errObj = parsed?.error || parsed;
  if (!errObj || typeof errObj !== "object") return result;

  result.googleCode = Number(errObj.code) || 0;
  result.googleStatus = String(errObj.status || "").trim();
  result.googleMessage = String(errObj.message || "").trim();

  const details = Array.isArray(errObj.details) ? errObj.details : [];
  for (const d of details) {
    if (!d || typeof d !== "object") continue;
    const type = String(d["@type"] || "");

    if (type.includes("QuotaFailure") || Array.isArray(d.violations)) {
      const violations = Array.isArray(d.violations) ? d.violations : [];
      for (const v of violations) {
        result.quotaViolations.push({
          quotaMetric: String(v?.quotaMetric || ""),
          quotaId: String(v?.quotaId || ""),
          quotaValue: v?.quotaValue ?? null,
          description: String(v?.description || ""),
          quotaDimensions: v?.quotaDimensions || {}
        });
      }
    }

    if (type.includes("RetryInfo") || d.retryDelay) {
      const ms = parseDurationSecondsMs(d.retryDelay);
      if (Number.isFinite(ms) && ms > 0) result.retryDelayMs = ms;
    }

    if (type.includes("ErrorInfo") || d.reason) {
      if (d.reason && !result.errorReason) {
        result.errorReason = String(d.reason).trim();
      }
    }
  }

  return result;
}

/**
 * Classifies ANY Gemini API / network / image / extension error into one of the 9 exact codes
 * with full untruncated raw message and clear Vietnamese explanation.
 */
export function classifyGeminiError(err, context = {}) {
  const keyIndex = Number.isFinite(context.keyIndex) ? context.keyIndex : null;
  const keyLabel = keyIndex !== null ? `Key #${keyIndex + 1}` : context.keyId || "API Key";
  const model = String(context.model || err?.model || "").trim();
  const modelLabel = model || "Gemini";
  const pageNumber = Number.isFinite(context.pageNumber) ? context.pageNumber : null;

  const parsed = parseGoogleErrorBody(err?.rawBody || err?.responseBody || err?.googleError || "");
  const httpStatus = Number(err?.status || parsed.googleCode) || 0;
  const rawMessage =
    parsed.googleMessage ||
    String(err?.rawMessage || err?.message || err || "Lỗi không xác định").trim();

  const quotaBlob = parsed.quotaViolations
    .map((v) => `${v.quotaId} ${v.quotaMetric} ${v.description} ${v.quotaValue ?? ""}`)
    .join(" ");
  const combined = `${rawMessage} ${parsed.googleStatus} ${parsed.errorReason} ${quotaBlob}`.trim();
  const lower = combined.toLowerCase();

  const finishReason = String(context.finishReason || err?.finishReason || "").toUpperCase();
  const blockReason = String(context.blockReason || err?.blockReason || "").toUpperCase();

  const base = {
    httpStatus,
    keyIndex,
    keyId: context.keyId || null,
    model,
    rawMessage,
    googleStatus: parsed.googleStatus,
    errorReason: parsed.errorReason,
    quotaViolations: parsed.quotaViolations,
    retryDelayMs: parsed.retryDelayMs ?? (Number(err?.retryAfterMs) || null),
    fatalIfAllExhausted: false
  };

  // 1. SAFETY_BLOCKED
  if (
    err?.code === "SAFETY_BLOCK" ||
    err?.code === ERROR_CODES.SAFETY_BLOCKED ||
    /^(SAFETY|PROHIBITED_CONTENT|RECITATION|BLOCKLIST)$/.test(finishReason) ||
    /^(SAFETY|PROHIBITED_CONTENT|RECITATION|BLOCKLIST|OTHER)$/.test(blockReason)
  ) {
    const why = blockReason || finishReason || "SAFETY";
    return {
      ...base,
      code: ERROR_CODES.SAFETY_BLOCKED,
      retryable: false,
      pairState: null,
      subReason: why,
      title: "Ảnh bị bộ lọc an toàn chặn",
      userMessage: `🛡 ${pageNumber ? `Ảnh #${pageNumber}` : "Ảnh"} bị bộ lọc an toàn của Gemini từ chối xử lý (${why}).`
    };
  }

  // 2. MODEL_NOT_FOUND (HTTP 404)
  if (httpStatus === 404 || parsed.googleStatus === "NOT_FOUND") {
    return {
      ...base,
      code: ERROR_CODES.MODEL_NOT_FOUND,
      retryable: true,
      pairState: null,
      subReason: "NOT_FOUND",
      title: `Model ${modelLabel} không khả dụng (404)`,
      userMessage: `🔄 Model ${modelLabel} không còn hỗ trợ — tự động chuyển sang model khả dụng khác.`
    };
  }

  // 3. AUTH_KEY_INVALID (401 / 403 / API_KEY_INVALID / region unsupported)
  const isAuthErr =
    httpStatus === 401 ||
    httpStatus === 403 ||
    parsed.errorReason === "API_KEY_INVALID" ||
    parsed.googleStatus === "PERMISSION_DENIED" ||
    parsed.googleStatus === "UNAUTHENTICATED" ||
    (httpStatus === 400 && /api[_\s]?key|api key not valid|invalid api key/i.test(combined)) ||
    /user location is not supported/i.test(combined);

  if (isAuthErr) {
    let subReason = "API_KEY_INVALID";
    let detailVi = "Key sai hoặc đã bị thu hồi";
    if (/user location is not supported/i.test(combined)) {
      subReason = "REGION_BLOCKED";
      detailVi = "Khu vực địa lý không được Gemini hỗ trợ (cần bật WARP / VPN)";
    } else if (httpStatus === 403 || parsed.googleStatus === "PERMISSION_DENIED") {
      subReason = "PERMISSION_DENIED";
      detailVi = "Key bị từ chối quyền hoặc chưa bật Generative Language API";
    }
    return {
      ...base,
      code: ERROR_CODES.AUTH_KEY_INVALID,
      retryable: false,
      pairState: "invalid",
      subReason,
      fatalIfAllExhausted: true,
      title: `🔑 ${keyLabel} không hợp lệ (${httpStatus || 403})`,
      userMessage: `🔑 ${keyLabel} không hợp lệ hoặc bị từ chối quyền (${detailVi}).`
    };
  }

  // 4. MAX_TOKENS (finishReason or HTTP 400 token overflow)
  const isMaxTokensOverflow =
    finishReason === "MAX_TOKENS" ||
    (httpStatus === 400 &&
      /exceeds the maximum number of tokens|maximum.*token|too many tokens|input token count/i.test(combined));
  if (isMaxTokensOverflow) {
    return {
      ...base,
      code: ERROR_CODES.TOKEN_LIMIT_EXCEEDED,
      retryable: true,
      pairState: null,
      subReason: "MAX_TOKENS",
      title: `🪙 Vượt giới hạn Token (${keyLabel})`,
      userMessage: `🪙 Vượt giới hạn Token (Max Tokens) ở ${keyLabel} — đã tự giảm cỡ ảnh / tách lát.`
    };
  }

  // 5. HTTP 429 Deep Classification: QUOTA_DAILY_EXHAUSTED vs TOKEN_LIMIT_EXCEEDED (TPM) vs RATE_LIMIT_RPM
  if (httpStatus === 429 || parsed.googleStatus === "RESOURCE_EXHAUSTED") {
    const isDailyOrZeroQuota =
      /perday|requestsperday|generaterequestsperday|free_tier_requests.*day|daily/i.test(combined) ||
      /limit:\s*0\b/i.test(combined) ||
      /exceeded your current quota|check your plan and billing|billing/i.test(combined) ||
      parsed.quotaViolations.some(
        (v) =>
          /day|daily/i.test(`${v.quotaId} ${v.quotaMetric}`) ||
          String(v.quotaValue) === "0"
      );

    if (isDailyOrZeroQuota) {
      return {
        ...base,
        code: ERROR_CODES.QUOTA_DAILY_EXHAUSTED,
        retryable: false,
        pairState: "daily_exhausted",
        retryDelayMs: null,
        subReason: "DAILY_QUOTA_EXHAUSTED",
        fatalIfAllExhausted: true,
        title: `⛔ Hết hạn mức ngày / Quota (${keyLabel} • ${modelLabel})`,
        userMessage: `⛔ Hết hạn mức / Quota ngày (${keyLabel} • ${modelLabel}). Không thể dịch tiếp bằng cặp này — hãy thêm Key từ Project khác hoặc chờ Google reset hạn mức.`
      };
    }

    const isTpmLimit =
      /tokensperminute|input.*token|token.*limit|token.*count|\btpm\b|generatecontentinputtokens/i.test(
        combined
      ) ||
      parsed.quotaViolations.some((v) => /token/i.test(`${v.quotaId} ${v.quotaMetric}`));

    if (isTpmLimit) {
      const delayMs = Math.max(1500, Math.min(12000, base.retryDelayMs || 6000));
      return {
        ...base,
        code: ERROR_CODES.TOKEN_LIMIT_EXCEEDED,
        retryable: true,
        pairState: "token_exhausted",
        retryDelayMs: delayMs,
        subReason: "TPM",
        title: `🪙 Vượt giới hạn Token/phút (TPM) ở ${keyLabel}`,
        userMessage: `🪙 Vượt giới hạn Token (TPM) ở ${keyLabel} (${modelLabel}). Đã tự chuyển Key / Model dự phòng.`
      };
    }

    // Standard RPM rate limit (RequestsPerMinute) — cap wait cleanly <= 12s!
    const rpmDelayMs = base.retryDelayMs
      ? Math.max(1000, Math.min(12000, base.retryDelayMs))
      : null;
    const secs = Math.max(1, Math.ceil((rpmDelayMs || 4000) / 1000));
    return {
      ...base,
      code: ERROR_CODES.RATE_LIMIT_RPM,
      retryable: true,
      pairState: "rpm_cooldown",
      retryDelayMs: rpmDelayMs,
      subReason: "RPM",
      title: `⏳ Chạm giới hạn tốc độ/phút (RPM)`,
      userMessage: `⏳ Chạm giới hạn tốc độ/phút (RPM) trên ${keyLabel} (${modelLabel}) — tự đổi Key/Model hoặc chạy lại sau ${secs}s.`
    };
  }

  // 6. BAD_REQUEST_400 (non-key, non-token)
  if (httpStatus === 400) {
    return {
      ...base,
      code: ERROR_CODES.BAD_REQUEST_400,
      retryable: false,
      pairState: null,
      subReason: parsed.googleStatus || "INVALID_ARGUMENT",
      title: "⚠ Lỗi tham số yêu cầu (HTTP 400)",
      userMessage: `⚠ Lỗi tham số yêu cầu (HTTP 400): ${rawMessage}`
    };
  }

  // 7. SERVICE_UNAVAILABLE (500 / 502 / 503 / 504)
  if (
    httpStatus === 500 ||
    httpStatus === 502 ||
    httpStatus === 503 ||
    httpStatus === 504 ||
    /overloaded|unavailable/i.test(parsed.googleStatus)
  ) {
    return {
      ...base,
      code: ERROR_CODES.SERVICE_UNAVAILABLE,
      retryable: true,
      pairState: "rpm_cooldown",
      retryDelayMs: 2500,
      subReason: parsed.googleStatus || `HTTP_${httpStatus || 503}`,
      title: `☁ Máy chủ Google Gemini quá tải tạm thời (HTTP ${httpStatus || 503})`,
      userMessage: `☁ Máy chủ Google Gemini đang quá tải tạm thời (HTTP ${httpStatus || 503}). Đang tự đổi Key/Model hoặc thử lại nhanh.`
    };
  }

  // 8. REQUEST_SEND_FAILED (Network, Timeout, SW disconnect, CORS/Image read failure)
  let subReason = "NETWORK_ERROR";
  let detailVi = "Không thể kết nối tới máy chủ generativelanguage.googleapis.com";

  if (
    err?.name === "TimeoutError" ||
    err?.code === "JOB_TIMEOUT" ||
    err?.code === "CHUNK_IDLE_TIMEOUT" ||
    err?.code === "IPC_TIMEOUT" ||
    /timeout|hết thời gian chờ/i.test(lower)
  ) {
    subReason = "TIMEOUT";
    detailVi = "Hết thời gian chờ phản hồi từ Gemini (Timeout)";
  } else if (
    err?.code === "SW_UNREACHABLE" ||
    err?.code === "PORT_DISCONNECTED" ||
    /could not establish connection|receiving end|service worker|port disconnected|mất kết nối/i.test(lower)
  ) {
    subReason = "SW_DISCONNECTED";
    detailVi = "Mất kết nối Service Worker";
  } else if (
    err?.code === "INVALID_IMAGE_PAYLOAD" ||
    /không đọc được ảnh|không thể tải ảnh|securityerror|tainted canvas|hotlink|blob:|ảnh chưa tải xong/i.test(lower)
  ) {
    subReason = "IMAGE_READ_FAILED";
    detailVi = "Không đọc được dữ liệu ảnh gốc (CORS / Hotlink / Ảnh chưa tải)";
  } else if (
    /err_internet_disconnected|offline|networkerror|failed to fetch|err_name_not_resolved|err_connection_reset|load failed/i.test(lower) ||
    err instanceof TypeError
  ) {
    subReason = "OFFLINE_OR_BLOCKED";
    detailVi = "Mất mạng hoặc bị chặn kết nối tới generativelanguage.googleapis.com";
  } else if (err?.code === "NO_API_KEYS") {
    return {
      ...base,
      code: ERROR_CODES.AUTH_KEY_INVALID,
      retryable: false,
      pairState: "invalid",
      subReason: "NO_API_KEYS",
      fatalIfAllExhausted: true,
      title: "🔑 Chưa nhập Gemini API Key",
      userMessage: "🔑 Chưa nhập API Key Gemini miễn phí — hãy thêm Key từ Google AI Studio trong Cài đặt."
    };
  }

  return {
    ...base,
    code: ERROR_CODES.REQUEST_SEND_FAILED,
    retryable: subReason !== "IMAGE_READ_FAILED",
    pairState: null,
    subReason,
    fatalIfAllExhausted: subReason === "OFFLINE_OR_BLOCKED",
    title: "📡 Không gửi được yêu cầu dịch",
    userMessage: `📡 Không gửi được yêu cầu dịch: ${detailVi}.`
  };
}

/**
 * Formats a clean copyable technical diagnostic block for the Diagnostic Drawer (`📋 Copy lỗi`).
 */
export function formatDiagnosticLog(diag = {}) {
  const lines = [
    `Error Code : ${diag.code || "UNKNOWN"}`,
    `HTTP Code  : ${diag.httpStatus || 0}`,
    `Sub Reason : ${diag.subReason || "-"}`,
    `Model      : ${diag.model || "-"}`,
    `API Key    : ${diag.keyIndex !== null && diag.keyIndex !== undefined ? `Key #${diag.keyIndex + 1}` : diag.keyId || "-"}`,
    `Message    : ${diag.userMessage || "-"}`,
    `Raw Google : ${diag.rawMessage || "-"}`
  ];
  return lines.join("\n");
}
