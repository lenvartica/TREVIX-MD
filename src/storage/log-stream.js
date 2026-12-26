/**
 * Size-rotating, retention-limited JSON log stream for Pino.
 *
 * Pino writes newline-delimited JSON. When the active file exceeds
 * LOG_MAX_SIZE_MB it is closed and renamed with a timestamp; files older than
 * LOG_RETENTION_DAYS are deleted. Writes that arrive during a rotation are
 * buffered and flushed to the new file so no log line is lost.
 */

import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const ROTATED_PREFIX = 'trevix-';

function timestamp() {
    return new Date().toISOString().replace(/[:.]/g, '-');
}

export class RotatingFileStream {
    /**
     * @param {{dir: string, maxBytes: number, retentionDays: number, onError?: (error: Error) => void}} options
     */
    constructor({ dir, maxBytes, retentionDays, onError }) {
        this.dir = dir;
        this.maxBytes = Math.max(1, maxBytes);
        this.retentionDays = Math.max(1, retentionDays);
        this.onError = onError ?? (() => {});
        this.path = join(dir, 'trevix.json');
        this.stream = null;
        this.bytes = 0;
        this.rotating = false;
        this.pending = [];
        this.closed = false;
    }

    async init() {
        await mkdir(this.dir, { recursive: true });
        this._open();
        await this.prune();
    }

    _open() {
        this.stream = createWriteStream(this.path, { flags: 'a' });
        this.stream.on('error', (error) => this.onError(error));
        this.stream.on('open', async () => {
            try {
                const info = await stat(this.path);
                this.bytes = info.size;
            } catch {
                this.bytes = 0;
            }
        });
    }

    write(chunk) {
        if (this.closed) return false;
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        if (this.rotating) {
            this.pending.push(buffer);
            return true;
        }
        if (!this.stream) this._open();
        this.bytes += buffer.length;
        this.stream.write(buffer);
        if (this.bytes >= this.maxBytes) {
            this.rotate().catch((error) => this.onError(error));
        }
        return true;
    }

    async rotate() {
        if (this.rotating || this.closed) return;
        this.rotating = true;
        const previous = this.stream;
        try {
            if (previous) {
                await new Promise((resolve) => {
                    let settled = false;
                    const done = () => {
                        if (settled) return;
                        settled = true;
                        resolve();
                    };
                    previous.once('close', done);
                    previous.once('error', done);
                    previous.end(done);
                    setTimeout(done, 2_000).unref();
                });
            }
            await rename(this.path, join(this.dir, `${ROTATED_PREFIX}${timestamp()}.json`)).catch((error) => {
                if (error?.code !== 'ENOENT') throw error;
            });
            this.bytes = 0;
            this._open();
            const buffered = this.pending.splice(0, this.pending.length);
            for (const chunk of buffered) this.stream.write(chunk);
        } finally {
            this.rotating = false;
            await this.prune().catch((error) => this.onError(error));
        }
    }

    async prune() {
        const cutoff = Date.now() - this.retentionDays * 86_400_000;
        let entries = [];
        try {
            entries = await readdir(this.dir);
        } catch {
            return 0;
        }
        const stale = entries.filter((name) => name.startsWith(ROTATED_PREFIX) && name.endsWith('.json'));
        let removed = 0;
        await Promise.all(
            stale.map(async (name) => {
                const path = join(this.dir, name);
                try {
                    const info = await stat(path);
                    if (info.mtimeMs < cutoff) {
                        await unlink(path);
                        removed += 1;
                    }
                } catch {
                    /* file already removed */
                }
            })
        );
        return removed;
    }

    async close() {
        if (this.closed) return;
        this.closed = true;
        const stream = this.stream;
        this.stream = null;
        if (!stream) return;
        await new Promise((resolve) => {
            let settled = false;
            const done = () => {
                if (settled) return;
                settled = true;
                resolve();
            };
            stream.once('close', done);
            stream.once('error', done);
            stream.end(done);
            setTimeout(done, 2_000).unref();
        });
    }

    /** Read the active log file (used by diagnostics). */
    readStream() {
        return createReadStream(this.path, { encoding: 'utf8' });
    }
}
