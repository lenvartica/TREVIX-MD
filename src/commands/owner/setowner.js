import { maskJid, normalizePhoneToJid } from '../../utils/jid.js';

export default {
    name: 'setowner',
    aliases: ['addowner', 'owneradd'],
    category: 'owner',
    description: 'Add or remove bot owners for this session.',
    usage: '.setowner <jid|phone> [...] | .setowner remove <jid> [...] | .setowner list',
    permission: 'owner',
    cooldown: 10,
    async handler(ctx) {
        const owners = await ctx.db.getOwners(ctx.sessionId);
        const subcommand = (ctx.args[0] ?? '').toLowerCase();

        if (subcommand === 'list') {
            if (owners.length === 0) return ctx.reply('No owners configured.');
            return ctx.reply(`👑 *Owners*\n${owners.map((owner, index) => `${index + 1}. ${maskJid(owner)}`).join('\n')}`);
        }

        const remove = subcommand === 'remove';
        const candidates = remove ? ctx.args.slice(1) : ctx.args;
        if (candidates.length === 0) {
            return ctx.reply(
                'Usage:\n' +
                    '• `.setowner 254712345678` — add an owner\n' +
                    '• `.setowner remove 254712345678` — remove an owner\n' +
                    '• `.setowner list` — list owners'
            );
        }

        const jids = [];
        for (const candidate of candidates) {
            if (candidate.includes('@')) {
                jids.push(candidate);
                continue;
            }
            try {
                jids.push(normalizePhoneToJid(candidate));
            } catch (error) {
                return ctx.reply(`❌ ${error.message}`);
            }
        }

        const next = remove
            ? owners.filter((owner) => !jids.includes(owner))
            : [...new Set([...owners, ...jids])];

        if (remove && next.length === 0) {
            return ctx.reply('❌ Refusing to remove the last owner. Add another owner first.');
        }

        await ctx.db.setOwners(ctx.sessionId, next);
        await ctx.reply(
            `✅ ${remove ? 'Removed' : 'Added'} owner(s). Current owners (${next.length}):\n` +
                next.map((owner) => `• ${maskJid(owner)}`).join('\n')
        );
    }
};
