/** Permission levels and checks. */

import { PermissionError } from '../utils/errors.js';

export const PERMISSION_LEVELS = {
    user: 0,
    admin: 1,
    owner: 2
};

export function resolvePermission(command) {
    return command?.permission ?? 'user';
}

/**
 * Enforce a command's permission level.
 * `ctx.isOwner` and `ctx.isGroupAdmin` are async because they may query
 * group metadata from WhatsApp.
 */
export async function checkPermission(command, ctx) {
    const required = resolvePermission(command);
    if (required === 'user') return true;

    if (required === 'admin') {
        if (!ctx.isGroup) {
            throw new PermissionError('This command can only be used inside a group.');
        }
        if (await ctx.isGroupAdmin()) return true;
        throw new PermissionError('Only group administrators can use this command.');
    }

    if (required === 'owner') {
        if (await ctx.isOwner()) return true;
        throw new PermissionError('Only the bot owner can use this command.');
    }

    throw new PermissionError(`Unknown permission level "${required}".`);
}

export function isOwnerJid(owners, jid) {
    return Array.isArray(owners) && owners.some((owner) => owner === jid);
}
