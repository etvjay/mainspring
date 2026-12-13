-- The compiled policy a policy hash names. Until this table existed the rubric lived only in the
-- service's in-memory map (and, on the JSON store, in state.json), so a restart lost the document the
-- chain's policyHash points at. Content-addressed on the hash itself: re-storing the same rubric is a
-- no-op, and a different rubric cannot replace one already stored under that hash.
CREATE TABLE IF NOT EXISTS rubrics (
  policy_hash TEXT PRIMARY KEY,
  rubric JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
