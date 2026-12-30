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

func TestPublishDryRunAndAppPublish(t *testing.T) {
	var gotMethod, gotPath, gotAuth string
	var gotBody map[string]any
	statusCode := http.StatusOK
	respBody := `{"ok":true,"dryRun":true}`

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotMethod = r.Method
		gotPath = r.URL.Path
		gotAuth = r.Header.Get("Authorization")
		gotBody = nil
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
		w.WriteHeader(statusCode)
		_, _ = w.Write([]byte(respBody))
	}))
	defer ts.Close()

	cfg := DefaultConfig()
	cfg.APIBaseURL = ts.URL
	cfg.SessionToken = "test-token"

	var out, errBuf bytes.Buffer
	if code := Run([]string{"publish", "Apps/demo", "--dry-run", "--json"}, cfg, &out, &errBuf); code != 0 {
		t.Fatalf("expected exit 0, got %d (stderr=%s)", code, errBuf.String())
	}
	if gotMethod != http.MethodPost || gotPath != "/api/apps/publish" {
		t.Fatalf("unexpected request: %s %s", gotMethod, gotPath)
	}
	if gotAuth != "Bearer test-token" {
		t.Fatalf("expected Bearer auth header, got %q", gotAuth)
	}
	if len(gotBody) != 2 || gotBody["path"] != "Apps/demo" || gotBody["dryRun"] != true {
		t.Fatalf("unexpected publish payload: %#v", gotBody)
	}

	out.Reset()
	errBuf.Reset()
	statusCode = http.StatusUnprocessableEntity
	respBody = `{"ok":false,"error":"build failed"}`
	if code := Run([]string{"app", "publish", "Apps/demo"}, cfg, &out, &errBuf); code == 0 {
		t.Fatalf("expected non-zero exit code on 422, got 0")
	}
	if gotMethod != http.MethodPost || gotPath != "/api/apps/publish" {
		t.Fatalf("unexpected request: %s %s", gotMethod, gotPath)
	}
	if len(gotBody) != 2 || gotBody["path"] != "Apps/demo" || gotBody["dryRun"] != false {
		t.Fatalf("unexpected app publish payload: %#v", gotBody)
	}
}
