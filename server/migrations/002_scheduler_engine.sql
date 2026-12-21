-- Migration 002: Scheduler Engine extensions (due task index, auto-delete grace TTL, shared modules)
-- Safe and idempotent for existing PostgreSQL / Supabase databases.

ALTER TABLE scheduler_scripts
    ADD COLUMN IF NOT EXISTS shared_modules JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE scheduler_tasks
    ADD COLUMN IF NOT EXISTS delete_after_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_scheduler_tasks_due
    ON scheduler_tasks (enabled, next_run_at)
    WHERE enabled = TRUE AND next_run_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduler_tasks_auto_delete
    ON scheduler_tasks (auto_delete, delete_after_at)
    WHERE auto_delete = TRUE AND delete_after_at IS NOT NULL;

-- Track deployment metadata & rollback history
ALTER TABLE scheduler_deployments
    ADD COLUMN IF NOT EXISTS source_hash TEXT NOT NULL DEFAULT '';
