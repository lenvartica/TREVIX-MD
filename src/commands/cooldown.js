/** Per-user cooldowns and sliding-window rate limiting. */

export class CooldownManager {
    constructor({ defaultCooldownSeconds = 2, clock = Date.now } = {}) {
        this.defaultCooldownMs = Math.max(0, defaultCooldownSeconds) * 1_000;
        this.clock = clock;
        /** @type {Map<string, number>} */
        this.lastUsed = new Map();
        this.maxEntries = 20_000;
    }

    key({ sessionId, commandName, senderJid }) {
        return `${sessionId}:${commandName}:${senderJid}`;
    }

    check({ sessionId, commandName, senderJid, cooldownSeconds }) {
        const seconds = cooldownSeconds === undefined ? this.defaultCooldownMs / 1_000 : cooldownSeconds;
        const cooldownMs = Math.max(0, seconds) * 1_000;
        if (cooldownMs === 0) return { allowed: true, remainingMs: 0, cooldownMs };
        const key = this.key({ sessionId, commandName, senderJid });
        const last = this.lastUsed.get(key);
        const now = this.clock();
        const remainingMs = last === undefined ? 0 : Math.max(0, last + cooldownMs - now);
        return { allowed: remainingMs === 0, remainingMs, cooldownMs };
    }

    consume({ sessionId, commandName, senderJid, cooldownSeconds }) {
        const result = this.check({ sessionId, commandName, senderJid, cooldownSeconds });
        if (!result.allowed) return result;
        const key = this.key({ sessionId, commandName, senderJid });
        this.lastUsed.set(key, this.clock());
        if (this.lastUsed.size > this.maxEntries) {
            const oldest = this.lastUsed.keys().next().value;
            if (oldest !== undefined) this.lastUsed.delete(oldest);
        }
        return result;
    }

    clear() {
        this.lastUsed.clear();
    }

    prune() {
        const now = this.clock();
        for (const [key, timestamp] of this.lastUsed) {
            if (now - timestamp > 3_600_000) this.lastUsed.delete(key);
        }
    }
}

export class RateLimiter {
    constructor({ max = 15, windowMs = 10_000, clock = Date.now } = {}) {
        this.max = Math.max(1, max);
        this.windowMs = Math.max(1, windowMs);
        this.clock = clock;
        /** @type {Map<string, number[]>} */
        this.windows = new Map();
        this.maxKeys = 10_000;
    }

    consume(key) {
        const now = this.clock();
        const cutoff = now - this.windowMs;
        let timestamps = this.windows.get(key);
        if (!timestamps) {
            timestamps = [];
            this.windows.set(key, timestamps);
        }
        while (timestamps.length > 0 && timestamps[0] <= cutoff) timestamps.shift();
        if (timestamps.length >= this.max) {
            return { allowed: false, remainingMs: Math.max(0, timestamps[0] + this.windowMs - now) };
        }
        timestamps.push(now);
        if (this.windows.size > this.maxKeys) {
            const oldest = this.windows.keys().next().value;
            if (oldest !== undefined) this.windows.delete(oldest);
        }
        return { allowed: true, remainingMs: 0 };
    }

    reset(key) {
        this.windows.delete(key);
    }

    clear() {
        this.windows.clear();
    }
}
