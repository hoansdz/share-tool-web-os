package executor

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"time"

	"webos-autolang-scheduler/internal/tempfs"
)

const (
	maxStderrBytes       = 64 * 1024
	maxCollectedLogLines = 500
)

type limitedBuffer struct {
	buf       bytes.Buffer
	max       int
	truncated bool
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if b.buf.Len() < b.max {
		remain := b.max - b.buf.Len()
		if len(p) > remain {
			b.buf.Write(p[:remain])
			b.truncated = true
		} else {
			b.buf.Write(p)
		}
	} else {
		b.truncated = true
	}
	return len(p), nil
}

func (b *limitedBuffer) String() string {
	if b.truncated {
		return b.buf.String() + "\n... [stderr truncated]"
	}
	return b.buf.String()
}

// ProcessExecutor runs each Autolang Schedule script in a separate OS subprocess
// so native runtime crashes, infinite loops, and cancellations cannot affect the
// parent Go Scheduler HTTP server.
type ProcessExecutor struct {
	BinaryPath string
	Args       []string
	Services   *RuntimeServices
}

// NewProcessExecutor creates a ProcessExecutor targeting the given compiled
// `autolang-executor` binary path.
func NewProcessExecutor(binaryPath string) *ProcessExecutor {
	return &ProcessExecutor{BinaryPath: binaryPath}
}

// SubprocessArg makes the server binary act as the executor instead of serving HTTP.
const SubprocessArg = "autolang-executor"

// ResolveCommand returns the separate executor binary when it exists, otherwise this
// binary itself when it was built with CGO.
func ResolveCommand(path string) (string, []string, error) {
	info, err := os.Stat(path)
	if err == nil && !info.IsDir() {
		return path, nil, nil
	}
	if !Embedded {
		return path, nil, fmt.Errorf("không có tệp %s và bản build này không kèm Autolang (cần CGO)", path)
	}
	self, err := os.Executable()
	if err != nil {
		return path, nil, err
	}
	return self, []string{SubprocessArg}, nil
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
	// Host RPC calls (such as OsAi) stop at the script timeout, without the grace buffer.
	scriptCtx, cancelScript := context.WithTimeout(ctx, time.Duration(timeoutSec)*time.Second)
	defer cancelScript()

	payload, err := json.Marshal(req)
	if err != nil {
		fallback.Error = "Không thể mã hóa ExecutionRequest: " + err.Error()
		fallback.Message = fallback.Error
		fallback.DurationMs = time.Since(started).Milliseconds()
		return fallback
	}

	cmd := exec.CommandContext(runCtx, p.BinaryPath, p.Args...)
	// Ensure stuck subprocesses holding stdio open cannot block Wait() indefinitely.
	cmd.WaitDelay = 3 * time.Second
	// Do not pass server secrets (tokens, DATABASE_URL, etc.) into untrusted script subprocesses.
	cmd.Env = []string{
		"LANG=C.UTF-8",
		"LC_ALL=C.UTF-8",
		"TZ=UTC",
	}
	if runtime.GOOS == "windows" {
		// The embedded compiler DLL needs a writable extraction directory.
		temp := os.TempDir()
		cmd.Env = append(cmd.Env, "TMP="+temp, "TEMP="+temp)
	}
	// Create isolated per-run temp workspace when temp permission is granted; always cleanup on exit.
	var runSpace *tempfs.RunSpace
	if p.Services != nil && hasPermission(req.Permissions, "temp") {
		rs, rsErr := tempfs.NewRunSpace(p.Services.TempConfig, req.OwnerID, req.ProjectID, req.TaskID, req.RunID)
		if rsErr == nil {
			runSpace = rs
			defer func() { _ = runSpace.Destroy() }()
		}
	}

	stdin, err := cmd.StdinPipe()
	if err != nil {
		fallback.Error = "Không thể mở stdin pipe của executor: " + err.Error()
		fallback.Message = fallback.Error
		fallback.DurationMs = time.Since(started).Milliseconds()
		return fallback
	}

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		_ = stdin.Close()
		fallback.Error = "Không thể mở stdout pipe của executor: " + err.Error()
		fallback.Message = fallback.Error
		fallback.DurationMs = time.Since(started).Milliseconds()
		return fallback
	}

	stderrBuf := &limitedBuffer{max: maxStderrBytes}
	cmd.Stderr = stderrBuf

	if err := cmd.Start(); err != nil {
		_ = stdin.Close()
		_ = stdout.Close()
		fallback.Error = "Không thể khởi chạy tiến trình autolang-executor: " + err.Error()
		fallback.Message = fallback.Error
		fallback.DurationMs = time.Since(started).Milliseconds()
		return fallback
	}

	// Send ExecutionRequest as the first JSONL line; keep stdin open for bidirectional RPC replies.
	_, _ = stdin.Write(append(payload, '\n'))

	var finalResult *ExecutionResult
	var collectedLogs []LogEntry

	scanner := bufio.NewScanner(stdout)
	// Allow up to 8 MB per JSONL line (e.g. large setOutput or base64 RPC payload).
	scanner.Buffer(make([]byte, 64*1024), 8*1024*1024)
	for scanner.Scan() {
		line := scanner.Bytes()
		var ev StreamEvent
		if err := json.Unmarshal(line, &ev); err != nil {
			continue
		}
		if ev.Type == "rpc" && ev.RPC != nil {
			resp := p.Services.handleRPC(scriptCtx, req, runSpace, ev.RPC)
			if rawResp, marshalErr := json.Marshal(resp); marshalErr == nil {
				_, _ = stdin.Write(append(rawResp, '\n'))
			}
			continue
		}
		if ev.Type == "log" && ev.Log != nil && len(collectedLogs) < maxCollectedLogLines {
			collectedLogs = append(collectedLogs, *ev.Log)
		}
		if ev.Type == "result" && ev.Result != nil {
			finalResult = ev.Result
		}
		if emit != nil && ev.Type != "result" {
			emit(ev)
		}
	}
	scanErr := scanner.Err()

	_ = stdin.Close()
	_ = stdout.Close()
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
	if errDetail == "" && scanErr != nil {
		errDetail = scanErr.Error()
	}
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
