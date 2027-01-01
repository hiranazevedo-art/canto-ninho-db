-- Additive; no alteration of existing records or subscriptions.
CREATE TABLE IF NOT EXISTS personal_reminders (
 token TEXT PRIMARY KEY,
 owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('task','molt','weekly')),
 source_id TEXT NOT NULL,
 occurrence TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 generation INTEGER NOT NULL DEFAULT 0,
 due_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','done')),
 action_nonce TEXT,
 UNIQUE(owner_id,kind,source_id,occurrence,fingerprint)
);
CREATE INDEX IF NOT EXISTS personal_reminders_owner_due ON personal_reminders(owner_id,state,due_at);
CREATE INDEX IF NOT EXISTS personal_reminders_expiry ON personal_reminders(expires_at);
CREATE TABLE IF NOT EXISTS personal_reminder_deliveries (
 token TEXT NOT NULL REFERENCES personal_reminders(token) ON DELETE CASCADE,
 generation INTEGER NOT NULL,
 channel TEXT NOT NULL CHECK(channel IN ('push','telegram')),
 target TEXT NOT NULL,
 PRIMARY KEY(token,generation,channel,target)
);
