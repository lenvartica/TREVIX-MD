#!/usr/bin/env node
/**
 * ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ administration CLI.
 *
 * Every command requires a valid ADMIN_TOKEN (validated during configuration
 * load). There is no network endpoint and no dashboard: administration happens
 * exclusively through this CLI and the owner-only WhatsApp commands.
 */

import { parseCliArgs } from './args.js';
import { loadConfig } from '../config.js';
import { createLogger } from '../logger.js';
import { Database } from '../database/connection.js';
import { runMigrations } from '../database/migrator.js';
import { Repository } from '../database/repository.js';
import {
    addSession,
    backup,
    health,
    listSessions,
    maintenance,
    migrate,
    removeSession,
    sessionInfo,
    setSessionEnabled
} from './sessions.js';

const USAGE = `꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ administration CLI

Usage:
  npm run session:add    -- --id=<session> [--phone=<international>] [--method=qr|pair] [--label=<name>]
  npm run session:list
  npm run session:remove -- --id=<session> --yes
  npm run session:start  -- --id=<session>
  npm run session:stop   -- --id=<session>
  npm run session:info   -- --id=<session>
  npm run migrate
  npm run maintenance
  npm run backup
  npm run health

Environment:
  ADMIN_TOKEN          required (>= 16 chars) for every administrative command
  DATABASE_URL         required PostgreSQL connection string
  AUTH_ENCRYPTION_KEY  required 32-byte key (64 hex chars)
  STORAGE_DIR          persistent disk path (default ./storage)

Notes:
  - --phone switches authentication to pairing-code mode; omit it for QR mode.
  - The worker reconciles enabled/disabled sessions every 30 seconds.
  - Secrets are never printed by this CLI.
`;

function printUsage() {
    // eslint-disable-next-line no-console
    console.log(USAGE);
}

export async function runCli(argv = process.argv.slice(2)) {
    const { command, options } = parseCliArgs(argv);

    if (!command || ['--help', '-h', 'help'].includes(command)) {
        printUsage();
        return 0;
    }

    const handlers = {
        'session:add': addSession,
        'session:list': listSessions,
        'session:remove': removeSession,
        'session:start': (context) => setSessionEnabled({ ...context, enabled: true }),
        'session:stop': (context) => setSessionEnabled({ ...context, enabled: false }),
        'session:info': sessionInfo,
        migrate,
        maintenance,
        backup,
        health
    };

    const handler = handlers[command];
    if (!handler) {
        // eslint-disable-next-line no-console
        console.error(`Unknown command "${command}".\n`);
        printUsage();
        return 2;
    }

    let config;
    try {
        config = loadConfig();
    } catch (error) {
        // eslint-disable-next-line no-console
        console.error(`Configuration error: ${error.message}`);
        return 1;
    }

    const { logger, fileStream } = await createLogger(config, { file: false });
    const database = new Database(config, logger);
    let repository = null;
    let exitCode = 0;

    try {
        await database.connect();
        if (!['health'].includes(command)) {
            await runMigrations(database, { logger });
            repository = new Repository(database);
        }
        await handler({ config, logger, database, repository, options, command });
    } catch (error) {
        logger.error({ err: error, command }, 'CLI command failed');
        // eslint-disable-next-line no-console
        console.error(`\n✖ ${error instanceof Error ? error.message : String(error)}`);
        exitCode = 1;
    } finally {
        await fileStream?.close?.().catch(() => {});
        await database.close().catch(() => {});
    }

    return exitCode;
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
    runCli().then((code) => {
        process.exitCode = code;
    }).catch((error) => {
        // eslint-disable-next-line no-console
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    });
}
