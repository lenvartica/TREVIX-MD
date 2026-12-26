export default {
    name: 'tagall',
    aliases: ['mentionall', 'everyone'],
    category: 'group',
    description: 'Mention every group participant.',
    usage: '.tagall [message]',
    permission: 'admin',
    groupOnly: true,
    cooldown: 15,
    async handler(ctx) {
        const metadata = await ctx.getGroupMetadata();
        const mentions = metadata.participants.map((participant) => participant.id);
        if (mentions.length === 0) return ctx.reply('No participants found.');
        const text = ctx.rawArgs || '📢 Attention everyone!';
        await ctx.sock.sendMessage(ctx.chatJid, { text, mentions });
    }
};
