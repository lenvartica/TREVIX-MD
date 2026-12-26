/**
 * Exponential reconnect backoff with jitter.
 *
 * The controller guarantees at most one pending timer per session. Calling
 * `schedule()` replaces any previous timer, which prevents the duplicate
 * reconnect loops that occur when `connection.update` fires several times.
 */

export class ReconnectController {
    /**
     * @param {{
     *   baseDelayMs?: number,
     *   maxDelayMs?: number,
     *   jitterRatio?: number,
     *   maxAttempts?: number,
     *   random?: () => number,
     *   onExhausted?: (attempts: number) => void
     * }} [options]
     */
    constructor(options = {}) {
        this.baseDelayMs = options.baseDelayMs ?? 2_000;
        this.maxDelayMs = options.maxDelayMs ?? 300_000;
        this.jitterRatio = options.jitterRatio ?? 0.2;
        this.maxAttempts = options.maxAttempts ?? 12;
        this.random = options.random ?? Math.random;
        this.onExhausted = options.onExhausted ?? null;
        this.timer = null;
        this.attempt = 0;
        this.nextDelayMs = 0;
        this.exhausted = false;
    }

    /** Delay in ms for a 1-based attempt number. */
    computeDelay(attempt) {
        const normalized = Math.max(1, Math.floor(attempt));
        const exponential = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** (normalized - 1));
        const spread = exponential * this.jitterRatio;
        const value = exponential - spread + this.random() * spread * 2;
        return Math.max(0, Math.round(value));
    }

    /**
     * Schedule a reconnect callback.
     * @param {number} attempt 1-based attempt number
     * @param {() => void | Promise<void>} callback
     * @returns {number | null} delay in ms, or null when attempts are exhausted
     */
    schedule(attempt, callback) {
        this.cancel();
        this.attempt = Math.max(1, Math.floor(attempt));
        if (this.attempt > this.maxAttempts) {
            this.exhausted = true;
            this.onExhausted?.(this.attempt);
            return null;
        }
        const delay = this.computeDelay(this.attempt);
        this.nextDelayMs = delay;
        this.timer = setTimeout(() => {
            this.timer = null;
            callback();
        }, delay);
        return delay;
    }

    cancel() {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        return this;
    }

    reset() {
        this.cancel();
        this.attempt = 0;
        this.nextDelayMs = 0;
        this.exhausted = false;
        return this;
    }

    get pending() {
        return this.timer !== null;
    }

    state() {
        return {
            attempt: this.attempt,
            nextDelayMs: this.nextDelayMs,
            pending: this.pending,
            exhausted: this.exhausted
        };
    }
}
