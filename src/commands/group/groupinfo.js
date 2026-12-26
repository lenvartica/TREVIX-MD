import { maskJid } from '../../utils/jid.js';

export default {
    name: 'groupinfo',
    aliases: ['gi', 'group'],
    category: 'group',
    description: 'Show information about the current group.',
    usage: '.groupinfo',
    groupOnly: true,
    cooldown: 5,
    async handler(ctx) {
        const metadata = await ctx.getGroupMetadata();
        const settings = await ctx.db.getGroupSettings(ctx.sessionId, ctx.chatJid);
        const admins = metadata.participants.filter((participant) => participant.admin).length;
        const created = metadata.creation ? new Date(Number(metadata.creation) * 1000) : null;

        const lines = [
            `ℹ️ *Group Information*`,
            `• Subject: ${metadata.subject ?? '-'}`,
            `• Group JID: ${ctx.chatJid}`,
            `• Owner: ${metadata.owner ? maskJid(metadata.owner) : '-'}`,
            `• Participants: ${metadata.participants.length}`,
            `• Admins: ${admins}`,
            `• Created: ${created ? created.toISOString().slice(0, 10) : '-'}`,
            `• Description: ${metadata.desc ? metadata.desc.slice(0, 200) : '-'}`,
            '',
            `*Moderation*`,
            `• Welcome: ${settings?.welcome_enabled ? 'on' : 'off'}`,
            `• Goodbye: ${settings?.goodbye_enabled ? 'on' : 'off'}`,
            `• Antilink: ${settings?.antilink_enabled ? 'on' : 'off'}`,
            `• Antispam: ${settings?.antispam_enabled ? 'on' : 'off'}`,
            `• Antibadword: ${settings?.antibadword_enabled ? 'on' : 'off'}`
        ];
        await ctx.reply(lines.join('\n'));
    }
};
