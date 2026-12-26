import { maskJid } from '../../utils/jid.js';

export default {
    name: 'owner',
    aliases: ['creator', 'dev'],
    category: 'general',
    description: 'Show the configured bot owners.',
    usage: '.owner',
    cooldown: 5,
    async handler(ctx) {
        const owners = await ctx.getOwners();
        if (owners.length === 0) {
            return ctx.reply(
                'No owner is configured for this session.\n' +
                    'Set one with the owner command `setowner <jid>` (or OWNER_JIDS).'
            );
        }
        const lines = [`👑 *Owners* (${owners.length})`, ...owners.map((owner, index) => `${index + 1}. ${maskJid(owner)}`)];
        await ctx.reply(lines.join('\n'));
    }
};
