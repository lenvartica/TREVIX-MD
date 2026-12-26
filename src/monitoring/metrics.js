/** In-memory counters, gauges and timing histograms with periodic DB snapshots. */

function labelKey(labels = {}) {
    const entries = Object.entries(labels).filter(([, value]) => value !== undefined && value !== null);
    if (entries.length === 0) return '';
    entries.sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([key, value]) => `${key}=${value}`).join(',')}}`;
}

export class Metrics {
    constructor({ logger = null, clock = Date.now } = {}) {
        this.logger = logger;
        this.clock = clock;
        this.startedAt = clock();
        /** @type {Map<string, {name: string, labels: object, value: number}>} */
        this.counters = new Map();
        /** @type {Map<string, {name: string, labels: object, value: number}>} */
        this.gauges = new Map();
        /** @type {Map<string, {name: string, labels: object, count: number, sum: number, max: number}>} */
        this.timings = new Map();
    }

    increment(name, value = 1, labels = {}) {
        const key = `${name}${labelKey(labels)}`;
        const existing = this.counters.get(key);
        if (existing) existing.value += value;
        else this.counters.set(key, { name, labels, value });
        return this;
    }

    gauge(name, value, labels = {}) {
        const key = `${name}${labelKey(labels)}`;
        this.gauges.set(key, { name, labels, value });
        return this;
    }

    observe(name, value, labels = {}) {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) return this;
        const key = `${name}${labelKey(labels)}`;
        const existing = this.timings.get(key);
        if (existing) {
            existing.count += 1;
            existing.sum += numeric;
            existing.max = Math.max(existing.max, numeric);
        } else {
            this.timings.set(key, { name, labels, count: 1, sum: numeric, max: numeric });
        }
        return this;
    }

    get(name, labels = {}) {
        return this.counters.get(`${name}${labelKey(labels)}`)?.value ?? 0;
    }

    snapshot() {
        return {
            uptimeMs: this.clock() - this.startedAt,
            counters: [...this.counters.values()].map((entry) => ({ ...entry })),
            gauges: [...this.gauges.values()].map((entry) => ({ ...entry })),
            timings: [...this.timings.values()].map((entry) => ({
                ...entry,
                avg: entry.count > 0 ? Math.round((entry.sum / entry.count) * 100) / 100 : 0
            }))
        };
    }

    reset() {
        this.counters.clear();
        this.gauges.clear();
        this.timings.clear();
        this.startedAt = this.clock();
        return this;
    }

    /** Human-readable summary for the owner `stats` command. */
    summary() {
        const pick = (name) => this.get(name);
        return {
            uptimeMs: this.clock() - this.startedAt,
            messagesProcessed: pick('message.processed'),
            messagesDuplicate: pick('message.duplicate'),
            messagesBlocked: pick('message.blocked'),
            commandsExecuted: pick('command.executed'),
            commandFailures: this.snapshot().counters
                .filter((entry) => entry.name === 'command.executed' && entry.labels.success === false)
                .reduce((sum, entry) => sum + entry.value, 0),
            rateLimited: pick('command.rate_limited'),
            reconnectScheduled: pick('session.reconnect_scheduled'),
            moderationDeleted: pick('moderation.deleted'),
            authCredsSaved: pick('auth.creds_saved')
        };
    }
}
