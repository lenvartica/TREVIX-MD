export default {
    name: 'shutdown',
    aliases: ['stopbot', 'poweroff'],
    category: 'owner',
    description: 'Gracefully stop the worker process.',
    usage: '.shutdown',
    permission: 'owner',
    cooldown: 30,
    async handler(ctx) {
        await ctx.reply(
            '🛑 *Shutting down ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂*\n' +
                'The worker will exit after flushing authentication state.\n' +
                'Restart it from the Render dashboard.'
        );
        const timer = setTimeout(() => {
            ctx.manager
                .shutdown({ reason: 'owner-command' })
                .catch(() => process.exit(1));
        }, 1_500);
        timer.unref?.();
    }
};
