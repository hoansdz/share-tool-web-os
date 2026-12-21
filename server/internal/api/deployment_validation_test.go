package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"webos-autolang-scheduler/internal/cache"
	"webos-autolang-scheduler/internal/store"
)

func TestDeploymentBoundaryValidationAndServerModules(t *testing.T) {
	st := store.NewMemoryStore()
	c := cache.NewMemoryCache(cache.DefaultQuotaBytes, cache.DefaultMaxTTLSecond)
	srv := NewServer(st, map[string]string{"tok-a": "owner-a", "tok-b": "owner-b"})
	srv.Cache = c

	// 1. Valid deployment with shared/ and schedule/libs/ MUST succeed and return sourceHash
	validPayload := map[string]any{
		"projectId": "scheduler-demo",
		"schedules": []map[string]any{
			{
				"name":   "cloudSync",
				"source": "@import(\"shared/utils\")\n@import(\"schedule/libs/DataProcessor\")\nval x = formatSummary(greet(), 1)\nsetOutput(x)",
			},
		},
		"sharedModules": map[string]string{
			"shared/utils": "fun greet(): String { return \"ok\" }",
		},
		"serverModules": map[string]string{
			"schedule/libs/DataProcessor": "fun formatSummary(s: String, n: Int): String { return s + n.toString() }",
		},
	}
	raw, _ := json.Marshal(validPayload)
	req := httptest.NewRequest(http.MethodPost, "/v1/deployments", bytes.NewReader(raw))
	req.Header.Set("Authorization", "Bearer tok-a")
	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("expected 201 Created, got %d: %s", rec.Code, rec.Body.String())
	}
	var dep store.Deployment
	if err := json.Unmarshal(rec.Body.Bytes(), &dep); err != nil {
		t.Fatalf("invalid deployment JSON: %v", err)
	}
	if dep.SourceHash == "" {
		t.Fatal("expected server to compute non-empty sourceHash")
	}

	// Verify serverModules persisted to claimed job
	_, err := st.Execute(store.ExecuteInput{
		OwnerID:    "owner-a",
		ProjectID:  "scheduler-demo",
		ScriptName: "cloudSync",
		Operation:  "start",
		Input:      map[string]any{},
	})
	if err != nil {
		t.Fatalf("execute failed: %v", err)
	}
	job := st.ClaimNextQueuedRun("w1", 60)
	if job == nil || job.Script.ServerModules["schedule/libs/DataProcessor"] == "" {
		t.Fatalf("expected worker job to receive serverModules, got %+v", job)
	}

	// 2. Shared module importing server-only module MUST be rejected with 422
	invalidPayload := map[string]any{
		"projectId": "bad-app",
		"schedules": []map[string]any{
			{
				"name":   "job",
				"source": "@import(\"shared/bad\")\nsetOutput(\"{}\")",
			},
		},
		"sharedModules": map[string]string{
			"shared/bad": "@import(\"schedule/libs/Secret\")\nfun bad(): String { return \"x\" }",
		},
		"serverModules": map[string]string{
			"schedule/libs/Secret": "fun secret(): String { return \"s\" }",
		},
	}
	rawBad, _ := json.Marshal(invalidPayload)
	reqBad := httptest.NewRequest(http.MethodPost, "/v1/deployments", bytes.NewReader(rawBad))
	reqBad.Header.Set("Authorization", "Bearer tok-a")
	recBad := httptest.NewRecorder()
	srv.ServeHTTP(recBad, reqBad)
	if recBad.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422 for boundary violation, got %d: %s", recBad.Code, recBad.Body.String())
	}

	// 3. Cache inspection endpoint is isolated by ownerID + projectId
	_ = c.Set("owner-a", "scheduler-demo", "k1", "v1", 300)
	_ = c.Set("owner-b", "scheduler-demo", "k2", "v2", 300)
	reqCache := httptest.NewRequest(http.MethodGet, "/v1/cache?projectId=scheduler-demo", nil)
	reqCache.Header.Set("Authorization", "Bearer tok-a")
	recCache := httptest.NewRecorder()
	srv.ServeHTTP(recCache, reqCache)
	if recCache.Code != http.StatusOK {
		t.Fatalf("expected 200 for cache list, got %d: %s", recCache.Code, recCache.Body.String())
	}
	var entries []cache.EntryMeta
	_ = json.Unmarshal(recCache.Body.Bytes(), &entries)
	if len(entries) != 1 || entries[0].Key != "k1" {
		t.Fatalf("expected owner-a to see only k1, got %+v", entries)
	}
}
