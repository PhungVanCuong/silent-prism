/**
 * Fault-tolerant Content-Script <-> MV3 Service Worker communication bridge.
 *
 * - Never calls bare chrome.runtime.sendMessage / chrome.runtime.connect without recovery
 * - Auto-wakes hibernated/restarted Service Worker via PING (up to 4 retries: 250 -> 600 -> 1200 -> 2000ms)
 * - Ref-counted 20s KEEP_ALIVE_PING heartbeat while jobs are active
 * - Short-lived per-job Port streaming with automatic reconnect (up to 3 attempts)
 * - Automatic fallback to non-streaming sendMessage (`TRANSLATE_COMIC_SLICE`) after 2 Port failures
 * - Detects `Extension context invalidated` and stops retrying immediately with clear F5 guidance
 */

export const WAKEUP_BACKOFF_MS = [250, 600, 1200, 2000];
export const KEEP_ALIVE_INTERVAL_MS = 20000;
export const CONTEXT_INVALIDATED_MESSAGE = "Extension vừa cập nhật, hãy F5 tải lại trang";

export function isContextInvalidatedError(err) {
  const msg = String(err?.message || err || "");
  return /extension context invalidated|context invalidated/i.test(msg);
}

export function isDisconnectError(err) {
  if (isContextInvalidatedError(err)) return false;
  const msg = String(err?.message || err || "");
  return /could not establish connection|receiving end does not exist|message port closed|port.*disconnected|disconnected|back\/forward cache|bfcache|mất kết nối/i.test(
    msg
  );
}

function makeContextInvalidatedError() {
  const err = new Error(CONTEXT_INVALIDATED_MESSAGE);
  err.code = "CONTEXT_INVALIDATED";
  return err;
}

function defaultSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error(signal.reason || "Aborted");
      err.name = "AbortError";
      return reject(err);
    }
    const timer = setTimeout(resolve, ms);
    if (signal) {
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          const err = new Error(signal.reason || "Aborted");
          err.name = "AbortError";
          reject(err);
        },
        { once: true }
      );
    }
  });
}

/**
 * Factory creating an isolated RuntimeBridge instance (easily testable in Node.js with mocks).
 */
export function createRuntimeBridge(options = {}) {
  const getRuntime = options.getRuntime || (() => globalThis.chrome?.runtime);
  const sleep = options.sleep || defaultSleep;
  const wakeupDelays = options.wakeupDelays || WAKEUP_BACKOFF_MS;
  const keepAliveIntervalMs = options.keepAliveIntervalMs ?? KEEP_ALIVE_INTERVAL_MS;

  let keepAliveRefCount = 0;
  let keepAliveTimer = null;
  let contextInvalidated = false;

  function rawSendMessage(payload, timeoutMs = 45000) {
    return new Promise((resolve, reject) => {
      const rt = getRuntime();
      if (!rt || typeof rt.sendMessage !== "function" || !rt.id) {
        contextInvalidated = true;
        return reject(makeContextInvalidatedError());
      }

      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const err = new Error("Hết thời gian chờ phản hồi Service Worker");
        err.name = "TimeoutError";
        err.code = "IPC_TIMEOUT";
        reject(err);
      }, timeoutMs);

      const finish = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(val);
      };

      try {
        const maybePromise = rt.sendMessage(payload, (response) => {
          const lastErr = rt.lastError;
          if (lastErr) {
            const err = new Error(lastErr.message || "Runtime message error");
            if (isContextInvalidatedError(err)) {
              contextInvalidated = true;
              return finish(reject, makeContextInvalidatedError());
            }
            return finish(reject, err);
          }
          finish(resolve, response);
        });
        if (maybePromise && typeof maybePromise.then === "function") {
          maybePromise.then(
            (res) => finish(resolve, res),
            (err) => {
              if (isContextInvalidatedError(err)) {
                contextInvalidated = true;
                return finish(reject, makeContextInvalidatedError());
              }
              finish(reject, err);
            }
          );
        }
      } catch (err) {
        if (isContextInvalidatedError(err)) {
          contextInvalidated = true;
          return finish(reject, makeContextInvalidatedError());
        }
        finish(reject, err);
      }
    });
  }

  /**
   * Sends a lightweight PING to verify/wake the MV3 Service Worker.
   * Retries up to 4 times (250ms -> 600ms -> 1200ms -> 2000ms) on disconnect errors.
   */
  async function ensureServiceWorkerAwake({ signal = null } = {}) {
    if (contextInvalidated) throw makeContextInvalidatedError();

    let lastErr = null;
    for (let attempt = 0; attempt <= wakeupDelays.length; attempt++) {
      if (signal?.aborted) {
        const err = new Error(signal.reason || "Aborted");
        err.name = "AbortError";
        throw err;
      }
      try {
        const res = await rawSendMessage({ type: "PING", ts: Date.now() }, 6000);
        if (res?.ok) return true;
        // Any response object proves SW is alive
        if (res !== undefined) return true;
      } catch (err) {
        lastErr = err;
        if (isContextInvalidatedError(err)) {
          contextInvalidated = true;
          throw makeContextInvalidatedError();
        }
        if (!isDisconnectError(err) && err?.code !== "IPC_TIMEOUT") {
          throw err;
        }
      }

      if (attempt < wakeupDelays.length) {
        await sleep(wakeupDelays[attempt], signal);
      }
    }

    const err = new Error(lastErr?.message || "Không thể đánh thức Service Worker sau nhiều lần thử.");
    err.code = "SW_UNREACHABLE";
    throw err;
  }

  /**
   * Sends a message to Service Worker with automatic wake-up and retry on disconnect.
   */
  async function sendMessageSafe(payload, { retries = 3, timeoutMs = 45000, signal = null } = {}) {
    if (contextInvalidated) throw makeContextInvalidatedError();

    let lastErr = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (signal?.aborted) {
        const err = new Error(signal.reason || "Aborted");
        err.name = "AbortError";
        throw err;
      }
      try {
        return await rawSendMessage(payload, timeoutMs);
      } catch (err) {
        lastErr = err;
        if (isContextInvalidatedError(err)) {
          contextInvalidated = true;
          throw makeContextInvalidatedError();
        }
        if (isDisconnectError(err) && attempt < retries) {
          await ensureServiceWorkerAwake({ signal });
          continue;
        }
        throw err;
      }
    }
    throw lastErr || new Error("Gửi thông điệp tới Service Worker thất bại.");
  }

  function startKeepAlive() {
    keepAliveRefCount++;
    if (keepAliveTimer || keepAliveIntervalMs <= 0) return;
    keepAliveTimer = setInterval(() => {
      if (contextInvalidated || keepAliveRefCount <= 0) {
        clearInterval(keepAliveTimer);
        keepAliveTimer = null;
        return;
      }
      rawSendMessage({ type: "KEEP_ALIVE_PING", ts: Date.now() }, 5000).catch((err) => {
        if (isContextInvalidatedError(err)) {
          contextInvalidated = true;
          clearInterval(keepAliveTimer);
          keepAliveTimer = null;
        }
      });
    }, keepAliveIntervalMs);
  }

  function stopKeepAlive() {
    keepAliveRefCount = Math.max(0, keepAliveRefCount - 1);
    if (keepAliveRefCount === 0 && keepAliveTimer) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
  }

  function openSingleShotStreamPort(payload, { onBubble, onStatus, signal, timeoutMs = 45000, onPortCreated } = {}) {
    return new Promise((resolve, reject) => {
      if (contextInvalidated) return reject(makeContextInvalidatedError());
      if (signal?.aborted) {
        const err = new Error(signal.reason || "Aborted");
        err.name = "AbortError";
        return reject(err);
      }

      const rt = getRuntime();
      if (!rt || typeof rt.connect !== "function" || !rt.id) {
        contextInvalidated = true;
        return reject(makeContextInvalidatedError());
      }

      let port;
      try {
        port = rt.connect({ name: "wipe-comic-stream" });
      } catch (err) {
        if (isContextInvalidatedError(err)) {
          contextInvalidated = true;
          return reject(makeContextInvalidatedError());
        }
        return reject(err);
      }

      if (typeof onPortCreated === "function") onPortCreated(port);

      let settled = false;
      let isDisconnected = false;

      const timer = setTimeout(() => {
        finish(
          reject,
          Object.assign(new Error("Hết thời gian chờ stream (45s)"), {
            name: "TimeoutError",
            code: "JOB_TIMEOUT"
          })
        );
      }, timeoutMs);

      const cleanup = () => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onAbort);
        if (!isDisconnected) {
          isDisconnected = true;
          try {
            port.disconnect();
          } catch {
            // ignore
          }
        }
      };

      const finish = (fn, val) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn(val);
      };

      const onAbort = () => {
        finish(reject, Object.assign(new Error(signal.reason || "Aborted"), { name: "AbortError" }));
      };
      if (signal) signal.addEventListener("abort", onAbort, { once: true });

      port.onMessage.addListener((msg) => {
        if (settled) return;
        if (msg?.type === "BUBBLE_ITEM" && msg.item) {
          onBubble?.(msg.item, msg.imgId);
        } else if (msg?.type === "BUBBLE" && msg.bubble) {
          onBubble?.(msg.bubble, msg.imgId);
        } else if (msg?.type === "STATUS" && msg.text) {
          onStatus?.(msg.text);
        } else if (msg?.type === "DONE") {
          finish(resolve, {
            blocks: msg.blocks || [],
            safetyBlocked: Boolean(msg.safetyBlocked),
            model: msg.model || null
          });
        } else if (msg?.type === "ERROR") {
          const err = new Error(msg.error || "Lỗi stream Gemini Vision");
          err.status = msg.status || 0;
          err.code = msg.code || null;
          err.name = msg.name || "Error";
          err.retryAfterMs = msg.retryAfterMs || 0;
          err.fatalExhausted = Boolean(msg.fatalExhausted);
          err.diagnostics = msg.diagnostics || null;
          err.keySummary = msg.keySummary || "";
          err.sharedProjectWarning = msg.sharedProjectWarning || null;
          finish(reject, err);
        }
      });

      port.onDisconnect.addListener(() => {
        isDisconnected = true;
        const rawErrMsg = rt.lastError?.message || "Port disconnected before DONE";
        if (settled) return;
        const err = new Error(rawErrMsg);
        if (isContextInvalidatedError(err)) {
          contextInvalidated = true;
          return finish(reject, makeContextInvalidatedError());
        }
        err.code = "PORT_DISCONNECTED";
        finish(reject, err);
      });

      try {
        port.postMessage({ type: "STREAM_COMIC_SLICE", ...payload });
      } catch (err) {
        if (isContextInvalidatedError(err)) {
          contextInvalidated = true;
          return finish(reject, makeContextInvalidatedError());
        }
        finish(reject, err);
      }
    });
  }

  /**
   * Streams one comic slice with automatic SW wake-up, up to 2 Port attempts,
   * and automatic fallback to non-streaming `TRANSLATE_COMIC_SLICE` via `sendMessageSafe`
   * on the 3rd attempt when Port connections fail repeatedly.
   */
  async function streamComicSliceWithRecovery(
    payload,
    { onBubble = null, onStatus = null, onPortCreated = null, signal = null, timeoutMs = 45000 } = {}
  ) {
    if (contextInvalidated) throw makeContextInvalidatedError();

    startKeepAlive();
    try {
      await ensureServiceWorkerAwake({ signal });

      let portDisconnectFailures = 0;
      let lastErr = null;

      // Attempts 1 & 2: per-job streaming Port
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (signal?.aborted) {
          throw Object.assign(new Error(signal.reason || "Aborted"), { name: "AbortError" });
        }
        try {
          return await openSingleShotStreamPort(payload, {
            onBubble,
            onStatus,
            onPortCreated,
            signal,
            timeoutMs
          });
        } catch (err) {
          lastErr = err;
          if (err?.name === "AbortError") throw err;
          if (isContextInvalidatedError(err) || err?.code === "CONTEXT_INVALIDATED") {
            contextInvalidated = true;
            throw makeContextInvalidatedError();
          }
          const isChannelFailure =
            err?.code === "PORT_DISCONNECTED" ||
            err?.code === "CHUNK_IDLE_TIMEOUT" ||
            err?.code === "JOB_TIMEOUT" ||
            isDisconnectError(err);

          if (!isChannelFailure) {
            // Non-channel error (e.g., 401/403/404/NO_API_KEYS/429 exhausted) — do not mask
            throw err;
          }

          portDisconnectFailures++;
          onStatus?.("Đang kết nối lại...");
          await ensureServiceWorkerAwake({ signal });
        }
      }

      // Attempt 3: Automatic Non-Streaming Fallback via sendMessageSafe
      if (portDisconnectFailures >= 2) {
        onStatus?.("Đang chuyển chế độ dự phòng...");
        const res = await sendMessageSafe(
          { type: "TRANSLATE_COMIC_SLICE", ...payload },
          { retries: 2, timeoutMs, signal }
        );
        if (!res?.ok) {
          const err = new Error(res?.error || lastErr?.message || "Lỗi dịch ảnh (chế độ dự phòng)");
          err.status = res?.status || 0;
          err.code = res?.code || null;
          err.fatalExhausted = Boolean(res?.fatalExhausted);
          err.diagnostics = res?.diagnostics || null;
          err.keySummary = res?.keySummary || "";
          err.sharedProjectWarning = res?.sharedProjectWarning || null;
          throw err;
        }
        const blocks = res.blocks || [];
        for (const b of blocks) {
          onBubble?.(b, payload.imgId);
        }
        return {
          blocks,
          safetyBlocked: Boolean(res.safetyBlocked),
          model: res.model || null,
          usedFallback: true
        };
      }

      throw lastErr || new Error("Không thể dịch tấm ảnh.");
    } finally {
      stopKeepAlive();
    }
  }

  function resetState() {
    contextInvalidated = false;
    keepAliveRefCount = 0;
    if (keepAliveTimer) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
  }

  return {
    ensureServiceWorkerAwake,
    sendMessageSafe,
    streamComicSliceWithRecovery,
    startKeepAlive,
    stopKeepAlive,
    isContextInvalidated: () => contextInvalidated,
    resetState
  };
}

export const runtimeBridge = createRuntimeBridge();
export const ensureServiceWorkerAwake = (opts) => runtimeBridge.ensureServiceWorkerAwake(opts);
export const sendMessageSafe = (payload, opts) => runtimeBridge.sendMessageSafe(payload, opts);
export const streamComicSliceWithRecovery = (payload, opts) =>
  runtimeBridge.streamComicSliceWithRecovery(payload, opts);
