//go:build cgo

package trial

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"webos-autolang-scheduler/internal/executor"
	"webos-autolang-scheduler/internal/store"
	"webos-autolang-scheduler/internal/worker"
)

type rpcInProcess struct {
	services *executor.RuntimeServices
}

func (p rpcInProcess) Execute(ctx context.Context, req executor.ExecutionRequest, emit executor.EventEmitter) executor.ExecutionResult {
	return executor.ExecuteScriptWithRPC(req, emit, func(service, method string, args ...string) (string, error) {
		if service == "ai" {
			if p.services.AI == nil {
				return "", context.DeadlineExceeded
			}
			switch method {
			case "ask":
				return p.services.AI.Ask(ctx, req.OwnerID, req.ScriptName, args[0], args[1], 0, false, false)
			case "askJson":
				return p.services.AI.Ask(ctx, req.OwnerID, req.ScriptName, args[0], args[1], 0, true, false)
			case "remaining":
				rem, err := p.services.AI.Remaining(ctx, req.OwnerID)
				if err != nil {
					return "", err
				}
				b, _ := json.Marshal(rem)
				return string(b), nil
			}
		}
		return "", nil
	})
}

func TestTrialUsesFakeAIWithFixture(t *testing.T) {
	r := &Runner{
		NewExecutor:     func(services *executor.RuntimeServices) worker.JobExecutor { return rpcInProcess{services: services} },
		HasAI:           true,
		ScheduleTimeout: 20 * time.Second,
	}
	in := input(map[string]*store.ScriptManifest{
		"aiJob": {
			Version:     1,
			Permissions: []string{"ai"},
			Test: &store.ScriptTest{
				AI: map[string]any{"summary": "ok-fixture"},
			},
		},
	})
	in.Schedules[0].Source = `
@import("os/ai")
val raw = OsAi.askJson("tom tat")
if (!raw.contains("ok-fixture")) {
    throw Exception("missing fixture: " + raw)
}
setOutput(raw)
`
	if failures := r.Run(context.Background(), in); len(failures) != 0 {
		t.Fatalf("expected trial pass, got %v", failures)
	}
}
