package store

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"
)

type notifyTestStore interface {
	EnsureNotifySchema(ctx context.Context) error
	GetOrCreateNotifyKeys(ctx context.Context, publicKey, privateKey string) (NotifyKeys, error)
	UpsertNotifyDevice(ctx context.Context, ownerID, endpoint, p256dh, auth, name string, maxDevices int, now time.Time) (NotifyDevice, error)
	ListNotifyDevices(ctx context.Context, ownerID string) ([]NotifyDevice, error)
	DeleteNotifyDeviceByID(ctx context.Context, ownerID, deviceID string) (bool, error)
	DeleteNotifyDeviceByEndpoint(ctx context.Context, ownerID, endpoint string) (bool, error)
	CountNotifyInboxToday(ctx context.Context, ownerID string, dayStart, dayEnd time.Time) (int, error)
	EnqueueNotify(ctx context.Context, in NotifyEnqueueInput) (NotifyEnqueueResult, error)
	ListNotifyInbox(ctx context.Context, ownerID string, limit int) ([]NotifyInboxItem, error)
	MarkNotifyInboxRead(ctx context.Context, ownerID string, ids []string, all bool, now time.Time) error
	ClearNotifyInbox(ctx context.Context, ownerID string, now time.Time) error
	ClaimNotifyDeliveries(ctx context.Context, now, leaseUntil time.Time, limit int) ([]NotifyDelivery, error)
	CompleteNotifyDelivery(ctx context.Context, inboxID, deviceID string, acceptedAt time.Time) error
	FailNotifyDelivery(ctx context.Context, inboxID, deviceID, errCode string, giveUp bool, nextAt time.Time) error
	CleanupOldNotifyInbox(ctx context.Context, cutoff time.Time) (int64, error)
}

// runNotifySuite checks that both stores queue, lease, retry and clear notifications the same way.
func runNotifySuite(t *testing.T, st notifyTestStore) {
	t.Helper()
	ctx := context.Background()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}

	// The server runs this on every start, so it must be repeatable.
	must(st.EnsureNotifySchema(ctx))
	must(st.EnsureNotifySchema(ctx))

	keys, err := st.GetOrCreateNotifyKeys(ctx, "pub-1", "priv-1")
	must(err)
	again, err := st.GetOrCreateNotifyKeys(ctx, "pub-2", "priv-2")
	must(err)
	if keys != again || keys.PublicKey == "" {
		t.Fatalf("keys changed: %+v then %+v", keys, again)
	}

	now := time.Now().UTC().Truncate(time.Second)
	owner := fmt.Sprintf("notify-owner-%d", time.Now().UnixNano())
	endpoint := "https://fcm.googleapis.com/fcm/send/" + owner
	dev, err := st.UpsertNotifyDevice(ctx, owner, endpoint, "p1", "a1", "Chrome", 1, now)
	must(err)
	same, err := st.UpsertNotifyDevice(ctx, owner, endpoint, "p2", "a2", "Edge", 1, now)
	must(err)
	if same.ID != dev.ID || same.Name != "Edge" {
		t.Fatalf("device was not updated in place: %+v", same)
	}
	if _, err := st.UpsertNotifyDevice(ctx, owner+"-x", endpoint, "p", "a", "", 1, now); !errors.Is(err, ErrNotifyConflict) {
		t.Fatalf("other owner: got %v", err)
	}
	if _, err := st.UpsertNotifyDevice(ctx, owner, endpoint+"/2", "p", "a", "", 1, now); !errors.Is(err, ErrNotifyDeviceLimit) {
		t.Fatalf("device limit: got %v", err)
	}

	in := NotifyEnqueueInput{
		OwnerID: owner, ProjectID: "app", ScriptName: "s", RunID: "r", DedupeKey: "k1",
		Title: "Tiêu đề", Body: "Nội dung",
		DayStart: now.Add(-time.Hour), DayEnd: now.Add(time.Hour), Now: now, DailyLimit: 2,
	}
	first, err := st.EnqueueNotify(ctx, in)
	must(err)
	if !first.Queued || first.Devices != 1 {
		t.Fatalf("first: %+v", first)
	}
	dup, err := st.EnqueueNotify(ctx, in)
	must(err)
	if dup.Queued || !dup.Duplicate {
		t.Fatalf("duplicate: %+v", dup)
	}
	in.DedupeKey = "k2"
	second, err := st.EnqueueNotify(ctx, in)
	must(err)
	in.DedupeKey = "k3"
	if _, err := st.EnqueueNotify(ctx, in); !errors.Is(err, ErrNotifyLimit) {
		t.Fatalf("daily limit: got %v", err)
	}

	mine := func(at time.Time) map[string]NotifyDelivery {
		t.Helper()
		rows, err := st.ClaimNotifyDeliveries(ctx, at, at.Add(time.Minute), 100)
		must(err)
		out := map[string]NotifyDelivery{}
		for _, row := range rows {
			if row.OwnerID == owner {
				out[row.InboxID] = row
			}
		}
		return out
	}
	got := mine(now)
	if len(got) != 2 || got[first.InboxID].Attempts != 1 || got[first.InboxID].Endpoint != endpoint || got[first.InboxID].P256DH != "p2" || got[first.InboxID].AppID != "app" {
		t.Fatalf("claim: %+v", got)
	}
	if left := mine(now); len(left) != 0 {
		t.Fatalf("leased rows were claimed twice: %+v", left)
	}
	must(st.CompleteNotifyDelivery(ctx, first.InboxID, dev.ID, now))
	must(st.FailNotifyDelivery(ctx, second.InboxID, dev.ID, "HTTP_500", false, now.Add(5*time.Minute)))
	if early := mine(now.Add(2 * time.Minute)); len(early) != 0 {
		t.Fatalf("retried too early: %+v", early)
	}
	retry := mine(now.Add(6 * time.Minute))
	if len(retry) != 1 || retry[second.InboxID].Attempts != 2 {
		t.Fatalf("retry: %+v", retry)
	}
	devices, err := st.ListNotifyDevices(ctx, owner)
	must(err)
	if len(devices) != 1 || devices[0].LastError != "HTTP_500" || devices[0].LastAcceptedAt == nil {
		t.Fatalf("devices: %+v", devices)
	}
	must(st.FailNotifyDelivery(ctx, second.InboxID, dev.ID, "HTTP_500", true, now))
	if gone := mine(now.Add(time.Hour)); len(gone) != 0 {
		t.Fatalf("abandoned delivery came back: %+v", gone)
	}

	must(st.MarkNotifyInboxRead(ctx, owner, []string{first.InboxID}, false, now))
	items, err := st.ListNotifyInbox(ctx, owner, 10)
	must(err)
	read := 0
	for _, item := range items {
		if item.ReadAt != nil {
			read++
		}
	}
	if len(items) != 2 || read != 1 {
		t.Fatalf("inbox: %+v", items)
	}
	must(st.MarkNotifyInboxRead(ctx, owner, nil, true, now))
	must(st.ClearNotifyInbox(ctx, owner, now))
	items, err = st.ListNotifyInbox(ctx, owner, 10)
	must(err)
	used, err := st.CountNotifyInboxToday(ctx, owner, in.DayStart, in.DayEnd)
	must(err)
	if len(items) != 0 || used != 2 {
		t.Fatalf("after clear: %d items, %d used", len(items), used)
	}

	if ok, err := st.DeleteNotifyDeviceByID(ctx, owner+"-x", dev.ID); err != nil || ok {
		t.Fatalf("other owner deleted the device: %v %v", ok, err)
	}
	if ok, err := st.DeleteNotifyDeviceByEndpoint(ctx, owner, endpoint); err != nil || !ok {
		t.Fatalf("delete device: %v %v", ok, err)
	}
	if n, err := st.CleanupOldNotifyInbox(ctx, now.Add(time.Second)); err != nil || n < 2 {
		t.Fatalf("cleanup: %d %v", n, err)
	}
}

func TestNotifyMemoryStore(t *testing.T) {
	runNotifySuite(t, NewMemoryStore())
}

func TestNotifyPostgresStore(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL not set; skipping live PostgreSQL integration test")
	}
	pg, err := NewPostgresStore("pgx", dsn)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer func() { _ = pg.Close() }()
	runNotifySuite(t, pg)
}
