import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionManager } from '../src/bot/session-manager.js';
import { Metrics } from '../src/monitoring/metrics.js';
import { SessionError } from '../src/utils/errors.js';
import { createTestDatabase, createFakeSocketFactory, silentLogger, uniqueId } from './helpers.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function createManager({ config, database, repository, factory }) {
    const manager = new SessionManager({
        config,
        logger: silentLogger,
        repository,
        database,
        encryptionKey: config.auth.encryptionKey,
        metrics: new Metrics({ logger: silentLogger }),
        socketFactory: factory
    });
    await manager.start();
    return manager;
}

test('sessions are isolated, duplicate starts are ignored and stop is per-session', async () => {
    const { config, database, repository } = await createTestDatabase();
    const created = [];
    const manager = await createManager({
        config,
        database,
        repository,
        factory: createFakeSocketFactory({ created })
    });
    const idA = uniqueId('iso-a');
    const idB = uniqueId('iso-b');
    await repository.createSession({ id: idA, label: 'A' });
    await repository.createSession({ id: idB, label: 'B' });

    try {
        await manager.startSession(idA);
        await manager.startSession(idB);
        assert.equal(created.length, 2);

        const before = created.length;
        await manager.startSession(idA);
        assert.equal(created.length, before);

        const socketA = manager.getSession(idA).socket;
        await manager.stopSession(idA);
        assert.equal(socketA.ended, true);
        assert.equal(manager.getSession(idA), null);
        assert.notEqual(manager.getSession(idB), null);

        await manager.shutdown();
        assert.equal(manager.activeCount, 0);
        assert.equal(created[1].socket.ended, true);
    } finally {
        await manager.shutdown().catch(() => {});
        await repository.deleteSession(idA);
        await repository.deleteSession(idB);
        await database.close();
    }
});

test('a failing session does not affect other sessions', async () => {
    const { config, database, repository } = await createTestDatabase();
    const created = [];
    const badId = uniqueId('bad');
    const goodId = uniqueId('good');
    await repository.createSession({ id: badId, label: 'bad' });
    await repository.createSession({ id: goodId, label: 'good' });
    const manager = await createManager({
        config,
        database,
        repository,
        factory: createFakeSocketFactory({ failFor: new Set([badId]), created })
    });
    try {
        await assert.rejects(() => manager.startSession(badId), /simulated socket failure/);
        assert.equal(manager.getSession(badId), null);
        assert.equal((await repository.getSession(badId)).status, 'error');

        await manager.startSession(goodId);
        assert.equal(created.length, 1);
        assert.equal(manager.getSession(goodId).status, 'connecting');
    } finally {
        await manager.shutdown().catch(() => {});
        await repository.deleteSession(badId);
        await repository.deleteSession(goodId);
        await database.close();
    }
});

test('maximum session limit is enforced', async () => {
    const { config, database, repository } = await createTestDatabase();
    const created = [];
    const manager = await createManager({
        config,
        database,
        repository,
        factory: createFakeSocketFactory({ created })
    });
    const ids = [uniqueId('limit-a'), uniqueId('limit-b'), uniqueId('limit-c')];
    for (const id of ids) await repository.createSession({ id, label: id });
    try {
        await manager.startSession(ids[0]);
        await manager.startSession(ids[1]);
        await assert.rejects(() => manager.startSession(ids[2]), SessionError);
        assert.equal(manager.activeCount, config.maxActiveSessions);
    } finally {
        await manager.shutdown().catch(() => {});
        for (const id of ids) await repository.deleteSession(id);
        await database.close();
    }
});

test('AUTO_START_SESSIONS=false only connects explicitly requested sessions', async () => {
    const { config, database, repository } = await createTestDatabase();
    const created = [];
    const existing = uniqueId('manual-existing');
    const added = uniqueId('manual-added');
    await repository.createSession({ id: existing, label: 'existing' });
    await repository.clearStartRequested(existing);

    const manager = await createManager({
        config: { ...config, autoStartSessions: false },
        database,
        repository,
        factory: createFakeSocketFactory({ created })
    });

    try {
        // A pre-existing session that was not explicitly requested stays offline.
        assert.equal(created.length, 0);
        assert.equal(manager.getSession(existing), null);

        // A session added through the CLI is a fresh request and reconciles in.
        await repository.createSession({ id: added, label: 'added' });
        await manager.reconcile();
        assert.ok(manager.getSession(added));
        assert.equal(manager.getSession(existing), null);
        assert.equal((await repository.getSession(added)).start_requested, false);
    } finally {
        await manager.shutdown().catch(() => {});
        await repository.deleteSession(existing);
        await repository.deleteSession(added);
        await database.close();
    }
});

test('connection loss schedules a reconnect and logged-out sessions do not reconnect', async () => {
    const { config, database, repository } = await createTestDatabase();
    const created = [];
    const manager = await createManager({
        config,
        database,
        repository,
        factory: createFakeSocketFactory({ created })
    });
    const id = uniqueId('reconnect');
    await repository.createSession({ id, label: 'reconnect' });
    try {
        const session = await manager.startSession(id);
        const firstSocket = session.socket;
        firstSocket.emit('connection.update', {
            connection: 'close',
            lastDisconnect: { error: { message: 'connection lost', output: { statusCode: 408 } } }
        });
        await sleep(100);
        assert.equal(session.reconnect.pending, true);
        await sleep(600);
        assert.equal(created.length, 2);
        assert.equal(session.reconnect.attempt, 1);

        const secondSocket = session.socket;
        secondSocket.emit('connection.update', {
            connection: 'close',
            lastDisconnect: { error: { message: 'logged out', output: { statusCode: 401 } } }
        });
        assert.equal(session.status, 'logged_out');
        await sleep(600);
        assert.equal(created.length, 2);
    } finally {
        await manager.shutdown().catch(() => {});
        await repository.deleteSession(id);
        await database.close();
    }
});

test('connection replacement does not trigger a reconnect', async () => {
    const { config, database, repository } = await createTestDatabase();
    const created = [];
    const manager = await createManager({
        config,
        database,
        repository,
        factory: createFakeSocketFactory({ created })
    });
    const id = uniqueId('replaced');
    await repository.createSession({ id, label: 'replaced' });
    try {
        const session = await manager.startSession(id);
        session.socket.emit('connection.update', {
            connection: 'close',
            lastDisconnect: { error: { message: 'replaced', output: { statusCode: 440 } } }
        });
        await sleep(600);
        assert.equal(created.length, 1);
        assert.equal(session.reconnect.pending, false);
        assert.equal(session.status, 'disconnected');
    } finally {
        await manager.shutdown().catch(() => {});
        await repository.deleteSession(id);
        await database.close();
    }
});

test('successful connection resets the reconnect controller', async () => {
    const { config, database, repository } = await createTestDatabase();
    const manager = await createManager({
        config,
        database,
        repository,
        factory: createFakeSocketFactory({ created: [] })
    });
    const id = uniqueId('open');
    await repository.createSession({ id, label: 'open' });
    try {
        const session = await manager.startSession(id);
        session.reconnect.attempt = 5;
        session.socket.emit('connection.update', { connection: 'open' });
        await sleep(50);
        assert.equal(session.status, 'connected');
        assert.equal(session.reconnect.attempt, 0);
        assert.equal((await repository.getSession(id)).status, 'connected');
    } finally {
        await manager.shutdown().catch(() => {});
        await repository.deleteSession(id);
        await database.close();
    }
});
