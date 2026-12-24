package store

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
)

const (
	// NotifyMaxDevicesPerOwner caps push subscriptions per account.
	NotifyMaxDevicesPerOwner = 20
)

var (
	ErrNotifyDeviceLimit = errors.New("đã đạt giới hạn số thiết bị thông báo")
	ErrNotifyConflict    = errors.New("xung đột thông báo hoặc thiết bị")
	ErrNotifyLimit       = errors.New("đã đạt giới hạn thông báo trong ngày")
	ErrNotifyNotFound    = errors.New("không tìm thấy thiết bị hoặc thông báo")
)

// NotifyKeys stores the single server VAPID key pair.
type NotifyKeys struct {
	PublicKey  string
	PrivateKey string
}

// NotifyDevice represents a registered Web Push subscription.
// Endpoint and encryption keys are excluded from JSON so they are never returned by config APIs.
type NotifyDevice struct {
	ID             string     `json:"id"`
	OwnerID        string     `json:"-"`
	Endpoint       string     `json:"-"`
	P256DH         string     `json:"-"`
	Auth           string     `json:"-"`
	Name           string     `json:"name"`
	CreatedAt      time.Time  `json:"createdAt"`
	LastAcceptedAt *time.Time `json:"lastAcceptedAt"`
	LastError      string     `json:"lastError"`
}

// NotifyInboxItem represents a stored notification visible in the owner's inbox.
type NotifyInboxItem struct {
	ID         string     `json:"id"`
	OwnerID    string     `json:"-"`
	AppID      string     `json:"appId"`
	ScriptName string     `json:"scriptName"`
	RunID      string     `json:"-"`
	DedupeKey  string     `json:"-"`
	Title      string     `json:"title"`
	Body       string     `json:"body"`
	CreatedAt  time.Time  `json:"createdAt"`
	ReadAt     *time.Time `json:"readAt"`
	ClearedAt  *time.Time `json:"-"`
}

// NotifyDelivery is a claimed outbox row joined with its device and inbox message.
type NotifyDelivery struct {
	InboxID   string
	DeviceID  string
	OwnerID   string
	Endpoint  string
	P256DH    string
	Auth      string
	Title     string
	Body      string
	AppID     string
	Attempts  int
	CreatedAt time.Time
	NextAt    time.Time
}

// NotifyEnqueueInput holds validated data for writing an inbox row and its outbox deliveries.
type NotifyEnqueueInput struct {
	OwnerID    string
	ProjectID  string
	ScriptName string
	RunID      string
	DedupeKey  string
	Title      string
	Body       string
	DayStart   time.Time
	DayEnd     time.Time
	Now        time.Time
	DailyLimit int
}

// NotifyEnqueueResult reports whether a notification was newly queued or deduplicated.
type NotifyEnqueueResult struct {
	InboxID   string
	Queued    bool
	Duplicate bool
	Devices   int
}

func newNotifyUUID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	// Set RFC 4122 version 4 and variant bits.
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// --- MemoryStore implementation ---

type notifyMemoryDelivery struct {
	InboxID  string
	DeviceID string
	Attempts int
	NextAt   time.Time
}

type notifyMemoryState struct {
	keys       *NotifyKeys
	devices    map[string]*NotifyDevice         // id -> device
	byEndpoint map[string]string                // endpoint -> device id
	inbox      map[string]*NotifyInboxItem      // id -> item
	byDedupe   map[string]string                // ownerID + "\x00" + dedupeKey -> inbox id
	deliveries map[string]*notifyMemoryDelivery // inboxID + "\x00" + deviceID -> row
}

func (s *MemoryStore) notifyState() *notifyMemoryState {
	if s.notify == nil {
		s.notify = &notifyMemoryState{
			devices:    make(map[string]*NotifyDevice),
			byEndpoint: make(map[string]string),
			inbox:      make(map[string]*NotifyInboxItem),
			byDedupe:   make(map[string]string),
			deliveries: make(map[string]*notifyMemoryDelivery),
		}
	}
	return s.notify
}

func notifyDeliveryKey(inboxID, deviceID string) string {
	return inboxID + "\x00" + deviceID
}

func notifyDedupeMapKey(ownerID, dedupeKey string) string {
	return ownerID + "\x00" + dedupeKey
}

func cloneNotifyDevice(d *NotifyDevice) NotifyDevice {
	out := *d
	if d.LastAcceptedAt != nil {
		t := *d.LastAcceptedAt
		out.LastAcceptedAt = &t
	}
	return out
}

func cloneNotifyInbox(item *NotifyInboxItem) NotifyInboxItem {
	out := *item
	if item.ReadAt != nil {
		t := *item.ReadAt
		out.ReadAt = &t
	}
	if item.ClearedAt != nil {
		t := *item.ClearedAt
		out.ClearedAt = &t
	}
	return out
}

func (s *MemoryStore) EnsureNotifySchema(_ context.Context) error {
	return nil
}

func (s *MemoryStore) GetOrCreateNotifyKeys(_ context.Context, publicKey, privateKey string) (NotifyKeys, error) {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	if st.keys == nil {
		st.keys = &NotifyKeys{PublicKey: publicKey, PrivateKey: privateKey}
	}
	return *st.keys, nil
}

func (s *MemoryStore) UpsertNotifyDevice(_ context.Context, ownerID, endpoint, p256dh, auth, name string, maxDevices int, now time.Time) (NotifyDevice, error) {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	if maxDevices <= 0 {
		maxDevices = NotifyMaxDevicesPerOwner
	}
	if existingID, ok := st.byEndpoint[endpoint]; ok {
		dev := st.devices[existingID]
		if dev.OwnerID != ownerID {
			return NotifyDevice{}, ErrNotifyConflict
		}
		dev.P256DH = p256dh
		dev.Auth = auth
		dev.Name = name
		dev.LastError = ""
		return cloneNotifyDevice(dev), nil
	}
	count := 0
	for _, d := range st.devices {
		if d.OwnerID == ownerID {
			count++
		}
	}
	if count >= maxDevices {
		return NotifyDevice{}, ErrNotifyDeviceLimit
	}
	dev := &NotifyDevice{
		ID:        newNotifyUUID(),
		OwnerID:   ownerID,
		Endpoint:  endpoint,
		P256DH:    p256dh,
		Auth:      auth,
		Name:      name,
		CreatedAt: now.UTC(),
	}
	st.devices[dev.ID] = dev
	st.byEndpoint[endpoint] = dev.ID
	return cloneNotifyDevice(dev), nil
}

func (s *MemoryStore) ListNotifyDevices(_ context.Context, ownerID string) ([]NotifyDevice, error) {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	out := make([]NotifyDevice, 0)
	for _, d := range st.devices {
		if d.OwnerID == ownerID {
			out = append(out, cloneNotifyDevice(d))
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CreatedAt.Equal(out[j].CreatedAt) {
			return out[i].ID < out[j].ID
		}
		return out[i].CreatedAt.After(out[j].CreatedAt)
	})
	return out, nil
}

func (s *MemoryStore) DeleteNotifyDeviceByID(_ context.Context, ownerID, deviceID string) (bool, error) {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	dev, ok := st.devices[deviceID]
	if !ok || dev.OwnerID != ownerID {
		return false, nil
	}
	s.removeNotifyDeviceLocked(st, dev)
	return true, nil
}

func (s *MemoryStore) DeleteNotifyDeviceByEndpoint(_ context.Context, ownerID, endpoint string) (bool, error) {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	id, ok := st.byEndpoint[endpoint]
	if !ok {
		return false, nil
	}
	dev := st.devices[id]
	if dev.OwnerID != ownerID {
		return false, nil
	}
	s.removeNotifyDeviceLocked(st, dev)
	return true, nil
}

func (s *MemoryStore) DeleteNotifyDeviceSystem(_ context.Context, deviceID string) error {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	if dev, ok := st.devices[deviceID]; ok {
		s.removeNotifyDeviceLocked(st, dev)
	}
	return nil
}

func (s *MemoryStore) removeNotifyDeviceLocked(st *notifyMemoryState, dev *NotifyDevice) {
	delete(st.devices, dev.ID)
	delete(st.byEndpoint, dev.Endpoint)
	for k, del := range st.deliveries {
		if del.DeviceID == dev.ID {
			delete(st.deliveries, k)
		}
	}
}

func (s *MemoryStore) CountNotifyInboxToday(_ context.Context, ownerID string, dayStart, dayEnd time.Time) (int, error) {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	count := 0
	for _, item := range st.inbox {
		if item.OwnerID != ownerID {
			continue
		}
		if !item.CreatedAt.Before(dayStart) && item.CreatedAt.Before(dayEnd) {
			count++
		}
	}
	return count, nil
}

func (s *MemoryStore) EnqueueNotify(_ context.Context, in NotifyEnqueueInput) (NotifyEnqueueResult, error) {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	dk := notifyDedupeMapKey(in.OwnerID, in.DedupeKey)
	if _, exists := st.byDedupe[dk]; exists {
		return NotifyEnqueueResult{Duplicate: true}, nil
	}
	used := 0
	for _, item := range st.inbox {
		if item.OwnerID == in.OwnerID && !item.CreatedAt.Before(in.DayStart) && item.CreatedAt.Before(in.DayEnd) {
			used++
		}
	}
	if in.DailyLimit > 0 && used >= in.DailyLimit {
		return NotifyEnqueueResult{}, ErrNotifyLimit
	}
	id := newNotifyUUID()
	now := in.Now.UTC()
	item := &NotifyInboxItem{
		ID:         id,
		OwnerID:    in.OwnerID,
		AppID:      in.ProjectID,
		ScriptName: in.ScriptName,
		RunID:      in.RunID,
		DedupeKey:  in.DedupeKey,
		Title:      in.Title,
		Body:       in.Body,
		CreatedAt:  now,
	}
	st.inbox[id] = item
	st.byDedupe[dk] = id

	queuedDevices := 0
	for _, dev := range st.devices {
		if dev.OwnerID != in.OwnerID {
			continue
		}
		st.deliveries[notifyDeliveryKey(id, dev.ID)] = &notifyMemoryDelivery{
			InboxID:  id,
			DeviceID: dev.ID,
			Attempts: 0,
			NextAt:   now,
		}
		queuedDevices++
	}
	return NotifyEnqueueResult{
		InboxID: id,
		Queued:  true,
		Devices: queuedDevices,
	}, nil
}

func (s *MemoryStore) ListNotifyInbox(_ context.Context, ownerID string, limit int) ([]NotifyInboxItem, error) {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	if limit <= 0 {
		limit = 50
	}
	out := make([]NotifyInboxItem, 0)
	for _, item := range st.inbox {
		if item.OwnerID != ownerID || item.ClearedAt != nil {
			continue
		}
		out = append(out, cloneNotifyInbox(item))
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CreatedAt.Equal(out[j].CreatedAt) {
			return out[i].ID > out[j].ID
		}
		return out[i].CreatedAt.After(out[j].CreatedAt)
	})
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (s *MemoryStore) MarkNotifyInboxRead(_ context.Context, ownerID string, ids []string, all bool, now time.Time) error {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	ts := now.UTC()
	if all {
		for _, item := range st.inbox {
			if item.OwnerID == ownerID && item.ClearedAt == nil && item.ReadAt == nil {
				t := ts
				item.ReadAt = &t
			}
		}
		return nil
	}
	for _, id := range ids {
		item, ok := st.inbox[id]
		if !ok || item.OwnerID != ownerID || item.ClearedAt != nil || item.ReadAt != nil {
			continue
		}
		t := ts
		item.ReadAt = &t
	}
	return nil
}

func (s *MemoryStore) ClearNotifyInbox(_ context.Context, ownerID string, now time.Time) error {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	ts := now.UTC()
	for _, item := range st.inbox {
		if item.OwnerID == ownerID && item.ClearedAt == nil {
			t := ts
			item.ClearedAt = &t
		}
	}
	return nil
}

func (s *MemoryStore) ClaimNotifyDeliveries(_ context.Context, now, leaseUntil time.Time, limit int) ([]NotifyDelivery, error) {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	if limit <= 0 {
		limit = 16
	}
	due := make([]*notifyMemoryDelivery, 0)
	for _, del := range st.deliveries {
		if !del.NextAt.After(now) {
			due = append(due, del)
		}
	}
	sort.Slice(due, func(i, j int) bool {
		if due[i].NextAt.Equal(due[j].NextAt) {
			return due[i].InboxID < due[j].InboxID
		}
		return due[i].NextAt.Before(due[j].NextAt)
	})
	if len(due) > limit {
		due = due[:limit]
	}
	out := make([]NotifyDelivery, 0, len(due))
	for _, del := range due {
		item, okItem := st.inbox[del.InboxID]
		dev, okDev := st.devices[del.DeviceID]
		if !okItem || !okDev {
			delete(st.deliveries, notifyDeliveryKey(del.InboxID, del.DeviceID))
			continue
		}
		del.NextAt = leaseUntil.UTC()
		del.Attempts++
		out = append(out, NotifyDelivery{
			InboxID:   del.InboxID,
			DeviceID:  del.DeviceID,
			OwnerID:   item.OwnerID,
			Endpoint:  dev.Endpoint,
			P256DH:    dev.P256DH,
			Auth:      dev.Auth,
			Title:     item.Title,
			Body:      item.Body,
			AppID:     item.AppID,
			Attempts:  del.Attempts,
			CreatedAt: item.CreatedAt,
			NextAt:    del.NextAt,
		})
	}
	return out, nil
}

func (s *MemoryStore) CompleteNotifyDelivery(_ context.Context, inboxID, deviceID string, acceptedAt time.Time) error {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	delete(st.deliveries, notifyDeliveryKey(inboxID, deviceID))
	if dev, ok := st.devices[deviceID]; ok {
		t := acceptedAt.UTC()
		dev.LastAcceptedAt = &t
		dev.LastError = ""
	}
	return nil
}

func (s *MemoryStore) FailNotifyDelivery(_ context.Context, inboxID, deviceID, errCode string, giveUp bool, nextAt time.Time) error {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	if dev, ok := st.devices[deviceID]; ok {
		dev.LastError = errCode
	}
	key := notifyDeliveryKey(inboxID, deviceID)
	if giveUp {
		delete(st.deliveries, key)
		return nil
	}
	if del, ok := st.deliveries[key]; ok {
		del.NextAt = nextAt.UTC()
	}
	return nil
}

func (s *MemoryStore) CleanupOldNotifyInbox(_ context.Context, cutoff time.Time) (int64, error) {
	s.notifyMu.Lock()
	defer s.notifyMu.Unlock()
	st := s.notifyState()
	var removed int64
	for id, item := range st.inbox {
		if item.CreatedAt.Before(cutoff) {
			delete(st.inbox, id)
			delete(st.byDedupe, notifyDedupeMapKey(item.OwnerID, item.DedupeKey))
			for k, del := range st.deliveries {
				if del.InboxID == id {
					delete(st.deliveries, k)
				}
			}
			removed++
		}
	}
	return removed, nil
}

// --- PostgresStore implementation ---

const notifySchemaSQL = `
CREATE TABLE IF NOT EXISTS scheduler_notify_keys (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    public_key TEXT NOT NULL,
    private_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scheduler_notify_devices (
    id UUID PRIMARY KEY,
    owner_id TEXT NOT NULL,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_accepted_at TIMESTAMPTZ,
    last_error TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_scheduler_notify_devices_owner
    ON scheduler_notify_devices (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS scheduler_notify_inbox (
    id UUID PRIMARY KEY,
    owner_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    script_name TEXT NOT NULL DEFAULT '',
    run_id TEXT NOT NULL DEFAULT '',
    dedupe_key TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    open_app TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    read_at TIMESTAMPTZ,
    cleared_at TIMESTAMPTZ,
    UNIQUE (owner_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_scheduler_notify_inbox_owner_created
    ON scheduler_notify_inbox (owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS scheduler_notify_deliveries (
    inbox_id UUID NOT NULL REFERENCES scheduler_notify_inbox(id) ON DELETE CASCADE,
    device_id UUID NOT NULL REFERENCES scheduler_notify_devices(id) ON DELETE CASCADE,
    attempts INT NOT NULL DEFAULT 0,
    next_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (inbox_id, device_id)
);
CREATE INDEX IF NOT EXISTS idx_scheduler_notify_deliveries_due
    ON scheduler_notify_deliveries (next_at);

ALTER TABLE scheduler_notify_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduler_notify_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduler_notify_inbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE scheduler_notify_deliveries ENABLE ROW LEVEL SECURITY;
`

// EnsureNotifySchema creates the notification tables and enables RLS without policies.
func (p *PostgresStore) EnsureNotifySchema(ctx context.Context) error {
	_, err := p.db.ExecContext(ctx, notifySchemaSQL)
	return err
}

func (p *PostgresStore) GetOrCreateNotifyKeys(ctx context.Context, publicKey, privateKey string) (NotifyKeys, error) {
	if _, err := p.db.ExecContext(
		ctx,
		`INSERT INTO scheduler_notify_keys (id, public_key, private_key)
		 VALUES (1, $1, $2)
		 ON CONFLICT (id) DO NOTHING`,
		publicKey, privateKey,
	); err != nil {
		return NotifyKeys{}, err
	}
	var keys NotifyKeys
	err := p.db.QueryRowContext(
		ctx,
		`SELECT public_key, private_key FROM scheduler_notify_keys WHERE id = 1`,
	).Scan(&keys.PublicKey, &keys.PrivateKey)
	return keys, err
}

func (p *PostgresStore) UpsertNotifyDevice(ctx context.Context, ownerID, endpoint, p256dh, auth, name string, maxDevices int, now time.Time) (NotifyDevice, error) {
	if maxDevices <= 0 {
		maxDevices = NotifyMaxDevicesPerOwner
	}
	tx, err := p.db.BeginTx(ctx, nil)
	if err != nil {
		return NotifyDevice{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, ownerID); err != nil {
		return NotifyDevice{}, err
	}

	var existingID, existingOwner string
	err = tx.QueryRowContext(
		ctx,
		`SELECT id, owner_id FROM scheduler_notify_devices WHERE endpoint = $1`,
		endpoint,
	).Scan(&existingID, &existingOwner)
	if err == nil {
		if existingOwner != ownerID {
			return NotifyDevice{}, ErrNotifyConflict
		}
		var dev NotifyDevice
		var lastAcc sql.NullTime
		err = tx.QueryRowContext(
			ctx,
			`UPDATE scheduler_notify_devices
			 SET p256dh = $2, auth = $3, name = $4, last_error = ''
			 WHERE id = $1 AND owner_id = $5
			 RETURNING id, owner_id, endpoint, p256dh, auth, name, created_at, last_accepted_at, last_error`,
			existingID, p256dh, auth, name, ownerID,
		).Scan(&dev.ID, &dev.OwnerID, &dev.Endpoint, &dev.P256DH, &dev.Auth, &dev.Name, &dev.CreatedAt, &lastAcc, &dev.LastError)
		if err != nil {
			return NotifyDevice{}, err
		}
		if lastAcc.Valid {
			t := lastAcc.Time.UTC()
			dev.LastAcceptedAt = &t
		}
		if err := tx.Commit(); err != nil {
			return NotifyDevice{}, err
		}
		return dev, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return NotifyDevice{}, err
	}

	var count int
	if err := tx.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM scheduler_notify_devices WHERE owner_id = $1`,
		ownerID,
	).Scan(&count); err != nil {
		return NotifyDevice{}, err
	}
	if count >= maxDevices {
		return NotifyDevice{}, ErrNotifyDeviceLimit
	}

	dev := NotifyDevice{
		ID:        newNotifyUUID(),
		OwnerID:   ownerID,
		Endpoint:  endpoint,
		P256DH:    p256dh,
		Auth:      auth,
		Name:      name,
		CreatedAt: now.UTC(),
	}
	if _, err := tx.ExecContext(
		ctx,
		`INSERT INTO scheduler_notify_devices (id, owner_id, endpoint, p256dh, auth, name, created_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		dev.ID, dev.OwnerID, dev.Endpoint, dev.P256DH, dev.Auth, dev.Name, dev.CreatedAt,
	); err != nil {
		return NotifyDevice{}, err
	}
	if err := tx.Commit(); err != nil {
		return NotifyDevice{}, err
	}
	return dev, nil
}

func (p *PostgresStore) ListNotifyDevices(ctx context.Context, ownerID string) ([]NotifyDevice, error) {
	rows, err := p.db.QueryContext(
		ctx,
		`SELECT id, owner_id, endpoint, p256dh, auth, name, created_at, last_accepted_at, last_error
		 FROM scheduler_notify_devices
		 WHERE owner_id = $1
		 ORDER BY created_at DESC, id ASC`,
		ownerID,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]NotifyDevice, 0)
	for rows.Next() {
		var dev NotifyDevice
		var lastAcc sql.NullTime
		if err := rows.Scan(&dev.ID, &dev.OwnerID, &dev.Endpoint, &dev.P256DH, &dev.Auth, &dev.Name, &dev.CreatedAt, &lastAcc, &dev.LastError); err != nil {
			return nil, err
		}
		if lastAcc.Valid {
			t := lastAcc.Time.UTC()
			dev.LastAcceptedAt = &t
		}
		dev.CreatedAt = dev.CreatedAt.UTC()
		out = append(out, dev)
	}
	return out, rows.Err()
}

func (p *PostgresStore) DeleteNotifyDeviceByID(ctx context.Context, ownerID, deviceID string) (bool, error) {
	res, err := p.db.ExecContext(
		ctx,
		`DELETE FROM scheduler_notify_devices WHERE owner_id = $1 AND id = $2`,
		ownerID, deviceID,
	)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

func (p *PostgresStore) DeleteNotifyDeviceByEndpoint(ctx context.Context, ownerID, endpoint string) (bool, error) {
	res, err := p.db.ExecContext(
		ctx,
		`DELETE FROM scheduler_notify_devices WHERE owner_id = $1 AND endpoint = $2`,
		ownerID, endpoint,
	)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

func (p *PostgresStore) DeleteNotifyDeviceSystem(ctx context.Context, deviceID string) error {
	_, err := p.db.ExecContext(ctx, `DELETE FROM scheduler_notify_devices WHERE id = $1`, deviceID)
	return err
}

func (p *PostgresStore) CountNotifyInboxToday(ctx context.Context, ownerID string, dayStart, dayEnd time.Time) (int, error) {
	var count int
	err := p.db.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM scheduler_notify_inbox
		 WHERE owner_id = $1 AND created_at >= $2 AND created_at < $3`,
		ownerID, dayStart.UTC(), dayEnd.UTC(),
	).Scan(&count)
	return count, err
}

func (p *PostgresStore) EnqueueNotify(ctx context.Context, in NotifyEnqueueInput) (NotifyEnqueueResult, error) {
	tx, err := p.db.BeginTx(ctx, nil)
	if err != nil {
		return NotifyEnqueueResult{}, err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, in.OwnerID); err != nil {
		return NotifyEnqueueResult{}, err
	}

	var existingID string
	err = tx.QueryRowContext(
		ctx,
		`SELECT id FROM scheduler_notify_inbox WHERE owner_id = $1 AND dedupe_key = $2`,
		in.OwnerID, in.DedupeKey,
	).Scan(&existingID)
	if err == nil {
		return NotifyEnqueueResult{Duplicate: true}, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return NotifyEnqueueResult{}, err
	}

	var used int
	if err := tx.QueryRowContext(
		ctx,
		`SELECT COUNT(*) FROM scheduler_notify_inbox
		 WHERE owner_id = $1 AND created_at >= $2 AND created_at < $3`,
		in.OwnerID, in.DayStart.UTC(), in.DayEnd.UTC(),
	).Scan(&used); err != nil {
		return NotifyEnqueueResult{}, err
	}
	if in.DailyLimit > 0 && used >= in.DailyLimit {
		return NotifyEnqueueResult{}, ErrNotifyLimit
	}

	inboxID := newNotifyUUID()
	now := in.Now.UTC()
	if _, err := tx.ExecContext(
		ctx,
		`INSERT INTO scheduler_notify_inbox
		 (id, owner_id, project_id, script_name, run_id, dedupe_key, title, body, open_app, created_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
		inboxID, in.OwnerID, in.ProjectID, in.ScriptName, in.RunID, in.DedupeKey, in.Title, in.Body, in.ProjectID, now,
	); err != nil {
		return NotifyEnqueueResult{}, err
	}

	res, err := tx.ExecContext(
		ctx,
		`INSERT INTO scheduler_notify_deliveries (inbox_id, device_id, attempts, next_at)
		 SELECT $1::uuid, id, 0, $3::timestamptz
		 FROM scheduler_notify_devices
		 WHERE owner_id = $2`,
		inboxID, in.OwnerID, now,
	)
	if err != nil {
		return NotifyEnqueueResult{}, err
	}
	n, _ := res.RowsAffected()
	if err := tx.Commit(); err != nil {
		return NotifyEnqueueResult{}, err
	}
	return NotifyEnqueueResult{
		InboxID: inboxID,
		Queued:  true,
		Devices: int(n),
	}, nil
}

func (p *PostgresStore) ListNotifyInbox(ctx context.Context, ownerID string, limit int) ([]NotifyInboxItem, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := p.db.QueryContext(
		ctx,
		`SELECT id, owner_id, open_app, script_name, run_id, dedupe_key, title, body, created_at, read_at
		 FROM scheduler_notify_inbox
		 WHERE owner_id = $1 AND cleared_at IS NULL
		 ORDER BY created_at DESC, id DESC
		 LIMIT $2`,
		ownerID, limit,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]NotifyInboxItem, 0)
	for rows.Next() {
		var item NotifyInboxItem
		var readAt sql.NullTime
		if err := rows.Scan(&item.ID, &item.OwnerID, &item.AppID, &item.ScriptName, &item.RunID, &item.DedupeKey, &item.Title, &item.Body, &item.CreatedAt, &readAt); err != nil {
			return nil, err
		}
		item.CreatedAt = item.CreatedAt.UTC()
		if readAt.Valid {
			t := readAt.Time.UTC()
			item.ReadAt = &t
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (p *PostgresStore) MarkNotifyInboxRead(ctx context.Context, ownerID string, ids []string, all bool, now time.Time) error {
	ts := now.UTC()
	if all {
		_, err := p.db.ExecContext(
			ctx,
			`UPDATE scheduler_notify_inbox
			 SET read_at = COALESCE(read_at, $2)
			 WHERE owner_id = $1 AND cleared_at IS NULL AND read_at IS NULL`,
			ownerID, ts,
		)
		return err
	}
	cleaned := make([]string, 0, len(ids))
	for _, id := range ids {
		if id = strings.TrimSpace(id); id != "" {
			cleaned = append(cleaned, id)
		}
	}
	if len(cleaned) == 0 {
		return nil
	}
	_, err := p.db.ExecContext(
		ctx,
		`UPDATE scheduler_notify_inbox
		 SET read_at = COALESCE(read_at, $2)
		 WHERE owner_id = $1 AND cleared_at IS NULL AND read_at IS NULL AND id = ANY($3::uuid[])`,
		ownerID, ts, cleaned,
	)
	return err
}

func (p *PostgresStore) ClearNotifyInbox(ctx context.Context, ownerID string, now time.Time) error {
	_, err := p.db.ExecContext(
		ctx,
		`UPDATE scheduler_notify_inbox
		 SET cleared_at = COALESCE(cleared_at, $2)
		 WHERE owner_id = $1 AND cleared_at IS NULL`,
		ownerID, now.UTC(),
	)
	return err
}

func (p *PostgresStore) ClaimNotifyDeliveries(ctx context.Context, now, leaseUntil time.Time, limit int) ([]NotifyDelivery, error) {
	if limit <= 0 {
		limit = 16
	}
	rows, err := p.db.QueryContext(
		ctx,
		`WITH due AS (
			SELECT d.inbox_id, d.device_id
			FROM scheduler_notify_deliveries d
			WHERE d.next_at <= $1
			ORDER BY d.next_at ASC
			LIMIT $3
			FOR UPDATE SKIP LOCKED
		)
		UPDATE scheduler_notify_deliveries d
		SET next_at = $2, attempts = d.attempts + 1
		FROM due
		JOIN scheduler_notify_inbox i ON i.id = due.inbox_id
		JOIN scheduler_notify_devices dev ON dev.id = due.device_id
		WHERE d.inbox_id = due.inbox_id AND d.device_id = due.device_id
		RETURNING d.inbox_id, d.device_id, i.owner_id, dev.endpoint, dev.p256dh, dev.auth,
		          i.title, i.body, i.open_app, d.attempts, i.created_at, d.next_at`,
		now.UTC(), leaseUntil.UTC(), limit,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := make([]NotifyDelivery, 0)
	for rows.Next() {
		var del NotifyDelivery
		if err := rows.Scan(
			&del.InboxID, &del.DeviceID, &del.OwnerID,
			&del.Endpoint, &del.P256DH, &del.Auth,
			&del.Title, &del.Body, &del.AppID,
			&del.Attempts, &del.CreatedAt, &del.NextAt,
		); err != nil {
			return nil, err
		}
		del.CreatedAt = del.CreatedAt.UTC()
		del.NextAt = del.NextAt.UTC()
		out = append(out, del)
	}
	return out, rows.Err()
}

func (p *PostgresStore) CompleteNotifyDelivery(ctx context.Context, inboxID, deviceID string, acceptedAt time.Time) error {
	tx, err := p.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(
		ctx,
		`DELETE FROM scheduler_notify_deliveries WHERE inbox_id = $1 AND device_id = $2`,
		inboxID, deviceID,
	); err != nil {
		return err
	}
	if _, err := tx.ExecContext(
		ctx,
		`UPDATE scheduler_notify_devices SET last_accepted_at = $2, last_error = '' WHERE id = $1`,
		deviceID, acceptedAt.UTC(),
	); err != nil {
		return err
	}
	return tx.Commit()
}

func (p *PostgresStore) FailNotifyDelivery(ctx context.Context, inboxID, deviceID, errCode string, giveUp bool, nextAt time.Time) error {
	tx, err := p.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(
		ctx,
		`UPDATE scheduler_notify_devices SET last_error = $2 WHERE id = $1`,
		deviceID, errCode,
	); err != nil {
		return err
	}
	if giveUp {
		if _, err := tx.ExecContext(
			ctx,
			`DELETE FROM scheduler_notify_deliveries WHERE inbox_id = $1 AND device_id = $2`,
			inboxID, deviceID,
		); err != nil {
			return err
		}
	} else {
		if _, err := tx.ExecContext(
			ctx,
			`UPDATE scheduler_notify_deliveries SET next_at = $3 WHERE inbox_id = $1 AND device_id = $2`,
			inboxID, deviceID, nextAt.UTC(),
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (p *PostgresStore) CleanupOldNotifyInbox(ctx context.Context, cutoff time.Time) (int64, error) {
	res, err := p.db.ExecContext(
		ctx,
		`DELETE FROM scheduler_notify_inbox WHERE created_at < $1`,
		cutoff.UTC(),
	)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}
