package serverapp

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"

	"webos-autolang-scheduler/internal/ai"
	"webos-autolang-scheduler/internal/api"
	"webos-autolang-scheduler/internal/cache"
	"webos-autolang-scheduler/internal/cloud"
	"webos-autolang-scheduler/internal/executor"
	"webos-autolang-scheduler/internal/httpguard"
	"webos-autolang-scheduler/internal/monitor"
	"webos-autolang-scheduler/internal/notify"
	"webos-autolang-scheduler/internal/scheduler"
	"webos-autolang-scheduler/internal/store"
	"webos-autolang-scheduler/internal/tempfs"
	"webos-autolang-scheduler/internal/trial"
	"webos-autolang-scheduler/internal/worker"
)

func parseTokens() map[string]string {
	tokens := map[string]string{}
	if tok := strings.TrimSpace(os.Getenv("SCHEDULER_API_TOKEN")); tok != "" {
		owner := strings.TrimSpace(os.Getenv("SCHEDULER_OWNER_ID"))
		if owner == "" {
			owner = "default-owner"
		}
		tokens[tok] = owner
	}
	if raw := strings.TrimSpace(os.Getenv("SCHEDULER_API_TOKENS")); raw != "" {
		for _, pair := range strings.Split(raw, ",") {
			parts := strings.SplitN(strings.TrimSpace(pair), ":", 2)
			if len(parts) == 2 && parts[0] != "" && parts[1] != "" {
				tokens[strings.TrimSpace(parts[0])] = strings.TrimSpace(parts[1])
			}
		}
	}
	return tokens
}

func envInt(key string, fallback int) int {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return fallback
	}
	return v
}

func envInt64(key string, fallback int64) int64 {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	v, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || v <= 0 {
		return fallback
	}
	return v
}

func parseCORSOrigins() []string {
	raw := strings.TrimSpace(os.Getenv("SCHEDULER_CORS_ORIGINS"))
	if raw == "" || raw == "*" {
		return []string{"*"}
	}
	out := make([]string, 0)
	for _, part := range strings.Split(raw, ",") {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	if len(out) == 0 {
		return []string{"*"}
	}
	return out
}

func Run() {
	if len(os.Args) > 1 && os.Args[1] == executor.SubprocessArg {
		executor.RunSubprocess()
		return
	}
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8787"
	}

	tokens := parseTokens()
	storeKind := strings.ToLower(strings.TrimSpace(os.Getenv("SCHEDULER_STORE")))
	dsn := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if storeKind == "" {
		if dsn != "" {
			storeKind = "postgres"
		} else {
			storeKind = "memory"
		}
	}

	var st store.Store
	var closeStore func()
	switch storeKind {
	case "postgres", "postgresql":
		if dsn == "" {
			log.Fatalf("[scheduler-server] SCHEDULER_STORE=postgres yêu cầu biến DATABASE_URL")
		}
		driver := strings.TrimSpace(os.Getenv("SCHEDULER_PG_DRIVER"))
		pg, err := store.NewPostgresStore(driver, dsn)
		if err != nil {
			log.Fatalf("[scheduler-server] lỗi khởi tạo PostgresStore: %v", err)
		}
		st = pg
		closeStore = func() { _ = pg.Close() }
		log.Printf("[scheduler-server] using PostgreSQL store")
	default:
		st = store.NewMemoryStore()
		log.Printf("[scheduler-server] using in-memory store")
	}
	if closeStore != nil {
		defer closeStore()
	}

	st.SetQuotaBytes(envInt64("SCHEDULER_QUOTA_BYTES", store.DefaultQuotaBytes))
	limits := store.DefaultSchedulerLimits()
	limits.MaxUserConcurrency = envInt("SCHEDULER_MAX_USER_CONCURRENCY", limits.MaxUserConcurrency)
	limits.MaxChildConcurrency = envInt("SCHEDULER_MAX_CHILD_CONCURRENCY", limits.MaxChildConcurrency)
	limits.MaxCPUHeavyTasks = envInt("SCHEDULER_MAX_CPU_HEAVY_TASKS", limits.MaxCPUHeavyTasks)
	st.SetLimits(limits)

	disp := scheduler.NewDispatcher()
	pollMs := envInt("SCHEDULER_POLL_INTERVAL_MS", 1000)
	leaseSec := envInt("SCHEDULER_LEASE_SECONDS", 60)
	heartbeatSec := envInt("SCHEDULER_HEARTBEAT_SECONDS", 15)
	cleanupSec := envInt("SCHEDULER_CLEANUP_INTERVAL_SECONDS", 60)
	shutdownGraceSec := envInt("SCHEDULER_SHUTDOWN_GRACE_SECONDS", 10)
	workerCount := envInt("SCHEDULER_WORKERS", 3)
	maxWorkers := envInt("SCHEDULER_MAX_WORKERS", 4)
	if workerCount > maxWorkers && maxWorkers > 0 {
		workerCount = maxWorkers
	}
	resMonitor := monitor.New(workerCount)
	executorPath := strings.TrimSpace(os.Getenv("SCHEDULER_EXECUTOR_PATH"))
	if executorPath == "" {
		executorPath = "./bin/autolang-executor"
	}
	executorPath, executorArgs, err := executor.ResolveCommand(executorPath)
	if err != nil {
		log.Printf("[scheduler-server] ERROR schedules cannot run: %v", err)
	} else {
		log.Printf("[scheduler-server] schedules run with %s %v", executorPath, executorArgs)
	}

	cacheQuota := envInt64("SCHEDULER_CACHE_QUOTA_BYTES", cache.DefaultQuotaBytes)
	cacheMaxTTL := envInt("SCHEDULER_CACHE_MAX_TTL_SECONDS", cache.DefaultMaxTTLSecond)
	cacheStore := cache.NewMemoryCache(cacheQuota, cacheMaxTTL)

	tempCfg := tempfs.Config{
		RootDir:    tempfs.DefaultRoot(),
		QuotaBytes: envInt64("SCHEDULER_TEMP_QUOTA_BYTES", tempfs.DefaultQuotaMB*1024*1024),
		MaxFiles:   envInt("SCHEDULER_TEMP_MAX_FILES", tempfs.DefaultMaxFiles),
		MaxRead:    tempfs.DefaultMaxRead,
	}
	if cleaned := tempfs.CleanupStale(tempCfg.RootDir, 10*time.Minute); cleaned > 0 {
		log.Printf("[scheduler-server] cleaned %d stale temp directories on startup", cleaned)
	}

	// Signal-aware shutdown contexts:
	// acceptCtx stops new task claims immediately on SIGTERM/SIGINT.
	// execCtx stays alive during the grace window so active jobs can complete cleanly.
	sigCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	acceptCtx, cancelAccept := context.WithCancel(context.Background())
	execCtx, cancelExec := context.WithCancel(context.Background())
	defer cancelAccept()
	defer cancelExec()

	go func() {
		ticker := time.NewTicker(time.Duration(cleanupSec) * time.Second)
		monTicker := time.NewTicker(5 * time.Second)
		defer ticker.Stop()
		defer monTicker.Stop()
		for {
			select {
			case <-acceptCtx.Done():
				return
			case now := <-monTicker.C:
				resMonitor.Sample(now.UTC())
			case <-ticker.C:
				cacheStore.CleanupExpired()
				tempfs.CleanupStale(tempCfg.RootDir, 15*time.Minute)
			}
		}
	}()

	engine := scheduler.NewEngine(st, disp, scheduler.Config{
		PollInterval:    time.Duration(pollMs) * time.Millisecond,
		LeaseInterval:   15 * time.Second,
		CleanupInterval: time.Duration(cleanupSec) * time.Second,
	})
	engine.Start(acceptCtx)

	var cloudBridge executor.CloudBridge
	if sb, err := cloud.NewSupabaseBridgeFromEnv(); err != nil {
		log.Printf("[scheduler-server] OsCloud disabled: %v", err)
	} else if sb != nil {
		cloudBridge = sb
		log.Printf("[scheduler-server] OsCloud connected to Supabase Storage & KV")
	} else {
		log.Printf("[scheduler-server] OsCloud disabled (SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set)")
	}

	var aiCounter ai.Counter
	if c, ok := st.(ai.Counter); ok {
		aiCounter = c
	}
	aiSvc := ai.FromEnv(aiCounter)
	var aiBridge executor.AIBridge
	if aiSvc.Configured() {
		aiBridge = aiServiceBridge{svc: aiSvc}
		log.Printf("[scheduler-server] OsAi enabled, providers %s, %d calls a day", strings.Join(aiSvc.ProviderNames(), ", "), aiSvc.DailyLimit)
	} else {
		log.Printf("[scheduler-server] OsAi disabled (%s)", aiSvc.DisabledReason())
	}

	var notifySvc *notify.Service
	var notifyBridge executor.NotifyBridge
	if ns, ok := st.(notify.Store); ok {
		initCtx, cancelInit := context.WithTimeout(context.Background(), 15*time.Second)
		if err := ns.EnsureNotifySchema(initCtx); err != nil {
			log.Printf("[scheduler-server] OsNotify disabled (schema error): %v", err)
		} else {
			cand := notify.FromEnv(ns)
			if err := cand.Init(initCtx); err != nil {
				log.Printf("[scheduler-server] OsNotify disabled (init error): %v", err)
			} else {
				notifySvc = cand
				notifySvc.Start(acceptCtx)
				notifyBridge = notifyServiceBridge{svc: notifySvc}
				log.Printf("[scheduler-server] OsNotify enabled (%d notifications a day)", notifySvc.DailyLimit)
			}
		}
		cancelInit()
	} else {
		log.Printf("[scheduler-server] OsNotify disabled (store does not support notifications)")
	}

	procExec := executor.NewProcessExecutor(executorPath)
	procExec.Args = executorArgs
	procExec.Services = &executor.RuntimeServices{
		Cache:      cacheStore,
		TempConfig: tempCfg,
		Cloud:      cloudBridge,
		HTTP:       httpguard.NewClient(),
		Tasks:      worker.NewTaskBridge(st),
		AI:         aiBridge,
		Notify:     notifyBridge,
	}

	pool := worker.NewPool(
		st,
		procExec,
		disp,
		worker.PoolConfig{
			Workers:           workerCount,
			PollInterval:      time.Duration(pollMs) * time.Millisecond,
			LeaseDuration:     time.Duration(leaseSec) * time.Second,
			HeartbeatInterval: time.Duration(heartbeatSec) * time.Second,
			Monitor:           resMonitor,
			AcceptCtx:         acceptCtx,
		},
	)
	pool.Start(execCtx)

	apiSrv := api.NewServer(st, tokens)
	apiSrv.Cache = cacheStore
	apiSrv.AI = aiSvc
	apiSrv.Notify = notifySvc
	apiSrv.Dispatcher = disp
	apiSrv.WakeWorkers = pool.Wake
	apiSrv.Monitor = resMonitor
	apiSrv.AllowedOrigins = parseCORSOrigins()
	apiSrv.Trial = &trial.Runner{
		NewExecutor: func(services *executor.RuntimeServices) worker.JobExecutor {
			trialExec := executor.NewProcessExecutor(executorPath)
			trialExec.Args = executorArgs
			trialExec.Services = services
			return trialExec
		},
		TempConfig: tempCfg,
		HTTP:       httpguard.NewClient(),
		HasCloud:   cloudBridge != nil,
		HasAI:      aiSvc.Configured(),
	}
	apiSrv.StoreKind = storeKind
	apiSrv.WorkerCount = workerCount
	apiSrv.TempRoot = tempCfg.RootDir
	if es, ok := st.(api.ExportStore); ok {
		initCtx, cancelInit := context.WithTimeout(context.Background(), 15*time.Second)
		if err := es.EnsureExportSchema(initCtx); err != nil {
			log.Printf("[scheduler-server] exported schedules disabled (schema error): %v", err)
		} else {
			// Keep one worker free of outside calls so the owner's schedules still start on time.
			apiSrv.EnableExports(es, workerCount-1)
		}
		cancelInit()
	}

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           apiSrv,
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		<-sigCtx.Done()
		log.Printf("[scheduler-server] SIGTERM/SIGINT received: stopping new claims...")
		cancelAccept()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
		// Allow in-flight workers a grace window before cancelling execution & requeueing.
		timer := time.NewTimer(time.Duration(shutdownGraceSec) * time.Second)
		defer timer.Stop()
		<-timer.C
		cancelExec()
	}()

	log.Printf("[scheduler-server] Go API listening on :%s (workers=%d, executor=%s)", port, workerCount, executorPath)
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("server failed: %v", err)
	}
	pool.Wait()
	log.Printf("[scheduler-server] stopped")
}

type aiServiceBridge struct{ svc *ai.Service }

func (b aiServiceBridge) Ask(ctx context.Context, ownerID, _, prompt, system string, maxTokens int, jsonMode, public bool) (string, error) {
	text, _, err := b.svc.Ask(ctx, ownerID, ai.Request{
		Prompt:    prompt,
		System:    system,
		MaxTokens: maxTokens,
		JSON:      jsonMode,
		Timeout:   ai.ScheduleTimeout,
		Public:    public,
	})
	return text, err
}

func (b aiServiceBridge) Remaining(ctx context.Context, ownerID string) (int, error) {
	usage, err := b.svc.Usage(ctx, ownerID)
	if err != nil {
		return 0, err
	}
	return usage.Remaining, nil
}

type notifyServiceBridge struct{ svc *notify.Service }

func (b notifyServiceBridge) Send(ctx context.Context, ownerID, projectID, scriptName, runID, title, body, key string) (bool, error) {
	return b.svc.Send(ctx, ownerID, projectID, scriptName, runID, title, body, key)
}
