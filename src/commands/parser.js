/** Command parsing: prefix detection, mention stripping and argument splitting. */

import { parseArgs } from '../utils/text.js';

/**
 * Parse a command from message text.
 *
 * @param {{text: string, prefixes: string[], botJid?: string | null}} options
 * @returns {{prefix: string, name: string, args: string[], rawArgs: string, raw: string} | null}
 */
export function parseCommand({ text, prefixes, botJid = null }) {
    if (typeof text !== 'string' || text.length === 0) return null;
    const raw = text.trimStart();
    if (!raw) return null;

    let candidate = raw;
    // Allow "@bot .ping" style invocations in groups.
    const mention = raw.match(/^@(\d{5,15})\s+/);
    if (mention && botJid) {
        const mentionedUser = mention[1];
        const botUser = String(botJid).split('@')[0];
        if (mentionedUser === botUser) {
            candidate = raw.slice(mention[0].length);
        }
    }

    const sorted = [...new Set(prefixes.filter(Boolean))].sort((a, b) => b.length - a.length);
    for (const prefix of sorted) {
        if (!candidate.startsWith(prefix)) continue;
        const body = candidate.slice(prefix.length).trim();
        if (!body) return null;
        const firstSpace = body.search(/\s/);
        const name = (firstSpace === -1 ? body : body.slice(0, firstSpace)).toLowerCase();
        const rawArgs = firstSpace === -1 ? '' : body.slice(firstSpace + 1).trim();
        if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) return null;
        return {
            prefix,
            name,
            args: parseArgs(rawArgs),
            rawArgs,
            raw
        };
    }
    return null;
}

/** Normalise a command name for lookup (lowercase, trimmed). */
export function normalizeCommandName(name) {
    return String(name ?? '').trim().toLowerCase();
}
