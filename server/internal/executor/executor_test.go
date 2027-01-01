//go:build cgo

package executor

import (
	"context"
	"encoding/json"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestExecuteScriptUntypedAndOsTask(t *testing.T) {
	var events []StreamEvent
	res := ExecuteScript(ExecutionRequest{
		TaskID:     "tsk-1",
		RunID:      "run-1",
		ScriptName: "basic",
		TaskName:   "job-01",
		InputJSON:  `{"url":"https://example.com"}`,
		Checkpoint: "step-0",
		Source: `
val id = OsTask.getId()
val name = OsTask.getName()
val runId = OsTask.getRunId()
val prev = OsTask.getCheckpoint()
OsTask.log("id=" + id + ",name=" + name + ",run=" + runId + ",prev=" + prev)
OsTask.setMessage("Working")
OsTask.setProgress(40)
OsTask.setCheckpoint("step-1")
val raw = getInput()
setOutput(raw)
`,
	}, func(ev StreamEvent) {
		events = append(events, ev)
	})

	if res.Status != "COMPLETED" {
		t.Fatalf("expected COMPLETED, got %s (err=%s)", res.Status, res.Error)
	}
	if res.Progress != 40 || res.Message != "Working" || res.Checkpoint != "step-1" {
		t.Fatalf("unexpected task state: %+v", res)
	}
	if !res.HasOutput || res.OutputJSON != `{"url":"https://example.com"}` {
		t.Fatalf("unexpected output: has=%v json=%q", res.HasOutput, res.OutputJSON)
	}
	if len(res.Logs) == 0 || !strings.Contains(res.Logs[0].Message, "id=tsk-1,name=job-01,run=run-1,prev=step-0") {
		t.Fatalf("unexpected logs: %+v", res.Logs)
	}
	if len(events) == 0 {
		t.Fatal("expected streaming events")
	}
}

func TestExecuteScriptTypedInputOutputAndSharedModule(t *testing.T) {
	serverSDK := `
@import("std/json")

class __Scheduler_abc_Input(
    val url: String,
    val limit: Int = 100
)

fun getInput(): __Scheduler_abc_Input {
    val __raw = __task_get_input_json()
    return Json.decodeFromString<__Scheduler_abc_Input>(__raw)
}

fun setOutput(title: String, count: Int): Void {
    val __payload = "{\"title\":" + __task_json_quote(title + "") + ",\"count\":" + count.toString() + "}"
    __task_set_output_json(__payload)
}
`
	res := ExecuteScript(ExecutionRequest{
		TaskID:     "tsk-2",
		RunID:      "run-2",
		ScriptName: "abc",
		TaskName:   "news",
		ServerSDK:  serverSDK,
		InputJSON:  `{"url":"https://example.com","limit":25}`,
		SharedModules: map[string]string{
			"shared/utils": `fun doubleIt(x: Int): Int { return x * 2 }`,
		},
		Source: `
@import("shared/utils")
val input = getInput()
val u = input.url
val doubled = doubleIt(input.limit)
OsTask.setProgress(100)
setOutput(title = "Fetched " + u, count = doubled)
`,
	}, nil)

	if res.Status != "COMPLETED" {
		t.Fatalf("expected COMPLETED, got %s (err=%s)", res.Status, res.Error)
	}
	var out map[string]any
	if err := json.Unmarshal([]byte(res.OutputJSON), &out); err != nil {
		t.Fatalf("invalid output JSON %q: %v", res.OutputJSON, err)
	}
	if out["title"] != "Fetched https://example.com" || int(out["count"].(float64)) != 50 {
		t.Fatalf("unexpected typed output: %+v", out)
	}
}

func TestExecuteScriptFailAndCompileError(t *testing.T) {
	failRes := ExecuteScript(ExecutionRequest{
		TaskID:     "tsk-3",
		RunID:      "run-3",
		ScriptName: "failer",
		TaskName:   "f1",
		Source:     `OsTask.fail("Invalid data")`,
	}, nil)
	if failRes.Status != "FAILED" || failRes.Error != "Invalid data" {
		t.Fatalf("expected FAILED Invalid data, got %+v", failRes)
	}

	compileErrRes := ExecuteScript(ExecutionRequest{
		TaskID:     "tsk-4",
		RunID:      "run-4",
		ScriptName: "broken",
		TaskName:   "b1",
		Source:     `val w = UnknownWidget("nope")`,
	}, nil)
	if compileErrRes.Status != "FAILED" || compileErrRes.Error == "" {
		t.Fatalf("expected compile error FAILED, got %+v", compileErrRes)
	}
}

func TestProcessExecutorIsolationAndTermination(t *testing.T) {
	binPath := filepath.Join(t.TempDir(), "autolang-executor.exe")
	buildCmd := exec.Command("go", "build", "-o", binPath, "../../cmd/executor")
	if out, err := buildCmd.CombinedOutput(); err != nil {
		t.Fatalf("failed to build autolang-executor binary: %v\n%s", err, string(out))
	}

	pe := NewProcessExecutor(binPath)

	// 1. Successful isolated execution
	var streamedLogs int
	res := pe.Execute(context.Background(), ExecutionRequest{
		TaskID:     "tsk-iso-1",
		RunID:      "run-iso-1",
		ScriptName: "iso",
		TaskName:   "none1",
		InputJSON:  `{"hello":"world"}`,
		Source: `
OsTask.log("inside subprocess")
OsTask.setProgress(75)
OsTask.setMessage("Subprocess done")
setOutput(getInput())
`,
	}, func(ev StreamEvent) {
		if ev.Type == "log" {
			streamedLogs++
		}
	})
	if res.Status != "COMPLETED" {
		t.Fatalf("expected subprocess COMPLETED, got %+v", res)
	}
	if res.OutputJSON != `{"hello":"world"}` {
		t.Fatalf("unexpected subprocess output: %q", res.OutputJSON)
	}
	if streamedLogs == 0 {
		t.Fatal("expected streamed log event from subprocess")
	}

	// 2. Cancellation terminates runaway subprocess cleanly
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	timeoutRes := pe.Execute(ctx, ExecutionRequest{
		TaskID:         "tsk-iso-2",
		RunID:          "run-iso-2",
		ScriptName:     "spin",
		TaskName:       "spin1",
		TimeoutSeconds: 10,
		MaxOpcodeCount: 4_000_000_000, // must not end the loop before the cancellation does
		Source: `
var i: Int = 0
while (i >= 0) {
    i = i + 1
}
`,
	}, nil)
	if timeoutRes.Status != "CANCELLED" && timeoutRes.Status != "TIMEOUT" {
		t.Fatalf("expected CANCELLED or TIMEOUT for runaway subprocess, got %+v", timeoutRes)
	}
}

// Without a manifest `getInput()` is `Json`, which converts into the script's own `@json` class.
func TestExecuteScriptUntypedInputIntoJsonClass(t *testing.T) {
	source := `
@json
class In(val id: String, val count: Int, val note: String?)
@json
class Out(val label: String, val total: Int, val price: Float)
val inp: In = getInput()
setOutput(Out(if (inp.note == null) inp.id else "noted", inp.count * 2, 1.23456789012345))
`
	run := func(input string) ExecutionResult {
		return ExecuteScript(ExecutionRequest{TaskID: "t", RunID: "r", ScriptName: "job", TaskName: "n", InputJSON: input, Source: source}, func(StreamEvent) {})
	}
	res := run(`{"id":"a","count":21}`)
	if res.Status != "COMPLETED" {
		t.Fatalf("status=%s err=%s", res.Status, res.Error)
	}
	var out struct {
		Label string
		Total int
		Price float64
	}
	if err := json.Unmarshal([]byte(res.OutputJSON), &out); err != nil {
		t.Fatal(err)
	}
	if out.Label != "a" || out.Total != 42 || out.Price != 1.23456789012345 {
		t.Fatalf("unexpected output: %+v", out)
	}
	if res = run(`{"id":"a"}`); res.Status != "FAILED" || !strings.Contains(res.Error, "count") {
		t.Fatalf("a missing field must be named: status=%s err=%s", res.Status, res.Error)
	}
}

func TestExecuteScriptMetricsTimeoutAndStructuredDiagnostics(t *testing.T) {
	okRes := ExecuteScript(ExecutionRequest{
		TaskID:     "t-ok",
		RunID:      "r-ok",
		ScriptName: "okjob",
		TaskName:   "n",
		Source:     `println("hello-metrics")`,
	}, nil)
	if okRes.Status != "COMPLETED" {
		t.Fatalf("expected COMPLETED, got %s (%s)", okRes.Status, okRes.Error)
	}
	if okRes.Metrics == nil || okRes.Metrics.TerminationReason != "completed" || okRes.Metrics.ExecutedOpcodes == 0 {
		t.Fatalf("expected populated metrics, got %+v", okRes.Metrics)
	}
	if len(okRes.Logs) == 0 || okRes.Logs[0].Message != "hello-metrics" {
		t.Fatalf("expected TakeOutput log hello-metrics, got %+v", okRes.Logs)
	}

	errRes := ExecuteScript(ExecutionRequest{
		TaskID:     "t-err",
		RunID:      "r-err",
		ScriptName: "errjob",
		TaskName:   "n",
		Source:     `val x: Int = "oops"`,
	}, nil)
	if errRes.Status != "FAILED" || len(errRes.Diagnostics) == 0 {
		t.Fatalf("expected FAILED with diagnostics, got %+v", errRes)
	}
	if errRes.Diagnostics[0].Code != "AL_TYPE_MISMATCH" {
		t.Fatalf("expected AL_TYPE_MISMATCH, got %+v", errRes.Diagnostics[0])
	}

	limitRes := ExecuteScript(ExecutionRequest{
		TaskID:         "t-lim",
		RunID:          "r-lim",
		ScriptName:     "limjob",
		TaskName:       "n",
		TimeoutSeconds: 5,
		MaxOpcodeCount: 100_000,
		Source:         `var i = 0; while (true) { i = i + 1 }`,
	}, nil)
	if limitRes.Status != "FAILED" || limitRes.Metrics == nil || limitRes.Metrics.TerminationReason != "opcode_limit_exceeded" || !strings.HasPrefix(limitRes.Error, "AL_LIMIT_OPCODE:") {
		t.Fatalf("expected AL_LIMIT_OPCODE failure with metrics, got %+v", limitRes)
	}

	timeoutRes := ExecuteScript(ExecutionRequest{
		TaskID:         "t-to",
		RunID:          "r-to",
		ScriptName:     "tojob",
		TaskName:       "n",
		TimeoutSeconds: 1,
		MaxOpcodeCount: 4_000_000_000,
		Source:         `var i = 0; while (true) { i = i + 1 }`,
	}, nil)
	if timeoutRes.Status != "TIMEOUT" {
		t.Fatalf("expected TIMEOUT, got %s (%s, metrics=%+v)", timeoutRes.Status, timeoutRes.Error, timeoutRes.Metrics)
	}
}
