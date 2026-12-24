-- 006_scheduler_ai_usage.sql
-- Daily per-owner OsAi call counter. Backend only (no client access).
CREATE TABLE IF NOT EXISTS scheduler_ai_usage (
    owner_id TEXT NOT NULL,
    day DATE NOT NULL,
    calls INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (owner_id, day)
);
