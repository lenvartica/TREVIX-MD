import { ensureBotAdmin } from '../helpers.js';

export default {
    name: 'mute',
    aliases: ['close', 'lock'],
    category: 'group',
    description: 'Restrict the group to admins only (announcement mode).',
    usage: '.mute',
    permission: 'admin',
    groupOnly: true,
    cooldown: 5,
    async handler(ctx) {
        await ensureBotAdmin(ctx);
        await ctx.sock.groupSettingUpdate(ctx.chatJid, 'announcement');
        await ctx.db.setGroupFlag(ctx.sessionId, ctx.chatJid, 'muted', true);
        await ctx.reply('🔇 Group muted — only administrators can send messages.');
    }
};
