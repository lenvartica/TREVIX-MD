/**
 * Compressed operational backups with integrity verification and rotation.
 *
 * Authentication credentials and Signal keys are deliberately excluded: they
 * are recovered from Render PostgreSQL backups, and AUTH_ENCRYPTION_KEY must be
 * stored separately (password manager / Render secret), never in an archive.
 */

import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { StorageError } from '../utils/errors.js';

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

const BACKUP_PREFIX = 'trevix-backup-';
const BACKUP_SUFFIX = '.json.gz';

export class BackupManager {
    constructor({ config, logger, repository, directory = null }) {
        this.config = config;
        this.logger = logger;
        this.repository = repository;
        this.directory = directory ?? config.paths.backups;
    }

    async init() {
        await mkdir(this.directory, { recursive: true });
    }

    async collect() {
        return {
            createdAt: new Date().toISOString(),
            app: this.config.appName,
            version: this.config.version,
            note:
                'Operational backup. WhatsApp credentials and Signal keys are excluded by design. ' +
                'Recover authentication from Render PostgreSQL backups and keep AUTH_ENCRYPTION_KEY separately.',
            tables: {
                bot_sessions: await this.repository.listSessions(),
                bot_settings: await this.repository.listAllSettings(),
                bot_users: await this.repository.listAllUsers(),
                group_settings: await this.repository.listAllGroupSettings(),
                blocked_users: await this.repository.listAllBlocked(),
                premium_users: await this.repository.listAllPremium(),
                session_statistics: await this.repository.listAllStatistics(),
                command_history: await this.repository.listRecentCommands(1_000),
                bot_audit_log: await this.repository.recentAudit(500)
            }
        };
    }

    async create({ reason = 'scheduled' } = {}) {
        const payload = await this.collect();
        const json = Buffer.from(JSON.stringify(payload), 'utf8');
        const compressed = await gzipAsync(json, { level: 6 });
        const sha256 = createHash('sha256').update(compressed).digest('hex');
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const filename = `${BACKUP_PREFIX}${stamp}-${randomBytes(3).toString('hex')}${BACKUP_SUFFIX}`;
        const path = join(this.directory, filename);

        await writeFile(path, compressed);
        const verification = await this.verify(path);
        if (!verification.ok) {
            await unlink(path).catch(() => {});
            throw new StorageError(`Backup verification failed: ${verification.error}`);
        }

        const rotation = await this.rotate();
        const result = {
            filename,
            path,
            size: compressed.length,
            sha256,
            reason,
            createdAt: payload.createdAt,
            verified: true,
            tables: Object.fromEntries(
                Object.entries(payload.tables).map(([name, rows]) => [name, Array.isArray(rows) ? rows.length : 0])
            ),
            pruned: rotation.removed
        };
        this.logger.info(result, 'Operational backup created');
        return result;
    }

    async verify(path) {
        try {
            const compressed = await readFile(path);
            const json = await gunzipAsync(compressed);
            const parsed = JSON.parse(json.toString('utf8'));
            if (!parsed.tables || typeof parsed.tables !== 'object') {
                throw new Error('archive is missing the tables section');
            }
            if ('wa_auth_credentials' in parsed.tables || 'wa_signal_keys' in parsed.tables) {
                throw new Error('archive unexpectedly contains authentication material');
            }
            return {
                ok: true,
                sha256: createHash('sha256').update(compressed).digest('hex'),
                createdAt: parsed.createdAt ?? null
            };
        } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
    }

    async list() {
        let entries = [];
        try {
            entries = await readdir(this.directory, { withFileTypes: true });
        } catch (error) {
            if (error?.code === 'ENOENT') return [];
            throw error;
        }
        const backups = [];
        for (const entry of entries) {
            if (!entry.isFile() || !entry.name.startsWith(BACKUP_PREFIX) || !entry.name.endsWith(BACKUP_SUFFIX)) continue;
            const path = join(this.directory, entry.name);
            try {
                const info = await stat(path);
                backups.push({ filename: entry.name, path, size: info.size, createdAt: info.mtime.toISOString() });
            } catch {
                /* ignore */
            }
        }
        return backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }

    async rotate() {
        const backups = await this.list();
        const keep = Math.max(1, this.config.backup.retentionCount);
        const stale = backups.slice(keep);
        let removed = 0;
        for (const backup of stale) {
            try {
                await unlink(backup.path);
                removed += 1;
            } catch {
                /* already removed */
            }
        }
        return { removed, kept: Math.min(backups.length, keep), total: backups.length };
    }

    async usage() {
        const backups = await this.list();
        return {
            count: backups.length,
            bytes: backups.reduce((sum, backup) => sum + backup.size, 0),
            newest: backups[0]?.createdAt ?? null
        };
    }
}
