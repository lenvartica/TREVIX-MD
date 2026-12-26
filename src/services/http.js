/** Bounded HTTP helpers for optional external integrations. */

export class HttpError extends Error {
    constructor(message, { status = 0, cause } = {}) {
        super(message, cause ? { cause } : undefined);
        this.name = 'HttpError';
        this.code = 'E_HTTP';
        this.status = status;
    }
}

const DEFAULT_HEADERS = {
    'user-agent': 'TREVIX-XD/1.0 (+DECAN KONNECT)',
    accept: 'application/json'
};

/**
 * Fetch JSON with a hard timeout and a response-size ceiling.
 * External integrations are optional: callers must catch HttpError and reply
 * with a graceful "service unavailable" message.
 */
export async function fetchJson(url, { timeoutMs = 10_000, headers = {}, maxBytes = 1_000_000 } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, {
            method: 'GET',
            headers: { ...DEFAULT_HEADERS, ...headers },
            signal: controller.signal,
            redirect: 'follow'
        });
        if (!response.ok) {
            throw new HttpError(`Request failed with HTTP ${response.status}`, { status: response.status });
        }
        const text = await response.text();
        if (text.length > maxBytes) {
            throw new HttpError('Response exceeded the maximum allowed size');
        }
        try {
            return JSON.parse(text);
        } catch (error) {
            throw new HttpError('Response was not valid JSON', { cause: error });
        }
    } catch (error) {
        if (error instanceof HttpError) throw error;
        if (error?.name === 'AbortError') {
            throw new HttpError(`Request timed out after ${timeoutMs}ms`, { cause: error });
        }
        throw new HttpError(error instanceof Error ? error.message : String(error), { cause: error });
    } finally {
        clearTimeout(timer);
    }
}

export function buildUrl(base, params = {}) {
    const url = new URL(base);
    for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null || value === '') continue;
        url.searchParams.set(key, String(value));
    }
    return url.toString();
}
