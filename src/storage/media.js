/**
 * Media storage manager.
 *
 * Media is only downloaded when a command explicitly requires it. Files are
 * content-addressed (SHA-256) so duplicate downloads reuse one file, validated
 * against a MIME allow-list and a maximum size, and expired by age.
 */

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MediaError } from '../utils/errors.js';
import { resolveWithin } from '../utils/paths.js';

const EXTENSION_BY_MIME = new Map([
    ['image/jpeg', 'jpg'],
    ['image/jpg', 'jpg'],
    ['image/png', 'png'],
    ['image/webp', 'webp'],
    ['image/gif', 'gif'],
    ['video/mp4', 'mp4'],
    ['audio/mpeg', 'mp3'],
    ['audio/ogg', 'ogg'],
    ['audio/mp4', 'm4a'],
    ['application/pdf', 'pdf'],
    ['text/plain', 'txt']
]);

export function extensionForMime(mime) {
    const key = String(mime ?? '').split(';')[0].trim().toLowerCase();
    return EXTENSION_BY_MIME.get(key) ?? null;
}

export class MediaManager {
    constructor({ config, logger, directory = null }) {
        this.config = config;
        this.logger = logger;
        this.directory = directory ?? config.paths.media;
        this.maxBytes = config.media.maxSizeMb * 1024 * 1024;
        this.allowedMime = new Set(config.media.allowedMime.map((mime) => mime.toLowerCase()));
    }

    async init() {
        await mkdir(this.directory, { recursive: true });
    }

    normalizeMime(mime) {
        return String(mime ?? '').split(';')[0].trim().toLowerCase();
    }

    validateMime(mime) {
        const normalized = this.normalizeMime(mime);
        if (!normalized) throw new MediaError('Missing MIME type');
        if (!this.allowedMime.has(normalized)) {
            throw new MediaError(`MIME type "${normalized}" is not allowed`);
        }
        return normalized;
    }

    validateSize(buffer) {
        if (!Buffer.isBuffer(buffer)) throw new MediaError('Media payload must be a Buffer');
        if (buffer.length === 0) throw new MediaError('Media payload is empty');
        if (buffer.length > this.maxBytes) {
            throw new MediaError(
                `Media is ${buffer.length} bytes, above the ${this.config.media.maxSizeMb} MB limit`
            );
        }
        return buffer;
    }

    /**
     * Persist a buffer and return its metadata. Identical content is stored once.
     */
    async saveBuffer(buffer, { mime, extension = null, prefix = 'media', metadata = {} } = {}) {
        const normalizedMime = this.validateMime(mime);
        this.validateSize(buffer);
        const resolvedExtension = extension ?? extensionForMime(normalizedMime);
        if (!resolvedExtension || !/^[a-z0-9]{1,10}$/.test(resolvedExtension)) {
            throw new MediaError(`Unsupported extension for MIME type "${normalizedMime}"`);
        }
        const hash = createHash('sha256').update(buffer).digest('hex');
        const filename = `${prefix}-${hash.slice(0, 32)}.${resolvedExtension}`;
        const path = resolveWithin(this.directory, filename);

        try {
            const info = await stat(path);
            return {
                path,
                filename,
                size: info.size,
                hash,
                mime: normalizedMime,
                duplicate: true,
                createdAt: info.mtime.toISOString(),
                ...metadata
            };
        } catch (error) {
            if (error?.code !== 'ENOENT') throw error;
        }

        await writeFile(path, buffer);
        const info = await stat(path);
        return {
            path,
            filename,
            size: info.size,
            hash,
            mime: normalizedMime,
            duplicate: false,
            createdAt: info.mtime.toISOString(),
            ...metadata
        };
    }

    async read(filename) {
        const path = resolveWithin(this.directory, filename);
        return readFile(path);
    }

    async remove(filename) {
        const path = resolveWithin(this.directory, filename);
        try {
            await unlink(path);
            return true;
        } catch (error) {
            if (error?.code === 'ENOENT') return false;
            throw error;
        }
    }

    /** Delete media older than maxAgeDays. Returns the number removed. */
    async cleanupExpired(maxAgeDays = this.config.media.maxAgeDays) {
        const cutoff = Date.now() - maxAgeDays * 86_400_000;
        let entries = [];
        try {
            entries = await readdir(this.directory, { withFileTypes: true });
        } catch (error) {
            if (error?.code === 'ENOENT') return 0;
            throw error;
        }
        let removed = 0;
        let bytesFreed = 0;
        await Promise.all(
            entries
                .filter((entry) => entry.isFile())
                .map(async (entry) => {
                    const path = join(this.directory, entry.name);
                    try {
                        const info = await stat(path);
                        if (info.mtimeMs < cutoff) {
                            await unlink(path);
                            removed += 1;
                            bytesFreed += info.size;
                        }
                    } catch {
                        /* file already removed */
                    }
                })
        );
        if (removed > 0) {
            this.logger.info({ removed, bytesFreed, maxAgeDays }, 'Expired media removed');
        }
        return { removed, bytesFreed };
    }

    async usage() {
        let entries = [];
        try {
            entries = await readdir(this.directory, { withFileTypes: true });
        } catch (error) {
            if (error?.code === 'ENOENT') return { files: 0, bytes: 0 };
            throw error;
        }
        let bytes = 0;
        let files = 0;
        for (const entry of entries) {
            if (!entry.isFile()) continue;
            try {
                const info = await stat(join(this.directory, entry.name));
                bytes += info.size;
                files += 1;
            } catch {
                /* ignore */
            }
        }
        return { files, bytes };
    }

    generateId() {
        return randomUUID();
    }
}
