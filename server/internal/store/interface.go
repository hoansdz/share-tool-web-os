package store

import "time"

// Store defines the persistence contract shared by MemoryStore and PostgresStore.
type Store interface {
	SetQuotaBytes(quota int64)
	GetStorageUsage(ownerID string) StorageUsage

	// CreateDeployment replaces the project's current version. Every task moves to the new
	// scripts and the old versions are removed. A nil deployment means nothing was saved.
	CreateDeployment(in CreateDeploymentInput) (*Deployment, []*Script)
	SaveDeployment(in CreateDeploymentInput) (*Deployment, []*Script, error)
	ListDeployments(ownerID, projectID string) []*Deployment
	GetDeployment(ownerID, deploymentID string) (*Deployment, []*Script, bool)

	CreateTask(in CreateTaskInput) (*TaskSummary, bool, error)
	ListTasks(ownerID, projectID, scriptName string, status RunStatus) []*TaskSummary
	GetTask(ownerID, taskID string) (*TaskSummary, bool)
	DeleteTask(ownerID, taskID string) bool
	CancelTask(ownerID, taskID string) (*TaskSummary, bool)
	RestartTask(ownerID, taskID string) (*TaskSummary, error)
	SetTaskEnabled(ownerID, taskID string, enabled bool) (*TaskSummary, bool)

	GetTaskRuns(ownerID, taskID string) ([]*Run, bool)
	GetRun(ownerID, runID string) (*Run, bool)
	GetRunLogs(ownerID, runID string) ([]LogEntry, bool)
	GetRunValidOutput(ownerID, runID string, now time.Time) (any, bool, bool)

	Execute(in ExecuteInput) (*ExecuteResult, error)
	ExecuteAt(in ExecuteInput, now time.Time) (*ExecuteResult, error)

	// Worker & Scheduler engine methods
	AppendLog(runID, level, message string)
	EnqueueDueTasks(now time.Time) int
	ClaimNextQueuedRun(workerID string, lease time.Duration) *ClaimedJob
	ClaimNextQueuedRunAt(workerID string, lease time.Duration, now time.Time) *ClaimedJob
	RenewLease(runID, workerID string, lease time.Duration, now time.Time) bool
	RenewLeaseFenced(runID, workerID, leaseToken string, lease time.Duration, now time.Time) bool
	IsRunCancelling(runID string) bool
	UpdateRunProgress(runID, workerID string, progress int, message string) bool
	UpdateRunProgressFenced(runID, workerID, leaseToken string, progress int, message string) bool
	UpdateRunCheckpoint(runID, workerID string, checkpoint string) bool
	UpdateRunCheckpointFenced(runID, workerID, leaseToken string, checkpoint string) bool
	CompleteRun(runID string, output any, now time.Time) (*ResultRecord, error)
	CompleteRunByWorker(runID, workerID string, output any, now time.Time) (*ResultRecord, error)
	CompleteRunByWorkerFenced(runID, workerID, leaseToken string, output any, now time.Time) (*ResultRecord, error)
	FailRun(runID string, status RunStatus, errMsg string, now time.Time) error
	FailRunByWorker(runID, workerID string, status RunStatus, errMsg string, now time.Time) error
	FailRunByWorkerFenced(runID, workerID, leaseToken string, status RunStatus, errMsg string, now time.Time) error
	RecoverExpiredLeases(now time.Time) int
	PromoteRetryWaitRuns(now time.Time) int
	RequeueInterruptedRun(runID, workerID, reason string, now time.Time) bool
	RequeueInterruptedRunFenced(runID, workerID, leaseToken, reason string, now time.Time) bool
	SetLimits(limits SchedulerLimits)
	GetLimits() SchedulerLimits

	// Parent-child microtask methods
	SpawnChildRun(in SpawnChildInput) (*Run, bool, error)
	ListChildRuns(parentRunID string) []*Run
	EnterWaitChildren(parentRunID, workerID, mode, targetID, reason string, now time.Time) (bool, error)
	EnterWaitChildrenFenced(parentRunID, workerID, leaseToken, mode, targetID, reason string, now time.Time) (bool, error)
	ResolveWaitingParents(now time.Time) int
	CancelChildRun(parentRunID, childRunID string, now time.Time) error
	RetryChildRun(parentRunID, childRunID string, now time.Time) (*Run, error)
	CancelRunTree(ownerID, runID string, now time.Time) int

	// Execution metrics & tree listing
	RecordExecutionMetric(metric ExecutionMetric)
	GetMetricSummary(ownerID, scriptName string) []ScriptMetricSummary
	ListRunTree(ownerID, projectID string) []*Run

	CleanupExpiredResults(now time.Time) int
	CleanupExpiredAutoDeleteTasks(now time.Time) int
}
