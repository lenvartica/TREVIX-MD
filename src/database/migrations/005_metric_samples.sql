-- One row every few minutes, for the live graphs. Holds totals only, no phone numbers.
CREATE TABLE IF NOT EXISTS metric_samples (
    id          BIGSERIAL PRIMARY KEY,
    at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    seconds     INTEGER NOT NULL DEFAULT 0,
    connected   INTEGER NOT NULL,
    sessions    INTEGER NOT NULL,
    memory_mb   INTEGER NOT NULL,
    messages    INTEGER NOT NULL DEFAULT 0,
    commands    INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_metric_samples_at ON metric_samples (at);
