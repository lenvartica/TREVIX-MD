import { maskJid } from '../../utils/jid.js';
import { resolveTargets } from '../helpers.js';

export default {
    name: 'block',
    aliases: ['ban'],
    category: 'owner',
    description: 'Block a user from using the bot on this session.',
    usage: '.block @user [reason]',
    permission: 'owner',
    cooldown: 5,
    async handler(ctx) {
        const targets = resolveTargets(ctx);
        if (targets.length === 0) return ctx.reply('Mention a user or reply to their message: `.block @user`');
        const reason = ctx.rawArgs.trim() || 'Blocked by owner';
        for (const jid of targets) {
            await ctx.db.blockUser({
                sessionId: ctx.sessionId,
                jid,
                reason,
                blockedBy: ctx.senderJid
            });
            ctx.manager.messageHandler?.invalidateBlocked(ctx.sessionId, jid);
        }
        await ctx.reply(`🚫 Blocked ${targets.length} user(s): ${targets.map(maskJid).join(', ')}`);
    }
};
