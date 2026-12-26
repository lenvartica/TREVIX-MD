import { parseToggle } from '../helpers.js';

export default {
    name: 'antibadword',
    aliases: ['filter', 'badword'],
    category: 'group',
    description: 'Manage the bad-word filter for this group.',
    usage: '.antibadword [on|off|add <word>|remove <word>|list]',
    permission: 'admin',
    groupOnly: true,
    cooldown: 5,
    async handler(ctx) {
        const settings = await ctx.db.getGroupSettings(ctx.sessionId, ctx.chatJid);
        const current = Array.isArray(settings?.bad_words) ? [...settings.bad_words] : [];
        const subcommand = (ctx.args[0] ?? '').toLowerCase();
        const rest = ctx.args.slice(1).join(' ').trim();

        if (subcommand === 'add') {
            const word = rest.toLowerCase();
            if (!word) return ctx.reply('Usage: `.antibadword add <word>`');
            if (current.includes(word)) return ctx.reply(`"${word}" is already filtered.`);
            current.push(word);
            await ctx.db.upsertGroupSettings(ctx.sessionId, ctx.chatJid, {
                bad_words: current,
                antibadword_enabled: true
            });
            ctx.manager.moderation?.invalidate(ctx.sessionId, ctx.chatJid);
            return ctx.reply(`✅ Added "${word}" to the filter (${current.length} word(s)).`);
        }

        if (subcommand === 'remove' || subcommand === 'delete') {
            const word = rest.toLowerCase();
            if (!word) return ctx.reply('Usage: `.antibadword remove <word>`');
            const next = current.filter((entry) => entry !== word);
            if (next.length === current.length) return ctx.reply(`"${word}" is not in the filter.`);
            await ctx.db.upsertGroupSettings(ctx.sessionId, ctx.chatJid, { bad_words: next });
            ctx.manager.moderation?.invalidate(ctx.sessionId, ctx.chatJid);
            return ctx.reply(`✅ Removed "${word}" from the filter.`);
        }

        if (subcommand === 'list') {
            if (current.length === 0) return ctx.reply('The bad-word filter is empty.');
            return ctx.reply(`🚫 *Filtered words*\n${current.map((word) => `• ${word}`).join('\n')}`);
        }

        const enabled = parseToggle(ctx, settings?.antibadword_enabled ?? false);
        await ctx.db.upsertGroupSettings(ctx.sessionId, ctx.chatJid, { antibadword_enabled: enabled });
        ctx.manager.moderation?.invalidate(ctx.sessionId, ctx.chatJid);
        await ctx.reply(
            `✅ Antibadword is now *${enabled ? 'enabled' : 'disabled'}*.\n` +
                (enabled
                    ? `${current.length} word(s) filtered. Use \`.antibadword add <word>\` to manage the list.`
                    : '')
        );
    }
};
