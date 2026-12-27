/**
 * Central multi-session manager.
 *
 * One socket per session, one advisory lock per session, independent
 * credentials, independent reconnect timers and independent error state.
 * A failure in one session is contained: it never closes another session.
 */

import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { DisconnectReason } from '@whiskeysockets/baileys';
import { PostgresAuthStore } from '../auth/auth-store.js';
import { AdvisoryLockManager } from '../database/locks.js';
import { ReconnectController } from './reconnect.js';
import { createSocket } from './connection.js';
import { attachSocketEvents } from './events.js';
import { SessionError } from '../utils/errors.js';
import { maskJid } from '../utils/jid.js';
import { withTimeout } from '../utils/async.js';

const GROUP_CACHE_TTL_MS = 5 * 60_000;
const GROUP_CACHE_MAX = 500;

export class SessionManager {
    constructor(options) {
        const {
            config,
            logger,
            repository,
            database,
            encryptionKey,
            metrics,
            socketFactory = createSocket,
            instanceId
        } = options;

        if (!config) throw new SessionError('config is required');
        if (!logger) throw new SessionError('logger is required');
        if (!repository) throw new SessionError('repository is required');
        if (!database) throw new SessionError('database is required');
        if (!metrics) throw new SessionError('metrics is required');
        if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) {
            throw new SessionError('A 32-byte auth encryption key is required');
        }

        this.config = config;
        this.logger = logger;
        this.repository = repository;
        this.database = database;
        this.encryptionKey = encryptionKey;
        this.metrics = metrics;
        this.socketFactory = socketFactory;
        this.waVersion = options.waVersion ?? null;
        this.instanceId = instanceId ?? `${os.hostname()}:${process.pid}`;

        /** @type {Map<string, object>} */
        this.sessions = new Map();
        this.locks = new AdvisoryLockManager({ database, logger });
        this.running = false;
        this.shuttingDown = false;
        this.reconcileTimer = null;
        this.heartbeatTimer = null;
        this.bootedAt = null;

        this.engine = options.engine ?? null;
    }

    get activeCount() {
        return this.sessions.size;
    }

    // ------------------------------------------------------------------
    // Lifecycle
    // ------------------------------------------------------------------

    async start() {
        if (this.running) return;
        this.running = true;
        this.bootedAt = Date.now();
        await this.locks.connect();

        const rows = await this.repository.listEnabledSessions();
        const candidates = this.config.autoStartSessions
            ? rows
            : rows.filter((row) => row.start_requested);
        if (!this.config.autoStartSessions) {
            this.logger.info(
                { enabled: rows.length, requested: candidates.length },
                'AUTO_START_SESSIONS is disabled; only newly added or explicitly started sessions connect at boot'
            );
        }
        if (rows.length > this.config.maxActiveSessions) {
            this.logger.warn(
                { registered: rows.length, max: this.config.maxActiveSessions },
                'More enabled sessions than MAX_ACTIVE_SESSIONS; the remainder start as slots free up'
            );
        }
        const limit = Math.min(candidates.length, this.config.maxActiveSessions);
        for (let index = 0; index < limit; index += 1) {
            const row = candidates[index];
            try {
                await this.startSession(row.id, { initial: true });
            } catch (error) {
                this.logger.error({ err: error, sessionId: row.id }, 'Session failed to start');
            }
        }

        this.reconcileTimer = setInterval(() => {
            this.reconcile().catch((error) => this.logger.error({ err: error }, 'Session reconciliation failed'));
        }, 30_000);
        this.heartbeatTimer = setInterval(() => {
            this.heartbeat().catch((error) => this.logger.error({ err: error }, 'Session heartbeat failed'));
        }, 30_000);

        this.logger.info(
            { active: this.sessions.size, instanceId: this.instanceId },
            'Session manager started'
        );
    }

    /**
     * Start a registered, enabled session. Idempotent: a second call while the
     * session is already starting/connected is a no-op.
     */
    async startSession(id, { initial = false } = {}) {
        if (this.shuttingDown) throw new SessionError('Session manager is shutting down');
        if (!this.running) throw new SessionError('Session manager is not running');

        const existing = this.sessions.get(id);
        if (existing) {
            if (existing.socket || existing.starting) {
                this.logger.debug({ sessionId: id }, 'Session already starting/connected; ignoring duplicate start');
                return existing;
            }
        }

        const row = await this.repository.getSession(id);
        if (!row) throw new SessionError(`Session "${id}" is not registered`);
        if (!row.enabled) throw new SessionError(`Session "${id}" is disabled`);

        if (this.sessions.size >= this.config.maxActiveSessions) {
            throw new SessionError(
                `MAX_ACTIVE_SESSIONS (${this.config.maxActiveSessions}) reached; session "${id}" not started`
            );
        }

        if (row.owner_instance && row.owner_instance !== this.instanceId) {
            const leaseActive = row.lease_expires_at && new Date(row.lease_expires_at).getTime() > Date.now();
            if (leaseActive) {
                this.logger.info(
                    { sessionId: id, owner: row.owner_instance },
                    'Session is leased by another worker instance; skipping'
                );
                return null;
            }
        }

        const acquired = await this.locks.tryAcquire(`session:${id}`);
        if (!acquired) {
            this.logger.info({ sessionId: id }, 'Session is locked by another worker instance');
            return null;
        }

        const session = {
            id,
            label: row.label,
            authMethod: row.auth_method,
            status: 'starting',
            socket: null,
            authStore: null,
            reconnect: new ReconnectController({
                baseDelayMs: this.config.reconnect.baseDelayMs,
                maxDelayMs: this.config.reconnect.maxDelayMs,
                jitterRatio: this.config.reconnect.jitterRatio,
                maxAttempts: this.config.reconnect.maxAttempts,
                onExhausted: () => {
                    this.logger.error({ sessionId: id }, 'Reconnect attempts exhausted');
                }
            }),
            reconnectAttempts: 0,
            lastError: null,
            startedAt: Date.now(),
            groupCache: new Map(),
            detach: null,
            qr: null,
            qrUpdatedAt: null,
            starting: true,
            stopping: false,
            manager: this
        };

        this.sessions.set(id, session);
        try {
            const authStore = await PostgresAuthStore.create({
                sessionId: id,
                repository: this.repository,
                encryptionKey: this.encryptionKey,
                logger: this.logger,
                batchWindowMs: this.config.auth.batchWindowMs,
                maxBatchSize: this.config.auth.maxBatchSize,
                keyVersion: this.config.auth.keyVersion
            });
            session.authStore = authStore;
            await this.engine?.prepare(id);
            await this._openSocket(session);
            session.starting = false;
            await this.repository.markStarted(id);
            await this.repository.clearStartRequested(id);
            await this.repository.heartbeatSession(id, {
                ownerInstance: this.instanceId,
                leaseSeconds: 90
            });
            this.metrics.increment('session.started', 1, { sessionId: id });
            this.logger.info(
                { sessionId: id, initial, registered: Boolean(authStore.creds?.registered) },
                'Session initialised'
            );
            return session;
        } catch (error) {
            session.starting = false;
            session.status = 'error';
            session.lastError = error instanceof Error ? error.message : String(error);
            this.sessions.delete(id);
            try {
                session.detach?.();
            } catch {
                /* ignore */
            }
            try {
                session.socket?.end?.(true);
            } catch {
                /* ignore */
            }
            try {
                await session.authStore?.close();
            } catch {
                /* ignore */
            }
            await this.locks.release(`session:${id}`);
            await this.repository
                .setSessionStatus(id, 'error', { lastError: session.lastError })
                .catch(() => {});
            this.metrics.increment('session.failed', 1, { sessionId: id });
            throw error;
        }
    }

    async _openSocket(session) {
        await this.waVersion?.();
        const socket = this.socketFactory({
            authState: session.authStore.state,
            logger: this.logger,
            config: this.config,
            sessionId: session.id,
            cachedGroupMetadata: (jid) => this.engine?.cachedGroup(session.id, jid)
        });
        session.socket = socket;
        session.detach = attachSocketEvents({
            session,
            socket,
            manager: this,
            logger: this.logger,
            config: this.config,
            repository: this.repository,
            metrics: this.metrics
        });
        session.status = 'connecting';
        await this.repository.setSessionStatus(session.id, 'connecting').catch((error) => {
            this.logger.warn({ err: error, sessionId: session.id }, 'Failed to persist connecting status');
        });
    }

    /**
     * Stop a session and release its lock. Other sessions are untouched.
     */
    async stopSession(id, { reason = 'manual', persist = true } = {}) {
        const session = this.sessions.get(id);
        if (!session) return false;
        session.stopping = true;
        session.status = 'stopping';
        session.reconnect.cancel();

        try {
            session.detach?.();
        } catch (error) {
            this.logger.warn({ err: error, sessionId: id }, 'Failed to detach socket listeners');
        }
        try {
            session.socket?.end?.(true);
        } catch (error) {
            this.logger.warn({ err: error, sessionId: id }, 'Failed to close socket');
        }
        try {
            await withTimeout(session.authStore?.close?.() ?? Promise.resolve(), 10_000, 'Auth flush timed out');
        } catch (error) {
            this.logger.error({ err: error, sessionId: id }, 'Auth store close failed during stop');
        }

        this.sessions.delete(id);
        await this.locks.release(`session:${id}`);
        if (persist) {
            await this.repository.releaseSession(id).catch((error) => {
                this.logger.warn({ err: error, sessionId: id }, 'Failed to release session lease');
            });
            await this.repository
                .setSessionStatus(id, 'stopped', { reconnectAttempts: 0 })
                .catch((error) => {
                    this.logger.warn({ err: error, sessionId: id }, 'Failed to persist stopped status');
                });
        }
        this.metrics.increment('session.stopped', 1, { sessionId: id, reason });
        this.logger.info({ sessionId: id, reason }, 'Session stopped');
        return true;
    }

    /** Stop a session and delete its credentials and settings. */
    async removeSession(id, { reason = 'removed' } = {}) {
        await this.repository.setSessionEnabled(id, false);
        await this.stopSession(id, { reason });
        await this.engine?.purge(id);
        await this.repository.deleteSession(id);
    }

    async restartSession(id, { reason = 'restart' } = {}) {
        const running = this.sessions.get(id);
        if (running) {
            await this.stopSession(id, { reason, persist: false });
        }
        await this.repository.setSessionStatus(id, 'registered', { lastError: '', reconnectAttempts: 0 });
        return this.startSession(id);
    }

    async reconcile() {
        const rows = await this.repository.listSessions();
        const byId = new Map(rows.map((row) => [row.id, row]));

        for (const [id] of [...this.sessions]) {
            const row = byId.get(id);
            if (!row || !row.enabled) {
                await this.stopSession(id, { reason: row ? 'disabled' : 'removed' }).catch((error) => {
                    this.logger.error({ err: error, sessionId: id }, 'Failed to stop session during reconcile');
                });
            }
        }

        for (const row of rows) {
            if (!row.enabled) continue;
            if (this.sessions.has(row.id)) continue;
            if (!this.config.autoStartSessions && !row.start_requested) continue;
            if (this.sessions.size >= this.config.maxActiveSessions) {
                this.logger.warn(
                    { max: this.config.maxActiveSessions },
                    'Session limit reached during reconcile'
                );
                break;
            }
            try {
                await this.startSession(row.id);
            } catch (error) {
                this.logger.error({ err: error, sessionId: row.id }, 'Session failed to start during reconcile');
            }
        }
    }

    async heartbeat() {
        for (const session of this.sessions.values()) {
            try {
                await this.repository.heartbeatSession(session.id, {
                    ownerInstance: this.instanceId,
                    leaseSeconds: 90
                });
            } catch (error) {
                this.logger.warn({ err: error, sessionId: session.id }, 'Session heartbeat failed');
            }
        }
    }

    // ------------------------------------------------------------------
    // Connection handling
    // ------------------------------------------------------------------

    async handleConnectionUpdate(session, update) {
        const { connection, lastDisconnect } = update ?? {};

        if (connection === 'open') {
            const downFor = session.downSince ? Date.now() - session.downSince : 0;
            session.downSince = null;
            if (downFor > 2 * 60_000) this._notifyBack(session, downFor);
            session.status = 'connected';
            session.reconnect.reset();
            session.reconnectAttempts = 0;
            session.lastError = null;
            session.qr = null;
            const ownJid = session.socket?.user?.id ?? null;
            await this.repository.setSessionStatus(session.id, 'connected', { lastError: '', reconnectAttempts: 0 });
            this.metrics.increment('session.connected', 1, { sessionId: session.id });
            this.logger.info(
                { sessionId: session.id, account: maskJid(ownJid) },
                'WhatsApp connection established'
            );
            return;
        }

        if (connection === 'connecting') {
            if (session.status !== 'connected') {
                session.status = 'connecting';
                await this.repository.setSessionStatus(session.id, 'connecting').catch(() => {});
            }
            return;
        }

        if (connection !== 'close') return;

        const statusCode = Number(
            lastDisconnect?.error?.output?.statusCode ?? lastDisconnect?.error?.statusCode ?? 0
        );
        const errorMessage = lastDisconnect?.error?.message ?? 'Connection closed';
        session.lastError = errorMessage;
        session.downSince ??= Date.now();

        if (statusCode === DisconnectReason.loggedOut) {
            this._alert(session, 'was logged out');
            session.status = 'logged_out';
            session.reconnect.cancel();
            await this.repository.setSessionStatus(session.id, 'logged_out', { lastError: errorMessage });
            this.metrics.increment('session.logged_out', 1, { sessionId: session.id });
            this.logger.warn({ sessionId: session.id, statusCode }, 'Account logged out; removing this link');
            await this.removeSession(session.id, { reason: 'logged_out' });
            return;
        }

        if (statusCode === DisconnectReason.connectionReplaced) {
            this._alert(session, 'was replaced by another login');
            session.status = 'disconnected';
            session.reconnect.cancel();
            await this.repository.setSessionStatus(session.id, 'disconnected', { lastError: errorMessage });
            this.metrics.increment('session.replaced', 1, { sessionId: session.id });
            this.logger.warn(
                { sessionId: session.id },
                'Connection replaced by another client using the same credentials; not reconnecting'
            );
            return;
        }

        session.status = 'disconnected';
        await this.repository.setSessionStatus(session.id, 'disconnected', { lastError: errorMessage });
        this.metrics.increment('session.disconnected', 1, { sessionId: session.id });

        session.reconnectAttempts += 1;
        await this.repository.incrementStatistics(session.id, { reconnect: 1 }).catch(() => {});
        const delay = session.reconnect.schedule(session.reconnectAttempts, () => {
            this._reconnect(session).catch((error) => {
                this.logger.error({ err: error, sessionId: session.id }, 'Reconnect attempt failed');
            });
        });

        if (delay === null) {
            this._alert(session, 'stopped reconnecting');
            await this.repository
                .setSessionStatus(session.id, 'error', { lastError: 'Reconnect attempts exhausted' })
                .catch(() => {});
            this.metrics.increment('session.reconnect_exhausted', 1, { sessionId: session.id });
            return;
        }

        this.metrics.increment('session.reconnect_scheduled', 1, { sessionId: session.id });
        this.logger.warn(
            { sessionId: session.id, attempt: session.reconnectAttempts, delayMs: delay, statusCode },
            'Scheduling reconnect'
        );
    }

    /** Posts to ALERT_WEBHOOK_URL (Discord or Slack style). Never blocks or breaks reconnecting. */
    _alert(session, what) {
        const url = process.env.ALERT_WEBHOOK_URL;
        if (!url) return;
        const text = `⚠️ Bot ${session.id} ${what}.`;
        fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text, content: text }),
            signal: AbortSignal.timeout(5000)
        }).catch((error) => this.logger.warn({ sessionId: session.id, error: error.message }, 'Alert webhook failed'));
    }

    /** Tells the linked number, in its own chat, that it was offline. */
    _notifyBack(session, downFor) {
        const own = session.socket?.user?.id;
        if (!own) return;
        const to = `${own.split('@')[0].split(':')[0]}@s.whatsapp.net`;
        Promise.resolve(
            session.socket.sendMessage(to, { text: `⚠️ Your bot was offline for ${Math.round(downFor / 60_000)} min and is back now.` })
        ).catch(() => {});
    }

    async _reconnect(session) {
        if (!this.running || this.shuttingDown) return;
        const current = this.sessions.get(session.id);
        if (!current || current !== session) return;
        if (session.status === 'logged_out' || session.stopping) return;

        try {
            session.detach?.();
        } catch {
            /* ignore */
        }
        try {
            session.socket?.end?.(true);
        } catch {
            /* ignore */
        }
        session.status = 'connecting';
        session.starting = true;
        await this._openSocket(session);
        session.starting = false;
    }

    // ------------------------------------------------------------------
    // Introspection
    // ------------------------------------------------------------------

    getSession(id) {
        return this.sessions.get(id) ?? null;
    }

    async getGroupMetadata(session, jid) {
        const cached = session.groupCache.get(jid);
        if (cached && cached.expiresAt > Date.now()) return cached.value;
        if (!session.socket?.groupMetadata) {
            throw new SessionError('Socket is not ready');
        }
        const metadata = await session.socket.groupMetadata(jid);
        session.groupCache.set(jid, { value: metadata, expiresAt: Date.now() + GROUP_CACHE_TTL_MS });
        if (session.groupCache.size > GROUP_CACHE_MAX) {
            const oldest = session.groupCache.keys().next().value;
            if (oldest !== undefined) session.groupCache.delete(oldest);
        }
        return metadata;
    }

    invalidateGroupMetadata(session, jid) {
        session.groupCache.delete(jid);
    }

    async listSessions() {
        const rows = await this.repository.listSessions();
        return rows.map((row) => {
            const session = this.sessions.get(row.id);
            return {
                ...row,
                runtime: session
                    ? {
                          status: session.status,
                          connected: Boolean(session.socket),
                          startedAt: session.startedAt ? new Date(session.startedAt).toISOString() : null,
                          reconnect: session.reconnect.state(),
                          auth: session.authStore?.stats() ?? null,
                          account: maskJid(session.socket?.user?.id ?? null)
                      }
                    : null
            };
        });
    }

    async getSessionInfo(id) {
        const row = await this.repository.getSession(id);
        if (!row) return null;
        const session = this.sessions.get(id);
        const statistics = await this.repository.getStatistics(id);
        const signalKeys = await this.repository.countSignalKeys(id);
        return {
            session: row,
            runtime: session
                ? {
                      status: session.status,
                      connected: Boolean(session.socket),
                      startedAt: session.startedAt ? new Date(session.startedAt).toISOString() : null,
                      reconnect: session.reconnect.state(),
                      auth: session.authStore?.stats() ?? null,
                      account: maskJid(session.socket?.user?.id ?? null),
                      groupCacheSize: session.groupCache.size
                  }
                : null,
            statistics,
            signalKeys,
            ownerInstance: this.instanceId
        };
    }

    async getStats() {
        const sessions = await this.listSessions();
        const connected = sessions.filter((session) => session.runtime?.status === 'connected').length;
        return {
            instanceId: this.instanceId,
            uptimeMs: this.bootedAt ? Date.now() - this.bootedAt : 0,
            activeSessions: this.sessions.size,
            connectedSessions: connected,
            maxActiveSessions: this.config.maxActiveSessions,
            sessions: sessions.map((session) => ({
                id: session.id,
                label: session.label,
                enabled: session.enabled,
                status: session.runtime?.status ?? session.status,
                connected: Boolean(session.runtime?.connected),
                reconnectAttempts: session.runtime?.reconnect?.attempt ?? session.reconnect_attempts,
                pendingAuthWrites: session.runtime?.auth?.pending ?? null,
                messagesProcessed: Number(session.statistics?.messages_processed ?? 0)
            }))
        };
    }

    async shutdown({ reason = 'shutdown' } = {}) {
        if (this.shuttingDown) return;
        this.shuttingDown = true;
        this.running = false;
        if (this.reconcileTimer) clearInterval(this.reconcileTimer);
        if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
        this.reconcileTimer = null;
        this.heartbeatTimer = null;

        const ids = [...this.sessions.keys()];
        const results = await Promise.allSettled(
            ids.map((id) => this.stopSession(id, { reason: 'shutdown' }))
        );
        const failures = results.filter((result) => result.status === 'rejected');
        if (failures.length > 0) {
            this.logger.error(
                { failures: failures.map((failure) => String(failure.reason)) },
                'Some sessions failed to stop cleanly'
            );
        }
        await this.locks.close();
        this.logger.info({ sessions: ids.length, reason }, 'Session manager shut down');
    }
}

export function createSessionId(prefix = 'sess') {
    return `${prefix}-${randomUUID().slice(0, 8)}`;
}
