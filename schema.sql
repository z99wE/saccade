-- imagInativ — eval run leaderboard (D1 / SQLite, free tier)
CREATE TABLE IF NOT EXISTS runs (
  id          TEXT PRIMARY KEY,
  provider    TEXT NOT NULL,
  model       TEXT NOT NULL,
  total       INTEGER NOT NULL,
  correct     INTEGER NOT NULL,
  by_type     TEXT NOT NULL,   -- json: {"detection":{"total":n,"correct":n}, "extent":..., "change":...}
  duration_ms INTEGER,
  created_at  TEXT NOT NULL,
  verified_total   INTEGER,    -- extent tasks spot-checked server-side by VeriMask (NULL = not checked)
  verified_correct INTEGER
);
CREATE INDEX IF NOT EXISTS idx_runs_created ON runs(created_at DESC);

-- VeriMask answer cache: re-derived extent answers stored once, reused forever
-- (keeps Worker CPU under the free-tier limit; verification becomes O(1) lookups)
CREATE TABLE IF NOT EXISTS verimask_cache (
  task_id        TEXT PRIMARY KEY,
  threshold      INTEGER NOT NULL,
  water_fraction REAL NOT NULL,
  computed_at    TEXT NOT NULL
);
