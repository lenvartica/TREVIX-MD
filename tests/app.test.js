import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { initAuthCreds } from '@whiskeysockets/baileys';
import { createTestDatabase, createFakeSocket, silentLogger } from './helpers.js';
import { PostgresAuthStore } from '../src/auth/auth-store.js';
import { SessionManager } from '../src/bot/session-manager.js';
import { createEngine } from '../src/engine/bridge.js';
import { createPairingService } from '../src/web/pairing-service.js';
import { startWebServer } from '../src/web/server.js';
import { importSessionId } from '../src/index.js';
import { Metrics } from '../src/monitoring/metrics.js';

const PHONE = '254700000000';
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let counter = 0;
const message = (text, from = PHONE, fromMe = true) => ({
    key: { remoteJid: `${from}@s.whatsapp.net`, id: `m${(counter += 1)}`, fromMe },
    message: { conversation: text },
    messageTimestamp: Math.floor(Date.now() / 1000),
    pushName: 'Tester'
});

async function setup() {
    const { config, database, repository } = await createTestDatabase();
    await database.query('TRUNCATE bot_sessions, engine_data CASCADE');
    const sockets = [];
    const engine = createEngine({ repository, logger: silentLogger });
    const manager = new SessionManager({
        config, logger: silentLogger, repository, database, engine,
        encryptionKey: config.auth.encryptionKey,
        metrics: new Metrics({ logger: silentLogger }),
        socketFactory: ({ authState }) => {
            const socket = createFakeSocket({ id: authState.creds.me?.id });
            socket.relayMessage = async (jid, msg) => socket.sent.push({ jid, content: msg });
            socket.sendPresenceUpdate = async () => {};
            socket.readMessages = async () => {};
            sockets.push(socket);
            return socket;
        }
    });
    return { config, database, repository, engine, manager, sockets };
}

/** Stands in for WhatsApp approving a link: stores credentials for the account. */
function fakeAuthFlow(account) {
    return async ({ config, repository, sessionId, method, onCode, onQr }) => {
        if (method === 'pair') onCode('ABCD1234');
        else onQr('qr-payload');
        await wait(150);
        const store = await PostgresAuthStore.create({ sessionId, repository, encryptionKey: config.auth.encryptionKey, logger: silentLogger });
        Object.assign(store.creds, initAuthCreds(), { me: { id: `${account}:3@s.whatsapp.net`, name: 'Tester' }, registered: true });
        await store.saveCreds();
        await store.close();
        return { account: `${account}:3@s.whatsapp.net` };
    };
}

test('open linking, welcome with session ID, commands, relink, restore, logout', async () => {
    const app = await setup();
    const { config, repository, engine, manager, sockets, database } = app;
    await manager.start();
    const pairing = createPairingService({ config, logger: silentLogger, repository, sessionManager: manager, engine, authFlow: fakeAuthFlow(PHONE) });
    const server = await startWebServer({ port: 0, logger: silentLogger, host: '127.0.0.1' });
    server.attach({ repository, pairing, commandCount: engine.commandCount });
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        for (const method of ['pair', 'qr']) {
            const { ticket } = await (await fetch(`${base}/api/pair`, { method: 'POST', body: JSON.stringify({ method, phone: PHONE }) })).json();
            await wait(60);
            const early = await (await fetch(`${base}/api/pair/${ticket}`)).json();
            if (method === 'pair') assert.equal(early.code, 'ABCD1234');
            else assert.match(early.qr, /^data:image\/png/);
            await wait(900);
            assert.equal((await (await fetch(`${base}/api/pair/${ticket}`)).json()).state, 'linked');
            const rows = await repository.listSessions();
            assert.equal(rows.length, 1, 'relink replaces the previous link');
            if (method === 'pair') engine.store.set(rows[0].id, 'vars', { PREFIX: '!' });
            await engine.store.flushAll();
        }

        const [row] = await repository.listSessions();
        const socket = sockets.at(-1);
        socket.emit('connection.update', { connection: 'open' });
        await wait(800);
        const texts = () => socket.sent.map((item) => item.content.text ?? item.content.caption ?? '');
        const id = texts().find((text) => text.startsWith('TREVIXXD~'));
        assert.ok(id, 'session ID sent');
        assert.equal(engine.decodeSession(id).phone, PHONE);
        const welcome = texts().find((text) => text.includes('Welcome'));
        assert.match(welcome, /𝐓𝐑𝐄𝐕𝐈𝐗 𝐗𝐃/);
        assert.match(welcome, /chat\.whatsapp\.com\/GEIVBf7Mx21EBqZn2FOaHF/);
        assert.match(welcome, /Prefix: !/, 'settings survive a relink');

        const run = async (text, from, fromMe) => {
            const before = socket.sent.length;
            const started = Date.now();
            socket.emit('messages.upsert', { type: 'notify', messages: [message(text, from, fromMe)] });
            while (socket.sent.length === before && Date.now() - started < 4000) await wait(5);
            await wait(30);
            return { ms: Date.now() - started, out: JSON.stringify(socket.sent.slice(before).map((i) => i.content), (k, v) => (v?.type === 'Buffer' ? '<bin>' : v)) };
        };
        for (const command of ['!ping', '!alive', '!menu', '!trevixgroup', '!channel']) {
            const result = await run(command);
            assert.ok(result.out.length > 10, `${command} replied`);
            assert.doesNotMatch(result.out, /DECAN ?XMD/i, `${command} is renamed`);
            console.log(command, `${result.ms}ms`, result.out.slice(0, 110));
        }
        // A paired user is owner of their own bot, never operator of the server.
        for (const command of ['!exec id', '!logs', '!envcheck', '!restart', '!reboot', '!database', '!limits download 9', '!update now']) {
            const result = await run(command);
            assert.match(result.out, /server-level|server operator/i, `${command} is locked: ${result.out.slice(0, 200)}`);
        }

        // Restore elsewhere from the SESSION_ID.
        await manager.removeSession(row.id);
        await importSessionId({ value: id, config, logger: silentLogger, repository, engine });
        await manager.reconcile();
        assert.equal(manager.sessions.size, 1);

        const [restored] = await repository.listSessions();
        sockets.at(-1).emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } });
        await wait(500);
        assert.equal(await repository.getSession(restored.id), null, 'logout frees the slot');
    } finally {
        server.close();
        await engine.shutdown();
        await manager.shutdown();
        await database.close();
    }
});
