/** Retry helper with exponential backoff and jitter. */

export class RetryError extends Error {
    constructor(message, { attempts, cause } = {}) {
        super(message, cause ? { cause } : undefined);
        this.name = 'RetryError';
        this.code = 'E_RETRY';
        this.attempts = attempts;
    }
}

function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error('Operation aborted'));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(new Error('Operation aborted'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

/**
 * @template T
 * @param {() => Promise<T>} fn
 * @param {{retries?: number, baseDelayMs?: number, maxDelayMs?: number, factor?: number, jitter?: number, signal?: AbortSignal, onRetry?: (error: Error, attempt: number, delayMs: number) => void, shouldRetry?: (error: Error) => boolean}} [options]
 * @returns {Promise<T>}
 */
export async function retry(fn, options = {}) {
    const {
        retries = 3,
        baseDelayMs = 500,
        maxDelayMs = 10_000,
        factor = 2,
        jitter = 0.2,
        signal,
        onRetry,
        shouldRetry = () => true
    } = options;

    let lastError;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
        if (signal?.aborted) throw new Error('Operation aborted');
        try {
            return await fn();
        } catch (error) {
            lastError = error instanceof Error ? error : new Error(String(error));
            if (attempt >= retries || !shouldRetry(lastError)) break;
            const exponential = Math.min(maxDelayMs, baseDelayMs * factor ** attempt);
            const spread = exponential * jitter;
            const delay = Math.max(0, Math.round(exponential - spread + Math.random() * spread * 2));
            onRetry?.(lastError, attempt + 1, delay);
            await sleep(delay, signal);
        }
    }
    throw new RetryError(`Operation failed after ${retries + 1} attempt(s): ${lastError?.message ?? 'unknown error'}`, {
        attempts: retries + 1,
        cause: lastError
    });
}
