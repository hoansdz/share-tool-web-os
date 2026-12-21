//go:build cgo && !netgo

package executor

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"webos-autolang-scheduler/internal/cache"
	"webos-autolang-scheduler/internal/tempfs"
)

type memoryCloudBridge struct {
	mu    sync.Mutex
	files map[string][]byte
	kv    map[string]string
}

func newMemoryCloudBridge() *memoryCloudBridge {
	return &memoryCloudBridge{
		files: map[string][]byte{},
		kv:    map[string]string{},
	}
}

func (m *memoryCloudBridge) key(ownerID, projectID, name string) string {
	return ownerID + "\x00" + projectID + "\x00" + name
}

func (m *memoryCloudBridge) WriteText(o, p, path, content string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.files[m.key(o, p, path)] = []byte(content)
	return nil
}

func (m *memoryCloudBridge) ReadText(o, p, path string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.files[m.key(o, p, path)]
	if !ok {
		return "", errors.New("FILE_NOT_FOUND")
	}
	return string(b), nil
}

func (m *memoryCloudBridge) WriteBase64(o, p, path, encoded string) error {
	b, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.files[m.key(o, p, path)] = b
	return nil
}

func (m *memoryCloudBridge) ReadBase64(o, p, path string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.files[m.key(o, p, path)]
	if !ok {
		return "", errors.New("FILE_NOT_FOUND")
	}
	return base64.StdEncoding.EncodeToString(b), nil
}

func (m *memoryCloudBridge) Exists(o, p, path string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	_, ok := m.files[m.key(o, p, path)]
	return ok, nil
}

func (m *memoryCloudBridge) Delete(o, p, path string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.files, m.key(o, p, path))
	return nil
}

func (m *memoryCloudBridge) List(o, p, _ string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	prefix := o + "\x00" + p + "\x00"
	var out []string
	for k := range m.files {
		if strings.HasPrefix(k, prefix) {
			out = append(out, strings.TrimPrefix(k, prefix))
		}
	}
	raw, _ := json.Marshal(out)
	return string(raw), nil
}

func (m *memoryCloudBridge) Size(o, p, path string) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.files[m.key(o, p, path)]
	if !ok {
		return 0, errors.New("FILE_NOT_FOUND")
	}
	return int64(len(b)), nil
}

func (m *memoryCloudBridge) Copy(o, p, src, dst string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	b, ok := m.files[m.key(o, p, src)]
	if !ok {
		return errors.New("FILE_NOT_FOUND")
	}
	cp := make([]byte, len(b))
	copy(cp, b)
	m.files[m.key(o, p, dst)] = cp
	return nil
}

func (m *memoryCloudBridge) Move(o, p, src, dst string) error {
	if err := m.Copy(o, p, src, dst); err != nil {
		return err
	}
	return m.Delete(o, p, src)
}

func (m *memoryCloudBridge) GetUsage(o, p string) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	prefix := o + "\x00" + p + "\x00"
	var total int64
	for k, b := range m.files {
		if strings.HasPrefix(k, prefix) {
			total += int64(len(b))
		}
	}
	return total, nil
}

func (m *memoryCloudBridge) GetQuota(_, _ string) (int64, error) {
	return 100 * 1024 * 1024, nil
}

func (m *memoryCloudBridge) SetKV(o, p, k, v, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.kv[m.key(o, p, k)] = v
	return nil
}

func (m *memoryCloudBridge) GetKV(o, p, k string) (string, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	v, ok := m.kv[m.key(o, p, k)]
	return v, ok, nil
}

func (m *memoryCloudBridge) HasKV(o, p, k string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	_, ok := m.kv[m.key(o, p, k)]
	return ok, nil
}

func (m *memoryCloudBridge) RemoveKV(o, p, k string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.kv, m.key(o, p, k))
	return nil
}

func (m *memoryCloudBridge) KeysKV(o, p string) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	prefix := o + "\x00" + p + "\x00"
	var out []string
	for k := range m.kv {
		if strings.HasPrefix(k, prefix) {
			out = append(out, strings.TrimPrefix(k, prefix))
		}
	}
	raw, _ := json.Marshal(out)
	return string(raw), nil
}

func TestProcessExecutorServerSDKsAndIsolation(t *testing.T) {
	binPath := filepath.Join(t.TempDir(), "autolang-executor.exe")
	buildCmd := exec.Command("go", "build", "-o", binPath, "../../cmd/executor")
	if out, err := buildCmd.CombinedOutput(); err != nil {
		t.Fatalf("failed to build autolang-executor binary: %v\n%s", err, string(out))
	}

	tempRoot := filepath.Join(t.TempDir(), "temp-root")
	sharedCache := cache.NewMemoryCache(cache.DefaultQuotaBytes, cache.DefaultMaxTTLSecond)
	cloudBridge := newMemoryCloudBridge()

	pe := NewProcessExecutor(binPath)
	pe.Services = &RuntimeServices{
		Cache:      sharedCache,
		TempConfig: tempfs.Config{RootDir: tempRoot},
		Cloud:      cloudBridge,
	}

	serverModules := map[string]string{
		"schedule/libs/DataProcessor": `
fun normalizeLabel(raw: String): String {
    return raw.trim()
}
fun formatSummary(label: String, count: Int): String {
    return normalizeLabel(label) + ": " + count.toString()
}
`,
	}

	cloudSyncSource := `
@import("schedule/libs/DataProcessor")

val summary = formatSummary("batch-1", 1)
val hadCache = OsCache.has("sync:batch-1")
if (!hadCache) {
    OsCache.set("sync:batch-1", summary, 300)
}
OsTemp.writeText("work/summary.txt", summary)
val tempRead = OsTemp.readText("work/summary.txt")
OsCloud.writeText("reports/batch-1.txt", tempRead)
OsCloud.set("lastBatch", "batch-1")
val out = "{\"summary\":\"" + tempRead + "\",\"cached\":" + hadCache.toString() + "}"
setOutput(out)
`

	// Run 1: cache miss, writes temp + cache + cloud
	res1 := pe.Execute(context.Background(), ExecutionRequest{
		TaskID:        "tsk-sync-1",
		RunID:         "run-sync-1",
		OwnerID:       "owner-a",
		ProjectID:     "demo-app",
		ScriptName:    "cloudSync",
		TaskName:      "t1",
		ServerModules: serverModules,
		Permissions:   []string{"cache", "temp", "cloud.read", "cloud.write"},
		Source:        cloudSyncSource,
	}, nil)
	if res1.Status != "COMPLETED" {
		t.Fatalf("run 1 expected COMPLETED, got %s (err=%s)", res1.Status, res1.Error)
	}
	var out1 map[string]any
	if err := json.Unmarshal([]byte(res1.OutputJSON), &out1); err != nil {
		t.Fatalf("invalid output1 JSON %q: %v", res1.OutputJSON, err)
	}
	if out1["summary"] != "batch-1: 1" || out1["cached"] != false {
		t.Fatalf("unexpected run 1 output: %+v", out1)
	}

	// Verify OsTemp directory was automatically destroyed after run 1
	run1Dir := filepath.Join(tempRoot, "owner-a", "demo-app", "tsk-sync-1", "run-sync-1")
	if _, err := os.Stat(run1Dir); !os.IsNotExist(err) {
		t.Fatalf("expected temp dir %s to be cleaned up after run", run1Dir)
	}

	// Verify OsCloud file & KV persisted for owner-a/demo-app
	cloudText, err := cloudBridge.ReadText("owner-a", "demo-app", "reports/batch-1.txt")
	if err != nil || cloudText != "batch-1: 1" {
		t.Fatalf("unexpected cloud file content: %q err=%v", cloudText, err)
	}
	kvVal, found, _ := cloudBridge.GetKV("owner-a", "demo-app", "lastBatch")
	if !found || kvVal != "batch-1" {
		t.Fatalf("unexpected cloud KV: found=%v val=%q", found, kvVal)
	}

	// Run 2: SAME owner/project MUST observe cached=true from Run 1
	res2 := pe.Execute(context.Background(), ExecutionRequest{
		TaskID:        "tsk-sync-1",
		RunID:         "run-sync-2",
		OwnerID:       "owner-a",
		ProjectID:     "demo-app",
		ScriptName:    "cloudSync",
		TaskName:      "t1",
		ServerModules: serverModules,
		Permissions:   []string{"cache", "temp", "cloud.read", "cloud.write"},
		Source:        cloudSyncSource,
	}, nil)
	if res2.Status != "COMPLETED" {
		t.Fatalf("run 2 expected COMPLETED, got %s (err=%s)", res2.Status, res2.Error)
	}
	var out2 map[string]any
	if err := json.Unmarshal([]byte(res2.OutputJSON), &out2); err != nil {
		t.Fatalf("invalid output2 JSON %q: %v", res2.OutputJSON, err)
	}
	if out2["cached"] != true {
		t.Fatalf("expected cache hit across subprocess runs, got %+v", out2)
	}

	// Run 3: DIFFERENT project MUST NOT see owner-a/demo-app cache
	res3 := pe.Execute(context.Background(), ExecutionRequest{
		TaskID:        "tsk-sync-2",
		RunID:         "run-sync-3",
		OwnerID:       "owner-b",
		ProjectID:     "other-app",
		ScriptName:    "cloudSync",
		TaskName:      "t1",
		ServerModules: serverModules,
		Permissions:   []string{"cache", "temp", "cloud.read", "cloud.write"},
		Source:        cloudSyncSource,
	}, nil)
	if res3.Status != "COMPLETED" {
		t.Fatalf("run 3 expected COMPLETED, got %s (err=%s)", res3.Status, res3.Error)
	}
	var out3 map[string]any
	_ = json.Unmarshal([]byte(res3.OutputJSON), &out3)
	if out3["cached"] != false {
		t.Fatalf("expected multi-tenant cache isolation (cached=false), got %+v", out3)
	}

	// Run 4: Missing permission MUST be denied by parent RPC handler
	deniedRes := pe.Execute(context.Background(), ExecutionRequest{
		TaskID:      "tsk-deny-1",
		RunID:       "run-deny-1",
		OwnerID:     "owner-a",
		ProjectID:   "demo-app",
		ScriptName:  "denied",
		TaskName:    "t1",
		Permissions: []string{}, // no cache permission
		Source:      `OsCache.set("secret", "nope", 60)`,
	}, nil)
	if deniedRes.Status != "FAILED" || !strings.Contains(deniedRes.Error, "PERMISSION_DENIED") {
		t.Fatalf("expected FAILED PERMISSION_DENIED, got %+v", deniedRes)
	}
}
