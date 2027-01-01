//go:build cgo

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

@native("__task_now_ms")
fun __task_now_ms(): Int

@native("__task_now_iso")
fun __task_now_iso(): String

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

@native("__task_parent_id")
fun __task_parent_id(): String

@native("__task_root_id")
fun __task_root_id(): String

@native("__task_spawn")
fun __task_spawn(scriptName: String, inputJson: String, childKey: String): String

@native("__task_wait")
fun __task_wait(childId: String): String

@native("__task_wait_all")
fun __task_wait_all(): String

@native("__task_wait_any")
fun __task_wait_any(): String

@native("__task_children")
fun __task_children(): String

@native("__task_result")
fun __task_result(childId: String): String

@native("__task_cancel_child")
fun __task_cancel_child(childId: String): Bool

@native("__task_retry_child")
fun __task_retry_child(childId: String): String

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
    static fun now(): Int {
        return __task_now_ms()
    }
    static fun iso(): String {
        return __task_now_iso()
    }
    static fun parentId(): String {
        return __task_parent_id()
    }
    static fun rootId(): String {
        return __task_root_id()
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
    static fun spawn(scriptName: String, inputJson: String = "{}", childKey: String = ""): String {
        return __task_spawn(scriptName, inputJson, childKey)
    }
    static fun wait(childId: String): String {
        return __task_wait(childId)
    }
    static fun waitAll(): String {
        return __task_wait_all()
    }
    static fun waitAny(): String {
        return __task_wait_any()
    }
    static fun children(): String {
        return __task_children()
    }
    static fun result(childId: String): String {
        return __task_result(childId)
    }
    static fun cancelChild(childId: String): Bool {
        return __task_cancel_child(childId)
    }
    static fun retryChild(childId: String): String {
        return __task_retry_child(childId)
    }
}
`

const defaultUntypedServerSDK = `
@import("std/json")

fun getInput(): Json {
    return Json.parse(__task_get_input_json())
}

fun setOutput(data: Json): Void {
    __task_set_output_json(data.toString())
}

fun setOutput(data: String): Void {
    __task_set_output_json(data)
}
`

func registerOptionalSDK(
	compiler *autolang.Compiler,
	legacyName string,
	importName string,
	explicit bool,
	source string,
	natives map[string]any,
) error {
	if explicit {
		return compiler.RegisterBuiltInLibrary(importName, source, autolang.LibraryConfig{AutoImport: false}, natives)
	}
	return compiler.RegisterBuiltInLibrary(legacyName, source, autolang.LibraryConfig{AutoImport: true}, natives)
}

func derefString(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func fillExecutionMetrics(res *ExecutionResult, compiler *autolang.Compiler) *autolang.ExecutionReport {
	report, err := compiler.GetExecutionReport()
	if err != nil {
		return nil
	}
	res.Metrics = &ExecutionMetrics{
		TerminationReason:       report.TerminationReason,
		ErrorCode:               derefString(report.ErrorCode),
		ExecutedOpcodes:         report.ExecutedOpcodes,
		PeakMemoryBytes:         report.PeakMemoryBytes,
		NativeCallCount:         report.NativeCallCount,
		RejectedNativeCallCount: report.RejectedNativeCallCount,
		MaxCallDepth:            uint64(report.MaxCallDepth),
	}
	return &report
}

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
	var waitMode string
	var waitTargetID string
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
	compiler.SetEnableGC(true)
	compiler.SetExecutionTimeoutMs(uint32(timeoutSec * 1000))

	var compileErrors []string
	compiler.SetOnError(func(msg string) {
		compileErrors = append(compileErrors, msg)
	})

	natives := map[string]any{
		"__task_get_id":     func() string { return req.TaskID },
		"__task_get_name":   func() string { return req.TaskName },
		"__task_get_run_id": func() string { return req.RunID },
		"__task_now_ms":     func() int64 { return time.Now().UTC().UnixMilli() },
		"__task_now_iso":    func() string { return time.Now().UTC().Format(time.RFC3339) },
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
			return compiler.IsCancelled()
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
		"__task_parent_id": func() string { return req.ParentRunID },
		"__task_root_id": func() string {
			if req.RootRunID != "" {
				return req.RootRunID
			}
			return req.RunID
		},
		"__task_spawn": func(scriptName, inputJSON, childKey string) string {
			if rpcCaller == nil {
				explicitFail = "TASK_UNAVAILABLE: Dịch vụ microtask chưa sẵn sàng"
				return ""
			}
			id, err := rpcCaller("task", "spawn", scriptName, childKey, inputJSON)
			if err != nil {
				pushLog("error", err.Error())
				explicitFail = err.Error()
				return ""
			}
			return id
		},
		"__task_wait": func(childID string) string {
			if rpcCaller != nil {
				if done, err := rpcCaller("task", "checkWait", "one", childID); err == nil && done == "true" {
					return "DONE"
				}
			}
			waitMode = "one"
			waitTargetID = childID
			return "WAITING_CHILDREN"
		},
		"__task_wait_all": func() string {
			if rpcCaller != nil {
				if done, err := rpcCaller("task", "checkWait", "all", ""); err == nil && done == "true" {
					return "DONE"
				}
			}
			waitMode = "all"
			waitTargetID = ""
			return "WAITING_CHILDREN"
		},
		"__task_wait_any": func() string {
			if rpcCaller != nil {
				if done, err := rpcCaller("task", "checkWait", "any", ""); err == nil && done == "true" {
					return "DONE"
				}
			}
			waitMode = "any"
			waitTargetID = ""
			return "WAITING_CHILDREN"
		},
		"__task_children": func() string {
			if rpcCaller == nil {
				return "[]"
			}
			val, err := rpcCaller("task", "children")
			if err != nil || val == "" {
				return "[]"
			}
			return val
		},
		"__task_result": func(childID string) string {
			if rpcCaller == nil {
				return "{}"
			}
			val, err := rpcCaller("task", "result", childID)
			if err != nil || val == "" {
				return "{}"
			}
			return val
		},
		"__task_cancel_child": func(childID string) bool {
			if rpcCaller == nil {
				return false
			}
			val, err := rpcCaller("task", "cancelChild", childID)
			return err == nil && val == "true"
		},
		"__task_retry_child": func(childID string) string {
			if rpcCaller == nil {
				return ""
			}
			val, err := rpcCaller("task", "retryChild", childID)
			if err != nil {
				return ""
			}
			return val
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

	// Lazy SDK registration: inspect @import(...) and legacy symbol references across
	// entry script, shared modules, and server modules so unused SDKs are skipped.
	deps := AnalyzeSDKDependencies(req.Source, req.SharedModules, req.ServerModules)

	if deps.NeedCache {
		if err := registerOptionalSDK(
			compiler,
			"os_cache_sdk",
			"os/cache",
			deps.CacheExplicit,
			OsCacheServerSDKSource,
			buildCacheNatives(rpcCaller, onSDKFail),
		); err != nil {
			res.Status = "FAILED"
			res.Error = "Không thể đăng ký OsCache SDK: " + err.Error()
			res.Message = res.Error
			res.DurationMs = time.Since(started).Milliseconds()
			return res
		}
	}

	if deps.NeedTemp {
		if err := registerOptionalSDK(
			compiler,
			"os_temp_sdk",
			"os/temp",
			deps.TempExplicit,
			OsTempServerSDKSource,
			buildTempNatives(rpcCaller, onSDKFail),
		); err != nil {
			res.Status = "FAILED"
			res.Error = "Không thể đăng ký OsTemp SDK: " + err.Error()
			res.Message = res.Error
			res.DurationMs = time.Since(started).Milliseconds()
			return res
		}
	}

	if deps.NeedCloud {
		if err := registerOptionalSDK(
			compiler,
			"os_cloud_sdk",
			"os/cloud",
			deps.CloudExplicit,
			OsCloudServerSDKSource,
			buildCloudNatives(rpcCaller),
		); err != nil {
			res.Status = "FAILED"
			res.Error = "Không thể đăng ký OsCloud SDK: " + err.Error()
			res.Message = res.Error
			res.DurationMs = time.Since(started).Milliseconds()
			return res
		}
	}

	if deps.NeedHttp {
		if err := registerOptionalSDK(
			compiler,
			"os_http_sdk",
			"os/http",
			deps.HttpExplicit,
			OsHttpServerSDKSource,
			buildHttpNatives(rpcCaller, onSDKFail),
		); err != nil {
			res.Status = "FAILED"
			res.Error = "Không thể đăng ký OsHttp SDK: " + err.Error()
			res.Message = res.Error
			res.DurationMs = time.Since(started).Milliseconds()
			return res
		}
	}

	if deps.NeedAI {
		if err := registerOptionalSDK(
			compiler,
			"os_ai_sdk",
			"os/ai",
			deps.AIExplicit,
			OsAiServerSDKSource,
			buildAINatives(rpcCaller),
		); err != nil {
			res.Status = "FAILED"
			res.Error = "Không thể đăng ký OsAi SDK: " + err.Error()
			res.Message = res.Error
			res.DurationMs = time.Since(started).Milliseconds()
			return res
		}
	}

	if deps.NotifyExplicit {
		if err := compiler.RegisterBuiltInLibrary(
			"os/notify",
			OsNotifyServerSDKSource,
			autolang.LibraryConfig{AutoImport: false},
			buildNotifyNatives(rpcCaller),
		); err != nil {
			res.Status = "FAILED"
			res.Error = "Không thể đăng ký OsNotify SDK: " + err.Error()
			res.Message = res.Error
			res.DurationMs = time.Since(started).Milliseconds()
			return res
		}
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

	compiler.ClearDiagnostics()
	compiler.ClearOutput()
	compileStarted := time.Now()
	compiled := compiler.Compile(sourcePath, req.Source)
	res.CompileMs = time.Since(compileStarted).Milliseconds()
	if sdiags, sErr := compiler.GetStructuredDiagnostics(); sErr == nil && len(sdiags) > 0 {
		res.Diagnostics = make([]DiagnosticEntry, 0, len(sdiags))
		for _, d := range sdiags {
			file := d.File
			if file == "" {
				file = sourcePath
			}
			msg := strings.TrimSpace(d.Message)
			if len(d.Suggestions) > 0 {
				if hint := strings.TrimSpace(d.Suggestions[0].Message); hint != "" && !strings.Contains(msg, hint) {
					msg += "\nGợi ý: " + hint
				}
			}
			res.Diagnostics = append(res.Diagnostics, DiagnosticEntry{
				File:     file,
				Line:     d.Range.Start.Line,
				Col:      d.Range.Start.Column,
				EndLine:  d.Range.End.Line,
				EndCol:   d.Range.End.Column,
				Code:     d.Code,
				Severity: d.Severity,
				Message:  msg,
			})
		}
	} else if rawDiags, diagErr := compiler.GetDiagnostics(); diagErr == nil && len(rawDiags) > 0 {
		res.Diagnostics = make([]DiagnosticEntry, 0, len(rawDiags))
		for _, d := range rawDiags {
			file := d.File
			if file == "" {
				file = sourcePath
			}
			res.Diagnostics = append(res.Diagnostics, DiagnosticEntry{
				File:     file,
				Line:     d.Line,
				Col:      d.Col,
				EndLine:  d.EndLine,
				EndCol:   d.EndCol,
				Code:     d.Code,
				Severity: d.Severity,
				Message:  d.Message,
			})
		}
	}
	if !compiled || compiler.HasCompilerError() {
		errMsg := strings.Join(compileErrors, "\n")
		if errMsg == "" && len(res.Diagnostics) > 0 {
			parts := make([]string, 0, len(res.Diagnostics))
			for _, d := range res.Diagnostics {
				parts = append(parts, d.Message)
			}
			errMsg = strings.Join(parts, "\n")
		}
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
	if out := strings.TrimSpace(compiler.TakeOutput()); out != "" {
		pushLog("info", out)
	}
	report := fillExecutionMetrics(&res, compiler)

	if explicitFail != "" {
		res.Status = "FAILED"
		res.Error = explicitFail
		res.Message = explicitFail
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}

	if report != nil && report.TerminationReason == "cancelled" {
		res.Status = "CANCELLED"
		res.Message = "Đã hủy"
		if msg := derefString(report.ErrorMessage); msg != "" {
			res.Error = msg
		}
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}

	if report != nil && report.TerminationReason == "execution_timeout" {
		errMsg := derefString(report.ErrorMessage)
		if errMsg == "" {
			errMsg = "Vượt quá thời gian thực thi cho phép"
		}
		pushLog("error", errMsg)
		res.Status = "TIMEOUT"
		res.Error = errMsg
		res.Message = "Vượt quá thời gian thực thi cho phép"
		res.DurationMs = time.Since(started).Milliseconds()
		return res
	}

	if !ok || compiler.HasException() {
		if excInfo, hasInfo := compiler.GetExceptionInfo(); hasInfo && excInfo != nil {
			detail := &ExceptionDetail{
				Message: excInfo.Message,
				Type:    excInfo.Type,
				File:    excInfo.File,
				Line:    excInfo.Line,
				Col:     excInfo.Col,
			}
			if len(excInfo.StackTrace) > 0 {
				detail.StackTrace = make([]StackFrameEntry, 0, len(excInfo.StackTrace))
				for _, f := range excInfo.StackTrace {
					detail.StackTrace = append(detail.StackTrace, StackFrameEntry{
						FunctionName: f.FunctionName,
						File:         f.File,
						Line:         f.Line,
						Col:          f.Col,
						Native:       f.Native,
					})
				}
			}
			res.Exception = detail
		}
		excMsg, hasExc := compiler.GetException()
		if !hasExc || excMsg == "" {
			if res.Exception != nil && res.Exception.Message != "" {
				excMsg = res.Exception.Message
			} else if report != nil {
				if msg := derefString(report.ErrorMessage); msg != "" {
					excMsg = msg
				} else {
					excMsg = "Lỗi thực thi Schedule."
				}
			} else {
				excMsg = "Lỗi thực thi Schedule."
			}
		}
		if report != nil {
			if errCode := derefString(report.ErrorCode); errCode != "" && !strings.HasPrefix(excMsg, errCode) {
				switch report.TerminationReason {
				case "opcode_limit_exceeded", "memory_limit_exceeded", "native_call_limit_exceeded":
					excMsg = errCode + ": " + excMsg
				}
			}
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

	if waitMode != "" {
		res.Status = "WAITING_CHILDREN"
		res.WaitMode = waitMode
		res.WaitTargetID = waitTargetID
		res.Message = "Đang chờ tác vụ con hoàn tất"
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
