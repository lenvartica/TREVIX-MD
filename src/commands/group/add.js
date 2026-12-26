import { normalizePhoneToJid } from '../../utils/jid.js';
import { ensureBotAdmin } from '../helpers.js';

export default {
    name: 'add',
    aliases: ['invite'],
    category: 'group',
    description: 'Add a phone number to the group.',
    usage: '.add 254712345678',
    permission: 'admin',
    groupOnly: true,
    cooldown: 5,
    async handler(ctx) {
        await ensureBotAdmin(ctx);
        const candidates = ctx.args.filter((arg) => /^\+?\d{6,15}$/.test(arg.replace(/[\s-]/g, '')));
        if (candidates.length === 0) {
            return ctx.reply(
                'Provide an international phone number, e.g. `.add 254712345678`.\n' +
                    'The user must allow being added to groups.'
            );
        }
        const targets = [];
        for (const candidate of candidates) {
            try {
                targets.push(normalizePhoneToJid(candidate));
            } catch (error) {
                await ctx.reply(`❌ ${error.message}`);
                return;
            }
        }
        await ctx.sock.groupParticipantsUpdate(ctx.chatJid, targets, 'add');
        await ctx.reply(`✅ Added ${targets.length} participant(s).`);
    }
};
