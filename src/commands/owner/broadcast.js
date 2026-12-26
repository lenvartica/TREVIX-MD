import { sleep } from '../../utils/async.js';

const MAX_RECIPIENTS = 200;
const SEND_INTERVAL_MS = 800;

export default {
    name: 'broadcast',
    aliases: ['announce'],
    category: 'owner',
    description: 'Send a message to all registered users of this session.',
    usage: '.broadcast <message>',
    permission: 'owner',
    cooldown: 60,
    async handler(ctx) {
        const text = ctx.rawArgs.trim();
        if (!text) {
            return ctx.reply('Usage: `.broadcast <message>` — sent to registered users of this session.');
        }
        const users = await ctx.db.listRegisteredUsers(ctx.sessionId, MAX_RECIPIENTS);
        if (users.length === 0) return ctx.reply('No registered users to broadcast to.');

        await ctx.reply(`📢 Broadcasting to ${users.length} user(s)…`);
        let sent = 0;
        let failed = 0;
        for (const user of users) {
            try {
                await ctx.sock.sendMessage(user.jid, {
                    text: `📢 *Broadcast*\n\n${text}`
                });
                sent += 1;
            } catch (error) {
                failed += 1;
                ctx.logger.warn({ err: error, jid: user.jid }, 'Broadcast recipient failed');
            }
            await sleep(SEND_INTERVAL_MS);
        }
        await ctx.reply(`✅ Broadcast complete: ${sent} sent, ${failed} failed.`);
    }
};
