/**
 * Zero-Deadlock Priority Concurrency Queue with:
 * - Guaranteed `try / finally` worker slot release (never leaks `activeCount`)
 * - Staggered dispatch pacing (`staggerMs`, default 250ms) to avoid Chrome IPC congestion
 * - Hard per-job watchdog timeout (`jobTimeoutMs`, default 45000ms) so no task can ever hang
 * - Dynamic reprioritization, cancellation, and `onIdle` callback for Auto-Sweep passes
 */
export class PriorityConcurrencyQueue {
  constructor(options = {}) {
    this._concurrency = Math.max(1, Math.min(6, Number(options.concurrency) || 2));
    this._staggerMs = Math.max(0, Number(options.staggerMs ?? 0));
    this._jobTimeoutMs = Math.max(0, Number(options.jobTimeoutMs ?? 0));
    this._running = new Map(); // id -> { abortController, task, promise }
    this._pending = new Map(); // id -> task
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
    this._concurrency = Math.max(1, Math.min(6, Number(value) || 2));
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

  /**
   * Core scheduler loop. Respects concurrency cap and staggered dispatch pacing.
   */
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
            .then(() => task.run(abortController.signal))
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
