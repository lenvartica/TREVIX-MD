/**
 * Pure message normalisation.
 *
 * Converts a Baileys `WAMessage` into a stable, minimal shape consumed by the
 * message pipeline. No database or socket access happens here, which keeps the
 * parser fully unit-testable.
 */

import { getContentType, normalizeMessageContent } from '@whiskeysockets/baileys';
import { isGroupJid, isNewsletterJid, isStatusBroadcast, normalizeJid } from '../utils/jid.js';

/**
 * Extract the textual content of a message, including captions and
 * interactive responses.
 */
export function extractText(message) {
    const content = normalizeMessageContent(message);
    if (!content) return '';
    if (typeof content.conversation === 'string') return content.conversation;
    if (typeof content.extendedTextMessage?.text === 'string') return content.extendedTextMessage.text;
    if (typeof content.imageMessage?.caption === 'string') return content.imageMessage.caption;
    if (typeof content.videoMessage?.caption === 'string') return content.videoMessage.caption;
    if (typeof content.documentMessage?.caption === 'string') return content.documentMessage.caption;
    if (typeof content.stickerMessage !== 'undefined' && typeof content.stickerMessage === 'object') {
        return content.stickerMessage.caption ?? '';
    }
    if (typeof content.buttonResponseMessage?.selectedButtonId === 'string') {
        return content.buttonResponseMessage.selectedDisplayText ?? content.buttonResponseMessage.selectedButtonId;
    }
    if (typeof content.listResponseMessage?.title === 'string') {
        return content.listResponseMessage.title;
    }
    if (typeof content.templateButtonReplyMessage?.selectedDisplayText === 'string') {
        return content.templateButtonReplyMessage.selectedDisplayText;
    }
    if (typeof content.buttonsResponseMessage?.selectedButtonId === 'string') {
        return content.buttonsResponseMessage.selectedDisplayText ?? content.buttonsResponseMessage.selectedButtonId;
    }
    const nativeFlow = content.interactiveResponseMessage?.nativeFlowResponseMessage;
    if (typeof nativeFlow?.body === 'string') return nativeFlow.body;
    if (typeof nativeFlow?.paramsJson === 'string') return nativeFlow.paramsJson;
    return '';
}

/** Collect context info from any message type that can carry it. */
export function getContextInfo(message) {
    const content = normalizeMessageContent(message);
    if (!content) return null;
    return (
        content.extendedTextMessage?.contextInfo ??
        content.imageMessage?.contextInfo ??
        content.videoMessage?.contextInfo ??
        content.documentMessage?.contextInfo ??
        content.buttonsResponseMessage?.contextInfo ??
        content.listResponseMessage?.contextInfo ??
        content.buttonResponseMessage?.contextInfo ??
        content.templateButtonReplyMessage?.contextInfo ??
        null
    );
}

export function getQuotedMessage(message) {
    const context = getContextInfo(message);
    if (!context?.quotedMessage) return null;
    return normalizeMessageContent(context.quotedMessage);
}

export function getMentions(message) {
    const context = getContextInfo(message);
    const mentions = context?.mentionedJid;
    return Array.isArray(mentions) ? mentions : [];
}

/** Media descriptor for commands that download attachments. */
export function getMediaDescriptor(message) {
    const content = normalizeMessageContent(message);
    if (!content) return null;
    if (content.imageMessage) return { type: 'image', message: content.imageMessage, mimetype: content.imageMessage.mimetype ?? null };
    if (content.videoMessage) return { type: 'video', message: content.videoMessage, mimetype: content.videoMessage.mimetype ?? null };
    if (content.documentMessage) {
        return {
            type: 'document',
            message: content.documentMessage,
            mimetype: content.documentMessage.mimetype ?? null,
            fileName: content.documentMessage.fileName ?? null
        };
    }
    if (content.audioMessage) {
        return { type: 'audio', message: content.audioMessage, mimetype: content.audioMessage.mimetype ?? null };
    }
    if (content.stickerMessage) {
        return {
            type: 'sticker',
            message: content.stickerMessage,
            mimetype: content.stickerMessage.mimetype ?? null
        };
    }
    return null;
}

/**
 * Validate and normalise a Baileys message.
 * Returns `null` for messages that must never enter the pipeline.
 *
 * @param {import('@whiskeysockets/baileys').WAMessage} msg
 * @param {{sessionId: string, botJid?: string | null, ignoreOwn?: boolean}} [options]
 */
export function parseIncomingMessage(msg, options = {}) {
    const { sessionId, botJid = null, ignoreOwn = true } = options;

    if (!msg || typeof msg !== 'object') return null;
    const key = msg.key;
    if (!key || typeof key.id !== 'string' || typeof key.remoteJid !== 'string') return null;
    if (!key.remoteJid || key.remoteJid === 'status@broadcast') return null;
    if (isNewsletterJid(key.remoteJid)) return null;
    if (isStatusBroadcast(key.remoteJid)) return null;
    if (ignoreOwn && key.fromMe) return null;

    const content = normalizeMessageContent(msg.message);
    if (!content) return null;

    const messageType = getContentType(content) ?? 'unknown';
    const isGroup = isGroupJid(key.remoteJid);
    const senderJid = normalizeJid(key.participant ?? key.remoteJid);
    if (!senderJid || senderJid === botJid) return null;

    const media = getMediaDescriptor(content);
    const text = extractText(msg.message);

    return {
        sessionId,
        messageId: key.id,
        chatJid: key.remoteJid,
        senderJid,
        isGroup,
        isFromMe: Boolean(key.fromMe),
        messageType,
        text,
        mentions: getMentions(msg.message),
        quotedMessage: getQuotedMessage(msg.message),
        quotedId: getContextInfo(msg.message)?.stanzaId ?? null,
        quotedParticipant: getContextInfo(msg.message)?.participant ?? null,
        media,
        pushName: msg.pushName ?? null,
        timestamp: msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now(),
        raw: msg
    };
}
