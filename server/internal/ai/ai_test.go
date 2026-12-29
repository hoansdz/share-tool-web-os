package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type memCounter struct {
	mu    sync.Mutex
	calls map[string]int
	err   error
}

func newMemCounter() *memCounter {
	return &memCounter{calls: map[string]int{}}
}

func (m *memCounter) ReserveAICall(_ context.Context, ownerID, day string, limit int) (int, bool, error) {
	if m.err != nil {
		return 0, false, m.err
	}
	if limit <= 0 {
		return 0, false, nil
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	k := ownerID + "|" + day
	if m.calls[k] >= limit {
		return m.calls[k], false, nil
	}
	m.calls[k]++
	return m.calls[k], true, nil
}

func (m *memCounter) AICallsUsed(_ context.Context, ownerID, day string) (int, error) {
	if m.err != nil {
		return 0, m.err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.calls[ownerID+"|"+day], nil
}

type fakeSQLErr struct{ state string }

func (e fakeSQLErr) Error() string    { return "relation missing" }
func (e fakeSQLErr) SQLState() string { return e.state }

func newTestService(url string, counter Counter, limit int) *Service {
	return &Service{
		BaseURL:        url,
		APIKey:         "test-key",
		Model:          "test-model",
		DailyLimit:     limit,
		MaxPromptChars: 100,
		MaxTokens:      500,
		Location:       time.FixedZone("Asia/Ho_Chi_Minh", 7*3600),
		Timeout:        2 * time.Second,
		Counter:        counter,
		Now:            func() time.Time { return time.Date(2026, 12, 24, 3, 0, 0, 0, time.UTC) },
	}
}

func gatewayResp(content, finish string) string {
	b, _ := json.Marshal(map[string]any{
		"choices": []map[string]any{
			{
				"finish_reason": finish,
				"message":       map[string]string{"content": content},
			},
		},
		"usage": map[string]int{"prompt_tokens": 11, "completion_tokens": 7},
	})
	return string(b)
}

func assertCode(t *testing.T, err error, code string) {
	t.Helper()
	var aiErr *Error
	if !errors.As(err, &aiErr) {
		t.Fatalf("expected *Error %s, got %T: %v", code, err, err)
	}
	if aiErr.Code != code {
		t.Fatalf("expected code %s, got %s (%s)", code, aiErr.Code, aiErr.Message)
	}
}

func TestAskSuccessAndJSONModes(t *testing.T) {
	var gotAuth string
	var gotBody map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		_ = json.NewDecoder(r.Body).Decode(&gotBody)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(gatewayResp("```json\n{\"ok\":true,\"n\":1}\n```", "stop")))
	}))
	defer srv.Close()

	svc := newTestService(srv.URL, newMemCounter(), 5)
	text, rem, err := svc.Ask(context.Background(), "owner-1", Request{
		Prompt: "xin chao",
		JSON:   true,
	})
	if err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if gotAuth != "Bearer test-key" {
		t.Fatalf("auth=%q", gotAuth)
	}
	if _, hasFormat := gotBody["response_format"]; hasFormat {
		t.Fatalf("response_format must not be sent")
	}
	if gotBody["stream"] != false {
		t.Fatalf("stream must be false")
	}
	if text != `{"ok":true,"n":1}` || rem != 4 {
		t.Fatalf("got text=%q rem=%d", text, rem)
	}
}

func TestJSONRejectsArrayAndTrailingAndTruncated(t *testing.T) {
	cases := []struct {
		name    string
		content string
		finish  string
		code    string
	}{
		{"array", "[1,2,3]", "stop", CodeBadResponse},
		{"two objects", `{"a":1} {"b":2}`, "stop", CodeBadResponse},
		{"array of objects", `[{"a":1}]`, "stop", CodeBadResponse},
		{"unfinished", `{"a":"b`, "stop", CodeBadResponse},
		{"invalid", `not json`, "stop", CodeBadResponse},
		{"empty", `   `, "stop", CodeBadResponse},
		{"truncated", `{"a":`, "length", CodeTruncated},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, _ = w.Write([]byte(gatewayResp(tc.content, tc.finish)))
			}))
			defer srv.Close()
			svc := newTestService(srv.URL, newMemCounter(), 5)
			_, _, err := svc.Ask(context.Background(), "o", Request{Prompt: "hi", JSON: true})
			assertCode(t, err, tc.code)
			if tc.content != "   " && strings.Contains(err.Error(), tc.content) {
				t.Fatalf("error leaked content: %v", err)
			}
		})
	}
}

func TestExtractJSONObjectAcceptsCommonModelHabits(t *testing.T) {
	cases := []struct{ name, in, want string }{
		{"plain", ` {"a":1} `, `{"a":1}`},
		{"fence without newline", "```json{\"a\":1}```", `{"a":1}`},
		{"sentence around", "Đây là bài học:\n```json\n{\"a\":1}\n```\nChúc bạn học tốt.", `{"a":1}`},
		{"raw line break in string", "{\"a\":\"x\ny\"}", `{"a":"x\u000ay"}`},
		{"braces and escaped quote in string", `{"a":"} \" {"}`, `{"a":"} \" {"}`},
	}
	for _, tc := range cases {
		got, err := extractJSONObject(tc.in)
		if err != nil || got != tc.want {
			t.Errorf("%s: got %q err=%v", tc.name, got, err)
		}
	}
}

func TestQuotaBeforeGatewayAndConcurrency(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hits.Add(1)
		time.Sleep(15 * time.Millisecond)
		_, _ = w.Write([]byte(gatewayResp("ok", "stop")))
	}))
	defer srv.Close()

	svc := newTestService(srv.URL, newMemCounter(), 3)
	var wg sync.WaitGroup
	var okCount, quotaCount atomic.Int32
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _, err := svc.Ask(context.Background(), "owner-c", Request{Prompt: "hi"})
			if err == nil {
				okCount.Add(1)
				return
			}
			var aiErr *Error
			if errors.As(err, &aiErr) && aiErr.Code == CodeQuotaExceeded {
				quotaCount.Add(1)
			}
		}()
	}
	wg.Wait()
	if okCount.Load() != 3 || hits.Load() != 3 || quotaCount.Load() != 7 {
		t.Fatalf("ok=%d hits=%d quota=%d", okCount.Load(), hits.Load(), quotaCount.Load())
	}
}

func TestZeroLimitAndMissingTableAndValidation(t *testing.T) {
	zero := newTestService("http://127.0.0.1:1", newMemCounter(), 0)
	_, _, err := zero.Ask(context.Background(), "o", Request{Prompt: "hi"})
	assertCode(t, err, CodeNotConfigured)

	c42 := newMemCounter()
	c42.err = fakeSQLErr{state: "42P01"}
	svc := newTestService("http://127.0.0.1:1", c42, 5)
	_, _, err = svc.Ask(context.Background(), "o", Request{Prompt: "hi"})
	assertCode(t, err, CodeUnavailable)
	if !strings.Contains(err.Error(), "006_scheduler_ai_usage.sql") {
		t.Fatalf("expected migration hint, got %v", err)
	}

	okSvc := newTestService("http://127.0.0.1:1", newMemCounter(), 5)
	_, _, err = okSvc.Ask(context.Background(), "o", Request{Prompt: "   "})
	assertCode(t, err, CodeBadRequest)
	_, _, err = okSvc.Ask(context.Background(), "o", Request{Prompt: "hi", MaxTokens: -1})
	assertCode(t, err, CodeBadRequest)
	_, _, err = okSvc.Ask(context.Background(), "o", Request{Prompt: "hi", MaxTokens: 999})
	assertCode(t, err, CodeBadRequest)
	_, _, err = okSvc.Ask(context.Background(), "o", Request{Prompt: strings.Repeat("a", 101)})
	assertCode(t, err, CodeInputTooLarge)
}

func TestRedirectRefusedAndNoPromptLeakInErrorOrLog(t *testing.T) {
	secretPrompt := "SECRET_PROMPT_XYZ_987"
	var buf bytes.Buffer
	oldOut := log.Writer()
	log.SetOutput(&buf)
	defer log.SetOutput(oldOut)

	redirSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/other", http.StatusFound)
	}))
	defer redirSrv.Close()

	svc := newTestService(redirSrv.URL, newMemCounter(), 5)
	_, _, err := svc.Ask(context.Background(), "o", Request{Prompt: secretPrompt})
	assertCode(t, err, CodeUnavailable)

	errSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte("boom " + secretPrompt))
	}))
	defer errSrv.Close()

	svc2 := newTestService(errSrv.URL, newMemCounter(), 5)
	_, _, err = svc2.Ask(context.Background(), "o", Request{Prompt: secretPrompt})
	assertCode(t, err, CodeUnavailable)
	if strings.Contains(err.Error(), secretPrompt) {
		t.Fatalf("error leaked prompt: %v", err)
	}
	if strings.Contains(buf.String(), secretPrompt) {
		t.Fatalf("log leaked prompt: %s", buf.String())
	}
}

func TestTimeoutAndCancellation(t *testing.T) {
	slowSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-time.After(500 * time.Millisecond):
			_, _ = w.Write([]byte(gatewayResp("late", "stop")))
		case <-r.Context().Done():
		}
	}))
	defer slowSrv.Close()

	svc := newTestService(slowSrv.URL, newMemCounter(), 5)
	svc.Timeout = 40 * time.Millisecond
	_, _, err := svc.Ask(context.Background(), "o", Request{Prompt: "hi"})
	assertCode(t, err, CodeTimeout)

	text, _, err := svc.Ask(context.Background(), "o", Request{Prompt: "hi", Timeout: 5 * time.Second})
	if err != nil || text != "late" {
		t.Fatalf("request timeout should override the service timeout: text=%q err=%v", text, err)
	}

	svc.Timeout = 5 * time.Second
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(30 * time.Millisecond)
		cancel()
	}()
	_, _, err = svc.Ask(ctx, "o", Request{Prompt: "hi"})
	assertCode(t, err, CodeUnavailable)
}

func TestFakeValidationAndResponse(t *testing.T) {
	f := Fake{
		MaxPromptChars: 20,
		MaxTokens:      100,
		JSON: func(script string) string {
			if script == "s1" {
				return `{"fixture":true}`
			}
			return ""
		},
	}
	got, err := f.Ask("s1", Request{Prompt: "hi"})
	if err != nil || got != DefaultFakeText {
		t.Fatalf("got=%q err=%v", got, err)
	}
	gotJSON, err := f.Ask("s1", Request{Prompt: "hi", JSON: true})
	if err != nil || gotJSON != `{"fixture":true}` {
		t.Fatalf("gotJSON=%q err=%v", gotJSON, err)
	}
	emptyJSON, err := f.Ask("s2", Request{Prompt: "hi", JSON: true})
	if err != nil || emptyJSON != "{}" {
		t.Fatalf("emptyJSON=%q err=%v", emptyJSON, err)
	}
	if f.Remaining() != 50 {
		t.Fatalf("remaining=%d", f.Remaining())
	}
	_, err = f.Ask("s1", Request{Prompt: ""})
	assertCode(t, err, CodeBadRequest)
}
