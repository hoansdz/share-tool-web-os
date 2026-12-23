//go:build cgo && !netgo

package worker

import (
	"context"
	"encoding/json"
	"os"
	"reflect"
	"testing"
	"time"

	"webos-autolang-scheduler/internal/executor"
	"webos-autolang-scheduler/internal/scheduler"
	"webos-autolang-scheduler/internal/store"
)

func readTestdata(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile("testdata/" + name)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

// The SDK in testdata is what App Studio generates; robustness.test.ts keeps it in sync.
func TestWorkerRunsTypedScheduleWithGeneratedSDKAndDefaults(t *testing.T) {
	var manifest store.ScriptManifest
	if err := json.Unmarshal([]byte(readTestdata(t, "typed_job.manifest.json")), &manifest); err != nil {
		t.Fatal(err)
	}
	manifest.ServerSDK = readTestdata(t, "typed_job.sdk.atl")

	st := store.NewMemoryStore()
	st.CreateDeployment(store.CreateDeploymentInput{
		OwnerID:   "owner-1",
		ProjectID: "proj-1",
		Schedules: []struct {
			Name     string                `json:"name"`
			Source   string                `json:"source"`
			Manifest *store.ScriptManifest `json:"manifest,omitempty"`
		}{{Name: "job", Source: readTestdata(t, "typed_job.atl"), Manifest: &manifest}},
	})
	if _, err := st.Execute(store.ExecuteInput{
		OwnerID: "owner-1", ProjectID: "proj-1", ScriptName: "job", TaskName: "run-1",
		Operation: "start", Input: map[string]any{"id": "a"},
	}); err != nil {
		t.Fatal(err)
	}

	results := make(chan executor.ExecutionResult, 1)
	exec := &fakeExecutor{fn: func(_ context.Context, req executor.ExecutionRequest, emit executor.EventEmitter) executor.ExecutionResult {
		res := executor.ExecuteScript(req, emit)
		results <- res
		return res
	}}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	NewPool(st, exec, scheduler.NewDispatcher(), PoolConfig{Workers: 1, PollInterval: 20 * time.Millisecond}).Start(ctx)

	var got executor.ExecutionResult
	select {
	case got = <-results:
	case <-time.After(20 * time.Second):
		t.Fatal("the schedule was never executed")
	}
	if got.Status != "COMPLETED" {
		t.Fatalf("status=%s err=%s", got.Status, got.Error)
	}
	var out map[string]any
	if err := json.Unmarshal([]byte(got.OutputJSON), &out); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{"id": "a", "total": float64(42), "label": "none"}
	if !reflect.DeepEqual(out, want) {
		t.Fatalf("output=%v want=%v", out, want)
	}
}
