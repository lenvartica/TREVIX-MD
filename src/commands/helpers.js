/** Shared helpers for group administration commands. */

import { parseTargets } from '../utils/jid.js';

/**
 * Resolve command targets from mentions, a quoted message sender and/or
 * phone numbers / JIDs typed as arguments.
 */
export function resolveTargets(ctx, { includeQuoted = true } = {}) {
    const targets = parseTargets(ctx.rawArgs, ctx.mentions);
    if (includeQuoted && ctx.parsed?.quotedParticipant) {
        targets.unshift(ctx.parsed.quotedParticipant);
    }
    return [...new Set(targets.filter((jid) => typeof jid === 'string' && jid.includes('@')))];
}

export async function ensureGroup(ctx) {
    if (!ctx.isGroup) throw new Error('This command only works inside a group.');
}

export async function ensureBotAdmin(ctx) {
    await ensureGroup(ctx);
    if (!(await ctx.isBotAdmin())) {
        throw new Error('I need to be a group administrator to perform that action.');
    }
}

export function parseToggle(ctx, current) {
    const value = (ctx.args[0] ?? '').toLowerCase();
    if (['on', 'enable', 'enabled', 'true', 'yes'].includes(value)) return true;
    if (['off', 'disable', 'disabled', 'false', 'no'].includes(value)) return false;
    return !current;
}
