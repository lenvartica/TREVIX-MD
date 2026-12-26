/** Status page and self-service linking. Public responses never list numbers. */

import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { PairingError } from './pairing-service.js';
import { createAdmin } from './admin.js';
import { createRooms } from './arcade-rooms.js';

const require = createRequire(import.meta.url);
const { CHANNEL_URL, GROUP_URL } = require('../../engine/lib/links.js');

const [RELEASE] = require('../../engine/lib/changelog.js');
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const GAMES = read('./games.html');
const ADMIN = read('./admin.html');
const PAGE = read('./page.html')
    .replaceAll('{{VERSION}}', RELEASE.version)
    .replaceAll('{{CHANGES}}', RELEASE.changes.map((c) => `<li>${c.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</li>`).join(''))
    .replaceAll('{{CHANNEL_URL}}', CHANNEL_URL)
    .replaceAll('{{GROUP_URL}}', GROUP_URL);
const BANNER = readFileSync(new URL('../../engine/assets/bot.jpg', import.meta.url));

export async function startWebServer({ port, logger, host = '0.0.0.0' }) {
    let app = null;
    const admin = createAdmin();
    const rooms = createRooms();

    const send = (res, status, body, type = 'application/json') => {
        res.writeHead(status, {
            'content-type': type === 'image/jpeg' ? type : `${type}; charset=utf-8`,
            'cache-control': type === 'image/jpeg' ? 'public, max-age=86400' : 'no-store',
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY'
        });
        res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };

    async function readJson(req) {
        let raw = '';
        for await (const chunk of req) {
            raw += chunk;
            if (raw.length > 1024) throw new PairingError('Request too large', 413);
        }
        try {
            return JSON.parse(raw) ?? {};
        } catch {
            throw new PairingError('Invalid request');
        }
    }

    // Behind Render, the first forwarded address is the visitor.
    const clientOf = (req) =>
        String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';

    async function route(req, res) {
        const path = (req.url ?? '/').split('?')[0];
        if (path === '/healthz') return send(res, 200, 'ok\n', 'text/plain');
        if (path === '/') return send(res, 200, PAGE, 'text/html');
        if (path === '/games') return send(res, 200, GAMES, 'text/html');
        if (path === '/trevixmd' || path === '/trevixmd/') return send(res, 200, ADMIN, 'text/html');
        const ttt = /^\/api\/ttt(?:\/([0-9a-f]{10})(?:\/(join|move))?)?$/.exec(path);
        if (ttt) {
            const [, id, verb] = ttt;
            if (req.method === 'POST' && !id) return send(res, 201, rooms.create());
            if (req.method === 'POST' && verb === 'join') return send(res, 200, rooms.join(id));
            if (req.method === 'POST' && verb === 'move') return send(res, 200, rooms.move(id, await readJson(req)));
            if (req.method === 'GET' && id && !verb) return send(res, 200, rooms.state(id));
        }
        if (path.startsWith('/api/admin/')) {
            if (!app) throw new PairingError('Bot is still starting. Try again shortly.', 503);
            if (req.method === 'POST' && path === '/api/admin/login') {
                return send(res, 200, admin.login((await readJson(req)).password, clientOf(req)));
            }
            admin.check(req.headers.authorization);
            if (req.method === 'GET' && path === '/api/admin/overview') return send(res, 200, await admin.overview(app));
            if (req.method === 'POST' && path === '/api/admin/action') return send(res, 200, await admin.action(app, await readJson(req)));
        }
        if (path === '/banner.jpg') return send(res, 200, BANNER, 'image/jpeg');
        if (path === '/api/status') {
            const rows = app ? await app.repository.listSessions() : [];
            return send(res, 200, {
                ready: Boolean(app),
                connected: rows.filter((row) => row.status === 'connected').length,
                sessions: rows.filter((row) => row.enabled).length,
                commands: app?.commandCount ?? 0,
                uptime: Math.floor(process.uptime())
            });
        }
        if (path === '/api/pair' || path.startsWith('/api/pair/')) {
            if (!app) throw new PairingError('Bot is still starting. Try again shortly.', 503);
            if (req.method === 'POST' && path === '/api/pair') {
                const body = await readJson(req);
                const client = clientOf(req);
                const ticket = await app.pairing.start({ method: body.method, phone: body.phone, client });
                return send(res, 202, { ticket });
            }
            const status = app.pairing.status(path.slice('/api/pair/'.length));
            if (status) return send(res, 200, status);
        }
        return send(res, 404, { error: 'Not found' });
    }

    const server = createServer((req, res) => {
        route(req, res).catch((error) => {
            if (error instanceof PairingError) return send(res, error.status, { error: error.message });
            logger.error({ err: error }, 'HTTP request failed');
            if (!res.writableEnded) send(res, 500, { error: 'Server error' });
        });
    });
    server.attach = (dependencies) => {
        app = dependencies;
    };

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
            server.off('error', reject);
            resolve();
        });
    });
    server.on('error', (error) => logger.error({ err: error }, 'HTTP server error'));
    logger.info({ port: server.address().port }, 'Web server listening');
    return server;
}
