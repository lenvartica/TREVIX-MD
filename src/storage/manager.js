/**
 * Storage orchestrator.
 *
 * PostgreSQL is the primary persistent store. The persistent disk holds only
 * temporary media, rotated logs and compressed operational backups.
 */

import { mkdir } from 'node:fs/promises';
import { MediaManager } from './media.js';
import { BackupManager } from './backups.js';
import { CleanupEngine } from './cleanup.js';

export class StorageManager {
    constructor({ config, logger, repository, logStream = null }) {
        this.config = config;
        this.logger = logger;
        this.repository = repository;
        this.logStream = logStream;
        this.media = new MediaManager({ config, logger });
        this.backups = new BackupManager({ config, logger, repository });
        this.cleanup = new CleanupEngine({
            config,
            logger,
            repository,
            media: this.media,
            backupManager: this.backups,
            logStream
        });
        this.backupTimer = null;
    }

    async init() {
        await Promise.all([
            mkdir(this.config.paths.media, { recursive: true }),
            mkdir(this.config.paths.logs, { recursive: true }),
            mkdir(this.config.paths.backups, { recursive: true }),
            mkdir(this.config.paths.tmp, { recursive: true })
        ]);
        await this.media.init();
        await this.backups.init();
        this.logger.info(
            {
                media: this.config.paths.media,
                logs: this.config.paths.logs,
                backups: this.config.paths.backups,
                tmp: this.config.paths.tmp
            },
            'Storage directories ready'
        );
    }

    async maintenance({ reason = 'manual' } = {}) {
        return this.cleanup.runOnce({ reason });
    }

    async createBackup({ reason = 'manual' } = {}) {
        return this.backups.create({ reason });
    }

    async usage() {
        const [media, backups] = await Promise.all([this.media.usage(), this.backups.usage()]);
        return { media, backups };
    }

    startSchedulers({ runCleanupImmediately = true } = {}) {
        this.cleanup.start({ runImmediately: runCleanupImmediately });
        if (this.config.backup.enabled && !this.backupTimer) {
            const intervalMs = this.config.backup.intervalHours * 3_600_000;
            this.backupTimer = setInterval(() => {
                this.backups.create({ reason: 'scheduled' }).catch((error) => {
                    this.logger.error({ err: error }, 'Scheduled backup failed');
                });
            }, intervalMs);
            this.logger.info({ intervalHours: this.config.backup.intervalHours }, 'Backup scheduler started');
        }
    }

    async close() {
        this.cleanup.stop();
        if (this.backupTimer) clearInterval(this.backupTimer);
        this.backupTimer = null;
        await this.logStream?.close?.().catch(() => {});
    }
}
