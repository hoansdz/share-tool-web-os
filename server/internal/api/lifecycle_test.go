package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"webos-autolang-scheduler/internal/cache"
	"webos-autolang-scheduler/internal/store"
	"webos-autolang-scheduler/internal/trial"
)

func TestDeploymentReplacesPreviousVersionAndMetrics(t *testing.T) {
	st := store.NewMemoryStore()
	c := cache.NewMemoryCache(cache.DefaultQuotaBytes, cache.DefaultMaxTTLSecond)
	srv := NewServer(st, map[string]string{"tok-a": "owner-a"})
	srv.Cache = c
	srv.StoreKind = "memory"
	srv.WorkerCount = 2

	deploy := func(src string) store.Deployment {
		body, _ := json.Marshal(map[string]any{
			"projectId": "demo",
			"schedules": []map[string]any{
				{"name": "hello", "source": src},
			},
		})
		req := httptest.NewRequest(http.MethodPost, "/v1/deployments", bytes.NewReader(body))
		req.Header.Set("Authorization", "Bearer tok-a")
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		if rec.Code != http.StatusCreated {
			t.Fatalf("deploy expected 201, got %d: %s", rec.Code, rec.Body.String())
		}
		var dep store.Deployment
		_ = json.Unmarshal(rec.Body.Bytes(), &dep)
		return dep
	}

	v1 := deploy(`setOutput("v1")`)
	v2 := deploy(`setOutput("v2")`)

	if v1.Version != 1 || v2.Version != 2 {
		t.Fatalf("unexpected versions: v1=%d v2=%d", v1.Version, v2.Version)
	}

	deps := st.ListDeployments("owner-a", "demo")
	if len(deps) != 1 || deps[0].ID != v2.ID {
		t.Fatalf("expected only the new version to remain, got %+v", deps)
	}

	// Metrics endpoint returns live counts
	_ = c.Set("owner-a", "demo", "k", "v", 60)
	metReq := httptest.NewRequest(http.MethodGet, "/v1/metrics?projectId=demo", nil)
	metReq.Header.Set("Authorization", "Bearer tok-a")
	metRec := httptest.NewRecorder()
	srv.ServeHTTP(metRec, metReq)
	if metRec.Code != http.StatusOK {
		t.Fatalf("metrics expected 200, got %d: %s", metRec.Code, metRec.Body.String())
	}
	var met map[string]any
	_ = json.Unmarshal(metRec.Body.Bytes(), &met)
	if met["storeKind"] != "memory" || int(met["activeWorkers"].(float64)) != 2 {
		t.Fatalf("unexpected metrics payload: %+v", met)
	}
}

type stubTrial []trial.Failure

func (f stubTrial) Run(context.Context, store.CreateDeploymentInput) []trial.Failure { return f }

func TestFailedTrialKeepsLiveVersion(t *testing.T) {
	st := store.NewMemoryStore()
	srv := NewServer(st, map[string]string{"tok-a": "owner-a"})
	deploy := func() *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/v1/deployments", strings.NewReader(
			`{"projectId":"demo","schedules":[{"name":"hello","source":"setOutput(\"{}\")"}]}`))
		req.Header.Set("Authorization", "Bearer tok-a")
		rec := httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		return rec
	}
	srv.Trial = stubTrial(nil)
	if rec := deploy(); rec.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", rec.Code, rec.Body.String())
	}
	live := st.ListDeployments("owner-a", "demo")[0].ID

	srv.Trial = stubTrial{{Schedule: "hello", Error: "chia cho 0"}}
	rec := deploy()
	if rec.Code != http.StatusUnprocessableEntity || !strings.Contains(rec.Body.String(), "hello: chia cho 0") {
		t.Fatalf("expected 422 naming the schedule, got %d: %s", rec.Code, rec.Body.String())
	}
	deps := st.ListDeployments("owner-a", "demo")
	if len(deps) != 1 || deps[0].ID != live || deps[0].Status != "ACTIVE" {
		t.Fatalf("live version changed: %+v", deps)
	}
}

func TestSyncCallCompletesWithOutput(t *testing.T) {
	st := store.NewMemoryStore()
	srv := NewServer(st, map[string]string{"tok-a": "owner-a"})
	st.CreateDeployment(store.CreateDeploymentInput{
		OwnerID:   "owner-a",
		ProjectID: "demo",
		Schedules: []struct {
			Name     string                `json:"name"`
			Source   string                `json:"source"`
			Manifest *store.ScriptManifest `json:"manifest,omitempty"`
		}{
			{Name: "calc", Source: `setOutput("{}")`},
		},
	})

	// Simulate worker claiming and completing the run asynchronously
	go func() {
		for i := 0; i < 40; i++ {
			job := st.ClaimNextQueuedRun("w1", 30*time.Second)
			if job != nil {
				_, _ = st.CompleteRunByWorker(job.Run.ID, "w1", map[string]any{"sum": 42}, time.Now().UTC())
				return
			}
			time.Sleep(25 * time.Millisecond)
		}
	}()

	payload, _ := json.Marshal(map[string]any{
		"projectId":      "demo",
		"script":         "calc",
		"input":          map[string]any{"a": 20, "b": 22},
		"timeoutSeconds": 5,
	})
	req := httptest.NewRequest(http.MethodPost, "/v1/call", bytes.NewReader(payload))
	req.Header.Set("Authorization", "Bearer tok-a")
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("call expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	if out["status"] != "COMPLETED" {
		t.Fatalf("expected COMPLETED, got %+v", out)
	}
}
