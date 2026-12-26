import { parseToggle } from '../helpers.js';

export default {
    name: 'antispam',
    aliases: ['nospam'],
    category: 'group',
    description: 'Delete repeated messages sent in a short window.',
    usage: '.antispam [on|off]',
    permission: 'admin',
    groupOnly: true,
    cooldown: 5,
    async handler(ctx) {
        const settings = await ctx.db.getGroupSettings(ctx.sessionId, ctx.chatJid);
        const enabled = parseToggle(ctx, settings?.antispam_enabled ?? false);
        await ctx.db.upsertGroupSettings(ctx.sessionId, ctx.chatJid, { antispam_enabled: enabled });
        ctx.manager.moderation?.invalidate(ctx.sessionId, ctx.chatJid);
        await ctx.reply(
            `✅ Antispam is now *${enabled ? 'enabled' : 'disabled'}*.\n` +
                (enabled ? 'More than 6 messages in 5 seconds will be removed (admins are exempt).' : '')
        );
    }
};
