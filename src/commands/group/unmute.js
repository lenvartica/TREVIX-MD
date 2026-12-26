import { ensureBotAdmin } from '../helpers.js';

export default {
    name: 'unmute',
    aliases: ['open', 'unlock'],
    category: 'group',
    description: 'Allow all participants to send messages again.',
    usage: '.unmute',
    permission: 'admin',
    groupOnly: true,
    cooldown: 5,
    async handler(ctx) {
        await ensureBotAdmin(ctx);
        await ctx.sock.groupSettingUpdate(ctx.chatJid, 'not_announcement');
        await ctx.db.setGroupFlag(ctx.sessionId, ctx.chatJid, 'muted', false);
        await ctx.reply('🔊 Group unmuted — everyone can send messages.');
    }
};
