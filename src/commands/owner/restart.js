export default {
    name: 'restart',
    aliases: ['reload'],
    category: 'owner',
    description: 'Restart one session or every enabled session.',
    usage: '.restart [sessionId|all]',
    permission: 'owner',
    cooldown: 10,
    async handler(ctx) {
        const target = (ctx.args[0] ?? '').toLowerCase();

        if (!target || target === ctx.sessionId) {
            await ctx.reply(`🔄 Restarting session *${ctx.sessionId}*…`);
            await ctx.manager.restartSession(ctx.sessionId);
            return;
        }

        if (target === 'all') {
            const sessions = await ctx.manager.listSessions();
            await ctx.reply(`🔄 Restarting ${sessions.filter((session) => session.enabled).length} session(s)…`);
            for (const session of sessions) {
                if (!session.enabled) continue;
                try {
                    await ctx.manager.restartSession(session.id);
                } catch (error) {
                    ctx.logger.error({ err: error, sessionId: session.id }, 'Session restart failed');
                }
            }
            return;
        }

        const session = await ctx.manager.getSessionInfo(target);
        if (!session) return ctx.reply(`Session "${target}" does not exist.`);
        await ctx.reply(`🔄 Restarting session *${target}*…`);
        await ctx.manager.restartSession(target);
    }
};
