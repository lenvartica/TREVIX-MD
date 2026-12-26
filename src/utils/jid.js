/** JID and phone-number helpers used by commands, permissions and logs. */

const PN_SUFFIX = '@s.whatsapp.net';
const LID_SUFFIX = '@lid';
const GROUP_SUFFIX = '@g.us';

/**
 * Normalise an international phone number into a WhatsApp PN JID.
 * Accepts "+254 712 345 678", "254712345678", "0712345678" (rejected: no country code).
 */
export function normalizePhoneToJid(input) {
    if (typeof input !== 'string' && typeof input !== 'number') {
        throw new Error('Phone number must be a string');
    }
    const raw = String(input).trim();
    const digits = raw.replace(/[\s()\-.]/g, '').replace(/^\+/, '');
    if (!/^[1-9]\d{6,14}$/.test(digits)) {
        throw new Error(
            `Invalid international phone number "${raw}". Include the country code, e.g. 254712345678.`
        );
    }
    return `${digits}${PN_SUFFIX}`;
}

export function jidToPhone(jid) {
    if (typeof jid !== 'string') return null;
    const [user] = jid.split('@');
    if (!/^\d{6,15}$/.test(user)) return null;
    return user;
}

export function isGroupJid(jid) {
    return typeof jid === 'string' && jid.endsWith(GROUP_SUFFIX);
}

export function isPnJid(jid) {
    return typeof jid === 'string' && jid.endsWith(PN_SUFFIX);
}

export function isLidJid(jid) {
    return typeof jid === 'string' && jid.endsWith(LID_SUFFIX);
}

export function isStatusBroadcast(jid) {
    return jid === 'status@broadcast';
}

export function isNewsletterJid(jid) {
    return typeof jid === 'string' && jid.endsWith('@newsletter');
}

/** Normalise a JID to its user component (drops device suffix such as :12). */
export function normalizeJid(jid) {
    if (typeof jid !== 'string' || jid.length === 0) return '';
    return jid.split(':')[0];
}

export function jidUser(jid) {
    return normalizeJid(jid).split('@')[0] ?? '';
}

export function isSameJid(a, b) {
    if (!a || !b) return false;
    const left = normalizeJid(a).split('@')[0];
    const right = normalizeJid(b).split('@')[0];
    return left.length > 0 && left === right;
}

/** Build a WhatsApp mention token for a JID. */
export function toMention(jid) {
    return `@${jidUser(jid)}`;
}

/** Mask a JID for logs: 2547*******@s.whatsapp.net */
export function maskJid(jid) {
    if (typeof jid !== 'string' || jid.length === 0) return '[unknown]';
    const at = jid.indexOf('@');
    if (at <= 0) return `${jid.slice(0, 3)}***`;
    const user = jid.slice(0, at);
    const domain = jid.slice(at);
    if (user.length <= 4) return `${user.slice(0, 2)}***${domain}`;
    return `${user.slice(0, 4)}${'*'.repeat(Math.max(2, user.length - 4))}${domain}`;
}

/** Parse a mention list or phone numbers from free text into JIDs. */
export function parseTargets(text, mentions = []) {
    const targets = new Set(mentions.filter((jid) => typeof jid === 'string' && jid.includes('@')));
    const tokens = String(text ?? '').split(/[\s,;]+/).filter(Boolean);
    for (const token of tokens) {
        const candidate = token.replace(/^@/, '');
        if (/^\+?\d{6,15}$/.test(candidate)) {
            try {
                targets.add(normalizePhoneToJid(candidate));
            } catch {
                /* ignore malformed numbers */
            }
        } else if (candidate.includes('@')) {
            targets.add(normalizeJid(candidate));
        }
    }
    return [...targets];
}

/** Mask a phone number for CLI/log output: 2547***678. */
export function maskPhone(phone) {
    const digits = String(phone ?? '').replace(/\D/g, '');
    if (digits.length <= 4) return '****';
    return `${digits.slice(0, 4)}${'*'.repeat(Math.max(2, digits.length - 7))}${digits.slice(-3)}`;
}
