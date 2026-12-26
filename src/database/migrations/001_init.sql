-- ꧁ 𝑻𝒓𝒆𝒗𝒊𝒙 𝑴𝑫 ꧂ — initial schema
-- PostgreSQL 14+ (Render PostgreSQL compatible).
-- Every table is normalized, constrained and indexed for the access patterns
-- used by the session manager, command engine and maintenance engine.

-- ---------------------------------------------------------------------------
-- Sessions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bot_sessions (
    id                  TEXT PRIMARY KEY,
    label               TEXT NOT NULL,
    phone               TEXT,
    auth_method         TEXT NOT NULL DEFAULT 'qr'
                            CHECK (auth_method IN ('qr', 'pair')),
    enabled             BOOLEAN NOT NULL DEFAULT TRUE,
    status              TEXT NOT NULL DEFAULT 'registered'
                            CHECK (status IN (
                                'registered', 'starting', 'connecting', 'connected',
                                'disconnected', 'logged_out', 'error', 'stopped'
                            )),
    last_seen_at        TIMESTAMPTZ,
    last_error          TEXT,
    reconnect_attempts  INTEGER NOT NULL DEFAULT 0,
    owner_instance      TEXT,
    lease_expires_at    TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bot_sessions_enabled ON bot_sessions (enabled);
CREATE INDEX IF NOT EXISTS idx_bot_sessions_status  ON bot_sessions (status);

-- ---------------------------------------------------------------------------
-- WhatsApp authentication credentials (AES-256-GCM encrypted at rest)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wa_auth_credentials (
    session_id          TEXT PRIMARY KEY
                            REFERENCES bot_sessions (id) ON DELETE CASCADE,
    creds_ciphertext    BYTEA NOT NULL,
    iv                  BYTEA NOT NULL,
    auth_tag            BYTEA NOT NULL,
    algo                TEXT NOT NULL DEFAULT 'aes-256-gcm',
    key_version         INTEGER NOT NULL DEFAULT 1,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------------
-- Signal protocol keys (AES-256-GCM encrypted at rest)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wa_signal_keys (
    session_id          TEXT NOT NULL
                            REFERENCES bot_sessions (id) ON DELETE CASCADE,
    key_type            TEXT NOT NULL,
    key_id              TEXT NOT NULL,
    value_ciphertext    BYTEA NOT NULL,
    iv                  BYTEA NOT NULL,
    auth_tag            BYTEA NOT NULL,
    algo                TEXT NOT NULL DEFAULT 'aes-256-gcm',
    key_version         INTEGER NOT NULL DEFAULT 1,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (session_id, key_type, key_id)
);

CREATE INDEX IF NOT EXISTS idx_wa_signal_keys_type ON wa_signal_keys (session_id, key_type);

-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bot_users (
    id                  BIGSERIAL PRIMARY KEY,
    session_id          TEXT NOT NULL
                            REFERENCES bot_sessions (id) ON DELETE CASCADE,
    jid                 TEXT NOT NULL,
    phone               TEXT,
    display_name        TEXT,
    registered          BOOLEAN NOT NULL DEFAULT FALSE,
    xp                  INTEGER NOT NULL DEFAULT 0 CHECK (xp >= 0),
    level               INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1),
    balance             INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
    message_count       INTEGER NOT NULL DEFAULT 0 CHECK (message_count >= 0),
    command_count       INTEGER NOT NULL DEFAULT 0 CHECK (command_count >= 0),
    last_daily_at       TIMESTAMPTZ,
    first_seen_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (session_id, jid)
);

CREATE INDEX IF NOT EXISTS idx_bot_users_xp        ON bot_users (session_id, xp DESC);
CREATE INDEX IF NOT EXISTS idx_bot_users_seen      ON bot_users (last_seen_at);
CREATE INDEX IF NOT EXISTS idx_bot_users_registered ON bot_users (session_id, registered);

-- ---------------------------------------------------------------------------
-- Per-session settings (key/value, JSONB values)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bot_settings (
    session_id          TEXT NOT NULL
                            REFERENCES bot_sessions (id) ON DELETE CASCADE,
    key                 TEXT NOT NULL,
    value               JSONB NOT NULL,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (session_id, key)
);

-- ---------------------------------------------------------------------------
-- Message deduplication / activity metadata (no message bodies are stored)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS message_events (
    id                  BIGSERIAL PRIMARY KEY,
    session_id          TEXT NOT NULL
                            REFERENCES bot_sessions (id) ON DELETE CASCADE,
    message_id          TEXT NOT NULL,
    sender_jid          TEXT NOT NULL,
    chat_jid            TEXT NOT NULL,
    is_group            BOOLEAN NOT NULL DEFAULT FALSE,
    message_type        TEXT NOT NULL,
    has_media           BOOLEAN NOT NULL DEFAULT FALSE,
    is_command          BOOLEAN NOT NULL DEFAULT FALSE,
    command_name        TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at          TIMESTAMPTZ NOT NULL,
    UNIQUE (session_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_message_events_expiry   ON message_events (expires_at);
CREATE INDEX IF NOT EXISTS idx_message_events_session  ON message_events (session_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Command execution history
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS command_history (
    id                  BIGSERIAL PRIMARY KEY,
    session_id          TEXT NOT NULL
                            REFERENCES bot_sessions (id) ON DELETE CASCADE,
    command_name        TEXT NOT NULL,
    sender_jid          TEXT NOT NULL,
    chat_jid            TEXT NOT NULL,
    is_group            BOOLEAN NOT NULL DEFAULT FALSE,
    success             BOOLEAN NOT NULL,
    duration_ms         INTEGER NOT NULL DEFAULT 0,
    error_code          TEXT,
    executed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_command_history_command ON command_history (session_id, command_name);
CREATE INDEX IF NOT EXISTS idx_command_history_time    ON command_history (executed_at DESC);

-- ---------------------------------------------------------------------------
-- Administrative audit trail
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bot_audit_log (
    id                  BIGSERIAL PRIMARY KEY,
    session_id          TEXT
                            REFERENCES bot_sessions (id) ON DELETE SET NULL,
    actor               TEXT NOT NULL,
    action              TEXT NOT NULL,
    target              TEXT,
    details             JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bot_audit_log_time ON bot_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bot_audit_log_action ON bot_audit_log (action);

-- ---------------------------------------------------------------------------
-- Group configuration
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS group_settings (
    session_id          TEXT NOT NULL
                            REFERENCES bot_sessions (id) ON DELETE CASCADE,
    group_jid           TEXT NOT NULL,
    subject             TEXT,
    welcome_enabled     BOOLEAN NOT NULL DEFAULT TRUE,
    goodbye_enabled     BOOLEAN NOT NULL DEFAULT TRUE,
    welcome_message     TEXT,
    goodbye_message     TEXT,
    antilink_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
    antispam_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
    antibadword_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    bad_words           JSONB NOT NULL DEFAULT '[]'::jsonb,
    muted               BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (session_id, group_jid)
);

-- ---------------------------------------------------------------------------
-- Moderation lists
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS blocked_users (
    id                  BIGSERIAL PRIMARY KEY,
    session_id          TEXT NOT NULL
                            REFERENCES bot_sessions (id) ON DELETE CASCADE,
    jid                 TEXT NOT NULL,
    reason              TEXT,
    blocked_by          TEXT NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (session_id, jid)
);

CREATE INDEX IF NOT EXISTS idx_blocked_users_jid ON blocked_users (session_id, jid);

CREATE TABLE IF NOT EXISTS premium_users (
    id                  BIGSERIAL PRIMARY KEY,
    session_id          TEXT NOT NULL
                            REFERENCES bot_sessions (id) ON DELETE CASCADE,
    jid                 TEXT NOT NULL,
    granted_by          TEXT NOT NULL,
    expires_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (session_id, jid)
);

CREATE INDEX IF NOT EXISTS idx_premium_users_jid ON premium_users (session_id, jid);

-- ---------------------------------------------------------------------------
-- Session statistics
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS session_statistics (
    session_id          TEXT PRIMARY KEY
                            REFERENCES bot_sessions (id) ON DELETE CASCADE,
    messages_processed  BIGINT NOT NULL DEFAULT 0 CHECK (messages_processed >= 0),
    commands_executed   BIGINT NOT NULL DEFAULT 0 CHECK (commands_executed >= 0),
    commands_failed     BIGINT NOT NULL DEFAULT 0 CHECK (commands_failed >= 0),
    reconnect_count     BIGINT NOT NULL DEFAULT 0 CHECK (reconnect_count >= 0),
    last_reconnect_at   TIMESTAMPTZ,
    last_message_at     TIMESTAMPTZ,
    started_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
