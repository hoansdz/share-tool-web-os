-- Migration 004: Scheduler Upgrade (Recovery, Lease Token, Parent-Child Microtasks, Idempotency, Execution Metrics)
-- Safe and idempotent for existing PostgreSQL / Supabase databases.

-- 1. Expand scheduler_runs status constraint to include WAITING_CHILDREN and RETRY_WAIT
DO $$
DECLARE
    constraint_name text;
BEGIN
    SELECT con.conname INTO constraint_name
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'scheduler_runs'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) LIKE '%status%';

    IF constraint_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE scheduler_runs DROP CONSTRAINT %I', constraint_name);
    END IF;
END $$;

ALTER TABLE scheduler_runs
    ADD CONSTRAINT scheduler_runs_status_check
    CHECK (status IN (
        'QUEUED',
        'RUNNING',
        'WAITING_CHILDREN',
        'RETRY_WAIT',
        'CANCELLING',
        'CANCELLED',
        'COMPLETED',
        'FAILED',
        'TIMEOUT'
    ));

-- 2. Add recovery, fencing, parent-child hierarchy, routing, and idempotency columns to scheduler_runs
ALTER TABLE scheduler_runs
    ADD COLUMN IF NOT EXISTS parent_run_id TEXT REFERENCES scheduler_runs(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS root_run_id TEXT,
    ADD COLUMN IF NOT EXISTS depth INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS child_key TEXT,
    ADD COLUMN IF NOT EXISTS child_concurrency INTEGER NOT NULL DEFAULT 3,
    ADD COLUMN IF NOT EXISTS wait_mode TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS wait_target_id TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS recovery_policy TEXT NOT NULL DEFAULT 'restart',
    ADD COLUMN IF NOT EXISTS retry_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS lease_token TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS execution_target TEXT NOT NULL DEFAULT 'server',
    ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
    ADD COLUMN IF NOT EXISTS wait_reason TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS recovery_state TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS checkpoint_version TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduler_runs_parent_child_key
    ON scheduler_runs (parent_run_id, child_key)
    WHERE parent_run_id IS NOT NULL AND child_key IS NOT NULL AND child_key <> '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduler_runs_task_idempotency
    ON scheduler_runs (task_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_parent
    ON scheduler_runs (parent_run_id, status)
    WHERE parent_run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_root
    ON scheduler_runs (root_run_id)
    WHERE root_run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_retry_wait
    ON scheduler_runs (status, retry_at)
    WHERE status = 'RETRY_WAIT' AND retry_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_waiting_children
    ON scheduler_runs (status, wait_mode)
    WHERE status = 'WAITING_CHILDREN';

-- 3. Execution metrics table for P50/P95 latency, error/timeout rates, and scheduling decisions
CREATE TABLE IF NOT EXISTS scheduler_execution_metrics (
    id BIGSERIAL PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES scheduler_runs(id) ON DELETE CASCADE,
    task_id TEXT NOT NULL REFERENCES scheduler_tasks(id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    script_id TEXT NOT NULL,
    script_name TEXT NOT NULL,
    deployment_id TEXT NOT NULL DEFAULT '',
    execution_target TEXT NOT NULL DEFAULT 'server',
    queue_wait_ms BIGINT NOT NULL DEFAULT 0,
    startup_ms BIGINT NOT NULL DEFAULT 0,
    compile_ms BIGINT NOT NULL DEFAULT 0,
    execution_ms BIGINT NOT NULL DEFAULT 0,
    total_duration_ms BIGINT NOT NULL DEFAULT 0,
    cpu_time_ms BIGINT NOT NULL DEFAULT 0,
    peak_memory_bytes BIGINT NOT NULL DEFAULT 0,
    input_bytes BIGINT NOT NULL DEFAULT 0,
    output_bytes BIGINT NOT NULL DEFAULT 0,
    attempt INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduler_metrics_script_created
    ON scheduler_execution_metrics (owner_id, script_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_scheduler_metrics_deployment
    ON scheduler_execution_metrics (deployment_id, created_at DESC);

-- 4. Store misfire policy on scheduler_tasks
ALTER TABLE scheduler_tasks
    ADD COLUMN IF NOT EXISTS misfire_policy TEXT NOT NULL DEFAULT 'run-once',
    ADD COLUMN IF NOT EXISTS max_catch_up INTEGER NOT NULL DEFAULT 3;
