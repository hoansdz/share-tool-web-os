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

type execFunc func(ctx context.Context, req executor.ExecutionRequest) executor.ExecutionResult

func (f execFunc) Execute(ctx context.Context, req executor.ExecutionRequest, _ executor.EventEmitter) executor.ExecutionResult {
	return f(ctx, req)
}

func input(manifests map[string]*store.ScriptManifest) store.CreateDeploymentInput {
	in := store.CreateDeploymentInput{OwnerID: "owner-1", ProjectID: "demo"}
	for name, manifest := range manifests {
		in.Schedules = append(in.Schedules, struct {
			Name     string                `json:"name"`
			Source   string                `json:"source"`
			Manifest *store.ScriptManifest `json:"manifest,omitempty"`
		}{Name: name, Manifest: manifest})
	}
	return in
}

func run(t *testing.T, r *Runner, in store.CreateDeploymentInput, exec func(*executor.RuntimeServices) execFunc) map[string]string {
	t.Helper()
	r.NewExecutor = func(s *executor.RuntimeServices) worker.JobExecutor { return exec(s) }
	got := map[string]string{}
	for _, f := range r.Run(context.Background(), in) {
		got[f.Schedule] = f.Error
	}
	return got
}

func completed(req executor.ExecutionRequest) executor.ExecutionResult {
	return executor.ExecutionResult{RunID: req.RunID, Status: "COMPLETED", OutputJSON: "{}"}
}

func TestTrialUsesTestInputAndReportsEachFailure(t *testing.T) {
	required := map[string]any{
		"type":       "object",
		"properties": map[string]any{"name": map[string]any{"type": "string"}},
		"required":   []any{"name"},
	}
	in := input(map[string]*store.ScriptManifest{
		"ok":     {Version: 1, Input: required, Test: &store.ScriptTest{Input: map[string]any{"name": "Lan"}}},
		"noTest": {Version: 1, Input: required},
		"fails":  {Version: 1, Execution: &store.ExecutionConfig{Retry: 3}},
	})
	attempts := 0
	got := run(t, &Runner{}, in, func(*executor.RuntimeServices) execFunc {
		return func(_ context.Context, req executor.ExecutionRequest) executor.ExecutionResult {
			if req.ScriptName == "fails" {
				attempts++
				return executor.ExecutionResult{RunID: req.RunID, Status: "FAILED", Error: "hỏng"}
			}
			if !strings.Contains(req.InputJSON, "Lan") {
				t.Errorf("input=%s", req.InputJSON)
			}
			return completed(req)
		}
	})
	if len(got) != 2 || got["fails"] != "hỏng" || !strings.Contains(got["noTest"], "noTest.manifest.json") {
		t.Fatalf("failures=%v", got)
	}
	if attempts != 1 {
		t.Fatalf("a failing schedule ran %d times", attempts)
	}
	if in.Schedules[0].Manifest.Execution != nil && in.Schedules[0].Manifest.Execution.TimeoutSeconds != 0 {
		t.Fatal("the deployed manifest was changed")
	}
}

func TestTrialStopsAtTheTimeLimit(t *testing.T) {
	started := time.Now()
	got := run(t, &Runner{TotalTimeout: 300 * time.Millisecond}, input(map[string]*store.ScriptManifest{"slow": nil}),
		func(*executor.RuntimeServices) execFunc {
			return func(ctx context.Context, req executor.ExecutionRequest) executor.ExecutionResult {
				<-ctx.Done()
				return executor.ExecutionResult{RunID: req.RunID, Status: "CANCELLED"}
			}
		})
	if len(got) != 1 || time.Since(started) > 5*time.Second {
		t.Fatalf("failures=%v after %s", got, time.Since(started))
	}
}

func TestTrialCloudStartsEmptyAndRunsChildren(t *testing.T) {
	in := input(map[string]*store.ScriptManifest{"parent": nil, "child": nil})
	exec := func(s *executor.RuntimeServices) execFunc {
		return func(_ context.Context, req executor.ExecutionRequest) executor.ExecutionResult {
			if req.ScriptName == "parent" {
				if found, _ := s.Cloud.Exists("owner-1", "demo", "a.txt"); found {
					t.Error("cloud data survived a previous trial")
				}
				if err := s.Cloud.WriteText("owner-1", "demo", "a.txt", "x"); err != nil {
					t.Error(err)
				}
				if _, err := s.Tasks.SpawnChild(req.RunID, "child", "k", "{}"); err != nil {
					t.Error(err)
				}
			}
			return completed(req)
		}
	}
	r := &Runner{HasCloud: true}
	for range 2 {
		if got := run(t, r, in, exec); len(got) != 0 {
			t.Fatalf("failures=%v", got)
		}
	}
}
