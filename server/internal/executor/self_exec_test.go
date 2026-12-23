//go:build cgo

package executor

import (
	"context"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

// Hosts such as Render build only `app` with this exact command, so it must run scripts by itself.
func TestServerBinaryRunsScriptsWithoutSeparateExecutor(t *testing.T) {
	bin := filepath.Join(t.TempDir(), "app.exe")
	build := exec.Command("go", "build", "-tags", "netgo", "-ldflags", "-s -w", "-o", bin, "../..")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build app: %v\n%s", err, out)
	}
	p := &ProcessExecutor{BinaryPath: bin, Args: []string{SubprocessArg}}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	res := p.Execute(ctx, ExecutionRequest{TaskID: "t", RunID: "r", ScriptName: "s", Source: `setOutput("{}")`, TimeoutSeconds: 20}, func(StreamEvent) {})
	if res.Status != "COMPLETED" {
		t.Fatalf("result=%+v", res)
	}
}

func TestResolveCommandFallsBackToThisBinary(t *testing.T) {
	path, args, err := ResolveCommand(filepath.Join(t.TempDir(), "missing"))
	if err != nil || !filepath.IsAbs(path) || len(args) != 1 || args[0] != SubprocessArg {
		t.Fatalf("path=%q args=%v err=%v", path, args, err)
	}
}
