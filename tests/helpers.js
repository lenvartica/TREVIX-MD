/** Shared test helpers: silent logger, test database, fake WhatsApp sockets. */

import { randomUUID } from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { Database } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrator.js';
import { Repository } from '../src/database/repository.js';

export const silentLogger = {
    level: 'silent',
    fatal() {},
    error() {},
    warn() {},
    info() {},
    debug() {},
    trace() {},
    child() {
        return silentLogger;
    }
};

export function testConfig(overrides = {}) {
    return loadConfig({ ...process.env, ...overrides });
}

export async function createTestDatabase({ migrate = true } = {}) {
    const config = testConfig();
    const database = new Database(config, silentLogger);
    await database.connect();
    if (migrate) await runMigrations(database, { logger: silentLogger });
    return { config, database, repository: new Repository(database) };
}

export function uniqueId(prefix = 'test') {
    return `${prefix}-${randomUUID().slice(0, 8)}`;
}

export async function withSession(repository, callback, { id = uniqueId('sess') } = {}) {
    await repository.createSession({ id, label: id });
    try {
        return await callback(id);
    } finally {
        await repository.deleteSession(id).catch(() => {});
    }
}

/**
 * A minimal Baileys-compatible socket for unit tests. No network access.
 */
export function createFakeSocket({ id = '254700000000@s.whatsapp.net' } = {}) {
    const handlers = new Map();
    const socket = {
        user: { id, lid: '111111111@lid' },
        ended: false,
        sent: [],
        ev: {
            on(event, handler) {
                if (!handlers.has(event)) handlers.set(event, new Set());
                handlers.get(event).add(handler);
            },
            off(event, handler) {
                handlers.get(event)?.delete(handler);
            },
            removeAllListeners() {
                handlers.clear();
            }
        },
        emit(event, payload) {
            for (const handler of handlers.get(event) ?? []) handler(payload);
        },
        handlerCount(event) {
            return handlers.get(event)?.size ?? 0;
        },
        end() {
            socket.ended = true;
        },
        sendMessage: async (jid, content) => {
            socket.sent.push({ jid, content });
            return { key: { id: `fake-${socket.sent.length}` } };
        },
        groupMetadata: async () => ({ subject: 'Test Group', participants: [] }),
        groupParticipantsUpdate: async () => [],
        groupSettingUpdate: async () => {}
    };
    return socket;
}

export function createFakeSocketFactory({ failFor = new Set(), created = [] } = {}) {
    const factory = ({ sessionId }) => {
        if (failFor.has(sessionId)) throw new Error(`simulated socket failure for ${sessionId}`);
        const socket = createFakeSocket();
        created.push({ sessionId, socket });
        return socket;
    };
    return factory;
}

/** In-memory repository used by message-pipeline tests (no database needed). */
export function createMemoryRepository() {
    const messages = new Map();
    const users = new Map();
    const commands = [];
    const statistics = new Map();
    const blocked = new Set();

    return {
        messages,
        users,
        commands,
        statistics,
        blocked,
        async recordMessageEvent({ sessionId, messageId }) {
            const key = `${sessionId}:${messageId}`;
            if (messages.has(key)) return false;
            messages.set(key, true);
            return true;
        },
        async touchUser({ sessionId, jid }) {
            const key = `${sessionId}:${jid}`;
            const user = users.get(key) ?? { messages: 0 };
            user.messages += 1;
            users.set(key, user);
            return user;
        },
        async incrementStatistics(sessionId, patch) {
            const current = statistics.get(sessionId) ?? { messages: 0, commands: 0, failed: 0 };
            current.messages += patch.messages ?? 0;
            current.commands += patch.commands ?? 0;
            current.failed += patch.failed ?? 0;
            statistics.set(sessionId, current);
            return current;
        },
        async isBlocked(sessionId, jid) {
            return blocked.has(`${sessionId}:${jid}`);
        },
        async markMessageCommand() {},
        async addXp() {},
        async incrementCommandCount() {},
        async recordCommand(entry) {
            commands.push(entry);
            return { id: commands.length };
        }
    };
}
