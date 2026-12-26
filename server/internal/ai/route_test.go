package ai

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func gateway(t *testing.T, hits *atomic.Int32, status int, content string, delay time.Duration) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		select {
		case <-time.After(delay):
		case <-r.Context().Done():
			return
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(gatewayResp(content, "stop")))
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

func routedService(counter Counter, freeURL, mainURL string) *Service {
	s := newTestService("", counter, 5)
	s.Providers = []Provider{
		{Name: "free", BaseURL: freeURL, APIKey: "k1", Model: "m1"},
		{Name: MainProvider, BaseURL: mainURL, APIKey: "k2", Model: "m2", Private: true},
	}
	return s
}

func TestPrivateRequestNeverReachesPublicOnlyGateway(t *testing.T) {
	var free, main atomic.Int32
	s := routedService(newMemCounter(), gateway(t, &free, 200, "free", 0), gateway(t, &main, 500, "x", 0))
	if _, _, err := s.Ask(context.Background(), "o", Request{Prompt: "diary"}); err == nil {
		t.Fatal("want the main gateway error")
	}
	if free.Load() != 0 || main.Load() != 1 {
		t.Fatalf("free=%d main=%d", free.Load(), main.Load())
	}
	s.Providers = s.Providers[:1]
	_, _, err := s.Ask(context.Background(), "o", Request{Prompt: "diary"})
	if err == nil || !strings.HasPrefix(err.Error(), CodeNotConfigured) || free.Load() != 0 {
		t.Fatalf("err=%v free=%d", err, free.Load())
	}
}

func TestPublicRequestFallsBackAndCountsOnce(t *testing.T) {
	for name, tc := range map[string]struct {
		status  int
		content string
		delay   time.Duration
	}{
		"rate limited": {429, "x", 0},
		"server error": {500, "x", 0},
		"bad json":     {200, "not json", 0},
		"slow":         {200, "{}", 3 * time.Second},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			var free, main atomic.Int32
			s := routedService(newMemCounter(), gateway(t, &free, tc.status, tc.content, tc.delay), gateway(t, &main, 200, `{"ok":true}`, 0))
			text, remaining, err := s.Ask(context.Background(), "o", Request{Prompt: "p", JSON: true, Public: true})
			if err != nil || text != `{"ok":true}` || remaining != 4 {
				t.Fatalf("text=%q remaining=%d err=%v", text, remaining, err)
			}
			if free.Load() != 1 || main.Load() != 1 {
				t.Fatalf("free=%d main=%d", free.Load(), main.Load())
			}
		})
	}
}

func TestRateLimitedGatewayRestsThenReturns(t *testing.T) {
	var free, main atomic.Int32
	s := routedService(newMemCounter(), gateway(t, &free, 429, "x", 0), gateway(t, &main, 200, "main", 0))
	now := s.now()
	s.Now = func() time.Time { return now }
	ask := func() {
		if _, _, err := s.Ask(context.Background(), "o", Request{Prompt: "p", Public: true}); err != nil {
			t.Fatal(err)
		}
	}
	ask()
	ask()
	if free.Load() != 1 || main.Load() != 2 {
		t.Fatalf("resting gateway was called: free=%d main=%d", free.Load(), main.Load())
	}
	now = now.Add(rateLimitCooldown + time.Second)
	ask()
	if free.Load() != 2 {
		t.Fatalf("free=%d", free.Load())
	}
}

func TestProvidersFromEnv(t *testing.T) {
	t.Setenv("AI_API_KEY", "main-key")
	t.Setenv("AI_MODEL", "main-model")
	t.Setenv("AI_PROVIDERS", "")
	t.Setenv("AI_GEMINI_API_KEY", "")
	if got := strings.Join(FromEnv(newMemCounter()).ProviderNames(), ","); got != "main" {
		t.Fatalf("no extra key: %s", got)
	}
	t.Setenv("AI_GEMINI_API_KEY", "g")
	s := FromEnv(newMemCounter())
	if got := strings.Join(s.ProviderNames(), ","); got != "gemini (public only),main" {
		t.Fatalf("gemini default: %s", got)
	}
	if g := s.Providers[0]; g.BaseURL != geminiBaseURL || g.Model != geminiModel || g.ReasoningEffort != "low" {
		t.Fatalf("gemini preset: %+v", g)
	}
	t.Setenv("AI_PROVIDERS", "my-gw, gemini")
	t.Setenv("AI_MY_GW_BASE_URL", "https://example.com/v1")
	t.Setenv("AI_MY_GW_API_KEY", "k")
	t.Setenv("AI_MY_GW_MODEL", "m")
	t.Setenv("AI_MY_GW_PRIVATE", "true")
	if got := strings.Join(FromEnv(newMemCounter()).ProviderNames(), ","); got != "my-gw,gemini (public only),main" {
		t.Fatalf("custom order: %s", got)
	}
}

func TestReasoningEffortOnlySentWhenSet(t *testing.T) {
	plain, _ := json.Marshal(chatRequest{Model: "m"})
	set, _ := json.Marshal(chatRequest{Model: "m", ReasoningEffort: "low"})
	if strings.Contains(string(plain), "reasoning_effort") || !strings.Contains(string(set), `"reasoning_effort":"low"`) {
		t.Fatalf("%s %s", plain, set)
	}
}
