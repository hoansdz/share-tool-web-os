package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"webos-autolang-scheduler/internal/ai"
	"webos-autolang-scheduler/internal/store"
)

func TestAIEndpointsAuthAndStatusMapping(t *testing.T) {
	gw := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"finish_reason":"stop","message":{"content":"xin chao"}}],"usage":{"prompt_tokens":1,"completion_tokens":2}}`))
	}))
	defer gw.Close()

	st := store.NewMemoryStore()
	srv := NewServer(st, map[string]string{"tok-a": "owner-a"})
	srv.AI = &ai.Service{
		BaseURL:        gw.URL,
		APIKey:         "k",
		Model:          "m",
		DailyLimit:     2,
		MaxPromptChars: 1000,
		MaxTokens:      500,
		Counter:        st,
	}

	if r := doReq(srv, http.MethodPost, "/v1/ai/ask", "", map[string]any{"prompt": "hi"}); r.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on ask without token, got %d", r.Code)
	}
	if r := doReq(srv, http.MethodGet, "/v1/ai/usage", "", nil); r.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on usage without token, got %d", r.Code)
	}

	r := doReq(srv, http.MethodGet, "/v1/ai/usage", "tok-a", nil)
	if r.Code != http.StatusOK {
		t.Fatalf("usage status=%d body=%s", r.Code, r.Body.String())
	}
	var usage ai.Usage
	_ = json.Unmarshal(r.Body.Bytes(), &usage)
	if !usage.Configured || usage.Limit != 2 || usage.Remaining != 2 {
		t.Fatalf("unexpected usage: %+v", usage)
	}

	r = doReq(srv, http.MethodPost, "/v1/ai/ask", "tok-a", map[string]any{"prompt": "hi"})
	if r.Code != http.StatusOK {
		t.Fatalf("ask status=%d body=%s", r.Code, r.Body.String())
	}
	var askResp struct {
		Text      string `json:"text"`
		Remaining int    `json:"remaining"`
	}
	_ = json.Unmarshal(r.Body.Bytes(), &askResp)
	if askResp.Text != "xin chao" || askResp.Remaining != 1 {
		t.Fatalf("unexpected askResp: %+v", askResp)
	}

	if r = doReq(srv, http.MethodPost, "/v1/ai/ask", "tok-a", map[string]any{"prompt": ""}); r.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", r.Code)
	}
	if r = doReq(srv, http.MethodPost, "/v1/ai/ask", "tok-a", map[string]any{"prompt": strings.Repeat("x", 1001)}); r.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413, got %d", r.Code)
	}
	// Body > 256 KB
	if r = doReq(srv, http.MethodPost, "/v1/ai/ask", "tok-a", map[string]any{"prompt": strings.Repeat("a", 260*1024)}); r.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("expected 413 on oversized body, got %d", r.Code)
	}
	// Second call ok, third hits quota (429)
	if r = doReq(srv, http.MethodPost, "/v1/ai/ask", "tok-a", map[string]any{"prompt": "hi2"}); r.Code != http.StatusOK {
		t.Fatalf("expected 200 on second call, got %d", r.Code)
	}
	if r = doReq(srv, http.MethodPost, "/v1/ai/ask", "tok-a", map[string]any{"prompt": "hi3"}); r.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 on quota exceeded, got %d", r.Code)
	}
}
