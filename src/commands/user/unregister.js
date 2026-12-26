export default {
    name: 'unregister',
    aliases: ['unreg'],
    category: 'user',
    description: 'Remove your registration (statistics are kept).',
    usage: '.unregister',
    cooldown: 10,
    async handler(ctx) {
        const existing = await ctx.db.getUser(ctx.sessionId, ctx.senderJid);
        if (!existing?.registered) {
            return ctx.reply('You are not registered. Use `.register` to create a profile.');
        }
        await ctx.db.setUserRegistered(ctx.sessionId, ctx.senderJid, false);
        await ctx.reply('✅ You have been unregistered. Your historical statistics are retained.');
    }
};
