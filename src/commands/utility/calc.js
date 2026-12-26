import { evaluateExpression } from '../../services/calculator.js';

export default {
    name: 'calc',
    aliases: ['math', 'calculate'],
    category: 'utility',
    description: 'Evaluate a safe arithmetic expression (+, -, *, /, %, ^).',
    usage: '.calc 2 + 2 * 3',
    cooldown: 3,
    async handler(ctx) {
        const expression = ctx.rawArgs.trim();
        if (!expression) return ctx.reply('Usage: `.calc 2 + 2 * 3`');
        try {
            const result = evaluateExpression(expression);
            const formatted = Number.isInteger(result)
                ? String(result)
                : Number(result.toFixed(6)).toString();
            await ctx.reply(`🧮 *${expression}* = ${formatted}`);
        } catch (error) {
            await ctx.reply(`❌ ${error.message}`);
        }
    }
};
