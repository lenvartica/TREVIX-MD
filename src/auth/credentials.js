/**
 * Authentication credential helpers.
 *
 * Baileys mutates the `creds` object in place. These helpers serialise it with
 * the library's own BufferJSON codec and validate that the shape is complete
 * before it is written to PostgreSQL.
 */

import { BufferJSON } from '@whiskeysockets/baileys';

const REQUIRED_FIELDS = [
    'noiseKey',
    'signedIdentityKey',
    'signedPreKey',
    'registrationId',
    'advSecretKey'
];

export function serializeCreds(creds) {
    return JSON.stringify(creds, BufferJSON.replacer);
}

export function deserializeCreds(json) {
    return JSON.parse(json, BufferJSON.reviver);
}

/**
 * @returns {{ok: boolean, missing: string[], registered: boolean}}
 */
export function inspectCreds(creds) {
    if (!creds || typeof creds !== 'object') {
        return { ok: false, missing: ['creds'], registered: false };
    }
    const missing = REQUIRED_FIELDS.filter((field) => creds[field] === undefined || creds[field] === null);
    return { ok: missing.length === 0, missing, registered: Boolean(creds.registered) };
}

/** Safe summary for logs and diagnostics — never contains key material. */
export function summarizeCreds(creds) {
    if (!creds) return { registered: false };
    return {
        registered: Boolean(creds.registered),
        hasMe: Boolean(creds.me?.id),
        platform: creds.platform ?? null,
        accountSyncCounter: creds.accountSyncCounter ?? 0,
        pairingCodePending: Boolean(creds.pairingCode)
    };
}
