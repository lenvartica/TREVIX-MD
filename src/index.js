#!/usr/bin/env node
/**
 * ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ — boots PostgreSQL, the command engine, the WhatsApp sessions and
 * the linking page (a single Render web service).
 */

import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { Database } from './database/connection.js';
import { runMigrations } from './database/migrator.js';
import { Repository } from './database/repository.js';
import { PostgresAuthStore } from './auth/auth-store.js';
import { Metrics } from './monitoring/metrics.js';
import { loadWaVersion } from './bot/connection.js';
import { SessionManager } from './bot/session-manager.js';
import { startHistory } from './monitoring/history.js';
import { createEngine } from './engine/bridge.js';
import { createPairingService } from './web/pairing-service.js';
import { startWebServer } from './web/server.js';

const SHUTDOWN_TIMEOUT_MS = 25_000;
const KEEP_ALIVE_MS = 10 * 60_000;

/** Optional: restore a bot from the SESSION_ID that was sent to its WhatsApp. */
export async function importSessionId({ value, config, logger, repository, engine }) {
    const { phone, creds, keys } = engine.decodeSession(value);
    if ((await repository.listSessions()).some((row) => row.phone === phone && row.enabled)) return;
    const id = `wa-${phone}-env`;
    await repository.createSession({ id, label: phone, phone, authMethod: 'pair', enabled: false });
    const authStore = await PostgresAuthStore.create({ sessionId: id, repository, encryptionKey: config.auth.encryptionKey, logger });
    Object.assign(authStore.creds, creds);
    await authStore.saveCreds();
    await authStore.set(keys);
    await authStore.close();
    await repository.setSessionEnabled(id, true);
    logger.info('SESSION_ID imported');
}

export async function bootstrap() {
    const config = loadConfig();
    const { logger } = await createLogger(config);
    logger.info(`${config.appName} — ${config.tagline}`);

    // Bind first, so a slow database cannot fail Render's port check.
    const webServer = await startWebServer({ port: Number(process.env.PORT || 3000), logger });

    const database = new Database(config, logger);
    await database.connect();
    await runMigrations(database, { logger });
    const repository = new Repository(database);

    // Remove link attempts that a restart interrupted.
    for (const row of await repository.listSessions()) {
        if (!row.enabled && row.label === 'pending') await repository.deleteSession(row.id);
    }

    const engine = createEngine({ repository, logger, waVersion: loadWaVersion });
    const sessionManager = new SessionManager({
        config,
        logger,
        repository,
        database,
        encryptionKey: config.auth.encryptionKey,
        metrics: new Metrics({ logger }),
        engine,
        waVersion: loadWaVersion
    });

    if (process.env.SESSION_ID?.trim()) {
        await importSessionId({ value: process.env.SESSION_ID, config, logger, repository, engine }).catch((error) =>
            logger.error({ err: error }, 'Could not use SESSION_ID')
        );
    }

    await sessionManager.start();
    const history = startHistory({ repository, logger });
    const pairing = createPairingService({ config, logger, repository, sessionManager, engine });
    webServer.attach({ repository, pairing, sessionManager, commandCount: engine.commandCount, maxSessions: config.maxActiveSessions });
    // Lets the .pair command link a number to this server.
    engine.setLinker((phone, requester) => pairing.codeFor(phone, requester));

    // Free Render web services sleep without traffic, which would silence the bot.
    const publicUrl = process.env.RENDER_EXTERNAL_URL;
    if (publicUrl && process.env.KEEP_ALIVE !== 'false') {
        setInterval(() => {
            fetch(`${publicUrl}/healthz`, { signal: AbortSignal.timeout(15_000) }).catch(() => {});
        }, KEEP_ALIVE_MS).unref();
    }

    let stopping = false;
    const shutdown = async (reason, exitCode = 0) => {
        if (stopping) return;
        stopping = true;
        logger.warn({ reason }, 'Shutting down');
        setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
        try {
            history.stop();
            webServer.close();
            await engine.shutdown();
            await sessionManager.shutdown({ reason });
            await database.close();
            process.exit(exitCode);
        } catch (error) {
            logger.error({ err: error }, 'Shutdown failed');
            process.exit(1);
        }
    };
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    process.once('SIGINT', () => shutdown('SIGINT'));
    // Exiting from a command (restart) must still save state.
    process.on('uncaughtException', (error) => {
        logger.fatal({ err: error }, 'Uncaught exception');
        shutdown('uncaughtException', 1);
    });
    process.on('unhandledRejection', (reason) => {
        logger.error({ err: reason instanceof Error ? reason : new Error(String(reason)) }, 'Unhandled rejection');
    });

    logger.info({ commands: engine.commandCount, sessions: sessionManager.activeCount }, '꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ is running');
    return { sessionManager, engine, shutdown };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    bootstrap().catch((error) => {
        console.error(`[꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂] Fatal startup error: ${error?.stack ?? error}`);
        process.exit(1);
    });
}
