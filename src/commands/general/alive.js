import { formatUptime } from '../../utils/text.js';

export default {
    name: 'alive',
    aliases: ['status'],
    category: 'general',
    description: 'Show whether the bot is online and summarise its runtime.',
    usage: '.alive',
    cooldown: 5,
    async handler(ctx) {
        const sessions = await ctx.manager.listSessions().catch(() => []);
        const connected = sessions.filter((session) => session.runtime?.status === 'connected').length;
        const commands = ctx.manager.commandEngine?.registry?.stats().commands ?? 0;
        const memory = process.memoryUsage();

        const lines = [
            `╭─「 *${ctx.config.appName}* 」`,
            `│ Status: ✅ Online`,
            `│ Session: ${ctx.sessionId}`,
            `│ Uptime: ${formatUptime(process.uptime() * 1_000)}`,
            `│ Connected accounts: ${connected}/${sessions.length}`,
            `│ Commands loaded: ${commands}`,
            `│ Memory: ${(memory.rss / 1_048_576).toFixed(1)} MB`,
            `│ Version: ${ctx.config.version}`,
            `╰─「 _${ctx.config.tagline}_ 」`
        ];
        await ctx.reply(lines.join('\n'));
    }
};
