package worker

import (
	"context"
	"testing"
	"time"

	"webos-autolang-scheduler/internal/executor"
	"webos-autolang-scheduler/internal/scheduler"
	"webos-autolang-scheduler/internal/store"
)

type fakeExecutor struct {
	fn func(ctx context.Context, req executor.ExecutionRequest, emit executor.EventEmitter) executor.ExecutionResult
}

func (f *fakeExecutor) Execute(ctx context.Context, req executor.ExecutionRequest, emit executor.EventEmitter) executor.ExecutionResult {
	return f.fn(ctx, req, emit)
}

func TestWorkerPoolStreamsProgressLogsAndOutput(t *testing.T) {
	st := store.NewMemoryStore()
	disp := scheduler.NewDispatcher()
	eventsCh, unsub := disp.Subscribe("owner-1")
	defer unsub()

	st.CreateDeployment(store.CreateDeploymentInput{
		OwnerID:   "owner-1",
		ProjectID: "proj-1",
		Schedules: []struct {
			Name     string                `json:"name"`
			Source   string                `json:"source"`
			Manifest *store.ScriptManifest `json:"manifest,omitempty"`
		}{
			{Name: "sum", Source: "setOutput(data = \"{}\")", Manifest: &store.ScriptManifest{Version: 1}},
		},
	})

	res, err := st.Execute(store.ExecuteInput{
		OwnerID:    "owner-1",
		ProjectID:  "proj-1",
		ScriptName: "sum",
		TaskName:   "run-1",
		Operation:  "start",
		Input:      map[string]any{"x": float64(2)},
	})
	if err != nil {
		t.Fatalf("execute failed: %v", err)
	}

	exec := &fakeExecutor{
		fn: func(_ context.Context, req executor.ExecutionRequest, emit executor.EventEmitter) executor.ExecutionResult {
			emit(executor.StreamEvent{Type: "log", Log: &executor.LogEntry{Level: "info", Message: "starting"}})
			emit(executor.StreamEvent{Type: "progress", Progress: 50, Message: "halfway"})
			emit(executor.StreamEvent{Type: "checkpoint", Checkpoint: "{\"step\":1}"})
			return executor.ExecutionResult{
				TaskID:     req.TaskID,
				RunID:      req.RunID,
				Status:     "COMPLETED",
				Progress:   100,
				HasOutput:  true,
				OutputJSON: `{"result":4}`,
			}
		},
	}

	ctx, cancel := context.WithCancel(context.Background())
	pool := NewPool(st, exec, disp, PoolConfig{
		Workers:           1,
		PollInterval:      20 * time.Millisecond,
		LeaseDuration:     10 * time.Second,
		HeartbeatInterval: 5 * time.Second,
	})
	pool.Start(ctx)

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		run, ok := st.GetRun("owner-1", res.RunID)
		if ok && run.Status == store.StatusCompleted {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	cancel()
	pool.Wait()

	run, ok := st.GetRun("owner-1", res.RunID)
	if !ok || run.Status != store.StatusCompleted {
		t.Fatalf("expected completed run, got %+v", run)
	}
	if run.Checkpoint != "{\"step\":1}" {
		t.Fatalf("expected checkpoint persisted, got %q", run.Checkpoint)
	}
	logs, _ := st.GetRunLogs("owner-1", res.RunID)
	if len(logs) != 1 || logs[0].Message != "starting" {
		t.Fatalf("expected 1 log entry, got %+v", logs)
	}
	out, exists, expired := st.GetRunValidOutput("owner-1", res.RunID, time.Now().UTC())
	if !exists || expired || out == nil {
		t.Fatalf("expected valid output, got exists=%v expired=%v out=%v", exists, expired, out)
	}

	// Verify SSE dispatcher received events
	seenOutput := false
	for {
		select {
		case ev := <-eventsCh:
			if ev.Type == "output" {
				seenOutput = true
			}
		default:
			if !seenOutput {
				t.Fatalf("expected dispatcher to emit output event")
			}
			return
		}
	}
}

func TestWakeStartsAQueuedRunWithoutWaitingForThePoll(t *testing.T) {
	st := store.NewMemoryStore()
	in := store.CreateDeploymentInput{OwnerID: "o", ProjectID: "p"}
	in.Schedules = append(in.Schedules, struct {
		Name     string                `json:"name"`
		Source   string                `json:"source"`
		Manifest *store.ScriptManifest `json:"manifest,omitempty"`
	}{"job", "x", &store.ScriptManifest{Version: 1}})
	st.CreateDeployment(in)

	started := make(chan struct{}, 1)
	pool := NewPool(st, &fakeExecutor{
		fn: func(_ context.Context, req executor.ExecutionRequest, _ executor.EventEmitter) executor.ExecutionResult {
			started <- struct{}{}
			return executor.ExecutionResult{TaskID: req.TaskID, RunID: req.RunID, Status: "COMPLETED"}
		},
	}, scheduler.NewDispatcher(), PoolConfig{
		Workers: 2, PollInterval: time.Hour, LeaseDuration: time.Minute, HeartbeatInterval: time.Minute,
	})
	ctx, cancel := context.WithCancel(context.Background())
	defer func() { cancel(); pool.Wait() }()
	pool.Start(ctx)
	time.Sleep(50 * time.Millisecond) // let both workers find an empty queue

	if _, err := st.Execute(store.ExecuteInput{OwnerID: "o", ProjectID: "p", ScriptName: "job", TaskName: "t", Operation: "start"}); err != nil {
		t.Fatal(err)
	}
	pool.Wake()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("no worker woke up")
	}
}
