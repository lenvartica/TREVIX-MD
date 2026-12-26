import './setup-env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
    encryptPayload,
    decryptPayload,
    encryptJson,
    decryptJson,
    serializeJson,
    deserializeJson,
    validateEncryptionKey,
    EncryptionError,
    credentialsAad,
    signalKeyAad
} from '../src/auth/encryption.js';

const key = randomBytes(32);

test('encrypt/decrypt round trip preserves bytes', () => {
    const plaintext = randomBytes(256);
    const payload = encryptPayload(plaintext, { key, aad: 'trevix:v1:main:creds' });
    assert.equal(payload.algo, 'aes-256-gcm');
    assert.equal(payload.iv.length, 12);
    assert.equal(payload.authTag.length, 16);
    assert.notDeepEqual(payload.ciphertext, plaintext);
    const decrypted = decryptPayload(payload, { key, aad: 'trevix:v1:main:creds' });
    assert.deepEqual(decrypted, plaintext);
});

test('tampered ciphertext is rejected', () => {
    const payload = encryptPayload(Buffer.from('secret'), { key, aad: 'aad' });
    payload.ciphertext[0] ^= 0xff;
    assert.throws(() => decryptPayload(payload, { key, aad: 'aad' }), EncryptionError);
});

test('tampered auth tag is rejected', () => {
    const payload = encryptPayload(Buffer.from('secret'), { key, aad: 'aad' });
    payload.authTag[3] ^= 0xff;
    assert.throws(() => decryptPayload(payload, { key, aad: 'aad' }), EncryptionError);
});

test('wrong key and wrong AAD are rejected', () => {
    const payload = encryptPayload(Buffer.from('secret'), { key, aad: 'aad' });
    assert.throws(() => decryptPayload(payload, { key: randomBytes(32), aad: 'aad' }), EncryptionError);
    assert.throws(() => decryptPayload(payload, { key, aad: 'other' }), EncryptionError);
});

test('JSON serialization preserves Buffer fields', () => {
    const value = {
        registered: true,
        noiseKey: { public: Buffer.from('public-key'), private: Buffer.from('private-key') },
        list: [1, 2, 3]
    };
    const serialized = serializeJson(value);
    assert.equal(Buffer.isBuffer(serialized), true);
    const restored = deserializeJson(serialized);
    assert.equal(restored.registered, true);
    assert.ok(Buffer.isBuffer(restored.noiseKey.public));
    assert.deepEqual(restored.noiseKey.public, Buffer.from('public-key'));
    assert.deepEqual(restored.list, [1, 2, 3]);
});

test('encrypted JSON round trip', () => {
    const value = { a: Buffer.from('x'), nested: { b: Buffer.from('y') } };
    const payload = encryptJson(value, { key, aad: credentialsAad('main') });
    const restored = decryptJson(payload, { key, aad: credentialsAad('main') });
    assert.deepEqual(restored.a, Buffer.from('x'));
    assert.deepEqual(restored.nested.b, Buffer.from('y'));
});

test('invalid keys are rejected', () => {
    assert.throws(() => validateEncryptionKey(Buffer.alloc(16)), /32-byte/);
    assert.throws(() => validateEncryptionKey(null), /32-byte/);
    assert.throws(
        () => encryptPayload(Buffer.from('x'), { key: Buffer.alloc(16) }),
        /32-byte/
    );
});

test('AAD helpers are stable and session-scoped', () => {
    assert.equal(credentialsAad('main'), 'trevix:v1:main:creds');
    assert.equal(signalKeyAad('main', 'session', 'abc'), 'trevix:v1:main:session:abc');
    assert.notEqual(credentialsAad('a'), credentialsAad('b'));
});
