export default {
    name: 'help',
    aliases: ['commands'],
    category: 'general',
    description: 'Show help for a command or list command categories.',
    usage: '.help [command]',
    cooldown: 2,
    async handler(ctx) {
        const registry = ctx.manager.commandEngine?.registry;
        if (!registry) return ctx.reply('Command registry is not available.');

        const name = (ctx.args[0] ?? '').toLowerCase();
        if (!name) {
            const categories = registry.categories();
            const lines = [
                `*${ctx.config.appName} — Help*`,
                '',
                'Categories:',
                ...categories.map((category) => `• ${category} (${registry.list({ category }).length})`),
                '',
                `Usage: ${ctx.prefix}help <command>`
            ];
            return ctx.reply(lines.join('\n'));
        }

        const command = registry.get(name);
        if (!command) {
            return ctx.reply(`No command named "${name}". Try ${ctx.prefix}menu.`);
        }

        const lines = [
            `*${ctx.prefix}${command.name}*`,
            `Description: ${command.description}`,
            `Usage: ${command.usage}`,
            `Category: ${command.category}`,
            `Permission: ${command.permission}`,
            `Group only: ${command.groupOnly ? 'yes' : 'no'}`,
            `Cooldown: ${command.cooldown ?? ctx.config.message.defaultCooldownSeconds}s`
        ];
        if (command.aliases.length > 0) lines.push(`Aliases: ${command.aliases.join(', ')}`);
        await ctx.reply(lines.join('\n'));
    }
};
