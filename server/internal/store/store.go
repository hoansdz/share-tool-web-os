package store

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"sync"
	"time"

	"webos-autolang-scheduler/internal/cron"
)

type RunStatus string

const (
	StatusQueued          RunStatus = "QUEUED"
	StatusRunning         RunStatus = "RUNNING"
	StatusWaitingChildren RunStatus = "WAITING_CHILDREN"
	StatusRetryWait       RunStatus = "RETRY_WAIT"
	StatusCancelling      RunStatus = "CANCELLING"
	StatusCancelled       RunStatus = "CANCELLED"
	StatusCompleted       RunStatus = "COMPLETED"
	StatusFailed          RunStatus = "FAILED"
	StatusTimeout         RunStatus = "TIMEOUT"
)

// RecoveryPolicy controls how a run is handled after a worker crash or server restart.
type RecoveryPolicy string

const (
	RecoveryRestart RecoveryPolicy = "restart"
	RecoveryResume  RecoveryPolicy = "resume"
	RecoveryManual  RecoveryPolicy = "manual"
	RecoveryNone    RecoveryPolicy = "none"
)

// ExecutionTarget controls whether a run targets Edge Functions, Render Server, or automatic routing.
type ExecutionTarget string

const (
	TargetAuto         ExecutionTarget = "auto"
	TargetEdge         ExecutionTarget = "edge"
	TargetServer       ExecutionTarget = "server"
	TargetPreferEdge   ExecutionTarget = "prefer-edge"
	TargetPreferServer ExecutionTarget = "prefer-server"
)

var (
	ErrNotFound      = errors.New("không tìm thấy tài nguyên")
	ErrConflict      = errors.New("xung đột trạng thái hoặc vượt giới hạn")
	ErrQuotaExceeded = errors.New("vượt quá dung lượng lưu trữ kết quả cho phép (100 MB)")
	ErrInvalidInput  = errors.New("yêu cầu không hợp lệ")
)

const (
	maxLogsPerRun        = 500
	maxPayloadBytes      = 256 * 1024
	DefaultRetentionDays = 7
	DefaultQuotaBytes    = int64(100 * 1024 * 1024) // 100 MB per account
	DefaultTempTaskTTL   = 5 * time.Minute
)

var reservedAutoNameRe = regexp.MustCompile(`^none[0-9]+$`)

type ExecutionConfig struct {
	MaxTasks          int    `json:"maxTasks,omitempty"`
	MaxConcurrent     int    `json:"maxConcurrent,omitempty"`
	TimeoutSeconds    int    `json:"timeoutSeconds,omitempty"`
	OnDuplicate       string `json:"onDuplicate,omitempty"` // "reject" | "returnExisting"
	OnBusy            string `json:"onBusy,omitempty"`      // "queue" | "reject"
	Retry             int    `json:"retry,omitempty"`
	RetryDelaySeconds int    `json:"retryDelaySeconds,omitempty"`
	Recovery          string `json:"recovery,omitempty"`      // "restart" | "resume" | "manual" | "none"
	Target            string `json:"target,omitempty"`        // "auto" | "edge" | "server" | "prefer-edge" | "prefer-server"
	Workload          string `json:"workload,omitempty"`      // "auto" | "io" | "cpu" | "memory" | "mixed"
	MemoryMB          int    `json:"memoryMB,omitempty"`      // Estimated memory hint in MiB
	Priority          string `json:"priority,omitempty"`      // "low" | "normal" | "high"
	MisfirePolicy     string `json:"misfirePolicy,omitempty"` // "skip" | "run-once" | "catch-up"
	MaxCatchUp        int    `json:"maxCatchUp,omitempty"`
	ChildConcurrency  int    `json:"childConcurrency,omitempty"`
}

type ResultConfig struct {
	Enabled       *bool `json:"enabled,omitempty"`
	RetentionDays int   `json:"retentionDays,omitempty"`
}

type ScriptManifest struct {
	Version     int                    `json:"version"`
	Description string                 `json:"description,omitempty"`
	Input       map[string]any         `json:"input,omitempty"`
	Output      map[string]any         `json:"output,omitempty"`
	Execution   *ExecutionConfig       `json:"execution,omitempty"`
	Result      *ResultConfig          `json:"result,omitempty"`
	Permissions []string               `json:"permissions,omitempty"`
	Extra       map[string]interface{} `json:"-"`
}

type Deployment struct {
	ID              string `json:"id"`
	ProjectID       string `json:"projectId"`
	OwnerID         string `json:"ownerId"`
	Version         int    `json:"version"`
	SourceHash      string `json:"sourceHash,omitempty"`
	CompilerVersion string `json:"compilerVersion"`
	SDKVersion      string `json:"sdkVersion"`
	Status          string `json:"status"`
	CreatedAt       string `json:"createdAt"`
}

type Script struct {
	ID            string            `json:"id"`
	DeploymentID  string            `json:"deploymentId"`
	Name          string            `json:"name"`
	Source        string            `json:"source"`
	Manifest      *ScriptManifest   `json:"manifest,omitempty"`
	SharedModules map[string]string `json:"sharedModules,omitempty"`
	ServerModules map[string]string `json:"serverModules,omitempty"`
	CreatedAt     string            `json:"createdAt"`
}

type Task struct {
	ID            string            `json:"id"`
	OwnerID       string            `json:"-"`
	ProjectID     string            `json:"projectId"`
	ScriptName    string            `json:"scriptName"`
	TaskName      string            `json:"taskName"`
	DeploymentID  string            `json:"deploymentId"`
	Input         map[string]any    `json:"input"`
	InputHash     string            `json:"inputHash,omitempty"`
	AutoDelete    bool              `json:"autoDelete"`
	IsAutoNamed   bool              `json:"isAutoNamed,omitempty"`
	DeleteAfterAt *time.Time        `json:"-"`
	TriggerType   string            `json:"triggerType"`
	TriggerConfig *cron.TriggerSpec `json:"triggerConfig,omitempty"`
	Timezone      string            `json:"timezone"`
	Enabled       bool              `json:"enabled"`
	NextRunAt     *string           `json:"nextRunAt"`
	CreatedAt     string            `json:"createdAt"`
	UpdatedAt     string            `json:"updatedAt"`
}

type Run struct {
	seq               int64
	ID                string         `json:"id"`
	TaskID            string         `json:"taskId"`
	ScriptID          string         `json:"scriptId"`
	DeploymentID      string         `json:"deploymentId,omitempty"`
	ParentRunID       string         `json:"parentRunId,omitempty"`
	RootRunID         string         `json:"rootRunId,omitempty"`
	Depth             int            `json:"depth,omitempty"`
	ChildKey          string         `json:"childKey,omitempty"`
	ChildConcurrency  int            `json:"childConcurrency,omitempty"`
	WaitMode          string         `json:"waitMode,omitempty"` // "" | "one" | "all" | "any"
	WaitTargetID      string         `json:"waitTargetId,omitempty"`
	WaitReason        string         `json:"waitReason,omitempty"`
	RecoveryPolicy    string         `json:"recoveryPolicy,omitempty"`
	RecoveryState     string         `json:"recoveryState,omitempty"`
	RetryAt           *time.Time     `json:"retryAt,omitempty"`
	LeaseToken        string         `json:"-"`
	ExecutionTarget   string         `json:"executionTarget,omitempty"`
	IdempotencyKey    string         `json:"idempotencyKey,omitempty"`
	CheckpointVersion string         `json:"checkpointVersion,omitempty"`
	InputSnapshot     map[string]any `json:"inputSnapshot"`
	InputHash         string         `json:"inputHash,omitempty"`
	HasOutput         bool           `json:"hasOutput,omitempty"`
	Status            RunStatus      `json:"status"`
	Progress          int            `json:"progress"`
	Message           string         `json:"message"`
	Output            any            `json:"output,omitempty"`
	Error             string         `json:"error,omitempty"`
	Checkpoint        string         `json:"checkpoint,omitempty"`
	Attempt           int            `json:"attempt"`
	WorkerID          string         `json:"workerId,omitempty"`
	LeaseExpiresAt    *time.Time     `json:"leaseExpiresAt,omitempty"`
	HeartbeatAt       *time.Time     `json:"heartbeatAt,omitempty"`
	StartedAt         *string        `json:"startedAt,omitempty"`
	FinishedAt        *string        `json:"finishedAt,omitempty"`
	CreatedAt         string         `json:"createdAt"`
}

type ResultRecord struct {
	ID           string    `json:"id"`
	OwnerID      string    `json:"-"`
	ProjectID    string    `json:"projectId"`
	TaskID       string    `json:"taskId"`
	RunID        string    `json:"runId"`
	ScriptName   string    `json:"scriptName"`
	TaskName     string    `json:"taskName"`
	DeploymentID string    `json:"deploymentId"`
	InputHash    string    `json:"inputHash"`
	StoragePath  string    `json:"storagePath"`
	SizeBytes    int64     `json:"sizeBytes"`
	Output       any       `json:"output"`
	ExpiresAt    time.Time `json:"expiresAt"`
	CreatedAt    time.Time `json:"createdAt"`
}

type StorageUsage struct {
	OwnerID    string `json:"ownerId"`
	UsedBytes  int64  `json:"usedBytes"`
	QuotaBytes int64  `json:"quotaBytes"`
}

type ExecuteInput struct {
	OwnerID        string
	ProjectID      string
	DeploymentID   string
	ScriptName     string
	Operation      string // "start" | "last" | "lastOrStart"
	TaskName       string // "" or "none" -> auto-generated none1, none2...
	AutoDelete     *bool  // nil -> default (true for auto-named, false for named)
	MaxAgeSeconds  int
	Input          map[string]any
	Trigger        *cron.TriggerSpec
	IdempotencyKey string
}

type ExecuteResult struct {
	TaskID          string    `json:"taskId"`
	RunID           string    `json:"runId,omitempty"`
	ProjectID       string    `json:"projectId"`
	ScriptName      string    `json:"scriptName"`
	TaskName        string    `json:"taskName"`
	DeploymentID    string    `json:"deploymentId"`
	Operation       string    `json:"operation"`
	AutoDelete      bool      `json:"autoDelete"`
	IsAutoNamed     bool      `json:"isAutoNamed"`
	Reused          bool      `json:"reused"`
	Cached          bool      `json:"cached"`
	Status          RunStatus `json:"status"`
	Progress        int       `json:"progress"`
	Message         string    `json:"message"`
	Output          any       `json:"output,omitempty"`
	Error           string    `json:"error,omitempty"`
	ResultExpiresAt *string   `json:"resultExpiresAt,omitempty"`
	StoragePath     string    `json:"storagePath,omitempty"`
	CreatedAt       string    `json:"createdAt"`
	UpdatedAt       string    `json:"updatedAt"`
}

type LogEntry struct {
	ID        int64  `json:"id"`
	RunID     string `json:"runId"`
	Level     string `json:"level"`
	Message   string `json:"message"`
	CreatedAt string `json:"createdAt"`
}

type TaskSummary struct {
	ID              string    `json:"id"`
	ProjectID       string    `json:"projectId"`
	ScriptName      string    `json:"scriptName"`
	TaskName        string    `json:"taskName"`
	DeploymentID    string    `json:"deploymentId"`
	Enabled         bool      `json:"enabled"`
	TriggerType     string    `json:"triggerType"`
	NextRunAt       *string   `json:"nextRunAt"`
	Status          RunStatus `json:"status"`
	Progress        int       `json:"progress"`
	Message         string    `json:"message"`
	Output          any       `json:"output,omitempty"`
	Error           string    `json:"error,omitempty"`
	RunID           string    `json:"runId,omitempty"`
	ParentRunID     string    `json:"parentRunId,omitempty"`
	RootRunID       string    `json:"rootRunId,omitempty"`
	Depth           int       `json:"depth,omitempty"`
	ExecutionTarget string    `json:"executionTarget,omitempty"`
	RecoveryPolicy  string    `json:"recoveryPolicy,omitempty"`
	WaitReason      string    `json:"waitReason,omitempty"`
	Checkpoint      string    `json:"checkpoint,omitempty"`
	Attempt         int       `json:"attempt,omitempty"`
	CreatedAt       string    `json:"createdAt"`
	UpdatedAt       string    `json:"updatedAt"`
}

type CreateDeploymentInput struct {
	OwnerID         string
	ProjectID       string
	SourceHash      string
	CompilerVersion string
	SDKVersion      string
	Schedules       []struct {
		Name     string          `json:"name"`
		Source   string          `json:"source"`
		Manifest *ScriptManifest `json:"manifest,omitempty"`
	}
	SharedModules map[string]string
	ServerModules map[string]string
}

type CreateTaskInput struct {
	OwnerID      string
	ProjectID    string
	DeploymentID string
	ScriptName   string
	TaskName     string
	Input        map[string]any
	Trigger      *cron.TriggerSpec
}

type ClaimedJob struct {
	Run    *Run
	Task   *Task
	Script *Script
}

func newID(prefix string) string {
	buf := make([]byte, 8)
	_, _ = rand.Read(buf)
	return fmt.Sprintf("%s-%s", prefix, hex.EncodeToString(buf))
}

func assertPayloadSize(v any, label string) error {
	raw, err := json.Marshal(v)
	if err != nil {
		return err
	}
	if len(raw) > maxPayloadBytes {
		return fmt.Errorf("%s vượt quá giới hạn kích thước (%d bytes)", label, maxPayloadBytes)
	}
	return nil
}

// MemoryStore is a concurrency-safe in-memory repository matching the PostgreSQL schema
// in server/migrations/001_scheduler_schema.sql.
type MemoryStore struct {
	mu           sync.Mutex
	deployments  map[string]*Deployment
	scripts      map[string]*Script
	tasks        map[string]*Task
	runs         map[string]*Run
	logs         map[string][]LogEntry
	results      map[string]*ResultRecord // runID -> ResultRecord
	metrics      []ExecutionMetric
	counters     map[string]int64 // "owner|project|script" -> lastNumber
	storageUsage map[string]int64 // ownerID -> usedBytes
	quotaBytes   int64
	limits       SchedulerLimits
	logSeq       int64
	runSeq       int64
}

func NewMemoryStore() *MemoryStore {
	return &MemoryStore{
		deployments:  make(map[string]*Deployment),
		scripts:      make(map[string]*Script),
		tasks:        make(map[string]*Task),
		runs:         make(map[string]*Run),
		logs:         make(map[string][]LogEntry),
		results:      make(map[string]*ResultRecord),
		metrics:      make([]ExecutionMetric, 0),
		counters:     make(map[string]int64),
		storageUsage: make(map[string]int64),
		quotaBytes:   DefaultQuotaBytes,
		limits:       DefaultSchedulerLimits(),
		logSeq:       1,
		runSeq:       1,
	}
}

func (s *MemoryStore) SetQuotaBytes(quota int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if quota > 0 {
		s.quotaBytes = quota
	}
}

func (s *MemoryStore) GetStorageUsage(ownerID string) StorageUsage {
	s.mu.Lock()
	defer s.mu.Unlock()
	return StorageUsage{
		OwnerID:    ownerID,
		UsedBytes:  s.storageUsage[ownerID],
		QuotaBytes: s.quotaBytes,
	}
}

func counterKey(ownerID, projectID, scriptName string) string {
	return ownerID + "\x00" + projectID + "\x00" + scriptName
}

func hashInput(input map[string]any) string {
	if input == nil {
		input = map[string]any{}
	}
	// Go's encoding/json sorts map keys lexicographically, producing a canonical representation.
	raw, _ := json.Marshal(input)
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

func isPeriodicTrigger(triggerType string) bool {
	return triggerType == "interval" || triggerType == "cron"
}

func (s *MemoryStore) allocateAutoNameLocked(ownerID, projectID, scriptName string) string {
	key := counterKey(ownerID, projectID, scriptName)
	next := s.counters[key] + 1
	s.counters[key] = next
	return fmt.Sprintf("none%d", next)
}

func retentionDurationForScript(script *Script) time.Duration {
	days := DefaultRetentionDays
	if script != nil && script.Manifest != nil && script.Manifest.Result != nil {
		if script.Manifest.Result.RetentionDays > 0 && script.Manifest.Result.RetentionDays < days {
			days = script.Manifest.Result.RetentionDays
		}
	}
	return time.Duration(days) * 24 * time.Hour
}

func resultStorageEnabledForScript(script *Script) bool {
	if script != nil && script.Manifest != nil && script.Manifest.Result != nil && script.Manifest.Result.Enabled != nil {
		return *script.Manifest.Result.Enabled
	}
	return true
}

// ComputeDeploymentSourceHash returns a deterministic SHA-256 hex digest covering
// all schedule sources, manifests, shared modules, server modules, and SDK/compiler versions.
func ComputeDeploymentSourceHash(in CreateDeploymentInput) string {
	type schedHashEntry struct {
		Name     string          `json:"name"`
		Source   string          `json:"source"`
		Manifest *ScriptManifest `json:"manifest,omitempty"`
	}
	schedules := make([]schedHashEntry, 0, len(in.Schedules))
	for _, s := range in.Schedules {
		schedules = append(schedules, schedHashEntry{
			Name:     s.Name,
			Source:   s.Source,
			Manifest: s.Manifest,
		})
	}
	sort.Slice(schedules, func(i, j int) bool { return schedules[i].Name < schedules[j].Name })

	compilerVer := in.CompilerVersion
	if compilerVer == "" {
		compilerVer = "0.0.34"
	}
	sdkVer := in.SDKVersion
	if sdkVer == "" {
		sdkVer = "1"
	}
	shared := in.SharedModules
	if shared == nil {
		shared = map[string]string{}
	}
	server := in.ServerModules
	if server == nil {
		server = map[string]string{}
	}

	canonical := struct {
		ProjectID       string            `json:"projectId"`
		CompilerVersion string            `json:"compilerVersion"`
		SDKVersion      string            `json:"sdkVersion"`
		Schedules       []schedHashEntry  `json:"schedules"`
		SharedModules   map[string]string `json:"sharedModules"`
		ServerModules   map[string]string `json:"serverModules"`
	}{
		ProjectID:       in.ProjectID,
		CompilerVersion: compilerVer,
		SDKVersion:      sdkVer,
		Schedules:       schedules,
		SharedModules:   shared,
		ServerModules:   server,
	}
	raw, _ := json.Marshal(canonical)
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

func (s *MemoryStore) CreateDeployment(in CreateDeploymentInput) (*Deployment, []*Script) {
	s.mu.Lock()
	defer s.mu.Unlock()

	version := 1
	for _, d := range s.deployments {
		if d.OwnerID == in.OwnerID && d.ProjectID == in.ProjectID && d.Version >= version {
			version = d.Version + 1
		}
	}

	now := time.Now().UTC().Format(time.RFC3339)
	compilerVer := in.CompilerVersion
	if compilerVer == "" {
		compilerVer = "0.0.34"
	}
	sdkVer := in.SDKVersion
	if sdkVer == "" {
		sdkVer = "1"
	}
	sourceHash := ComputeDeploymentSourceHash(in)

	// Demote previous active deployments for the same owner+project so exactly one is ACTIVE.
	for _, d := range s.deployments {
		if d.OwnerID == in.OwnerID && d.ProjectID == in.ProjectID && d.Status == "ACTIVE" {
			d.Status = "INACTIVE"
		}
	}

	dep := &Deployment{
		ID:              newID("dep"),
		ProjectID:       in.ProjectID,
		OwnerID:         in.OwnerID,
		Version:         version,
		SourceHash:      sourceHash,
		CompilerVersion: compilerVer,
		SDKVersion:      sdkVer,
		Status:          "ACTIVE",
		CreatedAt:       now,
	}
	s.deployments[dep.ID] = dep

	created := make([]*Script, 0, len(in.Schedules))
	for _, item := range in.Schedules {
		sharedCopy := make(map[string]string, len(in.SharedModules))
		for k, v := range in.SharedModules {
			sharedCopy[k] = v
		}
		serverCopy := make(map[string]string, len(in.ServerModules))
		for k, v := range in.ServerModules {
			serverCopy[k] = v
		}
		scr := &Script{
			ID:            newID("scr"),
			DeploymentID:  dep.ID,
			Name:          item.Name,
			Source:        item.Source,
			Manifest:      item.Manifest,
			SharedModules: sharedCopy,
			ServerModules: serverCopy,
			CreatedAt:     now,
		}
		s.scripts[scr.ID] = scr
		created = append(created, scr)
	}
	return dep, created
}

func (s *MemoryStore) ListDeployments(ownerID, projectID string) []*Deployment {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.listDeploymentsLocked(ownerID, projectID)
}

func (s *MemoryStore) listDeploymentsLocked(ownerID, projectID string) []*Deployment {
	out := make([]*Deployment, 0)
	for _, d := range s.deployments {
		if d.OwnerID != ownerID {
			continue
		}
		if projectID != "" && d.ProjectID != projectID {
			continue
		}
		out = append(out, d)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Version > out[j].Version })
	return out
}

func (s *MemoryStore) GetDeployment(ownerID, deploymentID string) (*Deployment, []*Script, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	dep, ok := s.deployments[deploymentID]
	if !ok || dep.OwnerID != ownerID {
		return nil, nil, false
	}
	scripts := make([]*Script, 0)
	for _, scr := range s.scripts {
		if scr.DeploymentID == dep.ID {
			scripts = append(scripts, scr)
		}
	}
	sort.Slice(scripts, func(i, j int) bool { return scripts[i].Name < scripts[j].Name })
	return dep, scripts, true
}

func (s *MemoryStore) ActivateDeployment(ownerID, deploymentID string) (*Deployment, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	target, ok := s.deployments[deploymentID]
	if !ok || target.OwnerID != ownerID {
		return nil, ErrNotFound
	}
	for _, d := range s.deployments {
		if d.OwnerID == ownerID && d.ProjectID == target.ProjectID {
			if d.ID == target.ID {
				d.Status = "ACTIVE"
			} else if d.Status == "ACTIVE" {
				d.Status = "INACTIVE"
			}
		}
	}
	return target, nil
}

func (s *MemoryStore) DeleteDeployment(ownerID, deploymentID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	target, ok := s.deployments[deploymentID]
	if !ok || target.OwnerID != ownerID {
		return ErrNotFound
	}
	if target.Status == "ACTIVE" {
		return fmt.Errorf("%w: không thể xóa deployment đang hoạt động", ErrConflict)
	}
	for _, t := range s.tasks {
		if t.OwnerID == ownerID && t.DeploymentID == deploymentID {
			return fmt.Errorf("%w: deployment đang được tham chiếu bởi task %q", ErrConflict, t.TaskName)
		}
	}
	for id, scr := range s.scripts {
		if scr.DeploymentID == deploymentID {
			delete(s.scripts, id)
		}
	}
	delete(s.deployments, deploymentID)
	return nil
}

func (s *MemoryStore) findScriptLocked(ownerID, projectID, scriptName, deploymentID string) *Script {
	deps := s.listDeploymentsLocked(ownerID, projectID)
	var target *Deployment
	if deploymentID != "" {
		for _, d := range deps {
			if d.ID == deploymentID {
				target = d
				break
			}
		}
	} else {
		for _, d := range deps {
			if d.Status == "ACTIVE" {
				target = d
				break
			}
		}
		if target == nil && len(deps) > 0 {
			target = deps[0]
		}
	}
	if target == nil {
		return nil
	}
	for _, scr := range s.scripts {
		if scr.DeploymentID == target.ID && scr.Name == scriptName {
			return scr
		}
	}
	return nil
}

func (s *MemoryStore) CreateTask(in CreateTaskInput) (*TaskSummary, bool, error) {
	if err := assertPayloadSize(in.Input, "input"); err != nil {
		return nil, false, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	script := s.findScriptLocked(in.OwnerID, in.ProjectID, in.ScriptName, in.DeploymentID)
	if script == nil {
		return nil, false, fmt.Errorf("%w: không tìm thấy Schedule %q trong project %q", ErrNotFound, in.ScriptName, in.ProjectID)
	}
	if script.Manifest != nil && len(script.Manifest.Input) > 0 {
		if err := ValidateSchemaPayload(script.Manifest.Input, in.Input, "input"); err != nil {
			return nil, false, err
		}
	}

	maxTasks := 10
	maxConcurrent := 2
	onDuplicate := "reject"
	onBusy := "queue"
	if script.Manifest != nil && script.Manifest.Execution != nil {
		cfg := script.Manifest.Execution
		if cfg.MaxTasks > 0 {
			maxTasks = cfg.MaxTasks
		}
		if cfg.MaxConcurrent > 0 {
			maxConcurrent = cfg.MaxConcurrent
		}
		if cfg.OnDuplicate != "" {
			onDuplicate = cfg.OnDuplicate
		}
		if cfg.OnBusy != "" {
			onBusy = cfg.OnBusy
		}
	}

	for _, t := range s.tasks {
		if t.OwnerID == in.OwnerID && t.ProjectID == in.ProjectID && t.ScriptName == in.ScriptName && t.TaskName == in.TaskName {
			if onDuplicate == "returnExisting" {
				return s.toSummaryLocked(t), true, nil
			}
			return nil, false, fmt.Errorf("%w: task %q đã tồn tại cho Schedule %q", ErrConflict, in.TaskName, in.ScriptName)
		}
	}

	taskCount := 0
	for _, t := range s.tasks {
		if t.OwnerID == in.OwnerID && t.ProjectID == in.ProjectID && t.ScriptName == in.ScriptName {
			taskCount++
		}
	}
	if taskCount >= maxTasks {
		return nil, false, fmt.Errorf("%w: vượt quá giới hạn maxTasks (%d) cho Schedule %q", ErrConflict, maxTasks, in.ScriptName)
	}

	activeRuns := 0
	for _, r := range s.runs {
		if r.ScriptID == script.ID && (r.Status == StatusRunning || r.Status == StatusQueued) {
			activeRuns++
		}
	}
	if onBusy == "reject" && activeRuns >= maxConcurrent {
		return nil, false, fmt.Errorf("%w: Schedule %q đang bận (maxConcurrent=%d)", ErrConflict, in.ScriptName, maxConcurrent)
	}

	now := time.Now().UTC()
	nowStr := now.Format(time.RFC3339)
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
		return nil, false, fmt.Errorf("loại trigger không hợp lệ: %q", triggerType)
	}

	var nextRunStr *string
	next := cron.ComputeNextRunAt(in.Trigger, now)
	if next == nil && (triggerType == "at" || triggerType == "cron") {
		return nil, false, fmt.Errorf("cấu hình trigger %q không hợp lệ", triggerType)
	}
	if next != nil {
		v := next.Format(time.RFC3339)
		nextRunStr = &v
	}

	inputCopy := make(map[string]any, len(in.Input))
	for k, v := range in.Input {
		inputCopy[k] = v
	}

	task := &Task{
		ID:            newID("tsk"),
		OwnerID:       in.OwnerID,
		ProjectID:     in.ProjectID,
		ScriptName:    in.ScriptName,
		TaskName:      in.TaskName,
		DeploymentID:  script.DeploymentID,
		Input:         inputCopy,
		TriggerType:   triggerType,
		TriggerConfig: in.Trigger,
		Timezone:      tz,
		Enabled:       true,
		NextRunAt:     nextRunStr,
		CreatedAt:     nowStr,
		UpdatedAt:     nowStr,
	}
	s.tasks[task.ID] = task

	if triggerType == "immediate" {
		s.enqueueRunLocked(task, script, 1)
		task.NextRunAt = nil
	}
	return s.toSummaryLocked(task), false, nil
}

func (s *MemoryStore) enqueueRunLocked(task *Task, script *Script, attempt int) *Run {
	nowStr := time.Now().UTC().Format(time.RFC3339)
	snap := make(map[string]any, len(task.Input))
	for k, v := range task.Input {
		snap[k] = v
	}
	run := &Run{
		seq:           s.runSeq,
		ID:            newID("run"),
		TaskID:        task.ID,
		ScriptID:      script.ID,
		DeploymentID:  script.DeploymentID,
		InputSnapshot: snap,
		InputHash:     hashInput(snap),
		Status:        StatusQueued,
		Progress:      0,
		Message:       "Đang chờ thực thi",
		Attempt:       attempt,
		CreatedAt:     nowStr,
	}
	s.runSeq++
	s.runs[run.ID] = run
	s.logs[run.ID] = []LogEntry{}
	return run
}

func (s *MemoryStore) latestRunLocked(taskID string) *Run {
	var latest *Run
	for _, r := range s.runs {
		if r.TaskID != taskID {
			continue
		}
		if latest == nil || r.seq > latest.seq {
			latest = r
		}
	}
	return latest
}

func (s *MemoryStore) toSummaryLocked(task *Task) *TaskSummary {
	sum := &TaskSummary{
		ID:           task.ID,
		ProjectID:    task.ProjectID,
		ScriptName:   task.ScriptName,
		TaskName:     task.TaskName,
		DeploymentID: task.DeploymentID,
		Enabled:      task.Enabled,
		TriggerType:  task.TriggerType,
		NextRunAt:    task.NextRunAt,
		Status:       StatusQueued,
		Progress:     0,
		Message:      "",
		CreatedAt:    task.CreatedAt,
		UpdatedAt:    task.UpdatedAt,
	}
	if r := s.latestRunLocked(task.ID); r != nil {
		sum.Status = r.Status
		sum.Progress = r.Progress
		sum.Message = r.Message
		sum.Error = r.Error
		sum.RunID = r.ID
		sum.ParentRunID = r.ParentRunID
		sum.RootRunID = r.RootRunID
		sum.Depth = r.Depth
		sum.ExecutionTarget = r.ExecutionTarget
		sum.RecoveryPolicy = r.RecoveryPolicy
		sum.WaitReason = r.WaitReason
		sum.Checkpoint = r.Checkpoint
		sum.Attempt = r.Attempt
		if rec := s.results[r.ID]; rec != nil {
			if rec.ExpiresAt.After(time.Now().UTC()) {
				sum.Output = rec.Output
			}
		} else if r.Output != nil && !r.HasOutput {
			sum.Output = r.Output
		}
	}
	return sum
}

func (s *MemoryStore) ListTasks(ownerID, projectID, scriptName string, status RunStatus) []*TaskSummary {
	s.mu.Lock()
	defer s.mu.Unlock()

	out := make([]*TaskSummary, 0)
	for _, t := range s.tasks {
		if t.OwnerID != ownerID {
			continue
		}
		if projectID != "" && t.ProjectID != projectID {
			continue
		}
		if scriptName != "" && t.ScriptName != scriptName {
			continue
		}
		sum := s.toSummaryLocked(t)
		if status != "" && sum.Status != status {
			continue
		}
		out = append(out, sum)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
	return out
}

func (s *MemoryStore) GetTask(ownerID, taskID string) (*TaskSummary, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, ok := s.tasks[taskID]
	if !ok || t.OwnerID != ownerID {
		return nil, false
	}
	return s.toSummaryLocked(t), true
}

func (s *MemoryStore) DeleteTask(ownerID, taskID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, ok := s.tasks[taskID]
	if !ok || t.OwnerID != ownerID {
		return false
	}
	delete(s.tasks, taskID)
	for id, r := range s.runs {
		if r.TaskID == taskID {
			if rec := s.results[id]; rec != nil {
				s.storageUsage[ownerID] -= rec.SizeBytes
				if s.storageUsage[ownerID] < 0 {
					s.storageUsage[ownerID] = 0
				}
				delete(s.results, id)
			}
			delete(s.runs, id)
			delete(s.logs, id)
		}
	}
	return true
}

func (s *MemoryStore) CancelTask(ownerID, taskID string) (*TaskSummary, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, ok := s.tasks[taskID]
	if !ok || t.OwnerID != ownerID {
		return nil, false
	}
	if r := s.latestRunLocked(taskID); r != nil {
		if r.Status == StatusQueued {
			r.Status = StatusCancelled
			r.Message = "Đã hủy theo yêu cầu"
		} else if r.Status == StatusRunning {
			r.Status = StatusCancelling
			r.Message = "Đang hủy theo yêu cầu"
		}
	}
	t.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	return s.toSummaryLocked(t), true
}

func (s *MemoryStore) RestartTask(ownerID, taskID string) (*TaskSummary, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, ok := s.tasks[taskID]
	if !ok || t.OwnerID != ownerID {
		return nil, ErrNotFound
	}
	var targetScript *Script
	for _, scr := range s.scripts {
		if scr.DeploymentID == t.DeploymentID && scr.Name == t.ScriptName {
			targetScript = scr
			break
		}
	}
	if targetScript == nil {
		return nil, fmt.Errorf("%w: không tìm thấy script tương ứng", ErrConflict)
	}
	s.enqueueRunLocked(t, targetScript, 1)
	t.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	return s.toSummaryLocked(t), nil
}

func (s *MemoryStore) SetTaskEnabled(ownerID, taskID string, enabled bool) (*TaskSummary, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, ok := s.tasks[taskID]
	if !ok || t.OwnerID != ownerID {
		return nil, false
	}
	t.Enabled = enabled
	t.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	return s.toSummaryLocked(t), true
}

func (s *MemoryStore) GetTaskRuns(ownerID, taskID string) ([]*Run, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	t, ok := s.tasks[taskID]
	if !ok || t.OwnerID != ownerID {
		return nil, false
	}
	out := make([]*Run, 0)
	for _, r := range s.runs {
		if r.TaskID == taskID {
			out = append(out, r)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].seq > out[j].seq })
	return out, true
}

func (s *MemoryStore) GetRun(ownerID, runID string) (*Run, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.runs[runID]
	if !ok {
		return nil, false
	}
	t, ok := s.tasks[r.TaskID]
	if !ok || t.OwnerID != ownerID {
		return nil, false
	}
	return r, true
}

func (s *MemoryStore) GetRunLogs(ownerID, runID string) ([]LogEntry, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.runs[runID]
	if !ok {
		return nil, false
	}
	t, ok := s.tasks[r.TaskID]
	if !ok || t.OwnerID != ownerID {
		return nil, false
	}
	entries := s.logs[runID]
	if entries == nil {
		return []LogEntry{}, true
	}
	out := make([]LogEntry, len(entries))
	copy(out, entries)
	return out, true
}

func (s *MemoryStore) AppendLog(runID, level, message string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(message) > 4096 {
		message = message[:4096]
	}
	list := s.logs[runID]
	list = append(list, LogEntry{
		ID:        s.logSeq,
		RunID:     runID,
		Level:     level,
		Message:   message,
		CreatedAt: time.Now().UTC().Format(time.RFC3339),
	})
	s.logSeq++
	if len(list) > maxLogsPerRun {
		list = list[len(list)-maxLogsPerRun:]
	}
	s.logs[runID] = list
}

// EnqueueDueTasks scans enabled tasks whose NextRunAt <= now, prevents duplicate
// active runs, enqueues due runs, and advances NextRunAt for periodic triggers.
func (s *MemoryStore) EnqueueDueTasks(now time.Time) int {
	now = now.UTC()
	s.mu.Lock()
	defer s.mu.Unlock()

	enqueued := 0
	for _, t := range s.tasks {
		if !t.Enabled || t.NextRunAt == nil || *t.NextRunAt == "" {
			continue
		}
		dueAt, err := time.Parse(time.RFC3339, *t.NextRunAt)
		if err != nil || dueAt.After(now) {
			continue
		}

		// Prevent duplicate enqueue if a queued or running run already exists for this task
		hasActive := false
		for _, r := range s.runs {
			if r.TaskID == t.ID && (r.Status == StatusQueued || r.Status == StatusRunning || r.Status == StatusCancelling) {
				hasActive = true
				break
			}
		}
		if hasActive {
			continue
		}

		var targetScript *Script
		for _, scr := range s.scripts {
			if scr.DeploymentID == t.DeploymentID && scr.Name == t.ScriptName {
				targetScript = scr
				break
			}
		}
		if targetScript == nil {
			continue
		}

		s.enqueueRunLocked(t, targetScript, 1)
		enqueued++
		t.UpdatedAt = now.Format(time.RFC3339)

		if isPeriodicTrigger(t.TriggerType) && t.TriggerConfig != nil {
			next := cron.ComputeNextRunAt(t.TriggerConfig, now)
			if next != nil {
				v := next.Format(time.RFC3339)
				t.NextRunAt = &v
			} else {
				t.NextRunAt = nil
			}
		} else {
			t.NextRunAt = nil
		}
	}
	return enqueued
}

// ClaimNextQueuedRun atomically claims the next eligible queued run enforcing maxConcurrent.
func (s *MemoryStore) ClaimNextQueuedRun(workerID string, lease time.Duration) *ClaimedJob {
	return s.ClaimNextQueuedRunAt(workerID, lease, time.Now().UTC())
}

// ClaimNextQueuedRunAt is identical to ClaimNextQueuedRun with an explicit clock.
func (s *MemoryStore) ClaimNextQueuedRunAt(workerID string, lease time.Duration, now time.Time) *ClaimedJob {
	now = now.UTC()
	s.mu.Lock()
	defer s.mu.Unlock()

	queued := make([]*Run, 0)
	for _, r := range s.runs {
		if r.Status == StatusQueued {
			queued = append(queued, r)
		}
	}
	sort.Slice(queued, func(i, j int) bool { return queued[i].seq < queued[j].seq })

	for _, r := range queued {
		t := s.tasks[r.TaskID]
		scr := s.scripts[r.ScriptID]
		if t == nil || scr == nil || !t.Enabled {
			continue
		}
		// Enforce per-user concurrency limit
		userRunning := 0
		for _, other := range s.runs {
			if other.Status != StatusRunning {
				continue
			}
			if ot := s.tasks[other.TaskID]; ot != nil && ot.OwnerID == t.OwnerID {
				userRunning++
			}
		}
		if s.limits.MaxUserConcurrency > 0 && userRunning >= s.limits.MaxUserConcurrency {
			continue
		}
		// Enforce per-parent child concurrency limit (default 3)
		if r.ParentRunID != "" {
			parentLimit := r.ChildConcurrency
			if parentLimit <= 0 {
				parentLimit = s.limits.MaxChildConcurrency
			}
			if parentLimit > 0 && (s.limits.MaxChildConcurrency <= 0 || parentLimit > s.limits.MaxChildConcurrency) {
				parentLimit = s.limits.MaxChildConcurrency
			}
			childRunning := 0
			for _, other := range s.runs {
				if other.ParentRunID == r.ParentRunID && other.Status == StatusRunning {
					childRunning++
				}
			}
			if parentLimit > 0 && childRunning >= parentLimit {
				continue
			}
		}
		maxConcurrent := 2
		if scr.Manifest != nil && scr.Manifest.Execution != nil && scr.Manifest.Execution.MaxConcurrent > 0 {
			maxConcurrent = scr.Manifest.Execution.MaxConcurrent
		}
		running := 0
		for _, other := range s.runs {
			if other.ScriptID == scr.ID && other.Status == StatusRunning {
				running++
			}
		}
		if running >= maxConcurrent {
			continue
		}
		r.Status = StatusRunning
		r.WorkerID = workerID
		r.LeaseToken = newLeaseToken()
		started := now.Format(time.RFC3339)
		r.StartedAt = &started
		hb := now
		exp := now.Add(lease)
		r.HeartbeatAt = &hb
		r.LeaseExpiresAt = &exp
		return &ClaimedJob{Run: r, Task: t, Script: scr}
	}
	return nil
}

// RenewLease extends a worker's lease only if workerID still owns the run.
func (s *MemoryStore) RenewLease(runID, workerID string, lease time.Duration, now time.Time) bool {
	now = now.UTC()
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.runs[runID]
	if !ok || r.WorkerID != workerID || (r.Status != StatusRunning && r.Status != StatusCancelling) {
		return false
	}
	hb := now
	exp := now.Add(lease)
	r.HeartbeatAt = &hb
	r.LeaseExpiresAt = &exp
	return true
}

// IsRunCancelling reports whether a run has been flagged for cancellation.
func (s *MemoryStore) IsRunCancelling(runID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.runs[runID]
	if !ok {
		return true
	}
	return r.Status == StatusCancelling || r.Status == StatusCancelled
}

// UpdateRunProgress updates progress and message with worker lease fencing.
func (s *MemoryStore) UpdateRunProgress(runID, workerID string, progress int, message string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.runs[runID]
	if !ok || r.WorkerID != workerID || r.Status != StatusRunning {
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

const maxCheckpointBytes = 64 * 1024

// UpdateRunCheckpoint persists a bounded checkpoint string with worker lease fencing.
func (s *MemoryStore) UpdateRunCheckpoint(runID, workerID string, checkpoint string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.runs[runID]
	if !ok || r.WorkerID != workerID || r.Status != StatusRunning {
		return false
	}
	if len(checkpoint) > maxCheckpointBytes {
		return false
	}
	r.Checkpoint = checkpoint
	return true
}

// CompleteRunByWorker finalizes a run only if workerID still holds the lease.
func (s *MemoryStore) CompleteRunByWorker(runID, workerID string, output any, now time.Time) (*ResultRecord, error) {
	s.mu.Lock()
	r, ok := s.runs[runID]
	if !ok {
		s.mu.Unlock()
		return nil, ErrNotFound
	}
	if r.WorkerID != workerID {
		s.mu.Unlock()
		return nil, fmt.Errorf("%w: worker %q đã mất quyền sở hữu lượt chạy %q", ErrConflict, workerID, runID)
	}
	s.mu.Unlock()
	return s.CompleteRun(runID, output, now)
}

// FailRunByWorker marks a run failed/cancelled/timeout only if workerID still holds the lease.
func (s *MemoryStore) FailRunByWorker(runID, workerID string, status RunStatus, errMsg string, now time.Time) error {
	s.mu.Lock()
	r, ok := s.runs[runID]
	if !ok {
		s.mu.Unlock()
		return ErrNotFound
	}
	if r.WorkerID != workerID {
		s.mu.Unlock()
		return fmt.Errorf("%w: worker %q đã mất quyền sở hữu lượt chạy %q", ErrConflict, workerID, runID)
	}
	s.mu.Unlock()
	return s.FailRun(runID, status, errMsg, now)
}

// RecoverExpiredLeases requeues, waits for retry, marks manual, or fails running jobs
// whose worker lease has expired according to their recovery policy.
func (s *MemoryStore) RecoverExpiredLeases(now time.Time) int {
	now = now.UTC()
	s.mu.Lock()
	defer s.mu.Unlock()
	recovered := 0
	for _, r := range s.runs {
		if r.LeaseExpiresAt == nil || r.LeaseExpiresAt.After(now) {
			continue
		}
		if r.Status == StatusCancelling {
			r.Status = StatusCancelled
			r.WorkerID = ""
			r.LeaseToken = ""
			r.LeaseExpiresAt = nil
			r.HeartbeatAt = nil
			r.Message = "Đã hủy (worker mất kết nối trong khi hủy)"
			fin := now.Format(time.RFC3339)
			r.FinishedAt = &fin
			recovered++
			continue
		}
		if r.Status != StatusRunning {
			continue
		}
		var execCfg *ExecutionConfig
		if scr := s.scripts[r.ScriptID]; scr != nil && scr.Manifest != nil {
			execCfg = scr.Manifest.Execution
		}
		applyRecoveryPolicy(r, execCfg, "Worker mất kết nối", now)
		recovered++
	}
	return recovered
}
