package worker

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"sync"
	"time"

	"webos-autolang-scheduler/internal/monitor"
	"webos-autolang-scheduler/internal/scheduler"
	"webos-autolang-scheduler/internal/store"
)

func makeInstanceID() string {
	host, _ := os.Hostname()
	if host == "" {
		host = "node"
	}
	buf := make([]byte, 4)
	_, _ = rand.Read(buf)
	return fmt.Sprintf("%s-%s", host, hex.EncodeToString(buf))
}

// PoolConfig configures worker concurrency and lease timing.
type PoolConfig struct {
	InstanceID        string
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
	wake    chan struct{}
	wg      sync.WaitGroup
}

func NewPool(st store.Store, exec JobExecutor, disp *scheduler.Dispatcher, cfg PoolConfig) *Pool {
	count := cfg.Workers
	if count <= 0 {
		count = 2
	}
	instID := cfg.InstanceID
	if instID == "" {
		instID = makeInstanceID()
	}
	workers := make([]*Worker, 0, count)
	wake := make(chan struct{}, count)
	for i := 0; i < count; i++ {
		workers = append(workers, &Worker{
			ID:                fmt.Sprintf("%s:worker-%d", instID, i+1),
			Index:             i,
			Store:             st,
			Executor:          exec,
			Dispatcher:        disp,
			Monitor:           cfg.Monitor,
			PollInterval:      cfg.PollInterval,
			LeaseDuration:     cfg.LeaseDuration,
			HeartbeatInterval: cfg.HeartbeatInterval,
			Wake:              wake,
			AcceptCtx:         cfg.AcceptCtx,
		})
	}
	return &Pool{workers: workers, wake: wake}
}

// Wake makes an idle worker look for a queued run now instead of at its next poll.
// It never blocks; busy workers look again by themselves when they finish.
func (p *Pool) Wake() {
	select {
	case p.wake <- struct{}{}:
	default:
	}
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
