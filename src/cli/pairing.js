/**
 * Interactive WhatsApp authentication for the CLI.
 *
 * Supports both QR (Linked Devices) and pairing-code authentication. Both
 * paths persist credentials through the PostgreSQL auth store, so the worker
 * can resume the session after the CLI exits.
 */

import { DisconnectReason } from '@whiskeysockets/baileys';
import { PostgresAuthStore } from '../auth/auth-store.js';
import { createSocket, renderTerminalQR } from '../bot/connection.js';
import { normalizePhoneToJid } from '../utils/jid.js';
import { AuthError } from '../utils/errors.js';

const AUTH_TIMEOUT_MS = 180_000;

function printPairingCode(code) {
    const line = '═'.repeat(52);
    // eslint-disable-next-line
    console.log(
        `\n${line}\n` +
            `  PAIRING CODE:  ${code}\n` +
            `  WhatsApp → Linked Devices → Link with phone number\n` +
            `${line}\n`
    );
}

function maskAccount(account) {
    if (!account) return 'unknown';
    const user = account.split('@')[0];
    return `${user.slice(0, 4)}***`;
}

/**
 * @param {{
 *   config: import('../config.js').loadConfig extends (...a: any[]) => infer R ? R : never,
 *   logger: import('pino').Logger,
 *   repository: import('../database/repository.js').Repository,
 *   sessionId: string,
 *   phone?: string | null,
 *   method?: 'qr' | 'pair',
 *   timeoutMs?: number,
 *   signal?: AbortSignal
 * }} options
 */
export async function runAuthFlow(options) {
    const {
        config,
        logger,
        repository,
        sessionId,
        phone = null,
        method = null,
        timeoutMs = AUTH_TIMEOUT_MS,
        signal = null,
        onCode = null,
        socketFactory = createSocket
    } = options;

    const resolvedMethod = method ?? (phone ? 'pair' : 'qr');
    if (!['qr', 'pair'].includes(resolvedMethod)) {
        throw new AuthError(`Unknown authentication method "${resolvedMethod}" (use qr or pair)`);
    }
    let phoneDigits = null;
    if (phone) {
        try {
            phoneDigits = normalizePhoneToJid(phone).split('@')[0];
        } catch (error) {
            throw new AuthError(error.message);
        }
    }
    if (resolvedMethod === 'pair' && !phoneDigits) {
        throw new AuthError('--phone is required for pairing-code authentication');
    }

    const authStore = await PostgresAuthStore.create({
        sessionId,
        repository,
        encryptionKey: config.auth.encryptionKey,
        logger,
        batchWindowMs: config.auth.batchWindowMs,
        maxBatchSize: config.auth.maxBatchSize,
        keyVersion: config.auth.keyVersion
    });

    if (authStore.creds?.registered) {
        const account = authStore.creds.me?.id ?? null;
        await authStore.close();
        return { alreadyRegistered: true, account, method: resolvedMethod };
    }

    let socket = socketFactory({ authState: authStore.state, logger, config, sessionId });

    return new Promise((resolve, reject) => {
        let settled = false;
        let pairingRequested = false;
        let lastQr = null;
        let retryTimer = null;

        const onCredsUpdate = async () => {
            try {
                await authStore.saveCreds();
            } catch (error) {
                logger.error({ err: error }, 'Failed to persist credentials during authentication');
            }
        };

        const cleanup = () => {
            if (signal) signal.removeEventListener('abort', onAbort);
            clearTimeout(timer);
            if (retryTimer) clearTimeout(retryTimer);
            try {
                socket.ev.off('connection.update', onConnectionUpdate);
                socket.ev.off('creds.update', onCredsUpdate);
            } catch {
                /* ignore */
            }
            try {
                socket.end(true);
            } catch {
                /* ignore */
            }
        };

        const finish = async (error, result) => {
            if (settled) return;
            settled = true;
            cleanup();
            try {
                await authStore.close();
            } catch (closeError) {
                logger.warn({ err: closeError }, 'Failed to flush auth store after authentication');
            }
            if (error) reject(error);
            else resolve(result);
        };

        const requestPairing = async () => {
            if (settled || pairingRequested) return;
            pairingRequested = true;
            try {
                const code = await socket.requestPairingCode(phoneDigits);
                if (onCode) onCode(code);
                else printPairingCode(code);
            } catch (error) {
                pairingRequested = false;
                logger.error({ err: error }, 'Pairing code request failed; retrying in 3s');
                retryTimer = setTimeout(() => {
                    retryTimer = null;
                    requestPairing().catch(() => {});
                }, 3_000);
                retryTimer.unref?.();
            }
        };

        const onConnectionUpdate = async (update) => {
            const { connection, qr, lastDisconnect } = update ?? {};

            // WhatsApp is ready for a pairing code once it offers a QR; 'open' only follows linking.
            if (qr && resolvedMethod === 'pair') {
                await requestPairing();
                return;
            }

            if (qr && qr !== lastQr) {
                lastQr = qr;
                try {
                    await renderTerminalQR(qr, { sessionId, logger });
                } catch (error) {
                    logger.warn({ err: error }, 'Failed to render QR code');
                }
            }

            if (connection === 'open') {
                if (authStore.creds?.registered || authStore.creds?.account) {
                    const account = authStore.creds.me?.id ?? null;
                    logger.info(
                        { sessionId, account: maskAccount(account) },
                        'Authentication successful'
                    );
                    await finish(null, { alreadyRegistered: false, account, method: resolvedMethod });
                    return;
                }
                if (resolvedMethod === 'pair') {
                    await requestPairing();
                }
                return;
            }

            if (connection === 'close') {
                const statusCode = Number(
                    lastDisconnect?.error?.output?.statusCode ?? lastDisconnect?.error?.statusCode ?? 0
                );
                // After the code or QR is accepted WhatsApp demands a fresh connection.
                if (statusCode === DisconnectReason.restartRequired && !settled) {
                    socket.ev.off('connection.update', onConnectionUpdate);
                    socket.ev.off('creds.update', onCredsUpdate);
                    await authStore.saveCreds().catch(() => {});
                    socket = socketFactory({ authState: authStore.state, logger, config, sessionId });
                    socket.ev.on('creds.update', onCredsUpdate);
                    socket.ev.on('connection.update', onConnectionUpdate);
                    return;
                }
                if (statusCode === DisconnectReason.loggedOut) {
                    await finish(
                        new AuthError('The device was logged out before authentication completed.'),
                        null
                    );
                }
            }
        };

        const onAbort = () => {
            finish(new AuthError('Authentication cancelled'), null).catch(() => {});
        };

        const timer = setTimeout(() => {
            finish(
                new AuthError(`Authentication timed out after ${Math.round(timeoutMs / 1000)}s. Run the command again.`),
                null
            ).catch(() => {});
        }, timeoutMs);
        timer.unref?.();

        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        socket.ev.on('creds.update', onCredsUpdate);
        socket.ev.on('connection.update', onConnectionUpdate);
    });
}
