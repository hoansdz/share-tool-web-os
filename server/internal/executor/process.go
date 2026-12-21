package executor

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"time"
)

// ProcessExecutor runs each Autolang Schedule script in a separate OS subprocess
// so native runtime crashes, infinite loops, and cancellations cannot affect the
// parent Go Scheduler HTTP server.
type ProcessExecutor struct {
	BinaryPath string
}

// NewProcessExecutor creates a ProcessExecutor targeting the given compiled
// `autolang-executor` binary path.
func NewProcessExecutor(binaryPath string) *ProcessExecutor {
	return &ProcessExecutor{BinaryPath: binaryPath}
}

// Execute spawns the isolated executor binary, streams JSONL events to emit,
// enforces context cancellation and timeout by terminating the subprocess, and
// returns the final ExecutionResult.
func (p *ProcessExecutor) Execute(ctx context.Context, req ExecutionRequest, emit EventEmitter) ExecutionResult {
	started := time.Now()
	fallback := ExecutionResult{
		TaskID:     req.TaskID,
		RunID:      req.RunID,
		ScriptName: req.ScriptName,
		TaskName:   req.TaskName,
		Status:     "FAILED",
		Logs:       []LogEntry{},
	}

	if p.BinaryPath == "" {
		fallback.Error = "Chưa cấu hình đường dẫn binary autolang-executor"
		fallback.Message = fallback.Error
		fallback.DurationMs = time.Since(started).Milliseconds()
		return fallback
	}

	timeoutSec := req.TimeoutSeconds
	if timeoutSec <= 0 {
		timeoutSec = 30
	}
	// Give subprocess a small grace buffer over VM timeout so it can report clean TIMEOUT/error JSON.
	runCtx, cancel := context.WithTimeout(ctx, time.Duration(timeoutSec+5)*time.Second)
	defer cancel()

	payload, err := json.Marshal(req)
	if err != nil {
		fallback.Error = "Không thể mã hóa ExecutionRequest: " + err.Error()
		fallback.Message = fallback.Error
		fallback.DurationMs = time.Since(started).Milliseconds()
		return fallback
	}

	cmd := exec.CommandContext(runCtx, p.BinaryPath)
	// Do not pass server secrets (tokens, DATABASE_URL, etc.) into untrusted script subprocesses.
	cmd.Env = []string{
		"LANG=C.UTF-8",
		"LC_ALL=C.UTF-8",
		"TZ=UTC",
	}
	cmd.Stdin = bytes.NewReader(payload)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		fallback.Error = "Không thể mở stdout pipe của executor: " + err.Error()
		fallback.Message = fallback.Error
		fallback.DurationMs = time.Since(started).Milliseconds()
		return fallback
	}

	var stderrBuf bytes.Buffer
	cmd.Stderr = &stderrBuf

	if err := cmd.Start(); err != nil {
		fallback.Error = "Không thể khởi chạy tiến trình autolang-executor: " + err.Error()
		fallback.Message = fallback.Error
		fallback.DurationMs = time.Since(started).Milliseconds()
		return fallback
	}

	var finalResult *ExecutionResult
	var collectedLogs []LogEntry

	scanner := bufio.NewScanner(stdout)
	// Allow up to 4 MB per JSONL line (e.g. large setOutput payload).
	scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
	for scanner.Scan() {
		line := scanner.Bytes()
		var ev StreamEvent
		if err := json.Unmarshal(line, &ev); err != nil {
			continue
		}
		if ev.Type == "log" && ev.Log != nil {
			collectedLogs = append(collectedLogs, *ev.Log)
		}
		if ev.Type == "result" && ev.Result != nil {
			finalResult = ev.Result
		}
		if emit != nil && ev.Type != "result" {
			emit(ev)
		}
	}

	waitErr := cmd.Wait()

	if errors.Is(ctx.Err(), context.Canceled) {
		fallback.Status = "CANCELLED"
		fallback.Message = "Tác vụ đã bị hủy và tiến trình thực thi đã được chấm dứt"
		fallback.Logs = collectedLogs
		fallback.DurationMs = time.Since(started).Milliseconds()
		return fallback
	}

	if errors.Is(runCtx.Err(), context.DeadlineExceeded) {
		fallback.Status = "TIMEOUT"
		fallback.Error = fmt.Sprintf("Vượt quá thời gian thực thi (%ds), tiến trình đã bị chấm dứt", timeoutSec)
		fallback.Message = fallback.Error
		fallback.Logs = collectedLogs
		fallback.DurationMs = time.Since(started).Milliseconds()
		return fallback
	}

	if finalResult != nil {
		if len(finalResult.Logs) == 0 && len(collectedLogs) > 0 {
			finalResult.Logs = collectedLogs
		}
		if emit != nil {
			emit(StreamEvent{Type: "result", Result: finalResult})
		}
		return *finalResult
	}

	errDetail := stderrBuf.String()
	if errDetail == "" && waitErr != nil {
		errDetail = waitErr.Error()
	}
	fallback.Status = "FAILED"
	fallback.Error = "Tiến trình thực thi kết thúc bất thường: " + errDetail
	fallback.Message = "Lỗi tiến trình thực thi"
	fallback.Logs = collectedLogs
	fallback.DurationMs = time.Since(started).Milliseconds()
	return fallback
}
