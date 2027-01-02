-- WebOS Autolang Scheduler — Consolidated SQL Migration (001–005)
-- Safe and idempotent for PostgreSQL / Supabase.
-- Run this single file in Supabase SQL Editor before enabling SCHEDULER_STORE=postgres.

-- =============================================================================
-- 001: Core Scheduler Schema
-- =============================================================================

CREATE TABLE IF NOT EXISTS scheduler_deployments (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    compiler_version TEXT NOT NULL,
    sdk_version TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (owner_id, project_id, version)
);

CREATE TABLE IF NOT EXISTS scheduler_scripts (
    id TEXT PRIMARY KEY,
    deployment_id TEXT NOT NULL REFERENCES scheduler_deployments(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    source TEXT NOT NULL,
    manifest JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (deployment_id, name)
);

CREATE TABLE IF NOT EXISTS scheduler_tasks (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    script_name TEXT NOT NULL,
    task_name TEXT NOT NULL,
    deployment_id TEXT NOT NULL REFERENCES scheduler_deployments(id) ON DELETE RESTRICT,
    input JSONB NOT NULL DEFAULT '{}'::jsonb,
    trigger_type TEXT NOT NULL DEFAULT 'immediate',
    trigger_config JSONB,
    timezone TEXT NOT NULL DEFAULT 'UTC',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    next_run_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (owner_id, project_id, script_name, task_name)
);

CREATE TABLE IF NOT EXISTS scheduler_runs (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES scheduler_tasks(id) ON DELETE CASCADE,
    script_id TEXT NOT NULL REFERENCES scheduler_scripts(id) ON DELETE RESTRICT,
    input_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'CANCELLING', 'CANCELLED', 'COMPLETED', 'FAILED', 'TIMEOUT')),
    progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
    message TEXT NOT NULL DEFAULT '',
    output JSONB,
    error TEXT,
    checkpoint TEXT,
    attempt INTEGER NOT NULL DEFAULT 1,
    worker_id TEXT,
    lease_expires_at TIMESTAMPTZ,
    heartbeat_at TIMESTAMPTZ,
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_queue
    ON scheduler_runs (status, created_at)
    WHERE status = 'QUEUED';

CREATE INDEX IF NOT EXISTS idx_scheduler_runs_lease
    ON scheduler_runs (status, lease_expires_at)
    WHERE status = 'RUNNING';

CREATE TABLE IF NOT EXISTS scheduler_logs (
    id BIGSERIAL PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES scheduler_runs(id) ON DELETE CASCADE,
    level TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warn', 'error')),
    message TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduler_logs_run_id
    ON scheduler_logs (run_id, created_at);

CREATE TABLE IF NOT EXISTS scheduler_task_counters (
    owner_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    script_name TEXT NOT NULL,
    last_number BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (owner_id, project_id, script_name)
);

ALTER TABLE scheduler_tasks
    ADD COLUMN IF NOT EXISTS auto_delete BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS is_auto_named BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS input_hash TEXT NOT NULL DEFAULT '';

ALTER TABLE scheduler_runs
    ADD COLUMN IF NOT EXISTS deployment_id TEXT,
    ADD COLUMN IF NOT EXISTS input_hash TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS has_output BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS scheduler_results (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    task_id TEXT NOT NULL REFERENCES scheduler_tasks(id) ON DELETE CASCADE,
    run_id TEXT NOT NULL UNIQUE REFERENCES scheduler_runs(id) ON DELETE CASCADE,
    script_name TEXT NOT NULL,
    task_name TEXT NOT NULL,
    deployment_id TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduler_results_lookup
    ON scheduler_results (owner_id, project_id, script_name, task_name, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_scheduler_results_expires_at
    ON scheduler_results (expires_at);

CREATE TABLE IF NOT EXISTS scheduler_storage_usage (
    owner_id TEXT PRIMARY KEY,
    used_bytes BIGINT NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
    quota_bytes BIGINT NOT NULL DEFAULT 104857600,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- 002: Scheduler Engine Extensions
-- =============================================================================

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

ALTER TABLE scheduler_deployments
    ADD COLUMN IF NOT EXISTS source_hash TEXT NOT NULL DEFAULT '';

-- =============================================================================
-- 003: Server-Only Modules (schedule/libs/*)
-- =============================================================================

ALTER TABLE scheduler_scripts
    ADD COLUMN IF NOT EXISTS server_modules JSONB NOT NULL DEFAULT '{}'::jsonb;

-- =============================================================================
-- 004: Scheduler Upgrade (Recovery, Lease Token, Parent-Child, Metrics)
-- =============================================================================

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

ALTER TABLE scheduler_tasks
    ADD COLUMN IF NOT EXISTS misfire_policy TEXT NOT NULL DEFAULT 'run-once',
    ADD COLUMN IF NOT EXISTS max_catch_up INTEGER NOT NULL DEFAULT 3;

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


-- 006_scheduler_ai_usage.sql
-- Daily per-owner OsAi call counter. Backend only (no client access).
CREATE TABLE IF NOT EXISTS scheduler_ai_usage (
    owner_id TEXT NOT NULL,
    day DATE NOT NULL,
    calls INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (owner_id, day)
);


-- 007_scheduler_notify.sql
-- Web Push device notification tables. The server also creates these tables itself on startup.
-- RLS is enabled with no policies so only the backend database role can access them.

CREATE TABLE IF NOT EXISTS scheduler_notify_keys (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    public_key TEXT NOT NULL,
    private_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scheduler_notify_devices (
    id UUID PRIMARY KEY,
    owner_id TEXT NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_accepted_at TIMESTAMPTZ,
    last_error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_scheduler_notify_devices_owner
    ON scheduler_notify_devices (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS scheduler_notify_inbox (
    id UUID PRIMARY KEY,
    owner_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    script_name TEXT NOT NULL DEFAULT '',
    run_id TEXT NOT NULL DEFAULT '',
    dedupe_key TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    open_app TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    read_at TIMESTAMPTZ,
    cleared_at TIMESTAMPTZ,
    UNIQUE (owner_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_scheduler_notify_inbox_owner_created
    ON scheduler_notify_inbox (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS scheduler_notify_deliveries (
    inbox_id UUID NOT NULL REFERENCES scheduler_notify_inbox(id) ON DELETE CASCADE,
    device_id UUID NOT NULL REFERENCES scheduler_notify_devices(id) ON DELETE CASCADE,
    attempts INT NOT NULL DEFAULT 0,
    next_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (inbox_id, device_id)
);
CREATE INDEX IF NOT EXISTS idx_scheduler_notify_deliveries_due
    ON scheduler_notify_deliveries (next_at);

ALTER TABLE scheduler_notify_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduler_notify_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduler_notify_inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduler_notify_deliveries ENABLE ROW LEVEL SECURITY;

-- 008_scheduler_exports.sql
CREATE TABLE IF NOT EXISTS scheduler_exports (
    public_id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    script_name TEXT NOT NULL,
    access_key TEXT NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    call_count BIGINT NOT NULL DEFAULT 0,
    error_count BIGINT NOT NULL DEFAULT 0,
    last_called_at TIMESTAMPTZ,
    last_error TEXT NOT NULL DEFAULT '',
    last_error_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (owner_id, project_id, script_name)
);
ALTER TABLE scheduler_exports ENABLE ROW LEVEL SECURITY;
