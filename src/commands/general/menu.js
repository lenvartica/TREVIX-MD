import { titleCase } from '../../utils/text.js';

export default {
    name: 'menu',
    aliases: ['start'],
    category: 'general',
    description: 'Show the command menu, optionally filtered by category.',
    usage: '.menu [category]',
    cooldown: 3,
    async handler(ctx) {
        const registry = ctx.manager.commandEngine?.registry;
        if (!registry) return ctx.reply('Command registry is not available.');

        const filter = (ctx.args[0] ?? '').toLowerCase();
        const categories = registry.categories().filter((category) => !filter || category === filter);
        if (categories.length === 0) {
            return ctx.reply(
                `Unknown category "${filter}".\nAvailable: ${registry.categories().join(', ')}`
            );
        }

        const lines = [
            `╭─「 *${ctx.config.appName}* 」`,
            `│ _${ctx.config.tagline}_`,
            `│ Session: ${ctx.sessionId}`,
            `│ Prefix: ${ctx.prefix}`,
            `╰─「 *MENU* 」`
        ];

        for (const category of categories) {
            const commands = registry.list({ category });
            lines.push('', `*${titleCase(category).toUpperCase()}* (${commands.length})`);
            for (const command of commands) {
                const aliases = command.aliases.length > 0 ? ` _(${command.aliases.join(', ')})_` : '';
                lines.push(`│ ${ctx.prefix}${command.name}${aliases}`);
            }
        }

        lines.push('', `Type ${ctx.prefix}help <command> for usage details.`);
        await ctx.reply(lines.join('\n'));
    }
};
