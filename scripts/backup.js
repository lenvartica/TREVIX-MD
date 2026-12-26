#!/usr/bin/env node
/** Create a compressed, integrity-checked operational backup. */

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
    const result = await storage.createBackup({ reason: 'cli' });
    // eslint-disable-next-line no-console
    console.log(JSON.stringify(result, null, 2));
    await storage.close();
} finally {
    await database.close();
    await fileStream?.close?.().catch(() => {});
}
