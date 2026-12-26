/**
 * Structured logging for TREVIX XD.
 *
 * Pino writes newline-delimited JSON to stdout (Render log drain) and to a
 * size-rotating file under STORAGE_DIR/logs. Secrets are redacted at the
 * logger boundary so credentials, tokens and pairing codes never reach disk.
 */

import pino from 'pino';
import { RotatingFileStream } from './storage/log-stream.js';

const REDACT_PATHS = [
    'adminToken',
    'token',
    'password',
    'secret',
    'authorization',
    'req.headers.authorization',
    'creds',
    'keys',
    'pairingCode',
    'ciphertext',
    'creds_ciphertext',
    'value_ciphertext',
    'iv',
    'authTag',
    'auth_tag',
    'encryptionKey',
    '*.creds',
    '*.keys',
    '*.token',
    '*.password',
    '*.pairingCode',
    '*.ciphertext',
    '*.iv',
    '*.authTag'
];

/**
 * @param {import('./config.js').loadConfig extends (...a: any[]) => infer R ? R : never} config
 * @param {{ file?: boolean, destination?: NodeJS.WritableStream }} [options]
 */
export async function createLogger(config, { file = true, destination = process.stdout } = {}) {
    const streams = [{ level: config.logs.level, stream: destination }];
    let fileStream = null;

    if (file) {
        fileStream = new RotatingFileStream({
            dir: config.paths.logs,
            maxBytes: config.logs.maxSizeMb * 1024 * 1024,
            retentionDays: config.logs.retentionDays,
            onError: (error) => {
                // Never let logging failures take down the worker.
                // eslint-disable-next-line no-console
                console.error(`[trevix-logger] file sink error: ${error.message}`);
            }
        });
        await fileStream.init();
        streams.push({ level: config.logs.level, stream: fileStream });
    }

    const logger = pino(
        {
            level: config.logs.level,
            base: { app: config.appName, version: config.version, pid: process.pid },
            timestamp: pino.stdTimeFunctions.isoTime,
            redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
            formatters: {
                level: (label) => ({ level: label })
            },
            messageKey: 'msg'
        },
        pino.multistream(streams)
    );

    logger.info({ nodeEnv: config.nodeEnv, storageDir: config.storageDir }, 'Logger initialised');
    return { logger, fileStream };
}

export function createChildLogger(logger, bindings) {
    return logger.child(bindings);
}
