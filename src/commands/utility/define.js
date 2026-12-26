import { fetchJson } from '../../services/http.js';

export default {
    name: 'define',
    aliases: ['dictionary', 'meaning'],
    category: 'utility',
    description: 'Look up the English definition of a word.',
    usage: '.define serendipity',
    cooldown: 4,
    async handler(ctx) {
        if (!ctx.config.integrations.define) {
            return ctx.reply('Dictionary lookups are disabled on this deployment (DEFINE_ENABLED=false).');
        }
        const word = ctx.args[0];
        if (!word || !/^[a-zA-Z][a-zA-Z'-]{0,40}$/.test(word)) {
            return ctx.reply('Usage: `.define <english word>`');
        }
        try {
            const data = await fetchJson(
                `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`
            );
            const entry = Array.isArray(data) ? data[0] : null;
            const meaning = entry?.meanings?.[0];
            const definition = meaning?.definitions?.[0];
            if (!definition) throw new Error('No definition found');

            const lines = [
                `📖 *${entry.word ?? word}*`,
                entry.phonetic ? `• Phonetic: ${entry.phonetic}` : null,
                meaning.partOfSpeech ? `• Part of speech: ${meaning.partOfSpeech}` : null,
                `• Definition: ${definition.definition}`,
                definition.example ? `• Example: _${definition.example}_` : null
            ].filter(Boolean);
            await ctx.reply(lines.join('\n'));
        } catch (error) {
            await ctx.reply(`❌ Dictionary service unavailable: ${error.message}`);
        }
    }
};
