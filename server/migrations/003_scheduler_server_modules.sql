-- Migration 003: Server-only modules (schedule/libs/*) for Autolang Scheduler deployments
-- Safe and idempotent for existing PostgreSQL / Supabase databases.
-- Old deployments continue working with an empty server_modules object.

ALTER TABLE scheduler_scripts
    ADD COLUMN IF NOT EXISTS server_modules JSONB NOT NULL DEFAULT '{}'::jsonb;
