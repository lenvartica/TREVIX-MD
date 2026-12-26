import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionManager } from '../src/bot/session-manager.js';
import { Metrics } from '../src/monitoring/metrics.js';
import { StorageManager } from '../src/storage/manager.js';
import { RotatingFileStream } from '../src/storage/log-stream.js';
import { createTestDatabase, createFakeSocketFactory, silentLogger, testConfig, uniqueId } from './helpers.js';

test('session manager shutdown stops every socket and is idempotent', async () => {
    const { config, database, repository } = await createTestDatabase();
    const created = [];
    const manager = new SessionManager({
        config,
        logger: silentLogger,
        repository,
        database,
        encryptionKey: config.auth.encryptionKey,
        metrics: new Metrics({ logger: silentLogger }),
        socketFactory: createFakeSocketFactory({ created })
    });
    const idA = uniqueId('shutdown-a');
    const idB = uniqueId('shutdown-b');
    await repository.createSession({ id: idA, label: 'A' });
    await repository.createSession({ id: idB, label: 'B' });
    await manager.start();
    try {
        await manager.startSession(idA);
        await manager.startSession(idB);
        assert.equal(created.length, 2);
        await manager.shutdown({ reason: 'test' });
        assert.equal(manager.activeCount, 0);
        assert.equal(created.every((entry) => entry.socket.ended), true);
        assert.equal((await repository.getSession(idA)).status, 'stopped');
        await manager.shutdown({ reason: 'again' });
    } finally {
        await manager.shutdown().catch(() => {});
        await repository.deleteSession(idA);
        await repository.deleteSession(idB);
        await database.close();
    }
});

test('storage manager closes the log stream and stops schedulers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'trevix-shutdown-'));
    const { database, repository } = await createTestDatabase();
    try {
        const config = testConfig({ STORAGE_DIR: dir, BACKUP_ENABLED: 'false' });
        const logStream = new RotatingFileStream({ dir: join(dir, 'logs'), maxBytes: 1_000, retentionDays: 1 });
        await logStream.init();
        const storage = new StorageManager({ config, logger: silentLogger, repository, logStream });
        await storage.init();
        storage.startSchedulers({ runCleanupImmediately: false });
        await storage.close();
        assert.equal(logStream.closed, true);
    } finally {
        await database.close();
        await rm(dir, { recursive: true, force: true });
    }
});
