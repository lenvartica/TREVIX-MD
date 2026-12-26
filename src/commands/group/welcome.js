import { parseToggle } from '../helpers.js';

export default {
    name: 'welcome',
    aliases: ['wel'],
    category: 'group',
    description: 'Enable/disable welcome messages, or set a custom message.',
    usage: '.welcome [on|off] [custom message]',
    permission: 'admin',
    groupOnly: true,
    cooldown: 5,
    async handler(ctx) {
        const settings = await ctx.db.getGroupSettings(ctx.sessionId, ctx.chatJid);
        const enabled = parseToggle(ctx, settings?.welcome_enabled ?? true);
        const tokens = ctx.rawArgs.split(/\s+/).filter(Boolean);
        const hasToggle = ['on', 'off', 'enable', 'disable', 'true', 'false', 'yes', 'no'].includes((tokens[0] ?? '').toLowerCase());
        const custom = hasToggle ? tokens.slice(1).join(' ') : ctx.rawArgs;
        const welcomeMessage = custom.length > 0 ? custom : settings?.welcome_message ?? null;

        await ctx.db.upsertGroupSettings(ctx.sessionId, ctx.chatJid, {
            welcome_enabled: enabled,
            welcome_message: welcomeMessage
        });
        await ctx.reply(
            `✅ Welcome messages are now *${enabled ? 'enabled' : 'disabled'}*.\n` +
                (welcomeMessage ? `Custom message: _${welcomeMessage}_` : 'Using the default message.')
        );
    }
};
