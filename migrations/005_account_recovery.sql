CREATE TABLE IF NOT EXISTS account_recovery (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL
);
