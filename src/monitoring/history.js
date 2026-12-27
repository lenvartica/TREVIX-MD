/** Samples the bot's health for the graphs on the pair page and admin panel. */

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const activity = require('../../engine/lib/activity.js');

export const SAMPLE_MS = 5 * 60_000;

export function startHistory({ repository, logger, intervalMs = SAMPLE_MS }) {
    let last = Date.now();
    const sample = async () => {
        const now = Date.now();
        const seconds = Math.round((now - last) / 1000);
        last = now;
        const counts = activity.take();
        try {
            const rows = await repository.listSessions();
            await repository.addMetricSample({
                seconds,
                connected: rows.filter((row) => row.status === 'connected').length,
                sessions: rows.filter((row) => row.enabled).length,
                memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
                ...counts
            });
        } catch (error) {
            logger.warn({ err: error }, 'Could not save a history sample');
        }
    };
    const timer = setInterval(sample, intervalMs);
    timer.unref?.();
    const first = sample();
    return { first, sample, stop: () => clearInterval(timer) };
}

/** Groups samples into equal time slots, oldest first. Slots without samples are null. */
export function bucketSamples(samples, { hours, slotMinutes, now = Date.now() }) {
    const size = slotMinutes * 60_000;
    const count = Math.round((hours * 60) / slotMinutes);
    const start = (Math.floor(now / size) - count + 1) * size;
    const slots = Array.from({ length: count }, () => []);
    for (const row of samples) {
        const index = Math.floor((new Date(row.at).getTime() - start) / size);
        if (index >= 0 && index < count) slots[index].push(row);
    }
    return slots.map((rows, index) => {
        const at = start + index * size;
        if (!rows.length) return { at, data: null };
        const sum = (key) => rows.reduce((total, row) => total + row[key], 0);
        const seconds = sum('seconds');
        const perHour = (key) => (seconds ? Math.round((sum(key) * 3600) / seconds) : 0);
        return {
            at,
            data: {
                connected: rows.at(-1).connected,
                memoryMb: Math.round(sum('memory_mb') / rows.length),
                messages: perHour('messages'),
                commands: perHour('commands')
            }
        };
    });
}

/** Public 24 hour strip: only "up", "down" or "none" (before the first sample). */
export function uptimeStrip(samples, now = Date.now()) {
    const slots = bucketSamples(samples, { hours: 24, slotMinutes: 15, now });
    const first = slots.findIndex((slot) => slot.data);
    const strip = slots.map((slot, i) => (slot.data ? 'up' : first === -1 || i < first ? 'none' : 'down'));
    // The newest slot may not have its sample yet.
    const newest = samples.at(-1);
    if (newest && now - new Date(newest.at).getTime() < SAMPLE_MS * 1.5) strip[strip.length - 1] = 'up';
    return strip;
}
