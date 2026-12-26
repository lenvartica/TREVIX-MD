#!/usr/bin/env node
/**
 * TREVIX XD — WhatsApp automation worker.
 *
 * Boots configuration, PostgreSQL, migrations, storage, the command engine and
 * the multi-session manager. It runs as a Render Background Worker, or as a Web
 * Service: when PORT is set (Render sets it for web services) a minimal health
 * server is opened so the deploy passes the port scan.
 */

import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { Database } from './database/connection.js';
import { runMigrations } from './database/migrator.js';
import { Repository } from './database/repository.js';
import { StorageManager } from './storage/manager.js';
import { Metrics } from './monitoring/metrics.js';
import { HealthMonitor } from './monitoring/health.js';
import { createCommandRegistry } from './commands/registry.js';
import { CooldownManager, RateLimiter } from './commands/cooldown.js';
import { CommandExecutor } from './commands/executor.js';
import { GroupModerator } from './bot/moderation.js';
import { MessageHandler } from './bot/message-handler.js';
import { SessionManager } from './bot/session-manager.js';
import { startWebServer } from './monitoring/web-server.js';

const SHUTDOWN_TIMEOUT_MS = 30_000;

async function seedOwners(repository, config, logger) {
    if (config.ownerJids.length === 0) return;
    const sessions = await repository.listSessions();
    for (const session of sessions) {
        const owners = await repository.getOwners(session.id);
        const merged = [...new Set([...owners, ...config.ownerJids])];
        if (merged.length !== owners.length) {
            await repository.setOwners(session.id, merged);
            logger.info({ sessionId: session.id, owners: merged.length }, 'Owner list seeded from OWNER_JIDS');
        }
    }
}

export async function bootstrap() {
    const config = loadConfig();
    const { logger, fileStream } = await createLogger(config);

    logger.info(
        {
            app: config.appName,
            version: config.version,
            tagline: config.tagline,
            node: process.version,
            nodeEnv: config.nodeEnv,
            maxActiveSessions: config.maxActiveSessions
        },
        '══════════════════════════════════════════════════════════════'
    );
    logger.info(`${config.appName} — ${config.tagline}`);
    logger.info('══════════════════════════════════════════════════════════════');

    // Bind first, so slow database or session startup cannot fail the port scan.
    const webServer = process.env.PORT
        ? await startWebServer({ port: Number(process.env.PORT), logger, config })
        : null;

    const database = new Database(config, logger);
    await database.connect();
    const migrations = await runMigrations(database, { logger });
    if (migrations.length > 0) {
        logger.info(
            { migrations: migrations.map((migration) => `${migration.file}:${migration.status}`) },
            'Migrations processed'
        );
    }
    const repository = new Repository(database);
    await seedOwners(repository, config, logger);

    const storage = new StorageManager({ config, logger, repository, logStream: fileStream });
    await storage.init();

    const metrics = new Metrics({ logger });
    const registry = await createCommandRegistry({ logger });
    if (registry.errors.length > 0) {
        logger.warn(
            { errors: registry.errors.map((error) => ({ file: error.file, error: error.error })) },
            'Some command modules failed to load; the rest of the bot continues normally'
        );
    }
    logger.info(registry.stats(), 'Command registry loaded');

    const cooldowns = new CooldownManager({
        defaultCooldownSeconds: config.message.defaultCooldownSeconds
    });
    const rateLimiter = new RateLimiter({
        max: config.rateLimit.max,
        windowMs: config.rateLimit.windowMs
    });
    const executor = new CommandExecutor({
        config,
        logger,
        repository,
        registry,
        metrics,
        cooldowns,
        rateLimiter,
        storage
    });
    const moderation = new GroupModerator({ repository, logger });
    const messageHandler = new MessageHandler({
        config,
        logger,
        repository,
        executor,
        moderation,
        metrics
    });

    const sessionManager = new SessionManager({
        config,
        logger,
        repository,
        database,
        encryptionKey: config.auth.encryptionKey,
        metrics
    });
    sessionManager.setDependencies({
        messageHandler,
        moderation,
        commandEngine: { registry, executor }
    });

    const health = new HealthMonitor({ config, logger, database, sessionManager, metrics, storage });

    await sessionManager.start();
    webServer?.attach({ repository, sessionManager });
    storage.startSchedulers();
    health.start();

    const app = {
        config,
        logger,
        database,
        repository,
        storage,
        metrics,
        registry,
        executor,
        moderation,
        messageHandler,
        sessionManager,
        health,
        fileStream
    };

    let shuttingDown = false;
    const shutdown = async (reason, exitCode = 0) => {
        if (shuttingDown) return;
        shuttingDown = true;
        app.shuttingDown = true;
        logger.warn({ reason }, 'Graceful shutdown initiated');
        const forceTimer = setTimeout(() => {
            logger.error('Graceful shutdown timed out; forcing exit');
            process.exit(1);
        }, SHUTDOWN_TIMEOUT_MS);
        forceTimer.unref?.();

        try {
            webServer?.close();
            health.stop();
            cooldowns.clear();
            rateLimiter.clear();
            await sessionManager.shutdown({ reason });
            await storage.close();
            await database.close();
            logger.info('Shutdown complete');
            clearTimeout(forceTimer);
            process.exit(exitCode);
        } catch (error) {
            logger.error({ err: error }, 'Shutdown failed');
            clearTimeout(forceTimer);
            process.exit(1);
        }
    };
    app.shutdown = shutdown;

    process.once('SIGTERM', () => shutdown('SIGTERM', 0));
    process.once('SIGINT', () => shutdown('SIGINT', 0));

    process.on('uncaughtException', (error) => {
        logger.fatal({ err: error }, 'Uncaught exception');
        shutdown('uncaughtException', 1).catch(() => process.exit(1));
    });
    process.on('unhandledRejection', (reason) => {
        logger.error({ err: reason instanceof Error ? reason : new Error(String(reason)) }, 'Unhandled rejection');
    });

    const heartbeatTimer = setInterval(() => {
        logger.info(
            {
                sessions: sessionManager.sessions.size,
                connected: [...sessionManager.sessions.values()].filter(
                    (session) => session.status === 'connected'
                ).length,
                memoryRssMb: Math.round((process.memoryUsage().rss / 1_048_576) * 10) / 10,
                metrics: metrics.summary()
            },
            'Worker heartbeat'
        );
    }, 5 * 60_000);
    heartbeatTimer.unref?.();

    logger.info(
        { activeSessions: sessionManager.activeCount, commands: registry.stats().commands },
        'TREVIX XD is running'
    );
    return app;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
    bootstrap().catch((error) => {
        // eslint-disable-next-line no-console
        console.error(`[TREVIX XD] Fatal startup error: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
        process.exit(1);
    });
}
