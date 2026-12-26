/** Typed application errors. Every error carries a stable machine-readable code. */

export class TrevixError extends Error {
    /**
     * @param {string} message
     * @param {{code?: string, details?: unknown, cause?: unknown}} [options]
     */
    constructor(message, { code = 'E_TREVIX', details, cause } = {}) {
        super(message, cause ? { cause } : undefined);
        this.name = new.target.name;
        this.code = code;
        this.details = details;
    }
}

export class PermissionError extends TrevixError {
    constructor(message = 'You are not allowed to run this command.', details) {
        super(message, { code: 'E_PERMISSION', details });
    }
}

export class CooldownError extends TrevixError {
    constructor(message, retryAfterMs = 0) {
        super(message, { code: 'E_COOLDOWN', details: { retryAfterMs } });
        this.retryAfterMs = retryAfterMs;
    }
}

export class RateLimitError extends TrevixError {
    constructor(message, retryAfterMs = 0) {
        super(message, { code: 'E_RATE_LIMIT', details: { retryAfterMs } });
        this.retryAfterMs = retryAfterMs;
    }
}

export class CommandError extends TrevixError {
    constructor(message, details) {
        super(message, { code: 'E_COMMAND', details });
    }
}

export class AuthError extends TrevixError {
    constructor(message, details) {
        super(message, { code: 'E_AUTH', details });
    }
}

export class MediaError extends TrevixError {
    constructor(message, details) {
        super(message, { code: 'E_MEDIA', details });
    }
}

export class StorageError extends TrevixError {
    constructor(message, details) {
        super(message, { code: 'E_STORAGE', details });
    }
}

export class SessionError extends TrevixError {
    constructor(message, details) {
        super(message, { code: 'E_SESSION', details });
    }
}

export class ValidationError extends TrevixError {
    constructor(message, details) {
        super(message, { code: 'E_VALIDATION', details });
    }
}
