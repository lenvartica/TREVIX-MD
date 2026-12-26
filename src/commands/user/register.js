export default {
    name: 'register',
    aliases: ['reg', 'signup'],
    category: 'user',
    description: 'Register your profile to earn XP, coins and daily rewards.',
    usage: '.register',
    cooldown: 10,
    async handler(ctx) {
        const existing = await ctx.db.getUser(ctx.sessionId, ctx.senderJid);
        if (existing?.registered) {
            return ctx.reply('✅ You are already registered. Use `.profile` to view your stats.');
        }
        await ctx.db.setUserRegistered(ctx.sessionId, ctx.senderJid, true);
        if (!existing) {
            await ctx.db.addBalance(ctx.sessionId, ctx.senderJid, 100);
            await ctx.db.addXp(ctx.sessionId, ctx.senderJid, 10);
        }
        await ctx.reply(
            `🎉 *Welcome, ${ctx.mention(ctx.senderJid)}!*\n` +
                'Your profile is registered.\n' +
                '• Starting balance: 100 coins\n' +
                '• Earn XP by using commands\n' +
                '• Claim your daily reward with `.daily`'
        );
    }
};
