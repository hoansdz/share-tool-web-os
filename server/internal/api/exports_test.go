package api

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"webos-autolang-scheduler/internal/scheduler"
	"webos-autolang-scheduler/internal/store"
)

func exportManifest(limit int) map[string]any {
	return map[string]any{
		"version": 1, "export": map[string]any{"rateLimitPerMinute": limit},
		"input": map[string]any{
			"type": "object", "required": []any{"player"},
			"properties": map[string]any{"player": map[string]any{"type": "string"}},
		},
	}
}

func deployGame(t *testing.T, srv *Server, manifest map[string]any) int {
	t.Helper()
	return doReq(srv, http.MethodPost, "/v1/deployments", "tok", map[string]any{
		"projectId": "game",
		"schedules": []any{map[string]any{"name": "save", "source": "setOutput(1)", "manifest": manifest}},
	}).Code
}

func changeExport(t *testing.T, srv *Server, action string) exportView {
	t.Helper()
	r := doReq(srv, http.MethodPost, "/v1/exports/"+action, "tok", map[string]any{"projectId": "game", "schedule": "save"})
	var v exportView
	if r.Code != http.StatusOK || json.Unmarshal(r.Body.Bytes(), &v) != nil {
		t.Fatalf("%s: %d %s", action, r.Code, r.Body.String())
	}
	return v
}

func newExportServer(t *testing.T, limit int) (*Server, *store.MemoryStore, exportView, string) {
	t.Helper()
	t.Setenv("SCHEDULER_PUBLIC_URL", "https://api.example/")
	st := store.NewMemoryStore()
	srv := NewServer(st, map[string]string{"tok": "owner"})
	srv.EnableExports(st, 1)
	if code := deployGame(t, srv, exportManifest(limit)); code >= 300 {
		t.Fatalf("deploy=%d", code)
	}
	v := changeExport(t, srv, "enable")
	path, ok := strings.CutPrefix(v.URL, "https://api.example")
	if !ok || !strings.HasPrefix(path, publicPathPrefix) {
		t.Fatalf("url=%q", v.URL)
	}
	return srv, st, v, path
}

// runWorker finishes queued runs until the test ends.
func runWorker(t *testing.T, st *store.MemoryStore, finish func(job *store.ClaimedJob)) {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		for ctx.Err() == nil {
			if job := st.ClaimNextQueuedRun("w", time.Minute); job != nil {
				finish(job)
			}
			time.Sleep(5 * time.Millisecond)
		}
	}()
	t.Cleanup(func() { cancel(); <-done })
}

func wantCode(t *testing.T, srv *Server, path, key string, body any, status int, code string) {
	t.Helper()
	r := doReq(srv, http.MethodPost, path, key, body)
	if r.Code != status || !strings.Contains(r.Body.String(), `"code":"`+code+`"`) {
		t.Fatalf("want %d %s, got %d %s", status, code, r.Code, r.Body.String())
	}
	if r.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatal("browser games cannot read the answer")
	}
	if (status == http.StatusTooManyRequests || code == "BUSY") && r.Header().Get("Retry-After") == "" {
		t.Fatal("missing Retry-After")
	}
}

func TestPublicCallRunsTheSchedule(t *testing.T) {
	srv, st, v, path := newExportServer(t, 30)
	runWorker(t, st, func(job *store.ClaimedJob) {
		_, _ = st.CompleteRunByWorker(job.Run.ID, "w", map[string]any{"saved": job.Task.Input["player"]}, time.Now().UTC())
	})
	r := doReq(srv, http.MethodPost, path, v.Key, map[string]any{"player": "p1"})
	if r.Code != http.StatusOK || strings.TrimSpace(r.Body.String()) != `{"output":{"saved":"p1"}}` {
		t.Fatalf("%d %s", r.Code, r.Body.String())
	}
	if tasks := doReq(srv, http.MethodGet, "/v1/tasks?projectId=game", "tok", nil); strings.Contains(tasks.Body.String(), store.ExportTaskPrefix) {
		t.Fatalf("finished call left a task: %s", tasks.Body.String())
	}
	list := doReq(srv, http.MethodGet, "/v1/exports", "tok", nil).Body.String()
	if !strings.Contains(list, `"callCount":1`) || !strings.Contains(list, `"errorCount":0`) || strings.Contains(list, "owner") {
		t.Fatalf("list=%s", list)
	}
}

func TestPublicCallRejectsBadRequests(t *testing.T) {
	srv, _, v, path := newExportServer(t, 3)
	ok := map[string]any{"player": "p1"}
	wantCode(t, srv, path, "", ok, 401, "INVALID_KEY")
	wantCode(t, srv, path, "tok", ok, 401, "INVALID_KEY")
	wantCode(t, srv, publicPathPrefix+"nope", v.Key, ok, 401, "INVALID_KEY")

	// Wrong keys above did not use up the three calls.
	wantCode(t, srv, path, v.Key, nil, 400, "INVALID_INPUT")
	wantCode(t, srv, path, v.Key, []int{1}, 400, "INVALID_INPUT")
	wantCode(t, srv, path, v.Key, map[string]any{"player": strings.Repeat("a", maxPublicCallBodyBytes)}, 413, "TOO_LARGE")
	wantCode(t, srv, path, v.Key, ok, 429, "RATE_LIMITED")

	old := v.Key
	v = changeExport(t, srv, "rotate")
	wantCode(t, srv, path, old, ok, 401, "INVALID_KEY")
	changeExport(t, srv, "disable")
	wantCode(t, srv, path, v.Key, ok, 403, "API_OFF")
}

// slowDeleteStore holds back the clean-up of finished calls until it is released.
type slowDeleteStore struct {
	*store.MemoryStore
	release chan struct{}
}

func (s *slowDeleteStore) DeleteTask(ownerID, taskID string) bool {
	<-s.release
	return s.MemoryStore.DeleteTask(ownerID, taskID)
}

func TestPublicCallAnswersBeforeCleaningUp(t *testing.T) {
	srv, st, v, path := newExportServer(t, 30)
	slow := &slowDeleteStore{MemoryStore: st, release: make(chan struct{})}
	srv.Store = slow
	srv.Dispatcher = scheduler.NewDispatcher()
	queued := make(chan struct{}, 1)
	srv.WakeWorkers = func() { queued <- struct{}{} }
	go func() {
		<-queued
		job := st.ClaimNextQueuedRun("w", time.Minute)
		_, _ = st.CompleteRunByWorker(job.Run.ID, "w", map[string]any{"saved": true}, time.Now().UTC())
		srv.Dispatcher.Publish(scheduler.Event{Type: "output", OwnerID: "owner", RunID: job.Run.ID})
	}()

	web := httptest.NewServer(srv)
	defer web.Close()
	released := false
	defer func() {
		if !released {
			close(slow.release)
		}
	}()
	req, _ := http.NewRequest(http.MethodPost, web.URL+path, strings.NewReader(`{"player":"p1"}`))
	req.Header.Set("Authorization", "Bearer "+v.Key)
	req.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 5 * time.Second}
	res, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(res.Body)
	_ = res.Body.Close()
	if err != nil || res.StatusCode != http.StatusOK || string(body) != `{"output":{"saved":true}}` {
		t.Fatalf("%d %s %v", res.StatusCode, body, err)
	}
	close(slow.release)
	released = true
	web.Close() // waits for the handler, clean-up included
	if tasks := doReq(srv, http.MethodGet, "/v1/tasks?projectId=game", "tok", nil); strings.Contains(tasks.Body.String(), store.ExportTaskPrefix) {
		t.Fatalf("finished call left a task: %s", tasks.Body.String())
	}
	if list := doReq(srv, http.MethodGet, "/v1/exports", "tok", nil).Body.String(); !strings.Contains(list, `"callCount":1`) {
		t.Fatalf("list=%s", list)
	}
}

func TestPublicCallHidesFailuresFromCallers(t *testing.T) {
	srv, st, v, path := newExportServer(t, 30)
	runWorker(t, st, func(job *store.ClaimedJob) {
		_ = st.FailRunByWorker(job.Run.ID, "w", store.StatusFailed, "secret detail", time.Now().UTC())
	})
	r := doReq(srv, http.MethodPost, path, v.Key, map[string]any{"player": "p1"})
	if r.Code != http.StatusUnprocessableEntity || strings.Contains(r.Body.String(), "secret") {
		t.Fatalf("%d %s", r.Code, r.Body.String())
	}
	if list := doReq(srv, http.MethodGet, "/v1/exports", "tok", nil).Body.String(); !strings.Contains(list, "secret detail") {
		t.Fatalf("owner cannot see the error: %s", list)
	}
}

func TestPublicCallTimesOutAndReportsBusy(t *testing.T) {
	srv, st, v, path := newExportServer(t, 30)
	srv.exports.callTimeout = 50 * time.Millisecond
	srv.exports.slotWait = 20 * time.Millisecond
	ok := map[string]any{"player": "p1"}
	wantCode(t, srv, path, v.Key, ok, 504, "TIMEOUT")
	if job := st.ClaimNextQueuedRun("w", time.Minute); job != nil {
		t.Fatalf("timed-out call still runs: %+v", job.Run)
	}
	srv.exports.slots <- struct{}{}
	wantCode(t, srv, path, v.Key, ok, 503, "BUSY")
}

func TestDeploymentRejectsUnusableExport(t *testing.T) {
	srv, _, _, _ := newExportServer(t, 30)
	if code := deployGame(t, srv, exportManifest(121)); code != http.StatusUnprocessableEntity {
		t.Fatalf("limit: %d", code)
	}
	m := exportManifest(30)
	m["result"] = map[string]any{"enabled": false}
	if code := deployGame(t, srv, m); code != http.StatusUnprocessableEntity {
		t.Fatalf("result: %d", code)
	}
}

func TestExportsUnavailableWithoutStore(t *testing.T) {
	srv := NewServer(store.NewMemoryStore(), map[string]string{"tok": "owner"})
	if r := doReq(srv, http.MethodGet, "/v1/exports", "tok", nil); r.Code != http.StatusServiceUnavailable {
		t.Fatal(r.Code)
	}
	wantCode(t, srv, publicPathPrefix+"x", "k", nil, 503, "UNAVAILABLE")
}

func TestMinuteLimiterStartsOverEachMinute(t *testing.T) {
	var l minuteLimiter
	now := time.Now()
	if ok, _ := l.allow("a", 1, now); !ok {
		t.Fatal("first call refused")
	}
	if ok, wait := l.allow("a", 1, now.Add(20*time.Second)); ok || wait != 40*time.Second {
		t.Fatalf("ok=%v wait=%v", ok, wait)
	}
	if ok, _ := l.allow("b", 1, now); !ok {
		t.Fatal("links share a limit")
	}
	if ok, _ := l.allow("a", 1, now.Add(time.Minute)); !ok {
		t.Fatal("limit did not reset")
	}
}
