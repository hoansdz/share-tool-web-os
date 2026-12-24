package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"testing"

	"webos-autolang-scheduler/internal/notify"
	"webos-autolang-scheduler/internal/store"
)

func testPushKeys() (string, string) {
	p := make([]byte, 65)
	p[0] = 0x04
	a := make([]byte, 16)
	a[0] = 0x02
	return base64.RawURLEncoding.EncodeToString(p), base64.RawURLEncoding.EncodeToString(a)
}

func TestNotifyAPIUnavailableWhenUnconfigured(t *testing.T) {
	srv := NewServer(store.NewMemoryStore(), map[string]string{"tok": "owner-1"})
	res := doReq(srv, http.MethodGet, "/v1/notify/config", "tok", nil)
	if res.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 when notify unavailable, got %d %s", res.Code, res.Body.String())
	}
}

func TestNotifyAPIFlow(t *testing.T) {
	st := store.NewMemoryStore()
	svc := notify.FromEnv(st)
	if err := svc.Init(context.Background()); err != nil {
		t.Fatalf("init notify failed: %v", err)
	}
	srv := NewServer(st, map[string]string{"tok-a": "owner-a", "tok-b": "owner-b"})
	srv.Notify = svc

	// Test without device -> 400 NOTIFY_NO_DEVICE.
	res := doReq(srv, http.MethodPost, "/v1/notify/test", "tok-a", map[string]any{})
	if res.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 with no device, got %d %s", res.Code, res.Body.String())
	}

	// Subscribe device.
	p256dh, auth := testPushKeys()
	res = doReq(srv, http.MethodPost, "/v1/notify/subscribe", "tok-a", map[string]any{
		"endpoint": "https://fcm.googleapis.com/fcm/send/api-test",
		"keys":     map[string]any{"p256dh": p256dh, "auth": auth},
		"name":     "Laptop",
	})
	if res.Code != http.StatusOK {
		t.Fatalf("subscribe failed: %d %s", res.Code, res.Body.String())
	}
	var subResp struct {
		Device map[string]any `json:"device"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &subResp); err != nil {
		t.Fatalf("decode subscribe: %v", err)
	}
	if _, hasEndpoint := subResp.Device["endpoint"]; hasEndpoint {
		t.Fatalf("device response must not expose endpoint")
	}
	deviceID, _ := subResp.Device["id"].(string)

	// Send test -> queued 1.
	res = doReq(srv, http.MethodPost, "/v1/notify/test", "tok-a", map[string]any{})
	if res.Code != http.StatusOK {
		t.Fatalf("test failed: %d %s", res.Code, res.Body.String())
	}
	var testResp struct {
		Queued int `json:"queued"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &testResp); err != nil || testResp.Queued != 1 {
		t.Fatalf("expected queued=1, got %+v err=%v", testResp, err)
	}

	// Config reflects 1 usedToday and 1 device.
	res = doReq(srv, http.MethodGet, "/v1/notify/config", "tok-a", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("config failed: %d %s", res.Code, res.Body.String())
	}
	var cfgResp notify.Config
	if err := json.Unmarshal(res.Body.Bytes(), &cfgResp); err != nil {
		t.Fatalf("decode config: %v", err)
	}
	if cfgResp.PublicKey == "" || len(cfgResp.Devices) != 1 || cfgResp.UsedToday != 1 || cfgResp.DailyLimit != notify.DefaultDailyLimit {
		t.Fatalf("unexpected config: %+v", cfgResp)
	}

	// Inbox shows test notification.
	res = doReq(srv, http.MethodGet, "/v1/notify/inbox?limit=10", "tok-a", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("inbox failed: %d %s", res.Code, res.Body.String())
	}
	var inboxResp struct {
		Items []store.NotifyInboxItem `json:"items"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &inboxResp); err != nil || len(inboxResp.Items) != 1 {
		t.Fatalf("expected 1 inbox item, got %d err=%v", len(inboxResp.Items), err)
	}
	itemID := inboxResp.Items[0].ID

	// Owner B sees empty inbox.
	res = doReq(srv, http.MethodGet, "/v1/notify/inbox", "tok-b", nil)
	if res.Code != http.StatusOK {
		t.Fatalf("owner-b inbox failed: %d", res.Code)
	}
	var inboxB struct {
		Items []store.NotifyInboxItem `json:"items"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &inboxB); err != nil || len(inboxB.Items) != 0 {
		t.Fatalf("expected empty inbox for owner-b, got %d", len(inboxB.Items))
	}

	// Mark read & clear.
	res = doReq(srv, http.MethodPost, "/v1/notify/read", "tok-a", map[string]any{"ids": []string{itemID}})
	if res.Code != http.StatusOK {
		t.Fatalf("mark read failed: %d %s", res.Code, res.Body.String())
	}
	res = doReq(srv, http.MethodPost, "/v1/notify/clear", "tok-a", map[string]any{})
	if res.Code != http.StatusOK {
		t.Fatalf("clear failed: %d %s", res.Code, res.Body.String())
	}
	res = doReq(srv, http.MethodGet, "/v1/notify/inbox", "tok-a", nil)
	if err := json.Unmarshal(res.Body.Bytes(), &inboxResp); err != nil || len(inboxResp.Items) != 0 {
		t.Fatalf("expected empty inbox after clear, got %d", len(inboxResp.Items))
	}

	// Unsubscribe by id.
	res = doReq(srv, http.MethodPost, "/v1/notify/unsubscribe", "tok-a", map[string]any{"id": deviceID})
	if res.Code != http.StatusOK {
		t.Fatalf("unsubscribe failed: %d %s", res.Code, res.Body.String())
	}
}
