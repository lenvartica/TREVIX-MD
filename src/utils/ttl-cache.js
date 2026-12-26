/** Bounded TTL cache used for message deduplication, cooldowns and moderation state. */

export class TTLCache {
    /**
     * @param {{maxSize?: number, ttlMs?: number, clock?: () => number}} [options]
     */
    constructor({ maxSize = 5_000, ttlMs = 60_000, clock = Date.now } = {}) {
        this.maxSize = Math.max(1, maxSize);
        this.ttlMs = Math.max(1, ttlMs);
        this.clock = clock;
        /** @type {Map<string, {value: unknown, expiresAt: number}>} */
        this.store = new Map();
        this.hits = 0;
        this.misses = 0;
    }

    get size() {
        return this.store.size;
    }

    has(key) {
        const entry = this.store.get(key);
        if (!entry) {
            this.misses += 1;
            return false;
        }
        if (entry.expiresAt <= this.clock()) {
            this.store.delete(key);
            this.misses += 1;
            return false;
        }
        this.hits += 1;
        return true;
    }

    get(key) {
        const entry = this.store.get(key);
        if (!entry) {
            this.misses += 1;
            return undefined;
        }
        if (entry.expiresAt <= this.clock()) {
            this.store.delete(key);
            this.misses += 1;
            return undefined;
        }
        this.hits += 1;
        return entry.value;
    }

    set(key, value = true, ttlMs = this.ttlMs) {
        if (this.store.has(key)) this.store.delete(key);
        this.store.set(key, { value, expiresAt: this.clock() + Math.max(1, ttlMs) });
        while (this.store.size > this.maxSize) {
            const oldest = this.store.keys().next().value;
            if (oldest === undefined) break;
            this.store.delete(oldest);
        }
        return value;
    }

    delete(key) {
        return this.store.delete(key);
    }

    clear() {
        this.store.clear();
    }

    prune() {
        const now = this.clock();
        for (const [key, entry] of this.store) {
            if (entry.expiresAt <= now) this.store.delete(key);
        }
    }

    stats() {
        return {
            size: this.store.size,
            maxSize: this.maxSize,
            ttlMs: this.ttlMs,
            hits: this.hits,
            misses: this.misses
        };
    }
}
