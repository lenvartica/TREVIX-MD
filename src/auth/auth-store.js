/**
 * PostgreSQL-backed Baileys authentication store.
 *
 * Baileys requires an `AuthenticationState` (`{ creds, keys, saveCreds }`).
 * This implementation persists credentials and every Signal key category in
 * PostgreSQL, encrypted with AES-256-GCM, using Baileys' own BufferJSON codec.
 *
 * Writes are batched through a write-behind queue:
 *  - `keys.set()` merges into an in-memory pending map and returns immediately;
 *  - a flush writes the batch in a single transaction (upserts + deletes);
 *  - failed flushes re-queue entries (never silently dropped) and retry with
 *    exponential backoff;
 *  - reads always observe pending writes, so the store behaves like a
 *    consistent local store while PostgreSQL remains the source of truth.
 */

import { BufferJSON, initAuthCreds, proto } from '@whiskeysockets/baileys';
import { AuthError } from '../utils/errors.js';
import { credentialsAad, decryptJson, encryptJson, signalKeyAad } from './encryption.js';
import { inspectCreds, summarizeCreds } from './credentials.js';

const PENDING_SEPARATOR = '\u0000';

export class PostgresAuthStore {
    /**
     * @param {{
     *   sessionId: string,
     *   repository: import('../database/repository.js').Repository,
     *   encryptionKey: Buffer,
     *   logger: import('pino').Logger,
     *   batchWindowMs?: number,
     *   maxBatchSize?: number,
     *   keyVersion?: number,
     *   now?: () => number
     * }} options
     */
    constructor(options) {
        const {
            sessionId,
            repository,
            encryptionKey,
            logger,
            batchWindowMs = 250,
            maxBatchSize = 100,
            keyVersion = 1,
            now = Date.now
        } = options;

        if (!sessionId) throw new AuthError('sessionId is required');
        if (!repository) throw new AuthError('repository is required');
        if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) {
            throw new AuthError('A 32-byte encryption key is required');
        }

        this.sessionId = sessionId;
        this.repository = repository;
        this.encryptionKey = encryptionKey;
        this.logger = logger;
        this.batchWindowMs = Math.max(0, batchWindowMs);
        this.maxBatchSize = Math.max(1, maxBatchSize);
        this.keyVersion = keyVersion;
        this.now = now;

        /** @type {Map<string, {type: string, id: string, value: unknown, seq: number}>} */
        this.pending = new Map();
        this.seqCounter = 0;
        this.flushTimer = null;
        this.retryTimer = null;
        this.flushing = false;
        this.flushPromise = null;
        this.closed = false;
        this.flushCount = 0;
        this.flushFailures = 0;
        this.retryAttempt = 0;
        this.lastFlushAt = null;
        this.lastFlushCount = 0;
        this.creds = initAuthCreds();

        this.keyStore = {
            get: (type, ids) => this.get(type, ids),
            set: (data) => this.set(data),
            clear: () => this.clear(),
            list: (type) => this.list(type),
            listIds: (type) => this.listIds(type)
        };
    }

    static async create(options) {
        const store = new PostgresAuthStore(options);
        await store.init();
        return store;
    }

    async init() {
        const row = await this.repository.getCredentials(this.sessionId);
        if (!row) {
            this.logger.info({ sessionId: this.sessionId }, 'No stored credentials; starting fresh authentication');
            this.creds = initAuthCreds();
            return this.state;
        }
        try {
            this.creds = decryptJson(
                { ciphertext: row.creds_ciphertext, iv: row.iv, authTag: row.auth_tag },
                { key: this.encryptionKey, aad: credentialsAad(this.sessionId) }
            );
        } catch (error) {
            throw new AuthError(
                `Stored credentials for session "${this.sessionId}" could not be decrypted. ` +
                    'The AUTH_ENCRYPTION_KEY may be wrong. Re-authenticate this session with a fresh key.',
                { cause: error }
            );
        }
        const inspection = inspectCreds(this.creds);
        if (!inspection.ok) {
            throw new AuthError(
                `Stored credentials for session "${this.sessionId}" are incomplete (missing: ${inspection.missing.join(', ')})`
            );
        }
        this.logger.info(
            { sessionId: this.sessionId, summary: summarizeCreds(this.creds), updatedAt: row.updated_at },
            'Credentials loaded from PostgreSQL'
        );
        return this.state;
    }

    get state() {
        return {
            creds: this.creds,
            keys: this.keyStore
        };
    }

    /**
     * Persist the current credentials. Baileys calls this on every
     * `creds.update`; the payload is encrypted immediately and never logged.
     */
    async saveCreds() {
        if (this.closed) throw new AuthError('Auth store is closed');
        const inspection = inspectCreds(this.creds);
        if (!inspection.ok) {
            this.logger.warn({ sessionId: this.sessionId, missing: inspection.missing }, 'Skipping saveCreds: credentials incomplete');
            return;
        }
        const payload = encryptJson(this.creds, {
            key: this.encryptionKey,
            aad: credentialsAad(this.sessionId)
        });
        await this.repository.upsertCredentials(this.sessionId, {
            ciphertext: payload.ciphertext,
            iv: payload.iv,
            authTag: payload.authTag,
            algo: payload.algo,
            keyVersion: this.keyVersion
        });
    }

    // ------------------------------------------------------------------
    // Signal key store
    // ------------------------------------------------------------------

    async get(type, ids) {
        const result = {};
        const missing = [];
        for (const id of ids) {
            const entry = this.pending.get(`${type}${PENDING_SEPARATOR}${id}`);
            if (entry !== undefined) {
                if (entry.value !== null && entry.value !== undefined) result[id] = entry.value;
                continue;
            }
            missing.push(id);
        }
        if (missing.length === 0) return result;

        const rows = await this.repository.getSignalKeys(this.sessionId, type, missing);
        const byId = new Map(rows.map((row) => [row.key_id, row]));
        for (const id of missing) {
            const row = byId.get(id);
            if (!row) continue;
            try {
                const value = decryptJson(
                    { ciphertext: row.value_ciphertext, iv: row.iv, authTag: row.auth_tag },
                    { key: this.encryptionKey, aad: signalKeyAad(this.sessionId, type, id) }
                );
                result[id] =
                    type === 'app-state-sync-key'
                        ? proto.Message.AppStateSyncKeyData.fromObject(value)
                        : value;
            } catch (error) {
                // A single unreadable record must not take down the session.
                this.logger.error(
                    { err: error, keyType: type, keyId: id },
                    'Signal key could not be decrypted; record ignored'
                );
            }
        }
        return result;
    }

    async set(data) {
        if (this.closed) throw new AuthError('Auth store is closed');
        for (const [type, entries] of Object.entries(data ?? {})) {
            if (!entries || typeof entries !== 'object') continue;
            for (const [id, value] of Object.entries(entries)) {
                const key = `${type}${PENDING_SEPARATOR}${id}`;
                this.pending.set(key, {
                    type,
                    id,
                    value: value === undefined ? null : value,
                    seq: (this.seqCounter += 1)
                });
            }
        }
        this._scheduleFlush();
    }

    async clear() {
        this.pending.clear();
        if (this.flushTimer) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
        }
        await this.repository.deleteAllSignalKeys(this.sessionId);
        this.logger.info({ sessionId: this.sessionId }, 'Signal keys cleared');
    }

    async *list(type) {
        const rows = await this.repository.listSignalKeys(this.sessionId, type);
        for (const row of rows) {
            const pending = this.pending.get(`${type}${PENDING_SEPARATOR}${row.key_id}`);
            if (pending?.value === null) continue;
            if (pending) {
                yield [row.key_id, pending.value];
                continue;
            }
            try {
                const value = decryptJson(
                    { ciphertext: row.value_ciphertext, iv: row.iv, authTag: row.auth_tag },
                    { key: this.encryptionKey, aad: signalKeyAad(this.sessionId, type, row.key_id) }
                );
                yield [
                    row.key_id,
                    type === 'app-state-sync-key'
                        ? proto.Message.AppStateSyncKeyData.fromObject(value)
                        : value
                ];
            } catch (error) {
                this.logger.warn({ err: error, keyType: type, keyId: row.key_id }, 'Skipping undecryptable key in list()');
            }
        }
    }

    async *listIds(type) {
        const rows = await this.repository.listSignalKeys(this.sessionId, type);
        const seen = new Set();
        for (const row of rows) {
            const pending = this.pending.get(`${type}${PENDING_SEPARATOR}${row.key_id}`);
            if (pending?.value === null) continue;
            seen.add(row.key_id);
            yield row.key_id;
        }
        for (const [key, entry] of this.pending) {
            if (entry.type !== type) continue;
            if (entry.value === null) continue;
            if (!seen.has(entry.id)) yield entry.id;
        }
    }

    // ------------------------------------------------------------------
    // Write-behind queue
    // ------------------------------------------------------------------

    _scheduleFlush() {
        if (this.closed || this.flushTimer) return;
        const delay = this.pending.size >= this.maxBatchSize ? 0 : this.batchWindowMs;
        this.flushTimer = setTimeout(() => {
            this.flushTimer = null;
            this.flush().catch((error) => {
                this.logger.error({ err: error }, 'Scheduled auth flush failed');
            });
        }, delay);
    }

    _scheduleRetry() {
        if (this.closed || this.retryTimer) return;
        const delay = Math.min(30_000, 500 * 2 ** Math.min(this.retryAttempt, 6));
        this.retryAttempt += 1;
        this.retryTimer = setTimeout(() => {
            this.retryTimer = null;
            this.flush().catch((error) => {
                this.logger.error({ err: error }, 'Auth flush retry failed');
            });
        }, delay);
    }

    /**
     * Persist all pending writes. Safe to call concurrently; concurrent calls
     * share the in-flight flush.
     */
    async flush() {
        if (this.flushing) return this.flushPromise;
        if (this.pending.size === 0) return 0;

        this.flushing = true;
        const snapshot = [...this.pending.entries()];
        this.pending.clear();
        const writes = [];
        const deletes = new Map();

        for (const [, entry] of snapshot) {
            if (entry.value === null || entry.value === undefined) {
                if (!deletes.has(entry.type)) deletes.set(entry.type, []);
                deletes.get(entry.type).push(entry.id);
                continue;
            }
            const payload = encryptJson(entry.value, {
                key: this.encryptionKey,
                aad: signalKeyAad(this.sessionId, entry.type, entry.id)
            });
            writes.push({
                sessionId: this.sessionId,
                keyType: entry.type,
                keyId: entry.id,
                ciphertext: payload.ciphertext,
                iv: payload.iv,
                authTag: payload.authTag,
                algo: payload.algo,
                keyVersion: this.keyVersion
            });
        }

        this.flushPromise = this.repository.db
            .transaction(async (client) => {
                if (writes.length > 0) await this.repository.upsertSignalKeys(writes, client);
                for (const [type, ids] of deletes) {
                    await this.repository.deleteSignalKeys(this.sessionId, type, ids, client);
                }
                return writes.length + [...deletes.values()].reduce((sum, ids) => sum + ids.length, 0);
            })
            .then((count) => {
                this.flushCount += 1;
                this.retryAttempt = 0;
                this.lastFlushAt = this.now();
                this.lastFlushCount = count;
                return count;
            })
            .catch((error) => {
                this.flushFailures += 1;
                this.logger.error(
                    { err: error, queued: snapshot.length },
                    'Signal key batch write failed; entries re-queued for retry'
                );
                for (const [key, entry] of snapshot) {
                    const current = this.pending.get(key);
                    if (!current || current.seq < entry.seq) this.pending.set(key, entry);
                }
                throw error;
            })
            .finally(() => {
                this.flushing = false;
                this.flushPromise = null;
                if (this.pending.size > 0 && !this.closed) this._scheduleRetry();
            });

        return this.flushPromise;
    }

    async close() {
        if (this.closed) return;
        this.closed = true;
        if (this.flushTimer) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
        }
        if (this.retryTimer) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }
        try {
            await this.flush();
        } catch (error) {
            this.logger.error({ err: error }, 'Final auth flush failed during shutdown');
            throw error;
        }
    }

    stats() {
        return {
            sessionId: this.sessionId,
            pending: this.pending.size,
            flushCount: this.flushCount,
            flushFailures: this.flushFailures,
            retryAttempt: this.retryAttempt,
            lastFlushAt: this.lastFlushAt ? new Date(this.lastFlushAt).toISOString() : null,
            lastFlushCount: this.lastFlushCount,
            registered: Boolean(this.creds?.registered),
            closed: this.closed
        };
    }
}

/** Convenience wrapper mirroring the shape of `useMultiFileAuthState`. */
export async function usePostgresAuthState(options) {
    const store = await PostgresAuthStore.create(options);
    return {
        state: store.state,
        saveCreds: () => store.saveCreds(),
        store
    };
}
