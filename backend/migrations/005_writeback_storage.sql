-- A receipt's writeback now records where the bytes landed, not only which path wrote them. Storage moved
-- to Walrus mainnet while receipts written before that are still on testnet, so the network and the
-- read-back URL are stored as written; NULL is "not recorded", never "same as today's config".
ALTER TABLE writeback ADD COLUMN IF NOT EXISTS storage TEXT;
ALTER TABLE writeback ADD COLUMN IF NOT EXISTS read_url TEXT;
