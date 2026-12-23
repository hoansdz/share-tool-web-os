//go:build cgo && !netgo

package trial

import (
	"context"
	"strings"
	"testing"
	"time"

	"webos-autolang-scheduler/internal/executor"
	"webos-autolang-scheduler/internal/store"
	"webos-autolang-scheduler/internal/worker"
)

type inProcess struct{}

func (inProcess) Execute(_ context.Context, req executor.ExecutionRequest, emit executor.EventEmitter) executor.ExecutionResult {
	return executor.ExecuteScript(req, emit)
}

func TestRealScriptsPassOrReportTheirError(t *testing.T) {
	r := &Runner{NewExecutor: func(*executor.RuntimeServices) worker.JobExecutor { return inProcess{} }, ScheduleTimeout: 20 * time.Second}
	in := input(map[string]*store.ScriptManifest{"good": nil, "broken": nil, "crash": nil})
	sources := map[string]string{
		"good":   "setOutput(\"{}\")",
		"broken": `val x: Int = missingFunction()`,
		"crash":  "throw Exception(\"hong roi\")",
	}
	for i := range in.Schedules {
		in.Schedules[i].Source = sources[in.Schedules[i].Name]
	}
	got := map[string]string{}
	for _, f := range r.Run(context.Background(), in) {
		got[f.Schedule] = f.Error
	}
	t.Log(got)
	if len(got) != 2 || !strings.Contains(got["broken"], "missingFunction") || !strings.Contains(got["crash"], "hong roi") {
		t.Fatalf("failures=%v", got)
	}
}
