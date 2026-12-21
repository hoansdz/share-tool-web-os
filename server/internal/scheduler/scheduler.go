package scheduler

import (
	"context"
	"log"
	"time"

	"webos-autolang-scheduler/internal/store"
)

// Config controls scheduler tick intervals.
type Config struct {
	PollInterval    time.Duration
	LeaseInterval   time.Duration
	CleanupInterval time.Duration
}

// Engine drives due-task enqueueing, lease recovery, and storage cleanup.
type Engine struct {
	Store      store.Store
	Dispatcher *Dispatcher
	Config     Config
}

func NewEngine(st store.Store, disp *Dispatcher, cfg Config) *Engine {
	if cfg.PollInterval <= 0 {
		cfg.PollInterval = time.Second
	}
	if cfg.LeaseInterval <= 0 {
		cfg.LeaseInterval = 15 * time.Second
	}
	if cfg.CleanupInterval <= 0 {
		cfg.CleanupInterval = time.Minute
	}
	return &Engine{
		Store:      st,
		Dispatcher: disp,
		Config:     cfg,
	}
}

// Start runs all scheduler background loops until ctx is cancelled.
func (e *Engine) Start(ctx context.Context) {
	go e.runDueLoop(ctx)
	go e.runLeaseLoop(ctx)
	go StartCleanupLoop(ctx, e.Store, e.Config.CleanupInterval)
}

func (e *Engine) runDueLoop(ctx context.Context) {
	// Immediate pass on startup to recover tasks due while the server was down.
	if n := e.Store.EnqueueDueTasks(time.Now().UTC()); n > 0 {
		log.Printf("[scheduler-engine] enqueued %d due tasks on startup", n)
	}
	ticker := time.NewTicker(e.Config.PollInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			if n := e.Store.EnqueueDueTasks(now.UTC()); n > 0 {
				log.Printf("[scheduler-engine] enqueued %d due tasks", n)
			}
		}
	}
}

func (e *Engine) runLeaseLoop(ctx context.Context) {
	ticker := time.NewTicker(e.Config.LeaseInterval)
	defer ticker.Stop()

	// Immediate recovery pass on startup for expired leases, retry wait, and waiting parents.
	now := time.Now().UTC()
	if n := e.Store.RecoverExpiredLeases(now); n > 0 {
		log.Printf("[scheduler-engine] recovered %d expired run leases on startup", n)
	}
	if n := e.Store.PromoteRetryWaitRuns(now); n > 0 {
		log.Printf("[scheduler-engine] promoted %d retry-wait runs on startup", n)
	}
	if n := e.Store.ResolveWaitingParents(now); n > 0 {
		log.Printf("[scheduler-engine] woke %d waiting parent runs on startup", n)
	}

	for {
		select {
		case <-ctx.Done():
			return
		case tick := <-ticker.C:
			t := tick.UTC()
			if n := e.Store.RecoverExpiredLeases(t); n > 0 {
				log.Printf("[scheduler-engine] recovered %d expired run leases", n)
			}
			if n := e.Store.PromoteRetryWaitRuns(t); n > 0 {
				log.Printf("[scheduler-engine] promoted %d retry-wait runs", n)
			}
			if n := e.Store.ResolveWaitingParents(t); n > 0 {
				log.Printf("[scheduler-engine] woke %d waiting parent runs", n)
			}
		}
	}
}
