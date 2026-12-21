# Production Hardening Checklist

## P0 - Critical Correctness & Safety
- [x] Inspect dirty git tree and preserve all existing user edits
- [ ] Reconcile `scheduler_runs.output` vs `scheduler_results` expiry in Go `PostgresStore` (atomic writes, quota, `auto_delete`, TTL cleanup, `last`/`lastOrStart`/`GetRunValidOutput` parity with `MemoryStore`, safe migrations)
- [ ] Fix `src/lib/sync-queue.ts` and `src/lib/supabase-storage.ts` (looped drain for dependent ops & new arrivals without spinning, conflict handling, offline reload recovery, multi-user scope for online listener, move retries, persisted baselines)
- [ ] Audit worker lease fencing & instance IDs (`server/internal/worker/`, `server/internal/store/`): strict non-empty lease tokens, stop stale executions, prevent false events/metrics/parent-resolution on rejected writes (including children, progress, checkpoint, logs, cancellation, shutdown)

## P1 - Reliability, Testing & Process Hardening
- [ ] Add isolated disposable PostgreSQL integration test harness & CI workflow (concurrency, rollback, reconnect, expiry, idempotency, parent/child recovery)
- [ ] Add/verify tests for restart recovery, checkpoint resume, cron misfire, bounded retry with jitter, and cancellation
- [ ] Audit process executor timeout, resource limits, leaks, subprocess & temp cleanup
- [ ] Review database queries, indexes, pagination, connection pools, timeouts, contention, and batched cleanup (migrations + Go store)

## P2 - Observability, Benchmarks & Test Stabilization
- [ ] Run reproducible bounded Go benchmarks (1/2/4/8 workers, 100/1000/10000 jobs where resources permit) and write `server/BENCHMARK.md`
- [ ] Improve metrics, structured logs without sensitive values, and liveness/readiness endpoints
- [ ] Stabilize Vitest/MCP and separate signed-in live Apps tests from offline suite without losing coverage

## P3 - Refactoring, Docs & Final Verification
- [ ] Targeted tested refactoring only, preserve public APIs
- [ ] Align `server/openapi.json`, module docs, `README.md`, `server/README.md`, `AUTOLANG_AGENT_GUIDE.md` (if touched), and write `server/PRODUCTION_CHECKLIST.md`
- [ ] Sequential verification: `go test`, `go vet`, `go test -race`, `go test -bench=. -benchmem`, `npm run typecheck`, `npm test`, `npm run test:autolang`, `npm run build`
