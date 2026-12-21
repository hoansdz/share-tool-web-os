-- 005_scheduler_hardening.sql
-- Indexes only. Missing result metadata does not establish expiry.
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

CREATE INDEX IF NOT EXISTS idx_scheduler_logs_run_sequence
  ON scheduler_logs (run_id, id);
