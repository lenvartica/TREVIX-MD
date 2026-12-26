#!/usr/bin/env node
/** Run retention cleanup and an operational backup immediately. */

import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';
import { Database } from '../src/database/connection.js';
import { Repository } from '../src/database/repository.js';
import { StorageManager } from '../src/storage/manager.js';

const config = loadConfig();
const { logger, fileStream } = await createLogger(config, { file: false });
const database = new Database(config, logger);

try {
    await database.connect();
    const repository = new Repository(database);
    const storage = new StorageManager({ config, logger, repository, logStream: fileStream });
    await storage.init();
    const cleanup = await storage.maintenance({ reason: 'cli' });
    const backup = config.backup.enabled ? await storage.createBackup({ reason: 'cli' }) : null;
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ cleanup, backup }, null, 2));
    await storage.close();
} finally {
    await database.close();
    await fileStream?.close?.().catch(() => {});
}
