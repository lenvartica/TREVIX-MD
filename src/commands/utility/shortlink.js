import { buildUrl, fetchJson } from '../../services/http.js';

export default {
    name: 'shortlink',
    aliases: ['short', 'shorten'],
    category: 'utility',
    description: 'Shorten a URL using is.gd.',
    usage: '.shortlink https://example.com/very/long/url',
    cooldown: 5,
    async handler(ctx) {
        if (!ctx.config.integrations.shortlink) {
            return ctx.reply('URL shortening is disabled on this deployment (SHORTLINK_ENABLED=false).');
        }
        const url = ctx.args[0];
        if (!url || !/^https?:\/\/\S+$/i.test(url)) {
            return ctx.reply('Provide a valid http(s) URL: `.shortlink https://example.com`');
        }
        try {
            const endpoint = buildUrl('https://is.gd/create.php', { format: 'json', url });
            const data = await fetchJson(endpoint);
            if (!data?.shortUrl) throw new Error(data?.error ?? 'No short URL returned');
            await ctx.reply(`🔗 ${data.shortUrl}`);
        } catch (error) {
            await ctx.reply(`❌ Shortening service unavailable: ${error.message}`);
        }
    }
};
