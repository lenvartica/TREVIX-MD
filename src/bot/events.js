/**
 * Socket event wiring.
 *
 * Every listener is registered through `attachSocketEvents` and removed by the
 * returned `detach()` so a reconnecting or stopping session never leaks
 * handlers onto a dead socket.
 */

import { isGroupJid } from '../utils/jid.js';

const MAX_WELCOME_PARTICIPANTS = 10;

export function attachSocketEvents({ session, socket, manager, logger, config, repository, metrics }) {
    const registrations = [];

    const register = (event, handler) => {
        socket.ev.on(event, handler);
        registrations.push([event, handler]);
    };

    const safe = (label, handler) => async (...args) => {
        try {
            await handler(...args);
        } catch (error) {
            logger.error({ err: error, sessionId: session.id, event: label }, 'Socket event handler failed');
            metrics?.increment('event.handler_failed', 1, { sessionId: session.id, event: label });
        }
    };

    register('connection.update', safe('connection.update', async (update) => {
        await manager.handleConnectionUpdate(session, update);
    }));

    register('creds.update', safe('creds.update', async (creds) => {
        if (!session.authStore) return;
        await session.authStore.saveCreds();
        if (creds?.me?.id && !session.phone) {
            session.phone = creds.me.id.split('@')[0];
            await repository.setSessionPhone(session.id, session.phone).catch(() => {});
        }
        metrics?.increment('auth.creds_saved', 1, { sessionId: session.id });
    }));

    register('messages.upsert', safe('messages.upsert', async (payload) => {
        if (!manager.messageHandler) {
            logger.warn({ sessionId: session.id }, 'Message handler not attached; dropping message batch');
            return;
        }
        await manager.messageHandler.handleUpsert({ session, ...payload });
    }));

    register('group-participants.update', safe('group-participants.update', async (update) => {
        await handleGroupParticipantsUpdate({ session, update, manager, repository, logger, metrics });
    }));

    const detach = () => {
        for (const [event, handler] of registrations) {
            try {
                socket.ev.off(event, handler);
            } catch {
                /* socket already torn down */
            }
        }
        registrations.length = 0;
    };

    return detach;
}

async function handleGroupParticipantsUpdate({ session, update, manager, repository, logger, metrics }) {
    const { id, participants, action } = update ?? {};
    if (!isGroupJid(id) || !Array.isArray(participants) || participants.length === 0) return;

    const settings = await repository.getGroupSettings(session.id, id);
    if (!settings) return;
    if (action === 'add' && !settings.welcome_enabled) return;
    if (action === 'remove' && !settings.goodbye_enabled) return;
    if (action !== 'add' && action !== 'remove') return;

    const metadata = await manager.getGroupMetadata(session, id).catch(() => null);
    const subject = metadata?.subject ?? settings.subject ?? 'the group';
    const targets = participants.slice(0, MAX_WELCOME_PARTICIPANTS);

    const template = action === 'add'
        ? settings.welcome_message ?? `👋 Welcome @user to *${subject}*!\n\nPlease read the group rules and enjoy your stay.`
        : settings.goodbye_message ?? `👋 Goodbye @user.\n\nWe hope to see you again in *${subject}*.`;

    const mentions = targets;
    let occurrence = 0;
    const text = template.replace(/@user/g, () => {
        const target = mentions[occurrence % mentions.length] ?? mentions[0];
        occurrence += 1;
        return `@${target.split('@')[0]}`;
    });

    try {
        await session.socket.sendMessage(id, { text, mentions });
        metrics?.increment('group.welcome', 1, { sessionId: session.id, action });
        logger.info({ sessionId: session.id, groupJid: id, action, count: targets.length }, 'Group participant notice sent');
    } catch (error) {
        logger.warn({ err: error, sessionId: session.id, groupJid: id, action }, 'Failed to send group participant notice');
    }
}
