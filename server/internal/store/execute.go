package store

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"webos-autolang-scheduler/internal/cron"
)

func normalizeTaskName(raw string) (name string, isAuto bool, err error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "none" {
		return "", true, nil
	}
	if reservedAutoNameRe.MatchString(trimmed) {
		return "", false, fmt.Errorf("%w: tên tác vụ %q dành riêng cho hệ thống", ErrInvalidInput, trimmed)
	}
	return trimmed, false, nil
}

func (s *MemoryStore) findTaskByNameLocked(ownerID, projectID, scriptName, taskName string) *Task {
	for _, t := range s.tasks {
		if t.OwnerID == ownerID && t.ProjectID == projectID && t.ScriptName == scriptName && t.TaskName == taskName {
			return t
		}
	}
	return nil
}

func (s *MemoryStore) buildExecuteResultLocked(
	task *Task,
	run *Run,
	operation string,
	reused bool,
	cached bool,
	now time.Time,
) *ExecuteResult {
	res := &ExecuteResult{
		TaskID:       task.ID,
		ProjectID:    task.ProjectID,
		ScriptName:   task.ScriptName,
		TaskName:     task.TaskName,
		DeploymentID: task.DeploymentID,
		Operation:    operation,
		AutoDelete:   task.AutoDelete,
		IsAutoNamed:  task.IsAutoNamed,
		Reused:       reused,
		Cached:       cached,
		Status:       StatusQueued,
		CreatedAt:    task.CreatedAt,
		UpdatedAt:    task.UpdatedAt,
	}
	if run != nil {
		res.RunID = run.ID
		res.Status = run.Status
		res.Progress = run.Progress
		res.Message = run.Message
		res.Error = run.Error
		if run.DeploymentID != "" {
			res.DeploymentID = run.DeploymentID
		}
		if rec := s.results[run.ID]; rec != nil && rec.ExpiresAt.After(now) {
			res.Output = rec.Output
			exp := rec.ExpiresAt.UTC().Format(time.RFC3339)
			res.ResultExpiresAt = &exp
			res.StoragePath = rec.StoragePath
		}
	}
	return res
}

func (s *MemoryStore) checkValidResultLocked(run *Run, maxAgeSeconds int, now time.Time) (*ResultRecord, bool) {
	if run == nil || run.Status != StatusCompleted {
		return nil, false
	}
	rec := s.results[run.ID]
	if rec == nil {
		return nil, false
	}
	if !rec.ExpiresAt.After(now) {
		return nil, false
	}
	if maxAgeSeconds > 0 {
		maxAge := time.Duration(maxAgeSeconds) * time.Second
		if now.Sub(rec.CreatedAt) > maxAge {
			return nil, false
		}
	}
	return rec, true
}

func (s *MemoryStore) createTaskAndRunLocked(
	in ExecuteInput,
	script *Script,
	taskName string,
	isAutoNamed bool,
	inputHash string,
	now time.Time,
) (*Task, *Run, error) {
	maxTasks := 10
	maxConcurrent := 2
	onBusy := "queue"
	if script.Manifest != nil && script.Manifest.Execution != nil {
		cfg := script.Manifest.Execution
		if cfg.MaxTasks > 0 {
			maxTasks = cfg.MaxTasks
		}
		if cfg.MaxConcurrent > 0 {
			maxConcurrent = cfg.MaxConcurrent
		}
		if cfg.OnBusy != "" {
			onBusy = cfg.OnBusy
		}
	}

	taskCount := 0
	for _, t := range s.tasks {
		if t.OwnerID == in.OwnerID && t.ProjectID == in.ProjectID && t.ScriptName == in.ScriptName &&
			!strings.HasPrefix(t.TaskName, ExportTaskPrefix) {
			taskCount++
		}
	}
	if taskCount >= maxTasks && !strings.HasPrefix(taskName, ExportTaskPrefix) {
		return nil, nil, fmt.Errorf("%w: vượt quá giới hạn maxTasks (%d) cho Schedule %q", ErrConflict, maxTasks, in.ScriptName)
	}

	activeRuns := 0
	for _, r := range s.runs {
		if r.ScriptID == script.ID && (r.Status == StatusRunning || r.Status == StatusQueued) {
			activeRuns++
		}
	}
	if onBusy == "reject" && activeRuns >= maxConcurrent {
		return nil, nil, fmt.Errorf("%w: Schedule %q đang bận (maxConcurrent=%d)", ErrConflict, in.ScriptName, maxConcurrent)
	}

	triggerType := "immediate"
	tz := "UTC"
	if in.Trigger != nil {
		if in.Trigger.Type != "" {
			triggerType = in.Trigger.Type
		}
		if in.Trigger.Timezone != "" {
			tz = in.Trigger.Timezone
		}
	}
	switch triggerType {
	case "immediate", "delay", "at", "interval", "cron":
	default:
		return nil, nil, fmt.Errorf("%w: loại trigger không hợp lệ: %q", ErrInvalidInput, triggerType)
	}

	var nextRunStr *string
	next := cron.ComputeNextRunAt(in.Trigger, now)
	if next == nil && (triggerType == "at" || triggerType == "cron") {
		return nil, nil, fmt.Errorf("%w: cấu hình trigger %q không hợp lệ", ErrInvalidInput, triggerType)
	}
	if next != nil {
		v := next.Format(time.RFC3339)
		nextRunStr = &v
	}

	autoDelete := isAutoNamed
	if in.AutoDelete != nil {
		autoDelete = *in.AutoDelete
	}

	inputCopy := make(map[string]any, len(in.Input))
	for k, v := range in.Input {
		inputCopy[k] = v
	}

	nowStr := now.UTC().Format(time.RFC3339)
	task := &Task{
		ID:            newID("tsk"),
		OwnerID:       in.OwnerID,
		ProjectID:     in.ProjectID,
		ScriptName:    in.ScriptName,
		TaskName:      taskName,
		DeploymentID:  script.DeploymentID,
		Input:         inputCopy,
		InputHash:     inputHash,
		AutoDelete:    autoDelete,
		IsAutoNamed:   isAutoNamed,
		TriggerType:   triggerType,
		TriggerConfig: in.Trigger,
		Timezone:      tz,
		Enabled:       true,
		NextRunAt:     nextRunStr,
		CreatedAt:     nowStr,
		UpdatedAt:     nowStr,
	}
	s.tasks[task.ID] = task

	// Only immediate triggers enqueue right away; delay/at/interval/cron wait for EnqueueDueTasks.
	var run *Run
	if triggerType == "immediate" {
		run = s.enqueueRunLocked(task, script, 1)
		task.NextRunAt = nil
	}
	return task, run, nil
}

// Execute atomically handles `start`, `last`, and `lastOrStart` operations,
// including automatic task naming (`none1`, `none2`, ...), input/deployment hash checking,
// expiration validation, and race-free reuse.
func (s *MemoryStore) Execute(in ExecuteInput) (*ExecuteResult, error) {
	return s.ExecuteAt(in, time.Now().UTC())
}

// ExecuteAt is identical to Execute with an explicit clock for deterministic testing.
func (s *MemoryStore) ExecuteAt(in ExecuteInput, now time.Time) (*ExecuteResult, error) {
	now = now.UTC()
	if in.Input == nil {
		in.Input = map[string]any{}
	}
	if err := assertPayloadSize(in.Input, "input"); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidInput, err)
	}

	op := strings.TrimSpace(in.Operation)
	if op == "" {
		op = "start"
	}
	switch op {
	case "start", "last", "lastOrStart":
	default:
		return nil, fmt.Errorf("%w: operation không hợp lệ: %q (chỉ hỗ trợ start, last, lastOrStart)", ErrInvalidInput, op)
	}

	normName, isAuto, err := normalizeTaskName(in.TaskName)
	if err != nil {
		return nil, err
	}

	if op == "last" && isAuto {
		return nil, fmt.Errorf("%w: không thể gọi last() khi không chỉ định taskName", ErrInvalidInput)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	script := s.findScriptLocked(in.OwnerID, in.ProjectID, in.ScriptName, in.DeploymentID)
	if script == nil {
		return nil, fmt.Errorf("%w: không tìm thấy Schedule %q trong project %q", ErrNotFound, in.ScriptName, in.ProjectID)
	}
	if op != "last" && script.Manifest != nil && len(script.Manifest.Input) > 0 {
		if err := ValidateSchemaPayload(script.Manifest.Input, in.Input, "input"); err != nil {
			return nil, err
		}
	}

	inputHash := hashInput(in.Input)

	// Unnamed task: start and lastOrStart always allocate a fresh none<N> task
	if isAuto {
		autoName := s.allocateAutoNameLocked(in.OwnerID, in.ProjectID, in.ScriptName)
		task, run, err := s.createTaskAndRunLocked(in, script, autoName, true, inputHash, now)
		if err != nil {
			return nil, err
		}
		return s.buildExecuteResultLocked(task, run, op, false, false, now), nil
	}

	existing := s.findTaskByNameLocked(in.OwnerID, in.ProjectID, in.ScriptName, normName)

	if op == "last" {
		if existing == nil {
			return nil, fmt.Errorf("%w: không tìm thấy task %q cho Schedule %q", ErrNotFound, normName, in.ScriptName)
		}
		latest := s.latestRunLocked(existing.ID)
		if latest == nil {
			return nil, fmt.Errorf("%w: task %q chưa có lượt chạy nào", ErrNotFound, normName)
		}
		if latest.DeploymentID != "" && in.DeploymentID != "" && latest.DeploymentID != script.DeploymentID {
			return nil, fmt.Errorf("%w: kết quả cũ thuộc deployment khác", ErrNotFound)
		}
		if _, ok := s.checkValidResultLocked(latest, in.MaxAgeSeconds, now); !ok {
			return nil, fmt.Errorf("%w: không có kết quả hợp lệ hoặc kết quả đã hết hạn", ErrNotFound)
		}
		return s.buildExecuteResultLocked(existing, latest, op, true, true, now), nil
	}

	if op == "lastOrStart" {
		if existing != nil {
			latest := s.latestRunLocked(existing.ID)
			sameDeployment := latest != nil && latest.DeploymentID == script.DeploymentID
			sameInput := latest != nil && latest.InputHash == inputHash

			if sameDeployment && sameInput {
				if latest.Status == StatusRunning || latest.Status == StatusQueued {
					return s.buildExecuteResultLocked(existing, latest, op, true, false, now), nil
				}
				if _, ok := s.checkValidResultLocked(latest, in.MaxAgeSeconds, now); ok {
					return s.buildExecuteResultLocked(existing, latest, op, true, true, now), nil
				}
			}

			// Otherwise (expired, failed, cancelled, timeout, input changed, deployment changed): start a new run!
			existing.DeploymentID = script.DeploymentID
			existing.Input = copyMap(in.Input)
			existing.InputHash = inputHash
			if in.AutoDelete != nil {
				existing.AutoDelete = *in.AutoDelete
			}
			existing.UpdatedAt = now.Format(time.RFC3339)
			run := s.enqueueRunLocked(existing, script, 1)
			return s.buildExecuteResultLocked(existing, run, op, false, false, now), nil
		}

		task, run, err := s.createTaskAndRunLocked(in, script, normName, false, inputHash, now)
		if err != nil {
			return nil, err
		}
		return s.buildExecuteResultLocked(task, run, op, false, false, now), nil
	}

	// op == "start" on named task
	if existing != nil {
		existing.DeploymentID = script.DeploymentID
		existing.Input = copyMap(in.Input)
		existing.InputHash = inputHash
		if in.AutoDelete != nil {
			existing.AutoDelete = *in.AutoDelete
		}
		triggerType := existing.TriggerType
		if in.Trigger != nil {
			existing.TriggerConfig = in.Trigger
			if in.Trigger.Type != "" {
				triggerType = in.Trigger.Type
				existing.TriggerType = triggerType
			}
			if in.Trigger.Timezone != "" {
				existing.Timezone = in.Trigger.Timezone
			}
			switch triggerType {
			case "immediate", "delay", "at", "interval", "cron":
			default:
				return nil, fmt.Errorf("%w: loại trigger không hợp lệ: %q", ErrInvalidInput, triggerType)
			}
			next := cron.ComputeNextRunAt(in.Trigger, now)
			if next == nil && (triggerType == "at" || triggerType == "cron") {
				return nil, fmt.Errorf("%w: cấu hình trigger %q không hợp lệ", ErrInvalidInput, triggerType)
			}
			if next != nil {
				v := next.Format(time.RFC3339)
				existing.NextRunAt = &v
			} else {
				existing.NextRunAt = nil
			}
		}
		existing.UpdatedAt = now.Format(time.RFC3339)
		if triggerType == "immediate" {
			existing.NextRunAt = nil
			run := s.enqueueRunLocked(existing, script, 1)
			return s.buildExecuteResultLocked(existing, run, op, false, false, now), nil
		}
		return s.buildExecuteResultLocked(existing, s.latestRunLocked(existing.ID), op, false, false, now), nil
	}

	task, run, err := s.createTaskAndRunLocked(in, script, normName, false, inputHash, now)
	if err != nil {
		return nil, err
	}
	return s.buildExecuteResultLocked(task, run, op, false, false, now), nil
}

func copyMap(in map[string]any) map[string]any {
	out := make(map[string]any, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

// CompleteRun finalizes a run, persists its output result subject to atomic per-account quota
// (default 100 MB) and retention expiration (default 7 days), and schedules auto-delete TTL
// for non-periodic autoDelete tasks so callbacks still have time to fetch the result.
func (s *MemoryStore) CompleteRun(runID string, output any, now time.Time) (*ResultRecord, error) {
	now = now.UTC()
	s.mu.Lock()
	defer s.mu.Unlock()

	run, ok := s.runs[runID]
	if !ok {
		return nil, ErrNotFound
	}
	task := s.tasks[run.TaskID]
	if task == nil {
		return nil, ErrNotFound
	}
	script := s.scripts[run.ScriptID]

	var saved *ResultRecord
	if output != nil && resultStorageEnabledForScript(script) {
		encoded, err := json.Marshal(output)
		if err != nil {
			return nil, fmt.Errorf("không thể serialize kết quả: %w", err)
		}
		sizeBytes := int64(len(encoded))
		used := s.storageUsage[task.OwnerID]
		if used+sizeBytes > s.quotaBytes {
			return nil, fmt.Errorf("%w: đã dùng %d/%d bytes, cần thêm %d bytes", ErrQuotaExceeded, used, s.quotaBytes, sizeBytes)
		}

		retention := retentionDurationForScript(script)
		storagePath := fmt.Sprintf("scheduler-results/%s/%s/%s.json", task.OwnerID, task.ProjectID, run.ID)
		rec := &ResultRecord{
			ID:           newID("res"),
			OwnerID:      task.OwnerID,
			ProjectID:    task.ProjectID,
			TaskID:       task.ID,
			RunID:        run.ID,
			ScriptName:   task.ScriptName,
			TaskName:     task.TaskName,
			DeploymentID: run.DeploymentID,
			InputHash:    run.InputHash,
			StoragePath:  storagePath,
			SizeBytes:    sizeBytes,
			Output:       output,
			ExpiresAt:    now.Add(retention),
			CreatedAt:    now,
		}
		s.results[run.ID] = rec
		s.storageUsage[task.OwnerID] = used + sizeBytes
		run.HasOutput = true
		run.Output = output
		saved = rec
	}

	fin := now.Format(time.RFC3339)
	run.Status = StatusCompleted
	run.Progress = 100
	run.Message = "Hoàn tất"
	run.FinishedAt = &fin
	run.LeaseExpiresAt = nil
	task.UpdatedAt = fin

	// Periodic tasks must NEVER auto-delete after a single run completes.
	if task.AutoDelete && !isPeriodicTrigger(task.TriggerType) {
		delAt := now.Add(DefaultTempTaskTTL)
		task.DeleteAfterAt = &delAt
	}

	return saved, nil
}

// FailRun marks a run as failed or cancelled with an optional error message.
func (s *MemoryStore) FailRun(runID string, status RunStatus, errMsg string, now time.Time) error {
	now = now.UTC()
	s.mu.Lock()
	defer s.mu.Unlock()

	run, ok := s.runs[runID]
	if !ok {
		return ErrNotFound
	}
	task := s.tasks[run.TaskID]
	if status != StatusFailed && status != StatusCancelled && status != StatusTimeout {
		status = StatusFailed
	}
	fin := now.Format(time.RFC3339)
	run.Status = status
	run.Error = errMsg
	run.Message = errMsg
	run.FinishedAt = &fin
	run.LeaseExpiresAt = nil
	if task != nil {
		task.UpdatedAt = fin
		if task.AutoDelete && !isPeriodicTrigger(task.TriggerType) {
			delAt := now.Add(DefaultTempTaskTTL)
			task.DeleteAfterAt = &delAt
		}
	}
	return nil
}

// CleanupExpiredResults deletes all expired result records and frees their quota bytes.
func (s *MemoryStore) CleanupExpiredResults(now time.Time) int {
	now = now.UTC()
	s.mu.Lock()
	defer s.mu.Unlock()

	removed := 0
	for runID, rec := range s.results {
		if !rec.ExpiresAt.After(now) {
			s.storageUsage[rec.OwnerID] -= rec.SizeBytes
			if s.storageUsage[rec.OwnerID] < 0 {
				s.storageUsage[rec.OwnerID] = 0
			}
			if run := s.runs[runID]; run != nil {
				run.Output = nil
			}
			delete(s.results, runID)
			removed++
		}
	}
	return removed
}

// CleanupExpiredAutoDeleteTasks removes temporary tasks whose grace TTL has elapsed.
func (s *MemoryStore) CleanupExpiredAutoDeleteTasks(now time.Time) int {
	now = now.UTC()
	s.mu.Lock()
	defer s.mu.Unlock()

	removed := 0
	for taskID, task := range s.tasks {
		if !task.AutoDelete || isPeriodicTrigger(task.TriggerType) || task.DeleteAfterAt == nil {
			continue
		}
		if !task.DeleteAfterAt.After(now) {
			for runID, run := range s.runs {
				if run.TaskID == taskID {
					if rec := s.results[runID]; rec != nil {
						s.storageUsage[task.OwnerID] -= rec.SizeBytes
						if s.storageUsage[task.OwnerID] < 0 {
							s.storageUsage[task.OwnerID] = 0
						}
						delete(s.results, runID)
					}
					delete(s.runs, runID)
					delete(s.logs, runID)
				}
			}
			delete(s.tasks, taskID)
			removed++
		}
	}
	return removed
}

// GetRunValidOutput returns output for a run only if it belongs to ownerID and has not expired.
func (s *MemoryStore) GetRunValidOutput(ownerID, runID string, now time.Time) (any, bool, bool) {
	now = now.UTC()
	s.mu.Lock()
	defer s.mu.Unlock()

	r, ok := s.runs[runID]
	if !ok {
		return nil, false, false
	}
	t, ok := s.tasks[r.TaskID]
	if !ok || t.OwnerID != ownerID {
		return nil, false, false
	}
	if rec := s.results[runID]; rec != nil {
		if !rec.ExpiresAt.After(now) {
			return nil, true, true // exists=true, expired=true
		}
		return rec.Output, true, false
	}
	if r.HasOutput && r.Output == nil {
		return nil, true, true // result existed and was cleaned up after TTL expiry
	}
	return r.Output, true, false
}
