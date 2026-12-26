/** Text helpers shared by commands, logging and storage. */

export function truncate(text, max = 4_096) {
    const value = String(text ?? '');
    if (value.length <= max) return value;
    return `${value.slice(0, Math.max(0, max - 3))}...`;
}

/** Strip control characters that break WhatsApp rendering or log lines. */
export function sanitizeText(text, maxLength = 4_096) {
    const value = String(text ?? '')
        .replace(/\u0000/g, '')
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    return truncate(value, maxLength);
}

/**
 * Split a command argument string while honouring single/double quotes.
 * Supports escaping with a backslash.
 */
export function parseArgs(raw) {
    const args = [];
    let current = '';
    let quote = null;
    let escaped = false;
    for (const char of String(raw ?? '')) {
        if (escaped) {
            current += char;
            escaped = false;
            continue;
        }
        if (char === '\\') {
            escaped = true;
            continue;
        }
        if (quote) {
            if (char === quote) {
                quote = null;
            } else {
                current += char;
            }
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            continue;
        }
        if (/\s/.test(char)) {
            if (current.length > 0) {
                args.push(current);
                current = '';
            }
            continue;
        }
        current += char;
    }
    if (current.length > 0) args.push(current);
    return args;
}

export function formatUptime(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1_000));
    const days = Math.floor(totalSeconds / 86_400);
    const hours = Math.floor((totalSeconds % 86_400) / 3_600);
    const minutes = Math.floor((totalSeconds % 3_600) / 60);
    const seconds = totalSeconds % 60;
    const parts = [];
    if (days) parts.push(`${days}d`);
    if (hours || days) parts.push(`${hours}h`);
    if (minutes || hours || days) parts.push(`${minutes}m`);
    parts.push(`${seconds}s`);
    return parts.join(' ');
}

export function formatBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let index = -1;
    let scaled = value;
    do {
        scaled /= 1024;
        index += 1;
    } while (scaled >= 1024 && index < units.length - 1);
    return `${scaled.toFixed(scaled >= 10 ? 1 : 2)} ${units[index]}`;
}

export function formatDuration(ms) {
    const value = Math.max(0, Math.round(Number(ms) || 0));
    if (value < 1_000) return `${value}ms`;
    if (value < 60_000) return `${(value / 1_000).toFixed(value < 10_000 ? 2 : 1)}s`;
    return formatUptime(value);
}

export function chunkText(text, max = 3_500) {
    const value = String(text ?? '');
    if (value.length <= max) return [value];
    const chunks = [];
    let remaining = value;
    while (remaining.length > 0) {
        let end = Math.min(max, remaining.length);
        if (end < remaining.length) {
            const newline = remaining.lastIndexOf('\n', end);
            if (newline > max * 0.5) end = newline;
        }
        chunks.push(remaining.slice(0, end));
        remaining = remaining.slice(end).replace(/^\n+/, '');
    }
    return chunks;
}

export function titleCase(value) {
    return String(value ?? '')
        .replace(/[_-]+/g, ' ')
        .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function escapeRegex(value) {
    return String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
