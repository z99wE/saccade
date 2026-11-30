-- imagInativ — eval run leaderboard (D1 / SQLite, free tier)
CREATE TABLE IF NOT EXISTS runs (
  id          TEXT PRIMARY KEY,
  provider    TEXT NOT NULL,
  model       TEXT NOT NULL,
  total       INTEGER NOT NULL,
  correct     INTEGER NOT NULL,
  by_type     TEXT NOT NULL,   -- json: {"detection":{"total":n,"correct":n}, "extent":..., "change":...}
  duration_ms INTEGER,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_runs_created ON runs(created_at DESC);
