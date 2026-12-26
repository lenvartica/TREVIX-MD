export default {
    name: 'balance',
    aliases: ['bal', 'coins', 'wallet'],
    category: 'user',
    description: 'Show your coin balance.',
    usage: '.balance',
    cooldown: 3,
    async handler(ctx) {
        let user = await ctx.db.getUser(ctx.sessionId, ctx.senderJid);
        if (!user) {
            await ctx.db.ensureUser(ctx.sessionId, ctx.senderJid);
            user = await ctx.db.getUser(ctx.sessionId, ctx.senderJid);
        }
        await ctx.reply(
            `💰 *Balance*\n• ${user?.balance ?? 0} coins\n• Level ${user?.level ?? 1} (${user?.xp ?? 0} XP)`
        );
    }
};
