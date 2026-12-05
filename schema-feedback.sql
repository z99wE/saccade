-- Saccade contact / feedback inbox — D1 / SQLite, free tier.
-- Stores only what the form sends; provider API keys and uploaded images are
-- never accepted here. IPs are stored hashed (sha-256), for abuse throttling
-- correlation only.
CREATE TABLE IF NOT EXISTS feedback (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL,
  message    TEXT NOT NULL,
  ip_hash    TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback(created_at DESC);
