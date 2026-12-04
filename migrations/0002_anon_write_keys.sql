-- Guests may save a Live file with a per-browser key; an admin save/end locks the file
-- and drops every key so guests can no longer overwrite the admin's version.
ALTER TABLE file_items ADD COLUMN anon_write_locked INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS anon_write_keys (
  key_hash TEXT PRIMARY KEY,
  file_item_id TEXT NOT NULL REFERENCES file_items(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_anon_write_keys_file ON anon_write_keys(file_item_id);
