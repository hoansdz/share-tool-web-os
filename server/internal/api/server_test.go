package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"webos-autolang-scheduler/internal/cron"
	"webos-autolang-scheduler/internal/store"
)

func doReq(srv *Server, method, path, token string, body any) *httptest.ResponseRecorder {
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	return rec
}

func TestSchedulerRestAPIAndPolicies(t *testing.T) {
	st := store.NewMemoryStore()
	srv := NewServer(st, map[string]string{
		"tok-1": "owner-1",
		"tok-2": "owner-2",
	})

	// Health check
	res := doReq(srv, "GET", "/health", "", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("expected 200 on /health, got %d", res.Code)
	}

	// Auth required
	res = doReq(srv, "GET", "/v1/tasks", "", nil)
	if res.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", res.Code)
	}

	// Create deployment with maxTasks=1, maxConcurrent=1, onDuplicate=reject
	depBody := map[string]any{
		"projectId":       "proj-1",
		"compilerVersion": "0.0.34",
		"sdkVersion":      "1",
		"schedules": []map[string]any{
			{
				"name":   "abc",
				"source": "val input = getInput()",
				"manifest": map[string]any{
					"version": 1,
					"execution": map[string]any{
						"maxTasks":      1,
						"maxConcurrent": 1,
						"onDuplicate":   "reject",
						"onBusy":        "reject",
						"retry":         1,
					},
				},
			},
		},
		"sharedModules": map[string]string{},
	}
	res = doReq(srv, "POST", "/v1/deployments", "tok-1", depBody)
	if res.Code != http.StatusCreated {
		t.Fatalf("expected 201 on deployment create, got %d: %s", res.Code, res.Body.String())
	}

	// Create task
	taskBody := map[string]any{
		"projectId": "proj-1",
		"script":    "abc",
		"taskName":  "task-01",
		"input":     map[string]any{"name": "Hoan"},
	}
	res = doReq(srv, "POST", "/v1/tasks", "tok-1", taskBody)
	if res.Code != http.StatusCreated {
		t.Fatalf("expected 201 on task create, got %d: %s", res.Code, res.Body.String())
	}
	var created store.TaskSummary
	if err := json.Unmarshal(res.Body.Bytes(), &created); err != nil {
		t.Fatalf("failed to decode task: %v", err)
	}

	// Duplicate rejected
	res = doReq(srv, "POST", "/v1/tasks", "tok-1", taskBody)
	if res.Code != http.StatusConflict {
		t.Fatalf("expected 409 on duplicate task, got %d", res.Code)
	}

	// maxTasks: 1 enforced
	task2 := map[string]any{
		"projectId": "proj-1",
		"script":    "abc",
		"taskName":  "task-02",
		"input":     map[string]any{"name": "Alice"},
	}
	res = doReq(srv, "POST", "/v1/tasks", "tok-1", task2)
	if res.Code != http.StatusConflict {
		t.Fatalf("expected 409 on maxTasks limit, got %d", res.Code)
	}

	// Owner isolation
	res = doReq(srv, "GET", "/v1/tasks/"+created.ID, "tok-2", nil)
	if res.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when accessing another owner's task, got %d", res.Code)
	}

	// Run logs & output
	res = doReq(srv, "GET", "/v1/tasks/"+created.ID+"/runs", "tok-1", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("expected 200 on task runs, got %d", res.Code)
	}
	res = doReq(srv, "GET", "/v1/runs/"+created.RunID+"/logs", "tok-1", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("expected 200 on run logs, got %d", res.Code)
	}
	res = doReq(srv, "GET", "/v1/runs/"+created.RunID+"/output", "tok-1", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("expected 200 on run output, got %d", res.Code)
	}

	// Disable / Enable / Cancel / Restart / Delete
	if r := doReq(srv, "POST", "/v1/tasks/"+created.ID+"/disable", "tok-1", nil); r.Code != http.StatusOK {
		t.Fatalf("disable failed: %d", r.Code)
	}
	if r := doReq(srv, "POST", "/v1/tasks/"+created.ID+"/enable", "tok-1", nil); r.Code != http.StatusOK {
		t.Fatalf("enable failed: %d", r.Code)
	}
	if r := doReq(srv, "POST", "/v1/tasks/"+created.ID+"/cancel", "tok-1", nil); r.Code != http.StatusOK {
		t.Fatalf("cancel failed: %d", r.Code)
	}
	if r := doReq(srv, "POST", "/v1/tasks/"+created.ID+"/restart", "tok-1", nil); r.Code != http.StatusOK {
		t.Fatalf("restart failed: %d", r.Code)
	}
	if r := doReq(srv, "DELETE", "/v1/tasks/"+created.ID, "tok-1", nil); r.Code != http.StatusOK {
		t.Fatalf("delete failed: %d", r.Code)
	}
}

func TestClaimLeaseRecoveryAndCron(t *testing.T) {
	st := store.NewMemoryStore()
	st.CreateDeployment(store.CreateDeploymentInput{
		OwnerID:   "u1",
		ProjectID: "p1",
		Schedules: []struct {
			Name     string                `json:"name"`
			Source   string                `json:"source"`
			Manifest *store.ScriptManifest `json:"manifest,omitempty"`
		}{
			{
				Name:   "job",
				Source: "setOutput(data = \"{}\")",
				Manifest: &store.ScriptManifest{
					Version:   1,
					Execution: &store.ExecutionConfig{MaxTasks: 5, MaxConcurrent: 1, Retry: 1},
				},
			},
		},
	})
	_, _, err := st.CreateTask(store.CreateTaskInput{
		OwnerID:    "u1",
		ProjectID:  "p1",
		ScriptName: "job",
		TaskName:   "j1",
		Input:      map[string]any{},
	})
	if err != nil {
		t.Fatalf("create task failed: %v", err)
	}

	claimed := st.ClaimNextQueuedRun("worker-1", 10*time.Millisecond)
	if claimed == nil || claimed.Run.Status != store.StatusRunning {
		t.Fatalf("expected claimed running job")
	}
	recovered := st.RecoverExpiredLeases(time.Now().UTC().Add(time.Second))
	if recovered != 1 || claimed.Run.Status != store.StatusRetryWait || claimed.Run.Attempt != 2 {
		t.Fatalf("expected lease recovery RETRY_WAIT with attempt=2, got recovered=%d status=%s attempt=%d", recovered, claimed.Run.Status, claimed.Run.Attempt)
	}
	if promoted := st.PromoteRetryWaitRuns(time.Now().UTC().Add(60 * time.Second)); promoted != 1 {
		t.Fatalf("expected 1 promoted run after backoff, got %d", promoted)
	}
	if claimed.Run.Status != store.StatusQueued || claimed.Run.Attempt != 2 {
		t.Fatalf("expected QUEUED with attempt=2 after promotion, got status=%s attempt=%d", claimed.Run.Status, claimed.Run.Attempt)
	}

	base := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	next := cron.ComputeNextCronRun("0 8 * * *", "Asia/Ho_Chi_Minh", base)
	if next == nil || next.Format(time.RFC3339) != "2026-01-01T01:00:00Z" {
		t.Fatalf("expected 2026-01-01T01:00:00Z, got %v", next)
	}
}
