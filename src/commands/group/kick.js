import { maskJid } from '../../utils/jid.js';
import { ensureBotAdmin, resolveTargets } from '../helpers.js';

export default {
    name: 'kick',
    aliases: ['remove'],
    category: 'group',
    description: 'Remove mentioned users from the group.',
    usage: '.kick @user [@user2 ...]',
    permission: 'admin',
    groupOnly: true,
    cooldown: 5,
    async handler(ctx) {
        await ensureBotAdmin(ctx);
        const targets = resolveTargets(ctx);
        if (targets.length === 0) {
            return ctx.reply('Mention a user or reply to their message: `.kick @user`');
        }
        const botJid = ctx.sock.user?.id;
        const filtered = targets.filter((jid) => jid !== botJid);
        if (filtered.length === 0) return ctx.reply('I cannot remove myself.');
        await ctx.sock.groupParticipantsUpdate(ctx.chatJid, filtered, 'remove');
        await ctx.reply(`✅ Removed ${filtered.length} participant(s): ${filtered.map(maskJid).join(', ')}`);
    }
};
