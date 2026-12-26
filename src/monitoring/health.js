/** Database, session, memory and storage health checks. */

export class HealthMonitor {
    constructor({ config, logger, database, sessionManager, metrics, storage }) {
        this.config = config;
        this.logger = logger;
        this.database = database;
        this.sessionManager = sessionManager;
        this.metrics = metrics;
        this.storage = storage;
        this.timer = null;
    }

    async check({ includeStorage = true } = {}) {
        const database = await this.database.health();
        let sessions = [];
        try {
            sessions = await this.sessionManager.listSessions();
        } catch (error) {
            this.logger.warn({ err: error }, 'Session listing failed during health check');
        }
        const storage = includeStorage
            ? await this.storage?.usage().catch((error) => {
                  this.logger.warn({ err: error }, 'Storage usage check failed');
                  return null;
              })
            : null;

        const memory = process.memoryUsage();
        const rssMb = memory.rss / 1_048_576;
        const unhealthySessions = sessions.filter((session) => session.runtime?.status === 'error');

        return {
            ok: database.ok && unhealthySessions.length === 0,
            checkedAt: new Date().toISOString(),
            database,
            sessions: {
                total: sessions.length,
                active: this.sessionManager.activeCount,
                connected: sessions.filter((session) => session.runtime?.status === 'connected').length,
                unhealthy: unhealthySessions.map((session) => session.id)
            },
            memory: {
                rssMb: Math.round(rssMb * 10) / 10,
                heapUsedMb: Math.round((memory.heapUsed / 1_048_576) * 10) / 10,
                limitMb: this.config.memoryLimitMb,
                withinLimit: rssMb <= this.config.memoryLimitMb
            },
            storage,
            metrics: this.metrics.summary()
        };
    }

    async monitorMemory() {
        const memory = process.memoryUsage();
        const rssMb = memory.rss / 1_048_576;
        const heapUsedMb = memory.heapUsed / 1_048_576;
        this.metrics.gauge('process.rss_mb', Math.round(rssMb * 10) / 10);
        this.metrics.gauge('process.heap_used_mb', Math.round(heapUsedMb * 10) / 10);
        this.metrics.gauge('session.active', this.sessionManager.activeCount);

        if (rssMb > this.config.memoryLimitMb) {
            this.logger.warn(
                { rssMb: Math.round(rssMb * 10) / 10, limitMb: this.config.memoryLimitMb },
                'Memory usage above configured limit'
            );
            this.metrics.increment('process.memory_over_limit', 1);
        }
        return { rssMb, heapUsedMb };
    }

    start() {
        if (this.timer) return;
        const intervalMs = this.config.healthCheckIntervalMinutes * 60_000;
        this.monitorMemory().catch(() => {});
        this.timer = setInterval(() => {
            this.check()
                .then((report) => {
                    if (!report.ok) {
                        this.logger.warn(report, 'Health check reported a problem');
                    } else {
                        this.logger.debug(report, 'Health check passed');
                    }
                })
                .catch((error) => this.logger.error({ err: error }, 'Health check failed'));
            this.monitorMemory().catch(() => {});
        }, intervalMs);
    }

    stop() {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
    }
}
