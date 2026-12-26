export default {
    name: 'ping',
    aliases: ['pong'],
    category: 'general',
    description: 'Measure the round-trip latency between the bot and WhatsApp.',
    usage: '.ping',
    cooldown: 2,
    async handler(ctx) {
        const startedAt = Date.now();
        const sent = await ctx.sock.sendMessage(
            ctx.chatJid,
            { text: '🏓 Pinging…' },
            { quoted: ctx.parsed.raw }
        );
        const latency = Date.now() - startedAt;
        await ctx.sock.sendMessage(ctx.chatJid, {
            text: `🏓 *Pong!*\n• Latency: ${latency}ms\n• Session: ${ctx.sessionId}`,
            edit: sent?.key
        });
    }
};
