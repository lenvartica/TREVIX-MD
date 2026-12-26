/** PostgreSQL connection pool, transactions and health checks. */

import pg from 'pg';

const { Pool, types } = pg;

// BIGINT counters are safe as JS numbers for this application's volumes and
// avoid surprising string arithmetic in statistics code.
types.setTypeParser(20, (value) => (value === null ? null : Number(value)));

export class Database {
    /**
     * @param {import('../config.js').loadConfig extends (...a: any[]) => infer R ? R : never} config
     * @param {import('pino').Logger} logger
     */
    constructor(config, logger) {
        this.config = config;
        this.logger = logger;
        this.pool = new Pool({
            connectionString: config.database.url,
            ssl: config.database.ssl,
            max: config.database.poolMax,
            idleTimeoutMillis: config.database.idleTimeoutMs,
            connectionTimeoutMillis: config.database.connectionTimeoutMs,
            application_name: 'trevix-xd',
            statement_timeout: config.database.statementTimeoutMs
        });

        this.pool.on('error', (error) => {
            this.logger.error({ err: error }, 'Unexpected PostgreSQL pool error');
        });

        this.queries = 0;
        this.errors = 0;
    }

    async connect() {
        const client = await this.pool.connect();
        try {
            const { rows } = await client.query('SELECT version() AS version, current_database() AS database');
            this.logger.info({ database: rows[0]?.database, version: String(rows[0]?.version).split(' ').slice(0, 2).join(' ') }, 'PostgreSQL connected');
            return rows[0];
        } finally {
            client.release();
        }
    }

    /**
     * @param {string} text
     * @param {unknown[]} [params]
     */
    async query(text, params) {
        this.queries += 1;
        try {
            return await this.pool.query(text, params);
        } catch (error) {
            this.errors += 1;
            throw error;
        }
    }

    async queryOne(text, params) {
        const { rows } = await this.query(text, params);
        return rows[0] ?? null;
    }

    /**
     * Run `fn` inside a transaction on a dedicated client.
     * @template T
     * @param {(client: import('pg').PoolClient) => Promise<T>} fn
     * @returns {Promise<T>}
     */
    async transaction(fn) {
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            const result = await fn(client);
            await client.query('COMMIT');
            return result;
        } catch (error) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                this.logger.error({ err: rollbackError }, 'Transaction rollback failed');
            }
            throw error;
        } finally {
            client.release();
        }
    }

    async health() {
        const startedAt = Date.now();
        try {
            await this.query('SELECT 1');
            return {
                ok: true,
                latencyMs: Date.now() - startedAt,
                pool: {
                    total: this.pool.totalCount,
                    idle: this.pool.idleCount,
                    waiting: this.pool.waitingCount
                },
                queries: this.queries,
                errors: this.errors
            };
        } catch (error) {
            return {
                ok: false,
                latencyMs: Date.now() - startedAt,
                error: error instanceof Error ? error.message : String(error),
                pool: {
                    total: this.pool.totalCount,
                    idle: this.pool.idleCount,
                    waiting: this.pool.waitingCount
                },
                queries: this.queries,
                errors: this.errors
            };
        }
    }

    async close() {
        await this.pool.end();
        this.logger.info('PostgreSQL pool closed');
    }
}
