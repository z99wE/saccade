-- imagInativ multi-tenancy (orgs) — D1 / SQLite, free tier
-- Org model: create an org with Turnstile-verified signup, receive an admin
-- code (once) + an API key (once). Keys are stored hashed; the plaintext is
-- shown exactly once at mint time.

CREATE TABLE IF NOT EXISTS orgs (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  slug            TEXT NOT NULL UNIQUE,
  owner_email     TEXT NOT NULL,
  admin_code_hash TEXT NOT NULL,
  created_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS org_keys (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL REFERENCES orgs(id),
  key_hash      TEXT NOT NULL UNIQUE,  -- sha-256 hex of "sk_live_..." plaintext
  key_prefix    TEXT NOT NULL,         -- first 12 chars, for display "sk_live_ab12…"
  name          TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  last_used_at  TEXT,
  revoked       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_org_keys_org ON org_keys(org_id);

CREATE TABLE IF NOT EXISTS org_memberships (
  org_id  TEXT NOT NULL REFERENCES orgs(id),
  email   TEXT NOT NULL,
  role    TEXT NOT NULL DEFAULT 'owner',
  created_at TEXT NOT NULL,
  PRIMARY KEY (org_id, email)
);

-- tenant-scoped runs: org_id NULL = public/anonymous submission
ALTER TABLE runs ADD COLUMN org_id TEXT;
CREATE INDEX IF NOT EXISTS idx_runs_org ON runs(org_id, created_at DESC);
