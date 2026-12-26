/**
 * Baileys socket factory.
 *
 * History sync is disabled and group metadata is cached per session to keep
 * memory and network usage predictable on a modest Render worker.
 */

import { Browsers, makeWASocket } from '@whiskeysockets/baileys';

/**
 * @param {{
 *   authState: import('@whiskeysockets/baileys').AuthenticationState,
 *   logger: import('pino').Logger,
 *   config: import('../config.js').loadConfig extends (...a: any[]) => infer R ? R : never,
 *   cachedGroupMetadata?: (jid: string) => Promise<unknown> | unknown,
 *   sessionId: string
 * }} options
 */
export function createSocket({ authState, logger, config, cachedGroupMetadata, sessionId }) {
    const baileysLogger = logger.child({ component: 'baileys', sessionId });
    // Baileys is chatty at debug/info; keep its own noise out of production logs.
    baileysLogger.level = 'warn';

    return makeWASocket({
        auth: authState,
        printQRInTerminal: false,
        browser: Browsers.macOS('Chrome'),
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
        emitOwnEvents: false,
        shouldSyncHistoryMessage: () => false,
        getMessage: async () => undefined,
        logger: baileysLogger,
        cachedGroupMetadata: cachedGroupMetadata
            ? async (jid) => {
                  try {
                      return await cachedGroupMetadata(jid);
                  } catch (error) {
                      logger.warn({ err: error, jid }, 'Group metadata cache lookup failed');
                      return undefined;
                  }
              }
            : undefined,
        connectTimeoutMs: 30_000,
        defaultQueryTimeoutMs: 60_000,
        keepAliveIntervalMs: 30_000,
        retryRequestDelayMs: 250,
        maxMsgRetryCount: 5
    });
}

/** Render a WhatsApp pairing QR to the terminal using Unicode blocks. */
export async function renderTerminalQR(qr, { sessionId, logger }) {
    const { default: QRCode } = await import('qrcode');
    const art = await QRCode.toString(qr, { type: 'terminal', small: true });
    const banner = [
        '',
        '╔══════════════════════════════════════════════════════════════╗',
        `║  TREVIX XD — scan this QR with WhatsApp → Linked Devices      ║`,
        `║  Session: ${String(sessionId).padEnd(52)}║`,
        '╚══════════════════════════════════════════════════════════════╝'
    ].join('\n');
    // eslint-disable-next-line no-console
    console.log(`${banner}\n${art}`);
    logger.info({ sessionId }, 'QR code rendered to terminal; waiting for scan');
}
