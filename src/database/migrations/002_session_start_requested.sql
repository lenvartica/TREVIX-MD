-- Track sessions that were explicitly requested to start.
--
-- AUTO_START_SESSIONS=false means existing enabled sessions are not connected
-- at boot, while a session added or started through the CLI still connects.
-- Existing rows default to TRUE so upgrades preserve current behaviour.

ALTER TABLE bot_sessions
    ADD COLUMN IF NOT EXISTS start_requested BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX IF NOT EXISTS idx_bot_sessions_start_requested
    ON bot_sessions (start_requested)
    WHERE start_requested = TRUE;
