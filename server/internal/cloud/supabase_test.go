package cloud

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSupabaseBridgeStorageAndKV(t *testing.T) {
	var lastAuth, lastAPIKey string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lastAuth = r.Header.Get("Authorization")
		lastAPIKey = r.Header.Get("apikey")

		switch {
		case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/storage/v1/object/list/"):
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`[{"id":"1","name":"report.txt","metadata":{"size":12},"updated_at":"2026-01-01T00:00:00Z"}]`))
		case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/storage/v1/object/"):
			_, _ = io.ReadAll(r.Body)
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"Key":"ok"}`))
		case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/storage/v1/object/"):
			_, _ = w.Write([]byte("hello cloud"))
		case r.Method == http.MethodHead && strings.HasPrefix(r.URL.Path, "/storage/v1/object/"):
			w.Header().Set("Content-Length", "11")
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodDelete && strings.HasPrefix(r.URL.Path, "/storage/v1/object/"):
			w.WriteHeader(http.StatusOK)
		case r.Method == http.MethodPost && r.URL.Path == "/rest/v1/webos_app_cloud_kv":
			w.WriteHeader(http.StatusCreated)
		case r.Method == http.MethodGet && r.URL.Path == "/rest/v1/webos_app_cloud_kv":
			w.Header().Set("Content-Type", "application/json")
			if strings.Contains(r.URL.RawQuery, "select=key") {
				_, _ = w.Write([]byte(`[{"key":"lastBatch"}]`))
			} else if strings.Contains(r.URL.RawQuery, "select=size_bytes") {
				_, _ = w.Write([]byte(`[{"size_bytes":25}]`))
			} else {
				_, _ = w.Write([]byte(`[{"value":"batch-1"}]`))
			}
		case r.Method == http.MethodGet && r.URL.Path == "/rest/v1/webos_app_cloud_usage":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`[{"file_bytes":100}]`))
		case r.Method == http.MethodDelete && r.URL.Path == "/rest/v1/webos_app_cloud_kv":
			w.WriteHeader(http.StatusNoContent)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	br, err := NewSupabaseBridge(Config{
		URL:            srv.URL,
		ServiceRoleKey: "test-service-key",
		Bucket:         "webos-app-storage",
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if err := br.WriteText("owner-1", "demo-app", "reports/a.txt", "hello cloud"); err != nil {
		t.Fatalf("WriteText failed: %v", err)
	}
	if lastAuth != "Bearer test-service-key" || lastAPIKey != "test-service-key" {
		t.Fatalf("unexpected auth headers: auth=%q apikey=%q", lastAuth, lastAPIKey)
	}

	if err := br.WriteText("owner-1", "demo-app", "../escape.txt", "bad"); err == nil {
		t.Fatal("expected path traversal rejection")
	}

	text, err := br.ReadText("owner-1", "demo-app", "reports/a.txt")
	if err != nil || text != "hello cloud" {
		t.Fatalf("ReadText unexpected: %q err=%v", text, err)
	}

	exists, err := br.Exists("owner-1", "demo-app", "reports/a.txt")
	if err != nil || !exists {
		t.Fatalf("Exists unexpected: %v err=%v", exists, err)
	}

	sz, err := br.Size("owner-1", "demo-app", "reports/a.txt")
	if err != nil || sz != 11 {
		t.Fatalf("Size unexpected: %d err=%v", sz, err)
	}

	listJSON, err := br.List("owner-1", "demo-app", "reports")
	if err != nil || !strings.Contains(listJSON, "reports/report.txt") {
		t.Fatalf("List unexpected: %q err=%v", listJSON, err)
	}

	if err := br.SetKV("owner-1", "demo-app", "lastBatch", "batch-1", "string"); err != nil {
		t.Fatalf("SetKV failed: %v", err)
	}
	val, found, err := br.GetKV("owner-1", "demo-app", "lastBatch")
	if err != nil || !found || val != "batch-1" {
		t.Fatalf("GetKV unexpected: val=%q found=%v err=%v", val, found, err)
	}
	keysRaw, err := br.KeysKV("owner-1", "demo-app")
	if err != nil {
		t.Fatalf("KeysKV failed: %v", err)
	}
	var keys []string
	if json.Unmarshal([]byte(keysRaw), &keys) != nil || len(keys) != 1 || keys[0] != "lastBatch" {
		t.Fatalf("KeysKV unexpected: %q", keysRaw)
	}
	usage, err := br.GetUsage("owner-1", "demo-app")
	if err != nil || usage != 125 {
		t.Fatalf("GetUsage unexpected: %d err=%v", usage, err)
	}
	if err := br.RemoveKV("owner-1", "demo-app", "lastBatch"); err != nil {
		t.Fatalf("RemoveKV failed: %v", err)
	}
	if err := br.Delete("owner-1", "demo-app", "reports/a.txt"); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
}
