import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { proto } from '@whiskeysockets/baileys';
import { PostgresAuthStore } from '../src/auth/auth-store.js';
import { AuthError } from '../src/utils/errors.js';
import { createTestDatabase, silentLogger, uniqueId } from './helpers.js';

async function createStore(repository, config, sessionId, { encryptionKey = config.auth.encryptionKey } = {}) {
    return PostgresAuthStore.create({
        sessionId,
        repository,
        encryptionKey,
        logger: silentLogger,
        batchWindowMs: 10,
        maxBatchSize: 5,
        keyVersion: 1
    });
}

test('credentials are encrypted, persisted and reloaded', async () => {
    const { config, database, repository } = await createTestDatabase();
    const sessionId = uniqueId('auth');
    await repository.createSession({ id: sessionId, label: 'auth test' });
    try {
        const store = await createStore(repository, config, sessionId);
        assert.equal(store.creds.registered, false);
        store.creds.registered = true;
        store.creds.me = { id: '254712345678@s.whatsapp.net', name: 'Test User' };
        await store.saveCreds();
        await store.close();

        const row = await repository.getCredentials(sessionId);
        assert.ok(row);
        assert.ok(Buffer.isBuffer(row.creds_ciphertext));
        assert.equal(row.algo, 'aes-256-gcm');

        const reloaded = await createStore(repository, config, sessionId);
        assert.equal(reloaded.creds.registered, true);
        assert.equal(reloaded.creds.me.id, '254712345678@s.whatsapp.net');
        assert.ok(Buffer.isBuffer(reloaded.creds.noiseKey.public));
        await reloaded.close();
    } finally {
        await repository.deleteSession(sessionId);
        await database.close();
    }
});

test('wrong encryption key cannot decrypt stored credentials', async () => {
    const { config, database, repository } = await createTestDatabase();
    const sessionId = uniqueId('auth-key');
    await repository.createSession({ id: sessionId, label: 'key test' });
    try {
        const store = await createStore(repository, config, sessionId);
        store.creds.registered = true;
        await store.saveCreds();
        await store.close();

        await assert.rejects(
            () => createStore(repository, config, sessionId, { encryptionKey: Buffer.alloc(32, 7) }),
            (error) => error instanceof AuthError && /could not be decrypted/.test(error.message)
        );
    } finally {
        await repository.deleteSession(sessionId);
        await database.close();
    }
});

test('signal keys persist, batch, delete and survive reload', async () => {
    const { config, database, repository } = await createTestDatabase();
    const sessionId = uniqueId('signal');
    await repository.createSession({ id: sessionId, label: 'signal test' });
    try {
        const store = await createStore(repository, config, sessionId);

        // Read-after-write is visible before the flush.
        await store.set({ session: { abc: Buffer.from('session-bytes') } });
        const pending = await store.get('session', ['abc']);
        assert.deepEqual(pending.abc, Buffer.from('session-bytes'));

        const appStateKey = proto.Message.AppStateSyncKeyData.create({
            keyId: Buffer.from('key-id'),
            keyData: Buffer.from('key-data')
        });
        await store.set({
            'pre-key': { '1': { public: Buffer.from('pub'), private: Buffer.from('priv') } },
            session: { abc: Buffer.from('session-bytes'), def: Buffer.from('second') },
            'app-state-sync-key': { 'state-1': appStateKey }
        });
        await store.flush();

        const loaded = await store.get('pre-key', ['1']);
        assert.deepEqual(loaded['1'].public, Buffer.from('pub'));
        assert.deepEqual(loaded['1'].private, Buffer.from('priv'));

        const appState = await store.get('app-state-sync-key', ['state-1']);
        assert.ok(Buffer.isBuffer(appState['state-1'].keyData));
        assert.deepEqual(appState['state-1'].keyData, Buffer.from('key-data'));

        await store.set({ session: { abc: null } });
        await store.flush();
        const afterDelete = await store.get('session', ['abc']);
        assert.equal(afterDelete.abc, undefined);

        const ids = [];
        for await (const id of store.listIds('session')) ids.push(id);
        assert.deepEqual(ids.sort(), ['def']);

        const listed = [];
        for await (const [id, value] of store.list('session')) listed.push([id, value]);
        assert.equal(listed.length, 1);
        assert.deepEqual(listed[0][1], Buffer.from('second'));

        await store.clear();
        const remaining = await store.get('session', ['def']);
        assert.equal(remaining.def, undefined);
        await store.close();
    } finally {
        await repository.deleteSession(sessionId);
        await database.close();
    }
});

test('sessions do not share signal keys', async () => {
    const { config, database, repository } = await createTestDatabase();
    const sessionA = uniqueId('iso-a');
    const sessionB = uniqueId('iso-b');
    await repository.createSession({ id: sessionA, label: 'A' });
    await repository.createSession({ id: sessionB, label: 'B' });
    try {
        const storeA = await createStore(repository, config, sessionA);
        const storeB = await createStore(repository, config, sessionB);
        await storeA.set({ session: { shared: Buffer.from('only-A') } });
        await storeB.set({ session: { shared: Buffer.from('only-B') } });
        await storeA.flush();
        await storeB.flush();

        const fromA = await storeA.get('session', ['shared']);
        const fromB = await storeB.get('session', ['shared']);
        assert.deepEqual(fromA.shared, Buffer.from('only-A'));
        assert.deepEqual(fromB.shared, Buffer.from('only-B'));
        assert.equal((await repository.getSignalKeys(sessionA, 'session', ['shared'])).length, 1);
        assert.equal((await repository.getSignalKeys(sessionB, 'session', ['shared'])).length, 1);

        await storeA.close();
        await storeB.close();
    } finally {
        await repository.deleteSession(sessionA);
        await repository.deleteSession(sessionB);
        await database.close();
    }
});

test('failed batch writes are re-queued and retried', async () => {
    const { config, database, repository } = await createTestDatabase();
    const sessionId = uniqueId('retry');
    await repository.createSession({ id: sessionId, label: 'retry test' });
    try {
        const store = await createStore(repository, config, sessionId);
        const original = repository.upsertSignalKeys.bind(repository);
        let failures = 1;
        repository.upsertSignalKeys = async (...args) => {
            if (failures > 0) {
                failures -= 1;
                throw new Error('simulated database outage');
            }
            return original(...args);
        };

        await store.set({ session: { retry: Buffer.from('payload') } });
        await assert.rejects(() => store.flush(), /simulated database outage/);
        assert.equal(store.stats().pending, 1);

        await store.flush();
        assert.equal(store.stats().pending, 0);
        const loaded = await store.get('session', ['retry']);
        assert.deepEqual(loaded.retry, Buffer.from('payload'));
        await store.close();
    } finally {
        await repository.deleteSession(sessionId);
        await database.close();
    }
});
