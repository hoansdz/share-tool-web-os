//go:build cgo && !netgo

package executor

import (
	"encoding/json"
	"strings"
	"time"

	autolang "github.com/hoansdz/autolang-compiler"
)

const OsTaskServerSDKSource = `
@native("__task_get_id")
fun __task_get_id(): String

@native("__task_get_name")
fun __task_get_name(): String

@native("__task_get_run_id")
fun __task_get_run_id(): String

@native("__task_log")
fun __task_log(message: String): Void

@native("__task_set_message")
fun __task_set_message(message: String): Void

@native("__task_set_progress")
fun __task_set_progress(percent: Int): Void

@native("__task_is_cancelled")
fun __task_is_cancelled(): Bool

@native("__task_fail")
fun __task_fail(message: String): Void

@native("__task_get_checkpoint")
fun __task_get_checkpoint(): String

@native("__task_set_checkpoint")
fun __task_set_checkpoint(data: String): Void

@native("__task_get_input_json")
fun __task_get_input_json(): String

@native("__task_set_output_json")
fun __task_set_output_json(outputJson: String): Void

@native("__task_json_quote")
fun __task_json_quote(value: String): String

@no_constructor
class OsTask {
    static fun getId(): String {
        return __task_get_id()
    }
    static fun getName(): String {
        return __task_get_name()
    }
    static fun getRunId(): String {
        return __task_get_run_id()
    }
    static fun log(message: String): Void {
        __task_log(message)
    }
    static fun setMessage(message: String): Void {
        __task_set_message(message)
    }
    static fun setProgress(percent: Int): Void {
        __task_set_progress(percent)
    }
    static fun isCancelled(): Bool {
        return __task_is_cancelled()
    }
    static fun fail(message: String): Void {
        __task_fail(message)
    }
    static fun getCheckpoint(): String {
        return __task_get_checkpoint()
    }
    static fun setCheckpoint(data: String): Void {
        __task_set_checkpoint(data)
    }
}
`

const defaultUntypedServerSDK = `
fun getInput(): String {
    return __task_get_input_json()
}

fun setOutput(data: String): Void {
    __task_set_output_json(data)
}
`

// ExecuteScript runs a single Autolang Schedule script directly via the CGO binding.
// Intended to be invoked inside the isolated `autolang-executor` subprocess.
func ExecuteScript(req ExecutionRequest, emit EventEmitter) ExecutionResult {
	return ExecuteScriptWithRPC(req, emit, nil)
}

// ExecuteScriptWithRPC runs a Schedule script with an optional bidirectional RPC caller
// for host-managed OsCache, OsTemp, and OsCloud services.
func ExecuteScriptWithRPC(req ExecutionRequest, emit EventEmitter, rpcCaller RPCCaller) ExecutionResult {
	started := time.Now()
	res := ExecutionResult{
		TaskID:     req.TaskID,
		RunID:      req.RunID,
		ScriptName: req.ScriptName,
		TaskName:   req.TaskName,
		Status:     "RUNNING",
		Checkpoint: req.Checkpoint,
		Logs:       []LogEntry{},
	}

	inputJSON := req.InputJSON
	if strings.TrimSpace(inputJSON) == "" {
		inputJSON = "{}"
	}

	var explicitFail string
	pushLog := func(level, msg string) {
		entry := LogEntry{
			Level:     level,
			Message:   msg,
			CreatedAt: time.Now().UTC().Format(time.RFC3339),
		}
		res.Logs = append(res.Logs, entry)
		if emit != nil {
			emit(StreamEvent{Type: "log", Log: &entry})
		}
	}

	compiler, err := autolang.NewCompiler()
	if err != nil {
		res.Status = "FAILED"
		res.Error = "Không thể khởi tạo AutoLang compiler: " + err.Error()
		res.Message = res.Error
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}
	defer compiler.Close()

	// Security & resource limits for sandboxed server execution
	compiler.SetAllowFileRead(false)
	compiler.SetAllowFileWrite(false)
	compiler.SetAllowFileDelete(false)

	maxOpcodes := req.MaxOpcodeCount
	if maxOpcodes == 0 {
		maxOpcodes = 5_000_000
	}
	maxMem := req.MaxMemoryBytes
	if maxMem == 0 {
		maxMem = 32 * 1024 * 1024
	}
	timeoutSec := req.TimeoutSeconds
	if timeoutSec <= 0 {
		timeoutSec = 30
	}
	compiler.SetLimitOpcodeCount(maxOpcodes)
	compiler.SetMaxManagedMemory(maxMem)
	compiler.SetExecutionTimeoutMs(uint32(timeoutSec * 1000))

	var compileErrors []string
	compiler.SetOnError(func(msg string) {
		compileErrors = append(compileErrors, msg)
	})

	natives := map[string]any{
		"__task_get_id":     func() string { return req.TaskID },
		"__task_get_name":   func() string { return req.TaskName },
		"__task_get_run_id": func() string { return req.RunID },
		"__task_log": func(msg string) {
			pushLog("info", msg)
		},
		"__task_set_message": func(msg string) {
			res.Message = msg
			if emit != nil {
				emit(StreamEvent{Type: "progress", Progress: res.Progress, Message: res.Message})
			}
		},
		"__task_set_progress": func(pct int64) {
			if pct < 0 {
				pct = 0
			}
			if pct > 100 {
				pct = 100
			}
			res.Progress = int(pct)
			if emit != nil {
				emit(StreamEvent{Type: "progress", Progress: res.Progress, Message: res.Message})
			}
		},
		"__task_is_cancelled": func() bool {
			return false
		},
		"__task_fail": func(msg string) {
			if msg == "" {
				msg = "Task failed"
			}
			explicitFail = msg
			pushLog("error", msg)
		},
		"__task_get_checkpoint": func() string { return res.Checkpoint },
		"__task_set_checkpoint": func(data string) {
			res.Checkpoint = data
			if emit != nil {
				emit(StreamEvent{Type: "checkpoint", Checkpoint: res.Checkpoint})
			}
		},
		"__task_get_input_json": func() string { return inputJSON },
		"__task_set_output_json": func(out string) {
			res.OutputJSON = out
			res.HasOutput = true
		},
		"__task_json_quote": func(v string) string {
			b, _ := json.Marshal(v)
			return string(b)
		},
	}

	if err := compiler.RegisterBuiltInLibrary(
		"os_task_sdk",
		OsTaskServerSDKSource,
		autolang.LibraryConfig{AutoImport: true},
		natives,
	); err != nil {
		res.Status = "FAILED"
		res.Error = "Không thể đăng ký OsTask SDK: " + err.Error()
		res.Message = res.Error
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}

	onSDKFail := func(msg string) {
		if explicitFail == "" {
			explicitFail = msg
		}
		pushLog("error", msg)
	}

	if err := compiler.RegisterBuiltInLibrary(
		"os_cache_sdk",
		OsCacheServerSDKSource,
		autolang.LibraryConfig{AutoImport: true},
		buildCacheNatives(rpcCaller, onSDKFail),
	); err != nil {
		res.Status = "FAILED"
		res.Error = "Không thể đăng ký OsCache SDK: " + err.Error()
		res.Message = res.Error
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}

	if err := compiler.RegisterBuiltInLibrary(
		"os_temp_sdk",
		OsTempServerSDKSource,
		autolang.LibraryConfig{AutoImport: true},
		buildTempNatives(rpcCaller, onSDKFail),
	); err != nil {
		res.Status = "FAILED"
		res.Error = "Không thể đăng ký OsTemp SDK: " + err.Error()
		res.Message = res.Error
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}

	if err := compiler.RegisterBuiltInLibrary(
		"os_cloud_sdk",
		OsCloudServerSDKSource,
		autolang.LibraryConfig{AutoImport: true},
		buildCloudNatives(rpcCaller, onSDKFail),
	); err != nil {
		res.Status = "FAILED"
		res.Error = "Không thể đăng ký OsCloud SDK: " + err.Error()
		res.Message = res.Error
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}

	serverSDK := strings.TrimSpace(req.ServerSDK)
	if serverSDK == "" {
		serverSDK = defaultUntypedServerSDK
	}
	if err := compiler.RegisterBuiltInLibrary(
		"__scheduler_server_"+req.ScriptName,
		serverSDK,
		autolang.LibraryConfig{AutoImport: true},
		nil,
	); err != nil {
		res.Status = "FAILED"
		res.Error = "Không thể đăng ký Server SDK: " + err.Error()
		res.Message = res.Error
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}

	for modID, modSrc := range req.SharedModules {
		_ = compiler.RegisterBuiltInLibrary(
			modID,
			modSrc,
			autolang.LibraryConfig{AutoImport: false},
			nil,
		)
	}

	for modID, modSrc := range req.ServerModules {
		_ = compiler.RegisterBuiltInLibrary(
			modID,
			modSrc,
			autolang.LibraryConfig{AutoImport: false},
			nil,
		)
	}

	sourcePath := req.SourcePath
	if sourcePath == "" {
		sourcePath = "schedule/" + req.ScriptName + ".atl"
	}

	compiled := compiler.Compile(sourcePath, req.Source)
	if !compiled || compiler.HasCompilerError() {
		errMsg := strings.Join(compileErrors, "\n")
		if errMsg == "" {
			errMsg = "Biên dịch Schedule thất bại."
		}
		pushLog("error", errMsg)
		res.Status = "FAILED"
		res.Error = errMsg
		res.Message = "Lỗi biên dịch"
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}

	ok := compiler.Run()
	if out := strings.TrimSpace(compiler.GetOutput()); out != "" {
		pushLog("info", out)
	}

	if explicitFail != "" {
		res.Status = "FAILED"
		res.Error = explicitFail
		res.Message = explicitFail
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}

	if !ok || compiler.HasException() {
		excMsg, hasExc := compiler.GetException()
		if !hasExc || excMsg == "" {
			excMsg = "Lỗi thực thi Schedule."
		}
		pushLog("error", excMsg)
		res.Status = "FAILED"
		res.Error = excMsg
		res.Message = excMsg
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}

	if res.HasOutput && !json.Valid([]byte(res.OutputJSON)) {
		errMsg := "Kết quả setOutput() không phải JSON hợp lệ."
		pushLog("error", errMsg)
		res.Status = "FAILED"
		res.Error = errMsg
		res.Message = errMsg
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}

	res.Status = "COMPLETED"
	if res.Progress == 0 {
		res.Progress = 100
	}
	if res.Message == "" {
		res.Message = "Hoàn tất"
	}
	res.DurationMs = time.Since(started).Milliseconds()
	return res
}
