export default {
    name: 'maintenance',
    aliases: ['cleanup', 'maint'],
    category: 'owner',
    description: 'Run retention cleanup, media expiry and backup rotation.',
    usage: '.maintenance',
    permission: 'owner',
    cooldown: 30,
    async handler(ctx) {
        await ctx.reply('🧹 Running maintenance…');
        try {
            const summary = await ctx.storage.maintenance({ reason: 'owner-command' });
            await ctx.reply(
                `✅ *Maintenance complete*\n` +
                    `• Duration: ${summary.durationMs}ms\n` +
                    `• Expired messages: ${summary.database.expiredMessages}\n` +
                    `• Old command rows: ${summary.database.oldCommands}\n` +
                    `• Old audit rows: ${summary.database.oldAudit}\n` +
                    `• Media files removed: ${summary.media.removed}\n` +
                    `• Log files removed: ${summary.logsRemoved}\n` +
                    `• Backups rotated: ${summary.backupsRemoved}`
            );
        } catch (error) {
            await ctx.reply(`❌ Maintenance failed: ${error.message}`);
        }
    }
};
