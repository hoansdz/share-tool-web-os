package executor

// ExecutionRequest is sent to the isolated autolang-executor subprocess via stdin.
type ExecutionRequest struct {
	TaskID         string            `json:"taskId"`
	RunID          string            `json:"runId"`
	ScriptName     string            `json:"scriptName"`
	SourcePath     string            `json:"sourcePath"`
	Source         string            `json:"source"`
	ServerSDK      string            `json:"serverSdk,omitempty"`
	SharedModules  map[string]string `json:"sharedModules,omitempty"`
	TaskName       string            `json:"taskName"`
	InputJSON      string            `json:"inputJson"`
	Checkpoint     string            `json:"checkpoint,omitempty"`
	TimeoutSeconds int               `json:"timeoutSeconds,omitempty"`
	MaxOpcodeCount uint32            `json:"maxOpcodeCount,omitempty"`
	MaxMemoryBytes uint64            `json:"maxMemoryBytes,omitempty"`
}

// LogEntry represents a log line emitted during script execution.
type LogEntry struct {
	Level     string `json:"level"`
	Message   string `json:"message"`
	CreatedAt string `json:"createdAt"`
}

// StreamEvent is emitted as JSON lines on stdout by the subprocess.
type StreamEvent struct {
	Type       string           `json:"type"` // "log" | "progress" | "checkpoint" | "result"
	Log        *LogEntry        `json:"log,omitempty"`
	Progress   int              `json:"progress,omitempty"`
	Message    string           `json:"message,omitempty"`
	Checkpoint string           `json:"checkpoint,omitempty"`
	Result     *ExecutionResult `json:"result,omitempty"`
}

// EventEmitter receives streaming events during execution.
type EventEmitter func(ev StreamEvent)

// ExecutionResult is the final outcome of a Schedule script run.
type ExecutionResult struct {
	TaskID     string     `json:"taskId"`
	RunID      string     `json:"runId"`
	ScriptName string     `json:"scriptName"`
	TaskName   string     `json:"taskName"`
	Status     string     `json:"status"` // COMPLETED | FAILED | CANCELLED | TIMEOUT
	Progress   int        `json:"progress"`
	Message    string     `json:"message"`
	OutputJSON string     `json:"outputJson,omitempty"`
	HasOutput  bool       `json:"hasOutput"`
	Error      string     `json:"error,omitempty"`
	Checkpoint string     `json:"checkpoint,omitempty"`
	Logs       []LogEntry `json:"logs"`
	DurationMs int64      `json:"durationMs"`
}
