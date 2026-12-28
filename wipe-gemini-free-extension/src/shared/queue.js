/**
 * Priority concurrency queue with dynamic reprioritization and task cancellation.
 * Lower numeric priority runs first:
 *   0 = CRITICAL (visible in viewport / manual retry)
 *   1 = PRELOAD  (just below viewport)
 *   2 = BACKGROUND (farther away)
 */
export class PriorityConcurrencyQueue {
  constructor(options = {}) {
    this._concurrency = Math.max(1, Math.min(8, Number(options.concurrency) || 2));
    this._running = new Map(); // id -> { abortController, task }
    this._pending = new Map(); // id -> task
    this._seq = 0;
    this._onUpdate = typeof options.onUpdate === "function" ? options.onUpdate : null;
  }

  get concurrency() {
    return this._concurrency;
  }

  setConcurrency(value) {
    this._concurrency = Math.max(1, Math.min(8, Number(value) || 2));
    this._drain();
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

  enqueue({ id, priority = 1, run, metadata = {} }) {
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
      resolve: resolveFn,
      reject: rejectFn,
      promise
    };

    this._pending.set(id, task);
    this._emit();
    this._drain();
    return promise;
  }

  reprioritize(id, newPriority) {
    const task = this._pending.get(id);
    if (!task) return false;
    if (task.priority === newPriority) return false;
    task.priority = newPriority;
    task.seq = this._seq++;
    this._emit();
    this._drain();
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
      return true;
    }
    const runningEntry = this._running.get(id);
    if (runningEntry) {
      runningEntry.abortController.abort(reason);
      return true;
    }
    return false;
  }

  /**
   * Cancels all pending tasks matching a predicate (e.g. offscreen images
   * skipped when the user scrolls rapidly downward).
   */
  cancelPendingWhere(predicate, reason = "Scrolled past viewport") {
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
    if (count > 0) this._emit();
    return count;
  }

  clear(reason = "Queue cleared") {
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

  _drain() {
    while (this._running.size < this._concurrency && this._pending.size > 0) {
      const task = this._pickNext();
      if (!task) break;
      this._pending.delete(task.id);

      const abortController = new AbortController();
      const entry = { abortController, task, promise: task.promise };
      this._running.set(task.id, entry);
      this._emit();

      Promise.resolve()
        .then(() => {
          if (abortController.signal.aborted) {
            const err = new Error(abortController.signal.reason || "Cancelled");
            err.name = "AbortError";
            throw err;
          }
          return task.run(abortController.signal);
        })
        .then(
          (val) => {
            this._running.delete(task.id);
            task.resolve(val);
            this._emit();
            this._drain();
          },
          (err) => {
            this._running.delete(task.id);
            task.reject(err);
            this._emit();
            this._drain();
          }
        );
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
