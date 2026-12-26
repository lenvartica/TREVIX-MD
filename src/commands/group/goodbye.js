import { parseToggle } from '../helpers.js';

export default {
    name: 'goodbye',
    aliases: ['bye', 'leave'],
    category: 'group',
    description: 'Enable/disable goodbye messages, or set a custom message.',
    usage: '.goodbye [on|off] [custom message]',
    permission: 'admin',
    groupOnly: true,
    cooldown: 5,
    async handler(ctx) {
        const settings = await ctx.db.getGroupSettings(ctx.sessionId, ctx.chatJid);
        const enabled = parseToggle(ctx, settings?.goodbye_enabled ?? true);
        const tokens = ctx.rawArgs.split(/\s+/).filter(Boolean);
        const hasToggle = ['on', 'off', 'enable', 'disable', 'true', 'false', 'yes', 'no'].includes((tokens[0] ?? '').toLowerCase());
        const custom = hasToggle ? tokens.slice(1).join(' ') : ctx.rawArgs;
        const goodbyeMessage = custom.length > 0 ? custom : settings?.goodbye_message ?? null;

        await ctx.db.upsertGroupSettings(ctx.sessionId, ctx.chatJid, {
            goodbye_enabled: enabled,
            goodbye_message: goodbyeMessage
        });
        await ctx.reply(
            `✅ Goodbye messages are now *${enabled ? 'enabled' : 'disabled'}*.\n` +
                (goodbyeMessage ? `Custom message: _${goodbyeMessage}_` : 'Using the default message.')
        );
    }
};
