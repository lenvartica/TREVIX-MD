import { formatDuration } from '../../utils/text.js';

const DAILY_REWARD = 500;
const DAILY_COOLDOWN_SECONDS = 86_400;

export default {
    name: 'daily',
    aliases: ['claim', 'bonus'],
    category: 'user',
    description: 'Claim your daily coin reward.',
    usage: '.daily',
    cooldown: 5,
    async handler(ctx) {
        await ctx.db.ensureUser(ctx.sessionId, ctx.senderJid);
        const result = await ctx.db.claimDaily(ctx.sessionId, ctx.senderJid, DAILY_REWARD, DAILY_COOLDOWN_SECONDS);
        if (result.claimed) {
            await ctx.reply(
                `🎁 *Daily reward claimed!*\n` +
                    `• Reward: +${DAILY_REWARD} coins\n` +
                    `• New balance: ${result.user?.balance ?? 0} coins`
            );
            return;
        }
        const last = result.user?.last_daily_at ? new Date(result.user.last_daily_at).getTime() : 0;
        const remainingMs = Math.max(0, last + DAILY_COOLDOWN_SECONDS * 1_000 - Date.now());
        await ctx.reply(
            `⏳ You already claimed today's reward.\n` +
                `• Next claim in: ${formatDuration(remainingMs)}\n` +
                `• Balance: ${result.user?.balance ?? 0} coins`
        );
    }
};
