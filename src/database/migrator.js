/**
 * Versioned, transactional SQL migration runner.
 *
 * Migrations live in src/database/migrations as NNN_description.sql. Applied
 * versions are recorded in schema_migrations together with a SHA-256 checksum.
 * A migration that fails rolls back and leaves the database untouched.
 * Existing data is never dropped by the runner.
 */

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATION_LOCK_KEY = 824_611_937; // stable key for pg_advisory_lock

function checksum(sql) {
    return createHash('sha256').update(sql).digest('hex');
}

export async function listMigrationFiles(directory) {
    const entries = await readdir(directory);
    return entries
        .filter((name) => /^\d{3,}_[\w-]+\.sql$/.test(name))
        .sort((a, b) => a.localeCompare(b));
}

/**
 * @param {import('./database/connection.js').Database} database
 * @param {{directory?: string, logger?: import('pino').Logger}} [options]
 */
export async function runMigrations(database, options = {}) {
    const directory = options.directory ?? fileURLToPath(new URL('./migrations', import.meta.url));
    const logger = options.logger;
    const files = await listMigrationFiles(directory);

    const client = await database.pool.connect();
    try {
        await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);
        await client.query(`
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version     TEXT PRIMARY KEY,
                name        TEXT NOT NULL,
                checksum    TEXT NOT NULL,
                applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
            )
        `);

        const { rows: appliedRows } = await client.query('SELECT version, checksum FROM schema_migrations');
        const applied = new Map(appliedRows.map((row) => [row.version, row.checksum]));

        const results = [];
        for (const file of files) {
            const version = file.split('_')[0];
            const sql = await readFile(join(directory, file), 'utf8');
            const digest = checksum(sql);
            const existing = applied.get(version);

            if (existing) {
                if (existing !== digest) {
                    throw new Error(
                        `Migration ${file} was modified after being applied (checksum mismatch). Create a new migration instead.`
                    );
                }
                results.push({ version, file, status: 'already-applied' });
                continue;
            }

            await client.query('BEGIN');
            try {
                await client.query(sql);
                await client.query(
                    'INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
                    [version, file, digest]
                );
                await client.query('COMMIT');
            } catch (error) {
                await client.query('ROLLBACK');
                throw new Error(`Migration ${file} failed: ${error.message}`, { cause: error });
            }

            results.push({ version, file, status: 'applied' });
            logger?.info({ migration: file }, 'Database migration applied');
        }

        return results;
    } finally {
        try {
            await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
        } catch (error) {
            logger?.warn({ err: error }, 'Failed to release migration advisory lock');
        }
        client.release();
    }
}
