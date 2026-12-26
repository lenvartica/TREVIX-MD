/**
 * PostgreSQL advisory locks.
 *
 * A session is owned by exactly one worker instance at a time. The lock is
 * held on a dedicated connection for the lifetime of the session, so if the
 * worker dies the database releases it automatically and another instance can
 * take over after its lease expires.
 */

export class AdvisoryLockManager {
    /** @param {{database: import('./connection.js').Database, logger: import('pino').Logger}} options */
    constructor({ database, logger }) {
        this.database = database;
        this.logger = logger;
        this.client = null;
        this.held = new Set();
    }

    async connect() {
        if (this.client) return;
        this.client = await this.database.pool.connect();
        this.client.on('error', (error) => {
            this.logger.error({ err: error }, 'Advisory lock connection error');
        });
    }

    #key(resource) {
        return `trevix:${resource}`;
    }

    /**
     * @param {string} resource e.g. `session:main`
     * @returns {Promise<boolean>}
     */
    async tryAcquire(resource) {
        await this.connect();
        const { rows } = await this.client.query(
            'SELECT pg_try_advisory_lock(hashtext($1)) AS locked',
            [this.#key(resource)]
        );
        const locked = Boolean(rows[0]?.locked);
        if (locked) this.held.add(resource);
        return locked;
    }

    async release(resource) {
        if (!this.client) return;
        try {
            await this.client.query('SELECT pg_advisory_unlock(hashtext($1))', [this.#key(resource)]);
        } catch (error) {
            this.logger.warn({ err: error, resource }, 'Failed to release advisory lock');
        } finally {
            this.held.delete(resource);
        }
    }

    async releaseAll() {
        if (!this.client) return;
        try {
            await this.client.query('SELECT pg_advisory_unlock_all()');
        } catch (error) {
            this.logger.warn({ err: error }, 'Failed to release all advisory locks');
        } finally {
            this.held.clear();
        }
    }

    async close() {
        await this.releaseAll();
        if (this.client) {
            this.client.release();
            this.client = null;
        }
    }
}
