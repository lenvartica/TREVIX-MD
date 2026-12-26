import { readFileSync } from 'node:fs';
import { formatUptime } from '../../utils/text.js';

const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));

export default {
    name: 'botinfo',
    aliases: ['about', 'techinfo'],
    category: 'general',
    description: 'Show detailed technical information about the bot.',
    usage: '.botinfo',
    cooldown: 5,
    async handler(ctx) {
        const memory = process.memoryUsage();
        const registry = ctx.manager.commandEngine?.registry;
        const sessions = await ctx.manager.listSessions().catch(() => []);
        const authPending = sessions.reduce(
            (sum, session) => sum + (session.runtime?.auth?.pending ?? 0),
            0
        );

        const lines = [
            `🤖 *${pkg.name} ${pkg.version}*`,
            `_${pkg.description ?? ''}_`,
            '',
            `• Baileys: ${pkg.dependencies?.['@whiskeysockets/baileys'] ?? 'unknown'}`,
            `• Node: ${process.version}`,
            `• Platform: ${process.platform} ${process.arch}`,
            `• PID: ${process.pid}`,
            `• Uptime: ${formatUptime(process.uptime() * 1_000)}`,
            `• RSS: ${(memory.rss / 1_048_576).toFixed(1)} MB`,
            `• Heap: ${(memory.heapUsed / 1_048_576).toFixed(1)} / ${(memory.heapTotal / 1_048_576).toFixed(1)} MB`,
            `• Commands: ${registry?.stats().commands ?? 0}`,
            `• Sessions: ${sessions.length} (${sessions.filter((s) => s.runtime?.connected).length} connected)`,
            `• Pending auth writes: ${authPending}`
        ];
        await ctx.reply(lines.join('\n'));
    }
};
