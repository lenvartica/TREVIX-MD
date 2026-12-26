/**
 * AES-256-GCM encryption for authentication material at rest.
 *
 * Every record is encrypted with a fresh 96-bit IV and bound to its logical
 * location (session + record type + record id) using additional authenticated
 * data (AAD). A ciphertext moved to another row or session fails to decrypt.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { BufferJSON } from '@whiskeysockets/baileys';

export const ENCRYPTION_ALGORITHM = 'aes-256-gcm';
export const IV_LENGTH = 12;
export const KEY_LENGTH = 32;

export class EncryptionError extends Error {
    constructor(message, { cause } = {}) {
        super(message, cause ? { cause } : undefined);
        this.name = 'EncryptionError';
        this.code = 'E_ENCRYPTION';
    }
}

export function validateEncryptionKey(key) {
    if (!Buffer.isBuffer(key) || key.length !== KEY_LENGTH) {
        throw new EncryptionError('Encryption key must be a 32-byte Buffer');
    }
    return key;
}

function asBuffer(value, name) {
    if (Buffer.isBuffer(value)) return value;
    if (value instanceof Uint8Array) return Buffer.from(value);
    throw new EncryptionError(`${name} must be a Buffer`);
}

/**
 * @param {Buffer} plaintext
 * @param {{key: Buffer, aad?: string}} options
 * @returns {{ciphertext: Buffer, iv: Buffer, authTag: Buffer, algo: string}}
 */
export function encryptPayload(plaintext, { key, aad = '' }) {
    validateEncryptionKey(key);
    asBuffer(plaintext, 'plaintext');
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv(ENCRYPTION_ALGORITHM, key, iv);
    if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return { ciphertext, iv, authTag, algo: ENCRYPTION_ALGORITHM };
}

/**
 * @param {{ciphertext: Buffer, iv: Buffer, authTag: Buffer}} payload
 * @param {{key: Buffer, aad?: string}} options
 * @returns {Buffer}
 */
export function decryptPayload(payload, { key, aad = '' }) {
    validateEncryptionKey(key);
    try {
        asBuffer(payload?.ciphertext, 'ciphertext');
        asBuffer(payload?.iv, 'iv');
        asBuffer(payload?.authTag, 'authTag');
        const decipher = createDecipheriv(ENCRYPTION_ALGORITHM, key, payload.iv);
        if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
        decipher.setAuthTag(payload.authTag);
        return Buffer.concat([decipher.update(payload.ciphertext), decipher.final()]);
    } catch (error) {
        throw new EncryptionError('Failed to decrypt payload (wrong key or tampered data)', { cause: error });
    }
}

/** Serialize with Baileys' BufferJSON replacer so binary key material survives. */
export function serializeJson(value) {
    return Buffer.from(JSON.stringify(value, BufferJSON.replacer), 'utf8');
}

export function deserializeJson(buffer) {
    return JSON.parse(Buffer.from(buffer).toString('utf8'), BufferJSON.reviver);
}

export function encryptJson(value, options) {
    return encryptPayload(serializeJson(value), options);
}

export function decryptJson(payload, options) {
    return deserializeJson(decryptPayload(payload, options));
}

/** AAD helpers — keep the format stable; changing it invalidates old records. */
export function credentialsAad(sessionId) {
    return `trevix:v1:${sessionId}:creds`;
}

export function signalKeyAad(sessionId, keyType, keyId) {
    return `trevix:v1:${sessionId}:${keyType}:${keyId}`;
}
