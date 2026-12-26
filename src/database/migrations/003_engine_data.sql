-- Settings used by the command engine (prefix, mode, warnings, economy, reminders, ...).
CREATE TABLE IF NOT EXISTS engine_data (
    session_id  TEXT NOT NULL,
    key         TEXT NOT NULL,
    value       TEXT NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (session_id, key)
);
