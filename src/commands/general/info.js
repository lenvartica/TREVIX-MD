import { formatBytes } from '../../utils/text.js';

export default {
    name: 'info',
    aliases: ['bot'],
    category: 'general',
    description: 'Show bot, database and storage information.',
    usage: '.info',
    cooldown: 5,
    async handler(ctx) {
        const [database, storage, sessions] = await Promise.all([
            ctx.manager.database.health().catch((error) => ({ ok: false, error: error.message })),
            ctx.storage.usage().catch(() => null),
            ctx.manager.listSessions().catch(() => [])
        ]);
        const registry = ctx.manager.commandEngine?.registry;
        const connected = sessions.filter((session) => session.runtime?.status === 'connected').length;

        const lines = [
            `ℹ️ *${ctx.config.appName} Information*`,
            `• Version: ${ctx.config.version}`,
            `• Node: ${process.version}`,
            `• Environment: ${ctx.config.nodeEnv}`,
            `• Sessions: ${connected}/${sessions.length} connected`,
            `• Commands: ${registry?.stats().commands ?? 0}`,
            `• Database: ${database.ok ? `online (${database.latencyMs}ms)` : 'unavailable'}`,
            `• DB pool: ${database.pool ? `${database.pool.idle}/${database.pool.total} idle` : 'unknown'}`
        ];
        if (storage) {
            lines.push(`• Media: ${storage.media.files} files, ${formatBytes(storage.media.bytes)}`);
            lines.push(`• Backups: ${storage.backups.count}, ${formatBytes(storage.backups.bytes)}`);
        }
        await ctx.reply(lines.join('\n'));
    }
};
