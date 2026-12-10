-- The protocol's event history (spec v0.2 §5).
--
-- One row per envelope. `event_id` is keccak256 over the record's committed fields, so it is both a
-- primary key and a commitment: a tampered payload cannot reuse the id, and a replayed delivery is a
-- no-op through ON CONFLICT. `(agreement_id, event_sequence)` is unique so two writers cannot put a
-- fact in two positions, and the pair forms the ordering the read surface returns.
CREATE TABLE IF NOT EXISTS event_envelopes (
    event_id            TEXT PRIMARY KEY,
    agreement_id        TEXT NOT NULL,
    event_sequence      INTEGER NOT NULL,
    event_type          TEXT NOT NULL,
    milestone_id        INTEGER,
    action_sequence     BIGINT,
    previous_event_id   TEXT,
    occurred_at         TIMESTAMPTZ NOT NULL,
    observed_at         TIMESTAMPTZ NOT NULL,
    source_kind         TEXT NOT NULL,
    source_id           TEXT NOT NULL,
    source_proof        TEXT,
    evidence_commitment TEXT,
    policy_hash         TEXT,
    policy_version      INTEGER,
    visibility          TEXT NOT NULL,
    payload             JSONB NOT NULL,
    appended_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS event_envelopes_position_idx
    ON event_envelopes (agreement_id, event_sequence);

CREATE INDEX IF NOT EXISTS event_envelopes_type_idx
    ON event_envelopes (agreement_id, event_type);
