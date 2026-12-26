/** Small async utilities used across the worker, CLI and tests. */

export function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new Error('Operation aborted'));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, Math.max(0, Number(ms) || 0));
        const onAbort = () => {
            clearTimeout(timer);
            reject(new Error('Operation aborted'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

export function withTimeout(promise, ms, message = 'Operation timed out') {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
    });
    return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

export async function mapLimit(items, limit, mapper) {
    const results = new Array(items.length);
    let cursor = 0;
    const workers = new Array(Math.max(1, Math.min(limit, items.length))).fill(null).map(async () => {
        while (cursor < items.length) {
            const index = cursor;
            cursor += 1;
            results[index] = await mapper(items[index], index);
        }
    });
    await Promise.all(workers);
    return results;
}

export function once(fn) {
    let called = false;
    let result;
    let pending;
    return (...args) => {
        if (called) return result;
        if (pending) return pending;
        pending = Promise.resolve()
            .then(() => fn(...args))
            .then((value) => {
                called = true;
                result = value;
                return value;
            })
            .finally(() => {
                pending = null;
            });
        return pending;
    };
}
