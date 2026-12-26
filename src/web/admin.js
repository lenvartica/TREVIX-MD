/** Operator panel API behind /trevixmd. The password comes from the server environment only. */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import { createLimiter, PairingError } from './pairing-service.js';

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
                sessions: rows.map((row) => ({ id: row.id, phone: row.phone, status: row.status, lastError: row.last_error ?? '' }))
            };
        },

        async action(app, { action, id }) {
            if (!(await app.repository.getSession(String(id)))) throw new PairingError('No such bot.', 404);
            if (action === 'restart') await app.sessionManager.restartSession(id, { reason: 'admin' });
            else if (action === 'remove') await app.sessionManager.removeSession(id, { reason: 'admin' });
            else throw new PairingError('Unknown action.');
            return { ok: true };
        }
    };
}
