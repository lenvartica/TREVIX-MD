import { ensureBotAdmin, resolveTargets } from '../helpers.js';

export default {
    name: 'demote',
    aliases: ['unadmin'],
    category: 'group',
    description: 'Demote mentioned group administrators.',
    usage: '.demote @user',
    permission: 'admin',
    groupOnly: true,
    cooldown: 5,
    async handler(ctx) {
        await ensureBotAdmin(ctx);
        const targets = resolveTargets(ctx);
        if (targets.length === 0) return ctx.reply('Mention an admin: `.demote @user`');
        await ctx.sock.groupParticipantsUpdate(ctx.chatJid, targets, 'demote');
        await ctx.reply(`✅ Demoted ${targets.length} participant(s).`, { mentions: targets });
    }
};
