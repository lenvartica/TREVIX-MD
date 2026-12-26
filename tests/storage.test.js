import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaManager } from '../src/storage/media.js';
import { BackupManager } from '../src/storage/backups.js';
import { RotatingFileStream } from '../src/storage/log-stream.js';
import { CleanupEngine } from '../src/storage/cleanup.js';
import { MediaError } from '../src/utils/errors.js';
import { silentLogger, testConfig } from './helpers.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function tempDir() {
    return mkdtemp(join(tmpdir(), 'trevix-storage-'));
}

test('media is validated, deduplicated and content-addressed', async () => {
    const dir = await tempDir();
    try {
        const config = testConfig({ MEDIA_MAX_SIZE_MB: '1', MEDIA_ALLOWED_MIME: 'image/png,image/jpeg' });
        const media = new MediaManager({ config, logger: silentLogger, directory: join(dir, 'media') });
        await media.init();
        const payload = Buffer.from('png-bytes');
        const saved = await media.saveBuffer(payload, { mime: 'image/png' });
        assert.equal(saved.filename.endsWith('.png'), true);
        assert.equal(saved.duplicate, false);
        const again = await media.saveBuffer(payload, { mime: 'image/png' });
        assert.equal(again.duplicate, true);
        assert.equal(again.filename, saved.filename);

        await assert.rejects(() => media.saveBuffer(payload, { mime: 'application/zip' }), MediaError);
        await assert.rejects(
            () => media.saveBuffer(Buffer.alloc(1.1 * 1024 * 1024), { mime: 'image/png' }),
            MediaError
        );
        await assert.rejects(() => media.read('../outside.txt'), /traversal/);
        assert.deepEqual(await media.read(saved.filename), payload);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('expired media is removed', async () => {
    const dir = await tempDir();
    try {
        const config = testConfig({ MEDIA_MAX_AGE_DAYS: '1' });
        const media = new MediaManager({ config, logger: silentLogger, directory: join(dir, 'media') });
        await media.init();
        const saved = await media.saveBuffer(Buffer.from('old'), { mime: 'image/png' });
        const old = new Date(Date.now() - 10 * 86_400_000);
        await utimes(saved.path, old, old);
        const result = await media.cleanupExpired(1);
        assert.equal(result.removed, 1);
        await assert.rejects(() => stat(saved.path));
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('operational backups are compressed, verified and rotated without credentials', async () => {
    const dir = await tempDir();
    try {
        const config = testConfig({ BACKUP_RETENTION_COUNT: '2' });
        const repository = {
            listSessions: async () => [{ id: 'main' }],
            listAllSettings: async () => [{ session_id: 'main', key: 'prefix', value: '.' }],
            listAllUsers: async () => [],
            listAllGroupSettings: async () => [],
            listAllBlocked: async () => [],
            listAllPremium: async () => [],
            listAllStatistics: async () => [],
            listRecentCommands: async () => [],
            recentAudit: async () => []
        };
        const backups = new BackupManager({ config, logger: silentLogger, repository, directory: join(dir, 'backups') });
        await backups.init();
        const first = await backups.create({ reason: 'test' });
        assert.equal(first.verified, true);
        assert.match(first.sha256, /^[a-f0-9]{64}$/);
        assert.equal(first.tables.bot_sessions, 1);

        const verification = await backups.verify(first.path);
        assert.equal(verification.ok, true);
        const compressed = await readFile(first.path);
        const { gunzipSync } = await import('node:zlib');
        const parsed = JSON.parse(gunzipSync(compressed).toString('utf8'));
        assert.equal('wa_auth_credentials' in parsed.tables, false);
        assert.equal('wa_signal_keys' in parsed.tables, false);

        await backups.create({ reason: 'test' });
        await backups.create({ reason: 'test' });
        const files = await readdir(join(dir, 'backups'));
        assert.equal(files.length, 2);
        const usage = await backups.usage();
        assert.equal(usage.count, 2);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('log stream rotates by size and prunes old files', async () => {
    const dir = await tempDir();
    try {
        const stream = new RotatingFileStream({ dir, maxBytes: 200, retentionDays: 1 });
        await stream.init();
        for (let index = 0; index < 20; index += 1) {
            stream.write(`${JSON.stringify({ index, msg: 'x'.repeat(40) })}\n`);
        }
        await sleep(150);
        const files = await readdir(dir);
        assert.ok(files.some((name) => name.startsWith('trevix-')));
        const rotated = files.find((name) => name.startsWith('trevix-'));
        const old = new Date(Date.now() - 10 * 86_400_000);
        await utimes(join(dir, rotated), old, old);
        const removed = await stream.prune();
        assert.equal(removed, 1);
        await stream.close();
        assert.equal(stream.closed, true);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test('cleanup engine aggregates retention tasks', async () => {
    const dir = await tempDir();
    try {
        const config = testConfig({ CLEANUP_INTERVAL_HOURS: '6' });
        const media = new MediaManager({ config, logger: silentLogger, directory: join(dir, 'media') });
        await media.init();
        const repository = {
            runCleanup: async () => ({ expiredMessages: 2, oldCommands: 3, oldAudit: 4 })
        };
        const logStream = { prune: async () => 1, close: async () => {} };
        const backupManager = { rotate: async () => ({ removed: 1 }) };
        const engine = new CleanupEngine({ config, logger: silentLogger, repository, media, backupManager, logStream });
        const summary = await engine.runOnce({ reason: 'test' });
        assert.equal(summary.database.expiredMessages, 2);
        assert.equal(summary.logsRemoved, 1);
        assert.equal(summary.backupsRemoved, 1);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});
