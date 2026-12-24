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
