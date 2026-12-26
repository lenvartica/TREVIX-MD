import { parseToggle } from '../helpers.js';

export default {
    name: 'antilink',
    aliases: ['nolink'],
    category: 'group',
    description: 'Delete messages containing links.',
    usage: '.antilink [on|off]',
    permission: 'admin',
    groupOnly: true,
    cooldown: 5,
    async handler(ctx) {
        const settings = await ctx.db.getGroupSettings(ctx.sessionId, ctx.chatJid);
        const enabled = parseToggle(ctx, settings?.antilink_enabled ?? false);
        await ctx.db.upsertGroupSettings(ctx.sessionId, ctx.chatJid, { antilink_enabled: enabled });
        ctx.manager.moderation?.invalidate(ctx.sessionId, ctx.chatJid);
        await ctx.reply(
            `✅ Antilink is now *${enabled ? 'enabled' : 'disabled'}*.\n` +
                (enabled ? 'Messages containing links will be deleted (admins are exempt).' : '')
        );
    }
};
