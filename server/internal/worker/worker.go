package worker

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"webos-autolang-scheduler/internal/executor"
	"webos-autolang-scheduler/internal/monitor"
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
	Index             int
	Store             store.Store
	Executor          JobExecutor
	Dispatcher        *scheduler.Dispatcher
	Monitor           *monitor.Monitor
	PollInterval      time.Duration
	LeaseDuration     time.Duration
	HeartbeatInterval time.Duration
	// Wake cuts the wait for the next poll short when a run was just queued. Nil means polling only.
	Wake      <-chan struct{}
	AcceptCtx context.Context // Cancelled first on SIGTERM to stop claiming new jobs
}

func (w *Worker) Run(execCtx context.Context) {
	poll := w.PollInterval
	if poll <= 0 {
		poll = 500 * time.Millisecond
	}
	acceptCtx := w.AcceptCtx
	if acceptCtx == nil {
		acceptCtx = execCtx
	}
	ticker := time.NewTicker(poll)
	defer ticker.Stop()

	for {
		select {
		case <-acceptCtx.Done():
			return
		case <-execCtx.Done():
			return
		default:
		}

		if w.Monitor != nil && !w.Monitor.CanAcceptTask(w.Index) {
			select {
			case <-acceptCtx.Done():
				return
			case <-execCtx.Done():
				return
			case <-ticker.C:
			}
			continue
		}

		job := w.Store.ClaimNextQueuedRun(w.ID, w.lease())
		if job == nil {
			select {
			case <-acceptCtx.Done():
				return
			case <-execCtx.Done():
				return
			case <-w.Wake:
			case <-ticker.C:
			}
			continue
		}
		w.executeJob(execCtx, job)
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
	leaseToken := job.Run.LeaseToken

	w.publish(ownerID, "run", taskID, runID, map[string]any{
		"status":   store.StatusRunning,
		"progress": 0,
		"workerId": w.ID,
	})

	input := job.Run.InputSnapshot
	serverSDK := ""
	if job.Script.Manifest != nil {
		input = store.ApplySchemaDefaults(job.Script.Manifest.Input, input)
		serverSDK = job.Script.Manifest.ServerSDK
	}
	if input == nil {
		input = map[string]any{}
	}
	inputBytes, _ := json.Marshal(input)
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
		ParentRunID:    job.Run.ParentRunID,
		RootRunID:      job.Run.RootRunID,
		OwnerID:        ownerID,
		ProjectID:      job.Task.ProjectID,
		ScriptName:     job.Script.Name,
		SourcePath:     "schedule/" + job.Script.Name + ".atl",
		Source:         job.Script.Source,
		SharedModules:  job.Script.SharedModules,
		ServerModules:  job.Script.ServerModules,
		ServerSDK:      serverSDK,
		Permissions:    permissions,
		TaskName:       job.Task.TaskName,
		InputJSON:      string(inputBytes),
		Checkpoint:     job.Run.Checkpoint,
		TimeoutSeconds: timeoutSec,
	}

	jobCtx, cancel := context.WithCancel(parentCtx)
	defer cancel()
	var leaseLost atomic.Bool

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
				if !w.Store.RenewLeaseFenced(runID, w.ID, leaseToken, w.lease(), now.UTC()) {
					// Lost lease or token mismatch: stop executing so stale worker does not overwrite state
					leaseLost.Store(true)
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
		if leaseLost.Load() {
			return
		}
		switch ev.Type {
		case "log":
			if ev.Log != nil {
				w.Store.AppendLog(runID, ev.Log.Level, ev.Log.Message)
				w.publish(ownerID, "log", taskID, runID, ev.Log)
			}
		case "progress":
			if w.Store.UpdateRunProgressFenced(runID, w.ID, leaseToken, ev.Progress, ev.Message) {
				w.publish(ownerID, "progress", taskID, runID, map[string]any{
					"progress": ev.Progress,
					"message":  ev.Message,
				})
			}
		case "checkpoint":
			w.Store.UpdateRunCheckpointFenced(runID, w.ID, leaseToken, ev.Checkpoint)
		}
	}

	res := w.Executor.Execute(jobCtx, req, emit)
	close(done)

	now := time.Now().UTC()
	inputBytesLen := int64(len(inputBytes))
	outputBytesLen := int64(len(res.OutputJSON))
	execTarget := job.Run.ExecutionTarget
	if execTarget == "" {
		execTarget = "server"
	}
	recordMetric := func(status store.RunStatus) {
		w.Store.RecordExecutionMetric(store.ExecutionMetric{
			RunID:           runID,
			TaskID:          taskID,
			OwnerID:         ownerID,
			ProjectID:       job.Task.ProjectID,
			ScriptID:        job.Script.ID,
			ScriptName:      job.Script.Name,
			DeploymentID:    job.Run.DeploymentID,
			ExecutionTarget: execTarget,
			CompileMs:       res.CompileMs,
			ExecutionMs:     res.DurationMs,
			TotalDurationMs: res.DurationMs,
			InputBytes:      inputBytesLen,
			OutputBytes:     outputBytesLen,
			Attempt:         job.Run.Attempt,
			Status:          string(status),
			CreatedAt:       now.Format(time.RFC3339),
		})
	}

	switch res.Status {
	case "WAITING_CHILDREN":
		mode := res.WaitMode
		if mode == "" {
			mode = "all"
		}
		requeued, err := w.Store.EnterWaitChildrenFenced(runID, w.ID, leaseToken, mode, res.WaitTargetID, "waiting_children", now)
		if err != nil {
			// Rejected write (lost lease / cancelled / conflict): emit no false event or metric.
			return
		}
		if requeued {
			w.publish(ownerID, "run", taskID, runID, map[string]any{"status": store.StatusQueued, "message": "Tác vụ con đã hoàn tất"})
		} else {
			w.publish(ownerID, "run", taskID, runID, map[string]any{"status": store.StatusWaitingChildren, "message": "Đang chờ tác vụ con hoàn tất"})
		}
		recordMetric(store.StatusWaitingChildren)
	case "COMPLETED":
		var parsedOutput any
		hasOutputPayload := res.HasOutput && strings.TrimSpace(res.OutputJSON) != ""
		if hasOutputPayload {
			if err := json.Unmarshal([]byte(res.OutputJSON), &parsedOutput); err != nil {
				parsedOutput = res.OutputJSON
			}
		}
		// Validate output schema if object
		if job.Script.Manifest != nil && len(job.Script.Manifest.Output) > 0 {
			var validationErr error
			if !hasOutputPayload {
				validationErr = store.ValidateSchemaPayload(job.Script.Manifest.Output, map[string]any{}, "output")
			} else if obj, ok := parsedOutput.(map[string]any); !ok {
				validationErr = fmt.Errorf("%w: output phải là đối tượng JSON", store.ErrInvalidInput)
			} else {
				validationErr = store.ValidateSchemaPayload(job.Script.Manifest.Output, obj, "output")
			}
			if validationErr != nil {
				if failErr := w.Store.FailRunByWorkerFenced(runID, w.ID, leaseToken, store.StatusFailed, validationErr.Error(), now); failErr == nil {
					w.publish(ownerID, "error", taskID, runID, map[string]any{"status": store.StatusFailed, "error": validationErr.Error()})
					_ = w.Store.ResolveWaitingParents(now)
					recordMetric(store.StatusFailed)
				}
				return
			}
		}
		if _, err := w.Store.CompleteRunByWorkerFenced(runID, w.ID, leaseToken, parsedOutput, now); err != nil {
			if errors.Is(err, store.ErrConflict) {
				// Stale worker rejected by lease fence: do not fail the run or emit false events/metrics.
				return
			}
			errMsg := fmt.Sprintf("Không thể lưu kết quả: %v", err)
			if failErr := w.Store.FailRunByWorkerFenced(runID, w.ID, leaseToken, store.StatusFailed, errMsg, now); failErr == nil {
				w.publish(ownerID, "error", taskID, runID, map[string]any{"status": store.StatusFailed, "error": errMsg})
				_ = w.Store.ResolveWaitingParents(now)
				recordMetric(store.StatusFailed)
			}
			return
		}
		// Publish before the bookkeeping below: a synchronous caller is waiting for this event.
		w.publish(ownerID, "output", taskID, runID, map[string]any{
			"status":   store.StatusCompleted,
			"progress": 100,
			"output":   parsedOutput,
		})
		_ = w.Store.ResolveWaitingParents(now)
		recordMetric(store.StatusCompleted)
	case "CANCELLED":
		if leaseLost.Load() {
			return
		}
		// Distinguish graceful system shutdown from user-requested cancellation
		if parentCtx.Err() != nil && !w.Store.IsRunCancelling(runID) {
			if w.Store.RequeueInterruptedRunFenced(runID, w.ID, leaseToken, "Máy chủ khởi động lại", now) {
				w.publish(ownerID, "run", taskID, runID, map[string]any{"status": store.StatusQueued, "message": "Áp dụng chính sách phục hồi khi shutdown"})
				return
			}
			return
		}
		if err := w.Store.FailRunByWorkerFenced(runID, w.ID, leaseToken, store.StatusCancelled, res.Message, now); err != nil {
			return
		}
		w.publish(ownerID, "run", taskID, runID, map[string]any{"status": store.StatusCancelled, "message": res.Message})
		_ = w.Store.ResolveWaitingParents(now)
		recordMetric(store.StatusCancelled)
	case "TIMEOUT":
		if err := w.Store.FailRunByWorkerFenced(runID, w.ID, leaseToken, store.StatusTimeout, res.Error, now); err != nil {
			return
		}
		w.publish(ownerID, "error", taskID, runID, map[string]any{"status": store.StatusTimeout, "error": res.Error})
		_ = w.Store.ResolveWaitingParents(now)
		recordMetric(store.StatusTimeout)
	default:
		msg := res.Error
		if msg == "" {
			msg = res.Message
		}
		if err := w.Store.FailRunByWorkerFenced(runID, w.ID, leaseToken, store.StatusFailed, msg, now); err != nil {
			return
		}
		w.publish(ownerID, "error", taskID, runID, map[string]any{"status": store.StatusFailed, "error": msg})
		_ = w.Store.ResolveWaitingParents(now)
		recordMetric(store.StatusFailed)
	}
}
