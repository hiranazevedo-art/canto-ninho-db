CREATE TABLE IF NOT EXISTS account_emails (
 email TEXT PRIMARY KEY NOT NULL,
 account_id TEXT NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS account_email_links (
 token_hash TEXT PRIMARY KEY NOT NULL,
 purpose TEXT NOT NULL CHECK (purpose IN ('signup','reset','link')),
 email TEXT NOT NULL,
 account_id TEXT,
 expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS account_email_links_expiry ON account_email_links(expires_at);

CREATE TABLE IF NOT EXISTS account_email_limits (
 scope TEXT NOT NULL,
 bucket INTEGER NOT NULL,
 total INTEGER NOT NULL,
 PRIMARY KEY (scope,bucket)
);
CREATE INDEX IF NOT EXISTS account_email_limits_bucket ON account_email_limits(bucket);
