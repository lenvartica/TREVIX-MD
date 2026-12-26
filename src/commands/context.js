/**
 * Command execution context.
 *
 * Gives every command a consistent, safe surface for replying, checking
 * permissions and reading session state. Commands never touch the database
 * pool or construct SQL themselves.
 */

import { isSameJid, jidUser } from '../utils/jid.js';
import { truncate } from '../utils/text.js';

export function participantMatches(participant, jid) {
    if (!participant || !jid) return false;
    const target = jidUser(jid);
    if (!target) return false;
    for (const value of Object.values(participant)) {
        if (typeof value === 'string' && value.includes('@') && jidUser(value) === target) return true;
    }
    return false;
}

export function isParticipantAdmin(participant) {
    if (!participant) return false;
    return Boolean(
        participant.admin === 'admin' ||
        participant.admin === 'superadmin' ||
        participant.isAdmin === true ||
        participant.isSuperAdmin === true
    );
}

/**
 * @param {{
 *   session: object,
 *   manager: object,
 *   parsed: object,
 *   command: object,
 *   args: string[],
 *   rawArgs: string,
 *   prefix: string,
 *   repository: import('../database/repository.js').Repository,
 *   logger: import('pino').Logger,
 *   config: import('../config.js').loadConfig extends (...a: any[]) => infer R ? R : never,
 *   metrics: object,
 *   storage: object
 * }} options
 */
export function createCommandContext(options) {
    const { session, manager, parsed, command, args, rawArgs, prefix, repository, logger, config, metrics, storage } = options;
    const sock = session.socket;
    const chatJid = parsed.chatJid;
    const maxLength = config.message.maxLength;

    const requireSocket = () => {
        if (!sock) throw new Error('WhatsApp connection is not available');
        return sock;
    };

    const reply = async (text, extra = {}) => {
        const client = requireSocket();
        return client.sendMessage(chatJid, { text: truncate(text, maxLength), ...extra }, { quoted: parsed.raw });
    };

    const replyWithMentions = async (text, mentions = []) => reply(text, { mentions });

    const sendImage = async (image, caption = '') => {
        const client = requireSocket();
        return client.sendMessage(chatJid, { image, caption: truncate(caption, maxLength) }, { quoted: parsed.raw });
    };

    const sendSticker = async (sticker) => {
        const client = requireSocket();
        return client.sendMessage(chatJid, { sticker }, { quoted: parsed.raw });
    };

    const sendDocument = async (document, { fileName = 'file', mimetype = 'application/octet-stream', caption = '' } = {}) => {
        const client = requireSocket();
        return client.sendMessage(chatJid, { document, fileName, mimetype, caption: truncate(caption, maxLength) }, { quoted: parsed.raw });
    };

    const react = async (emoji) => {
        const client = requireSocket();
        return client.sendMessage(chatJid, { react: { text: emoji, key: parsed.raw.key } });
    };

    const deleteMessage = async () => {
        const client = requireSocket();
        return client.sendMessage(chatJid, { delete: parsed.raw.key });
    };

    const getGroupMetadata = async () => {
        if (!parsed.isGroup) throw new Error('Not a group chat');
        return manager.getGroupMetadata(session, chatJid);
    };

    const getParticipant = async (jid) => {
        const metadata = await getGroupMetadata();
        return metadata?.participants?.find((participant) => participantMatches(participant, jid)) ?? null;
    };

    const isGroupAdmin = async () => {
        if (!parsed.isGroup) return false;
        try {
            const participant = await getParticipant(parsed.senderJid);
            return isParticipantAdmin(participant);
        } catch (error) {
            logger.warn({ err: error, sessionId: session.id, chatJid }, 'Failed to resolve group admin status');
            return false;
        }
    };

    const isBotAdmin = async () => {
        if (!parsed.isGroup) return false;
        const botJid = sock?.user?.id ?? null;
        const botLid = sock?.user?.lid ?? null;
        if (!botJid && !botLid) return false;
        try {
            const metadata = await getGroupMetadata();
            const participant =
                metadata?.participants?.find((entry) => participantMatches(entry, botJid)) ??
                metadata?.participants?.find((entry) => participantMatches(entry, botLid));
            return isParticipantAdmin(participant);
        } catch (error) {
            logger.warn({ err: error, sessionId: session.id }, 'Failed to resolve bot admin status');
            return false;
        }
    };

    const getOwners = async () => {
        const owners = await repository.getOwners(session.id);
        return [...new Set([...owners, ...(config.ownerJids ?? [])])];
    };

    const isOwner = async () => {
        const owners = await getOwners();
        return owners.some((owner) => isSameJid(owner, parsed.senderJid));
    };

    const isPremium = async () => repository.isPremium(session.id, parsed.senderJid);

    const getSettings = async (key, fallback = null) => repository.getSetting(session.id, key, fallback);

    const getUser = async () => repository.getUser(session.id, parsed.senderJid);

    const touchUser = async () => {
        await repository.touchUser({
            sessionId: session.id,
            jid: parsed.senderJid,
            displayName: parsed.pushName
        });
    };

    return {
        session,
        manager,
        sock,
        parsed,
        command,
        args,
        rawArgs,
        prefix,
        sessionId: session.id,
        senderJid: parsed.senderJid,
        chatJid,
        isGroup: parsed.isGroup,
        text: parsed.text,
        mentions: parsed.mentions,
        quotedMessage: parsed.quotedMessage,
        media: parsed.media,
        db: repository,
        logger,
        config,
        metrics,
        storage,
        reply,
        replyWithMentions,
        sendImage,
        sendSticker,
        sendDocument,
        react,
        deleteMessage,
        getGroupMetadata,
        getParticipant,
        isGroupAdmin,
        isBotAdmin,
        getOwners,
        isOwner,
        isPremium,
        getSettings,
        getUser,
        touchUser,
        mention: (jid) => `@${jidUser(jid)}`,
        requireGroup: () => {
            if (!parsed.isGroup) throw new Error('This command only works in groups.');
        }
    };
}
