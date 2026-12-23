package store

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
)

// SchedulerLimits defines server-enforced concurrency and hierarchy caps.
type SchedulerLimits struct {
	MaxChildConcurrency int `json:"maxChildConcurrency"`
	MaxChildrenPerRun   int `json:"maxChildrenPerRun"`
	MaxDepth            int `json:"maxDepth"`
	MaxTasksPerTree     int `json:"maxTasksPerTree"`
	MaxUserConcurrency  int `json:"maxUserConcurrency"`
	MaxUserQueued       int `json:"maxUserQueued"`
	MaxRetry            int `json:"maxRetry"`
	MaxCPUHeavyTasks    int `json:"maxCpuHeavyTasks"`
}

// DefaultSchedulerLimits returns conservative limits suitable for Render Free 512 MB.
func DefaultSchedulerLimits() SchedulerLimits {
	return SchedulerLimits{
		MaxChildConcurrency: 3,
		MaxChildrenPerRun:   50,
		MaxDepth:            3,
		MaxTasksPerTree:     100,
		MaxUserConcurrency:  3,
		MaxUserQueued:       100,
		MaxRetry:            3,
		MaxCPUHeavyTasks:    1,
	}
}

// SpawnChildInput describes a child microtask spawned from a running parent run.
type SpawnChildInput struct {
	ParentRunID    string         `json:"parentRunId"`
	ScriptName     string         `json:"scriptName"`
	ChildKey       string         `json:"childKey,omitempty"`
	Input          map[string]any `json:"input,omitempty"`
	IdempotencyKey string         `json:"idempotencyKey,omitempty"`
}

// ExecutionMetric records timing and resource usage for a single run attempt.
type ExecutionMetric struct {
	RunID           string `json:"runId"`
	TaskID          string `json:"taskId"`
	OwnerID         string `json:"ownerId"`
	ProjectID       string `json:"projectId"`
	ScriptID        string `json:"scriptId"`
	ScriptName      string `json:"scriptName"`
	DeploymentID    string `json:"deploymentId"`
	ExecutionTarget string `json:"executionTarget"`
	QueueWaitMs     int64  `json:"queueWaitMs"`
	StartupMs       int64  `json:"startupMs"`
	CompileMs       int64  `json:"compileMs"`
	ExecutionMs     int64  `json:"executionMs"`
	TotalDurationMs int64  `json:"totalDurationMs"`
	CPUTimeMs       int64  `json:"cpuTimeMs"`
	PeakMemoryBytes int64  `json:"peakMemoryBytes"`
	InputBytes      int64  `json:"inputBytes"`
	OutputBytes     int64  `json:"outputBytes"`
	Attempt         int    `json:"attempt"`
	Status          string `json:"status"`
	CreatedAt       string `json:"createdAt"`
}

// ScriptMetricSummary aggregates latency percentiles and failure rates per script version.
type ScriptMetricSummary struct {
	ScriptName      string  `json:"scriptName"`
	DeploymentID    string  `json:"deploymentId"`
	ExecutionTarget string  `json:"executionTarget"`
	Count           int     `json:"count"`
	P50DurationMs   int64   `json:"p50DurationMs"`
	P95DurationMs   int64   `json:"p95DurationMs"`
	AvgMemoryBytes  int64   `json:"avgMemoryBytes"`
	PeakMemoryBytes int64   `json:"peakMemoryBytes"`
	ErrorRate       float64 `json:"errorRate"`
	TimeoutRate     float64 `json:"timeoutRate"`
}

func newLeaseToken() string {
	buf := make([]byte, 12)
	_, _ = rand.Read(buf)
	return hex.EncodeToString(buf)
}

func normalizeRecoveryPolicy(raw string) RecoveryPolicy {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case string(RecoveryRestart):
		return RecoveryRestart
	case string(RecoveryResume):
		return RecoveryResume
	case string(RecoveryManual):
		return RecoveryManual
	case string(RecoveryNone):
		return RecoveryNone
	default:
		return RecoveryRestart
	}
}

func computeRetryDelay(baseSec int, attempt int) time.Duration {
	if baseSec <= 0 {
		baseSec = 10
	}
	mult := math.Pow(2, float64(max(0, attempt-1)))
	secs := float64(baseSec) * mult
	if secs > 300 {
		secs = 300
	}
	return time.Duration(secs) * time.Second
}

func max(a, b int) int {
	if a > b {
		return a
	}
	return b
}

// applyRecoveryPolicy transitions an expired running run deterministically.
// Used by both MemoryStore and PostgresStore so recovery behavior is identical.
func applyRecoveryPolicy(r *Run, execCfg *ExecutionConfig, reason string, now time.Time) {
	policy := normalizeRecoveryPolicy(r.RecoveryPolicy)
	if execCfg != nil && execCfg.Recovery != "" {
		policy = normalizeRecoveryPolicy(execCfg.Recovery)
	}
	maxRetry := 0
	retryDelaySec := 10
	if execCfg != nil {
		if execCfg.Retry > 0 {
			maxRetry = execCfg.Retry
		}
		if execCfg.RetryDelaySeconds > 0 {
			retryDelaySec = execCfg.RetryDelaySeconds
		}
	}
	if maxRetry > 3 {
		maxRetry = 3
	}

	r.WorkerID = ""
	r.LeaseToken = ""
	r.LeaseExpiresAt = nil
	r.HeartbeatAt = nil

	if policy == RecoveryNone {
		r.Status = StatusFailed
		r.Error = reason + " (recovery=none)"
		r.Message = r.Error
		r.RecoveryState = "failed_no_recovery"
		fin := now.UTC().Format(time.RFC3339)
		r.FinishedAt = &fin
		return
	}

	if policy == RecoveryManual {
		r.Status = StatusFailed
		r.Error = reason + " — chờ người dùng quyết định khôi phục"
		r.Message = r.Error
		r.RecoveryState = "awaiting_manual"
		fin := now.UTC().Format(time.RFC3339)
		r.FinishedAt = &fin
		return
	}

	// restart or resume: respect retry cap and exponential backoff
	if r.Attempt <= maxRetry {
		r.Attempt++
		delay := computeRetryDelay(retryDelaySec, r.Attempt-1)
		retryAt := now.UTC().Add(delay)
		r.RetryAt = &retryAt
		r.Status = StatusRetryWait
		r.WaitReason = fmt.Sprintf("recovery_%s_backoff", policy)
		if policy == RecoveryResume && r.Checkpoint != "" {
			r.RecoveryState = "resuming_from_checkpoint"
			r.Message = fmt.Sprintf("Đang chờ tiếp tục từ checkpoint (lần thử %d)", r.Attempt)
		} else {
			r.RecoveryState = "restarting"
			r.Message = fmt.Sprintf("Đang chờ chạy lại sau sự cố (lần thử %d)", r.Attempt)
		}
		return
	}

	r.Status = StatusFailed
	r.Error = reason + " và đã vượt quá số lần thử lại"
	r.Message = r.Error
	r.RecoveryState = "exhausted"
	fin := now.UTC().Format(time.RFC3339)
	r.FinishedAt = &fin
}

func (s *MemoryStore) SetLimits(limits SchedulerLimits) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if limits.MaxChildConcurrency > 0 {
		s.limits.MaxChildConcurrency = limits.MaxChildConcurrency
	}
	if limits.MaxChildrenPerRun > 0 {
		s.limits.MaxChildrenPerRun = limits.MaxChildrenPerRun
	}
	if limits.MaxDepth > 0 {
		s.limits.MaxDepth = limits.MaxDepth
	}
	if limits.MaxTasksPerTree > 0 {
		s.limits.MaxTasksPerTree = limits.MaxTasksPerTree
	}
	if limits.MaxUserConcurrency > 0 {
		s.limits.MaxUserConcurrency = limits.MaxUserConcurrency
	}
	if limits.MaxUserQueued > 0 {
		s.limits.MaxUserQueued = limits.MaxUserQueued
	}
	if limits.MaxRetry > 0 {
		s.limits.MaxRetry = limits.MaxRetry
	}
	if limits.MaxCPUHeavyTasks > 0 {
		s.limits.MaxCPUHeavyTasks = limits.MaxCPUHeavyTasks
	}
}

func (s *MemoryStore) GetLimits() SchedulerLimits {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.limits
}

// PromoteRetryWaitRuns moves RETRY_WAIT runs whose retry_at <= now back to QUEUED.
func (s *MemoryStore) PromoteRetryWaitRuns(now time.Time) int {
	now = now.UTC()
	s.mu.Lock()
	defer s.mu.Unlock()
	promoted := 0
	for _, r := range s.runs {
		if r.Status != StatusRetryWait || r.RetryAt == nil {
			continue
		}
		if r.RetryAt.After(now) {
			continue
		}
		r.Status = StatusQueued
		r.RetryAt = nil
		r.WaitReason = ""
		r.Message = fmt.Sprintf("Đang chờ thực thi (lần thử %d)", r.Attempt)
		promoted++
	}
	return promoted
}

// RequeueInterruptedRun returns a running job back to QUEUED on graceful shutdown,
// distinguishing system shutdown from user cancellation.
func (s *MemoryStore) RequeueInterruptedRun(runID, workerID, reason string, now time.Time) bool {
	return s.requeueInterruptedRun(runID, workerID, "", false, reason, now)
}

func (s *MemoryStore) RequeueInterruptedRunFenced(runID, workerID, leaseToken, reason string, now time.Time) bool {
	return s.requeueInterruptedRun(runID, workerID, leaseToken, true, reason, now)
}

func (s *MemoryStore) requeueInterruptedRun(runID, workerID, leaseToken string, strict bool, reason string, now time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.runs[runID]
	if !ok || r.WorkerID != workerID || r.Status != StatusRunning {
		return false
	}
	if strict && (leaseToken == "" || r.LeaseToken != leaseToken) {
		return false
	}
	var execCfg *ExecutionConfig
	if scr := s.scripts[r.ScriptID]; scr != nil && scr.Manifest != nil {
		execCfg = scr.Manifest.Execution
	}
	if reason == "" {
		reason = "Máy chủ khởi động lại"
	}
	applyRecoveryPolicy(r, execCfg, reason, now)
	// For graceful shutdown, if policy allows retry/resume, promote straight to QUEUED without waiting backoff.
	if r.Status == StatusRetryWait {
		r.Status = StatusQueued
		r.RetryAt = nil
		r.WaitReason = "server_shutdown"
		if r.RecoveryState == "resuming_from_checkpoint" {
			r.Message = fmt.Sprintf("Tiếp tục từ checkpoint sau khi máy chủ khởi động lại (lần thử %d)", r.Attempt)
		} else {
			r.RecoveryState = "graceful_shutdown"
			r.Message = fmt.Sprintf("Máy chủ khởi động lại, tác vụ được đưa lại hàng đợi (lần thử %d)", r.Attempt)
		}
	}
	return true
}

func (s *MemoryStore) RenewLeaseFenced(runID, workerID, leaseToken string, lease time.Duration, now time.Time) bool {
	now = now.UTC()
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.runs[runID]
	if !ok || r.WorkerID != workerID || (r.Status != StatusRunning && r.Status != StatusCancelling) {
		return false
	}
	if leaseToken == "" || r.LeaseToken != leaseToken {
		return false
	}
	hb := now
	exp := now.Add(lease)
	r.HeartbeatAt = &hb
	r.LeaseExpiresAt = &exp
	return true
}

func (s *MemoryStore) UpdateRunProgressFenced(runID, workerID, leaseToken string, progress int, message string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.runs[runID]
	if !ok || r.WorkerID != workerID || r.Status != StatusRunning {
		return false
	}
	if leaseToken == "" || r.LeaseToken != leaseToken {
		return false
	}
	if progress < 0 {
		progress = 0
	}
	if progress > 100 {
		progress = 100
	}
	if len(message) > 1024 {
		message = message[:1024]
	}
	r.Progress = progress
	if message != "" {
		r.Message = message
	}
	return true
}

func (s *MemoryStore) UpdateRunCheckpointFenced(runID, workerID, leaseToken string, checkpoint string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.runs[runID]
	if !ok || r.WorkerID != workerID || r.Status != StatusRunning {
		return false
	}
	if leaseToken == "" || r.LeaseToken != leaseToken {
		return false
	}
	if len(checkpoint) > maxCheckpointBytes {
		return false
	}
	r.Checkpoint = checkpoint
	return true
}

func (s *MemoryStore) CompleteRunByWorkerFenced(runID, workerID, leaseToken string, output any, now time.Time) (*ResultRecord, error) {
	s.mu.Lock()
	r, ok := s.runs[runID]
	if !ok {
		s.mu.Unlock()
		return nil, ErrNotFound
	}
	if r.WorkerID != workerID || leaseToken == "" || r.LeaseToken != leaseToken {
		s.mu.Unlock()
		return nil, fmt.Errorf("%w: worker %q đã mất quyền sở hữu lượt chạy %q", ErrConflict, workerID, runID)
	}
	if r.Status != StatusRunning && r.Status != StatusCancelling {
		s.mu.Unlock()
		return nil, fmt.Errorf("%w: lượt chạy %q không còn ở trạng thái đang chạy (%s)", ErrConflict, runID, r.Status)
	}
	s.mu.Unlock()
	return s.CompleteRun(runID, output, now)
}

func (s *MemoryStore) FailRunByWorkerFenced(runID, workerID, leaseToken string, status RunStatus, errMsg string, now time.Time) error {
	s.mu.Lock()
	r, ok := s.runs[runID]
	if !ok {
		s.mu.Unlock()
		return ErrNotFound
	}
	if r.WorkerID != workerID || leaseToken == "" || r.LeaseToken != leaseToken {
		s.mu.Unlock()
		return fmt.Errorf("%w: worker %q đã mất quyền sở hữu lượt chạy %q", ErrConflict, workerID, runID)
	}
	if r.Status != StatusRunning && r.Status != StatusCancelling {
		s.mu.Unlock()
		return fmt.Errorf("%w: lượt chạy %q không còn ở trạng thái đang chạy (%s)", ErrConflict, runID, r.Status)
	}
	s.mu.Unlock()
	return s.FailRun(runID, status, errMsg, now)
}

func (s *MemoryStore) SpawnChildRun(in SpawnChildInput) (*Run, bool, error) {
	if err := assertPayloadSize(in.Input, "child input"); err != nil {
		return nil, false, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	parent, ok := s.runs[in.ParentRunID]
	if !ok {
		return nil, false, fmt.Errorf("%w: không tìm thấy parent run %q", ErrNotFound, in.ParentRunID)
	}
	if parent.Status == StatusCancelled || parent.Status == StatusCancelling {
		return nil, false, fmt.Errorf("%w: parent run đang bị hủy", ErrConflict)
	}
	parentTask := s.tasks[parent.TaskID]
	if parentTask == nil {
		return nil, false, fmt.Errorf("%w: không tìm thấy parent task", ErrNotFound)
	}

	depth := parent.Depth + 1
	if depth > s.limits.MaxDepth {
		return nil, false, fmt.Errorf("%w: vượt quá độ sâu tối đa (%d)", ErrConflict, s.limits.MaxDepth)
	}

	rootID := parent.RootRunID
	if rootID == "" {
		rootID = parent.ID
	}

	// Deduplicate by childKey within the same parent
	if in.ChildKey != "" {
		for _, r := range s.runs {
			if r.ParentRunID == parent.ID && r.ChildKey == in.ChildKey {
				return cloneRun(r), true, nil
			}
		}
	}

	directChildren := 0
	treeCount := 0
	for _, r := range s.runs {
		if r.ParentRunID == parent.ID {
			directChildren++
		}
		if r.ID == rootID || r.RootRunID == rootID {
			treeCount++
		}
	}
	if directChildren >= s.limits.MaxChildrenPerRun {
		return nil, false, fmt.Errorf("%w: vượt quá giới hạn %d child trực tiếp mỗi parent", ErrConflict, s.limits.MaxChildrenPerRun)
	}
	if treeCount >= s.limits.MaxTasksPerTree {
		return nil, false, fmt.Errorf("%w: vượt quá giới hạn %d task mỗi cây", ErrConflict, s.limits.MaxTasksPerTree)
	}

	// The task always points to the current deployment, even while a run of the previous one finishes.
	childScript := s.findScriptLocked(parentTask.OwnerID, parentTask.ProjectID, in.ScriptName, parentTask.DeploymentID)
	if childScript == nil {
		return nil, false, fmt.Errorf("%w: không tìm thấy script con %q trong deployment %q", ErrNotFound, in.ScriptName, parentTask.DeploymentID)
	}

	input := in.Input
	if input == nil {
		input = map[string]any{}
	}
	childKey := strings.TrimSpace(in.ChildKey)
	if childKey == "" {
		childKey = fmt.Sprintf("child-%d", directChildren+1)
	}
	childTaskName := fmt.Sprintf("%s__%s__%s", parentTask.TaskName, parent.ID[len(parent.ID)-6:], childKey)
	nowStr := time.Now().UTC().Format(time.RFC3339)
	childTask := &Task{
		ID:           newID("tsk"),
		OwnerID:      parentTask.OwnerID,
		ProjectID:    parentTask.ProjectID,
		ScriptName:   childScript.Name,
		TaskName:     childTaskName,
		DeploymentID: childScript.DeploymentID,
		Input:        copyMap(input),
		InputHash:    hashInput(input),
		AutoDelete:   true,
		IsAutoNamed:  true,
		TriggerType:  "immediate",
		Timezone:     parentTask.Timezone,
		Enabled:      true,
		CreatedAt:    nowStr,
		UpdatedAt:    nowStr,
	}
	s.tasks[childTask.ID] = childTask

	run := s.enqueueRunLocked(childTask, childScript, 1)
	run.ParentRunID = parent.ID
	run.RootRunID = rootID
	run.Depth = depth
	run.ChildKey = childKey
	run.ChildConcurrency = s.limits.MaxChildConcurrency
	run.IdempotencyKey = in.IdempotencyKey
	if childScript.Manifest != nil && childScript.Manifest.Execution != nil {
		if childScript.Manifest.Execution.Recovery != "" {
			run.RecoveryPolicy = string(normalizeRecoveryPolicy(childScript.Manifest.Execution.Recovery))
		}
		if childScript.Manifest.Execution.Target != "" {
			run.ExecutionTarget = childScript.Manifest.Execution.Target
		}
	}
	if run.RecoveryPolicy == "" {
		run.RecoveryPolicy = string(RecoveryRestart)
	}
	if run.ExecutionTarget == "" {
		run.ExecutionTarget = string(TargetServer)
	}
	return cloneRun(run), false, nil
}

func (s *MemoryStore) ListChildRuns(parentRunID string) []*Run {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]*Run, 0)
	for _, r := range s.runs {
		if r.ParentRunID == parentRunID {
			out = append(out, cloneRun(r))
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].seq < out[j].seq })
	return out
}

// EnterWaitChildren transitions a parent run to WAITING_CHILDREN and releases its worker lease.
// Returns immediatelyRequeued=true if the wait condition is already satisfied.
func (s *MemoryStore) EnterWaitChildren(parentRunID, workerID, mode, targetID, reason string, now time.Time) (bool, error) {
	return s.enterWaitChildren(parentRunID, workerID, "", false, mode, targetID, reason, now)
}

func (s *MemoryStore) EnterWaitChildrenFenced(parentRunID, workerID, leaseToken, mode, targetID, reason string, now time.Time) (bool, error) {
	return s.enterWaitChildren(parentRunID, workerID, leaseToken, true, mode, targetID, reason, now)
}

func (s *MemoryStore) enterWaitChildren(parentRunID, workerID, leaseToken string, strict bool, mode, targetID, reason string, now time.Time) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	parent, ok := s.runs[parentRunID]
	if !ok {
		return false, ErrNotFound
	}
	if parent.Status != StatusRunning {
		return false, fmt.Errorf("%w: lượt chạy %q không còn ở trạng thái đang chạy (%s)", ErrConflict, parentRunID, parent.Status)
	}
	if workerID != "" && parent.WorkerID != workerID {
		return false, fmt.Errorf("%w: worker %q đã mất lease", ErrConflict, workerID)
	}
	if strict && (leaseToken == "" || parent.LeaseToken != leaseToken) {
		return false, fmt.Errorf("%w: lease token không hợp lệ cho lượt chạy %q", ErrConflict, parentRunID)
	}
	parent.WorkerID = ""
	parent.LeaseToken = ""
	parent.LeaseExpiresAt = nil
	parent.HeartbeatAt = nil
	parent.WaitMode = mode
	parent.WaitTargetID = targetID
	parent.WaitReason = reason

	if s.isWaitConditionSatisfiedLocked(parent) {
		parent.Status = StatusQueued
		parent.WaitMode = ""
		parent.WaitTargetID = ""
		parent.WaitReason = ""
		parent.Message = "Tác vụ con đã hoàn tất, tiếp tục tổng hợp"
		return true, nil
	}

	parent.Status = StatusWaitingChildren
	parent.Message = "Đang chờ tác vụ con hoàn tất"
	return false, nil
}

func isTerminalStatus(st RunStatus) bool {
	return st == StatusCompleted || st == StatusFailed || st == StatusCancelled || st == StatusTimeout
}

func (s *MemoryStore) isWaitConditionSatisfiedLocked(parent *Run) bool {
	children := make([]*Run, 0)
	for _, r := range s.runs {
		if r.ParentRunID == parent.ID {
			children = append(children, r)
		}
	}
	if len(children) == 0 {
		return true
	}
	switch parent.WaitMode {
	case "one":
		for _, c := range children {
			if c.ID == parent.WaitTargetID || c.ChildKey == parent.WaitTargetID {
				return isTerminalStatus(c.Status)
			}
		}
		return true
	case "any":
		for _, c := range children {
			if isTerminalStatus(c.Status) {
				return true
			}
		}
		return false
	default: // "all"
		for _, c := range children {
			if !isTerminalStatus(c.Status) {
				return false
			}
		}
		return true
	}
}

// ResolveWaitingParents wakes up WAITING_CHILDREN parents whose child condition is met.
func (s *MemoryStore) ResolveWaitingParents(now time.Time) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	woken := 0
	for _, r := range s.runs {
		if r.Status != StatusWaitingChildren {
			continue
		}
		if s.isWaitConditionSatisfiedLocked(r) {
			r.Status = StatusQueued
			r.WaitMode = ""
			r.WaitTargetID = ""
			r.WaitReason = ""
			r.Message = "Tác vụ con đã hoàn tất, chờ tổng hợp kết quả"
			woken++
		}
	}
	return woken
}

func (s *MemoryStore) CancelChildRun(parentRunID, childRunID string, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	child, ok := s.runs[childRunID]
	if !ok || child.ParentRunID != parentRunID {
		return ErrNotFound
	}
	s.cancelSubtreeLocked(child.ID, now)
	return nil
}

func (s *MemoryStore) RetryChildRun(parentRunID, childRunID string, now time.Time) (*Run, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	child, ok := s.runs[childRunID]
	if !ok || child.ParentRunID != parentRunID {
		return nil, ErrNotFound
	}
	if child.Status == StatusCompleted || child.Status == StatusRunning || child.Status == StatusQueued {
		return nil, fmt.Errorf("%w: chỉ có thể chạy lại tác vụ con đã lỗi/hủy/timeout", ErrConflict)
	}
	child.Status = StatusQueued
	child.Attempt++
	child.Error = ""
	child.FinishedAt = nil
	child.WorkerID = ""
	child.LeaseToken = ""
	child.LeaseExpiresAt = nil
	child.WaitReason = ""
	child.Message = fmt.Sprintf("Đang chờ chạy lại (lần thử %d)", child.Attempt)
	return cloneRun(child), nil
}

func (s *MemoryStore) cancelSubtreeLocked(runID string, now time.Time) int {
	count := 0
	fin := now.UTC().Format(time.RFC3339)
	queue := []string{runID}
	for len(queue) > 0 {
		id := queue[0]
		queue = queue[1:]
		r, ok := s.runs[id]
		if !ok {
			continue
		}
		if r.Status == StatusQueued || r.Status == StatusRetryWait || r.Status == StatusWaitingChildren {
			r.Status = StatusCancelled
			r.Message = "Đã hủy cùng cây tác vụ"
			r.FinishedAt = &fin
			r.WorkerID = ""
			r.LeaseToken = ""
			r.LeaseExpiresAt = nil
			count++
		} else if r.Status == StatusRunning {
			r.Status = StatusCancelling
			r.Message = "Đang hủy cùng cây tác vụ"
			count++
		}
		for _, child := range s.runs {
			if child.ParentRunID == id {
				queue = append(queue, child.ID)
			}
		}
	}
	return count
}

func (s *MemoryStore) CancelRunTree(ownerID, runID string, now time.Time) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.runs[runID]
	if !ok {
		return 0
	}
	t := s.tasks[r.TaskID]
	if t == nil || t.OwnerID != ownerID {
		return 0
	}
	return s.cancelSubtreeLocked(runID, now)
}

func (s *MemoryStore) RecordExecutionMetric(metric ExecutionMetric) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if metric.CreatedAt == "" {
		metric.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	}
	s.metrics = append(s.metrics, metric)
	if len(s.metrics) > 2000 {
		s.metrics = s.metrics[len(s.metrics)-2000:]
	}
}

func percentile(sorted []int64, p float64) int64 {
	if len(sorted) == 0 {
		return 0
	}
	idx := int(math.Ceil(p*float64(len(sorted)))) - 1
	if idx < 0 {
		idx = 0
	}
	if idx >= len(sorted) {
		idx = len(sorted) - 1
	}
	return sorted[idx]
}

func (s *MemoryStore) GetMetricSummary(ownerID, scriptName string) []ScriptMetricSummary {
	s.mu.Lock()
	defer s.mu.Unlock()
	type groupKey struct {
		scriptName string
		depID      string
		target     string
	}
	groups := make(map[groupKey][]ExecutionMetric)
	for _, m := range s.metrics {
		if ownerID != "" && m.OwnerID != ownerID {
			continue
		}
		if scriptName != "" && m.ScriptName != scriptName {
			continue
		}
		k := groupKey{scriptName: m.ScriptName, depID: m.DeploymentID, target: m.ExecutionTarget}
		groups[k] = append(groups[k], m)
	}
	out := make([]ScriptMetricSummary, 0, len(groups))
	for k, items := range groups {
		durations := make([]int64, 0, len(items))
		var memSum, memPeak int64
		var errs, timeouts int
		for _, it := range items {
			durations = append(durations, it.TotalDurationMs)
			memSum += it.PeakMemoryBytes
			if it.PeakMemoryBytes > memPeak {
				memPeak = it.PeakMemoryBytes
			}
			if it.Status == string(StatusFailed) {
				errs++
			} else if it.Status == string(StatusTimeout) {
				timeouts++
			}
		}
		sort.Slice(durations, func(i, j int) bool { return durations[i] < durations[j] })
		n := len(items)
		out = append(out, ScriptMetricSummary{
			ScriptName:      k.scriptName,
			DeploymentID:    k.depID,
			ExecutionTarget: k.target,
			Count:           n,
			P50DurationMs:   percentile(durations, 0.50),
			P95DurationMs:   percentile(durations, 0.95),
			AvgMemoryBytes:  memSum / int64(n),
			PeakMemoryBytes: memPeak,
			ErrorRate:       float64(errs) / float64(n),
			TimeoutRate:     float64(timeouts) / float64(n),
		})
	}
	return out
}

func (s *MemoryStore) ListRunTree(ownerID, projectID string) []*Run {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]*Run, 0)
	for _, r := range s.runs {
		t := s.tasks[r.TaskID]
		if t == nil || t.OwnerID != ownerID {
			continue
		}
		if projectID != "" && t.ProjectID != projectID {
			continue
		}
		copyRun := *r
		out = append(out, &copyRun)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].seq < out[j].seq })
	return out
}

// Helper for JSON serialization of child summaries for OsTask.children().
func MarshalChildSummaries(children []*Run) string {
	type item struct {
		ID       string    `json:"id"`
		ChildKey string    `json:"childKey"`
		Status   RunStatus `json:"status"`
		Progress int       `json:"progress"`
		Message  string    `json:"message"`
		Error    string    `json:"error,omitempty"`
		Attempt  int       `json:"attempt"`
	}
	list := make([]item, 0, len(children))
	for _, c := range children {
		list = append(list, item{
			ID:       c.ID,
			ChildKey: c.ChildKey,
			Status:   c.Status,
			Progress: c.Progress,
			Message:  c.Message,
			Error:    c.Error,
			Attempt:  c.Attempt,
		})
	}
	raw, _ := json.Marshal(list)
	return string(raw)
}
