/**
 * Test environment. Imported first by every test file so configuration is
 * deterministic and never points at a production database.
 */

import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
    process.env.TEST_DATABASE_URL ?? 'postgresql://postgres@127.0.0.1:55432/trevix_test';
process.env.DATABASE_SSL = 'false';
process.env.DB_POOL_MAX = '3';
process.env.DB_CONNECTION_TIMEOUT_MS = '5000';
process.env.ADMIN_TOKEN = process.env.TEST_ADMIN_TOKEN ?? 'test-admin-token-0123456789';
process.env.AUTH_ENCRYPTION_KEY =
    process.env.TEST_AUTH_ENCRYPTION_KEY ?? 'a'.repeat(64);
process.env.LOG_LEVEL = 'silent';
process.env.AUTO_START_SESSIONS = 'false';
process.env.STORAGE_DIR = process.env.TEST_STORAGE_DIR ?? join(tmpdir(), 'trevix-test-storage');
process.env.MEDIA_MAX_AGE_DAYS = '1';
process.env.BACKUP_RETENTION_COUNT = '3';
process.env.BACKUP_ENABLED = 'false';
process.env.RECONNECT_BASE_DELAY_MS = '250';
process.env.RECONNECT_MAX_DELAY_MS = '1000';
process.env.RECONNECT_MAX_ATTEMPTS = '3';
process.env.MAX_ACTIVE_SESSIONS = '2';
