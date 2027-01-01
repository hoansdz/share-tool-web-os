package executor

// ExecutionRequest is sent to the isolated autolang-executor subprocess via stdin.
type ExecutionRequest struct {
	TaskID         string            `json:"taskId"`
	RunID          string            `json:"runId"`
	ParentRunID    string            `json:"parentRunId,omitempty"`
	RootRunID      string            `json:"rootRunId,omitempty"`
	OwnerID        string            `json:"ownerId,omitempty"`
	ProjectID      string            `json:"projectId,omitempty"`
	ScriptName     string            `json:"scriptName"`
	SourcePath     string            `json:"sourcePath"`
	Source         string            `json:"source"`
	ServerSDK      string            `json:"serverSdk,omitempty"`
	SharedModules  map[string]string `json:"sharedModules,omitempty"`
	ServerModules  map[string]string `json:"serverModules,omitempty"`
	Permissions    []string          `json:"permissions,omitempty"`
	TaskName       string            `json:"taskName"`
	InputJSON      string            `json:"inputJson"`
	Checkpoint     string            `json:"checkpoint,omitempty"`
	TimeoutSeconds int               `json:"timeoutSeconds,omitempty"`
	MaxOpcodeCount uint32            `json:"maxOpcodeCount,omitempty"`
	MaxMemoryBytes uint64            `json:"maxMemoryBytes,omitempty"`
}

// RPCRequest is sent from the executor subprocess to the parent server over stdout JSONL.
type RPCRequest struct {
	ID      string   `json:"id"`
	Service string   `json:"service"` // "cache" | "temp" | "cloud" | "task"
	Method  string   `json:"method"`
	Args    []string `json:"args,omitempty"`
}

// RPCResponse is sent from the parent server back to the executor subprocess over stdin JSONL.
type RPCResponse struct {
	ID    string `json:"id"`
	OK    bool   `json:"ok"`
	Value string `json:"value,omitempty"`
	Error string `json:"error,omitempty"`
}

// RPCCaller invokes a server-side capability (OsCache, OsTemp, OsCloud) from the executor.
type RPCCaller func(service, method string, args ...string) (string, error)

// LogEntry represents a log line emitted during script execution.
type LogEntry struct {
	Level     string `json:"level"`
	Message   string `json:"message"`
	CreatedAt string `json:"createdAt"`
}

// StreamEvent is emitted as JSON lines on stdout by the subprocess.
type StreamEvent struct {
	Type       string           `json:"type"` // "log" | "progress" | "checkpoint" | "rpc" | "result"
	Log        *LogEntry        `json:"log,omitempty"`
	Progress   int              `json:"progress,omitempty"`
	Message    string           `json:"message,omitempty"`
	Checkpoint string           `json:"checkpoint,omitempty"`
	RPC        *RPCRequest      `json:"rpc,omitempty"`
	Result     *ExecutionResult `json:"result,omitempty"`
}

// EventEmitter receives streaming events during execution.
type EventEmitter func(ev StreamEvent)

// DiagnosticEntry represents a structured compiler diagnostic emitted by Autolang.
type DiagnosticEntry struct {
	File     string `json:"file"`
	Line     uint32 `json:"line"`
	Col      uint32 `json:"col"`
	EndLine  uint32 `json:"endLine,omitempty"`
	EndCol   uint32 `json:"endCol,omitempty"`
	Code     string `json:"code,omitempty"`
	Severity string `json:"severity"`
	Message  string `json:"message"`
}

// StackFrameEntry represents a single call stack frame from a runtime exception.
type StackFrameEntry struct {
	FunctionName string `json:"functionName"`
	File         string `json:"file,omitempty"`
	Line         uint32 `json:"line,omitempty"`
	Col          uint32 `json:"col,omitempty"`
	Native       bool   `json:"native,omitempty"`
}

// ExceptionDetail represents a structured runtime exception with stack trace.
type ExceptionDetail struct {
	Message    string            `json:"message"`
	Type       string            `json:"type,omitempty"`
	File       string            `json:"file,omitempty"`
	Line       uint32            `json:"line,omitempty"`
	Col        uint32            `json:"col,omitempty"`
	StackTrace []StackFrameEntry `json:"stackTrace,omitempty"`
}

// ExecutionMetrics captures resource usage reported by Autolang v0.0.9+.
type ExecutionMetrics struct {
	TerminationReason       string `json:"terminationReason,omitempty"`
	ErrorCode               string `json:"errorCode,omitempty"`
	ExecutedOpcodes         uint64 `json:"executedOpcodes"`
	PeakMemoryBytes         uint64 `json:"peakMemoryBytes"`
	NativeCallCount         uint64 `json:"nativeCallCount"`
	RejectedNativeCallCount uint64 `json:"rejectedNativeCallCount,omitempty"`
	MaxCallDepth            uint64 `json:"maxCallDepth,omitempty"`
}

// ExecutionResult is the final outcome of a Schedule script run.
type ExecutionResult struct {
	TaskID       string            `json:"taskId"`
	RunID        string            `json:"runId"`
	ScriptName   string            `json:"scriptName"`
	TaskName     string            `json:"taskName"`
	Status       string            `json:"status"` // COMPLETED | FAILED | CANCELLED | TIMEOUT | WAITING_CHILDREN
	WaitMode     string            `json:"waitMode,omitempty"`
	WaitTargetID string            `json:"waitTargetId,omitempty"`
	Progress     int               `json:"progress"`
	Message      string            `json:"message"`
	OutputJSON   string            `json:"outputJson,omitempty"`
	HasOutput    bool              `json:"hasOutput"`
	Error        string            `json:"error,omitempty"`
	Diagnostics  []DiagnosticEntry `json:"diagnostics,omitempty"`
	Exception    *ExceptionDetail  `json:"exception,omitempty"`
	Metrics      *ExecutionMetrics `json:"metrics,omitempty"`
	Checkpoint   string            `json:"checkpoint,omitempty"`
	Logs         []LogEntry        `json:"logs"`
	CompileMs    int64             `json:"compileMs,omitempty"`
	DurationMs   int64             `json:"durationMs"`
}
