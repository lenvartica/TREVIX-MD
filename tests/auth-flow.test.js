import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { runAuthFlow } from '../src/cli/pairing.js';
import { PostgresAuthStore } from '../src/auth/auth-store.js';
import { createFakeSocket, createTestDatabase, silentLogger, uniqueId } from './helpers.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 50));

function createFactory(created) {
    return ({ authState, sessionId }) => {
        const socket = createFakeSocket();
        socket.authState = authState;
        socket.sessionId = sessionId;
        socket.pairingCode = null;
        socket.requestPairingCode = async (phone) => {
            socket.pairingCode = 'ABCD-EFGH';
            socket.requestedPhone = phone;
            return socket.pairingCode;
        };
        created.push(socket);
        return socket;
    };
}

test('QR authentication persists credentials for the worker', async () => {
    const { config, database, repository } = await createTestDatabase();
    const sessionId = uniqueId('flow-qr');
    await repository.createSession({ id: sessionId, label: 'QR flow' });
    const created = [];
    try {
        const flow = runAuthFlow({
            config,
            logger: silentLogger,
            repository,
            sessionId,
            method: 'qr',
            timeoutMs: 5_000,
            socketFactory: createFactory(created)
        });
        await tick();
        assert.equal(created.length, 1);
        const socket = created[0];
        socket.emit('connection.update', { qr: '2@fake-qr' });
        socket.authState.creds.registered = true;
        socket.authState.creds.me = { id: '254712345678@s.whatsapp.net' };
        socket.emit('creds.update');
        await tick();
        socket.emit('connection.update', { connection: 'open' });

        const result = await flow;
        assert.equal(result.account, '254712345678@s.whatsapp.net');
        assert.equal(result.method, 'qr');
        assert.equal(socket.ended, true);

        const row = await repository.getCredentials(sessionId);
        assert.ok(row);
        const reloaded = await PostgresAuthStore.create({
            sessionId,
            repository,
            encryptionKey: config.auth.encryptionKey,
            logger: silentLogger
        });
        assert.equal(reloaded.creds.registered, true);
        assert.equal(reloaded.creds.me.id, '254712345678@s.whatsapp.net');
        await reloaded.close();
    } finally {
        await repository.deleteSession(sessionId);
        await database.close();
    }
});

test('pairing-code authentication requests a code and persists credentials', async () => {
    const { config, database, repository } = await createTestDatabase();
    const sessionId = uniqueId('flow-pair');
    await repository.createSession({ id: sessionId, label: 'Pair flow', authMethod: 'pair' });
    const created = [];
    try {
        const flow = runAuthFlow({
            config,
            logger: silentLogger,
            repository,
            sessionId,
            phone: '254712345678',
            timeoutMs: 5_000,
            socketFactory: createFactory(created)
        });
        await tick();
        const socket = created[0];
        socket.emit('connection.update', { connection: 'open' });
        await tick();
        assert.equal(socket.pairingCode, 'ABCD-EFGH');
        assert.equal(socket.requestedPhone, '254712345678');

        socket.authState.creds.registered = true;
        socket.authState.creds.me = { id: '254712345678@s.whatsapp.net' };
        socket.emit('creds.update');
        await tick();
        socket.emit('connection.update', { connection: 'open' });

        const result = await flow;
        assert.equal(result.method, 'pair');
        assert.equal(result.alreadyRegistered, false);
        assert.ok(await repository.getCredentials(sessionId));
    } finally {
        await repository.deleteSession(sessionId);
        await database.close();
    }
});

test('an already authenticated session does not create a socket', async () => {
    const { config, database, repository } = await createTestDatabase();
    const sessionId = uniqueId('flow-registered');
    await repository.createSession({ id: sessionId, label: 'Registered' });
    const created = [];
    try {
        const store = await PostgresAuthStore.create({
            sessionId,
            repository,
            encryptionKey: config.auth.encryptionKey,
            logger: silentLogger
        });
        store.creds.registered = true;
        store.creds.me = { id: '254700000000@s.whatsapp.net' };
        await store.saveCreds();
        await store.close();

        const result = await runAuthFlow({
            config,
            logger: silentLogger,
            repository,
            sessionId,
            method: 'qr',
            timeoutMs: 2_000,
            socketFactory: createFactory(created)
        });
        assert.equal(result.alreadyRegistered, true);
        assert.equal(created.length, 0);
    } finally {
        await repository.deleteSession(sessionId);
        await database.close();
    }
});
