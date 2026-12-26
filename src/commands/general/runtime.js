import { formatUptime } from '../../utils/text.js';
import { collectDiagnostics } from '../../monitoring/diagnostics.js';

export default {
    name: 'runtime',
    aliases: ['uptime'],
    category: 'general',
    description: 'Show process uptime, memory and CPU usage.',
    usage: '.runtime',
    cooldown: 5,
    async handler(ctx) {
        const diagnostics = collectDiagnostics({
            config: ctx.config,
            metrics: ctx.metrics,
            sessionManager: ctx.manager
        });
        const lines = [
            `⏱️ *Runtime*`,
            `• Uptime: ${formatUptime(diagnostics.uptimeMs)}`,
            `• Node: ${diagnostics.nodeVersion}`,
            `• PID: ${diagnostics.pid}`,
            `• RSS: ${diagnostics.memory.rssMb} MB / ${diagnostics.memory.limitMb} MB`,
            `• Heap used: ${diagnostics.memory.heapUsedMb} MB`,
            `• CPU user: ${diagnostics.cpu.userMs}ms`,
            `• CPU system: ${diagnostics.cpu.systemMs}ms`,
            `• Active sessions: ${diagnostics.sessions?.active ?? 0}`,
            `• Messages processed: ${diagnostics.metrics.messagesProcessed}`
        ];
        await ctx.reply(lines.join('\n'));
    }
};
