import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMigrations } from '../src/database/migrator.js';
import { createTestDatabase, silentLogger, uniqueId } from './helpers.js';

test('migrations are idempotent and recorded', async () => {
    const { database } = await createTestDatabase();
    try {
        const first = await runMigrations(database, { logger: silentLogger });
        assert.ok(first.every((entry) => entry.status === 'already-applied'));
        const { rows } = await database.query('SELECT version, name, checksum FROM schema_migrations ORDER BY version');
        assert.equal(rows.length, 2);
        assert.equal(rows[0].version, '001');
        assert.equal(rows[1].version, '002');
        assert.match(rows[0].checksum, /^[a-f0-9]{64}$/);
        assert.match(rows[1].checksum, /^[a-f0-9]{64}$/);
        const column = await database.queryOne(
            `SELECT column_name, column_default, is_nullable
             FROM information_schema.columns
             WHERE table_name = 'bot_sessions' AND column_name = 'start_requested'`
        );
        assert.ok(column);
        assert.equal(column.is_nullable, 'NO');
    } finally {
        await database.close();
    }
});

test('a modified migration is rejected by checksum', async () => {
    const { database } = await createTestDatabase();
    const dir = await mkdtemp(join(tmpdir(), 'trevix-mig-'));
    try {
        const file = join(dir, '900_checksum.sql');
        await writeFile(file, 'SELECT 1;');
        await runMigrations(database, { logger: silentLogger, directory: dir });
        await writeFile(file, 'SELECT 2;');
        await assert.rejects(
            () => runMigrations(database, { logger: silentLogger, directory: dir }),
            /checksum mismatch/
        );
        await database.query("DELETE FROM schema_migrations WHERE version = '900'");
    } finally {
        await rm(dir, { recursive: true, force: true });
        await database.close();
    }
});

test('session CRUD, status constraints and cascade delete', async () => {
    const { database, repository } = await createTestDatabase();
    const id = uniqueId('crud');
    try {
        const created = await repository.createSession({ id, label: 'CRUD', phone: '254712345678', authMethod: 'pair' });
        assert.equal(created.id, id);
        assert.equal(created.enabled, true);
        assert.equal(created.auth_method, 'pair');
        assert.equal(created.start_requested, true);

        const updated = await repository.createSession({ id, label: 'CRUD v2' });
        assert.equal(updated.label, 'CRUD v2');
        assert.equal(updated.phone, '254712345678');

        await repository.setSessionEnabled(id, false);
        assert.equal((await repository.getSession(id)).enabled, false);
        assert.equal((await repository.getSession(id)).start_requested, false);
        await repository.setSessionEnabled(id, true);
        assert.equal((await repository.getSession(id)).start_requested, true);
        await repository.clearStartRequested(id);
        assert.equal((await repository.getSession(id)).start_requested, false);
        assert.equal((await repository.setStartRequested(id, true)).start_requested, true);

        await repository.setSessionStatus(id, 'connected', { lastError: '' });
        assert.equal((await repository.getSession(id)).status, 'connected');
        await repository.setSessionStatus(id, 'disconnected', { lastError: 'network down' });
        assert.equal((await repository.getSession(id)).last_error, 'network down');

        await assert.rejects(() => repository.setSessionStatus(id, 'bogus'), /Invalid session status/);
        await assert.rejects(() => repository.createSession({ id: 'bad id', label: 'x' }), /Invalid session id/);

        await repository.ensureUser(id, '254700000001@s.whatsapp.net');
        await repository.deleteSession(id);
        assert.equal(await repository.getSession(id), null);
        assert.equal(await repository.getUser(id, '254700000001@s.whatsapp.net'), null);
    } finally {
        await repository.deleteSession(id);
        await database.close();
    }
});

test('settings, owners and prefix are stored as JSONB', async () => {
    const { database, repository } = await createTestDatabase();
    const id = uniqueId('settings');
    await repository.createSession({ id, label: 'settings' });
    try {
        assert.equal(await repository.getSetting(id, 'missing', 'fallback'), 'fallback');
        await repository.setSetting(id, 'feature', { enabled: true, value: 42 });
        assert.deepEqual(await repository.getSetting(id, 'feature'), { enabled: true, value: 42 });
        await repository.setOwners(id, ['254700000001@s.whatsapp.net']);
        assert.deepEqual(await repository.getOwners(id), ['254700000001@s.whatsapp.net']);
        await repository.setPrefix(id, '!');
        assert.equal(await repository.getPrefix(id), '!');
        await repository.setDisabledCommands(id, ['ping']);
        assert.deepEqual(await repository.getDisabledCommands(id), ['ping']);
        await repository.deleteSetting(id, 'prefix');
        assert.equal(await repository.getPrefix(id, '.'), '.');
    } finally {
        await repository.deleteSession(id);
        await database.close();
    }
});

test('user XP, leaderboard, daily reward and balance operations', async () => {
    const { database, repository } = await createTestDatabase();
    const id = uniqueId('users');
    await repository.createSession({ id, label: 'users' });
    try {
        const userA = '254700000001@s.whatsapp.net';
        const userB = '254700000002@s.whatsapp.net';
        await repository.ensureUser(id, userA);
        await repository.ensureUser(id, userB);
        await repository.addXp(id, userA, 50);
        await repository.addXp(id, userB, 200);

        const board = await repository.leaderboard(id, 10);
        assert.equal(board[0].jid, userB);
        assert.equal(board[0].xp, 200);

        const rankA = await repository.userRank(id, userA);
        assert.equal(rankA.rank, 2);
        assert.equal(rankA.total_users, 2);

        const daily = await repository.claimDaily(id, userA, 500, 86_400);
        assert.equal(daily.claimed, true);
        assert.equal(daily.user.balance, 500);
        const again = await repository.claimDaily(id, userA, 500, 86_400);
        assert.equal(again.claimed, false);

        const spent = await repository.spendBalance(id, userA, 100);
        assert.equal(spent.balance, 400);
        assert.equal(await repository.spendBalance(id, userA, 10_000), null);

        await repository.setUserRegistered(id, userA, true);
        assert.equal((await repository.getUser(id, userA)).registered, true);
        assert.deepEqual(
            (await repository.listRegisteredUsers(id)).map((entry) => entry.jid),
            [userA]
        );
    } finally {
        await repository.deleteSession(id);
        await database.close();
    }
});

test('group settings, blocklist and premium list', async () => {
    const { database, repository } = await createTestDatabase();
    const id = uniqueId('groups');
    await repository.createSession({ id, label: 'groups' });
    const groupJid = '120363000000000001@g.us';
    const userJid = '254700000003@s.whatsapp.net';
    try {
        await repository.upsertGroupSettings(id, groupJid, {
            subject: 'Test Group',
            antilink_enabled: true,
            bad_words: ['spam', 'scam']
        });
        const settings = await repository.getGroupSettings(id, groupJid);
        assert.equal(settings.subject, 'Test Group');
        assert.equal(settings.antilink_enabled, true);
        assert.deepEqual(settings.bad_words, ['spam', 'scam']);

        await repository.setGroupFlag(id, groupJid, 'welcome_enabled', false);
        assert.equal((await repository.getGroupSettings(id, groupJid)).welcome_enabled, false);

        await repository.blockUser({ sessionId: id, jid: userJid, reason: 'spam', blockedBy: 'owner' });
        assert.equal(await repository.isBlocked(id, userJid), true);
        await repository.unblockUser(id, userJid);
        assert.equal(await repository.isBlocked(id, userJid), false);

        await repository.grantPremium({ sessionId: id, jid: userJid, grantedBy: 'owner' });
        assert.equal(await repository.isPremium(id, userJid), true);
        await repository.revokePremium(id, userJid);
        assert.equal(await repository.isPremium(id, userJid), false);
    } finally {
        await repository.deleteSession(id);
        await database.close();
    }
});

test('message deduplication, command history, audit and statistics', async () => {
    const { database, repository } = await createTestDatabase();
    const id = uniqueId('messages');
    await repository.createSession({ id, label: 'messages' });
    try {
        const first = await repository.recordMessageEvent({
            sessionId: id,
            messageId: 'MSG-1',
            senderJid: '254700000001@s.whatsapp.net',
            chatJid: '254700000001@s.whatsapp.net',
            isGroup: false,
            messageType: 'conversation',
            hasMedia: false,
            isCommand: false,
            ttlSeconds: 60
        });
        const duplicate = await repository.recordMessageEvent({
            sessionId: id,
            messageId: 'MSG-1',
            senderJid: '254700000001@s.whatsapp.net',
            chatJid: '254700000001@s.whatsapp.net',
            isGroup: false,
            messageType: 'conversation',
            hasMedia: false,
            isCommand: false,
            ttlSeconds: 60
        });
        assert.equal(first, true);
        assert.equal(duplicate, false);

        await repository.markMessageCommand(id, 'MSG-1', 'ping');
        const { rows } = await database.query(
            'SELECT is_command, command_name FROM message_events WHERE session_id = $1 AND message_id = $2',
            [id, 'MSG-1']
        );
        assert.equal(rows[0].is_command, true);
        assert.equal(rows[0].command_name, 'ping');

        await repository.recordCommand({
            sessionId: id,
            commandName: 'ping',
            senderJid: '254700000001@s.whatsapp.net',
            chatJid: '254700000001@s.whatsapp.net',
            isGroup: false,
            success: true,
            durationMs: 12
        });
        const history = await repository.recentCommands(id, 5);
        assert.equal(history.length, 1);
        const stats = await repository.commandStats(id, 1);
        assert.equal(stats[0].executions, 1);

        await repository.audit({ sessionId: id, actor: 'owner', action: 'test', target: id, details: { ok: true } });
        const { rows: auditRows } = await database.query(
            'SELECT COUNT(*)::int AS count FROM bot_audit_log WHERE session_id = $1',
            [id]
        );
        assert.equal(auditRows[0].count, 1);

        await repository.incrementStatistics(id, { messages: 3, commands: 2, failed: 1, reconnect: 1 });
        const statistics = await repository.getStatistics(id);
        assert.equal(statistics.messages_processed, 3);
        assert.equal(statistics.commands_executed, 2);
        assert.equal(statistics.commands_failed, 1);
        assert.equal(statistics.reconnect_count, 1);

        await database.query(
            `INSERT INTO message_events (session_id, message_id, sender_jid, chat_jid, is_group, message_type, expires_at)
             VALUES ($1, 'EXPIRED-1', '254700000001@s.whatsapp.net', '254700000001@s.whatsapp.net', false, 'conversation', NOW() - INTERVAL '1 hour')`,
            [id]
        );
        const cleanup = await repository.runCleanup({ config: { cleanup: { commandHistoryRetentionDays: 30, auditLogRetentionDays: 180 } }, logger: silentLogger });
        assert.equal(cleanup.expiredMessages, 1);
    } finally {
        await repository.deleteSession(id);
        await database.close();
    }
});

test('database health check reports pool state', async () => {
    const { database } = await createTestDatabase();
    try {
        const health = await database.health();
        assert.equal(health.ok, true);
        assert.equal(typeof health.latencyMs, 'number');
        assert.equal(health.errors, 0);
    } finally {
        await database.close();
    }
});
