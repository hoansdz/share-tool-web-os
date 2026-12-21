package weboscli

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestVersionWhoamiAndCompletion(t *testing.T) {
	var out, errBuf bytes.Buffer
	cfg := DefaultConfig()
	cfg.DisplayUser = "hoan"
	cfg.OutputJSON = true

	if code := Run([]string{"version"}, cfg, &out, &errBuf); code != 0 {
		t.Fatalf("expected 0, got %d", code)
	}
	var parsed map[string]string
	if err := json.Unmarshal(out.Bytes(), &parsed); err != nil || parsed["version"] != Version {
		t.Fatalf("unexpected version json: %q err=%v", out.String(), err)
	}

	out.Reset()
	if code := Run([]string{"completion", "bash"}, cfg, &out, &errBuf); code != 0 || !strings.Contains(out.String(), "complete -F") {
		t.Fatalf("unexpected bash completion: %q", out.String())
	}
}

func TestProjectCreateAndList(t *testing.T) {
	home := t.TempDir()
	cfg := DefaultConfig()
	cfg.HomeDir = home
	cfg.DisplayUser = "hoan"

	var out, errBuf bytes.Buffer
	if code := Run([]string{"project", "create", "todo"}, cfg, &out, &errBuf); code != 0 {
		t.Fatalf("project create failed (%d): %s", code, errBuf.String())
	}
	if _, err := os.Stat(filepath.Join(home, "Apps", "todo", "main.atl")); err != nil {
		t.Fatalf("expected main.atl to exist: %v", err)
	}

	out.Reset()
	if code := Run([]string{"project", "list", "--json"}, cfg, &out, &errBuf); code != 0 {
		t.Fatalf("project list failed: %s", errBuf.String())
	}
	if !strings.Contains(out.String(), `"todo"`) {
		t.Fatalf("expected todo in project list, got %s", out.String())
	}
}

func TestCompileForwardsToGateway(t *testing.T) {
	var gotPath string
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true,"errorCount":0,"warningCount":0}`))
	}))
	defer ts.Close()

	home := t.TempDir()
	proj := filepath.Join(home, "Apps", "demo")
	_ = os.MkdirAll(proj, 0o755)
	mainFile := filepath.Join(proj, "main.atl")
	_ = os.WriteFile(mainFile, []byte("class App extends Application {}"), 0o644)

	cfg := DefaultConfig()
	cfg.APIBaseURL = ts.URL
	var out, errBuf bytes.Buffer
	if code := Run([]string{"compile", mainFile, "--json"}, cfg, &out, &errBuf); code != 0 {
		t.Fatalf("compile failed (%d): %s", code, errBuf.String())
	}
	if gotPath != "/api/autolang/compile-all" {
		t.Fatalf("unexpected path: %s", gotPath)
	}
	if !strings.Contains(out.String(), `"ok":true`) {
		t.Fatalf("unexpected output: %s", out.String())
	}
}
