-- Sticker packs (groups opt in) and the join-in VCF contact list.
CREATE TABLE IF NOT EXISTS sticker_items (
    id          BIGSERIAL PRIMARY KEY,
    session_id  TEXT NOT NULL,
    hash        TEXT NOT NULL,
    data        BYTEA,
    pack        INTEGER,
    sent        BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (session_id, hash)
);
CREATE TABLE IF NOT EXISTS vcf_members (
    session_id  TEXT NOT NULL,
    round       INTEGER NOT NULL,
    phone       TEXT NOT NULL,
    name        TEXT NOT NULL,
    joined_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (session_id, round, phone)
);
