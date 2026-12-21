package worker

import (
	"context"
	"fmt"
	"runtime"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"webos-autolang-scheduler/internal/executor"
	"webos-autolang-scheduler/internal/store"
)

func runPoolThroughput(b *testing.B, workerCount, jobCount int) {
	b.Helper()
	b.ReportAllocs()

	for iter := 0; iter < b.N; iter++ {
		st := store.NewMemoryStore()
		st.SetLimits(store.SchedulerLimits{
			MaxChildConcurrency: workerCount,
			MaxChildrenPerRun:   50,
			MaxDepth:            3,
			MaxTasksPerTree:     100,
			MaxUserConcurrency:  workerCount,
			MaxRetry:            3,
		})
		st.CreateDeployment(store.CreateDeploymentInput{
			OwnerID:   "bench-owner",
			ProjectID: "bench-proj",
			Schedules: []struct {
				Name     string                `json:"name"`
				Source   string                `json:"source"`
				Manifest *store.ScriptManifest `json:"manifest,omitempty"`
			}{
				{
					Name:   "noop",
					Source: "setOutput(data = \"{}\")",
					Manifest: &store.ScriptManifest{
						Version: 1,
						Execution: &store.ExecutionConfig{
							MaxTasks:      jobCount + 10,
							MaxConcurrent: workerCount,
						},
					},
				},
			},
		})

		for i := 0; i < jobCount; i++ {
			if _, err := st.Execute(store.ExecuteInput{
				OwnerID:    "bench-owner",
				ProjectID:  "bench-proj",
				ScriptName: "noop",
				TaskName:   fmt.Sprintf("job-%d", i),
				Operation:  "start",
			}); err != nil {
				b.Fatalf("enqueue %d failed: %v", i, err)
			}
		}

		var completed atomic.Int64
		var doneOnce sync.Once
		doneCh := make(chan struct{})
		exec := &fakeExecutor{
			fn: func(_ context.Context, req executor.ExecutionRequest, _ executor.EventEmitter) executor.ExecutionResult {
				return executor.ExecutionResult{
					TaskID:     req.TaskID,
					RunID:      req.RunID,
					Status:     "COMPLETED",
					Progress:   100,
					HasOutput:  true,
					OutputJSON: `{"ok":true}`,
				}
			},
		}

		ctx, cancel := context.WithCancel(context.Background())
		baseGoroutines := runtime.NumGoroutine()
		start := time.Now()
		pool := NewPool(st, &countingExecutor{inner: exec, completed: &completed, target: int64(jobCount), onDone: func() {
			doneOnce.Do(func() { close(doneCh) })
		}}, nil, PoolConfig{
			Workers:           workerCount,
			PollInterval:      1 * time.Millisecond,
			LeaseDuration:     30 * time.Second,
			HeartbeatInterval: 10 * time.Second,
		})
		pool.Start(ctx)

		select {
		case <-doneCh:
		case <-time.After(30 * time.Second):
			cancel()
			pool.Wait()
			b.Fatalf("timeout waiting for %d jobs with %d workers (completed=%d)", jobCount, workerCount, completed.Load())
		}
		elapsed := time.Since(start)
		cancel()
		pool.Wait()
		goroutineDelta := runtime.NumGoroutine() - baseGoroutines
		throughput := float64(jobCount) / elapsed.Seconds()
		b.ReportMetric(throughput, "jobs/sec")
		b.ReportMetric(float64(goroutineDelta), "goroutine_delta")
	}
}

type countingExecutor struct {
	inner     JobExecutor
	completed *atomic.Int64
	target    int64
	onDone    func()
}

func (c *countingExecutor) Execute(ctx context.Context, req executor.ExecutionRequest, emit executor.EventEmitter) executor.ExecutionResult {
	res := c.inner.Execute(ctx, req, emit)
	if c.completed.Add(1) >= c.target {
		c.onDone()
	}
	return res
}

func BenchmarkWorkerPool(b *testing.B) {
	cases := []struct {
		workers int
		jobs    int
	}{
		{1, 100},
		{2, 100},
		{4, 100},
		{8, 100},
		{1, 1000},
		{2, 1000},
		{4, 1000},
		{8, 1000},
		{4, 10000},
		{8, 10000},
	}
	for _, tc := range cases {
		name := fmt.Sprintf("w%d_j%d", tc.workers, tc.jobs)
		b.Run(name, func(b *testing.B) {
			runPoolThroughput(b, tc.workers, tc.jobs)
		})
	}
}
