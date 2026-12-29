/**
 * Zero-Deadlock Concurrency Queues:
 * 1) `SequentialSlidingWindowQueue`: STRICT top-to-bottom (`index 0 -> N-1`) sliding-window
 *    pipeline for comic chapters. Never cancels off-screen images and never jumps over an
 *    earlier index. Supports look-ahead pre-processing (`onLookAhead`) so `i+1..i+3` are
 *    already decoded & sliced in memory before a worker slot frees up (0ms idle gap!).
 * 2) `PriorityConcurrencyQueue`: Priority-aware queue for Service Worker API calls.
 */

export class SequentialSlidingWindowQueue {
  constructor(options = {}) {
    this._concurrency = Math.max(1, Math.min(12, Number(options.concurrency) || 3));
    this._staggerMs = Math.max(0, Number(options.staggerMs ?? 100));
    this._jobTimeoutMs = Math.max(0, Number(options.jobTimeoutMs ?? 45000));
    this._lookAheadCount = Math.max(0, Number(options.lookAheadCount ?? 3));
    this._running = new Map(); // id -> { abortController, task, promise }
    this._pending = new Map(); // id -> task
    this._seq = 0;
    this._lastDispatchAt = 0;
    this._staggerTimer = null;
    this._onLookAhead = typeof options.onLookAhead === "function" ? options.onLookAhead : null;
    this._onUpdate = typeof options.onUpdate === "function" ? options.onUpdate : null;
    this._onIdle = typeof options.onIdle === "function" ? options.onIdle : null;
  }

  get concurrency() {
    return this._concurrency;
  }

  setConcurrency(value) {
    this._concurrency = Math.max(1, Math.min(12, Number(value) || 3));
    this.pumpQueue();
  }

  get size() {
    return this._pending.size;
  }

  get activeCount() {
    return this._running.size;
  }

  has(id) {
    return this._pending.has(id) || this._running.has(id);
  }

  /**
   * Enqueues a comic page strictly keyed by its top-to-bottom `orderIndex` (0..N-1).
   * Optional `forceFirst: true` (for explicit manual "Dịch lại ảnh này" button) uses orderIndex -1.
   */
  enqueue({ id, orderIndex = 0, run, metadata = {}, timeoutMs = null }) {
    if (this._running.has(id)) {
      return this._running.get(id).promise;
    }
    if (this._pending.has(id)) {
      const existing = this._pending.get(id);
      existing.orderIndex = Math.min(existing.orderIndex, orderIndex);
      this.pumpQueue();
      return existing.promise;
    }

    let resolveFn;
    let rejectFn;
    const promise = new Promise((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    const task = {
      id,
      orderIndex: Number.isFinite(orderIndex) ? orderIndex : this._seq,
      seq: this._seq++,
      run,
      metadata,
      timeoutMs: timeoutMs ?? this._jobTimeoutMs,
      resolve: resolveFn,
      reject: rejectFn,
      promise
    };

    this._pending.set(id, task);
    this._emit();
    this.pumpQueue();
    return promise;
  }

  updateOrderIndex(id, orderIndex) {
    const task = this._pending.get(id);
    if (!task) return false;
    task.orderIndex = orderIndex;
    return true;
  }

  cancel(id, reason = "Cancelled") {
    const pendingTask = this._pending.get(id);
    if (pendingTask) {
      this._pending.delete(id);
      const err = new Error(reason);
      err.name = "AbortError";
      pendingTask.reject(err);
      this._emit();
      this._checkIdle();
      return true;
    }
    const runningEntry = this._running.get(id);
    if (runningEntry) {
      runningEntry.abortController.abort(reason);
      return true;
    }
    return false;
  }

  clear(reason = "Queue cleared") {
    clearTimeout(this._staggerTimer);
    this._staggerTimer = null;
    for (const [id, task] of this._pending.entries()) {
      this._pending.delete(id);
      const err = new Error(reason);
      err.name = "AbortError";
      task.reject(err);
    }
    for (const [, entry] of this._running.entries()) {
      entry.abortController.abort(reason);
    }
    this._emit();
  }

  _sortedPending() {
    return [...this._pending.values()].sort(
      (a, b) => a.orderIndex - b.orderIndex || a.seq - b.seq
    );
  }

  _triggerLookAhead() {
    if (!this._onLookAhead || this._lookAheadCount <= 0 || this._pending.size === 0) return;
    const nextTasks = this._sortedPending().slice(0, this._lookAheadCount);
    for (const t of nextTasks) {
      try {
        this._onLookAhead(t);
      } catch {
        // non-fatal
      }
    }
  }

  pumpQueue() {
    while (this._running.size < this._concurrency && this._pending.size > 0) {
      if (this._staggerMs > 0 && this._lastDispatchAt > 0) {
        const elapsed = Date.now() - this._lastDispatchAt;
        if (elapsed < this._staggerMs) {
          if (!this._staggerTimer) {
            this._staggerTimer = setTimeout(() => {
              this._staggerTimer = null;
              this.pumpQueue();
            }, this._staggerMs - elapsed);
          }
          break;
        }
      }

      const sorted = this._sortedPending();
      const task = sorted[0];
      if (!task) break;
      this._pending.delete(task.id);
      this._lastDispatchAt = Date.now();
      this._launchTask(task);
    }
    this._triggerLookAhead();
  }

  async _launchTask(task) {
    const abortController = new AbortController();
    const entry = { abortController, task, promise: task.promise };
    this._running.set(task.id, entry);
    this._emit();

    let watchdogTimer = null;
    try {
      if (abortController.signal.aborted) {
        throw Object.assign(new Error(abortController.signal.reason || "Cancelled"), { name: "AbortError" });
      }

      let result;
      if (task.timeoutMs > 0) {
        result = await new Promise((resolve, reject) => {
          watchdogTimer = setTimeout(() => {
            const err = new Error(`Hết thời gian chờ tác vụ (${Math.round(task.timeoutMs / 1000)}s)`);
            err.name = "TimeoutError";
            err.code = "JOB_TIMEOUT";
            abortController.abort(err.message);
            reject(err);
          }, task.timeoutMs);

          Promise.resolve()
            .then(() => {
              if (abortController.signal.aborted) {
                throw Object.assign(
                  new Error(abortController.signal.reason || "Cancelled"),
                  { name: "AbortError" }
                );
              }
              return task.run(abortController.signal);
            })
            .then(resolve, reject);
        });
      } else {
        result = await task.run(abortController.signal);
      }

      task.resolve(result);
    } catch (err) {
      task.reject(err);
    } finally {
      clearTimeout(watchdogTimer);
      this._running.delete(task.id);
      this._emit();
      this.pumpQueue();
      this._checkIdle();
    }
  }

  _checkIdle() {
    if (this._running.size === 0 && this._pending.size === 0 && this._onIdle) {
      queueMicrotask(() => {
        if (this._running.size === 0 && this._pending.size === 0) {
          this._onIdle();
        }
      });
    }
  }

  _emit() {
    if (!this._onUpdate) return;
    this._onUpdate({
      active: this._running.size,
      pending: this._pending.size
    });
  }
}

export class PriorityConcurrencyQueue {
  constructor(options = {}) {
    this._concurrency = Math.max(1, Math.min(12, Number(options.concurrency) || 3));
    this._staggerMs = Math.max(0, Number(options.staggerMs ?? 0));
    this._jobTimeoutMs = Math.max(0, Number(options.jobTimeoutMs ?? 0));
    this._running = new Map();
    this._pending = new Map();
    this._seq = 0;
    this._lastDispatchAt = 0;
    this._staggerTimer = null;
    this._onUpdate = typeof options.onUpdate === "function" ? options.onUpdate : null;
    this._onIdle = typeof options.onIdle === "function" ? options.onIdle : null;
  }

  get concurrency() {
    return this._concurrency;
  }

  setConcurrency(value) {
    this._concurrency = Math.max(1, Math.min(12, Number(value) || 3));
    this.pumpQueue();
  }

  get size() {
    return this._pending.size;
  }

  get activeCount() {
    return this._running.size;
  }

  has(id) {
    return this._pending.has(id) || this._running.has(id);
  }

  enqueue({ id, priority = 1, run, metadata = {}, timeoutMs = null }) {
    if (this._running.has(id)) {
      return this._running.get(id).promise;
    }
    if (this._pending.has(id)) {
      this.reprioritize(id, priority);
      return this._pending.get(id).promise;
    }

    let resolveFn;
    let rejectFn;
    const promise = new Promise((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    const task = {
      id,
      priority,
      seq: this._seq++,
      run,
      metadata,
      timeoutMs: timeoutMs ?? this._jobTimeoutMs,
      resolve: resolveFn,
      reject: rejectFn,
      promise
    };

    this._pending.set(id, task);
    this._emit();
    this.pumpQueue();
    return promise;
  }

  reprioritize(id, newPriority) {
    const task = this._pending.get(id);
    if (!task) return false;
    if (task.priority === newPriority) return false;
    task.priority = newPriority;
    task.seq = this._seq++;
    this._emit();
    this.pumpQueue();
    return true;
  }

  cancel(id, reason = "Cancelled") {
    const pendingTask = this._pending.get(id);
    if (pendingTask) {
      this._pending.delete(id);
      const err = new Error(reason);
      err.name = "AbortError";
      pendingTask.reject(err);
      this._emit();
      this._checkIdle();
      return true;
    }
    const runningEntry = this._running.get(id);
    if (runningEntry) {
      runningEntry.abortController.abort(reason);
      return true;
    }
    return false;
  }

  cancelPendingWhere(predicate, reason = "Cancelled") {
    let count = 0;
    for (const [id, task] of this._pending.entries()) {
      if (predicate(task)) {
        this._pending.delete(id);
        const err = new Error(reason);
        err.name = "AbortError";
        task.reject(err);
        count++;
      }
    }
    if (count > 0) {
      this._emit();
      this._checkIdle();
    }
    return count;
  }

  clear(reason = "Queue cleared") {
    clearTimeout(this._staggerTimer);
    this._staggerTimer = null;
    for (const [id, task] of this._pending.entries()) {
      this._pending.delete(id);
      const err = new Error(reason);
      err.name = "AbortError";
      task.reject(err);
    }
    for (const [, entry] of this._running.entries()) {
      entry.abortController.abort(reason);
    }
    this._emit();
  }

  _pickNext() {
    let best = null;
    for (const task of this._pending.values()) {
      if (
        !best ||
        task.priority < best.priority ||
        (task.priority === best.priority && task.seq < best.seq)
      ) {
        best = task;
      }
    }
    return best;
  }

  pumpQueue() {
    while (this._running.size < this._concurrency && this._pending.size > 0) {
      if (this._staggerMs > 0 && this._lastDispatchAt > 0) {
        const elapsed = Date.now() - this._lastDispatchAt;
        if (elapsed < this._staggerMs) {
          if (!this._staggerTimer) {
            this._staggerTimer = setTimeout(() => {
              this._staggerTimer = null;
              this.pumpQueue();
            }, this._staggerMs - elapsed);
          }
          break;
        }
      }

      const task = this._pickNext();
      if (!task) break;
      this._pending.delete(task.id);
      this._lastDispatchAt = Date.now();
      this._launchTask(task);
    }
  }

  async _launchTask(task) {
    const abortController = new AbortController();
    const entry = { abortController, task, promise: task.promise };
    this._running.set(task.id, entry);
    this._emit();

    let watchdogTimer = null;
    try {
      if (abortController.signal.aborted) {
        throw Object.assign(new Error(abortController.signal.reason || "Cancelled"), { name: "AbortError" });
      }

      let result;
      if (task.timeoutMs > 0) {
        result = await new Promise((resolve, reject) => {
          watchdogTimer = setTimeout(() => {
            const err = new Error(`Hết thời gian chờ tác vụ (${Math.round(task.timeoutMs / 1000)}s)`);
            err.name = "TimeoutError";
            err.code = "JOB_TIMEOUT";
            abortController.abort(err.message);
            reject(err);
          }, task.timeoutMs);

          Promise.resolve()
            .then(() => {
              if (abortController.signal.aborted) {
                throw Object.assign(
                  new Error(abortController.signal.reason || "Cancelled"),
                  { name: "AbortError" }
                );
              }
              return task.run(abortController.signal);
            })
            .then(resolve, reject);
        });
      } else {
        result = await task.run(abortController.signal);
      }

      task.resolve(result);
    } catch (err) {
      task.reject(err);
    } finally {
      clearTimeout(watchdogTimer);
      this._running.delete(task.id);
      this._emit();
      this.pumpQueue();
      this._checkIdle();
    }
  }

  _checkIdle() {
    if (this._running.size === 0 && this._pending.size === 0 && this._onIdle) {
      queueMicrotask(() => {
        if (this._running.size === 0 && this._pending.size === 0) {
          this._onIdle();
        }
      });
    }
  }

  _emit() {
    if (!this._onUpdate) return;
    this._onUpdate({
      active: this._running.size,
      pending: this._pending.size
    });
  }
}

/**
 * Dual-Lane Zero-Delay Scheduler (`DualLaneZeroDelayScheduler`):
 *  - Lane 0 (Urgent Viewport-First): Current visible image + 2 images below it jump straight
 *    to the front of dispatch (0ms wait when user jumps straight down to image #40!).
 *  - Lane 1 (Sequential Chapter Sweep): All remaining images (`#0..#39`, `#43..#N`) remain queued
 *    in strict ascending `orderIndex` — NOTHING is ever cancelled or skipped! Once Lane 0 finishes,
 *    workers immediately resume sweeping Lane 1 until 100% of the chapter is translated.
 */
export class DualLaneZeroDelayScheduler extends SequentialSlidingWindowQueue {
  constructor(options = {}) {
    super(options);
    this._urgentWindow = Math.max(1, Number(options.urgentWindow) || 3); // anchor + 2 below
    this._urgentAnchorIndex = null;
  }

  enqueue({ id, orderIndex = 0, lane = 1, run, metadata = {}, timeoutMs = null }) {
    if (this._running.has(id)) {
      return this._running.get(id).promise;
    }
    if (this._pending.has(id)) {
      const existing = this._pending.get(id);
      existing.orderIndex = Math.min(existing.orderIndex, orderIndex);
      existing.lane = Math.min(existing.lane ?? 1, lane);
      this.pumpQueue();
      return existing.promise;
    }

    let resolveFn;
    let rejectFn;
    const promise = new Promise((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    const isInsideUrgent =
      lane === 0 ||
      (this._urgentAnchorIndex !== null &&
        orderIndex >= this._urgentAnchorIndex &&
        orderIndex < this._urgentAnchorIndex + this._urgentWindow);

    const task = {
      id,
      orderIndex: Number.isFinite(orderIndex) ? orderIndex : this._seq,
      lane: isInsideUrgent ? 0 : 1,
      seq: this._seq++,
      run,
      metadata,
      timeoutMs: timeoutMs ?? this._jobTimeoutMs,
      resolve: resolveFn,
      reject: rejectFn,
      promise
    };

    this._pending.set(id, task);
    this._emit();
    this.pumpQueue();
    return promise;
  }

  /**
   * Promotes the visible image (`anchorOrderIndex`) and `lookBelow` images immediately below it
   * (default 2 -> e.g. #40, #41, #42) into Lane 0 without EVER dropping #0..#39!
   */
  prioritizeViewport(anchorOrderIndex, lookBelow = 2) {
    if (!Number.isFinite(anchorOrderIndex) || anchorOrderIndex < 0) return [];
    const span = Math.max(1, Number(lookBelow) + 1);
    this._urgentAnchorIndex = anchorOrderIndex;
    this._urgentWindow = span;

    const promotedIds = [];
    for (const task of this._pending.values()) {
      const inUrgentBand =
        task.orderIndex >= anchorOrderIndex && task.orderIndex < anchorOrderIndex + span;
      if (inUrgentBand) {
        task.lane = 0;
        promotedIds.push(task.id);
      } else if (task.orderIndex >= 0) {
        // Demote previous viewport band back to Lane 1 (still preserved for full sweep!)
        task.lane = 1;
      }
    }
    this.pumpQueue();
    return promotedIds;
  }

  _sortedPending() {
    return [...this._pending.values()].sort((a, b) => {
      const la = a.lane ?? 1;
      const lb = b.lane ?? 1;
      if (la !== lb) return la - lb;
      return a.orderIndex - b.orderIndex || a.seq - b.seq;
    });
  }
}
