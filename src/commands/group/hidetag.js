export default {
    name: 'hidetag',
    aliases: ['hmt', 'invisibletag'],
    category: 'group',
    description: 'Send a message that mentions everyone without visible names.',
    usage: '.hidetag [message]',
    permission: 'admin',
    groupOnly: true,
    cooldown: 15,
    async handler(ctx) {
        const metadata = await ctx.getGroupMetadata();
        const mentions = metadata.participants.map((participant) => participant.id);
        if (mentions.length === 0) return ctx.reply('No participants found.');
        const text = ctx.rawArgs.length > 0 ? ctx.rawArgs : ' ';
        await ctx.sock.sendMessage(ctx.chatJid, { text, mentions });
    }
};
