import { formatUptime } from '../../utils/text.js';

export default {
    name: 'stats',
    aliases: ['metrics', 'botstats'],
    category: 'owner',
    description: 'Show worker metrics, sessions and database health.',
    usage: '.stats',
    permission: 'owner',
    cooldown: 5,
    async handler(ctx) {
        const summary = ctx.metrics.summary();
        const sessions = await ctx.manager.listSessions();
        const database = await ctx.manager.database.health();
        const memory = process.memoryUsage();

        const lines = [
            `📊 *꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ Stats*`,
            `• Uptime: ${formatUptime(process.uptime() * 1_000)}`,
            `• Sessions: ${ctx.manager.activeCount} active / ${sessions.length} registered`,
            `• Connected: ${sessions.filter((session) => session.runtime?.status === 'connected').length}`,
            `• Messages processed: ${summary.messagesProcessed}`,
            `• Duplicates skipped: ${summary.messagesDuplicate}`,
            `• Commands executed: ${summary.commandsExecuted}`,
            `• Command failures: ${summary.commandFailures}`,
            `• Rate limited: ${summary.rateLimited}`,
            `• Reconnects scheduled: ${summary.reconnectScheduled}`,
            `• Moderation deletions: ${summary.moderationDeleted}`,
            `• RSS: ${(memory.rss / 1_048_576).toFixed(1)} MB / ${ctx.config.memoryLimitMb} MB`,
            `• Database: ${database.ok ? `ok (${database.latencyMs}ms)` : 'down'}`,
            `• DB pool: ${database.pool ? `${database.pool.idle} idle / ${database.pool.total} total` : 'unknown'}`
        ];
        await ctx.reply(lines.join('\n'));
    }
};
