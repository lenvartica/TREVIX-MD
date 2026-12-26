/**
 * Baileys socket factory.
 *
 * History sync is disabled and group metadata is cached per session to keep
 * memory and network usage predictable on a modest Render worker.
 */

import { Browsers, fetchLatestBaileysVersion, makeCacheableSignalKeyStore, makeWASocket } from '@whiskeysockets/baileys';

const VERSION_TTL_MS = 6 * 3_600_000;
let waVersion;
let waVersionAt = 0;

/** Fetch the current WhatsApp Web version (cached). Falls back to the library default. */
export async function loadWaVersion() {
    if (waVersion && Date.now() - waVersionAt < VERSION_TTL_MS) return waVersion;
    try {
        const { version } = await fetchLatestBaileysVersion({ signal: AbortSignal.timeout(8_000) });
        waVersion = version;
        waVersionAt = Date.now();
    } catch {
        /* keep the previous value */
    }
    return waVersion;
}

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
        ...(waVersion ? { version: waVersion } : {}),
        // Signal keys are cached in memory so replies do not wait on the database.
        auth: { creds: authState.creds, keys: makeCacheableSignalKeyStore(authState.keys, baileysLogger) },
        browser: Browsers.ubuntu('Chrome'),
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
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
