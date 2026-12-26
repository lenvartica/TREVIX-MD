/** Scheduled maintenance: database retention, media expiry, log and backup rotation. */

export class CleanupEngine {
    constructor({ config, logger, repository, media, backupManager = null, logStream = null }) {
        this.config = config;
        this.logger = logger;
        this.repository = repository;
        this.media = media;
        this.backupManager = backupManager;
        this.logStream = logStream;
        this.timer = null;
        this.running = false;
    }

    async runOnce({ reason = 'scheduled' } = {}) {
        if (this.running) {
            this.logger.debug({ reason }, 'Maintenance already running; skipping');
            return { skipped: true, reason };
        }
        this.running = true;
        const startedAt = Date.now();
        try {
            const database = await this.repository.runCleanup({ config: this.config, logger: this.logger });
            const media = await this.media.cleanupExpired(this.config.media.maxAgeDays);
            const logsRemoved = this.logStream?.prune ? await this.logStream.prune() : 0;
            const backups = this.backupManager?.rotate ? await this.backupManager.rotate() : { removed: 0 };
            const summary = {
                reason,
                durationMs: Date.now() - startedAt,
                database,
                media,
                logsRemoved,
                backupsRemoved: backups.removed ?? 0
            };
            this.logger.info(summary, 'Maintenance run completed');
            return summary;
        } catch (error) {
            this.logger.error({ err: error, reason }, 'Maintenance run failed');
            throw error;
        } finally {
            this.running = false;
        }
    }

    start({ runImmediately = true } = {}) {
        if (this.timer) return;
        if (runImmediately) {
            this.runOnce({ reason: 'startup' }).catch((error) => {
                this.logger.error({ err: error }, 'Startup maintenance failed');
            });
        }
        const intervalMs = this.config.cleanup.intervalHours * 3_600_000;
        this.timer = setInterval(() => {
            this.runOnce({ reason: 'scheduled' }).catch(() => {});
        }, intervalMs);
    }

    stop() {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
    }
}
