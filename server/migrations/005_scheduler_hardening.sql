-- 005_scheduler_hardening.sql
-- Safe idempotent production hardening migration:
-- 1. Partial/composite indexes for queue claiming, lease recovery, retry promotion,
--    expiry cleanup, parent/child resolution, and log pagination.
-- 2. Reconcile orphaned scheduler_runs.output whose scheduler_results row was already
--    expired and deleted (only rows finished more than 7 days ago).

CREATE INDEX IF NOT EXISTS idx_scheduler_results_expires_at
  ON scheduler_results (expires_at);

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_status_lease
  ON scheduler_runs (status, lease_expires_at)
  WHERE lease_expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_status_retry
  ON scheduler_runs (status, retry_at)
  WHERE status = 'RETRY_WAIT';

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_task_created
  ON scheduler_runs (task_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_parent_status
  ON scheduler_runs (parent_run_id, status)
  WHERE parent_run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduler_tasks_autodelete
  ON scheduler_tasks (delete_after_at)
  WHERE auto_delete = TRUE AND delete_after_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduler_logs_run_id
  ON scheduler_logs (run_id, id);

-- Safe reconciliation: nullify stale output snapshots that no longer have a valid result record
-- and finished more than 7 days ago (preserving has_output = TRUE so APIs report expired=true).
UPDATE scheduler_runs r
SET output = NULL
WHERE r.has_output = TRUE
  AND r.output IS NOT NULL
  AND r.finished_at IS NOT NULL
  AND r.finished_at < NOW() - INTERVAL '7 days'
  AND NOT EXISTS (
    SELECT 1 FROM scheduler_results res WHERE res.run_id = r.id
  );
