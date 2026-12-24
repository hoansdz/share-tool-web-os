package executor

import (
	"context"
	"strings"
	"testing"
)

type fakeNotifyBridge struct {
	calls  int
	owner  string
	proj   string
	script string
	runID  string
	title  string
	body   string
	key    string
	result bool
	err    error
}

func (f *fakeNotifyBridge) Send(_ context.Context, ownerID, projectID, scriptName, runID, title, body, key string) (bool, error) {
	f.calls++
	f.owner = ownerID
	f.proj = projectID
	f.script = scriptName
	f.runID = runID
	f.title = title
	f.body = body
	f.key = key
	return f.result, f.err
}

func TestNotifyRPCPermissionDeniedWithoutNotify(t *testing.T) {
	bridge := &fakeNotifyBridge{result: true}
	services := &RuntimeServices{Notify: bridge}
	req := ExecutionRequest{
		OwnerID:     "owner-1",
		ProjectID:   "uptime-monitor",
		ScriptName:  "check",
		RunID:       "run-1",
		Permissions: []string{"network"},
	}
	resp := services.handleRPC(context.Background(), req, nil, &RPCRequest{
		ID:      "1",
		Service: "notify",
		Method:  "send",
		Args:    []string{"Down", "Site is down", "inc-1"},
	})
	if resp.OK || !strings.HasPrefix(resp.Error, "PERMISSION_DENIED:") {
		t.Fatalf("expected PERMISSION_DENIED, got %+v", resp)
	}
	if bridge.calls != 0 {
		t.Fatalf("bridge must not be called without permission")
	}
}

func TestNotifyRPCForwardsExecutionRequestIdentity(t *testing.T) {
	bridge := &fakeNotifyBridge{result: true}
	services := &RuntimeServices{Notify: bridge}
	req := ExecutionRequest{
		OwnerID:     "owner-1",
		ProjectID:   "uptime-monitor",
		ScriptName:  "check",
		RunID:       "run-42",
		Permissions: []string{"notify"},
	}
	resp := services.handleRPC(context.Background(), req, nil, &RPCRequest{
		ID:      "2",
		Service: "notify",
		Method:  "send",
		Args:    []string{"Down", "Site is down", "inc-1"},
	})
	if !resp.OK || resp.Value != "true" {
		t.Fatalf("expected ok=true value=true, got %+v", resp)
	}
	if bridge.owner != "owner-1" || bridge.proj != "uptime-monitor" || bridge.script != "check" || bridge.runID != "run-42" {
		t.Fatalf("identity mismatch: %+v", bridge)
	}
}

func TestNotifySDKRequiresExplicitImport(t *testing.T) {
	deps := AnalyzeSDKDependencies(`OsNotify.send("Hello")`, nil, nil)
	if deps.NeedNotify || deps.NotifyExplicit {
		t.Fatalf("OsNotify must require explicit @import(\"os/notify\"): %+v", deps)
	}
	deps = AnalyzeSDKDependencies(`@import("os/notify")`, nil, nil)
	if !deps.NeedNotify || !deps.NotifyExplicit {
		t.Fatalf("explicit import should enable OsNotify: %+v", deps)
	}
}
