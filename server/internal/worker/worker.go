package worker

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"webos-autolang-scheduler/internal/executor"
	"webos-autolang-scheduler/internal/scheduler"
	"webos-autolang-scheduler/internal/store"
)

// JobExecutor abstracts subprocess execution so worker pool can be unit tested
// without requiring a CGO binary on the host machine.
type JobExecutor interface {
	Execute(ctx context.Context, req executor.ExecutionRequest, emit executor.EventEmitter) executor.ExecutionResult
}

// Worker claims queued runs and executes them with heartbeat, cancellation,
// lease fencing, and streaming event dispatch.
type Worker struct {
	ID                string
	Store             store.Store
	Executor          JobExecutor
	Dispatcher        *scheduler.Dispatcher
	PollInterval      time.Duration
	LeaseDuration     time.Duration
	HeartbeatInterval time.Duration
}

func (w *Worker) Run(ctx context.Context) {
	poll := w.PollInterval
	if poll <= 0 {
		poll = 500 * time.Millisecond
	}
	ticker := time.NewTicker(poll)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		default:
		}

		job := w.Store.ClaimNextQueuedRun(w.ID, w.lease())
		if job == nil {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
			continue
		}
		w.executeJob(ctx, job)
	}
}

func (w *Worker) lease() time.Duration {
	if w.LeaseDuration > 0 {
		return w.LeaseDuration
	}
	return 60 * time.Second
}

func (w *Worker) heartbeat() time.Duration {
	if w.HeartbeatInterval > 0 {
		return w.HeartbeatInterval
	}
	return 15 * time.Second
}

func (w *Worker) publish(ownerID, evType, taskID, runID string, payload any) {
	if w.Dispatcher == nil {
		return
	}
	w.Dispatcher.Publish(scheduler.Event{
		Type:    evType,
		OwnerID: ownerID,
		TaskID:  taskID,
		RunID:   runID,
		Payload: payload,
	})
}

func (w *Worker) executeJob(parentCtx context.Context, job *store.ClaimedJob) {
	runID := job.Run.ID
	taskID := job.Task.ID
	ownerID := job.Task.OwnerID

	w.publish(ownerID, "run", taskID, runID, map[string]any{
		"status":   store.StatusRunning,
		"progress": 0,
		"workerId": w.ID,
	})

	inputBytes, _ := json.Marshal(job.Run.InputSnapshot)
	timeoutSec := 300
	if job.Script.Manifest != nil && job.Script.Manifest.Execution != nil && job.Script.Manifest.Execution.TimeoutSeconds > 0 {
		timeoutSec = job.Script.Manifest.Execution.TimeoutSeconds
	}

	var permissions []string
	if job.Script.Manifest != nil {
		permissions = job.Script.Manifest.Permissions
	}

	req := executor.ExecutionRequest{
		TaskID:         taskID,
		RunID:          runID,
		OwnerID:        ownerID,
		ProjectID:      job.Task.ProjectID,
		ScriptName:     job.Script.Name,
		SourcePath:     "schedule/" + job.Script.Name + ".atl",
		Source:         job.Script.Source,
		SharedModules:  job.Script.SharedModules,
		ServerModules:  job.Script.ServerModules,
		Permissions:    permissions,
		TaskName:       job.Task.TaskName,
		InputJSON:      string(inputBytes),
		Checkpoint:     job.Run.Checkpoint,
		TimeoutSeconds: timeoutSec,
	}

	jobCtx, cancel := context.WithCancel(parentCtx)
	defer cancel()

	// Heartbeat & cancellation watcher
	done := make(chan struct{})
	go func() {
		hbTicker := time.NewTicker(w.heartbeat())
		cancelTicker := time.NewTicker(time.Second)
		defer hbTicker.Stop()
		defer cancelTicker.Stop()

		for {
			select {
			case <-done:
				return
			case now := <-hbTicker.C:
				if !w.Store.RenewLease(runID, w.ID, w.lease(), now.UTC()) {
					// Lost lease: stop executing so stale worker does not overwrite state
					cancel()
					return
				}
			case <-cancelTicker.C:
				if w.Store.IsRunCancelling(runID) {
					cancel()
					return
				}
			}
		}
	}()

	emit := func(ev executor.StreamEvent) {
		switch ev.Type {
		case "log":
			if ev.Log != nil {
				w.Store.AppendLog(runID, ev.Log.Level, ev.Log.Message)
				w.publish(ownerID, "log", taskID, runID, ev.Log)
			}
		case "progress":
			if w.Store.UpdateRunProgress(runID, w.ID, ev.Progress, ev.Message) {
				w.publish(ownerID, "progress", taskID, runID, map[string]any{
					"progress": ev.Progress,
					"message":  ev.Message,
				})
			}
		case "checkpoint":
			w.Store.UpdateRunCheckpoint(runID, w.ID, ev.Checkpoint)
		}
	}

	res := w.Executor.Execute(jobCtx, req, emit)
	close(done)

	now := time.Now().UTC()
	switch res.Status {
	case "COMPLETED":
		var parsedOutput any
		if res.HasOutput && res.OutputJSON != "" {
			if err := json.Unmarshal([]byte(res.OutputJSON), &parsedOutput); err != nil {
				parsedOutput = res.OutputJSON
			}
			// Validate output schema if object
			if job.Script.Manifest != nil && len(job.Script.Manifest.Output) > 0 {
				if obj, ok := parsedOutput.(map[string]any); ok {
					if err := store.ValidateSchemaPayload(job.Script.Manifest.Output, obj, "output"); err != nil {
						_ = w.Store.FailRunByWorker(runID, w.ID, store.StatusFailed, err.Error(), now)
						w.publish(ownerID, "error", taskID, runID, map[string]any{"status": store.StatusFailed, "error": err.Error()})
						return
					}
				}
			}
		}
		if _, err := w.Store.CompleteRunByWorker(runID, w.ID, parsedOutput, now); err != nil {
			errMsg := fmt.Sprintf("Không thể lưu kết quả: %v", err)
			_ = w.Store.FailRunByWorker(runID, w.ID, store.StatusFailed, errMsg, now)
			w.publish(ownerID, "error", taskID, runID, map[string]any{"status": store.StatusFailed, "error": errMsg})
			return
		}
		w.publish(ownerID, "output", taskID, runID, map[string]any{
			"status":   store.StatusCompleted,
			"progress": 100,
			"output":   parsedOutput,
		})
	case "CANCELLED":
		_ = w.Store.FailRunByWorker(runID, w.ID, store.StatusCancelled, res.Message, now)
		w.publish(ownerID, "run", taskID, runID, map[string]any{"status": store.StatusCancelled, "message": res.Message})
	case "TIMEOUT":
		_ = w.Store.FailRunByWorker(runID, w.ID, store.StatusTimeout, res.Error, now)
		w.publish(ownerID, "error", taskID, runID, map[string]any{"status": store.StatusTimeout, "error": res.Error})
	default:
		msg := res.Error
		if msg == "" {
			msg = res.Message
		}
		_ = w.Store.FailRunByWorker(runID, w.ID, store.StatusFailed, msg, now)
		w.publish(ownerID, "error", taskID, runID, map[string]any{"status": store.StatusFailed, "error": msg})
	}
}
