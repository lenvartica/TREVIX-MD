import './setup-env.js';
import { createRequire } from 'node:module';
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
    await database.query('TRUNCATE bot_sessions, engine_data, sticker_items, vcf_members CASCADE');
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
    server.attach({ repository, pairing, sessionManager: manager, commandCount: engine.commandCount, maxSessions: config.maxActiveSessions });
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
        assert.match(welcome, /𝕿𝕽𝕰𝖁𝕴𝖃 𝖃𝕯/, 'bold fraktur is the default');
        assert.match(welcome, /♛ 𝔖𝐢𝐫 𝔇𝐞𝐜𝐚𝐧 ♛/);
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
        // v1.2.0
        assert.match((await run('!menu')).out, /"image"/, 'menu is an image with a caption');
        for (const command of ['!arcade', '!updates', '!botfont', '!daysuntil 2027-01-01', '!fuelcost 120 12 180', '!vcf join Tester', '!vcf', '!botfont fraktur all', '!ping', '!botfont off', '!version']) {
            const result = await run(command);
            assert.doesNotMatch(result.out, /failed/, `${command}: ${result.out.slice(0, 200)}`);
            console.log(command, result.out.slice(0, 160));
        }
        const [{ count }] = (await database.query('SELECT COUNT(*)::int AS count FROM vcf_members')).rows;
        assert.equal(count, 1);

        // .music shows the matched track with tap buttons.
        const U = createRequire(import.meta.url)('../engine/lib/util.js');
        const { ytSearch, http } = U;
        U.ytSearch = async () => [{ id: 'abc', title: 'Rema - Calm Down (Official Video)', channel: 'Rema', duration: '3:59', url: 'https://youtu.be/abc', thumb: 'x' }];
        U.http = async () => Buffer.from('img');
        const music = await run('!music calm down');
        U.ytSearch = ytSearch;
        U.http = http;
        assert.match(music.out, /quick_reply/);
        assert.match(music.out, /Calm Down \(Official Video\)/);
        assert.doesNotMatch(music.out, /externalAdReply/);

        // Panel: closed without a password, open with the right one.
        const login = (password) => fetch(`${base}/api/admin/login`, { method: 'POST', body: JSON.stringify({ password }) });
        delete process.env.ADMIN_PASSWORD;
        delete process.env.ADMIN_TOKEN;
        assert.equal((await login('')).status, 503);
        process.env.ADMIN_PASSWORD = 'test-password';
        assert.equal((await login('nope')).status, 401);
        assert.equal((await fetch(`${base}/api/admin/overview`)).status, 401);
        const { token } = await (await login('test-password')).json();
        const overview = await (await fetch(`${base}/api/admin/overview`, { headers: { authorization: `Bearer ${token}` } })).json();
        assert.equal(overview.sessions.length, 1);
        assert.equal(overview.version, '1.2.0');

        // Two-player rooms.
        const post = async (path, body = {}) => (await fetch(`${base}/api/ttt${path}`, { method: 'POST', body: JSON.stringify(body) })).json();
        const room = await post('');
        const x = await post(`/${room.id}/join`);
        const o = await post(`/${room.id}/join`);
        assert.equal((await post(`/${room.id}/move`, { token: o.token, cell: 0 })).error, 'That move is not allowed.');
        assert.equal((await post(`/${room.id}/move`, { token: x.token, cell: 4 })).board[4], 'X');
        const page = await (await fetch(`${base}/`)).text();
        assert.doesNotMatch(page, /\{\{/);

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
