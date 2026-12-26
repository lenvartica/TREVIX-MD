import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, ConfigError } from '../src/config.js';

const baseEnv = () => ({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/trevix',
    ADMIN_TOKEN: 'this-is-a-valid-token',
    AUTH_ENCRYPTION_KEY: 'a'.repeat(64),
    DATABASE_SSL: 'false'
});

test('valid configuration is parsed and frozen', () => {
    const config = loadConfig(baseEnv());
    assert.equal(config.appName, '꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂');
    assert.equal(config.maxActiveSessions, 5);
    assert.equal(config.database.poolMax, 10);
    assert.equal(config.auth.encryptionKey.length, 32);
    assert.equal(Object.isFrozen(config), true);
});

test('missing DATABASE_URL is rejected', () => {
    assert.throws(() => loadConfig({ ...baseEnv(), DATABASE_URL: '' }), /DATABASE_URL is required/);
});

test('invalid encryption key lengths are rejected', () => {
    assert.throws(() => loadConfig({ ...baseEnv(), AUTH_ENCRYPTION_KEY: 'abcd' }), /32-byte key/);
    assert.throws(
        () => loadConfig({ ...baseEnv(), AUTH_ENCRYPTION_KEY: 'z'.repeat(64) }),
        /32-byte key/
    );
    const base64 = Buffer.alloc(32, 7).toString('base64');
    const config = loadConfig({ ...baseEnv(), AUTH_ENCRYPTION_KEY: base64 });
    assert.equal(config.auth.encryptionKey.length, 32);
});

test('weak administrative tokens are rejected', () => {
    assert.throws(() => loadConfig({ ...baseEnv(), ADMIN_TOKEN: 'short' }), /at least 16/);
    assert.throws(() => loadConfig({ ...baseEnv(), ADMIN_TOKEN: 'change-me-please' }), /placeholder/);
});

test('invalid numeric and boolean values are rejected', () => {
    assert.throws(
        () => loadConfig({ ...baseEnv(), MAX_ACTIVE_SESSIONS: '0' }),
        /MAX_ACTIVE_SESSIONS must be between/
    );
    assert.throws(
        () => loadConfig({ ...baseEnv(), AUTO_START_SESSIONS: 'maybe' }),
        /AUTO_START_SESSIONS must be a boolean/
    );
    assert.throws(
        () => loadConfig({ ...baseEnv(), NODE_ENV: 'staging' }),
        /NODE_ENV must be development, test or production/
    );
});

test('owner JIDs accept digits and full JIDs', () => {
    const config = loadConfig({
        ...baseEnv(),
        OWNER_JIDS: '254712345678, 254798765432@s.whatsapp.net'
    });
    assert.deepEqual(config.ownerJids, [
        '254712345678@s.whatsapp.net',
        '254798765432@s.whatsapp.net'
    ]);
    assert.throws(
        () => loadConfig({ ...baseEnv(), OWNER_JIDS: 'not-a-jid' }),
        /OWNER_JIDS contains an invalid entry/
    );
});

test('multiple configuration problems are reported together', () => {
    try {
        loadConfig({ ...baseEnv(), DATABASE_URL: '', ADMIN_TOKEN: 'x' });
        assert.fail('expected ConfigError');
    } catch (error) {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /DATABASE_URL is required/);
        assert.match(error.message, /ADMIN_TOKEN must be at least 16/);
    }
});
