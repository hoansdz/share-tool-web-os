package terminal

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestAuthSignVerifyAndOrigin(t *testing.T) {
	auth := NewAuthenticator("test-secret-123", "http://localhost:3000")
	tok, err := auth.SignToken(Claims{UserID: "usr_1", DisplayUser: "Hoan"})
	if err != nil {
		t.Fatalf("SignToken failed: %v", err)
	}
	claims, err := auth.VerifyToken(tok)
	if err != nil {
		t.Fatalf("VerifyToken failed: %v", err)
	}
	if claims.UserID != "usr_1" {
		t.Fatalf("unexpected sub: %s", claims.UserID)
	}
	if _, err := auth.VerifyToken(tok + "tampered"); err == nil {
		t.Fatal("expected tampered token to be rejected")
	}

	expired, _ := auth.SignToken(Claims{UserID: "usr_1", Exp: time.Now().Add(-10 * time.Second).Unix()})
	if _, err := auth.VerifyToken(expired); err == nil {
		t.Fatal("expected expired token to be rejected")
	}

	reqOK := httptest.NewRequest(http.MethodGet, "/v1/terminal/sessions", nil)
	reqOK.Header.Set("Origin", "http://localhost:3000")
	if err := auth.CheckOrigin(reqOK); err != nil {
		t.Fatalf("expected allowed origin, got %v", err)
	}

	reqBad := httptest.NewRequest(http.MethodGet, "/v1/terminal/sessions", nil)
	reqBad.Header.Set("Origin", "https://evil.example")
	if err := auth.CheckOrigin(reqBad); err == nil {
		t.Fatal("expected disallowed origin to fail")
	}
}

func TestSessionLifecycleAndOwnership(t *testing.T) {
	auth := NewAuthenticator("secret", "*")
	mgr := NewSessionManager(2, 50*time.Millisecond)
	svc := NewService(auth, mgr, nil)

	tokA, _ := auth.SignToken(Claims{UserID: OwnerID, DisplayUser: "Hoan"})
	tokB, _ := auth.SignToken(Claims{UserID: "user-b", DisplayUser: "Bob"})

	create := func(tok string, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/v1/terminal/sessions", bytes.NewBufferString(body))
		req.Header.Set("Authorization", "Bearer "+tok)
		rec := httptest.NewRecorder()
		svc.ServeHTTP(rec, req)
		return rec
	}

	rec1 := create(tokA, `{"title":"Tab 1","cwd":"/home/webos/Apps"}`)
	if rec := create(tokB, `{}`); rec.Code != http.StatusForbidden {
		t.Fatalf("non-owner create: %d", rec.Code)
	}
	for _, path := range []string{"/v1/terminal/workspace/scan", "/v1/terminal/sessions/test/ws"} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("Authorization", "Bearer "+tokB)
		rec := httptest.NewRecorder()
		svc.ServeHTTP(rec, req)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("%s: %d", path, rec.Code)
		}
	}
	if rec1.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", rec1.Code, rec1.Body.String())
	}
	var s1 SessionSnapshot
	_ = json.Unmarshal(rec1.Body.Bytes(), &s1)

	if rec2 := create(tokA, `{"title":"Tab 2"}`); rec2.Code != http.StatusCreated {
		t.Fatalf("expected 201 for 2nd session, got %d", rec2.Code)
	}
	if rec3 := create(tokA, `{"title":"Tab 3"}`); rec3.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 when over limit, got %d", rec3.Code)
	}

	// Cross-user access must be forbidden
	reqCross := httptest.NewRequest(http.MethodGet, "/v1/terminal/sessions/"+s1.ID, nil)
	reqCross.Header.Set("Authorization", "Bearer "+tokB)
	recCross := httptest.NewRecorder()
	svc.ServeHTTP(recCross, reqCross)
	if recCross.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for cross-user access, got %d", recCross.Code)
	}

	// Revoke all for the owner
	reqRev := httptest.NewRequest(http.MethodPost, "/v1/terminal/sessions/revoke-all", nil)
	reqRev.Header.Set("Authorization", "Bearer "+tokA)
	recRev := httptest.NewRecorder()
	svc.ServeHTTP(recRev, reqRev)
	if recRev.Code != http.StatusOK {
		t.Fatalf("expected 200 revoke-all, got %d", recRev.Code)
	}
	if got := len(mgr.ListOwned(OwnerID)); got != 0 {
		t.Fatalf("expected 0 sessions after revoke-all, got %d", got)
	}
}

func TestRingBufferWrapAround(t *testing.T) {
	rb := NewRingBuffer(5)
	_, _ = rb.Write([]byte("abcdefg"))
	if got := string(rb.Snapshot()); got != "cdefg" {
		t.Fatalf("expected 'cdefg', got %q", got)
	}
}
