/** Operator panel API behind /trevixmd. The password comes from the server environment only. */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import { bucketSamples } from '../monitoring/history.js';
import { recentLogs } from '../logger.js';
import { createLimiter, PairingError } from './pairing-service.js';

import { audit, controlData, people, setRule } from './admin-control.js';

const require = createRequire(import.meta.url);
const VERSION = require('../../package.json').version;
const TOKEN_MS = 60 * 60_000;
const digest = (value) => createHash('sha256').update(String(value)).digest();

export function createAdmin({ password = () => process.env.ADMIN_PASSWORD || process.env.ADMIN_TOKEN || '' } = {}) {
    const tokens = new Map();
    const perClient = createLimiter({ max: 5, windowMs: 15 * 60_000 });
    const everyone = createLimiter({ max: 40, windowMs: 15 * 60_000 });

    return {
        login(value, client) {
            if (!password()) throw new PairingError('Set ADMIN_PASSWORD on the server to turn the panel on.', 503);
            if (!perClient(client) || !everyone('all')) throw new PairingError('Too many attempts. Wait 15 minutes.', 429);
            if (!timingSafeEqual(digest(value ?? ''), digest(password()))) throw new PairingError('Wrong password.', 401);
            const token = randomBytes(24).toString('base64url');
            tokens.set(token, Date.now() + TOKEN_MS);
            return { token };
        },

        check(header) {
            const token = String(header ?? '').replace(/^Bearer /, '');
            if (!((tokens.get(token) ?? 0) > Date.now())) {
                tokens.delete(token);
                throw new PairingError('Sign in again.', 401);
            }
        },

        async overview(app) {
            const rows = await app.repository.listSessions();
            return {
                version: VERSION,
                commands: app.commandCount,
                uptime: Math.floor(process.uptime()),
                memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
                limit: app.maxSessions,
                connected: rows.filter((row) => row.status === 'connected').length,
                sessions: rows.map((row) => ({ id: row.id, phone: row.phone, status: row.status, lastError: row.last_error ?? '', created: row.created_at, lastSeen: row.last_seen_at, lastMessage: app.sessionManager?.engine?.entries?.get(row.id)?.rt.lastMessageAt ?? null }))
            };
        },

        async history(app, range) {
            const view = range === '7d' ? { hours: 168, slotMinutes: 120 } : { hours: 24, slotMinutes: 15 };
            return { points: bucketSamples(await app.repository.metricSamples(view.hours), view) };
        },

        async data(app, kind) {
            if (kind === 'people') return people(app);
            if (kind === 'control') return controlData(app);
            if (kind === 'logs') return { logs: recentLogs().reverse() };
            if (kind === 'stickers') return { stickers: await app.repository.recentStickers() };
            if (kind === 'contacts') return { contacts: await app.repository.vcfMembers() };
            throw new PairingError('Not found', 404);
        },

        async sticker(app, id) {
            const row = await app.repository.stickerData(id);
            if (!row?.data) throw new PairingError('No such sticker.', 404);
            return row.data;
        },

        async action(app, body) {
            const { action, id } = body;
            if (action === 'rule') {
                await setRule(app, body);
                await audit(app.repository.db, `rule off=${body.off === true} cooldown=${Number(body.cooldown || 0)}`, id);
                return { ok: true };
            }
            if (action === 'deleteSticker') {
                if (!/^\d+$/.test(String(id))) throw new PairingError('No such sticker.', 404);
                await app.repository.deleteSticker(id);
                return { ok: true };
            }
            if (!(await app.repository.getSession(String(id)))) throw new PairingError('No such bot.', 404);
            if (action === 'restart') await app.sessionManager.restartSession(id, { reason: 'admin' });
            else if (action === 'remove') await app.sessionManager.removeSession(id, { reason: 'admin' });
            else if (action === 'stop') await app.sessionManager.stopSession(id, { reason: 'admin' });
            else if (action === 'start') await app.sessionManager.startSession(id);
            else throw new PairingError('Unknown action.');
            await audit(app.repository.db, action, id);
            return { ok: true };
        }
    };
}
