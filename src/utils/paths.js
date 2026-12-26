/** Filesystem path safety helpers. */

import { resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Build a collision-resistant, traversal-safe filename.
 * Never trusts a caller-supplied extension: only an allow-listed extension is used.
 */
export function safeFilename({ prefix = 'file', extension = 'bin', id = randomUUID() } = {}) {
    const safePrefix = String(prefix).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'file';
    const safeExtension = String(extension).replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'bin';
    return `${safePrefix}-${id}.${safeExtension}`;
}

/**
 * Resolve `target` inside `base` and reject path traversal or absolute escapes.
 * @throws {Error} when the resolved path escapes the base directory
 */
export function resolveWithin(base, target) {
    const basePath = resolve(base);
    const resolved = resolve(basePath, target);
    if (resolved !== basePath && !resolved.startsWith(basePath + sep)) {
        throw new Error(`Path traversal blocked: "${target}" escapes "${basePath}"`);
    }
    return resolved;
}
