import { buildUrl, fetchJson } from '../../services/http.js';

const WEATHER_CODES = new Map([
    [0, 'Clear sky'],
    [1, 'Mainly clear'],
    [2, 'Partly cloudy'],
    [3, 'Overcast'],
    [45, 'Fog'],
    [48, 'Rime fog'],
    [51, 'Light drizzle'],
    [53, 'Moderate drizzle'],
    [55, 'Dense drizzle'],
    [61, 'Slight rain'],
    [63, 'Moderate rain'],
    [65, 'Heavy rain'],
    [71, 'Slight snow'],
    [73, 'Moderate snow'],
    [75, 'Heavy snow'],
    [80, 'Rain showers'],
    [81, 'Moderate showers'],
    [82, 'Violent showers'],
    [95, 'Thunderstorm'],
    [96, 'Thunderstorm with hail'],
    [99, 'Severe thunderstorm']
]);

export default {
    name: 'weather',
    aliases: ['forecast'],
    category: 'utility',
    description: 'Show current weather for a city (Open-Meteo).',
    usage: '.weather Nairobi',
    cooldown: 5,
    async handler(ctx) {
        if (!ctx.config.integrations.weather) {
            return ctx.reply('Weather is disabled on this deployment (WEATHER_ENABLED=false).');
        }
        const city = ctx.rawArgs.trim();
        if (!city) return ctx.reply('Usage: `.weather Nairobi`');

        try {
            const geo = await fetchJson(
                buildUrl('https://geocoding-api.open-meteo.com/v1/search', {
                    name: city,
                    count: 1,
                    language: 'en',
                    format: 'json'
                })
            );
            const place = geo?.results?.[0];
            if (!place) throw new Error(`City "${city}" not found`);

            const forecast = await fetchJson(
                buildUrl('https://api.open-meteo.com/v1/forecast', {
                    latitude: place.latitude,
                    longitude: place.longitude,
                    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m',
                    daily: 'temperature_2m_max,temperature_2m_min',
                    timezone: 'auto',
                    forecast_days: 1
                })
            );
            const current = forecast?.current;
            const daily = forecast?.daily;
            if (!current) throw new Error('No forecast data returned');

            const condition = WEATHER_CODES.get(current.weather_code) ?? `Code ${current.weather_code}`;
            const lines = [
                `🌤️ *Weather — ${place.name}, ${place.country ?? ''}*`,
                `• Condition: ${condition}`,
                `• Temperature: ${current.temperature_2m}°C (feels like ${current.apparent_temperature}°C)`,
                `• Humidity: ${current.relative_humidity_2m}%`,
                `• Wind: ${current.wind_speed_10m} km/h`
            ];
            if (daily?.temperature_2m_max?.[0] !== undefined) {
                lines.push(`• Today: ${daily.temperature_2m_min[0]}°C – ${daily.temperature_2m_max[0]}°C`);
            }
            await ctx.reply(lines.join('\n'));
        } catch (error) {
            await ctx.reply(`❌ Weather service unavailable: ${error.message}`);
        }
    }
};
