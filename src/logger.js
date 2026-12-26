/**
 * Structured logging for ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂.
 *
 * Pino writes newline-delimited JSON to stdout (Render log drain). Secrets are redacted at the
 * logger boundary so credentials, tokens and pairing codes never reach disk.
 */

import pino from 'pino';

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

const recent = [];
/** Last log lines, already redacted by pino, for the admin panel. Cleared on restart. */
export const recentLogs = () => [...recent];
const memory = {
    write(line) {
        recent.push(line.trim().slice(0, 1000));
        if (recent.length > 300) recent.shift();
    }
};

/**
 * @param {import('./config.js').loadConfig extends (...a: any[]) => infer R ? R : never} config
 * @param {{ destination?: NodeJS.WritableStream }} [options]
 */
export async function createLogger(config, { destination = process.stdout } = {}) {
    const streams = [
        { level: config.logs.level, stream: destination },
        { level: config.logs.level, stream: memory }
    ];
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
    return { logger };
}

export function createChildLogger(logger, bindings) {
    return logger.child(bindings);
}
