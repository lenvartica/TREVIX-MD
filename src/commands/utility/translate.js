import { buildUrl, fetchJson } from '../../services/http.js';

const LANG_PATTERN = /^[a-z]{2}(-[A-Za-z]{2})?$/;

export default {
    name: 'translate',
    aliases: ['tr'],
    category: 'utility',
    description: 'Translate English text into another language (MyMemory).',
    usage: '.translate [lang] <text>',
    cooldown: 4,
    async handler(ctx) {
        if (!ctx.config.integrations.translate) {
            return ctx.reply('Translation is disabled on this deployment (TRANSLATE_ENABLED=false).');
        }
        let target = 'en';
        let text = ctx.rawArgs.trim();
        if (ctx.args[0] && LANG_PATTERN.test(ctx.args[0])) {
            target = ctx.args[0];
            text = ctx.args.slice(1).join(' ').trim();
        }
        if (!text) return ctx.reply('Usage: `.translate es Hello world`');

        try {
            const url = buildUrl('https://api.mymemory.translated.net/get', {
                q: text.slice(0, 500),
                langpair: `en|${target}`
            });
            const data = await fetchJson(url);
            const translated = data?.responseData?.translatedText;
            if (!translated) throw new Error('No translation returned');
            await ctx.reply(`🌐 *${target.toUpperCase()}*\n${translated}`);
        } catch (error) {
            await ctx.reply(`❌ Translation service unavailable: ${error.message}`);
        }
    }
};
