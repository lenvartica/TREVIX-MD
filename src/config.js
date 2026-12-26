/**
 * TREVIX XD — environment configuration.
 *
 * All runtime configuration is derived from environment variables and validated
 * before the worker starts. Invalid or missing security-critical values abort
 * startup instead of silently falling back to insecure defaults.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(MODULE_DIR, '..');

function readPackageVersion() {
    try {
        const pkg = JSON.parse(readFileSync(resolve(ROOT_DIR, 'package.json'), 'utf8'));
        return String(pkg.version ?? '0.0.0');
    } catch {
        return '0.0.0';
    }
}

export class ConfigError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ConfigError';
        this.code = 'E_CONFIG';
    }
}

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off']);

function asString(env, key, fallback = undefined) {
    const value = env[key];
    if (value === undefined || value === null || String(value).trim() === '') {
        return fallback;
    }
    return String(value).trim();
}

function asBool(env, key, fallback) {
    const raw = asString(env, key);
    if (raw === undefined) return fallback;
    const normalized = raw.toLowerCase();
    if (TRUE_VALUES.has(normalized)) return true;
    if (FALSE_VALUES.has(normalized)) return false;
    throw new ConfigError(`${key} must be a boolean (true/false), received "${raw}"`);
}

function asInt(env, key, { fallback, min = -Infinity, max = Infinity }) {
    const raw = asString(env, key);
    if (raw === undefined) return fallback;
    if (!/^-?\d+$/.test(raw)) {
        throw new ConfigError(`${key} must be an integer, received "${raw}"`);
    }
    const value = Number.parseInt(raw, 10);
    if (value < min || value > max) {
        throw new ConfigError(`${key} must be between ${min} and ${max}, received ${value}`);
    }
    return value;
}

function asFloat(env, key, { fallback, min = -Infinity, max = Infinity }) {
    const raw = asString(env, key);
    if (raw === undefined) return fallback;
    const value = Number.parseFloat(raw);
    if (!Number.isFinite(value) || value < min || value > max) {
        throw new ConfigError(`${key} must be a number between ${min} and ${max}, received "${raw}"`);
    }
    return value;
}

function parseEncryptionKey(raw, keyName) {
    const value = String(raw ?? '').trim();
    if (/^[0-9a-fA-F]{64}$/.test(value)) {
        return Buffer.from(value, 'hex');
    }
    if (/^[A-Za-z0-9+/]{43}=$/.test(value)) {
        const decoded = Buffer.from(value, 'base64');
        if (decoded.length === 32) return decoded;
    }
    throw new ConfigError(
        `${keyName} must be a 32-byte key encoded as 64 hex characters or 44 base64 characters`
    );
}

function parseOwnerJids(raw) {
    if (!raw) return [];
    const jids = [];
    for (const part of String(raw).split(',')) {
        const candidate = part.trim();
        if (!candidate) continue;
        if (/^\d{6,15}@s\.whatsapp\.net$/.test(candidate)) {
            jids.push(candidate);
        } else if (/^\d{6,15}$/.test(candidate)) {
            jids.push(`${candidate}@s.whatsapp.net`);
        } else {
            throw new ConfigError(
                `OWNER_JIDS contains an invalid entry "${candidate}" (expected digits or digits@s.whatsapp.net)`
            );
        }
    }
    return [...new Set(jids)];
}

function parseSsl(rawUrl, rawSsl, nodeEnv) {
    if (rawSsl === undefined) {
        const looksRemote = /render\.com|amazonaws\.com|aiven\.io|supabase\.co|neon\.tech/i.test(rawUrl ?? '');
        return nodeEnv === 'production' || looksRemote
            ? { rejectUnauthorized: false }
            : false;
    }
    const normalized = String(rawSsl).toLowerCase();
    if (TRUE_VALUES.has(normalized)) return { rejectUnauthorized: false };
    if (FALSE_VALUES.has(normalized)) return false;
    throw new ConfigError(`DATABASE_SSL must be true or false, received "${rawSsl}"`);
}

/**
 * Build a fully validated, immutable configuration object.
 * @param {Record<string, string | undefined>} [env]
 */
export function loadConfig(env = process.env) {
    const errors = [];

    const capture = (fn, fallback) => {
        try {
            return fn();
        } catch (error) {
            if (error instanceof ConfigError) {
                errors.push(error.message);
                return fallback;
            }
            throw error;
        }
    };

    const nodeEnv = capture(
        () => {
            const value = asString(env, 'NODE_ENV', 'development');
            if (!['development', 'test', 'production'].includes(value)) {
                throw new ConfigError(`NODE_ENV must be development, test or production, received "${value}"`);
            }
            return value;
        },
        'development'
    );

    const databaseUrl = capture(() => {
        const value = asString(env, 'DATABASE_URL');
        if (!value) throw new ConfigError('DATABASE_URL is required');
        if (!/^postgres(ql)?:\/\//i.test(value)) {
            throw new ConfigError('DATABASE_URL must start with postgres:// or postgresql://');
        }
        return value;
    }, undefined);

    const adminToken = capture(() => {
        const value = asString(env, 'ADMIN_TOKEN');
        if (!value) throw new ConfigError('ADMIN_TOKEN is required');
        if (value.length < 16) throw new ConfigError('ADMIN_TOKEN must be at least 16 characters');
        if (/^(change[-_ ]?me|password|admin|secret|letmein)/i.test(value)) {
            throw new ConfigError('ADMIN_TOKEN is a well-known placeholder; generate a random token');
        }
        return value;
    }, undefined);

    const encryptionKey = capture(() => {
        const value = asString(env, 'AUTH_ENCRYPTION_KEY');
        if (!value) {
            throw new ConfigError(
                'AUTH_ENCRYPTION_KEY is required (generate with: openssl rand -hex 32)'
            );
        }
        return parseEncryptionKey(value, 'AUTH_ENCRYPTION_KEY');
    }, randomBytes(32));

    const storageDir = capture(
        () => resolve(ROOT_DIR, asString(env, 'STORAGE_DIR', './storage')),
        resolve(ROOT_DIR, './storage')
    );

    const config = {
        nodeEnv,
        isProduction: nodeEnv === 'production',
        isTest: nodeEnv === 'test',
        appName: asString(env, 'APP_NAME', 'TREVIX XD'),
        tagline: 'Intelligent Automation. Unlimited Possibilities.',
        version: readPackageVersion(),
        database: {
            url: databaseUrl,
            ssl: parseSsl(databaseUrl, asString(env, 'DATABASE_SSL'), nodeEnv),
            poolMax: asInt(env, 'DB_POOL_MAX', { fallback: 10, min: 1, max: 50 }),
            idleTimeoutMs: asInt(env, 'DB_IDLE_TIMEOUT_MS', { fallback: 30_000, min: 1_000, max: 300_000 }),
            connectionTimeoutMs: asInt(env, 'DB_CONNECTION_TIMEOUT_MS', { fallback: 15_000, min: 1_000, max: 120_000 }),
            statementTimeoutMs: asInt(env, 'DB_STATEMENT_TIMEOUT_MS', { fallback: 30_000, min: 1_000, max: 600_000 })
        },
        adminToken,
        auth: {
            encryptionKey,
            keyVersion: 1,
            batchWindowMs: asInt(env, 'AUTH_BATCH_WINDOW_MS', { fallback: 250, min: 0, max: 10_000 }),
            maxBatchSize: asInt(env, 'AUTH_MAX_BATCH_SIZE', { fallback: 100, min: 1, max: 5_000 })
        },
        maxActiveSessions: asInt(env, 'MAX_ACTIVE_SESSIONS', { fallback: 5, min: 1, max: 100 }),
        autoStartSessions: asBool(env, 'AUTO_START_SESSIONS', true),
        defaultPrefix: asString(env, 'DEFAULT_PREFIX', '.'),
        ownerJids: capture(() => parseOwnerJids(asString(env, 'OWNER_JIDS')), []),
        message: {
            dedupeTtlSeconds: asInt(env, 'MESSAGE_DEDUPE_TTL_SECONDS', { fallback: 86_400, min: 60, max: 2_592_000 }),
            maxLength: asInt(env, 'MAX_MESSAGE_LENGTH', { fallback: 4_096, min: 256, max: 65_536 }),
            defaultCooldownSeconds: asInt(env, 'DEFAULT_COOLDOWN_SECONDS', { fallback: 2, min: 0, max: 600 })
        },
        media: {
            maxAgeDays: asInt(env, 'MEDIA_MAX_AGE_DAYS', { fallback: 3, min: 1, max: 365 }),
            maxSizeMb: asInt(env, 'MEDIA_MAX_SIZE_MB', { fallback: 25, min: 1, max: 500 }),
            allowedMime: asString(
                env,
                'MEDIA_ALLOWED_MIME',
                'image/jpeg,image/png,image/webp,image/gif,video/mp4,audio/mpeg,audio/ogg,audio/mp4,application/pdf,text/plain'
            )
                .split(',')
                .map((entry) => entry.trim().toLowerCase())
                .filter(Boolean)
        },
        logs: {
            level: asString(env, 'LOG_LEVEL', 'info'),
            retentionDays: asInt(env, 'LOG_RETENTION_DAYS', { fallback: 14, min: 1, max: 365 }),
            maxSizeMb: asInt(env, 'LOG_MAX_SIZE_MB', { fallback: 20, min: 1, max: 512 })
        },
        backup: {
            enabled: asBool(env, 'BACKUP_ENABLED', true),
            retentionCount: asInt(env, 'BACKUP_RETENTION_COUNT', { fallback: 7, min: 1, max: 365 }),
            intervalHours: asInt(env, 'BACKUP_INTERVAL_HOURS', { fallback: 24, min: 1, max: 720 })
        },
        cleanup: {
            intervalHours: asInt(env, 'CLEANUP_INTERVAL_HOURS', { fallback: 6, min: 1, max: 720 }),
            commandHistoryRetentionDays: asInt(env, 'COMMAND_HISTORY_RETENTION_DAYS', { fallback: 30, min: 1, max: 3_650 }),
            auditLogRetentionDays: asInt(env, 'AUDIT_LOG_RETENTION_DAYS', { fallback: 180, min: 1, max: 3_650 })
        },
        reconnect: {
            baseDelayMs: asInt(env, 'RECONNECT_BASE_DELAY_MS', { fallback: 2_000, min: 250, max: 300_000 }),
            maxDelayMs: asInt(env, 'RECONNECT_MAX_DELAY_MS', { fallback: 300_000, min: 1_000, max: 3_600_000 }),
            jitterRatio: asFloat(env, 'RECONNECT_JITTER_RATIO', { fallback: 0.2, min: 0, max: 0.9 }),
            maxAttempts: asInt(env, 'RECONNECT_MAX_ATTEMPTS', { fallback: 12, min: 1, max: 1_000 })
        },
        rateLimit: {
            max: asInt(env, 'RATE_LIMIT_MAX', { fallback: 15, min: 1, max: 1_000 }),
            windowMs: asInt(env, 'RATE_LIMIT_WINDOW_MS', { fallback: 10_000, min: 1_000, max: 3_600_000 })
        },
        storageDir,
        paths: {
            media: resolve(storageDir, 'media'),
            logs: resolve(storageDir, 'logs'),
            backups: resolve(storageDir, 'backups'),
            tmp: resolve(storageDir, 'tmp')
        },
        integrations: {
            translate: asBool(env, 'TRANSLATE_ENABLED', true),
            weather: asBool(env, 'WEATHER_ENABLED', true),
            shortlink: asBool(env, 'SHORTLINK_ENABLED', true),
            define: asBool(env, 'DEFINE_ENABLED', true),
            time: asBool(env, 'TIME_ENABLED', true)
        },
        memoryLimitMb: asInt(env, 'MEMORY_LIMIT_MB', { fallback: 512, min: 128, max: 16_384 }),
        healthCheckIntervalMinutes: asInt(env, 'HEALTH_CHECK_INTERVAL_MINUTES', { fallback: 5, min: 1, max: 1_440 })
    };

    if (errors.length > 0) {
        throw new ConfigError(`Invalid configuration:\n - ${errors.join('\n - ')}`);
    }

    return Object.freeze(config);
}

let cachedConfig;
export function getConfig() {
    if (!cachedConfig) cachedConfig = loadConfig();
    return cachedConfig;
}

export const config = getConfig();
