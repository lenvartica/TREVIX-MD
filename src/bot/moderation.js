/**
 * Group moderation: antilink, antibadword and antispam.
 *
 * Moderation never deletes a message from an administrator and never throws:
 * a failure to delete (missing bot admin rights, revoked permission) is logged
 * and reported back to the pipeline without interrupting command processing.
 */

import { isGroupJid } from '../utils/jid.js';

const ANTISPAM_WINDOW_MS = 5_000;
const ANTISPAM_MAX_MESSAGES = 6;
const WARN_COOLDOWN_MS = 60_000;

const URL_PATTERN = /\b(?:https?:\/\/|www\.)\S+/i;

export class GroupModerator {
    constructor({ repository, logger }) {
        this.repository = repository;
        this.logger = logger;
        /** @type {Map<string, {count: number, windowStartedAt: number}>} */
        this.spamWindows = new Map();
        /** @type {Map<string, number>} */
        this.lastWarningAt = new Map();
        this.settingsCache = new Map();
    }

    invalidate(sessionId, groupJid) {
        this.settingsCache.delete(`${sessionId}:${groupJid}`);
    }

    async getSettings(sessionId, groupJid) {
        const cacheKey = `${sessionId}:${groupJid}`;
        const cached = this.settingsCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) return cached.value;
        const value = await this.repository.getGroupSettings(sessionId, groupJid);
        this.settingsCache.set(cacheKey, { value, expiresAt: Date.now() + 30_000 });
        return value;
    }

    async isSenderAdmin(session, parsed) {
        try {
            const metadata = await session.manager.getGroupMetadata(session, parsed.chatJid);
            const participant = metadata?.participants?.find(
                (entry) => entry.id === parsed.senderJid || entry.id?.split(':')[0] === parsed.senderJid?.split(':')[0]
            );
            return Boolean(participant && (participant.admin === 'admin' || participant.admin === 'superadmin'));
        } catch {
            return false;
        }
    }

    isSpam(sessionId, chatJid, senderJid) {
        const key = `${sessionId}:${chatJid}:${senderJid}`;
        const now = Date.now();
        const window = this.spamWindows.get(key);
        if (!window || now - window.windowStartedAt > ANTISPAM_WINDOW_MS) {
            this.spamWindows.set(key, { count: 1, windowStartedAt: now });
            return false;
        }
        window.count += 1;
        return window.count > ANTISPAM_MAX_MESSAGES;
    }

    matchesBadWord(text, badWords) {
        if (!Array.isArray(badWords) || badWords.length === 0) return null;
        const normalized = String(text ?? '').toLowerCase();
        for (const word of badWords) {
            const candidate = String(word ?? '').trim().toLowerCase();
            if (candidate.length < 2) continue;
            const pattern = new RegExp(`(^|[^a-z0-9])${candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i');
            if (pattern.test(normalized)) return candidate;
        }
        return null;
    }

    async deleteMessage(session, parsed, reason) {
        try {
            await session.socket.sendMessage(parsed.chatJid, { delete: parsed.raw.key });
            this.logger.info(
                { sessionId: session.id, chatJid: parsed.chatJid, senderJid: parsed.senderJid, reason },
                'Message deleted by moderation'
            );
            return true;
        } catch (error) {
            this.logger.warn(
                { err: error, sessionId: session.id, chatJid: parsed.chatJid, reason },
                'Failed to delete moderated message (bot may not be a group admin)'
            );
            return false;
        }
    }

    async warn(session, parsed, message) {
        const key = `${session.id}:${parsed.chatJid}:${parsed.senderJid}`;
        const last = this.lastWarningAt.get(key) ?? 0;
        if (Date.now() - last < WARN_COOLDOWN_MS) return;
        this.lastWarningAt.set(key, Date.now());
        try {
            await session.socket.sendMessage(parsed.chatJid, {
                text: message,
                mentions: [parsed.senderJid]
            });
        } catch (error) {
            this.logger.warn({ err: error, sessionId: session.id }, 'Failed to send moderation warning');
        }
    }

    /**
     * @returns {Promise<{action: 'none'|'deleted', reason?: string}>}
     */
    async inspect({ session, parsed }) {
        if (!parsed.isGroup || !isGroupJid(parsed.chatJid)) return { action: 'none' };
        const settings = await this.getSettings(session.id, parsed.chatJid);
        if (!settings) return { action: 'none' };

        const needsAdminCheck =
            settings.antilink_enabled || settings.antibadword_enabled || settings.antispam_enabled;
        if (needsAdminCheck && (await this.isSenderAdmin(session, parsed))) {
            return { action: 'none' };
        }

        if (settings.antilink_enabled && URL_PATTERN.test(parsed.text)) {
            const deleted = await this.deleteMessage(session, parsed, 'antilink');
            await this.warn(session, parsed, '⚠️ Links are not allowed in this group.');
            return { action: deleted ? 'deleted' : 'none', reason: 'antilink' };
        }

        const badWord = this.matchesBadWord(parsed.text, settings.bad_words);
        if (settings.antibadword_enabled && badWord) {
            const deleted = await this.deleteMessage(session, parsed, 'antibadword');
            await this.warn(session, parsed, '⚠️ That language is not allowed in this group.');
            return { action: deleted ? 'deleted' : 'none', reason: 'antibadword' };
        }

        if (settings.antispam_enabled && this.isSpam(session.id, parsed.chatJid, parsed.senderJid)) {
            const deleted = await this.deleteMessage(session, parsed, 'antispam');
            await this.warn(session, parsed, '⚠️ Please slow down — repeated messages are not allowed.');
            return { action: deleted ? 'deleted' : 'none', reason: 'antispam' };
        }

        return { action: 'none' };
    }
}
