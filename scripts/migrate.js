#!/usr/bin/env node
/** Run database migrations (also runs automatically at worker startup). */

import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { Database } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrator.js';

const config = loadConfig();
const { logger, fileStream } = await createLogger(config, { file: false });
const database = new Database(config, logger);

try {
    await database.connect();
    const results = await runMigrations(database, { logger });
    for (const result of results) {
        // eslint-disable-next-line no-console
        console.log(`${result.status.padEnd(16)} ${result.file}`);
    }
    // eslint-disable-next-line no-console
    console.log(`\n${results.length} migration(s) processed.`);
} finally {
    await database.close();
    await fileStream?.close?.().catch(() => {});
}
