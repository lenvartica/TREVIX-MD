export default {
    name: 'sessions',
    aliases: ['list', 'accounts'],
    category: 'owner',
    description: 'List all WhatsApp sessions and their runtime state.',
    usage: '.sessions',
    permission: 'owner',
    cooldown: 5,
    async handler(ctx) {
        const sessions = await ctx.manager.listSessions();
        if (sessions.length === 0) return ctx.reply('No sessions are registered.');
        const lines = [`📡 *Sessions (${sessions.length})*`, ''];
        for (const session of sessions) {
            const runtime = session.runtime;
            const account = runtime?.account && runtime.account !== '[unknown]' ? runtime.account : '-';
            lines.push(
                `• *${session.id}* ${session.enabled ? '' : '(disabled)'}\n` +
                    `  status: ${runtime?.status ?? session.status} | auth: ${session.auth_method} | ` +
                    `account: ${account} | reconnects: ${runtime?.reconnect?.attempt ?? session.reconnect_attempts}`
            );
        }
        await ctx.reply(lines.join('\n'));
    }
};
