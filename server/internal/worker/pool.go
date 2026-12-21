package worker

import (
	"context"
	"fmt"
	"sync"
	"time"

	"webos-autolang-scheduler/internal/monitor"
	"webos-autolang-scheduler/internal/scheduler"
	"webos-autolang-scheduler/internal/store"
)

// PoolConfig configures worker concurrency and lease timing.
type PoolConfig struct {
	Workers           int
	PollInterval      time.Duration
	LeaseDuration     time.Duration
	HeartbeatInterval time.Duration
	Monitor           *monitor.Monitor
	AcceptCtx         context.Context
}

// Pool manages a set of background Workers with dynamic concurrency & graceful shutdown.
type Pool struct {
	workers []*Worker
	wg      sync.WaitGroup
}

func NewPool(st store.Store, exec JobExecutor, disp *scheduler.Dispatcher, cfg PoolConfig) *Pool {
	count := cfg.Workers
	if count <= 0 {
		count = 2
	}
	workers := make([]*Worker, 0, count)
	for i := 0; i < count; i++ {
		workers = append(workers, &Worker{
			ID:                fmt.Sprintf("worker-%d", i+1),
			Index:             i,
			Store:             st,
			Executor:          exec,
			Dispatcher:        disp,
			Monitor:           cfg.Monitor,
			PollInterval:      cfg.PollInterval,
			LeaseDuration:     cfg.LeaseDuration,
			HeartbeatInterval: cfg.HeartbeatInterval,
			AcceptCtx:         cfg.AcceptCtx,
		})
	}
	return &Pool{workers: workers}
}

func (p *Pool) Start(ctx context.Context) {
	for _, w := range p.workers {
		p.wg.Add(1)
		go func(wk *Worker) {
			defer p.wg.Done()
			wk.Run(ctx)
		}(w)
	}
}

func (p *Pool) Wait() {
	p.wg.Wait()
}
