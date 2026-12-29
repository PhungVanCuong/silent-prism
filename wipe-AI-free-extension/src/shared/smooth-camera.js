/**
 * 60fps Zero-Jerk Smooth Camera Controller (`requestAnimationFrame` + `EaseInOutCubic`).
 *
 * - NEVER uses `element.scrollIntoView()` (avoids jerky browser jumps).
 * - Auto-detects the real vertical scroll container (`window` or inner `overflow-y: auto/scroll`
 *   reader container such as MANGA Plus / WEBTOON).
 * - Targets placing the currently spoken speech bubble cleanly at ~40% (38%–42%) from top
 *   of the viewport so both character expressions and dialogue remain clearly visible.
 * - Skips micro-scrolls smaller than `60px` to prevent visual jitter.
 * - Immediately cancels any active pan animation if the user scrolls manually (wheel / touch).
 */

export function easeInOutCubic(t) {
  const x = Math.max(0, Math.min(1, Number(t) || 0));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Pure camera scroll solver (unit-testable without DOM).
 */
export function computeCameraTargetScroll({
  currentScrollTop,
  viewportHeight,
  maxScrollTop,
  bubbleViewportCenterY,
  focusRatio = 0.4,
  deadzonePx = 60,
  minDurationMs = 380,
  maxDurationMs = 750
}) {
  const vh = Math.max(100, Number(viewportHeight) || 800);
  const cur = Math.max(0, Number(currentScrollTop) || 0);
  const maxScroll = Math.max(0, Number(maxScrollTop) || 0);
  const desiredY = vh * focusRatio;
  const delta = Number(bubbleViewportCenterY) - desiredY;

  if (!Number.isFinite(delta) || Math.abs(delta) < deadzonePx) {
    return {
      shouldScroll: false,
      targetScrollTop: cur,
      distance: Math.abs(delta || 0),
      durationMs: 0
    };
  }

  const targetScrollTop = Math.max(0, Math.min(maxScroll, Math.round(cur + delta)));
  const distance = Math.abs(targetScrollTop - cur);
  if (distance < 4) {
    return {
      shouldScroll: false,
      targetScrollTop: cur,
      distance,
      durationMs: 0
    };
  }

  const durationMs = Math.round(
    Math.max(minDurationMs, Math.min(maxDurationMs, 330 + distance * 0.42))
  );

  return {
    shouldScroll: true,
    targetScrollTop,
    distance,
    durationMs
  };
}

/**
 * Auto-detects the actual scrollable container owning `el`.
 * Returns `null` to signify the primary document window scroll.
 */
export function findScrollContainer(el) {
  if (!el || typeof window === "undefined") return null;
  let node = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    try {
      const style = window.getComputedStyle(node);
      const oy = style.overflowY;
      if (
        (oy === "auto" || oy === "scroll" || oy === "overlay") &&
        node.scrollHeight > node.clientHeight + 24 &&
        node.clientHeight >= 200
      ) {
        return node;
      }
    } catch {
      // ignore
    }
    node = node.parentElement;
  }
  return null;
}

export class SmoothCameraController {
  constructor(options = {}) {
    this._enabled = options.enabled !== false;
    this._focusRatio = options.focusRatio ?? 0.4;
    this._deadzonePx = options.deadzonePx ?? 60;
    this._raf = options.requestAnimationFrame || ((fn) => globalThis.requestAnimationFrame(fn));
    this._caf = options.cancelAnimationFrame || ((id) => globalThis.cancelAnimationFrame(id));
    this._now = options.now || (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    this._rafId = null;
    this._animating = false;
    this._boundTarget = null;
    this._onUserInteract = () => this.cancel();
  }

  get enabled() {
    return this._enabled;
  }

  setEnabled(enabled) {
    this._enabled = Boolean(enabled);
    if (!this._enabled) this.cancel();
  }

  get isAnimating() {
    return this._animating;
  }

  /**
   * Smoothly pans the real scroll container so `bubbleViewportCenterY` lands gently
   * at ~40% of the viewport height (or custom `focusRatio` / `force: true` for explicit error jump).
   */
  panToBubble({
    anchorEl = null,
    bubbleViewportCenterY,
    scrollContainer = undefined,
    force = false,
    focusRatio = null,
    deadzonePx = null
  } = {}) {
    if (!this._enabled && !force) return false;

    const container =
      scrollContainer !== undefined
        ? scrollContainer
        : anchorEl
          ? findScrollContainer(anchorEl)
          : null;

    let currentScrollTop;
    let viewportHeight;
    let maxScrollTop;
    let relCenterY = bubbleViewportCenterY;

    if (container && typeof container.scrollTop === "number") {
      const cRect = container.getBoundingClientRect?.() || { top: 0, height: container.clientHeight };
      currentScrollTop = container.scrollTop;
      viewportHeight = container.clientHeight || cRect.height || 800;
      maxScrollTop = Math.max(0, container.scrollHeight - viewportHeight);
      relCenterY = bubbleViewportCenterY - (cRect.top || 0);
    } else if (typeof window !== "undefined") {
      const docEl = document.scrollingElement || document.documentElement;
      currentScrollTop = window.scrollY ?? docEl?.scrollTop ?? 0;
      viewportHeight = window.innerHeight || docEl?.clientHeight || 800;
      maxScrollTop = Math.max(0, (docEl?.scrollHeight || 0) - viewportHeight);
    } else {
      return false;
    }

    const plan = computeCameraTargetScroll({
      currentScrollTop,
      viewportHeight,
      maxScrollTop,
      bubbleViewportCenterY: relCenterY,
      focusRatio: focusRatio ?? this._focusRatio,
      deadzonePx: deadzonePx ?? this._deadzonePx
    });

    if (!plan.shouldScroll) return false;

    this.cancel();
    this._bindUserInterrupt(container || (typeof window !== "undefined" ? window : null));

    const startY = currentScrollTop;
    const endY = plan.targetScrollTop;
    const diff = endY - startY;
    const duration = plan.durationMs;
    const startTime = this._now();
    this._animating = true;

    const applyScroll = (val) => {
      if (container && typeof container.scrollTop === "number") {
        container.scrollTop = val;
      } else if (typeof window !== "undefined") {
        window.scrollTo({ top: val, behavior: "instant" });
      }
    };

    const tick = (ts) => {
      if (!this._animating) return;
      const elapsed = Math.max(0, (ts || this._now()) - startTime);
      const t = duration > 0 ? Math.min(1, elapsed / duration) : 1;
      const eased = easeInOutCubic(t);
      applyScroll(startY + diff * eased);

      if (t < 1) {
        this._rafId = this._raf(tick);
      } else {
        this.cancel();
      }
    };

    this._rafId = this._raf(tick);
    return true;
  }

  _bindUserInterrupt(target) {
    this._unbindUserInterrupt();
    if (!target?.addEventListener) return;
    this._boundTarget = target;
    target.addEventListener("wheel", this._onUserInteract, { passive: true });
    target.addEventListener("touchstart", this._onUserInteract, { passive: true });
    target.addEventListener("mousedown", this._onUserInteract, { passive: true });
  }

  _unbindUserInterrupt() {
    const target = this._boundTarget;
    if (!target?.removeEventListener) return;
    target.removeEventListener("wheel", this._onUserInteract);
    target.removeEventListener("touchstart", this._onUserInteract);
    target.removeEventListener("mousedown", this._onUserInteract);
    this._boundTarget = null;
  }

  cancel() {
    this._animating = false;
    if (this._rafId !== null) {
      try {
        this._caf(this._rafId);
      } catch {
        // ignore
      }
      this._rafId = null;
    }
    this._unbindUserInterrupt();
  }

  destroy() {
    this.cancel();
  }
}
