export default {
    name: 'setprefix',
    aliases: ['prefix'],
    category: 'owner',
    description: 'Change the command prefix for this session.',
    usage: '.setprefix <prefix>',
    permission: 'owner',
    cooldown: 10,
    async handler(ctx) {
        const prefix = ctx.args[0];
        if (!prefix || prefix.length > 3 || /\s/.test(prefix)) {
            return ctx.reply('Usage: `.setprefix <prefix>` — 1 to 3 characters, no spaces (e.g. `.`, `!`, `!!`).');
        }
        await ctx.db.setPrefix(ctx.sessionId, prefix);
        await ctx.reply(`✅ Command prefix for *${ctx.sessionId}* is now \`${prefix}\`.`);
    }
};
