import { buildUrl, fetchJson } from '../../services/http.js';

const CITY_TIMEZONES = new Map([
    ['nairobi', 'Africa/Nairobi'],
    ['mombasa', 'Africa/Nairobi'],
    ['kampala', 'Africa/Kampala'],
    ['dar es salaam', 'Africa/Dar_es_Salaam'],
    ['lagos', 'Africa/Lagos'],
    ['accra', 'Africa/Accra'],
    ['johannesburg', 'Africa/Johannesburg'],
    ['cape town', 'Africa/Johannesburg'],
    ['cairo', 'Africa/Cairo'],
    ['london', 'Europe/London'],
    ['paris', 'Europe/Paris'],
    ['berlin', 'Europe/Berlin'],
    ['dubai', 'Asia/Dubai'],
    ['mumbai', 'Asia/Kolkata'],
    ['delhi', 'Asia/Kolkata'],
    ['singapore', 'Asia/Singapore'],
    ['tokyo', 'Asia/Tokyo'],
    ['sydney', 'Australia/Sydney'],
    ['new york', 'America/New_York'],
    ['los angeles', 'America/Los_Angeles'],
    ['chicago', 'America/Chicago'],
    ['sao paulo', 'America/Sao_Paulo'],
    ['utc', 'UTC']
]);

const IANA_PATTERN = /^[A-Za-z]+\/[A-Za-z_]+$/;

export default {
    name: 'time',
    aliases: ['clock', 'datetime'],
    category: 'utility',
    description: 'Show the current time in a city or IANA time zone.',
    usage: '.time [Nairobi|Europe/London]',
    cooldown: 4,
    async handler(ctx) {
        if (!ctx.config.integrations.time) {
            return ctx.reply('Time lookups are disabled on this deployment (TIME_ENABLED=false).');
        }
        const query = ctx.rawArgs.trim();
        if (!query) {
            return ctx.reply(
                'Usage: `.time <city|IANA zone>`\n' +
                    `Examples: Nairobi, London, Europe/London, America/New_York.\n` +
                    `Cities: ${[...CITY_TIMEZONES.keys()].slice(0, 12).join(', ')}…`
            );
        }
        const zone = CITY_TIMEZONES.get(query.toLowerCase()) ?? (IANA_PATTERN.test(query) ? query : null);
        if (!zone) {
            return ctx.reply(
                `Unknown location "${query}". Use a city name or an IANA zone such as Europe/London.`
            );
        }
        try {
            const data = await fetchJson(buildUrl('https://timeapi.io/api/time/current/zone', { timeZone: zone }));
            await ctx.reply(
                `🕒 *Time — ${query}*\n` +
                    `• ${data.dayOfWeek}, ${data.date}\n` +
                    `• ${data.time} (${data.timeZone})\n` +
                    `• UTC offset: ${data.utcOffset}`
            );
        } catch (error) {
            await ctx.reply(`❌ Time service unavailable: ${error.message}`);
        }
    }
};
