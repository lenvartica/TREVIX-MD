/**
 * Data-access layer for ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂.
 *
 * Every statement is parameterized, every multi-write operation runs in a
 * transaction, and no module outside this file builds SQL. Keep it that way.
 */

const SESSION_STATUSES = new Set([
    'registered',
    'starting',
    'connecting',
    'connected',
    'disconnected',
    'logged_out',
    'error',
    'stopped'
]);

export class Repository {
    /** @param {import('./connection.js').Database} database */
    constructor(database) {
        this.db = database;
    }

    // ---------------------------------------------------------------------
    // Sessions
    // ---------------------------------------------------------------------

    async listSessions() {
        const { rows } = await this.db.query('SELECT * FROM bot_sessions ORDER BY id');
        return rows;
    }

    async getSession(id) {
        return this.db.queryOne('SELECT * FROM bot_sessions WHERE id = $1', [id]);
    }

    async countSessions() {
        const row = await this.db.queryOne('SELECT COUNT(*)::int AS count FROM bot_sessions');
        return row?.count ?? 0;
    }

    async createSession({ id, label, phone = null, authMethod = 'qr', enabled = true }) {
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id)) {
            throw new Error(`Invalid session id "${id}" (letters, digits, dash, underscore; max 64)`);
        }
        if (!['qr', 'pair'].includes(authMethod)) {
            throw new Error(`Invalid auth method "${authMethod}"`);
        }
        return this.db.queryOne(
            `INSERT INTO bot_sessions (id, label, phone, auth_method, enabled, start_requested, status)
             VALUES ($1, $2, $3, $4, $5, $5, 'registered')
             ON CONFLICT (id) DO UPDATE SET
                 label = EXCLUDED.label,
                 phone = COALESCE(EXCLUDED.phone, bot_sessions.phone),
                 auth_method = EXCLUDED.auth_method,
                 enabled = TRUE,
                 updated_at = NOW()
             RETURNING *`,
            [id, label ?? id, phone, authMethod, enabled]
        );
    }

    async setSessionPhone(id, phone) {
        return this.db.queryOne(
            'UPDATE bot_sessions SET phone = $2, updated_at = NOW() WHERE id = $1 RETURNING *',
            [id, phone]
        );
    }

    async setSessionEnabled(id, enabled) {
        return this.db.queryOne(
            `UPDATE bot_sessions SET enabled = $2, start_requested = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
            [id, Boolean(enabled)]
        );
    }

    async setStartRequested(id, requested) {
        return this.db.queryOne(
            'UPDATE bot_sessions SET start_requested = $2, updated_at = NOW() WHERE id = $1 RETURNING id, start_requested',
            [id, Boolean(requested)]
        );
    }

    async clearStartRequested(id) {
        await this.db.query('UPDATE bot_sessions SET start_requested = FALSE, updated_at = NOW() WHERE id = $1', [id]);
    }

    async setSessionStatus(id, status, { lastError = null, reconnectAttempts = null } = {}) {
        if (!SESSION_STATUSES.has(status)) {
            throw new Error(`Invalid session status "${status}"`);
        }
        return this.db.queryOne(
            `UPDATE bot_sessions
             SET status = $2,
                 last_error = CASE
                     WHEN $3::text IS NULL THEN last_error
                     WHEN $3::text = '' THEN NULL
                     ELSE $3
                 END,
                 reconnect_attempts = COALESCE($4::int, reconnect_attempts),
                 last_seen_at = CASE WHEN $2 = 'connected' THEN NOW() ELSE last_seen_at END,
                 updated_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [id, status, lastError, reconnectAttempts]
        );
    }

    async deleteSession(id) {
        return this.db.queryOne('DELETE FROM bot_sessions WHERE id = $1 RETURNING id', [id]);
    }

    // ---------------------------------------------------------------------
    // Command engine settings (one key/value space per session)
    // ---------------------------------------------------------------------

    async getEngineData(sessionId) {
        const { rows } = await this.db.query('SELECT key, value FROM engine_data WHERE session_id = $1', [sessionId]);
        return rows.map((row) => ({ key: row.key, value: JSON.parse(row.value) }));
    }

    async setEngineData(sessionId, key, value) {
        await this.db.query(
            `INSERT INTO engine_data (session_id, key, value) VALUES ($1, $2, $3)
             ON CONFLICT (session_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
            [sessionId, key, JSON.stringify(value ?? null)]
        );
    }

    async deleteEngineData(sessionId, key = null) {
        await this.db.query('DELETE FROM engine_data WHERE session_id = $1 AND ($2::text IS NULL OR key = $2)', [sessionId, key]);
    }

    async moveEngineData(fromId, toId) {
        await this.db.query(
            `INSERT INTO engine_data (session_id, key, value)
             SELECT $2, key, value FROM engine_data WHERE session_id = $1
             ON CONFLICT (session_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
            [fromId, toId]
        );
        await this.deleteEngineData(fromId);
    }

    async engineStats() {
        return this.db.queryOne(
            `SELECT (SELECT COUNT(*)::int FROM bot_sessions) AS sessions,
                    (SELECT COUNT(*)::int FROM engine_data) AS settings`
        );
    }

    // ---- sticker packs ----

    async addSticker(sessionId, hash, data) {
        const { rows } = await this.db.query(
            `INSERT INTO sticker_items (session_id, hash, data) VALUES ($1, $2, $3)
             ON CONFLICT (session_id, hash) DO NOTHING RETURNING id`,
            [sessionId, hash, data]
        );
        return rows.length > 0;
    }

    async recentStickers(limit = 60) {
        const { rows } = await this.db.query(
            'SELECT id, session_id, pack, sent, created_at FROM sticker_items WHERE data IS NOT NULL ORDER BY id DESC LIMIT $1',
            [limit]
        );
        return rows;
    }

    async stickerData(id) {
        return this.db.queryOne('SELECT data FROM sticker_items WHERE id = $1', [id]);
    }

    async deleteSticker(id) {
        await this.db.query('DELETE FROM sticker_items WHERE id = $1', [id]);
    }

    async vcfMembers() {
        const { rows } = await this.db.query(
            'SELECT session_id, round, name, phone, joined_at FROM vcf_members ORDER BY joined_at DESC LIMIT 200'
        );
        return rows;
    }

    async stickerCounts(sessionId) {
        return this.db.queryOne(
            `SELECT COUNT(*) FILTER (WHERE pack IS NULL)::int AS waiting,
                    COALESCE(MAX(pack), 0)::int AS packs,
                    (COUNT(DISTINCT pack) FILTER (WHERE pack IS NOT NULL AND NOT sent))::int AS unsent
             FROM sticker_items WHERE session_id = $1`,
            [sessionId]
        );
    }

    /** Puts the oldest `size` loose stickers into the next numbered pack. */
    async sealStickerPack(sessionId, size) {
        const { waiting, packs } = await this.stickerCounts(sessionId);
        if (waiting < size) return null;
        const pack = packs + 1;
        await this.db.query(
            `UPDATE sticker_items SET pack = $2 WHERE id IN
             (SELECT id FROM sticker_items WHERE session_id = $1 AND pack IS NULL ORDER BY id LIMIT $3)`,
            [sessionId, pack, size]
        );
        return pack;
    }

    async unsentStickers(sessionId) {
        const { rows } = await this.db.query(
            `SELECT id, pack, data FROM sticker_items
             WHERE session_id = $1 AND pack IS NOT NULL AND NOT sent ORDER BY pack, id LIMIT 40`,
            [sessionId]
        );
        return rows;
    }

    /** The bytes are dropped once sent; the hash stays so it is never collected twice. */
    async markStickerSent(id) {
        await this.db.query('UPDATE sticker_items SET sent = TRUE, data = NULL WHERE id = $1', [id]);
    }

    // ---- join-in VCF ----

    async vcfRound(sessionId) {
        const { round } = await this.db.queryOne(
            'SELECT COALESCE(MAX(round), 1)::int AS round FROM vcf_members WHERE session_id = $1',
            [sessionId]
        );
        const { rows } = await this.db.query(
            'SELECT phone, name FROM vcf_members WHERE session_id = $1 AND round = $2 ORDER BY joined_at, phone',
            [sessionId, round]
        );
        return { round, members: rows };
    }

    async vcfAdd(sessionId, round, phone, name) {
        await this.db.query(
            `INSERT INTO vcf_members (session_id, round, phone, name) VALUES ($1, $2, $3, $4)
             ON CONFLICT (session_id, round, phone) DO UPDATE SET name = EXCLUDED.name`,
            [sessionId, round, phone, name]
        );
    }

    async vcfRemove(sessionId, round, phone) {
        const { rows } = await this.db.query(
            'DELETE FROM vcf_members WHERE session_id = $1 AND round = $2 AND phone = $3 RETURNING phone',
            [sessionId, round, phone]
        );
        return rows.length > 0;
    }

    async listEnabledSessions() {
        const { rows } = await this.db.query(
            'SELECT * FROM bot_sessions WHERE enabled = TRUE ORDER BY id'
        );
        return rows;
    }

    async heartbeatSession(id, { ownerInstance, leaseSeconds = 90 }) {
        return this.db.queryOne(
            `UPDATE bot_sessions
             SET owner_instance = $2,
                 lease_expires_at = NOW() + make_interval(secs => $3),
                 last_seen_at = NOW(),
                 updated_at = NOW()
             WHERE id = $1
             RETURNING id, owner_instance, lease_expires_at`,
            [id, ownerInstance, leaseSeconds]
        );
    }

    async releaseSession(id) {
        await this.db.query(
            `UPDATE bot_sessions SET owner_instance = NULL, lease_expires_at = NULL, updated_at = NOW() WHERE id = $1`,
            [id]
        );
    }

    // ---------------------------------------------------------------------
    // WhatsApp authentication
    // ---------------------------------------------------------------------

    async getCredentials(sessionId) {
        return this.db.queryOne(
            `SELECT session_id, creds_ciphertext, iv, auth_tag, algo, key_version, updated_at
             FROM wa_auth_credentials WHERE session_id = $1`,
            [sessionId]
        );
    }

    async upsertCredentials(sessionId, { ciphertext, iv, authTag, algo = 'aes-256-gcm', keyVersion = 1 }) {
        return this.db.queryOne(
            `INSERT INTO wa_auth_credentials
                 (session_id, creds_ciphertext, iv, auth_tag, algo, key_version, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, NOW())
             ON CONFLICT (session_id) DO UPDATE SET
                 creds_ciphertext = EXCLUDED.creds_ciphertext,
                 iv = EXCLUDED.iv,
                 auth_tag = EXCLUDED.auth_tag,
                 algo = EXCLUDED.algo,
                 key_version = EXCLUDED.key_version,
                 updated_at = NOW()
             RETURNING session_id, updated_at`,
            [sessionId, ciphertext, iv, authTag, algo, keyVersion]
        );
    }

    async getSignalKeys(sessionId, keyType, keyIds) {
        if (!keyIds || keyIds.length === 0) return [];
        const { rows } = await this.db.query(
            `SELECT key_type, key_id, value_ciphertext, iv, auth_tag, algo, key_version
             FROM wa_signal_keys
             WHERE session_id = $1 AND key_type = $2 AND key_id = ANY($3::text[])`,
            [sessionId, keyType, keyIds]
        );
        return rows;
    }

    /**
     * @param {Array<{sessionId: string, keyType: string, keyId: string, ciphertext: Buffer, iv: Buffer, authTag: Buffer, algo?: string, keyVersion?: number}>} rows
     */
    async upsertSignalKeys(rows, client = null) {
        if (!rows || rows.length === 0) return 0;
        const runner = client ?? this.db;
        const params = [];
        const tuples = rows.map((row, index) => {
            const base = index * 8;
            params.push(
                row.sessionId,
                row.keyType,
                row.keyId,
                row.ciphertext,
                row.iv,
                row.authTag,
                row.algo ?? 'aes-256-gcm',
                row.keyVersion ?? 1
            );
            return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, NOW())`;
        });
        const { rowCount } = await runner.query(
            `INSERT INTO wa_signal_keys
                 (session_id, key_type, key_id, value_ciphertext, iv, auth_tag, algo, key_version, updated_at)
             VALUES ${tuples.join(', ')}
             ON CONFLICT (session_id, key_type, key_id) DO UPDATE SET
                 value_ciphertext = EXCLUDED.value_ciphertext,
                 iv = EXCLUDED.iv,
                 auth_tag = EXCLUDED.auth_tag,
                 algo = EXCLUDED.algo,
                 key_version = EXCLUDED.key_version,
                 updated_at = NOW()`,
            params
        );
        return rowCount ?? 0;
    }

    async deleteSignalKeys(sessionId, keyType, keyIds, client = null) {
        if (!keyIds || keyIds.length === 0) return 0;
        const runner = client ?? this.db;
        const { rowCount } = await runner.query(
            `DELETE FROM wa_signal_keys
             WHERE session_id = $1 AND key_type = $2 AND key_id = ANY($3::text[])`,
            [sessionId, keyType, keyIds]
        );
        return rowCount ?? 0;
    }

    async listSignalKeys(sessionId, keyType) {
        const { rows } = await this.db.query(
            `SELECT key_type, key_id, value_ciphertext, iv, auth_tag, algo, key_version
             FROM wa_signal_keys
             WHERE session_id = $1 AND key_type = $2
             ORDER BY key_id`,
            [sessionId, keyType]
        );
        return rows;
    }

    async deleteAllSignalKeys(sessionId) {
        const { rowCount } = await this.db.query('DELETE FROM wa_signal_keys WHERE session_id = $1', [sessionId]);
        return rowCount ?? 0;
    }

    async countSignalKeys(sessionId) {
        const row = await this.db.queryOne(
            'SELECT COUNT(*)::int AS count FROM wa_signal_keys WHERE session_id = $1',
            [sessionId]
        );
        return row?.count ?? 0;
    }

    // ---------------------------------------------------------------------
    // Users
    // ---------------------------------------------------------------------

    async touchUser({ sessionId, jid, displayName = null }) {
        return this.db.queryOne(
            `INSERT INTO bot_users (session_id, jid, display_name, message_count, first_seen_at, last_seen_at)
             VALUES ($1, $2, $3, 1, NOW(), NOW())
             ON CONFLICT (session_id, jid) DO UPDATE SET
                 message_count = bot_users.message_count + 1,
                 last_seen_at = NOW(),
                 display_name = COALESCE(EXCLUDED.display_name, bot_users.display_name)
             RETURNING *`,
            [sessionId, jid, displayName]
        );
    }

    async getUser(sessionId, jid) {
        return this.db.queryOne('SELECT * FROM bot_users WHERE session_id = $1 AND jid = $2', [sessionId, jid]);
    }

    async ensureUser(sessionId, jid) {
        return this.db.queryOne(
            `INSERT INTO bot_users (session_id, jid)
             VALUES ($1, $2)
             ON CONFLICT (session_id, jid) DO UPDATE SET last_seen_at = NOW()
             RETURNING *`,
            [sessionId, jid]
        );
    }

    async setUserRegistered(sessionId, jid, registered) {
        return this.db.queryOne(
            `INSERT INTO bot_users (session_id, jid, registered)
             VALUES ($1, $2, $3)
             ON CONFLICT (session_id, jid) DO UPDATE SET registered = EXCLUDED.registered, last_seen_at = NOW()
             RETURNING *`,
            [sessionId, jid, Boolean(registered)]
        );
    }

    async addXp(sessionId, jid, amount) {
        return this.db.queryOne(
            `INSERT INTO bot_users (session_id, jid, xp, level)
             VALUES ($1, $2, GREATEST($3, 0), 1)
             ON CONFLICT (session_id, jid) DO UPDATE SET
                 xp = GREATEST(bot_users.xp + $3, 0),
                 level = GREATEST(1, FLOOR(1 + SQRT(GREATEST(bot_users.xp + $3, 0) / 100))::int),
                 last_seen_at = NOW()
             RETURNING *`,
            [sessionId, jid, amount]
        );
    }

    async addBalance(sessionId, jid, amount) {
        return this.db.queryOne(
            `INSERT INTO bot_users (session_id, jid, balance)
             VALUES ($1, $2, GREATEST($3, 0))
             ON CONFLICT (session_id, jid) DO UPDATE SET
                 balance = bot_users.balance + $3,
                 last_seen_at = NOW()
             WHERE bot_users.balance + $3 >= 0
             RETURNING *`,
            [sessionId, jid, amount]
        );
    }

    /** Spend coins atomically; returns null when the balance is insufficient. */
    async spendBalance(sessionId, jid, amount) {
        if (!Number.isFinite(amount) || amount <= 0) return null;
        return this.db.queryOne(
            `UPDATE bot_users
             SET balance = balance - $3, last_seen_at = NOW()
             WHERE session_id = $1 AND jid = $2 AND balance >= $3
             RETURNING *`,
            [sessionId, jid, amount]
        );
    }

    async claimDaily(sessionId, jid, reward, cooldownSeconds) {
        const row = await this.db.queryOne(
            `INSERT INTO bot_users (session_id, jid, balance, last_daily_at)
             VALUES ($1, $2, $3, NOW())
             ON CONFLICT (session_id, jid) DO UPDATE SET
                 balance = bot_users.balance + $3,
                 last_daily_at = NOW(),
                 last_seen_at = NOW()
             WHERE bot_users.last_daily_at IS NULL
                OR bot_users.last_daily_at <= NOW() - make_interval(secs => $4)
             RETURNING *`,
            [sessionId, jid, reward, cooldownSeconds]
        );
        if (row) return { claimed: true, user: row };
        const current = await this.getUser(sessionId, jid);
        return { claimed: false, user: current };
    }

    async leaderboard(sessionId, limit = 10) {
        const { rows } = await this.db.query(
            `SELECT jid, display_name, xp, level, balance, message_count, command_count, registered
             FROM bot_users
             WHERE session_id = $1
             ORDER BY xp DESC, message_count DESC, jid ASC
             LIMIT $2`,
            [sessionId, limit]
        );
        return rows;
    }

    async userRank(sessionId, jid) {
        const row = await this.db.queryOne(
            `SELECT
                u.xp, u.level, u.balance, u.message_count, u.command_count, u.registered,
                (SELECT COUNT(*)::int + 1 FROM bot_users b
                 WHERE b.session_id = $1 AND b.xp > u.xp) AS rank,
                (SELECT COUNT(*)::int FROM bot_users b WHERE b.session_id = $1) AS total_users
             FROM bot_users u
             WHERE u.session_id = $1 AND u.jid = $2`,
            [sessionId, jid]
        );
        return row;
    }

    async countUsers(sessionId) {
        const row = await this.db.queryOne(
            'SELECT COUNT(*)::int AS count FROM bot_users WHERE session_id = $1',
            [sessionId]
        );
        return row?.count ?? 0;
    }

    async listRegisteredUsers(sessionId, limit = 500) {
        const { rows } = await this.db.query(
            `SELECT jid, display_name FROM bot_users
             WHERE session_id = $1 AND registered = TRUE
             ORDER BY last_seen_at DESC LIMIT $2`,
            [sessionId, limit]
        );
        return rows;
    }

    async incrementCommandCount(sessionId, jid) {
        await this.db.query(
            `INSERT INTO bot_users (session_id, jid, command_count)
             VALUES ($1, $2, 1)
             ON CONFLICT (session_id, jid) DO UPDATE SET
                 command_count = bot_users.command_count + 1,
                 last_seen_at = NOW()`,
            [sessionId, jid]
        );
    }

    // ---------------------------------------------------------------------
    // Settings
    // ---------------------------------------------------------------------

    async getSetting(sessionId, key, fallback = null) {
        const row = await this.db.queryOne(
            'SELECT value FROM bot_settings WHERE session_id = $1 AND key = $2',
            [sessionId, key]
        );
        return row ? row.value : fallback;
    }

    async setSetting(sessionId, key, value) {
        return this.db.queryOne(
            `INSERT INTO bot_settings (session_id, key, value, updated_at)
             VALUES ($1, $2, $3::jsonb, NOW())
             ON CONFLICT (session_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
             RETURNING *`,
            [sessionId, key, JSON.stringify(value)]
        );
    }

    async deleteSetting(sessionId, key) {
        const { rowCount } = await this.db.query(
            'DELETE FROM bot_settings WHERE session_id = $1 AND key = $2',
            [sessionId, key]
        );
        return rowCount ?? 0;
    }

    async listSettings(sessionId) {
        const { rows } = await this.db.query(
            'SELECT key, value, updated_at FROM bot_settings WHERE session_id = $1 ORDER BY key',
            [sessionId]
        );
        return rows;
    }

    async getOwners(sessionId) {
        const owners = await this.getSetting(sessionId, 'owners', []);
        return Array.isArray(owners) ? owners : [];
    }

    async setOwners(sessionId, owners) {
        return this.setSetting(sessionId, 'owners', [...new Set(owners)]);
    }

    async getPrefix(sessionId, defaultPrefix = '.') {
        const prefix = await this.getSetting(sessionId, 'prefix', defaultPrefix);
        return typeof prefix === 'string' && prefix.length > 0 ? prefix : defaultPrefix;
    }

    async setPrefix(sessionId, prefix) {
        return this.setSetting(sessionId, 'prefix', prefix);
    }

    async getDisabledCommands(sessionId) {
        const disabled = await this.getSetting(sessionId, 'disabled_commands', []);
        return Array.isArray(disabled) ? disabled : [];
    }

    async setDisabledCommands(sessionId, commands) {
        return this.setSetting(sessionId, 'disabled_commands', [...new Set(commands)]);
    }

    // ---------------------------------------------------------------------
    // Message events / deduplication
    // ---------------------------------------------------------------------

    /**
     * Insert a message event. Returns true only for the first insert of a
     * (session, message) pair — this is the authoritative deduplication gate.
     */
    async recordMessageEvent({
        sessionId,
        messageId,
        senderJid,
        chatJid,
        isGroup,
        messageType,
        hasMedia,
        isCommand,
        commandName = null,
        ttlSeconds
    }) {
        const row = await this.db.queryOne(
            `INSERT INTO message_events
                 (session_id, message_id, sender_jid, chat_jid, is_group, message_type,
                  has_media, is_command, command_name, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW() + make_interval(secs => $10))
             ON CONFLICT (session_id, message_id) DO NOTHING
             RETURNING id`,
            [
                sessionId,
                messageId,
                senderJid,
                chatJid,
                Boolean(isGroup),
                messageType,
                Boolean(hasMedia),
                Boolean(isCommand),
                commandName,
                ttlSeconds
            ]
        );
        return Boolean(row);
    }

    async markMessageCommand(sessionId, messageId, commandName) {
        await this.db.query(
            'UPDATE message_events SET is_command = TRUE, command_name = $3 WHERE session_id = $1 AND message_id = $2',
            [sessionId, messageId, commandName]
        );
    }

    async deleteExpiredMessageEvents() {
        const { rowCount } = await this.db.query('DELETE FROM message_events WHERE expires_at < NOW()');
        return rowCount ?? 0;
    }

    async countMessageEvents(sessionId, sinceHours = 24) {
        const row = await this.db.queryOne(
            `SELECT COUNT(*)::int AS count FROM message_events
             WHERE session_id = $1 AND created_at >= NOW() - make_interval(hours => $2)`,
            [sessionId, sinceHours]
        );
        return row?.count ?? 0;
    }

    // ---------------------------------------------------------------------
    // Command history
    // ---------------------------------------------------------------------

    async recordCommand({
        sessionId,
        commandName,
        senderJid,
        chatJid,
        isGroup,
        success,
        durationMs,
        errorCode = null
    }) {
        return this.db.queryOne(
            `INSERT INTO command_history
                 (session_id, command_name, sender_jid, chat_jid, is_group, success, duration_ms, error_code)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id, executed_at`,
            [
                sessionId,
                commandName,
                senderJid,
                chatJid,
                Boolean(isGroup),
                Boolean(success),
                Math.max(0, Math.round(durationMs)),
                errorCode
            ]
        );
    }

    async recentCommands(sessionId, limit = 10) {
        const { rows } = await this.db.query(
            `SELECT command_name, sender_jid, chat_jid, success, duration_ms, error_code, executed_at
             FROM command_history WHERE session_id = $1 ORDER BY executed_at DESC LIMIT $2`,
            [sessionId, limit]
        );
        return rows;
    }

    async commandStats(sessionId, sinceDays = 7) {
        const { rows } = await this.db.query(
            `SELECT command_name,
                    COUNT(*)::int AS executions,
                    COUNT(*) FILTER (WHERE success)::int AS successes,
                    COUNT(*) FILTER (WHERE NOT success)::int AS failures,
                    ROUND(AVG(duration_ms))::int AS avg_duration_ms
             FROM command_history
             WHERE session_id = $1 AND executed_at >= NOW() - make_interval(days => $2)
             GROUP BY command_name
             ORDER BY executions DESC`,
            [sessionId, sinceDays]
        );
        return rows;
    }

    async deleteOldCommandHistory(days) {
        const { rowCount } = await this.db.query(
            'DELETE FROM command_history WHERE executed_at < NOW() - make_interval(days => $1)',
            [days]
        );
        return rowCount ?? 0;
    }

    // ---------------------------------------------------------------------
    // Audit log
    // ---------------------------------------------------------------------

    async audit({ sessionId = null, actor, action, target = null, details = {} }) {
        return this.db.queryOne(
            `INSERT INTO bot_audit_log (session_id, actor, action, target, details)
             VALUES ($1, $2, $3, $4, $5::jsonb)
             RETURNING id, created_at`,
            [sessionId, actor, action, target, JSON.stringify(details ?? {})]
        );
    }

    async recentAudit(limit = 20) {
        const { rows } = await this.db.query(
            `SELECT id, session_id, actor, action, target, details, created_at
             FROM bot_audit_log ORDER BY created_at DESC LIMIT $1`,
            [limit]
        );
        return rows;
    }

    async deleteOldAuditLogs(days) {
        const { rowCount } = await this.db.query(
            'DELETE FROM bot_audit_log WHERE created_at < NOW() - make_interval(days => $1)',
            [days]
        );
        return rowCount ?? 0;
    }

    // ---------------------------------------------------------------------
    // Group settings
    // ---------------------------------------------------------------------

    async getGroupSettings(sessionId, groupJid) {
        return this.db.queryOne(
            'SELECT * FROM group_settings WHERE session_id = $1 AND group_jid = $2',
            [sessionId, groupJid]
        );
    }

    async upsertGroupSettings(sessionId, groupJid, patch = {}) {
        const allowed = [
            'subject',
            'welcome_enabled',
            'goodbye_enabled',
            'welcome_message',
            'goodbye_message',
            'antilink_enabled',
            'antispam_enabled',
            'antibadword_enabled',
            'bad_words',
            'muted'
        ];
        const fields = Object.entries(patch).filter(([key]) => allowed.includes(key));
        if (fields.length === 0) {
            return this.getGroupSettings(sessionId, groupJid);
        }
        const params = [sessionId, groupJid];
        const columns = ['session_id', 'group_jid'];
        const values = ['$1', '$2'];
        const assignments = [];
        fields.forEach(([key, value], index) => {
            const placeholder = `$${index + 3}`;
            params.push(key === 'bad_words' ? JSON.stringify(value) : value);
            columns.push(key);
            values.push(key === 'bad_words' ? `${placeholder}::jsonb` : placeholder);
            assignments.push(`${key} = EXCLUDED.${key}`);
        });
        return this.db.queryOne(
            `INSERT INTO group_settings (${columns.join(', ')})
             VALUES (${values.join(', ')})
             ON CONFLICT (session_id, group_jid) DO UPDATE SET ${assignments.join(', ')}, updated_at = NOW()
             RETURNING *`,
            params
        );
    }

    async setGroupFlag(sessionId, groupJid, flag, value) {
        return this.upsertGroupSettings(sessionId, groupJid, { [flag]: Boolean(value) });
    }

    async listGroupSettings(sessionId) {
        const { rows } = await this.db.query(
            'SELECT * FROM group_settings WHERE session_id = $1 ORDER BY group_jid',
            [sessionId]
        );
        return rows;
    }

    // ---------------------------------------------------------------------
    // Blocked and premium users
    // ---------------------------------------------------------------------

    async blockUser({ sessionId, jid, reason = null, blockedBy }) {
        return this.db.queryOne(
            `INSERT INTO blocked_users (session_id, jid, reason, blocked_by)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (session_id, jid) DO UPDATE SET reason = EXCLUDED.reason, blocked_by = EXCLUDED.blocked_by
             RETURNING *`,
            [sessionId, jid, reason, blockedBy]
        );
    }

    async unblockUser(sessionId, jid) {
        return this.db.queryOne(
            'DELETE FROM blocked_users WHERE session_id = $1 AND jid = $2 RETURNING jid',
            [sessionId, jid]
        );
    }

    async isBlocked(sessionId, jid) {
        const row = await this.db.queryOne(
            'SELECT 1 FROM blocked_users WHERE session_id = $1 AND jid = $2 LIMIT 1',
            [sessionId, jid]
        );
        return Boolean(row);
    }

    async listBlocked(sessionId) {
        const { rows } = await this.db.query(
            'SELECT jid, reason, blocked_by, created_at FROM blocked_users WHERE session_id = $1 ORDER BY created_at DESC',
            [sessionId]
        );
        return rows;
    }

    async grantPremium({ sessionId, jid, grantedBy, expiresAt = null }) {
        return this.db.queryOne(
            `INSERT INTO premium_users (session_id, jid, granted_by, expires_at)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (session_id, jid) DO UPDATE SET granted_by = EXCLUDED.granted_by, expires_at = EXCLUDED.expires_at
             RETURNING *`,
            [sessionId, jid, grantedBy, expiresAt]
        );
    }

    async revokePremium(sessionId, jid) {
        return this.db.queryOne(
            'DELETE FROM premium_users WHERE session_id = $1 AND jid = $2 RETURNING jid',
            [sessionId, jid]
        );
    }

    async isPremium(sessionId, jid) {
        const row = await this.db.queryOne(
            `SELECT 1 FROM premium_users
             WHERE session_id = $1 AND jid = $2
               AND (expires_at IS NULL OR expires_at > NOW())
             LIMIT 1`,
            [sessionId, jid]
        );
        return Boolean(row);
    }

    async listPremium(sessionId) {
        const { rows } = await this.db.query(
            `SELECT jid, granted_by, expires_at, created_at FROM premium_users
             WHERE session_id = $1 ORDER BY created_at DESC`,
            [sessionId]
        );
        return rows;
    }

    // ---------------------------------------------------------------------
    // Session statistics
    // ---------------------------------------------------------------------

    async incrementStatistics(sessionId, { messages = 0, commands = 0, failed = 0, reconnect = 0 } = {}) {
        return this.db.queryOne(
            `INSERT INTO session_statistics
                 (session_id, messages_processed, commands_executed, commands_failed,
                  reconnect_count, last_message_at, last_reconnect_at, started_at, updated_at)
             VALUES (
                 $1, $2::bigint, $3::bigint, $4::bigint, $5::bigint,
                 CASE WHEN $2::int > 0 THEN NOW() ELSE NULL END,
                 CASE WHEN $5::int > 0 THEN NOW() ELSE NULL END,
                 NOW(), NOW()
             )
             ON CONFLICT (session_id) DO UPDATE SET
                 messages_processed = session_statistics.messages_processed + EXCLUDED.messages_processed,
                 commands_executed = session_statistics.commands_executed + EXCLUDED.commands_executed,
                 commands_failed = session_statistics.commands_failed + EXCLUDED.commands_failed,
                 reconnect_count = session_statistics.reconnect_count + EXCLUDED.reconnect_count,
                 last_message_at = COALESCE(EXCLUDED.last_message_at, session_statistics.last_message_at),
                 last_reconnect_at = COALESCE(EXCLUDED.last_reconnect_at, session_statistics.last_reconnect_at),
                 updated_at = NOW()
             RETURNING *`,
            [sessionId, messages, commands, failed, reconnect]
        );
    }

    async getStatistics(sessionId) {
        return this.db.queryOne('SELECT * FROM session_statistics WHERE session_id = $1', [sessionId]);
    }

    async markStarted(sessionId) {
        await this.db.query(
            `INSERT INTO session_statistics (session_id, started_at, updated_at)
             VALUES ($1, NOW(), NOW())
             ON CONFLICT (session_id) DO UPDATE SET started_at = NOW(), updated_at = NOW()`,
            [sessionId]
        );
    }

    // ---------------------------------------------------------------------
    // Operational exports (used by backups; never include auth material)
    // ---------------------------------------------------------------------

    async listAllSettings() {
        const { rows } = await this.db.query(
            'SELECT session_id, key, value, updated_at FROM bot_settings ORDER BY session_id, key'
        );
        return rows;
    }

    async listAllUsers(limit = 100_000) {
        const { rows } = await this.db.query(
            `SELECT session_id, jid, phone, display_name, registered, xp, level, balance,
                    message_count, command_count, last_daily_at, first_seen_at, last_seen_at
             FROM bot_users ORDER BY session_id, jid LIMIT $1`,
            [limit]
        );
        return rows;
    }

    async listAllGroupSettings() {
        const { rows } = await this.db.query('SELECT * FROM group_settings ORDER BY session_id, group_jid');
        return rows;
    }

    async listAllBlocked() {
        const { rows } = await this.db.query(
            'SELECT session_id, jid, reason, blocked_by, created_at FROM blocked_users ORDER BY session_id, created_at'
        );
        return rows;
    }

    async listAllPremium() {
        const { rows } = await this.db.query(
            'SELECT session_id, jid, granted_by, expires_at, created_at FROM premium_users ORDER BY session_id, created_at'
        );
        return rows;
    }

    async listAllStatistics() {
        const { rows } = await this.db.query('SELECT * FROM session_statistics ORDER BY session_id');
        return rows;
    }

    async listRecentCommands(limit = 1_000) {
        const { rows } = await this.db.query(
            `SELECT session_id, command_name, sender_jid, chat_jid, is_group, success,
                    duration_ms, error_code, executed_at
             FROM command_history ORDER BY executed_at DESC LIMIT $1`,
            [limit]
        );
        return rows;
    }

    // ---------------------------------------------------------------------
    // Maintenance
    // ---------------------------------------------------------------------

    async runCleanup({ config, logger }) {
        const expiredMessages = await this.deleteExpiredMessageEvents();
        const oldCommands = await this.deleteOldCommandHistory(config.cleanup.commandHistoryRetentionDays);
        const oldAudit = await this.deleteOldAuditLogs(config.cleanup.auditLogRetentionDays);
        const summary = { expiredMessages, oldCommands, oldAudit };
        logger?.info(summary, 'Database cleanup completed');
        return summary;
    }

    // ---------------------------------------------------------------------
    // Live history (graphs)
    // ---------------------------------------------------------------------

    async addMetricSample({ seconds, connected, sessions, memoryMb, messages, commands }) {
        await this.db.query(
            `INSERT INTO metric_samples (seconds, connected, sessions, memory_mb, messages, commands)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [seconds, connected, sessions, memoryMb, messages, commands]
        );
        await this.db.query("DELETE FROM metric_samples WHERE at < NOW() - INTERVAL '8 days'");
    }

    async metricSamples(hours) {
        const { rows } = await this.db.query(
            'SELECT * FROM metric_samples WHERE at >= NOW() - make_interval(hours => $1) ORDER BY at',
            [hours]
        );
        return rows;
    }

    async analyze(table) {
        if (!/^[a-z_]+$/.test(table)) throw new Error('Invalid table name');
        await this.db.query(`VACUUM (ANALYZE) ${table}`);
    }
}
