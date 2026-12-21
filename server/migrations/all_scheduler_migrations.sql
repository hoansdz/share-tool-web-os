-- WebOS Autolang Scheduler — Consolidated SQL Migration (001 + 002 + 003)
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
