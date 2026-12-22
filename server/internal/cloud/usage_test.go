package cloud

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

// fakeSupabase serves a nested file tree and KV rows with real paging.
type fakeSupabase struct {
	files   map[string]int64
	kv      []kvRow
	kvError string
	writes  int
}

func (f *fakeSupabase) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch {
	case strings.HasPrefix(r.URL.Path, "/storage/v1/object/list/"):
		var q struct {
			Prefix        string
			Limit, Offset int
		}
		_ = json.NewDecoder(r.Body).Decode(&q)
		seen := map[string]bool{}
		items := []map[string]any{}
		for i := 0; i < len(f.files); i++ {
			// Numbered names keep the order stable between pages.
			for _, name := range []string{fmt.Sprintf("owner-1/demo-app/f%04d.txt", i), fmt.Sprintf("owner-1/demo-app/sub/deep/g%d.txt", i)} {
				size, ok := f.files[name]
				rest, under := strings.CutPrefix(name, q.Prefix+"/")
				if !ok || !under {
					continue
				}
				head, _, nested := strings.Cut(rest, "/")
				if seen[head] {
					continue
				}
				seen[head] = true
				if nested {
					items = append(items, map[string]any{"id": nil, "name": head})
				} else {
					items = append(items, map[string]any{"id": head, "name": head, "metadata": map[string]any{"size": size}})
				}
			}
		}
		_ = json.NewEncoder(w).Encode(items[min(q.Offset, len(items)):min(q.Offset+q.Limit, len(items))])
	case r.Method == http.MethodGet && r.URL.Path == "/rest/v1/webos_app_cloud_kv":
		if f.kvError != "" {
			w.WriteHeader(http.StatusForbidden)
			_, _ = w.Write([]byte(f.kvError))
			return
		}
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
		_ = json.NewEncoder(w).Encode(f.kv[min(offset, len(f.kv)):min(offset+limit, len(f.kv))])
	default:
		f.writes++
		_, _ = w.Write([]byte(`{}`))
	}
}

func newFakeBridge(t *testing.T, f *fakeSupabase, quota int64) *SupabaseBridge {
	t.Helper()
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	br, err := NewSupabaseBridge(Config{URL: srv.URL, ServiceRoleKey: "k", QuotaBytes: quota})
	if err != nil {
		t.Fatal(err)
	}
	return br
}

func TestListAndUsageReadEveryPage(t *testing.T) {
	f := &fakeSupabase{files: map[string]int64{"owner-1/demo-app/sub/deep/g1.txt": 7}}
	for i := 0; i < 1000; i++ {
		f.files[fmt.Sprintf("owner-1/demo-app/f%04d.txt", i)] = 1
	}
	for i := 0; i < 1001; i++ {
		f.kv = append(f.kv, kvRow{Key: fmt.Sprintf("k%d", i), SizeBytes: 2})
	}
	br := newFakeBridge(t, f, 0)

	raw, err := br.List("owner-1", "demo-app", "")
	var entries []map[string]any
	if err != nil || json.Unmarshal([]byte(raw), &entries) != nil || len(entries) != 1001 {
		t.Fatalf("List returned %d entries, err=%v", len(entries), err)
	}
	raw, err = br.KeysKV("owner-1", "demo-app")
	var keys []string
	if err != nil || json.Unmarshal([]byte(raw), &keys) != nil || len(keys) != 1001 {
		t.Fatalf("KeysKV returned %d keys, err=%v", len(keys), err)
	}
	if used, err := br.GetUsage("owner-1", "demo-app"); err != nil || used != 1000+7+2002 {
		t.Fatalf("GetUsage = %d, err=%v", used, err)
	}
}

func TestWritesStopAtTheQuota(t *testing.T) {
	f := &fakeSupabase{
		files: map[string]int64{"owner-1/demo-app/f0000.txt": 60, "owner-1/demo-app/f0001.txt": 30},
		kv:    []kvRow{{Key: "a", SizeBytes: 5}},
	}
	br := newFakeBridge(t, f, 100)

	for name, err := range map[string]error{
		"new file": br.WriteText("owner-1", "demo-app", "new.txt", "123456"),
		"kv":       br.SetKV("owner-1", "demo-app", "b", "12345", "string"),
		"copy":     br.Copy("owner-1", "demo-app", "f0001.txt", "copy.txt"),
	} {
		if err == nil || !strings.HasPrefix(err.Error(), "QUOTA_EXCEEDED") {
			t.Errorf("%s: expected QUOTA_EXCEEDED, got %v", name, err)
		}
	}
	if f.writes != 0 {
		t.Fatalf("rejected writes reached Supabase %d times", f.writes)
	}
	if err := br.WriteText("owner-1", "demo-app", "f0000.txt", "small"); err != nil {
		t.Fatalf("shrinking a file must work: %v", err)
	}
	if err := br.WriteText("owner-1", "demo-app", "new.txt", "12345"); err != nil {
		t.Fatalf("filling the quota exactly must work: %v", err)
	}
}

func TestMissingKVGrantDoesNotBlockFiles(t *testing.T) {
	f := &fakeSupabase{kvError: `{"code":"42501","message":"permission denied for table webos_app_cloud_kv"}`}
	if err := newFakeBridge(t, f, 100).WriteText("owner-1", "demo-app", "a.txt", "x"); err != nil {
		t.Fatal(err)
	}
	f.kvError = `{"code":"XX000"}`
	if err := newFakeBridge(t, f, 100).WriteText("owner-1", "demo-app", "a.txt", "x"); err == nil {
		t.Fatal("an unreadable usage must not be treated as zero")
	}
}
