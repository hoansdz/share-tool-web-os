package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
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

func TestRequestBodySizeLimits(t *testing.T) {
	srv := NewServer(store.NewMemoryStore(), map[string]string{"tok-limit": "owner-limit"})
	oversized := strings.Repeat("a", 256*1024+1024)

	res := doReq(srv, http.MethodPost, "/v1/execute", "tok-limit", map[string]any{
		"projectId": "proj-limit",
		"script":    "job",
		"input":     map[string]any{"blob": oversized},
	})
	if res.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 on oversized /v1/execute, got %d: %s", res.Code, res.Body.String())
	}

	res = doReq(srv, http.MethodPost, "/v1/tasks", "tok-limit", map[string]any{
		"projectId": "proj-limit",
		"script":    "job",
		"taskName":  "big-task",
		"input":     map[string]any{"blob": oversized},
	})
	if res.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 on oversized /v1/tasks, got %d: %s", res.Code, res.Body.String())
	}

	res = doReq(srv, http.MethodPost, "/v1/call", "tok-limit", map[string]any{
		"projectId": "proj-limit",
		"script":    "job",
		"input":     map[string]any{"blob": oversized},
	})
	if res.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 on oversized /v1/call, got %d: %s", res.Code, res.Body.String())
	}

	oversizedDep := strings.Repeat("x", 4*1024*1024+1024)
	res = doReq(srv, http.MethodPost, "/v1/deployments", "tok-limit", map[string]any{
		"projectId": "proj-limit",
		"schedules": []map[string]any{{"name": "big", "source": oversizedDep}},
	})
	if res.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 on oversized /v1/deployments, got %d: %s", res.Code, res.Body.String())
	}
}

func TestTaskProjectIDScoping(t *testing.T) {
	srv := NewServer(store.NewMemoryStore(), map[string]string{"tok-scope": "owner-scope"})

	depBody := map[string]any{
		"projectId": "app-a",
		"schedules": []map[string]any{
			{"name": "job", "source": "val x = 1"},
		},
	}
	if res := doReq(srv, http.MethodPost, "/v1/deployments", "tok-scope", depBody); res.Code != http.StatusCreated {
		t.Fatalf("deployment failed: %d %s", res.Code, res.Body.String())
	}

	res := doReq(srv, http.MethodPost, "/v1/tasks", "tok-scope", map[string]any{
		"projectId": "app-a",
		"script":    "job",
		"taskName":  "task-a",
	})
	if res.Code != http.StatusCreated {
		t.Fatalf("create task failed: %d %s", res.Code, res.Body.String())
	}
	var created store.TaskSummary
	if err := json.Unmarshal(res.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode task failed: %v", err)
	}

	// Mismatched projectId must return 404 on every task endpoint without mutating state
	mismatchCases := []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/v1/tasks/" + created.ID + "?projectId=app-b"},
		{http.MethodGet, "/v1/tasks/" + created.ID + "/runs?projectId=app-b"},
		{http.MethodPost, "/v1/tasks/" + created.ID + "/disable?projectId=app-b"},
		{http.MethodPost, "/v1/tasks/" + created.ID + "/enable?projectId=app-b"},
		{http.MethodPost, "/v1/tasks/" + created.ID + "/cancel?projectId=app-b"},
		{http.MethodPost, "/v1/tasks/" + created.ID + "/restart?projectId=app-b"},
		{http.MethodDelete, "/v1/tasks/" + created.ID + "?projectId=app-b"},
	}
	for _, tc := range mismatchCases {
		r := doReq(srv, tc.method, tc.path, "tok-scope", nil)
		if r.Code != http.StatusNotFound {
			t.Fatalf("%s %s: expected 404 on projectId mismatch, got %d: %s", tc.method, tc.path, r.Code, r.Body.String())
		}
	}

	// Confirm task was neither deleted nor disabled by mismatched requests
	res = doReq(srv, http.MethodGet, "/v1/tasks/"+created.ID+"?projectId=app-a", "tok-scope", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("expected 200 with matching projectId, got %d: %s", res.Code, res.Body.String())
	}
	var verified store.TaskSummary
	if err := json.Unmarshal(res.Body.Bytes(), &verified); err != nil {
		t.Fatalf("decode verified task failed: %v", err)
	}
	if !verified.Enabled {
		t.Fatalf("expected task to remain enabled after mismatched disable request")
	}

	// Matching projectId succeeds across operations
	matchCases := []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/v1/tasks/" + created.ID + "/runs?projectId=app-a"},
		{http.MethodPost, "/v1/tasks/" + created.ID + "/disable?projectId=app-a"},
		{http.MethodPost, "/v1/tasks/" + created.ID + "/enable?projectId=app-a"},
		{http.MethodPost, "/v1/tasks/" + created.ID + "/cancel?projectId=app-a"},
		{http.MethodPost, "/v1/tasks/" + created.ID + "/restart?projectId=app-a"},
		{http.MethodDelete, "/v1/tasks/" + created.ID + "?projectId=app-a"},
	}
	for _, tc := range matchCases {
		r := doReq(srv, tc.method, tc.path, "tok-scope", nil)
		if r.Code != http.StatusOK {
			t.Fatalf("%s %s: expected 200 with matching projectId, got %d: %s", tc.method, tc.path, r.Code, r.Body.String())
		}
	}
}
