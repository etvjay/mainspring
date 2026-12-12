-- A receipt's storage record gained the Morse entry that holds it. `blob_id` still names the Walrus
-- blob; `morse` carries the publication, collection, entry and revision ids, and `via` says which path
-- produced the record (`morse`, or `walrus` after a fallback). A Morse entry does not report the blob's
-- last epoch, so `end_epoch` is nullable now: NULL is "not reported", never "zero epochs".
ALTER TABLE writeback ADD COLUMN IF NOT EXISTS via TEXT;
ALTER TABLE writeback ADD COLUMN IF NOT EXISTS morse JSONB;
ALTER TABLE writeback ALTER COLUMN end_epoch DROP NOT NULL;
