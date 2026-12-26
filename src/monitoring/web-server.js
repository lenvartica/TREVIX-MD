/**
<<<<<<< HEAD
 * Web front end for Render Web Services: status page and WhatsApp pairing.
 * Public responses carry counts only. Pairing requires ADMIN_TOKEN.
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { runAuthFlow } from '../cli/pairing.js';

const PAGE = readFileSync(new URL('./page.html', import.meta.url));
const MAX_FAILURES = 8;
const LOCK_MS = 10 * 60_000;

const digest = (value) => createHash('sha256').update(String(value)).digest();

export async function startWebServer({ port, logger, config, host = '0.0.0.0', authFlow = runAuthFlow }) {
    let app = null;
    let pairing = false;
    let failures = 0;
    let lockedUntil = 0;

    const send = (res, status, body, type = 'application/json') => {
        res.writeHead(status, {
            'content-type': `${type}; charset=utf-8`,
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY'
        });
        res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };

    async function pair(req, res) {
        if (!app) return send(res, 503, { error: 'Bot is still starting. Try again shortly.' });
        if (Date.now() < lockedUntil) return send(res, 429, { error: 'Too many wrong tokens. Wait 10 minutes.' });

        let raw = '';
        for await (const chunk of req) {
            raw += chunk;
            if (raw.length > 2048) return send(res, 413, { error: 'Request too large' });
        }
        let body;
        try {
            body = JSON.parse(raw);
        } catch {
            return send(res, 400, { error: 'Invalid request' });
        }
        if (!timingSafeEqual(digest(body?.token), digest(config.adminToken))) {
            failures += 1;
            if (failures >= MAX_FAILURES) {
                failures = 0;
                lockedUntil = Date.now() + LOCK_MS;
            }
            return send(res, 401, { error: 'Wrong admin token' });
        }
        failures = 0;

        const phone = String(body.phone ?? '').replace(/\D/g, '');
        if (!/^[1-9]\d{7,14}$/.test(phone)) {
            return send(res, 400, { error: 'Enter the number with country code, e.g. 2547XXXXXXXX' });
        }
        if (pairing) return send(res, 409, { error: 'Another pairing is in progress. Wait 3 minutes.' });
        pairing = true;

        const { repository, sessionManager } = app;
        const id = `wa-${phone}`;
        try {
            const existing = await repository.getSession(id);
            if (existing?.status === 'connected') {
                pairing = false;
                return send(res, 409, { error: 'This number is already linked and connected.' });
            }
            if (existing) {
                // Half-finished or logged-out credentials would block a new link.
                await repository.setSessionEnabled(id, false);
                await sessionManager.stopSession(id, { reason: 'relink' }).catch(() => {});
                await repository.deleteSession(id);
            }
            await repository.createSession({ id, label: id, phone, authMethod: 'pair' });
            // Keep the worker away from the session until linking finishes.
            await repository.setSessionEnabled(id, false);
        } catch (error) {
            pairing = false;
            throw error;
        }

        authFlow({
            config,
            logger,
            repository,
            sessionId: id,
            phone,
            method: 'pair',
            onCode: (code) => send(res, 200, { code })
        })
            .then(async () => {
                await repository.setSessionStatus(id, 'registered', { lastError: '', reconnectAttempts: 0 });
                await repository.setSessionEnabled(id, true);
                if (!res.writableEnded) send(res, 200, { linked: true });
            })
            .catch((error) => {
                logger.warn({ err: error }, 'Web pairing failed');
                if (!res.writableEnded) send(res, 502, { error: 'Pairing failed. Try again.' });
            })
            .finally(() => {
                pairing = false;
            });
    }

    async function route(req, res) {
        const path = (req.url ?? '/').split('?')[0];
        if (req.method === 'POST' && path === '/api/pair') return pair(req, res);
        if (path === '/healthz') return send(res, 200, 'ok\n', 'text/plain');
        if (path === '/') return send(res, 200, PAGE, 'text/html');
        if (path === '/api/status') {
            const sessions = app ? await app.repository.listSessions() : [];
            return send(res, 200, {
                ready: Boolean(app),
                connected: sessions.filter((row) => row.status === 'connected').length,
                sessions: sessions.length,
                uptime: Math.floor(process.uptime())
            });
        }
        return send(res, 404, { error: 'Not found' });
    }

    const server = createServer((req, res) => {
        route(req, res).catch((error) => {
            logger.error({ err: error }, 'HTTP request failed');
            if (!res.writableEnded) send(res, 500, { error: 'Server error' });
        });
    });
    server.attach = (dependencies) => {
        app = dependencies;
    };
=======
 * Minimal HTTP listener so the worker can run as a Render Web Service.
 * Exposes liveness only: no session, account or database details.
 */

import { createServer } from 'node:http';

export async function startWebServer({ port, logger, host = '0.0.0.0' }) {
    const server = createServer((req, res) => {
        const path = (req.url ?? '/').split('?')[0];
        const known = path === '/' || path === '/healthz';
        res.writeHead(known ? 200 : 404, {
            'content-type': 'text/plain; charset=utf-8',
            'cache-control': 'no-store'
        });
        res.end(known ? 'ok\n' : 'not found\n');
    });
>>>>>>> 311e5c9dc8cad2afb5e672c0f5d427f859b9ddbb

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
            server.off('error', reject);
            resolve();
        });
    });

    server.on('error', (error) => logger.error({ err: error }, 'HTTP server error'));
<<<<<<< HEAD
    logger.info({ port: server.address().port }, 'Web server listening');
=======
    logger.info({ port: server.address().port }, 'HTTP health server listening');
>>>>>>> 311e5c9dc8cad2afb5e672c0f5d427f859b9ddbb
    return server;
}
