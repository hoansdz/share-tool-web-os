package notify

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"
	"unicode/utf8"

	"webos-autolang-scheduler/internal/store"
)

func validTestKeys() (string, string) {
	p := make([]byte, 65)
	p[0] = 0x04
	a := make([]byte, 16)
	a[0] = 0x01
	return base64.RawURLEncoding.EncodeToString(p), base64.RawURLEncoding.EncodeToString(a)
}

func newTestService(t *testing.T) (*Service, *store.MemoryStore) {
	t.Helper()
	st := store.NewMemoryStore()
	svc := FromEnv(st)
	svc.Now = func() time.Time { return time.Date(2026, 12, 24, 9, 0, 0, 0, time.UTC) }
	if err := svc.Init(context.Background()); err != nil {
		t.Fatalf("Init failed: %v", err)
	}
	return svc, st
}

func TestValidateEndpoint(t *testing.T) {
	valid := []string{
		"https://fcm.googleapis.com/fcm/send/abc",
		"https://fcm.googleapis.com:443/fcm/send/abc",
		"https://jmt17.google.com/push/xyz",
		"https://updates.push.services.mozilla.com/wpush/v2/abc",
		"https://wns2-bl2p.notify.windows.com/w/?token=abc",
		"https://web.push.apple.com/Qabc",
	}
	for _, ep := range valid {
		if _, err := ValidateEndpoint(ep); err != nil {
			t.Errorf("expected valid endpoint %q, got error: %v", ep, err)
		}
	}

	invalid := []string{
		"",
		"http://fcm.googleapis.com/fcm/send/abc",
		"https://fcm.googleapis.com:8443/fcm/send/abc",
		"https://user:pass@fcm.googleapis.com/fcm/send/abc",
		"https://evil.example.com/push",
		"https://push.services.mozilla.com/wpush/v2/abc",
		"https://fcm.googleapis.com.evil.com/abc",
	}
	for _, ep := range invalid {
		if _, err := ValidateEndpoint(ep); err == nil {
			t.Errorf("expected invalid endpoint %q to fail", ep)
		}
	}
}

func TestValidateKeys(t *testing.T) {
	p256dh, auth := validTestKeys()
	if _, _, err := ValidateKeys(p256dh, auth); err != nil {
		t.Fatalf("expected valid keys, got: %v", err)
	}
	// Padded base64url must also be accepted.
	pPad := p256dh + strings.Repeat("=", (4-len(p256dh)%4)%4)
	aPad := auth + strings.Repeat("=", (4-len(auth)%4)%4)
	if _, _, err := ValidateKeys(pPad, aPad); err != nil {
		t.Fatalf("expected padded base64url keys to pass, got: %v", err)
	}
	if _, _, err := ValidateKeys("short", auth); err == nil {
		t.Fatalf("expected short p256dh to fail")
	}
	if _, _, err := ValidateKeys(p256dh, "short"); err == nil {
		t.Fatalf("expected short auth to fail")
	}
}

func TestDedupeWithAndWithoutKey(t *testing.T) {
	svc, _ := newTestService(t)
	ctx := context.Background()

	// With explicit key: project-wide across different runs.
	ok, err := svc.Send(ctx, "owner-1", "proj-a", "watch", "run-1", "Down", "Server down", "inc-42")
	if err != nil || !ok {
		t.Fatalf("first send with key failed: ok=%v err=%v", ok, err)
	}
	ok, err = svc.Send(ctx, "owner-1", "proj-a", "watch", "run-2", "Down again", "Still down", "inc-42")
	if err != nil || ok {
		t.Fatalf("expected duplicate with same key across runs: ok=%v err=%v", ok, err)
	}
	// Different project with same key should queue.
	ok, err = svc.Send(ctx, "owner-1", "proj-b", "watch", "run-2", "Down", "Server down", "inc-42")
	if err != nil || !ok {
		t.Fatalf("expected same key in different project to queue: ok=%v err=%v", ok, err)
	}

	// Without key: scoped to runID + sha256(title,body).
	ok, err = svc.Send(ctx, "owner-1", "proj-a", "watch", "run-1", "Alert", "Body", "")
	if err != nil || !ok {
		t.Fatalf("first send without key failed: ok=%v err=%v", ok, err)
	}
	ok, err = svc.Send(ctx, "owner-1", "proj-a", "watch", "run-1", "Alert", "Body", "")
	if err != nil || ok {
		t.Fatalf("expected duplicate without key in same run: ok=%v err=%v", ok, err)
	}
	ok, err = svc.Send(ctx, "owner-1", "proj-a", "watch", "run-2", "Alert", "Body", "")
	if err != nil || !ok {
		t.Fatalf("expected same title/body in different run to queue: ok=%v err=%v", ok, err)
	}
}

func TestLimitStillEnforcedAfterClear(t *testing.T) {
	svc, _ := newTestService(t)
	svc.DailyLimit = 2
	ctx := context.Background()

	if ok, err := svc.Send(ctx, "owner-1", "proj-a", "s", "r1", "One", "", "k1"); err != nil || !ok {
		t.Fatalf("send 1 failed: %v", err)
	}
	if ok, err := svc.Send(ctx, "owner-1", "proj-a", "s", "r2", "Two", "", "k2"); err != nil || !ok {
		t.Fatalf("send 2 failed: %v", err)
	}
	if err := svc.Clear(ctx, "owner-1"); err != nil {
		t.Fatalf("clear failed: %v", err)
	}
	items, err := svc.Inbox(ctx, "owner-1", 50)
	if err != nil || len(items) != 0 {
		t.Fatalf("expected empty visible inbox after clear, got %d err=%v", len(items), err)
	}
	_, err = svc.Send(ctx, "owner-1", "proj-a", "s", "r3", "Three", "", "k3")
	var nErr *Error
	if !errors.As(err, &nErr) || nErr.Code != CodeLimit {
		t.Fatalf("expected %s after clear, got %v", CodeLimit, err)
	}
}

func TestBuildPayloadTruncatesTo3000BytesWithEmoji(t *testing.T) {
	body := strings.Repeat("🔥", 900) // 3600 bytes UTF-8
	raw, err := BuildPayload("00000000-0000-4000-8000-000000000001", "Cảnh báo sự cố", body, "uptime-monitor", 3000)
	if err != nil {
		t.Fatalf("BuildPayload failed: %v", err)
	}
	if len(raw) > 3000 {
		t.Fatalf("expected payload <= 3000 bytes, got %d", len(raw))
	}
	if !utf8.Valid(raw) {
		t.Fatalf("payload is not valid UTF-8")
	}
	var parsed pushPayload
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("payload is not valid JSON: %v", err)
	}
	if !strings.HasSuffix(parsed.Body, "…") {
		t.Fatalf("expected truncated body to end with ellipsis")
	}
}

func TestOwnerIsolation(t *testing.T) {
	svc, _ := newTestService(t)
	ctx := context.Background()
	p256dh, auth := validTestKeys()

	in := SubscribeInput{Endpoint: "https://fcm.googleapis.com/fcm/send/shared-ep", Name: "Owner A"}
	in.Keys.P256DH = p256dh
	in.Keys.Auth = auth
	devA, err := svc.Subscribe(ctx, "owner-a", in)
	if err != nil {
		t.Fatalf("owner-a subscribe failed: %v", err)
	}

	// Owner B cannot claim owner A's endpoint.
	_, err = svc.Subscribe(ctx, "owner-b", in)
	var nErr *Error
	if !errors.As(err, &nErr) || nErr.Code != CodeConflict {
		t.Fatalf("expected %s when owner-b subscribes owner-a endpoint, got %v", CodeConflict, err)
	}

	// Owner B cannot unsubscribe owner A's device.
	err = svc.Unsubscribe(ctx, "owner-b", devA.ID, "")
	if !errors.As(err, &nErr) || nErr.Code != CodeNotFound {
		t.Fatalf("expected %s when owner-b deletes owner-a device, got %v", CodeNotFound, err)
	}

	// Owner B cannot see owner A's inbox.
	if _, err := svc.Send(ctx, "owner-a", "proj", "s", "r1", "Private", "Secret", "k1"); err != nil {
		t.Fatalf("send failed: %v", err)
	}
	itemsB, err := svc.Inbox(ctx, "owner-b", 50)
	if err != nil || len(itemsB) != 0 {
		t.Fatalf("expected empty inbox for owner-b, got %d err=%v", len(itemsB), err)
	}
}

func TestDelivery404And410RemovesDevice(t *testing.T) {
	for _, status := range []int{http.StatusNotFound, http.StatusGone} {
		svc, _ := newTestService(t)
		ctx := context.Background()
		p256dh, auth := validTestKeys()

		in := SubscribeInput{Endpoint: "https://fcm.googleapis.com/fcm/send/dead", Name: "Dead"}
		in.Keys.P256DH = p256dh
		in.Keys.Auth = auth
		if _, err := svc.Subscribe(ctx, "owner-1", in); err != nil {
			t.Fatalf("subscribe failed: %v", err)
		}
		if _, err := svc.Send(ctx, "owner-1", "proj", "s", "r1", "Hi", "Body", "k1"); err != nil {
			t.Fatalf("send failed: %v", err)
		}
		svc.Sender = func(_ context.Context, _ store.NotifyDelivery, _ []byte, _ store.NotifyKeys, _ string) (int, error) {
			return status, nil
		}
		if n := svc.ProcessDue(ctx); n != 1 {
			t.Fatalf("status %d: expected 1 processed delivery, got %d", status, n)
		}
		devs, _ := svc.Store.ListNotifyDevices(ctx, "owner-1")
		if len(devs) != 0 {
			t.Fatalf("status %d: expected device to be removed, got %d", status, len(devs))
		}
	}
}

func TestDelivery5xxRetries(t *testing.T) {
	svc, _ := newTestService(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 24, 9, 0, 0, 0, time.UTC)
	svc.Now = func() time.Time { return now }
	p256dh, auth := validTestKeys()

	in := SubscribeInput{Endpoint: "https://fcm.googleapis.com/fcm/send/flaky", Name: "Flaky"}
	in.Keys.P256DH = p256dh
	in.Keys.Auth = auth
	if _, err := svc.Subscribe(ctx, "owner-1", in); err != nil {
		t.Fatalf("subscribe failed: %v", err)
	}
	if _, err := svc.Send(ctx, "owner-1", "proj", "s", "r1", "Hi", "Body", "k1"); err != nil {
		t.Fatalf("send failed: %v", err)
	}

	attempts := 0
	svc.Sender = func(_ context.Context, _ store.NotifyDelivery, _ []byte, _ store.NotifyKeys, _ string) (int, error) {
		attempts++
		if attempts == 1 {
			return http.StatusServiceUnavailable, nil
		}
		return http.StatusCreated, nil
	}

	svc.ProcessDue(ctx)
	devs, _ := svc.Store.ListNotifyDevices(ctx, "owner-1")
	if len(devs) != 1 || devs[0].LastError != "HTTP_503" {
		t.Fatalf("expected HTTP_503 last_error, got %+v", devs)
	}

	// Not due immediately.
	if n := svc.ProcessDue(ctx); n != 0 {
		t.Fatalf("expected retry to wait, processed %d", n)
	}

	// Advance past first 1-minute backoff.
	now = now.Add(61 * time.Second)
	if n := svc.ProcessDue(ctx); n != 1 {
		t.Fatalf("expected retry after 1 min, processed %d", n)
	}
	devs, _ = svc.Store.ListNotifyDevices(ctx, "owner-1")
	if len(devs) != 1 || devs[0].LastError != "" || devs[0].LastAcceptedAt == nil {
		t.Fatalf("expected clean last_error and lastAcceptedAt after success, got %+v", devs)
	}
}

func TestKeyPairIsStable(t *testing.T) {
	svc, st := newTestService(t)
	ctx := context.Background()

	cfg1, err := svc.Config(ctx, "owner-1")
	if err != nil || cfg1.PublicKey == "" {
		t.Fatalf("config 1 failed: %v", err)
	}

	// A second Service instance pointing at the same store must reuse the stored key pair.
	svc2 := FromEnv(st)
	if err := svc2.Init(ctx); err != nil {
		t.Fatalf("svc2 init failed: %v", err)
	}
	cfg2, err := svc2.Config(ctx, "owner-1")
	if err != nil {
		t.Fatalf("config 2 failed: %v", err)
	}
	if cfg1.PublicKey != cfg2.PublicKey {
		t.Fatalf("expected stable VAPID public key across restarts")
	}
}

func TestFakeValidatesOnly(t *testing.T) {
	var f Fake
	ok, err := f.Send("Valid title", "Body", "key")
	if err != nil || !ok {
		t.Fatalf("expected fake send to return true, got ok=%v err=%v", ok, err)
	}
	if _, err := f.Send("", "Body", "key"); err == nil {
		t.Fatalf("expected fake send to reject empty title")
	}
}
