package executor

import (
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
)

type sharedTestCloud struct {
	mu    sync.Mutex
	files map[string][]byte
}

func newSharedTestCloud() *sharedTestCloud {
	return &sharedTestCloud{files: map[string][]byte{}}
}

func (m *sharedTestCloud) key(ownerID, projectID, path string) string {
	return ownerID + "\x00" + projectID + "\x00" + path
}

func (m *sharedTestCloud) WriteText(o, p, path, content string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.files[m.key(o, p, path)] = []byte(content)
	return nil
}

func (m *sharedTestCloud) ReadText(o, p, path string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.files[m.key(o, p, path)]
	if !ok {
		return "", errors.New("FILE_NOT_FOUND")
	}
	return string(b), nil
}

func (m *sharedTestCloud) WriteBase64(_, _, _, _ string) error       { return nil }
func (m *sharedTestCloud) ReadBase64(_, _, _ string) (string, error) { return "", nil }
func (m *sharedTestCloud) Exists(o, p, path string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	_, ok := m.files[m.key(o, p, path)]
	return ok, nil
}
func (m *sharedTestCloud) Delete(_, _, _ string) error { return nil }
func (m *sharedTestCloud) List(o, p, prefix string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	keyPrefix := o + "\x00" + p + "\x00" + prefix
	ownerPrefix := o + "\x00" + p + "\x00"
	var out []string
	for k := range m.files {
		if strings.HasPrefix(k, keyPrefix) {
			out = append(out, strings.TrimPrefix(k, ownerPrefix))
		}
	}
	raw, _ := json.Marshal(out)
	return string(raw), nil
}
func (m *sharedTestCloud) Size(_, _, _ string) (int64, error)         { return 0, nil }
func (m *sharedTestCloud) Copy(_, _, _, _ string) error               { return nil }
func (m *sharedTestCloud) Move(_, _, _, _ string) error               { return nil }
func (m *sharedTestCloud) GetUsage(_, _ string) (int64, error)        { return 0, nil }
func (m *sharedTestCloud) GetQuota(_, _ string) (int64, error)        { return 0, nil }
func (m *sharedTestCloud) SetKV(_, _, _, _, _ string) error           { return nil }
func (m *sharedTestCloud) GetKV(_, _, _ string) (string, bool, error) { return "", false, nil }
func (m *sharedTestCloud) HasKV(_, _, _ string) (bool, error)         { return false, nil }
func (m *sharedTestCloud) RemoveKV(_, _, _ string) error              { return nil }
func (m *sharedTestCloud) KeysKV(_, _ string) (string, error)         { return "[]", nil }

func TestHandleCloudRPCSharedReadOnly(t *testing.T) {
	cloud := newSharedTestCloud()
	_ = cloud.WriteText("owner-1", "journal-app", "shared/summary.json", `{"mood":"good"}`)
	_ = cloud.WriteText("owner-1", "journal-app", "private/secret.json", `{"secret":true}`)
	_ = cloud.WriteText("owner-2", "journal-app", "shared/summary.json", `{"mood":"other-owner"}`)

	services := &RuntimeServices{Cloud: cloud}
	call := func(perms []string, method string, args ...string) RPCResponse {
		req := ExecutionRequest{OwnerID: "owner-1", ProjectID: "assistant-app", Permissions: perms}
		return services.handleCloudRPC(req, "owner-1", "assistant-app", &RPCRequest{ID: "1", Service: "cloud", Method: method, Args: args})
	}

	// Missing permission or only cloud.read -> denied
	for _, perms := range [][]string{{}, {"cloud.read"}} {
		for _, method := range []string{"readShared", "existsShared", "listShared"} {
			res := call(perms, method, "journal-app", "shared/summary.json")
			if res.Error == "" || !strings.Contains(res.Error, "PERMISSION_DENIED") || !strings.Contains(res.Error, "cloud.readShared") {
				t.Fatalf("expected cloud.readShared PERMISSION_DENIED for %s with %v, got %+v", method, perms, res)
			}
		}
	}

	// cloud.readShared does NOT grant own cloud.read
	ownRead := call([]string{"cloud.readShared"}, "readText", "shared/summary.json")
	if !strings.Contains(ownRead.Error, "PERMISSION_DENIED") {
		t.Fatalf("expected cloud.read PERMISSION_DENIED, got %+v", ownRead)
	}

	perms := []string{"cloud.readShared"}

	// Invalid appId
	for _, badID := range []string{"", "a", "BadApp", "-bad", "a_b", "a/b", strings.Repeat("a", 65)} {
		res := call(perms, "readShared", badID, "shared/summary.json")
		if !strings.HasPrefix(res.Error, "INVALID_PATH:") {
			t.Fatalf("expected INVALID_PATH for appId %q, got %+v", badID, res)
		}
	}

	// Invalid paths
	for _, badPath := range []string{
		"",
		"/shared/summary.json",
		`shared\summary.json`,
		"shared/\x00summary.json",
		"shared/%2e%2e/private.json",
		"shared/%2Esummary.json",
		"shared/%2fsummary.json",
		"shared/%2Fsummary.json",
		"shared/../private/secret.json",
		"shared/./summary.json",
		"shared//summary.json",
		"shared/",
	} {
		res := call(perms, "readShared", "journal-app", badPath)
		if !strings.HasPrefix(res.Error, "INVALID_PATH:") {
			t.Fatalf("expected INVALID_PATH for path %q, got %+v", badPath, res)
		}
	}

	// Outside shared/
	for _, outside := range []string{"private/secret.json", "shared2/a.json", "shared"} {
		res := call(perms, "readShared", "journal-app", outside)
		if res.Error != "PERMISSION_DENIED: Chỉ đọc được thư mục shared/ của ứng dụng khác." {
			t.Fatalf("expected outside shared/ PERMISSION_DENIED for %q, got %+v", outside, res)
		}
	}

	// Valid reads use caller's ownerID (never owner-2)
	readRes := call(perms, "readShared", "journal-app", "shared/summary.json")
	if readRes.Error != "" || readRes.Value != `{"mood":"good"}` {
		t.Fatalf("unexpected readShared result: %+v", readRes)
	}
	existsRes := call(perms, "existsShared", "journal-app", "shared/summary.json")
	if existsRes.Error != "" || existsRes.Value != "true" {
		t.Fatalf("unexpected existsShared result: %+v", existsRes)
	}
	missingRes := call(perms, "existsShared", "journal-app", "shared/missing.json")
	if missingRes.Error != "" || missingRes.Value != "false" {
		t.Fatalf("unexpected missing existsShared result: %+v", missingRes)
	}
	for _, listPath := range []string{"shared", "shared/"} {
		listRes := call(perms, "listShared", "journal-app", listPath)
		if listRes.Error != "" || !strings.Contains(listRes.Value, "shared/summary.json") || strings.Contains(listRes.Value, "private/secret.json") {
			t.Fatalf("unexpected listShared(%q) result: %+v", listPath, listRes)
		}
	}

	// Verify SDK source and native bindings expose all three shared functions
	for _, needle := range []string{"__cloud_read_shared", "__cloud_exists_shared", "__cloud_list_shared", "static fun readShared(", "static fun existsShared(", "static fun listShared("} {
		if !strings.Contains(OsCloudServerSDKSource, needle) {
			t.Fatalf("OsCloudServerSDKSource missing %q", needle)
		}
	}
	natives := buildCloudNatives(nil)
	for _, name := range []string{"__cloud_read_shared", "__cloud_exists_shared", "__cloud_list_shared"} {
		if _, ok := natives[name]; !ok {
			t.Fatalf("buildCloudNatives missing %q", name)
		}
	}
}
