import { maskJid } from '../../utils/jid.js';

export default {
    name: 'profile',
    aliases: ['me', 'mystats'],
    category: 'general',
    description: 'Show your rank, level, balance and activity.',
    usage: '.profile',
    cooldown: 3,
    async handler(ctx) {
        let user = await ctx.db.userRank(ctx.sessionId, ctx.senderJid);
        if (!user) {
            await ctx.db.ensureUser(ctx.sessionId, ctx.senderJid);
            user = await ctx.db.userRank(ctx.sessionId, ctx.senderJid);
        }
        const lines = [
            `👤 *Profile*`,
            `• User: ${maskJid(ctx.senderJid)}`,
            `• Rank: #${user?.rank ?? 1} of ${user?.total_users ?? 1}`,
            `• Level: ${user?.level ?? 1}`,
            `• XP: ${user?.xp ?? 0}`,
            `• Balance: ${user?.balance ?? 0} coins`,
            `• Messages: ${user?.message_count ?? 0}`,
            `• Commands: ${user?.command_count ?? 0}`,
            `• Registered: ${user?.registered ? 'yes' : 'no'}`
        ];
        await ctx.reply(lines.join('\n'), { mentions: [ctx.senderJid] });
    }
};
