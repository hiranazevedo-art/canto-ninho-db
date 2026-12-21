CREATE TABLE IF NOT EXISTS telegram_links (
 owner_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 token_hash TEXT UNIQUE NOT NULL,
 expires_at INTEGER NOT NULL,
 chat_id TEXT,
 proof_hash TEXT
);
CREATE INDEX IF NOT EXISTS telegram_links_expiry ON telegram_links(expires_at);

CREATE TABLE IF NOT EXISTS telegram_subscriptions (
 owner_id TEXT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 chat_id TEXT UNIQUE NOT NULL,
 linked_at INTEGER NOT NULL,
 last_test_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS telegram_deliveries (
 owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 chat_id TEXT NOT NULL,
 reminder_key TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(owner_id,chat_id,reminder_key)
);
CREATE INDEX IF NOT EXISTS telegram_deliveries_age ON telegram_deliveries(created_at);
