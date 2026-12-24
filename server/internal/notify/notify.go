package notify

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
	_ "time/tzdata"
	"unicode/utf8"

	webpush "github.com/SherClockHolmes/webpush-go"

	"webos-autolang-scheduler/internal/httpguard"
	"webos-autolang-scheduler/internal/store"
)

const (
	CodeUnavailable = "NOTIFY_UNAVAILABLE"
	CodeInvalid     = "NOTIFY_INVALID"
	CodeNoDevice    = "NOTIFY_NO_DEVICE"
	CodeDeviceLimit = "NOTIFY_DEVICE_LIMIT"
	CodeConflict    = "NOTIFY_CONFLICT"
	CodeLimit       = "NOTIFY_LIMIT"
	CodeNotFound    = "NOTIFY_NOT_FOUND"

	DefaultSubject     = "https://share-tool-web-os.vercel.app"
	DefaultTimezone    = "Asia/Ho_Chi_Minh"
	DefaultDailyLimit  = 100
	DefaultMaxDevices  = 20
	DefaultTitleMax    = 120
	DefaultBodyMax     = 1000
	DefaultKeyMax      = 128
	DefaultDeviceName  = 80
	DefaultPayloadMax  = 3000
	DefaultInboxLimit  = 50
	MaxInboxLimit      = 200
	DefaultHTTPTimeout = 10 * time.Second
	DefaultPollEvery   = 15 * time.Second
	DefaultLeaseFor    = 60 * time.Second
	DefaultCleanEvery  = 1 * time.Hour
	DefaultRetention   = 30 * 24 * time.Hour
	DefaultMaxAge      = 24 * time.Hour
	DefaultMaxAttempts = 5
	DefaultParallel    = 4
	DefaultBatchSize   = 16
	DefaultTTLSeconds  = 24 * 60 * 60
)

var (
	exactPushHosts = map[string]bool{
		"fcm.googleapis.com": true,
		"jmt17.google.com":   true,
	}
	suffixPushHosts = []string{
		".push.services.mozilla.com",
		".notify.windows.com",
		".push.apple.com",
	}
	retryDelays = []time.Duration{
		1 * time.Minute,
		5 * time.Minute,
		30 * time.Minute,
		120 * time.Minute,
	}
)

// Error is a structured notification error formatted as "CODE: Vietnamese text".
type Error struct {
	Code    string
	Message string
}

func (e *Error) Error() string {
	return e.Code + ": " + e.Message
}

func newError(code, msg string) *Error {
	return &Error{Code: code, Message: msg}
}

// Store is the optional persistence interface satisfied by both MemoryStore and PostgresStore.
type Store interface {
	EnsureNotifySchema(ctx context.Context) error
	GetOrCreateNotifyKeys(ctx context.Context, publicKey, privateKey string) (store.NotifyKeys, error)
	UpsertNotifyDevice(ctx context.Context, ownerID, endpoint, p256dh, auth, name string, maxDevices int, now time.Time) (store.NotifyDevice, error)
	ListNotifyDevices(ctx context.Context, ownerID string) ([]store.NotifyDevice, error)
	DeleteNotifyDeviceByID(ctx context.Context, ownerID, deviceID string) (bool, error)
	DeleteNotifyDeviceByEndpoint(ctx context.Context, ownerID, endpoint string) (bool, error)
	DeleteNotifyDeviceSystem(ctx context.Context, deviceID string) error
	CountNotifyInboxToday(ctx context.Context, ownerID string, dayStart, dayEnd time.Time) (int, error)
	EnqueueNotify(ctx context.Context, in store.NotifyEnqueueInput) (store.NotifyEnqueueResult, error)
	ListNotifyInbox(ctx context.Context, ownerID string, limit int) ([]store.NotifyInboxItem, error)
	MarkNotifyInboxRead(ctx context.Context, ownerID string, ids []string, all bool, now time.Time) error
	ClearNotifyInbox(ctx context.Context, ownerID string, now time.Time) error
	ClaimNotifyDeliveries(ctx context.Context, now, leaseUntil time.Time, limit int) ([]store.NotifyDelivery, error)
	CompleteNotifyDelivery(ctx context.Context, inboxID, deviceID string, acceptedAt time.Time) error
	FailNotifyDelivery(ctx context.Context, inboxID, deviceID, errCode string, giveUp bool, nextAt time.Time) error
	CleanupOldNotifyInbox(ctx context.Context, cutoff time.Time) (int64, error)
}

// Config is the public view returned by GET /v1/notify/config.
type Config struct {
	PublicKey  string               `json:"publicKey"`
	Devices    []store.NotifyDevice `json:"devices"`
	UsedToday  int                  `json:"usedToday"`
	DailyLimit int                  `json:"dailyLimit"`
}

// SubscribeInput matches POST /v1/notify/subscribe.
type SubscribeInput struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256DH string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
	Name string `json:"name"`
}

// SendFunc delivers one encrypted push notification and returns the HTTP status code.
type SendFunc func(ctx context.Context, del store.NotifyDelivery, payload []byte, keys store.NotifyKeys, subject string) (statusCode int, err error)

// Service manages Web Push subscriptions, durable inbox/outbox queueing, and async delivery.
type Service struct {
	Store           Store
	HTTP            *http.Client
	Subject         string
	DailyLimit      int
	MaxDevices      int
	MaxPayloadBytes int
	Location        *time.Location
	Now             func() time.Time
	Sender          SendFunc

	mu     sync.RWMutex
	keys   *store.NotifyKeys
	wakeCh chan struct{}
}

// NewHTTPClient builds the dedicated Web Push HTTP client: no redirects, 10s timeout,
// and dial-time blocking of private/loopback/link-local/CGNAT addresses.
func NewHTTPClient() *http.Client {
	transport := &http.Transport{
		DisableKeepAlives:     true,
		Proxy:                 nil,
		DialContext:           httpguard.NewPublicDialContext(DefaultHTTPTimeout, nil),
		TLSHandshakeTimeout:   DefaultHTTPTimeout,
		ResponseHeaderTimeout: DefaultHTTPTimeout,
		TLSClientConfig: &tls.Config{
			MinVersion: tls.VersionTLS12,
		},
	}
	return &http.Client{
		Transport: transport,
		Timeout:   DefaultHTTPTimeout,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

// FromEnv constructs a Service using environment defaults.
func FromEnv(st Store) *Service {
	subject := strings.TrimSpace(os.Getenv("SCHEDULER_NOTIFY_SUBJECT"))
	if subject == "" {
		subject = DefaultSubject
	}
	tzName := strings.TrimSpace(os.Getenv("AI_DAY_TIMEZONE"))
	if tzName == "" {
		tzName = DefaultTimezone
	}
	loc, err := time.LoadLocation(tzName)
	if err != nil {
		loc = time.FixedZone(DefaultTimezone, 7*3600)
	}
	return &Service{
		Store:           st,
		HTTP:            NewHTTPClient(),
		Subject:         subject,
		DailyLimit:      DefaultDailyLimit,
		MaxDevices:      DefaultMaxDevices,
		MaxPayloadBytes: DefaultPayloadMax,
		Location:        loc,
		Now:             time.Now,
		wakeCh:          make(chan struct{}, 1),
	}
}

// Init loads or generates the single persisted VAPID key pair.
func (s *Service) Init(ctx context.Context) error {
	if s == nil || s.Store == nil {
		return newError(CodeUnavailable, "Dịch vụ thông báo chưa sẵn sàng")
	}
	priv, pub, err := webpush.GenerateVAPIDKeys()
	if err != nil {
		return newError(CodeUnavailable, "Không thể tạo khóa thông báo")
	}
	keys, err := s.Store.GetOrCreateNotifyKeys(ctx, pub, priv)
	if err != nil {
		return err
	}
	if keys.PublicKey == "" || keys.PrivateKey == "" {
		return newError(CodeUnavailable, "Khóa thông báo không hợp lệ")
	}
	s.mu.Lock()
	s.keys = &keys
	s.mu.Unlock()
	return nil
}

func (s *Service) getKeys(ctx context.Context) (store.NotifyKeys, error) {
	s.mu.RLock()
	cached := s.keys
	s.mu.RUnlock()
	if cached != nil {
		return *cached, nil
	}
	if err := s.Init(ctx); err != nil {
		return store.NotifyKeys{}, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.keys == nil {
		return store.NotifyKeys{}, newError(CodeUnavailable, "Dịch vụ thông báo chưa sẵn sàng")
	}
	return *s.keys, nil
}

// Configured reports whether the service is ready to serve requests.
func (s *Service) Configured() bool {
	return s != nil && s.Store != nil
}

func (s *Service) now() time.Time {
	if s != nil && s.Now != nil {
		return s.Now().UTC()
	}
	return time.Now().UTC()
}

func (s *Service) dailyLimit() int {
	if s != nil && s.DailyLimit > 0 {
		return s.DailyLimit
	}
	return DefaultDailyLimit
}

func (s *Service) maxDevices() int {
	if s != nil && s.MaxDevices > 0 {
		return s.MaxDevices
	}
	return DefaultMaxDevices
}

func (s *Service) maxPayloadBytes() int {
	if s != nil && s.MaxPayloadBytes > 0 {
		return s.MaxPayloadBytes
	}
	return DefaultPayloadMax
}

func (s *Service) subject() string {
	if s != nil && strings.TrimSpace(s.Subject) != "" {
		return strings.TrimSpace(s.Subject)
	}
	return DefaultSubject
}

func (s *Service) dayBounds(now time.Time) (time.Time, time.Time) {
	loc := s.Location
	if loc == nil {
		loc = time.FixedZone(DefaultTimezone, 7*3600)
	}
	local := now.In(loc)
	start := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, loc)
	return start.UTC(), start.AddDate(0, 0, 1).UTC()
}

func (s *Service) wake() {
	if s.wakeCh == nil {
		return
	}
	select {
	case s.wakeCh <- struct{}{}:
	default:
	}
}

// ValidateEndpoint checks that a Web Push endpoint uses HTTPS on port 443,
// contains no userinfo, and targets an allowed browser push service host.
func ValidateEndpoint(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", newError(CodeInvalid, "Địa chỉ đăng ký thông báo không được để trống")
	}
	if len(raw) > 2048 {
		return "", newError(CodeInvalid, "Địa chỉ đăng ký thông báo quá dài")
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", newError(CodeInvalid, "Địa chỉ đăng ký thông báo không hợp lệ")
	}
	if !strings.EqualFold(u.Scheme, "https") {
		return "", newError(CodeInvalid, "Địa chỉ đăng ký thông báo phải dùng HTTPS")
	}
	if u.User != nil {
		return "", newError(CodeInvalid, "Địa chỉ đăng ký thông báo không được chứa thông tin đăng nhập")
	}
	if port := u.Port(); port != "" && port != "443" {
		return "", newError(CodeInvalid, "Địa chỉ đăng ký thông báo chỉ cho phép cổng 443")
	}
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	if host == "" {
		return "", newError(CodeInvalid, "Địa chỉ đăng ký thông báo thiếu tên miền")
	}
	allowed := exactPushHosts[host]
	if !allowed {
		for _, suffix := range suffixPushHosts {
			if strings.HasSuffix(host, suffix) && len(host) > len(suffix) {
				allowed = true
				break
			}
		}
	}
	if !allowed {
		return "", newError(CodeInvalid, "Máy chủ nhận thông báo không nằm trong danh sách được phép")
	}
	return u.String(), nil
}

func decodeBase64URL(raw string) ([]byte, error) {
	s := strings.TrimRight(strings.TrimSpace(raw), "=")
	if s == "" {
		return nil, errors.New("empty")
	}
	return base64.RawURLEncoding.DecodeString(s)
}

// ValidateKeys verifies p256dh decodes to 65 bytes and auth to 16 bytes (base64url).
func ValidateKeys(p256dh, auth string) (string, string, error) {
	pKey, err := decodeBase64URL(p256dh)
	if err != nil || len(pKey) != 65 {
		return "", "", newError(CodeInvalid, "Khóa thiết bị p256dh không hợp lệ")
	}
	aKey, err := decodeBase64URL(auth)
	if err != nil || len(aKey) != 16 {
		return "", "", newError(CodeInvalid, "Khóa xác thực auth không hợp lệ")
	}
	return base64.RawURLEncoding.EncodeToString(pKey), base64.RawURLEncoding.EncodeToString(aKey), nil
}

// ValidateMessage validates notification title, body, and optional dedupe key.
func ValidateMessage(title, body, key string) (string, string, string, error) {
	title = strings.TrimSpace(title)
	if title == "" {
		return "", "", "", newError(CodeInvalid, "Tiêu đề thông báo không được để trống")
	}
	if utf8.RuneCountInString(title) > DefaultTitleMax {
		return "", "", "", newError(CodeInvalid, fmt.Sprintf("Tiêu đề thông báo tối đa %d ký tự", DefaultTitleMax))
	}
	if utf8.RuneCountInString(body) > DefaultBodyMax {
		return "", "", "", newError(CodeInvalid, fmt.Sprintf("Nội dung thông báo tối đa %d ký tự", DefaultBodyMax))
	}
	key = strings.TrimSpace(key)
	if utf8.RuneCountInString(key) > DefaultKeyMax {
		return "", "", "", newError(CodeInvalid, fmt.Sprintf("Khóa chống trùng tối đa %d ký tự", DefaultKeyMax))
	}
	return title, body, key, nil
}

// DedupeKey computes the per-owner deduplication key for a notification.
func DedupeKey(projectID, runID, title, body, key string) string {
	key = strings.TrimSpace(key)
	if key != "" {
		return projectID + ":k:" + key
	}
	sum := sha256.Sum256([]byte(title + "\x00" + body))
	return projectID + ":r:" + runID + ":" + hex.EncodeToString(sum[:])
}

type pushPayload struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Body  string `json:"body"`
	AppID string `json:"appId"`
}

// BuildPayload marshals {id,title,body,appId} and trims body rune-safely with "…"
// when needed so the serialized JSON does not exceed maxBytes.
func BuildPayload(id, title, body, appID string, maxBytes int) ([]byte, error) {
	if maxBytes <= 0 {
		maxBytes = DefaultPayloadMax
	}
	p := pushPayload{ID: id, Title: title, Body: body, AppID: appID}
	raw, err := json.Marshal(p)
	if err != nil {
		return nil, err
	}
	if len(raw) <= maxBytes {
		return raw, nil
	}
	runes := []rune(body)
	// Binary search the longest rune prefix that fits together with "…".
	lo, hi := 0, len(runes)
	best, _ := json.Marshal(pushPayload{ID: id, Title: title, Body: "…", AppID: appID})
	for lo <= hi {
		mid := (lo + hi) / 2
		candidate := string(runes[:mid]) + "…"
		b, err := json.Marshal(pushPayload{ID: id, Title: title, Body: candidate, AppID: appID})
		if err != nil {
			return nil, err
		}
		if len(b) <= maxBytes {
			best = b
			lo = mid + 1
		} else {
			hi = mid - 1
		}
	}
	return best, nil
}

func truncateRunes(s string, max int) string {
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max])
}

func mapStoreErr(err error) error {
	switch {
	case errors.Is(err, store.ErrNotifyDeviceLimit):
		return newError(CodeDeviceLimit, fmt.Sprintf("Đã đạt giới hạn %d thiết bị nhận thông báo", DefaultMaxDevices))
	case errors.Is(err, store.ErrNotifyConflict):
		return newError(CodeConflict, "Thiết bị này đã được đăng ký bởi tài khoản khác")
	case errors.Is(err, store.ErrNotifyLimit):
		return newError(CodeLimit, "Đã đạt giới hạn số thông báo trong ngày")
	case errors.Is(err, store.ErrNotifyNotFound):
		return newError(CodeNotFound, "Không tìm thấy thiết bị")
	default:
		return newError(CodeUnavailable, "Dịch vụ thông báo tạm thời không khả dụng")
	}
}

// Config returns the public VAPID key, owner devices, and today's quota usage.
func (s *Service) Config(ctx context.Context, ownerID string) (Config, error) {
	if !s.Configured() {
		return Config{}, newError(CodeUnavailable, "Dịch vụ thông báo chưa sẵn sàng")
	}
	keys, err := s.getKeys(ctx)
	if err != nil {
		return Config{}, mapStoreErr(err)
	}
	devices, err := s.Store.ListNotifyDevices(ctx, ownerID)
	if err != nil {
		return Config{}, mapStoreErr(err)
	}
	dayStart, dayEnd := s.dayBounds(s.now())
	used, err := s.Store.CountNotifyInboxToday(ctx, ownerID, dayStart, dayEnd)
	if err != nil {
		return Config{}, mapStoreErr(err)
	}
	return Config{
		PublicKey:  keys.PublicKey,
		Devices:    devices,
		UsedToday:  used,
		DailyLimit: s.dailyLimit(),
	}, nil
}

// Subscribe validates and saves a device subscription for ownerID.
func (s *Service) Subscribe(ctx context.Context, ownerID string, in SubscribeInput) (store.NotifyDevice, error) {
	if !s.Configured() {
		return store.NotifyDevice{}, newError(CodeUnavailable, "Dịch vụ thông báo chưa sẵn sàng")
	}
	endpoint, err := ValidateEndpoint(in.Endpoint)
	if err != nil {
		return store.NotifyDevice{}, err
	}
	p256dh, auth, err := ValidateKeys(in.Keys.P256DH, in.Keys.Auth)
	if err != nil {
		return store.NotifyDevice{}, err
	}
	name := truncateRunes(strings.TrimSpace(in.Name), DefaultDeviceName)
	dev, err := s.Store.UpsertNotifyDevice(ctx, ownerID, endpoint, p256dh, auth, name, s.maxDevices(), s.now())
	if err != nil {
		return store.NotifyDevice{}, mapStoreErr(err)
	}
	return dev, nil
}

// Unsubscribe removes a device owned by ownerID using either id or endpoint.
func (s *Service) Unsubscribe(ctx context.Context, ownerID, id, endpoint string) error {
	if !s.Configured() {
		return newError(CodeUnavailable, "Dịch vụ thông báo chưa sẵn sàng")
	}
	id = strings.TrimSpace(id)
	endpoint = strings.TrimSpace(endpoint)
	if id == "" && endpoint == "" {
		return newError(CodeInvalid, "Cần cung cấp id hoặc endpoint của thiết bị")
	}
	var (
		deleted bool
		err     error
	)
	if id != "" {
		deleted, err = s.Store.DeleteNotifyDeviceByID(ctx, ownerID, id)
	} else {
		deleted, err = s.Store.DeleteNotifyDeviceByEndpoint(ctx, ownerID, endpoint)
	}
	if err != nil {
		return mapStoreErr(err)
	}
	if !deleted {
		return newError(CodeNotFound, "Không tìm thấy thiết bị")
	}
	return nil
}

// Send queues a notification into the inbox and outbox for all of ownerID's devices.
// Returns true when queued and false when deduplicated.
func (s *Service) Send(ctx context.Context, ownerID, projectID, scriptName, runID, title, body, key string) (bool, error) {
	if !s.Configured() {
		return false, newError(CodeUnavailable, "Dịch vụ thông báo chưa sẵn sàng")
	}
	title, body, key, err := ValidateMessage(title, body, key)
	if err != nil {
		return false, err
	}
	now := s.now()
	dayStart, dayEnd := s.dayBounds(now)
	res, err := s.Store.EnqueueNotify(ctx, store.NotifyEnqueueInput{
		OwnerID:    ownerID,
		ProjectID:  projectID,
		ScriptName: scriptName,
		RunID:      runID,
		DedupeKey:  DedupeKey(projectID, runID, title, body, key),
		Title:      title,
		Body:       body,
		DayStart:   dayStart,
		DayEnd:     dayEnd,
		Now:        now,
		DailyLimit: s.dailyLimit(),
	})
	if err != nil {
		return false, mapStoreErr(err)
	}
	if res.Queued && res.Devices > 0 {
		s.wake()
	}
	return res.Queued, nil
}

// SendTest queues a test notification to all registered devices of ownerID.
func (s *Service) SendTest(ctx context.Context, ownerID string) (int, error) {
	if !s.Configured() {
		return 0, newError(CodeUnavailable, "Dịch vụ thông báo chưa sẵn sàng")
	}
	devices, err := s.Store.ListNotifyDevices(ctx, ownerID)
	if err != nil {
		return 0, mapStoreErr(err)
	}
	if len(devices) == 0 {
		return 0, newError(CodeNoDevice, "Chưa có thiết bị nào đăng ký nhận thông báo")
	}
	now := s.now()
	dayStart, dayEnd := s.dayBounds(now)
	res, err := s.Store.EnqueueNotify(ctx, store.NotifyEnqueueInput{
		OwnerID:    ownerID,
		ProjectID:  "",
		ScriptName: "",
		RunID:      "",
		DedupeKey:  fmt.Sprintf("test:%d", now.UnixNano()),
		Title:      "Thông báo thử nghiệm từ WebOS",
		Body:       "Thiết bị của bạn đã sẵn sàng nhận thông báo nền.",
		DayStart:   dayStart,
		DayEnd:     dayEnd,
		Now:        now,
		DailyLimit: s.dailyLimit(),
	})
	if err != nil {
		return 0, mapStoreErr(err)
	}
	if res.Devices > 0 {
		s.wake()
	}
	return res.Devices, nil
}

// Inbox returns up to limit newest non-cleared notifications for ownerID.
func (s *Service) Inbox(ctx context.Context, ownerID string, limit int) ([]store.NotifyInboxItem, error) {
	if !s.Configured() {
		return nil, newError(CodeUnavailable, "Dịch vụ thông báo chưa sẵn sàng")
	}
	if limit <= 0 {
		limit = DefaultInboxLimit
	}
	if limit > MaxInboxLimit {
		limit = MaxInboxLimit
	}
	items, err := s.Store.ListNotifyInbox(ctx, ownerID, limit)
	if err != nil {
		return nil, mapStoreErr(err)
	}
	return items, nil
}

// MarkRead marks selected or all visible notifications as read.
func (s *Service) MarkRead(ctx context.Context, ownerID string, ids []string, all bool) error {
	if !s.Configured() {
		return newError(CodeUnavailable, "Dịch vụ thông báo chưa sẵn sàng")
	}
	if !all && len(ids) == 0 {
		return newError(CodeInvalid, "Cần cung cấp danh sách id hoặc all=true")
	}
	if err := s.Store.MarkNotifyInboxRead(ctx, ownerID, ids, all, s.now()); err != nil {
		return mapStoreErr(err)
	}
	return nil
}

// Clear soft-clears all notifications for ownerID. Rows remain for daily limit and 30-day dedupe.
func (s *Service) Clear(ctx context.Context, ownerID string) error {
	if !s.Configured() {
		return newError(CodeUnavailable, "Dịch vụ thông báo chưa sẵn sàng")
	}
	if err := s.Store.ClearNotifyInbox(ctx, ownerID, s.now()); err != nil {
		return mapStoreErr(err)
	}
	return nil
}

// Start runs the async delivery and hourly retention loop until ctx is canceled.
func (s *Service) Start(ctx context.Context) {
	if !s.Configured() {
		return
	}
	if s.wakeCh == nil {
		s.wakeCh = make(chan struct{}, 1)
	}
	go func() {
		poll := time.NewTicker(DefaultPollEvery)
		clean := time.NewTicker(DefaultCleanEvery)
		defer poll.Stop()
		defer clean.Stop()
		for {
			s.ProcessDue(ctx)
			select {
			case <-ctx.Done():
				return
			case <-s.wakeCh:
			case <-poll.C:
			case <-clean.C:
				if _, err := s.Store.CleanupOldNotifyInbox(ctx, s.now().Add(-DefaultRetention)); err != nil {
					log.Printf("[notify] cleanup failed")
				}
			}
		}
	}()
}

// ProcessDue claims due outbox rows and pushes up to DefaultParallel concurrently.
func (s *Service) ProcessDue(ctx context.Context) int {
	if !s.Configured() {
		return 0
	}
	keys, err := s.getKeys(ctx)
	if err != nil {
		return 0
	}
	now := s.now()
	batch, err := s.Store.ClaimNotifyDeliveries(ctx, now, now.Add(DefaultLeaseFor), DefaultBatchSize)
	if err != nil || len(batch) == 0 {
		return 0
	}

	sem := make(chan struct{}, DefaultParallel)
	var wg sync.WaitGroup
	for _, del := range batch {
		del := del
		wg.Add(1)
		sem <- struct{}{}
		go func() {
			defer wg.Done()
			defer func() { <-sem }()
			s.deliverOne(ctx, del, keys)
		}()
	}
	wg.Wait()
	return len(batch)
}

func (s *Service) deliverOne(ctx context.Context, del store.NotifyDelivery, keys store.NotifyKeys) {
	now := s.now()
	if now.Sub(del.CreatedAt) >= DefaultMaxAge {
		_ = s.Store.FailNotifyDelivery(ctx, del.InboxID, del.DeviceID, "EXPIRED", true, now)
		return
	}
	if _, err := ValidateEndpoint(del.Endpoint); err != nil {
		_ = s.Store.FailNotifyDelivery(ctx, del.InboxID, del.DeviceID, "BLOCKED", true, now)
		return
	}
	payload, err := BuildPayload(del.InboxID, del.Title, del.Body, del.AppID, s.maxPayloadBytes())
	if err != nil {
		_ = s.Store.FailNotifyDelivery(ctx, del.InboxID, del.DeviceID, "PAYLOAD", true, now)
		return
	}

	sendFn := s.Sender
	if sendFn == nil {
		sendFn = s.defaultSend
	}
	status, sendErr := sendFn(ctx, del, payload, keys, s.subject())
	if sendErr == nil && status >= 200 && status <= 299 {
		_ = s.Store.CompleteNotifyDelivery(ctx, del.InboxID, del.DeviceID, s.now())
		return
	}
	if status == http.StatusNotFound || status == http.StatusGone {
		_ = s.Store.DeleteNotifyDeviceSystem(ctx, del.DeviceID)
		return
	}

	code := classifyDeliveryError(status, sendErr)
	giveUp := del.Attempts >= DefaultMaxAttempts || s.now().Sub(del.CreatedAt) >= DefaultMaxAge
	var nextAt time.Time
	if !giveUp {
		delayIdx := del.Attempts - 1
		if delayIdx < 0 {
			delayIdx = 0
		}
		if delayIdx >= len(retryDelays) {
			delayIdx = len(retryDelays) - 1
		}
		nextAt = s.now().Add(retryDelays[delayIdx])
	}
	_ = s.Store.FailNotifyDelivery(ctx, del.InboxID, del.DeviceID, code, giveUp, nextAt)
}

func (s *Service) defaultSend(ctx context.Context, del store.NotifyDelivery, payload []byte, keys store.NotifyKeys, subject string) (int, error) {
	client := s.HTTP
	if client == nil {
		client = NewHTTPClient()
	}
	sub := &webpush.Subscription{
		Endpoint: del.Endpoint,
		Keys: webpush.Keys{
			P256dh: del.P256DH,
			Auth:   del.Auth,
		},
	}
	resp, err := webpush.SendNotificationWithContext(ctx, payload, sub, &webpush.Options{
		Subscriber:      subject,
		VAPIDPublicKey:  keys.PublicKey,
		VAPIDPrivateKey: keys.PrivateKey,
		TTL:             DefaultTTLSeconds,
		HTTPClient:      client,
	})
	if err != nil {
		return 0, err
	}
	defer func() { _ = resp.Body.Close() }()
	// Drain and discard body so push service messages are never stored or logged.
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	return resp.StatusCode, nil
}

func classifyDeliveryError(status int, err error) string {
	if status > 0 {
		return fmt.Sprintf("HTTP_%d", status)
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "TIMEOUT"
	}
	if err != nil {
		lower := strings.ToLower(err.Error())
		if strings.Contains(lower, "timeout") || strings.Contains(lower, "deadline") {
			return "TIMEOUT"
		}
		if strings.Contains(lower, "bị chặn") || strings.Contains(lower, "restricted") {
			return "BLOCKED"
		}
	}
	return "NETWORK"
}
