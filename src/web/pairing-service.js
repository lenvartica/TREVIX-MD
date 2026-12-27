/**
 * Public self-service linking (pairing code or QR). No admin key: WhatsApp
 * itself is the proof, because only the phone's owner can approve a link.
 *
 * A request never touches an existing link. The old one is replaced only after
 * the new one has been approved on that same phone.
 */

import { randomBytes } from 'node:crypto';
import QRCode from 'qrcode';
import { runAuthFlow } from '../bot/pairing.js';

const MAX_CONCURRENT = 3;
const TICKET_TTL_MS = 5 * 60_000;
// Matches the sign-in timeout in bot/pairing.js.
const LINK_WINDOW_MS = 180_000;

export class PairingError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

export function createLimiter({ max, windowMs, clock = Date.now }) {
    const hits = new Map();
    return (key) => {
        const now = clock();
        const recent = (hits.get(key) ?? []).filter((time) => now - time < windowMs);
        if (recent.length >= max) return false;
        recent.push(now);
        hits.set(key, recent);
        if (hits.size > 5_000) hits.delete(hits.keys().next().value);
        return true;
    };
}

export function createPairingService({ config, logger, repository, sessionManager, engine, authFlow = runAuthFlow }) {
    const tickets = new Map();
    const perClient = createLimiter({ max: 6, windowMs: 10 * 60_000 });
    const perPhone = createLimiter({ max: 3, windowMs: 60 * 60_000 });
    let running = 0;

    const linked = async () => (await repository.listSessions()).filter((row) => row.enabled);

    async function activate(id, phone) {
        const rows = await linked();
        const older = rows.filter((row) => row.phone === phone && row.id !== id);
        if (older.length === 0 && rows.length >= config.maxActiveSessions) {
            throw new PairingError('This server is full.', 503);
        }
        for (const row of older) {
            await repository.setSessionEnabled(row.id, false);
            await sessionManager.stopSession(row.id, { reason: 'relinked' });
            await repository.moveEngineData(row.id, id);
            await sessionManager.removeSession(row.id, { reason: 'relinked' });
        }
        // A fresh link gets a fresh welcome message and session ID.
        await repository.deleteEngineData(id, 'welcomed');
        await repository.setSessionPhone(id, phone);
        await repository.setSessionStatus(id, 'registered', { lastError: '', reconnectAttempts: 0 });
        await repository.setSessionEnabled(id, true);
        await sessionManager.startSession(id);
    }

    async function start({ method, phone, client }) {
        if (!['pair', 'qr'].includes(method)) throw new PairingError('Choose pairing code or QR code.');
        const number = method === 'pair' ? String(phone ?? '').replace(/\D/g, '') : null;
        if (number !== null && !/^[1-9]\d{7,14}$/.test(number)) {
            throw new PairingError('Enter the number with country code, e.g. 2547XXXXXXXX');
        }
        if (!perClient(client)) throw new PairingError('Too many attempts. Wait 10 minutes.', 429);
        if (running >= MAX_CONCURRENT) throw new PairingError('Several people are linking now. Try again in a minute.', 429);
        const rows = await linked();
        if (rows.length >= config.maxActiveSessions && !rows.some((row) => row.phone === number)) {
            throw new PairingError('This server is full.', 503);
        }
        if (number && !perPhone(number)) throw new PairingError('Too many codes for this number. Try again later.', 429);

        const id = `wa-${number ?? 'qr'}-${randomBytes(3).toString('hex')}`;
        const ticket = randomBytes(18).toString('base64url');
        const state = { state: 'waiting', method, createdAt: Date.now() };
        running += 1;
        try {
            await repository.createSession({ id, label: 'pending', phone: number, authMethod: method, enabled: false });
        } catch (error) {
            running -= 1;
            throw error;
        }
        tickets.set(ticket, state);
        setTimeout(() => tickets.delete(ticket), TICKET_TTL_MS).unref?.();

        authFlow({
            config,
            logger,
            repository,
            sessionId: id,
            phone: number,
            method,
            onCode: (code) => {
                state.code = code;
            },
            onQr: (qr) => {
                QRCode.toDataURL(qr, { margin: 2, width: 320 })
                    .then((url) => {
                        state.qr = url;
                    })
                    .catch((error) => logger.warn({ err: error }, 'QR render failed'));
            }
        })
            .then(async (result) => {
                const account = String(result?.account ?? '').split(/[:@]/)[0];
                if (!account) throw new Error('No account returned by WhatsApp');
                await activate(id, account);
                Object.assign(state, { state: 'linked', code: undefined, qr: undefined });
            })
            .catch(async (error) => {
                logger.warn({ err: error }, 'Web linking failed');
                Object.assign(state, {
                    state: 'failed',
                    code: undefined,
                    qr: undefined,
                    error: error instanceof PairingError ? error.message : 'Linking failed or timed out. Try again.'
                });
                const row = await repository.getSession(id);
                if (row && !row.enabled) {
                    await repository.deleteSession(id);
                    await repository.deleteEngineData(id);
                }
            })
            .catch((error) => logger.error({ err: error }, 'Linking cleanup failed'))
            .finally(() => {
                running -= 1;
            });

        return ticket;
    }

    /** Starts a link and waits for the code (used by the .pair command). */
    async function codeFor(phone, requester) {
        const ticket = await start({ method: 'pair', phone, client: `chat:${requester}` });
        for (let waited = 0; waited < 40_000; waited += 250) {
            const state = tickets.get(ticket);
            if (state?.code) return state.code;
            if (state?.state === 'failed') throw new PairingError(state.error);
            await new Promise((resolve) => setTimeout(resolve, 250));
        }
        throw new PairingError('No code arrived in time. Try again.');
    }

    return {
        codeFor,
        start,
        status(ticket) {
            const found = tickets.get(ticket);
            if (!found) return null;
            const { state, method, code, qr, error, createdAt } = found;
            const expiresIn = Math.max(0, Math.round((createdAt + LINK_WINDOW_MS - Date.now()) / 1000));
            return { state, method, code, qr, error, expiresIn };
        }
    };
}
