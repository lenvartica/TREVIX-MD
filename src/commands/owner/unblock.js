import { maskJid } from '../../utils/jid.js';
import { resolveTargets } from '../helpers.js';

export default {
    name: 'unblock',
    aliases: ['unban'],
    category: 'owner',
    description: 'Remove a user from this session blocklist.',
    usage: '.unblock @user',
    permission: 'owner',
    cooldown: 5,
    async handler(ctx) {
        const targets = resolveTargets(ctx);
        if (targets.length === 0) return ctx.reply('Mention a user or reply to their message: `.unblock @user`');
        let removed = 0;
        for (const jid of targets) {
            const result = await ctx.db.unblockUser(ctx.sessionId, jid);
            if (result) removed += 1;
            ctx.manager.messageHandler?.invalidateBlocked(ctx.sessionId, jid);
        }
        await ctx.reply(`✅ Unblocked ${removed} user(s): ${targets.map(maskJid).join(', ')}`);
    }
};
