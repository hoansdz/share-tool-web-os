package worker

import (
	"context"
	"testing"
	"time"

	"webos-autolang-scheduler/internal/executor"
	"webos-autolang-scheduler/internal/scheduler"
	"webos-autolang-scheduler/internal/store"
)

func TestStaleWorkerRejectedWithoutFalseEventsOrMetrics(t *testing.T) {
	st := store.NewMemoryStore()
	disp := scheduler.NewDispatcher()
	eventsCh, unsub := disp.Subscribe("owner-fence")
	defer unsub()

	st.CreateDeployment(store.CreateDeploymentInput{
		OwnerID:   "owner-fence",
		ProjectID: "proj-fence",
		Schedules: []struct {
			Name     string                `json:"name"`
			Source   string                `json:"source"`
			Manifest *store.ScriptManifest `json:"manifest,omitempty"`
		}{
			{
				Name:   "job",
				Source: "setOutput(data = \"{}\")",
				Manifest: &store.ScriptManifest{
					Version: 1,
					Execution: &store.ExecutionConfig{
						Recovery:          "resume",
						Retry:             3,
						RetryDelaySeconds: 1,
					},
				},
			},
		},
	})

	res, err := st.Execute(store.ExecuteInput{
		OwnerID:    "owner-fence",
		ProjectID:  "proj-fence",
		ScriptName: "job",
		TaskName:   "stale-test",
		Operation:  "start",
	})
	if err != nil {
		t.Fatalf("execute failed: %v", err)
	}

	now := time.Now().UTC()
	staleJob := st.ClaimNextQueuedRunAt("instA:worker-1", 1*time.Second, now)
	if staleJob == nil || staleJob.Run.ID != res.RunID {
		t.Fatalf("expected stale worker claim")
	}

	// Expire lease and let Worker B reclaim it with a brand-new lease token
	st.RecoverExpiredLeases(now.Add(5 * time.Second))
	st.PromoteRetryWaitRuns(now.Add(10 * time.Second))
	activeJob := st.ClaimNextQueuedRunAt("instB:worker-1", 60*time.Second, now.Add(11*time.Second))
	if activeJob == nil || activeJob.Run.ID != res.RunID {
		t.Fatalf("expected active worker claim")
	}

	// Run staleWorker.executeJob with the old ClaimedJob (stale lease token)
	staleWorker := &Worker{
		ID:                "instA:worker-1",
		Store:             st,
		Dispatcher:        disp,
		HeartbeatInterval: 10 * time.Second,
		LeaseDuration:     10 * time.Second,
		Executor: &fakeExecutor{
			fn: func(_ context.Context, req executor.ExecutionRequest, emit executor.EventEmitter) executor.ExecutionResult {
				emit(executor.StreamEvent{Type: "progress", Progress: 80, Message: "stale-progress"})
				return executor.ExecutionResult{
					TaskID:     req.TaskID,
					RunID:      req.RunID,
					Status:     "COMPLETED",
					Progress:   100,
					HasOutput:  true,
					OutputJSON: `{"stale":true}`,
				}
			},
		},
	}

	staleWorker.executeJob(context.Background(), staleJob)

	// Run must still belong to instB:worker-1 and remain RUNNING
	run, ok := st.GetRun("owner-fence", res.RunID)
	if !ok {
		t.Fatalf("run not found")
	}
	if run.Status != store.StatusRunning || run.WorkerID != "instB:worker-1" {
		t.Fatalf("stale worker corrupted run state: status=%s worker=%s", run.Status, run.WorkerID)
	}
	if run.Progress != 0 {
		t.Fatalf("stale worker corrupted progress: %d", run.Progress)
	}

	// Must have NO false error/output/progress events published after the initial "run" event
	for {
		select {
		case ev := <-eventsCh:
			if ev.Type == "error" || ev.Type == "output" || ev.Type == "progress" {
				t.Fatalf("stale worker emitted false event: type=%s payload=%v", ev.Type, ev.Payload)
			}
		default:
			goto doneEvents
		}
	}
doneEvents:

	// Must have NO false execution metrics recorded for the rejected completion
	metrics := st.GetMetricSummary("owner-fence", "job")
	if len(metrics) != 0 {
		t.Fatalf("stale worker recorded false metrics: %+v", metrics)
	}
}
