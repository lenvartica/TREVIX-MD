/** Status page and self-service linking. Public responses never list numbers. */

import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { PairingError } from './pairing-service.js';
import { createAdmin } from './admin.js';
import { checkGithub } from './github.js';
import { renderPage } from './pages.js';
import { uptimeStrip } from '../monitoring/history.js';

const require = createRequire(import.meta.url);
const { CHANNEL_URL, GROUP_URL } = require('../../engine/lib/links.js');

const { REPO } = require('../../engine/lib/repo.js');
const [RELEASE] = require('../../engine/lib/changelog.js');
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const FX = read('./fx.js');
const withFx = (html) => html.replace('</body>', '<script src="/fx.js"></script>\n</body>');
const ADMIN = withFx(read('./admin.html'));
const PAGE = withFx(read('./page.html'))
    .replaceAll('{{VERSION}}', RELEASE.version)
    .replaceAll('{{CHANGES}}', RELEASE.changes.map((c) => `<li>${c.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</li>`).join(''))
    .replaceAll('{{CHANNEL_URL}}', CHANNEL_URL)
    .replaceAll('{{GROUP_URL}}', GROUP_URL);
const asset = (name) => readFileSync(new URL(`../../engine/assets/${name}`, import.meta.url));
// Optional screenshots for the linking guide.
const guide = [1, 2, 3].flatMap((n) => {
    try {
        return [[`/guide/step${n}.jpg`, [readFileSync(new URL(`./guide/step${n}.jpg`, import.meta.url)), 'image/jpeg']]];
    } catch {
        return [];
    }
});
const IMAGES = {
    ...Object.fromEntries(guide),
    '/logo.jpg': [asset('logo.jpg'), 'image/jpeg'],
    '/og.jpg': [asset('og.jpg'), 'image/jpeg'],
    '/icon.png': [asset('icon.png'), 'image/png']
};

// Link previews need full addresses. PUBLIC_URL wins, then Render's, then the address visited.
function originOf(req) {
    const fixed = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL;
    if (fixed && /^https?:\/\/[\w.\-:]+\/?$/.test(fixed)) return fixed.replace(/\/$/, '');
    const host = String(req.headers.host ?? '');
    if (!/^[\w.\-]+(:\d+)?$/.test(host)) return '';
    const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0] === 'https' ? 'https' : 'http';
    return `${proto}://${host}`;
}

export async function startWebServer({ port, logger, host = '0.0.0.0' }) {
    let app = null;
    const admin = createAdmin();

    const send = (res, status, body, type = 'application/json') => {
        res.writeHead(status, {
            'content-type': /^image\/(jpeg|png)$/.test(type) ? type : `${type}; charset=utf-8`,
            'cache-control': /^image\/(jpeg|png)$/.test(type) ? 'public, max-age=86400' : 'no-store',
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
        if (path === '/') return send(res, 200, PAGE.replaceAll('{{ORIGIN}}', originOf(req)), 'text/html');
        if (path === '/trevixmd' || path === '/trevixmd/') return send(res, 200, ADMIN, 'text/html');
        if (path.startsWith('/api/admin/')) {
            if (!app) throw new PairingError('Bot is still starting. Try again shortly.', 503);
            if (req.method === 'POST' && path === '/api/admin/login') {
                return send(res, 200, admin.login((await readJson(req)).password, clientOf(req)));
            }
            admin.check(req.headers.authorization);
            if (req.method === 'GET' && path === '/api/admin/overview') return send(res, 200, await admin.overview(app));
            if (req.method === 'GET' && path === '/api/admin/history') {
                return send(res, 200, await admin.history(app, new URL(req.url, 'http://x').searchParams.get('range')));
            }
            if (req.method === 'GET') {
                const sticker = /^\/api\/admin\/sticker\/(\d{1,15})$/.exec(path);
                if (sticker) return send(res, 200, await admin.sticker(app, sticker[1]), 'image/webp');
                const kind = /^\/api\/admin\/(logs|stickers|contacts)$/.exec(path);
                if (kind) return send(res, 200, await admin.data(app, kind[1]));
            }
            if (req.method === 'POST' && path === '/api/admin/action') return send(res, 200, await admin.action(app, await readJson(req)));
        }
        if (IMAGES[path]) return send(res, 200, ...IMAGES[path]);
        const page = renderPage(path, {
            repo: REPO,
            site: process.env.SITE_URL || 'https://decankonnect.co.ke',
            email: process.env.SUPPORT_EMAIL || '',
            channel: CHANNEL_URL,
            group: GROUP_URL
        });
        if (page) return send(res, 200, page, 'text/html');
        if (path === '/fx.js') return send(res, 200, FX, 'text/javascript');
        if (path === '/api/github') {
            const user = new URL(req.url, 'http://x').searchParams.get('user') ?? '';
            return send(res, 200, await checkGithub(user, REPO));
        }
        if (path === '/api/uptime') {
            return send(res, 200, { slots: app ? uptimeStrip(await app.repository.metricSamples(24)) : [] });
        }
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
