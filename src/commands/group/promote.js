import { ensureBotAdmin, resolveTargets } from '../helpers.js';

export default {
    name: 'promote',
    aliases: ['admin'],
    category: 'group',
    description: 'Promote mentioned users to group administrator.',
    usage: '.promote @user',
    permission: 'admin',
    groupOnly: true,
    cooldown: 5,
    async handler(ctx) {
        await ensureBotAdmin(ctx);
        const targets = resolveTargets(ctx);
        if (targets.length === 0) return ctx.reply('Mention a user: `.promote @user`');
        await ctx.sock.groupParticipantsUpdate(ctx.chatJid, targets, 'promote');
        await ctx.reply(`✅ Promoted ${targets.length} participant(s) to admin.`, { mentions: targets });
    }
};
