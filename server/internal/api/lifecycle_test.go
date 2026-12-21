package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"webos-autolang-scheduler/internal/cache"
	"webos-autolang-scheduler/internal/store"
)

func TestDeploymentVersioningRollbackCompareAndSafeDelete(t *testing.T) {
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

	// Compare v1 vs v2 should report "hello" as changed
	cmpReq := httptest.NewRequest(http.MethodGet, "/v1/deployments/compare?from="+v1.ID+"&to="+v2.ID, nil)
	cmpReq.Header.Set("Authorization", "Bearer tok-a")
	cmpRec := httptest.NewRecorder()
	srv.ServeHTTP(cmpRec, cmpReq)
	if cmpRec.Code != http.StatusOK {
		t.Fatalf("compare expected 200, got %d: %s", cmpRec.Code, cmpRec.Body.String())
	}
	var cmp map[string]any
	_ = json.Unmarshal(cmpRec.Body.Bytes(), &cmp)
	changed, _ := cmp["changed"].([]any)
	if len(changed) != 1 || changed[0] != "hello" {
		t.Fatalf("expected changed=[hello], got %+v", cmp)
	}

	// Deleting ACTIVE v2 must be rejected (409)
	delActive := httptest.NewRequest(http.MethodDelete, "/v1/deployments/"+v2.ID, nil)
	delActive.Header.Set("Authorization", "Bearer tok-a")
	delActiveRec := httptest.NewRecorder()
	srv.ServeHTTP(delActiveRec, delActive)
	if delActiveRec.Code != http.StatusConflict {
		t.Fatalf("expected 409 deleting active deployment, got %d", delActiveRec.Code)
	}

	// Rollback (activate v1)
	actReq := httptest.NewRequest(http.MethodPost, "/v1/deployments/"+v1.ID+"/activate", nil)
	actReq.Header.Set("Authorization", "Bearer tok-a")
	actRec := httptest.NewRecorder()
	srv.ServeHTTP(actRec, actReq)
	if actRec.Code != http.StatusOK {
		t.Fatalf("activate expected 200, got %d: %s", actRec.Code, actRec.Body.String())
	}

	// Deleting now-inactive, unreferenced v2 must succeed
	delOld := httptest.NewRequest(http.MethodDelete, "/v1/deployments/"+v2.ID, nil)
	delOld.Header.Set("Authorization", "Bearer tok-a")
	delOldRec := httptest.NewRecorder()
	srv.ServeHTTP(delOldRec, delOld)
	if delOldRec.Code != http.StatusOK {
		t.Fatalf("expected 200 deleting unused deployment, got %d: %s", delOldRec.Code, delOldRec.Body.String())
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
