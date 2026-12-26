import { maskJid, maskPhone } from '../../utils/jid.js';

export default {
    name: 'sessioninfo',
    aliases: ['session', 'sinfo'],
    category: 'owner',
    description: 'Show detailed information about a session.',
    usage: '.sessioninfo [sessionId]',
    permission: 'owner',
    cooldown: 5,
    async handler(ctx) {
        const id = ctx.args[0] ?? ctx.sessionId;
        const info = await ctx.manager.getSessionInfo(id);
        if (!info) return ctx.reply(`Session "${id}" does not exist.`);

        const lines = [
            `🔍 *Session ${id}*`,
            `• Label: ${info.session.label}`,
            `• Enabled: ${info.session.enabled ? 'yes' : 'no'}`,
            `• Status: ${info.runtime?.status ?? info.session.status}`,
            `• Auth method: ${info.session.auth_method}`,
            `• Phone: ${info.session.phone ? maskPhone(info.session.phone) : '-'}`,
            `• Account: ${info.runtime?.account ?? '-'}`,
            `• Last seen: ${info.session.last_seen_at ? new Date(info.session.last_seen_at).toISOString() : '-'}`,
            `• Last error: ${info.session.last_error ? info.session.last_error.slice(0, 200) : '-'}`,
            `• Reconnect attempts: ${info.runtime?.reconnect?.attempt ?? info.session.reconnect_attempts}`,
            `• Pending auth writes: ${info.runtime?.auth?.pending ?? 0}`,
            `• Signal keys stored: ${info.signalKeys}`,
            `• Messages processed: ${info.statistics?.messages_processed ?? 0}`,
            `• Commands executed: ${info.statistics?.commands_executed ?? 0}`,
            `• Commands failed: ${info.statistics?.commands_failed ?? 0}`,
            `• Worker instance: ${info.ownerInstance}`
        ];
        await ctx.reply(lines.join('\n'));
    }
};
