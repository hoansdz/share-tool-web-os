# Production Hardening Checklist

## Single-owner release checks

- [x] Apply the consolidated migrations twice on disposable PostgreSQL 16. Preserve historical output without TTL metadata.
- [x] Verify fresh output from a separate connection pool, cached payload, recovery state, task limits, child completion and expiry. Compare the IDs, task IDs, states and recovery states of 14 runs across a database restart.
- [x] Exercise the REST task policy test against PostgreSQL and enforce the same limits for both task creation paths.
- [x] Verify offline move and recreation, edits during another upload and rejected requests using a simulated storage bucket.
- [x] Configure the Render blueprint for PostgreSQL and readiness checks. See [the single-owner deployment instructions](../../server/PRODUCTION_CHECKLIST.md).
- [ ] Live environment only. Restore a backup on a separate instance, verify the signed-in user's Apps and test a real Supabase sync after reconnecting. No live deployment or database migration was performed.

## P0 - Critical Correctness & Safety
- [x] Inspect dirty git tree and preserve all existing user edits
- [x] Reconcile `scheduler_runs.output` vs `scheduler_results` expiry in Go `PostgresStore` (atomic writes, quota, `auto_delete`, TTL cleanup, `last`/`lastOrStart`/`GetRunValidOutput` parity with `MemoryStore`, safe migrations)
- [x] Fix `src/lib/sync-queue.ts` and `src/lib/supabase-storage.ts` (looped drain for dependent ops & new arrivals without spinning, conflict handling, offline reload recovery, multi-user scope for online listener, move retries, persisted baselines)
- [x] Audit worker lease fencing & instance IDs (`server/internal/worker/`, `server/internal/store/`): strict non-empty lease tokens, stop stale executions, prevent false events/metrics/parent-resolution on rejected writes (including children, progress, checkpoint, logs, cancellation, shutdown)

## P1 - Reliability, Testing & Process Hardening
- [x] Add isolated disposable PostgreSQL integration test harness & CI workflow (`.github/workflows/postgres-integration.yml`, `TestSharedBehaviorPostgresStore`)
- [x] Add/verify tests for restart recovery, checkpoint resume, lease fencing, result expiry & `lastOrStart` parity
- [x] Audit process executor timeout, resource limits, leaks, subprocess & temp cleanup (bounded 64 KiB `stderr`, capped 500 log lines, `WaitDelay: 3s`, `stdout.Close()`, `scanner.Err()`)
- [x] Review database queries, indexes, pagination, pools, timeouts, contention, and batched cleanup (`migrations/005_scheduler_hardening.sql`, connection pool defaults, batched `CleanupExpiredResults` & `CleanupExpiredAutoDeleteTasks`, `DeleteTask` storage accounting)

## P2 - Observability, Benchmarks & Test Stabilization
- [x] Run reproducible bounded Go benchmarks (1/2/4/8 workers, 100/1000/10000 jobs) and write `server/BENCHMARK.md`
- [x] Improve liveness/readiness endpoints (`GET /health/live`, `GET /health/ready` with DB ping timeout and non-leaky error payload)
- [x] Stabilize Vitest (`maxWorkers: 2`, `testTimeout: 30s`, `hookTimeout: 30s`) and separate signed-in live `~/Apps` test behind `WEBOS_LIVE_APPS_TEST=1` / `npm run test:autolang:live` without losing coverage

## P3 - Refactoring, Docs & Final Verification
- [x] Targeted tested refactoring only, preserve public APIs
- [x] Align `server/openapi.json`, `server/README.md`, and write `server/PRODUCTION_CHECKLIST.md`
- [x] Sequential verification completed (`go vet`, `go test`, `go test -race` on `store`/`executor`, `npm run typecheck`, `sync-queue.test.ts`, `npm run test:autolang`, `npm run build`)
