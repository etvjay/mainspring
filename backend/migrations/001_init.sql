-- Initial schema for the milestone protocol indexer.
CREATE TABLE IF NOT EXISTS agreements (
    agreement_id   TEXT PRIMARY KEY,
    client         TEXT NOT NULL,
    contractor     TEXT NOT NULL,
    verifier       TEXT NOT NULL,
    status         TEXT NOT NULL,
    term_epochs    INTEGER NOT NULL CHECK (term_epochs BETWEEN 1 AND 53),
    payload        JSONB NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS receipts (
    event_id       TEXT PRIMARY KEY,
    agreement_id   TEXT NOT NULL,
    milestone_id   INTEGER NOT NULL,
    action         SMALLINT NOT NULL,
    action_sequence BIGINT NOT NULL,
    block_number   BIGINT NOT NULL,
    log_index      INTEGER NOT NULL,
    prev_event_id  TEXT REFERENCES receipts(event_id),
    payload        JSONB NOT NULL,
    appended_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS receipts_agreement_idx ON receipts (agreement_id, action_sequence);

CREATE TABLE IF NOT EXISTS cursors (
    name           TEXT PRIMARY KEY,
    value          JSONB NOT NULL,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS writeback (
    event_id       TEXT PRIMARY KEY,
    blob_id        TEXT NOT NULL,
    blob_object_id TEXT NOT NULL,
    end_epoch      INTEGER NOT NULL,
    written_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
