import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));

export default {
    name: 'version',
    aliases: ['ver'],
    category: 'general',
    description: 'Show the application and dependency versions.',
    usage: '.version',
    cooldown: 5,
    async handler(ctx) {
        const lines = [
            `🏷️ *Version*`,
            `• App: ${pkg.name} ${pkg.version}`,
            `• Node: ${process.version}`,
            `• Baileys: ${pkg.dependencies?.['@whiskeysockets/baileys'] ?? 'unknown'}`,
            `• PostgreSQL driver: ${pkg.dependencies?.pg ?? 'unknown'}`,
            `• Logger: ${pkg.dependencies?.pino ?? 'unknown'}`,
            `• Sharp: ${pkg.dependencies?.sharp ?? 'unknown'}`
        ];
        await ctx.reply(lines.join('\n'));
    }
};
