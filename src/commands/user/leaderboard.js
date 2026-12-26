import { maskJid } from '../../utils/jid.js';

export default {
    name: 'leaderboard',
    aliases: ['top', 'lb'],
    category: 'user',
    description: 'Show the top users by XP for this session.',
    usage: '.leaderboard',
    cooldown: 5,
    async handler(ctx) {
        const rows = await ctx.db.leaderboard(ctx.sessionId, 10);
        if (rows.length === 0) {
            return ctx.reply('No ranked users yet. Use `.register` to start.');
        }
        const medals = ['🥇', '🥈', '🥉'];
        const mentions = [];
        const lines = ['🏆 *Leaderboard*', ''];
        rows.forEach((row, index) => {
            const medal = medals[index] ?? `${index + 1}.`;
            mentions.push(row.jid);
            lines.push(
                `${medal} ${maskJid(row.jid)} — Lv ${row.level}, ${row.xp} XP, ${row.message_count} msgs`
            );
        });
        await ctx.reply(lines.join('\n'), { mentions });
    }
};
