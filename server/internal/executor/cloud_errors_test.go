//go:build cgo

package executor

import (
	"context"
	"errors"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

type brokenCloudBridge struct{ *memoryCloudBridge }

func (brokenCloudBridge) Exists(_, _, _ string) (bool, error) {
	return false, errors.New("STORAGE_UNAVAILABLE: Supabase Storage HTTP 503")
}

func TestCloudErrorStopsScriptInsteadOfLookingLikeMissingFile(t *testing.T) {
	binPath := filepath.Join(t.TempDir(), "autolang-executor.exe")
	if out, err := exec.Command("go", "build", "-o", binPath, "../../cmd/executor").CombinedOutput(); err != nil {
		t.Fatalf("failed to build autolang-executor binary: %v\n%s", err, string(out))
	}
	notify := &fakeNotifyBridge{result: true}
	pe := NewProcessExecutor(binPath)
	pe.Services = &RuntimeServices{Cloud: brokenCloudBridge{newMemoryCloudBridge()}, Notify: notify}
	run := func(source string) ExecutionResult {
		return pe.Execute(context.Background(), ExecutionRequest{
			TaskID: "t", RunID: "r", OwnerID: "o", ProjectID: "p", ScriptName: "s", TaskName: "daily",
			Permissions: []string{"cloud.read", "notify"},
			Source:      source,
		}, nil)
	}

	res := run(`
@import("os/cloud")
@import("os/notify")
if (!OsCloud.exists("entries/a.json")) {
    OsNotify.send("Missing", "", "k")
}
`)
	if res.Status != "FAILED" || !strings.Contains(res.Error, "STORAGE_UNAVAILABLE") {
		t.Fatalf("expected a storage failure, got %s (err=%s)", res.Status, res.Error)
	}
	if notify.calls != 0 {
		t.Fatalf("script must stop before sending, got %d notifications", notify.calls)
	}

	res = run(`
@import("os/cloud")
try {
    OsCloud.exists("entries/a.json")
} catch (e) {
    setOutput("{\"caught\":true}")
}
`)
	if res.Status != "COMPLETED" || !strings.Contains(res.OutputJSON, "caught") {
		t.Fatalf("script should be able to catch the error, got %s (err=%s)", res.Status, res.Error)
	}
}
