/**
 * Central incoming-message pipeline.
 *
 * 1. validate the message
 * 2. ignore own / unsupported messages
 * 3. normalise content
 * 4. deduplicate (in-memory + PostgreSQL)
 * 5. update user activity
 * 6. enforce blocklist
 * 7. run group moderation
 * 8. parse and execute a command
 *
 * A malformed message or a failing command is contained by per-message error
 * handling; the pipeline never crashes the worker.
 */

import { parseIncomingMessage } from './message-parser.js';
import { TTLCache } from '../utils/ttl-cache.js';

export class MessageHandler {
    constructor({ config, logger, repository, executor, moderation, metrics }) {
        this.config = config;
        this.logger = logger;
        this.repository = repository;
        this.executor = executor;
        this.moderation = moderation;
        this.metrics = metrics;

        const memoryTtlMs = Math.min(config.message.dedupeTtlSeconds * 1_000, 3_600_000);
        this.dedupe = new TTLCache({ maxSize: 20_000, ttlMs: memoryTtlMs });
        this.blockedCache = new TTLCache({ maxSize: 5_000, ttlMs: 30_000 });
    }

    async handleUpsert({ session, messages, type }) {
        if (type !== 'notify') return;
        if (!Array.isArray(messages) || messages.length === 0) return;
        if (!session?.socket) return;

        for (const message of messages) {
            try {
                await this.processOne({ session, message });
            } catch (error) {
                this.logger.error(
                    { err: error, sessionId: session.id, messageId: message?.key?.id },
                    'Message processing failed'
                );
                this.metrics.increment('message.failed', 1, { sessionId: session.id });
            }
        }
    }

    async processOne({ session, message }) {
        const parsed = parseIncomingMessage(message, {
            sessionId: session.id,
            botJid: session.socket?.user?.id ?? null,
            ignoreOwn: true
        });
        if (!parsed) return;

        // Fast in-memory deduplication (also covers DB outages).
        const memoryKey = `${session.id}:${parsed.messageId}`;
        if (this.dedupe.has(memoryKey)) {
            this.metrics.increment('message.duplicate', 1, { sessionId: session.id, source: 'memory' });
            return;
        }
        this.dedupe.set(memoryKey, true);

        // Authoritative deduplication in PostgreSQL.
        let inserted = true;
        try {
            inserted = await this.repository.recordMessageEvent({
                sessionId: session.id,
                messageId: parsed.messageId,
                senderJid: parsed.senderJid,
                chatJid: parsed.chatJid,
                isGroup: parsed.isGroup,
                messageType: parsed.messageType,
                hasMedia: Boolean(parsed.media),
                isCommand: false,
                commandName: null,
                ttlSeconds: this.config.message.dedupeTtlSeconds
            });
        } catch (error) {
            this.logger.warn({ err: error, sessionId: session.id }, 'Message event persistence failed; continuing with memory dedupe');
        }
        if (!inserted) {
            this.metrics.increment('message.duplicate', 1, { sessionId: session.id, source: 'database' });
            return;
        }

        await this.repository
            .touchUser({ sessionId: session.id, jid: parsed.senderJid, displayName: parsed.pushName })
            .catch((error) => this.logger.warn({ err: error, sessionId: session.id }, 'Failed to update user activity'));

        if (await this.isBlocked(session.id, parsed.senderJid)) {
            this.metrics.increment('message.blocked', 1, { sessionId: session.id });
            return;
        }

        await this.repository
            .incrementStatistics(session.id, { messages: 1 })
            .catch(() => {});
        this.metrics.increment('message.processed', 1, {
            sessionId: session.id,
            group: parsed.isGroup
        });

        const moderation = await this.moderation
            .inspect({ session, parsed })
            .catch((error) => {
                this.logger.warn({ err: error, sessionId: session.id }, 'Moderation check failed');
                return { action: 'none' };
            });

        if (moderation.action === 'deleted') {
            this.metrics.increment('moderation.deleted', 1, {
                sessionId: session.id,
                reason: moderation.reason ?? 'unknown'
            });
            return;
        }

        await this.executor.execute({ session, parsed });
    }

    async isBlocked(sessionId, jid) {
        const key = `${sessionId}:${jid}`;
        const cached = this.blockedCache.get(key);
        if (cached !== undefined) return cached === true;
        try {
            const blocked = await this.repository.isBlocked(sessionId, jid);
            this.blockedCache.set(key, blocked);
            return blocked;
        } catch (error) {
            this.logger.warn({ err: error, sessionId }, 'Blocklist lookup failed');
            return false;
        }
    }

    invalidateBlocked(sessionId, jid) {
        this.blockedCache.delete(`${sessionId}:${jid}`);
    }

    stats() {
        return {
            dedupe: this.dedupe.stats(),
            blockedCache: this.blockedCache.stats()
        };
    }
}
