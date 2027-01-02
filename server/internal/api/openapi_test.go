package api

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"webos-autolang-scheduler/internal/store"
)

type openAPIDoc struct {
	OpenAPI string                                 `json:"openapi"`
	Paths   map[string]map[string]openAPIOperation `json:"paths"`
}

type openAPIOperation struct {
	OperationID string                     `json:"operationId"`
	Security    *[]map[string][]string     `json:"security,omitempty"`
	RequestBody *openAPIRequestBody        `json:"requestBody,omitempty"`
	Responses   map[string]openAPIResponse `json:"responses"`
}

type openAPIRequestBody struct {
	Required bool                        `json:"required"`
	Content  map[string]openAPIMediaType `json:"content"`
}

type openAPIMediaType struct {
	Example  any                       `json:"example,omitempty"`
	Examples map[string]openAPIExample `json:"examples,omitempty"`
}

type openAPIExample struct {
	Summary string         `json:"summary"`
	Value   map[string]any `json:"value"`
}

type openAPIResponse struct {
	Description string                      `json:"description"`
	Content     map[string]openAPIMediaType `json:"content,omitempty"`
}

func loadOpenAPI(t *testing.T) openAPIDoc {
	t.Helper()
	path := filepath.Join("..", "..", "openapi.json")
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("failed to read %s: %v", path, err)
	}
	var doc openAPIDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatalf("invalid openapi.json: %v", err)
	}
	return doc
}

func assertHasKeys(t *testing.T, obj map[string]any, keys ...string) {
	t.Helper()
	for _, k := range keys {
		if _, ok := obj[k]; !ok {
			t.Errorf("missing expected JSON key %q in %v", k, obj)
		}
	}
}

func TestOpenAPIContractMatchesRoutes(t *testing.T) {
	doc := loadOpenAPI(t)
	if doc.OpenAPI != "3.0.3" {
		t.Fatalf("expected openapi 3.0.3, got %q", doc.OpenAPI)
	}

	expected := map[string][]string{
		"/health":                  {"get"},
		"/health/live":             {"get"},
		"/health/ready":            {"get"},
		"/v1/execute":              {"post"},
		"/v1/call":                 {"post"},
		"/v1/storage/usage":        {"get"},
		"/v1/metrics":              {"get"},
		"/v1/metrics/scripts":      {"get"},
		"/v1/system/resources":     {"get"},
		"/v1/scheduler/wake":       {"post"},
		"/v1/deployments":          {"post", "get"},
		"/v1/deployments/{id}":     {"get"},
		"/v1/cache":                {"get", "delete"},
		"/v1/cache/usage":          {"get"},
		"/v1/tasks":                {"post", "get"},
		"/v1/tasks/{id}":           {"get", "delete"},
		"/v1/tasks/{id}/cancel":    {"post"},
		"/v1/tasks/{id}/restart":   {"post"},
		"/v1/tasks/{id}/enable":    {"post"},
		"/v1/tasks/{id}/disable":   {"post"},
		"/v1/tasks/{id}/runs":      {"get"},
		"/v1/runs/tree":            {"get"},
		"/v1/runs/{id}":            {"get"},
		"/v1/runs/{id}/cancel-tree": {"post"},
		"/v1/runs/{id}/logs":       {"get"},
		"/v1/runs/{id}/output":     {"get"},
		"/v1/events":               {"get"},
		"/v1/ai/ask":               {"post"},
		"/v1/ai/usage":             {"get"},
		"/v1/notify/config":        {"get"},
		"/v1/notify/subscribe":     {"post"},
		"/v1/notify/unsubscribe":   {"post"},
		"/v1/notify/test":          {"post"},
		"/v1/notify/inbox":         {"get"},
		"/v1/notify/read":          {"post"},
		"/v1/notify/clear":         {"post"},
		"/v1/exports":              {"get"},
		"/v1/exports/enable":       {"post"},
		"/v1/exports/disable":      {"post"},
		"/v1/exports/rotate":       {"post"},
		"/v1/public/{id}":          {"post"},
	}

	if len(doc.Paths) != len(expected) {
		t.Fatalf("expected %d OpenAPI paths, got %d", len(expected), len(doc.Paths))
	}

	for path, methods := range expected {
		ops, ok := doc.Paths[path]
		if !ok {
			t.Fatalf("missing path %q in openapi.json", path)
		}
		if len(ops) != len(methods) {
			t.Fatalf("path %q: expected %d methods, got %d", path, len(methods), len(ops))
		}
		for _, m := range methods {
			op, ok := ops[m]
			if !ok {
				t.Fatalf("path %q missing method %q", path, m)
			}
			if op.OperationID == "" {
				t.Fatalf("%s %s missing operationId", m, path)
			}
		}
	}

	// /health endpoints must explicitly declare no security
	for _, hp := range []string{"/health", "/health/live", "/health/ready"} {
		health := doc.Paths[hp]["get"]
		if health.Security == nil || len(*health.Security) != 0 {
			t.Fatalf("GET %s must declare empty security array", hp)
		}
	}
	if call := doc.Paths["/v1/public/{id}"]["post"]; call.Security == nil || len(*call.Security) != 0 {
		t.Fatal("POST /v1/public/{id} uses the link's own key, not the owner token")
	}
}

func TestOpenAPIExamplesCreateAndRetrieveNamedTasks(t *testing.T) {
	doc := loadOpenAPI(t)
	st := store.NewMemoryStore()
	srv := NewServer(st, map[string]string{"tok-contract": "owner-contract"})

	// Use deployment example from openapi.json
	depExample, ok := doc.Paths["/v1/deployments"]["post"].RequestBody.Content["application/json"].Example.(map[string]any)
	if !ok || depExample == nil {
		t.Fatalf("missing POST /v1/deployments example")
	}
	res := doReq(srv, http.MethodPost, "/v1/deployments", "tok-contract", depExample)
	if res.Code != http.StatusCreated {
		t.Fatalf("deployment example failed: %d %s", res.Code, res.Body.String())
	}
	var depObj map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &depObj); err != nil {
		t.Fatalf("decode deployment response: %v", err)
	}
	assertHasKeys(t, depObj, "id", "projectId", "ownerId", "version", "compilerVersion", "sdkVersion", "status", "createdAt")

	// Use named task creation examples from openapi.json
	examples := doc.Paths["/v1/tasks"]["post"].RequestBody.Content["application/json"].Examples
	immExample, ok := examples["immediateNamedTask"]
	if !ok {
		t.Fatalf("missing immediateNamedTask example")
	}
	cronExample, ok := examples["cronNamedTask"]
	if !ok {
		t.Fatalf("missing cronNamedTask example")
	}

	// Create immediate named task
	res = doReq(srv, http.MethodPost, "/v1/tasks", "tok-contract", immExample.Value)
	if res.Code != http.StatusCreated {
		t.Fatalf("immediateNamedTask example failed: %d %s", res.Code, res.Body.String())
	}
	var taskObj map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &taskObj); err != nil {
		t.Fatalf("decode task response: %v", err)
	}
	assertHasKeys(t, taskObj, "id", "projectId", "scriptName", "taskName", "deploymentId", "enabled", "triggerType", "nextRunAt", "status", "progress", "message", "runId", "attempt", "createdAt", "updatedAt")
	if taskObj["taskName"] != immExample.Value["taskName"] {
		t.Fatalf("expected taskName %v, got %v", immExample.Value["taskName"], taskObj["taskName"])
	}
	taskID, _ := taskObj["id"].(string)
	runID, _ := taskObj["runId"].(string)

	// Create cron named task
	res = doReq(srv, http.MethodPost, "/v1/tasks", "tok-contract", cronExample.Value)
	if res.Code != http.StatusCreated {
		t.Fatalf("cronNamedTask example failed: %d %s", res.Code, res.Body.String())
	}
	var cronObj map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &cronObj); err != nil {
		t.Fatalf("decode cron task response: %v", err)
	}
	if cronObj["triggerType"] != "cron" || cronObj["nextRunAt"] == nil {
		t.Fatalf("expected cron task with nextRunAt, got %v", cronObj)
	}

	// Retrieve named task by ID
	res = doReq(srv, http.MethodGet, "/v1/tasks/"+taskID, "tok-contract", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("GET /v1/tasks/{id} failed: %d", res.Code)
	}
	var got map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode get task: %v", err)
	}
	if got["taskName"] != immExample.Value["taskName"] {
		t.Fatalf("retrieved taskName mismatch: got %v", got["taskName"])
	}

	// Retrieve named tasks via list filters
	res = doReq(srv, http.MethodGet, "/v1/tasks?projectId=demo-app&script=dailyReport&status=QUEUED", "tok-contract", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("GET /v1/tasks filtered failed: %d", res.Code)
	}
	var list []map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &list); err != nil {
		t.Fatalf("decode task list: %v", err)
	}
	if len(list) != 2 {
		t.Fatalf("expected 2 queued tasks, got %d", len(list))
	}

	// Run detail and nullable output key
	res = doReq(srv, http.MethodGet, "/v1/runs/"+runID, "tok-contract", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("GET /v1/runs/{id} failed: %d", res.Code)
	}
	var runObj map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &runObj); err != nil {
		t.Fatalf("decode run: %v", err)
	}
	assertHasKeys(t, runObj, "id", "taskId", "scriptId", "inputSnapshot", "status", "progress", "message", "attempt", "createdAt")

	res = doReq(srv, http.MethodGet, "/v1/runs/"+runID+"/output", "tok-contract", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("GET /v1/runs/{id}/output failed: %d", res.Code)
	}
	var outObj map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &outObj); err != nil {
		t.Fatalf("decode run output: %v", err)
	}
	assertHasKeys(t, outObj, "output")

	// Restart in the same second must deterministically expose the new runId
	res = doReq(srv, http.MethodPost, "/v1/tasks/"+taskID+"/restart", "tok-contract", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("restart failed: %d %s", res.Code, res.Body.String())
	}
	var restarted map[string]any
	if err := json.Unmarshal(res.Body.Bytes(), &restarted); err != nil {
		t.Fatalf("decode restarted task: %v", err)
	}
	if restarted["runId"] == runID {
		t.Fatalf("expected restart to return a new runId, still got %s", runID)
	}
}

func TestValidationAndReturnExistingContract(t *testing.T) {
	st := store.NewMemoryStore()
	srv := NewServer(st, map[string]string{"tok-v": "owner-v"})

	// Empty schedule name rejected
	res := doReq(srv, http.MethodPost, "/v1/deployments", "tok-v", map[string]any{
		"projectId": "proj-v",
		"schedules": []map[string]any{{"name": "   ", "source": "x"}},
	})
	if res.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on blank schedule name, got %d", res.Code)
	}

	// Deployment with onDuplicate=returnExisting
	res = doReq(srv, http.MethodPost, "/v1/deployments", "tok-v", map[string]any{
		"projectId": "proj-v",
		"schedules": []map[string]any{
			{
				"name":   "sync",
				"source": "val x = 1",
				"manifest": map[string]any{
					"version": 1,
					"execution": map[string]any{
						"onDuplicate": "returnExisting",
					},
				},
			},
		},
	})
	if res.Code != http.StatusCreated {
		t.Fatalf("deployment create failed: %d %s", res.Code, res.Body.String())
	}

	// Invalid trigger type -> 400
	res = doReq(srv, http.MethodPost, "/v1/tasks", "tok-v", map[string]any{
		"projectId": "proj-v",
		"script":    "sync",
		"taskName":  "bad-trigger",
		"trigger":   map[string]any{"type": "weekly"},
	})
	if res.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on invalid trigger type, got %d", res.Code)
	}

	// Invalid cron -> 400
	res = doReq(srv, http.MethodPost, "/v1/tasks", "tok-v", map[string]any{
		"projectId": "proj-v",
		"script":    "sync",
		"taskName":  "bad-cron",
		"trigger":   map[string]any{"type": "cron", "cron": "not-a-cron"},
	})
	if res.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on invalid cron, got %d", res.Code)
	}

	// Create valid task (201) then duplicate returns existing (200)
	payload := map[string]any{
		"projectId": "proj-v",
		"script":    "sync",
		"taskName":  "sync-vn",
		"input":     map[string]any{"country": "VN"},
	}
	res = doReq(srv, http.MethodPost, "/v1/tasks", "tok-v", payload)
	if res.Code != http.StatusCreated {
		t.Fatalf("expected 201 on first create, got %d", res.Code)
	}
	res = doReq(srv, http.MethodPost, "/v1/tasks", "tok-v", payload)
	if res.Code != http.StatusOK {
		t.Fatalf("expected 200 on returnExisting duplicate, got %d", res.Code)
	}
}
