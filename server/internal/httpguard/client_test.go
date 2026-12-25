package httpguard

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestBlocksRestrictedDestinations(t *testing.T) {
	c := NewClient()
	cases := []string{
		"http://localhost:8080/health",
		"http://127.0.0.1/health",
		"http://10.0.0.1/health",
		"http://172.16.0.5/health",
		"http://192.168.1.1/health",
		"http://169.254.169.254/latest/meta-data/",
		"http://[::1]/health",
		"file:///etc/passwd",
		"ftp://example.com/file",
		"https://user:pass@example.com/health",
	}
	for _, target := range cases {
		res := c.Do(context.Background(), Options{Method: "GET", URL: target, TimeoutSeconds: 3})
		if res.OK {
			t.Fatalf("expected blocked URL %s to fail", target)
		}
		if res.ErrorType != "RESTRICTED_DESTINATION" && res.ErrorType != "INVALID_URL" {
			t.Fatalf("expected policy error for %s, got %s (%s)", target, res.ErrorType, res.Error)
		}
	}
}

func TestGuardedRequestControlledFixture(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ok":
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"status":"ok"}`))
		case "/fail":
			w.WriteHeader(http.StatusInternalServerError)
		case "/slow":
			time.Sleep(250 * time.Millisecond)
			w.WriteHeader(http.StatusOK)
		case "/timeout":
			time.Sleep(1500 * time.Millisecond)
			w.WriteHeader(http.StatusOK)
		case "/redirect":
			http.Redirect(w, r, "/ok", http.StatusFound)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ts.Close()

	c := NewClient()
	c.AllowPrivateHosts = true

	// GET 200
	okRes := c.Do(context.Background(), Options{Method: "GET", URL: ts.URL + "/ok", TimeoutSeconds: 5})
	if !okRes.OK || okRes.StatusCode != 200 {
		t.Fatalf("expected 200 OK, got %+v", okRes)
	}

	// HEAD 200
	headRes := c.Do(context.Background(), Options{Method: "HEAD", URL: ts.URL + "/ok", TimeoutSeconds: 5})
	if !headRes.OK || headRes.StatusCode != 200 {
		t.Fatalf("expected HEAD 200 OK, got %+v", headRes)
	}

	// GET 500
	failRes := c.Do(context.Background(), Options{Method: "GET", URL: ts.URL + "/fail", TimeoutSeconds: 5})
	if failRes.OK || failRes.StatusCode != 500 {
		t.Fatalf("expected 500, got %+v", failRes)
	}

	// Slow response duration measured on server
	slowRes := c.Do(context.Background(), Options{Method: "GET", URL: ts.URL + "/slow", TimeoutSeconds: 5})
	if !slowRes.OK || slowRes.DurationMs < 200 {
		t.Fatalf("expected slow 200 with duration >= 200ms, got %+v", slowRes)
	}

	// Timeout
	timeoutRes := c.Do(context.Background(), Options{Method: "GET", URL: ts.URL + "/timeout", TimeoutSeconds: 1})
	if timeoutRes.OK || timeoutRes.ErrorType != "TIMEOUT" {
		t.Fatalf("expected TIMEOUT, got %+v", timeoutRes)
	}

	// Redirect disabled by default
	redirRes := c.Do(context.Background(), Options{Method: "GET", URL: ts.URL + "/redirect", TimeoutSeconds: 5, FollowRedirects: false})
	if redirRes.StatusCode != 302 {
		t.Fatalf("expected 302 without following redirects, got %+v", redirRes)
	}
}

func TestIncludeBodyReturnsBoundedText(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/image" {
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte("PNG"))
			return
		}
		w.Header().Set("Content-Type", "application/rss+xml; charset=utf-8")
		_, _ = w.Write([]byte("bài học"))
	}))
	defer ts.Close()
	c := NewClient()
	c.AllowPrivateHosts = true
	get := func(path string, max int64, body bool) Response {
		return c.Do(context.Background(), Options{Method: "GET", URL: ts.URL + path, TimeoutSeconds: 5, MaxBytes: max, IncludeBody: body})
	}

	if r := get("/feed", 1024, true); !r.OK || r.Body != "bài học" || r.Truncated {
		t.Fatalf("expected full text body, got %+v", r)
	}
	// Exactly the limit is complete, not truncated.
	if r := get("/feed", int64(len("bài học")), true); r.Body != "bài học" || r.Truncated {
		t.Fatalf("expected complete body at the limit, got %+v", r)
	}
	// Cutting inside "à" must not leave a broken character.
	if r := get("/feed", 2, true); r.Body != "b" || !r.Truncated {
		t.Fatalf("expected a valid truncated body, got %+v", r)
	}
	if r := get("/image", 1024, true); r.OK || r.Body != "" || r.ErrorType != "UNSUPPORTED_CONTENT" {
		t.Fatalf("expected binary content refused, got %+v", r)
	}
	if r := get("/feed", 1024, false); r.Body != "" {
		t.Fatalf("expected no body unless asked, got %+v", r)
	}
}
