import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { startWebServer } from '../src/monitoring/web-server.js';
import { runAuthFlow } from '../src/cli/pairing.js';
import { createFakeSocket, createTestDatabase, silentLogger } from './helpers.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 100));

test('web pairing returns a code, survives the restart and enables the session', async () => {
    const { config, database, repository } = await createTestDatabase();
    const sockets = [];
    const socketFactory = ({ authState }) => {
        const socket = createFakeSocket();
        socket.authState = authState;
        socket.requestPairingCode = async () => 'ABCDEFGH';
        sockets.push(socket);
        return socket;
    };
    const server = await startWebServer({
        port: 0,
        host: '127.0.0.1',
        logger: silentLogger,
        config,
        authFlow: (options) => runAuthFlow({ ...options, socketFactory, timeoutMs: 5_000 })
    });
    server.attach({ repository, sessionManager: { stopSession: async () => {} } });
    const url = `http://127.0.0.1:${server.address().port}`;
    const post = (token) =>
        fetch(`${url}/api/pair`, { method: 'POST', body: JSON.stringify({ phone: '254700000001', token }) });
    try {
        assert.equal((await post('wrong')).status, 401);
        const request = post(config.adminToken);
        while (sockets.length === 0) await tick();
        await tick();
        sockets[0].emit('connection.update', { qr: '2@fake' });
        assert.deepEqual(await (await request).json(), { code: 'ABCDEFGH' });

        sockets[0].authState.creds.registered = true;
        sockets[0].authState.creds.me = { id: '254700000001@s.whatsapp.net' };
        sockets[0].emit('connection.update', {
            connection: 'close',
            lastDisconnect: { error: { output: { statusCode: 515 } } }
        });
        await tick();
        assert.equal(sockets.length, 2);
        sockets[1].emit('connection.update', { connection: 'open' });
        await tick();
        await tick();
        assert.equal((await repository.getSession('wa-254700000001')).enabled, true);
        assert.equal((await fetch(url)).headers.get('content-type'), 'text/html; charset=utf-8');
    } finally {
        server.close();
        await repository.deleteSession('wa-254700000001');
        await database.close();
    }
});
