//go:build cgo

package executor

import (
	"context"
	"errors"
	"strings"
	"testing"

	"webos-autolang-scheduler/internal/tempfs"
)

type stubAIBridge struct {
	err error
}

func (s stubAIBridge) Ask(_ context.Context, _, _, _, _ string, _ int, _, _ bool) (string, error) {
	if s.err != nil {
		return "", s.err
	}
	return "ok", nil
}

func (s stubAIBridge) Remaining(_ context.Context, _ string) (int, error) {
	if s.err != nil {
		return 0, s.err
	}
	return 10, nil
}

func TestOsAiPermissionAndCatchableException(t *testing.T) {
	services := &RuntimeServices{AI: stubAIBridge{}}
	resp := services.handleRPC(context.Background(), ExecutionRequest{
		ScriptName:  "s",
		Permissions: nil,
	}, (*tempfs.RunSpace)(nil), &RPCRequest{ID: "1", Service: "ai", Method: "ask", Args: []string{"hi", "", "0"}})
	if resp.OK || !strings.HasPrefix(resp.Error, "PERMISSION_DENIED:") {
		t.Fatalf("expected PERMISSION_DENIED, got %+v", resp)
	}

	// Caught with try/catch
	caughtSrc := `
@import("os/ai")
var got = ""
try {
    OsAi.ask("hello")
} catch (e) {
    got = e.message
}
setOutput("{\"err\":" + __task_json_quote(got) + "}")
`
	res := ExecuteScriptWithRPC(ExecutionRequest{
		TaskID:         "t1",
		RunID:          "r1",
		ScriptName:     "s",
		TaskName:       "tn",
		Source:         caughtSrc,
		TimeoutSeconds: 10,
	}, nil, func(service, method string, args ...string) (string, error) {
		return "", errors.New("AI_QUOTA_EXCEEDED: Het luot")
	})
	if res.Status != "COMPLETED" || !strings.Contains(res.OutputJSON, "AI_QUOTA_EXCEEDED") {
		t.Fatalf("expected caught exception in output, status=%s err=%s out=%s", res.Status, res.Error, res.OutputJSON)
	}

	// Uncaught ends FAILED with message kept
	uncaughtSrc := `
@import("os/ai")
OsAi.ask("hello")
`
	res2 := ExecuteScriptWithRPC(ExecutionRequest{
		TaskID:         "t2",
		RunID:          "r2",
		ScriptName:     "s",
		TaskName:       "tn",
		Source:         uncaughtSrc,
		TimeoutSeconds: 10,
	}, nil, func(service, method string, args ...string) (string, error) {
		return "", errors.New("AI_NOT_CONFIGURED: Chua cau hinh")
	})
	if res2.Status != "FAILED" || !strings.Contains(res2.Error, "AI_NOT_CONFIGURED") {
		t.Fatalf("expected FAILED with AI_NOT_CONFIGURED, status=%s err=%s", res2.Status, res2.Error)
	}
}
