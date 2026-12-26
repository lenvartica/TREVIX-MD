import { maskJid } from '../../utils/jid.js';

export default {
    name: 'rank',
    aliases: ['level'],
    category: 'user',
    description: 'Show your rank and level on this session.',
    usage: '.rank',
    cooldown: 3,
    async handler(ctx) {
        let user = await ctx.db.userRank(ctx.sessionId, ctx.senderJid);
        if (!user) {
            await ctx.db.ensureUser(ctx.sessionId, ctx.senderJid);
            user = await ctx.db.userRank(ctx.sessionId, ctx.senderJid);
        }
        const nextLevelXp = (user.level + 1) ** 2 * 100;
        const progress = Math.min(100, Math.round((user.xp / Math.max(1, nextLevelXp)) * 100));
        const lines = [
            `🏅 *Rank — ${maskJid(ctx.senderJid)}*`,
            `• Rank: #${user.rank} of ${user.total_users}`,
            `• Level: ${user.level}`,
            `• XP: ${user.xp}`,
            `• Next level: ${nextLevelXp} XP (${progress}%)`,
            `• Balance: ${user.balance} coins`
        ];
        await ctx.reply(lines.join('\n'));
    }
};
